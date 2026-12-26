import {
  ObjectId,
  type Filter,
  type Sort,
  type UpdateFilter,
  type WithId,
} from "mongodb";
import type { AuthenticatedUser } from "../../types/auth.ts";
import { AppError } from "../../utils/app-error.ts";
import { cropsCollection, type CropCategory } from "../crops/crops.model.ts";
import {
  batchesCollection,
  type BatchDocument,
  type BatchStatus,
} from "./batches.model.ts";
import type { CreateBatchInput } from "./batches.validation.ts";
import type { OperatorBatchQuery } from "./batches.validation.ts";
import {
  notifyBestEffort,
  notifyEvent,
  resolveRecipientByEmail,
  type NotificationRecipient,
} from "../notifications/notifications.service.ts";
import { ordersCollection } from "../orders/orders.model.ts";
import { getFarmRatings } from "../reviews/reviews.service.ts";
import { DISTRICTS } from "../../constants/districts.ts";

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

function toObjectId(id: string, label = "Harvest"): ObjectId {
  if (!OBJECT_ID.test(id)) throw AppError.notFound(`${label} not found.`);
  return new ObjectId(id);
}

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Public batch representation; soldKg/soldOut are derived, never stored. */
export function toBatchDto(batch: WithId<BatchDocument>) {
  return {
    ...batch,
    _id: batch._id.toString(),
    cropId: batch.cropId.toString(),
    harvestDate: batch.harvestDate.toISOString(),
    createdAt: batch.createdAt.toISOString(),
    soldKg: batch.totalKg - batch.availableKg,
    soldOut: batch.status === "open" && batch.availableKg === 0,
  };
}

/** Delete guard: any confirmed fulfilment-stage order blocks deletion. */
async function hasConfirmedOrders(batchId: ObjectId): Promise<boolean> {
  const count = await ordersCollection().countDocuments(
    {
      batchId,
      status: { $in: ["confirmed", "dispatched", "delivered"] },
    },
    { limit: 1 },
  );
  return count > 0;
}

export async function createBatch(
  operator: AuthenticatedUser,
  input: CreateBatchInput,
) {
  const cropId = toObjectId(input.cropId, "Crop");
  const crop = await cropsCollection().findOne({ _id: cropId });
  if (!crop) throw AppError.notFound("Crop not found.");
  if (!crop.isActive) {
    throw AppError.badRequest("This crop is inactive. Choose another one.");
  }

  const harvestDate = new Date(input.harvestDate);
  if (harvestDate.getTime() <= Date.now()) {
    throw AppError.badRequest("Harvest date must be in the future.");
  }

  const document = {
    cropId,
    cropName: crop.name,
    category: crop.category,
    title: input.title,
    description: input.description,
    image: input.image,
    district: input.district,
    harvestDate,
    totalKg: input.totalKg,
    availableKg: input.totalKg,
    pricePerKg: input.pricePerKg,
    minOrderKg: input.minOrderKg,
    deliveryCharge: input.deliveryCharge,
    status: "open" as const,
    operatorName: operator.name,
    operatorEmail: operator.email,
    farmName: operator.farmName ?? operator.name,
    createdAt: new Date(),
  };

  const result = await batchesCollection().insertOne(document);
  return { ...document, _id: result.insertedId };
}

export interface BrowseOptions {
  search?: string;
  category?: string;
  district?: string;
  sort?: string;
  availableOnly?: boolean;
  page: number;
  limit: number;
}

export interface PriceBound {
  value: number;
  inclusive: boolean;
}

export interface AiBatchSearchCriteria {
  terms: string[];
  category?: CropCategory;
  district?: string;
  minPricePerKg?: PriceBound;
  maxPricePerKg?: PriceBound;
  harvestDateRange?: { from: Date; before: Date };
  /** Quantity filter, e.g. "at least 500 kg available". */
  availableKg?: PriceBound;
  sortBy: "price" | "price-desc" | "harvest" | "quantity";
  /** Farm questions also match `farmName` (snapshot), not just title/crop. */
  matchFarmName?: boolean;
  /** "How much X is available?" needs a summed availableKg, not just top-5. */
  quantityQuestion?: boolean;
}

export interface AiCropSummary {
  name: string;
  category: CropCategory;
  image: string;
  batchCount: number;
  totalAvailableKg: number;
  cheapestPricePerKg: number;
}

