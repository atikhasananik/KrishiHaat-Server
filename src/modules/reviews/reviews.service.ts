import { MongoServerError, ObjectId, type WithId } from "mongodb";
import { AppError } from "../../utils/app-error.ts";
import type { AuthenticatedUser } from "../../types/auth.ts";
import { batchesCollection } from "../batches/batches.model.ts";
import {
  notifyBestEffort,
  notifyEvent,
} from "../notifications/notifications.service.ts";
import { ordersCollection, type OrderDocument } from "../orders/orders.model.ts";
import {
  reviewsCollection,
  type ReviewDocument,
} from "./reviews.model.ts";
import type {
  CreateReviewInput,
  ReviewPageQuery,
} from "./reviews.validation.ts";
import { reviewerDisplayName } from "./reviews.validation.ts";

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

export interface FarmRating {
  averageRating: number;
  totalReviews: number;
}

export interface PublicReview {
  _id: string;
  rating: number;
  comment: string;
  reviewerDisplayName: string;
  verifiedPurchase: true;
  createdAt: string;
}

function toObjectId(id: string, label: string): ObjectId {
  if (!OBJECT_ID.test(id)) throw AppError.notFound(`${label} not found.`);
  return new ObjectId(id);
}

function toPublicReview(review: WithId<ReviewDocument>): PublicReview {
  return {
    _id: review._id.toString(),
    rating: review.rating,
    comment: review.comment,
    reviewerDisplayName: review.reviewerDisplayName,
    verifiedPurchase: true,
    createdAt: review.createdAt.toISOString(),
  };
}

export async function createReview(
  buyer: AuthenticatedUser,
  input: CreateReviewInput,
): Promise<PublicReview> {
  const order = await ordersCollection().findOne({
    _id: toObjectId(input.orderId, "Order"),
    buyerEmail: buyer.email,
  });
  if (!order) throw AppError.notFound("Order not found.");
  assertReviewEligible(order);

  const now = new Date();
  const review: ReviewDocument = {
    orderId: order._id,
    batchId: order.batchId,
    buyerEmail: order.buyerEmail,
    operatorEmail: order.operatorEmail,
    farmName: order.farmName,
    reviewerDisplayName: reviewerDisplayName(order.buyerName),
    rating: input.rating,
    comment: input.comment,
    verifiedPurchase: true,
    createdAt: now,
    updatedAt: now,
  };

  try {
    const result = await reviewsCollection().insertOne(review);

    // Post-success side effect only: never fail a created review.
    await notifyBestEffort("review received", () =>
      notifyEvent({
        type: "REVIEW_RECEIVED",
        entityType: "review",
        entityId: result.insertedId,
        title: "New review received",
        message: `${order.farmName} received a ${input.rating}-star review.`,
        primaryEmail: order.operatorEmail,
        primaryLink: `/dashboard/operator/my-batches/${order.batchId}`,
        adminLink: "/dashboard/admin/batches",
      }),
    );
    return toPublicReview({ ...review, _id: result.insertedId });
  } catch (error) {
    if (isDuplicateReviewError(error)) {
      throw AppError.conflict("This order has already been reviewed.");
    }
    throw error;
  }
}

function assertReviewEligible(
  order: Pick<OrderDocument, "status" | "paymentStatus">,
): void {
  if (!isReviewEligible(order)) {
    throw AppError.conflict(
      "You can review this harvest after your paid order is delivered.",
    );
  }
}

export async function listReviewsForBatch(
  batchId: string,
  query: ReviewPageQuery,
) {
  const _id = toObjectId(batchId, "Harvest");
  const batch = await batchesCollection().findOne({ _id });
  if (!batch) throw AppError.notFound("Harvest not found.");

  const filter = { batchId: _id, verifiedPurchase: true as const };
  const [reviews, total] = await Promise.all([
    reviewsCollection()
      .find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .toArray(),
    reviewsCollection().countDocuments(filter),
  ]);
  const totalPages = Math.ceil(total / query.limit);

  return {
    reviews: reviews.map(toPublicReview),
    total,
    page: query.page,
    limit: query.limit,
    totalPages,
    hasNextPage: query.page < totalPages,
  };
}

/** One grouped query supplies rating summaries for every farm on a batch page. */
export async function getFarmRatings(
  operatorEmails: string[],
): Promise<Map<string, FarmRating>> {
  const emails = [...new Set(operatorEmails)];
  if (emails.length === 0) return new Map();

  const rows = await reviewsCollection()
    .aggregate<{
      _id: string;
      averageRating: number;
      totalReviews: number;
    }>([
      {
        $match: {
          operatorEmail: { $in: emails },
          verifiedPurchase: true,
        },
      },
      {
        $group: {
          _id: "$operatorEmail",
          averageRating: { $avg: "$rating" },
          totalReviews: { $sum: 1 },
        },
      },
    ])
    .toArray();

  const ratings = new Map<string, FarmRating>();
  for (const { _id, averageRating, totalReviews } of rows) {
    ratings.set(_id, { averageRating, totalReviews });
  }
  return ratings;
}

export async function getReviewedOrderIds(orderIds: ObjectId[]) {
  if (orderIds.length === 0) return new Set<string>();
  const reviews = await reviewsCollection()
    .find(
      { orderId: { $in: orderIds } },
      { projection: { orderId: 1, _id: 0 } },
    )
    .toArray();
  return new Set(reviews.map((review) => review.orderId.toString()));
}

export function isReviewEligible(
  order: Pick<OrderDocument, "status" | "paymentStatus">,
): boolean {
  return order.status === "delivered" && order.paymentStatus === "paid";
}

export function isDuplicateReviewError(error: unknown): boolean {
  return error instanceof MongoServerError && error.code === 11000;
}
