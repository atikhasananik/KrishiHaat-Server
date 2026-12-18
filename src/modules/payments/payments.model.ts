import type { ObjectId } from "mongodb";
import { db } from "../../config/db.ts";
import type { CropCategory } from "../crops/crops.model.ts";

export const PAYMENT_STATUSES = ["VALID", "FAILED", "CANCELLED"] as const;
export type PaymentRecordStatus = (typeof PAYMENT_STATUSES)[number];

/** Application collection #5 of 5 (DATABASE.md §7). Append-only ledger. */
export interface PaymentDocument {
  _id?: ObjectId;
  orderId: ObjectId;
  batchId: ObjectId;
  tranId: string;
  valId?: string;
  amount: number;
  currency: string;
  status: PaymentRecordStatus;
  cardType?: string;
  buyerEmail: string;
  operatorEmail: string;
  cropName: string;
  category: CropCategory;
  createdAt: Date;
}

export function paymentsCollection() {
  return db.collection<PaymentDocument>("payments");
}
