import type { ObjectId } from "mongodb";
import { db } from "../../config/db.ts";

export interface ReviewDocument {
  _id?: ObjectId;
  orderId: ObjectId;
  batchId: ObjectId;
  buyerEmail: string;
  operatorEmail: string;
  farmName: string;
  reviewerDisplayName: string;
  rating: number;
  comment: string;
  verifiedPurchase: true;
  createdAt: Date;
  updatedAt: Date;
}

export function reviewsCollection() {
  return db.collection<ReviewDocument>("reviews");
}
