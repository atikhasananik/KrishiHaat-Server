import type { ObjectId } from "mongodb";
import { db } from "../../config/db.ts";
import type { CropCategory } from "../crops/crops.model.ts";

export const BATCH_STATUSES = [
  "open",
  "dispatched",
  "delivered",
  "cancelled",
] as const;

export type BatchStatus = (typeof BATCH_STATUSES)[number];

export interface BatchDocument {
  _id?: ObjectId;
  cropId: ObjectId;
  cropName: string;
  category: CropCategory;
  title: string;
  description: string;
  image: string;
  district: string;
  harvestDate: Date;
  totalKg: number;
  availableKg: number;
  pricePerKg: number;
  minOrderKg: number;
  deliveryCharge: number;
  status: BatchStatus;
  operatorName: string;
  operatorEmail: string;
  farmName: string;
  createdAt: Date;
}

/** Application collection #3 of 5 (DATABASE.md §5). */
export function batchesCollection() {
  return db.collection<BatchDocument>("batches");
}

/**
 * Existence check for the batch-delete guard. Orders are collection #4;
 * reading the count here keeps the service free of raw collection access.
 */
export async function hasConfirmedOrders(batchId: ObjectId) {
  const count = await db.collection("orders").countDocuments(
    {
      batchId,
      status: { $in: ["confirmed", "dispatched", "delivered"] },
    },
    { limit: 1 },
  );
  return count > 0;
}