async function attachFarmRatings<T extends { operatorEmail: string }>(
  batches: T[],
) {
  const ratings = await getFarmRatings(
    batches.map((batch) => batch.operatorEmail),
  );
  return batches.map((batch) => ({
    ...batch,
    ...(ratings.get(batch.operatorEmail) ?? {
      averageRating: 0,
      totalReviews: 0,
    }),
  }));
}

export async function browseBatches(options: BrowseOptions) {
  const match: Filter<BatchDocument> = { status: "open" };
  if (options.availableOnly) match.availableKg = { $gt: 0 };

  if (options.search) {
    const rx = new RegExp(escapeRegex(options.search), "i");
    match.$or = [{ title: rx }, { cropName: rx }, { farmName: rx }];
  }
  if (options.category) match.category = options.category as CropCategory;
  if (options.district) match.district = options.district;

  const sort: Sort =
    options.sort === "price-asc"
      ? { pricePerKg: 1 }
      : options.sort === "price-desc"
        ? { pricePerKg: -1 }
        : options.sort === "harvest-asc"
          ? { harvestDate: 1, _id: 1 }
          : { createdAt: -1, _id: 1 };

  // Aggregation with $facet: one round-trip returns both the page and the
  // total count, filtering before pagination. No $lookup is needed: batch
  // documents already snapshot cropName/category/farmName/operatorName at
  // creation, so there is no joined collection in any filter or response.
  const [result] = await batchesCollection()
    .aggregate<{
      data: WithId<BatchDocument>[];
      meta: { total: number }[];
    }>([
      { $match: match },
      { $sort: sort },
      {
        $facet: {
          data: [
            { $skip: (options.page - 1) * options.limit },
            { $limit: options.limit },
          ],
          meta: [{ $count: "total" }],
        },
      },
    ])
    .toArray();

  const total = result?.meta[0]?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / options.limit));

  return {
    batches: await attachFarmRatings(result?.data ?? []),
    total,
    page: options.page,
    limit: options.limit,
    totalPages,
    hasNextPage: options.page < totalPages,
    hasPrevPage: options.page > 1,
  };
}

const AI_BATCH_SEARCH_LIMIT = 5;

export function buildAiBatchFilter(
  criteria: AiBatchSearchCriteria,
): Filter<BatchDocument> {
  const match: Filter<BatchDocument> = {
    status: "open",
    availableKg: criteria.availableKg
      ? {
          [criteria.availableKg.inclusive ? "$gte" : "$gt"]:
            criteria.availableKg.value,
        }
      : { $gt: 0 },
  };
  if (criteria.category) match.category = criteria.category;
  if (criteria.district) {
    const district = DISTRICTS.find(
      (value) => value.toLowerCase() === criteria.district?.toLowerCase(),
    );
    if (district) match.district = district;
  }

  if (criteria.minPricePerKg || criteria.maxPricePerKg) {
    const price: NonNullable<Filter<BatchDocument>["pricePerKg"]> = {};
    if (criteria.minPricePerKg) {
      price[criteria.minPricePerKg.inclusive ? "$gte" : "$gt"] =
        criteria.minPricePerKg.value;
    }
    if (criteria.maxPricePerKg) {
      price[criteria.maxPricePerKg.inclusive ? "$lte" : "$lt"] =
        criteria.maxPricePerKg.value;
    }
    match.pricePerKg = price;
  }

  if (criteria.harvestDateRange) {
    match.harvestDate = {
      $gte: criteria.harvestDateRange.from,
      $lt: criteria.harvestDateRange.before,
    };
  }

  const terms = criteria.terms
    .map((term) => term.trim())
    .filter((term) => term.length > 0)
    .slice(0, 5);
  if (terms.length > 0) {
    match.$and = terms.map((term) => {
      const rx = new RegExp(escapeRegex(term), "i");
      return {
        $or: criteria.matchFarmName
          ? [{ title: rx }, { cropName: rx }, { farmName: rx }]
          : [{ title: rx }, { cropName: rx }],
      };
    });
  }
  return match;
}

export async function searchAvailableBatchesForAi(
  criteria: AiBatchSearchCriteria,
) {
  const filter = buildAiBatchFilter(criteria);
  const sort: Sort =
    criteria.sortBy === "price"
      ? { pricePerKg: 1, harvestDate: 1, _id: 1 }
      : criteria.sortBy === "price-desc"
        ? { pricePerKg: -1, harvestDate: 1, _id: 1 }
        : criteria.sortBy === "quantity"
          ? { availableKg: -1, pricePerKg: 1, _id: 1 }
          : { harvestDate: 1, _id: 1 };
  const batches = await batchesCollection()
    .find(filter)
    .sort(sort)
    .limit(AI_BATCH_SEARCH_LIMIT)
    .toArray();
  return attachFarmRatings(batches);
}

