import type { ObjectId } from "mongodb";
import { db } from "../../config/db.ts";
import type { CropCategory } from "../crops/crops.model.ts";

export const PAYMENT_STATUSES = ["PENDING", "VALID", "FAILED", "CANCELLED"] as const;
export type PaymentRecordStatus = (typeof PAYMENT_STATUSES)[number];

/** Application collection #5 of 5 (DATABASE.md §7). */
export interface PaymentDocument {
  _id?: ObjectId;
  orderId: ObjectId;
  batchId: ObjectId;
  tranId: string;
  provider: "stripe";
  amount: number;
  amountMinor?: number;
  currency: string;
  status: PaymentRecordStatus;
  stripeCheckoutSessionId?: string;
  stripePaymentIntentId?: string;
  stripeEventIds?: string[];
  stripeSessionExpiresAt?: Date;
  stripeReviewRequired?: boolean;
  stripeReviewReason?: string;
  paidAt?: Date;
  buyerEmail: string;
  operatorEmail: string;
  cropName: string;
  category: CropCategory;
  createdAt: Date;
  updatedAt?: Date;
}

export function paymentsCollection() {
  return db.collection<PaymentDocument>("payments");
}
