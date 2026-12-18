import type { ObjectId } from "mongodb";
import { db } from "../../config/db.ts";
import type { CropCategory } from "../crops/crops.model.ts";

export const ORDER_STATUSES = [
  "pending",
  "confirmed",
  "dispatched",
  "delivered",
  "failed",
  "cancelled",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];
export type PaymentStatus = "unpaid" | "paid" | "refund_pending";

/** Application collection #4 of 5 (DATABASE.md §6). */
export interface OrderDocument {
  _id?: ObjectId;
  batchId: ObjectId;
  batchTitle: string;
  cropName: string;
  category: CropCategory;
  image: string;
  harvestDate: Date;
  operatorEmail: string;
  operatorName: string;
  farmName: string;
  buyerName: string;
  buyerEmail: string;
  buyerPhone: string;
  deliveryAddress: string;
  deliveryDistrict: string;
  quantityKg: number;
  pricePerKg: number;
  deliveryCharge: number;
  totalAmount: number;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  tranId: string;
  createdAt: Date;
}

export function ordersCollection() {
  return db.collection<OrderDocument>("orders");
}

/** `KH<base36 time><random>` — unique and ≤ 30 chars (provider limit). */
export function generateTranId(): string {
  const time = Date.now().toString(36).toUpperCase();
  const random = Math.random().toString(36).slice(2, 10).toUpperCase();
  return `KH${time}${random}`.slice(0, 30);
}