/** Totals across ALL matches (not just the returned top-5) for quantity questions. */
export async function summarizeAvailableBatchesForAi(
  criteria: AiBatchSearchCriteria,
): Promise<{ batchCount: number; totalAvailableKg: number }> {
  const [row] = await batchesCollection()
    .aggregate<{ batchCount: number; totalAvailableKg: number }>([
      { $match: buildAiBatchFilter(criteria) },
      {
        $group: {
          _id: null,
          batchCount: { $sum: 1 },
          totalAvailableKg: { $sum: "$availableKg" },
        },
      },
    ])
    .toArray();
  return {
    batchCount: row?.batchCount ?? 0,
    totalAvailableKg: row?.totalAvailableKg ?? 0,
  };
}

/**
 * Crops that actually have open, in-stock batches (optionally scoped by
 * category/district), grouped from batch snapshots — the same source the
 * public catalogue cards use. One aggregation, no per-crop queries.
 */
export async function listAvailableCropsForAi(
  criteria?: Partial<AiBatchSearchCriteria>,
): Promise<AiCropSummary[]> {
  const filter = buildAiBatchFilter({
    terms: [],
    ...(criteria?.category ? { category: criteria.category } : {}),
    ...(criteria?.district ? { district: criteria.district } : {}),
    sortBy: "harvest",
  });
  const rows = await batchesCollection()
    .aggregate<{
      _id: { cropName: string; category: CropCategory };
      image: string;
      batchCount: number;
      totalAvailableKg: number;
      cheapestPricePerKg: number;
    }>([
      { $match: filter },
      {
        $group: {
          _id: { cropName: "$cropName", category: "$category" },
          image: { $first: "$image" },
          batchCount: { $sum: 1 },
          totalAvailableKg: { $sum: "$availableKg" },
          cheapestPricePerKg: { $min: "$pricePerKg" },
        },
      },
      { $sort: { "_id.cropName": 1 } },
    ])
    .toArray();
  return rows.map((row) => ({
    name: row._id.cropName,
    category: row._id.category,
    image: row.image,
    batchCount: row.batchCount,
    totalAvailableKg: row.totalAvailableKg,
    cheapestPricePerKg: row.cheapestPricePerKg,
  }));
}

export async function getBatchById(id: string) {
  const batch = await batchesCollection().findOne({ _id: toObjectId(id) });
  if (!batch) throw AppError.notFound("Harvest not found.");
  return (await attachFarmRatings([batch]))[0]!;
}

export async function listOperatorBatches(
  operatorEmail: string,
  options: OperatorBatchQuery,
) {
  const match: Filter<BatchDocument> = { operatorEmail };

  if (options.search) {
    const rx = new RegExp(escapeRegex(options.search), "i");
    match.$or = [
      { title: rx },
      { cropName: rx },
      { farmName: rx },
    ];
  }
  if (options.status) match.status = options.status;
  if (options.category) match.category = options.category;

  const direction = options.sortOrder === "asc" ? 1 : -1;
  const sort: Sort =
    options.sortBy === "title"
      ? { title: direction, _id: direction }
      : { [options.sortBy]: direction, _id: direction };

  const [result] = await batchesCollection()
    .aggregate<{
      data: WithId<BatchDocument>[];
      meta: { total: number }[];
    }>([
      { $match: match },
      { $sort: sort },
      {
        $facet: {
          data: [
            { $skip: (options.page - 1) * options.limit },
            { $limit: options.limit },
          ],
          meta: [{ $count: "total" }],
        },
      },
    ])
    .toArray();

  const total = result?.meta[0]?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / options.limit));

  return {
    batches: result?.data ?? [],
    total,
    page: options.page,
    limit: options.limit,
    totalPages,
    hasNextPage: options.page < totalPages,
    hasPrevPage: options.page > 1,
  };
}

export function listAllBatches(status?: string) {
  const filter: Filter<BatchDocument> = status
    ? { status: status as BatchDocument["status"] }
    : {};
  return batchesCollection().find(filter).sort({ createdAt: -1 }).toArray();
}

/**
 * Stock adjustment plan for a `totalKg` edit (KH-AUD-02).
 *
 * Availability is never rewritten from a stale snapshot. The write applies
 * `deltaKg` via `$inc` (which commutes with a concurrent payment settle's
 * `$inc`) guarded by `totalKg === snapshotTotal` (edit-vs-edit) and
 * `availableKg >= minAvailableKg` (new total must still cover sold kg at
 * write time). Sold stock therefore can never become available again.
 */
