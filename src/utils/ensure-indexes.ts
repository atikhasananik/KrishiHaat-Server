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
    // At most one VALID payment per transaction (browser + IPN races).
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
    db.collection("payments").createIndex({ buyerEmail: 1, createdAt: -1 }),
    db.collection("payments").createIndex({ operatorEmail: 1 }),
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
    // newest / price, optionally filtered by category or district. Regex
    // search is unanchored, so no index can serve it — these cover the
    // filter + sort stages that run before pagination.
    db.collection("batches").createIndex({ status: 1, createdAt: -1 }),
    db.collection("batches").createIndex({ status: 1, category: 1, createdAt: -1 }),
    db.collection("batches").createIndex({ status: 1, district: 1, createdAt: -1 }),
    db.collection("batches").createIndex({ status: 1, pricePerKg: 1 }),
  ]);
}
