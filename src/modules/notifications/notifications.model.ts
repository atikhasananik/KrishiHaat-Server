import type { ObjectId } from "mongodb";
import { db } from "../../config/db.ts";
import type { AppRole } from "../../types/auth.ts";

export const NOTIFICATION_TYPES = [
  "ORDER_PLACED",
  "ORDER_CONFIRMED",
  "PAYMENT_SUCCESS",
  "ORDER_DISPATCHED",
  "ORDER_DELIVERED",
  "REVIEW_RECEIVED",
  "BATCH_APPROVED",
  "BATCH_REJECTED",
  "WISHLIST_SAVED",
] as const;

export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const NOTIFICATION_ENTITY_TYPES = [
  "order",
  "payment",
  "batch",
  "review",
] as const;

export type NotificationEntityType =
  (typeof NOTIFICATION_ENTITY_TYPES)[number];

/**
 * Dedicated notifications collection (ADR-016). One document per recipient;
 * scoping is by `recipientId` (resolved server-side from the users
 * collection), never by a client-supplied ID. `dedupeKey` is internal
 * (`{type}:{entityId}:{recipientId}`) and never exposed in API responses.
 */
export interface NotificationDocument {
  _id?: ObjectId;
  recipientId: ObjectId;
  recipientRole: AppRole;
  type: NotificationType;
  title: string;
  message: string;
  link?: string;
  entityType: NotificationEntityType;
  entityId?: ObjectId;
  dedupeKey: string;
  isRead: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export function notificationsCollection() {
  return db.collection<NotificationDocument>("notifications");
}