export type TotalKgUpdatePlan =
  | { ok: true; deltaKg: number; minAvailableKg: number; soldKg: number }
  | { ok: false; soldKg: number };

export function buildTotalKgUpdate(
  snapshot: { totalKg: number; availableKg: number },
  newTotalKg: number,
): TotalKgUpdatePlan {
  const soldKg = snapshot.totalKg - snapshot.availableKg;
  if (newTotalKg < soldKg) return { ok: false, soldKg };
  return {
    ok: true,
    deltaKg: newTotalKg - snapshot.totalKg,
    // Write-time guard: availableNow >= snapshotTotal - newTotalKg is
    // exactly "newTotalKg >= soldNow" (and hence new availableKg >= 0).
    // Negative when increasing, i.e. vacuous under the availableKg >= 0
    // invariant.
    minAvailableKg: snapshot.totalKg - newTotalKg,
    soldKg,
  };
}

export async function updateBatch(
  operator: AuthenticatedUser,
  id: string,
  patch: Partial<CreateBatchInput>,
) {
  const _id = toObjectId(id);
  const existing = await batchesCollection().findOne({ _id });
  if (!existing) throw AppError.notFound("Harvest not found.");
  if (existing.operatorEmail !== operator.email) {
    throw AppError.forbidden("This harvest belongs to another operator.");
  }
  if (existing.status !== "open") {
    throw AppError.conflict("Only open harvests can be edited.");
  }

  const $set: Partial<BatchDocument> = {};

  if (patch.title !== undefined) $set.title = patch.title;
  if (patch.description !== undefined) $set.description = patch.description;
  if (patch.image !== undefined) $set.image = patch.image;
  if (patch.district !== undefined) $set.district = patch.district;
  if (patch.pricePerKg !== undefined) $set.pricePerKg = patch.pricePerKg;
  if (patch.minOrderKg !== undefined) $set.minOrderKg = patch.minOrderKg;
  if (patch.deliveryCharge !== undefined) $set.deliveryCharge = patch.deliveryCharge;

  if (patch.harvestDate !== undefined) {
    const harvestDate = new Date(patch.harvestDate);
    if (harvestDate.getTime() <= Date.now()) {
      throw AppError.badRequest("Harvest date must be in the future.");
    }
    $set.harvestDate = harvestDate;
  }

  let stockPlan: Extract<TotalKgUpdatePlan, { ok: true }> | null = null;
  if (patch.totalKg !== undefined) {
    const plan = buildTotalKgUpdate(existing, patch.totalKg);
    if (!plan.ok) {
      throw AppError.badRequest(
        `Total quantity cannot be below the ${plan.soldKg} kg already ordered.`,
      );
    }
    stockPlan = plan;
    $set.totalKg = patch.totalKg;
    // availableKg is adjusted by $inc at write time (below), never $set
    // from this snapshot — a concurrent settle must not be overwritten.
  }

  if (patch.cropId !== undefined) {
    const cropId = toObjectId(patch.cropId, "Crop");
    const crop = await cropsCollection().findOne({ _id: cropId });
    if (!crop) throw AppError.notFound("Crop not found.");
    if (!crop.isActive) {
      throw AppError.badRequest("This crop is inactive. Choose another one.");
    }
    $set.cropId = cropId;
    $set.cropName = crop.name;
    $set.category = crop.category;
  }

  if (patch.minOrderKg !== undefined && patch.totalKg === undefined) {
    if (patch.minOrderKg > existing.totalKg) {
      throw AppError.badRequest(
        "Minimum order cannot exceed the total quantity.",
      );
    }
  }

  if (Object.keys($set).length === 0) {
    return existing;
  }

  // Atomic conditional write (KH-AUD-02): when totalKg changes, require
  // the snapshot total still current (edit-vs-edit guard) and current
  // availability to cover the reduction (settle guard), then $inc the
  // delta so a concurrent settle's decrement is preserved, never undone.
  const filter: Filter<BatchDocument> = {
    _id,
    operatorEmail: operator.email,
    status: "open",
  };
  const update: UpdateFilter<BatchDocument> = { $set };
  if (stockPlan) {
    filter.totalKg = existing.totalKg;
    filter.availableKg = { $gte: stockPlan.minAvailableKg };
    if (stockPlan.deltaKg !== 0) {
      update.$inc = { availableKg: stockPlan.deltaKg };
    }
  }
  const updated = await batchesCollection().findOneAndUpdate(
    filter,
    update,
    { returnDocument: "after" },
  );
  if (!updated) {
    throw AppError.conflict(
      "This harvest changed in the meantime. Refresh and try again.",
    );
  }
  return updated;
}

