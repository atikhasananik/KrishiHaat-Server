import { MongoServerError, ObjectId, type WithId } from "mongodb";
import { AppError } from "../../utils/app-error.ts";
import {
  batchesCollection,
  type BatchDocument,
} from "../batches/batches.model.ts";
import { toBatchDto } from "../batches/batches.service.ts";
import {
  notifyBestEffort,
  notifyEvent,
  resolveRecipientByEmail,
} from "../notifications/notifications.service.ts";
import { usersCollection } from "../users/users.model.ts";
import { wishlistsCollection, type WishlistDocument } from "./wishlist.model.ts";
import { isObjectIdString, type WishlistListQuery } from "./wishlist.validation.ts";

export interface WishlistEntryDto {
  _id: string;
  batchId: string;
  /** Latest live batch state; null when the batch no longer exists. */
  batch: ReturnType<typeof toBatchDto> | null;
  createdAt: string;
  updatedAt: string;
}

function toBatchObjectId(id: string, label: string): ObjectId {
  if (!isObjectIdString(id)) throw AppError.notFound(`${label} not found.`);
  return new ObjectId(id);
}

/**
 * Save a batch to the caller's wishlist. Idempotent: saving an already
 * saved batch returns the existing state instead of erroring (the unique
 * (userId, batchId) index is the backstop for concurrent requests).
 * Any existing batch may be saved regardless of status — availability
 * is always resolved live at read time and order rules are unchanged.
 */
export async function saveToWishlist(userId: ObjectId, batchId: string) {
  const batch = await batchesCollection().findOne({
    _id: toBatchObjectId(batchId, "Harvest"),
  });
  if (!batch) throw AppError.notFound("Harvest not found.");

  const now = new Date();
  try {
    const inserted = await wishlistsCollection().insertOne({
      userId,
      batchId: batch._id,
      createdAt: now,
      updatedAt: now,
    });

    // Post-success side effect only: never fail a completed save.
    // The buyer gets a confirmation, the operator sees demand for their
    // harvest, and admins are copied (existing event pattern). The
    // wishlist entry ID is the dedupe entity, so removing and saving
    // again later legitimately notifies again as a new save record.
    await notifyBestEffort("wishlist saved", async () => {
      const buyer = await usersCollection().findOne(
        { _id: userId },
        { projection: { name: 1, email: 1 } },
      );
      await notifyEvent({
        type: "WISHLIST_SAVED",
        entityType: "batch",
        entityId: inserted.insertedId,
        title: "New wishlist save",
        message: `${buyer?.name ?? "A buyer"} saved your ${batch.cropName} harvest from ${batch.farmName} to a wishlist.`,
        primaryEmail: batch.operatorEmail,
        primaryLink: `/dashboard/operator/my-batches/${batch._id}`,
        adminLink: "/dashboard/admin/batches",
      });
      if (buyer?.email) {
        await notifyEvent({
          type: "WISHLIST_SAVED",
          entityType: "batch",
          entityId: inserted.insertedId,
          title: "Saved to wishlist",
          message: `You saved "${batch.title}" to your wishlist.`,
          primaryEmail: buyer.email,
          primaryLink: `/batches/${batch._id}`,
          includeAdmins: false,
        });
      }
    });
    return { batchId: batch._id.toString(), saved: true, alreadySaved: false };
  } catch (error) {
    if (error instanceof MongoServerError && error.code === 11000) {
      return { batchId: batch._id.toString(), saved: true, alreadySaved: true };
    }
    throw error;
  }
}

/** Remove one saved batch of the caller; 404 when it was not saved. */
export async function removeFromWishlist(userId: ObjectId, batchId: string) {
  const result = await wishlistsCollection().deleteOne({
    userId,
    batchId: toBatchObjectId(batchId, "Harvest"),
  });
  if (!result.deletedCount) {
    throw AppError.notFound("This harvest is not in your wishlist.");
  }
  return { batchId, saved: false };
}

export async function getWishlistCount(userId: ObjectId): Promise<number> {
  return wishlistsCollection().countDocuments({ userId });
}

export async function getWishlistStatus(userId: ObjectId, batchId: string) {
  const entry = await wishlistsCollection().findOne(
    { userId, batchId: toBatchObjectId(batchId, "Harvest") },
    { projection: { _id: 1 } },
  );
  return { batchId, saved: Boolean(entry) };
}

/**
 * The caller's saved batches, newest first. Batch details are resolved
 * live from the batches collection (never copied into wishlist docs);
 * a deleted batch resolves to null so the UI can show it as unavailable
 * instead of silently dropping the user's save.
 */
export async function listWishlist(userId: ObjectId, query: WishlistListQuery) {
  const collection = wishlistsCollection();
  const filter = { userId };

  const [entries, total] = await Promise.all([
    collection
      .find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .toArray(),
    collection.countDocuments(filter),
  ]);

  const batchIds = [...new Set(entries.map((entry) => entry.batchId.toString()))];
  const batches = batchIds.length
    ? await batchesCollection()
        .find({ _id: { $in: batchIds.map((id) => new ObjectId(id)) } })
        .toArray()
    : [];
  const batchById = new Map<string, WithId<BatchDocument>>(
    batches.map((batch) => [batch._id.toString(), batch]),
  );

  const wishlist: WishlistEntryDto[] = entries.map((entry: WithId<WishlistDocument>) => {
    const batch = batchById.get(entry.batchId.toString());
    return {
      _id: entry._id.toString(),
      batchId: entry.batchId.toString(),
      batch: batch ? toBatchDto(batch) : null,
      createdAt: entry.createdAt.toISOString(),
      updatedAt: entry.updatedAt.toISOString(),
    };
  });

  const totalPages = Math.max(1, Math.ceil(total / query.limit));
  return {
    wishlist,
    total,
    count: total,
    page: query.page,
    limit: query.limit,
    totalPages,
    hasNextPage: query.page < totalPages,
    hasPrevPage: query.page > 1,
  };
}
