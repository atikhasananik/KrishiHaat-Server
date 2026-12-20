import { db } from "../config/db.ts";

/**
 * Indexes the query shapes rely on (INDEXES-AND-QUERIES). Created once
 * at boot; MongoDB treats repeat calls as no-ops.
 */
export async function ensureIndexes() {
  await Promise.all([
    db.collection("users").createIndex({ role: 1, isVerified: 1 }),
    db.collection("users").createIndex({ createdAt: -1, _id: 1 }),
    db.collection("users").createIndex({ name: 1, _id: 1 }),
    db
      .collection("users")
      .createIndex({ role: 1, createdAt: -1, _id: 1 }),
    db.collection("users").createIndex({ role: 1, name: 1, _id: 1 }),
    db.collection("crops").createIndex({ name: 1 }, { unique: true }),
    db
      .collection("orders")
      .createIndex({ tranId: 1 }, { unique: true }),
    db.collection("orders").createIndex({ buyerEmail: 1, createdAt: -1 }),
    db.collection("orders").createIndex({ batchId: 1 }),
    db.collection("orders").createIndex({ operatorEmail: 1 }),
    // At most one VALID payment per order transaction.
    db
      .collection("payments")
      .createIndex(
        { tranId: 1 },
        {
          unique: true,
          partialFilterExpression: { status: "VALID" },
          name: "one_valid_payment_per_tran",
        },
      ),
    db.collection("payments").createIndex(
      { orderId: 1, provider: 1 },
      {
        unique: true,
        partialFilterExpression: { provider: "stripe" },
        name: "one_stripe_attempt_per_order",
      },
    ),
    db.collection("payments").createIndex(
      { stripeCheckoutSessionId: 1 },
      {
        unique: true,
        sparse: true,
        name: "unique_stripe_checkout_session",
      },
    ),
    db.collection("payments").createIndex({ buyerEmail: 1, createdAt: -1 }),
    db.collection("payments").createIndex({ operatorEmail: 1 }),
    // Reviews (owner-approved collection exception): one review per order,
    // grouped farm ratings, and newest-first batch review pages.
    db.collection("reviews").createIndex(
      { orderId: 1 },
      { unique: true, name: "one_review_per_order" },
    ),
    db.collection("reviews").createIndex(
      { operatorEmail: 1 },
      { name: "reviews_operator_idx" },
    ),
    db.collection("reviews").createIndex({
      batchId: 1,
      createdAt: -1,
      _id: -1,
    }, { name: "reviews_batch_created_idx" }),
    db.collection("batches").createIndex({ operatorEmail: 1, createdAt: -1 }),
    db
      .collection("batches")
      .createIndex({ operatorEmail: 1, status: 1, createdAt: -1 }),
    db
      .collection("batches")
      .createIndex({ operatorEmail: 1, category: 1, createdAt: -1 }),
    db
      .collection("batches")
      .createIndex({ operatorEmail: 1, harvestDate: 1 }),
    db
      .collection("batches")
      .createIndex({ operatorEmail: 1, pricePerKg: 1 }),
    db.collection("batches").createIndex({ operatorEmail: 1, title: 1 }),
    db.collection("batches").createIndex({ status: 1, harvestDate: 1 }),
    // Public browse (batches.service browseBatches): open-only, sorted by
    // newest / price, optionally filtered by category, district, or stock.
    // The availableKg > 0 home filter is residual to the newest-first scan;
    // indexing that range before createdAt would prevent index-backed sort.
    // Unanchored regex search has no B-tree path — these cover the common
    // filter + sort stages that run before pagination.
    db.collection("batches").createIndex({ status: 1, createdAt: -1 }),
    db.collection("batches").createIndex({ status: 1, category: 1, createdAt: -1 }),
    db.collection("batches").createIndex({ status: 1, district: 1, createdAt: -1 }),
    db.collection("batches").createIndex({ status: 1, pricePerKg: 1 }),
    // Krishi AI history (ADR-006/007): one conversation per owner email,
    // newest-first list for the chat sidebar.
    db
      .collection("ai_conversations")
      .createIndex({ userEmail: 1, conversationId: 1 }, { unique: true }),
    db
      .collection("ai_conversations")
      .createIndex({ userEmail: 1, updatedAt: -1 }),
  ]);
}