export async function deleteBatch(
  operator: AuthenticatedUser,
  id: string,
) {
  const _id = toObjectId(id);
  const existing = await batchesCollection().findOne({ _id });
  if (!existing) throw AppError.notFound("Harvest not found.");
  if (existing.operatorEmail !== operator.email) {
    throw AppError.forbidden("This harvest belongs to another operator.");
  }
  if (await hasConfirmedOrders(_id)) {
    throw AppError.conflict(
      "This harvest has confirmed orders and cannot be deleted.",
    );
  }

  const result = await batchesCollection().deleteOne({
    _id,
    operatorEmail: operator.email,
  });
  if (!result.deletedCount) {
    throw AppError.notFound("Harvest not found.");
  }
}

/**
 * Batch-level transitions only. Dispatching changes the batch status and
 * nothing else — orders are delivered individually (orders module), never
 * cascaded. The legacy `delivered` batch status is no longer written.
 * Legal edges: open → dispatched | cancelled.
 */
const LEGAL_TRANSITIONS: Record<string, string> = {
  open: "dispatched|cancelled",
};

export async function transitionBatchStatus(
  operator: AuthenticatedUser,
  id: string,
  nextStatus: string,
) {
  const _id = toObjectId(id);
  const existing = await batchesCollection().findOne({ _id });
  if (!existing) throw AppError.notFound("Harvest not found.");
  if (existing.operatorEmail !== operator.email) {
    throw AppError.forbidden("This harvest belongs to another operator.");
  }
  if (!["dispatched", "cancelled"].includes(nextStatus)) {
    throw AppError.badRequest("Choose dispatched or cancelled.");
  }
  if (!(LEGAL_TRANSITIONS[existing.status] ?? "").split("|").includes(nextStatus)) {
    throw AppError.conflict(
      `A ${existing.status} harvest cannot move to ${nextStatus}.`,
    );
  }

  // Snapshot the dispatchable orders (buyer emails) up front when this
  // transition is a dispatch, so buyers can be notified after success.
  let dispatchBuyerEmails: string[] = [];
  if (nextStatus === "dispatched") {
    // Backend gate (the UI mirror is not sufficient): an empty harvest —
    // no paid, undelivered orders — can never be dispatched.
    const eligible = await ordersCollection()
      .find(
        {
          batchId: _id,
          paymentStatus: "paid",
          status: { $in: ["confirmed", "dispatched"] },
        },
        { projection: { buyerEmail: 1 } },
      )
      .toArray();
    if (eligible.length === 0) {
      throw AppError.conflict("No orders available for dispatch.");
    }
    dispatchBuyerEmails = eligible.map((order) => order.buyerEmail);
  }

  const updated = await batchesCollection().findOneAndUpdate(
    { _id, operatorEmail: operator.email, status: existing.status },
    { $set: { status: nextStatus as BatchStatus } },
    { returnDocument: "after" },
  );
  if (!updated) {
    throw AppError.conflict(
      "This harvest changed in the meantime. Refresh and try again.",
    );
  }

  if (nextStatus === "dispatched" && dispatchBuyerEmails.length > 0) {
    // One notification per affected buyer (batch-level dispatch), plus
    // every admin. Post-success only; failure never undoes the dispatch.
    await notifyBestEffort("batch dispatched", async () => {
      const recipients: NotificationRecipient[] = [];
      for (const email of new Set(dispatchBuyerEmails)) {
        const buyer = await resolveRecipientByEmail(email);
        if (buyer) {
          recipients.push({ ...buyer, link: "/dashboard/user/orders" });
        }
      }
      await notifyEvent({
        type: "ORDER_DISPATCHED",
        entityType: "batch",
        entityId: _id,
        title: "Order dispatched",
        message: `Your order from ${existing.farmName} has been dispatched.`,
        extraRecipients: recipients,
        adminLink: "/dashboard/admin/transactions",
      });
    });
  }

  if (nextStatus === "cancelled") {
    // Cancel: paid orders become refund-pending; pending/failed untouched.
    await ordersCollection().updateMany(
      { batchId: _id, status: "confirmed" },
      { $set: { status: "cancelled", paymentStatus: "refund_pending" } },
    );
  }

  return { batch: updated };
}
