import type { ObjectId } from "mongodb";
import { db } from "../../config/db.ts";

/**
 * Dedicated wishlist collection (ADR-017, owner-approved exception to the
 * five-core-collection rule). One document per (user, batch) pair holding
 * only references — batch details are always resolved live from the
 * batches collection so availability/status can never go stale here.
 * `userId` is derived server-side from the verified principal, never
 * accepted from the client.
 */
export interface WishlistDocument {
  _id?: ObjectId;
  userId: ObjectId;
  batchId: ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

export function wishlistsCollection() {
  return db.collection<WishlistDocument>("wishlists");
}
