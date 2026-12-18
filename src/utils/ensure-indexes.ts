import { db } from "../config/db.ts";

/**
 * Indexes the query shapes rely on (INDEXES-AND-QUERIES). Created once
 * at boot; MongoDB treats repeat calls as no-ops.
 */
export async function ensureIndexes() {
  await Promise.all([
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
    db.collection("batches").createIndex({ status: 1, harvestDate: 1 }),
  ]);
}
