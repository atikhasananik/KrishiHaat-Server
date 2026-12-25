import { MongoServerError, ObjectId, type WithId } from "mongodb";
import type { AppRole } from "../../types/auth.ts";
import {
  isSuperAdminEmail,
  normalizeRole,
} from "../../types/auth.ts";
import { AppError } from "../../utils/app-error.ts";
import { usersCollection } from "../users/users.model.ts";
import {
  notificationsCollection,
  type NotificationDocument,
  type NotificationEntityType,
  type NotificationType,
} from "./notifications.model.ts";
import {
  buildAdminNotificationFilter,
  buildOwnNotificationFilter,
  isObjectIdString,
  type AdminNotificationQuery,
  type NotificationListQuery,
} from "./notifications.validation.ts";

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

/** One intended recipient of an event; ID/role always resolved server-side. */
export interface NotificationRecipient {
  recipientId: ObjectId;
  recipientRole: AppRole;
  /** Per-recipient internal path (buyer/operator/admin routes differ). */
  link?: string;
}

export interface CreateNotificationsInput {
  type: NotificationType;
  entityType: NotificationEntityType;
  entityId?: ObjectId;
  title: string;
  message: string;
  recipients: NotificationRecipient[];
}

export interface NotificationDto {
  _id: string;
  recipientId: string;
  recipientRole: AppRole;
  type: NotificationType;
  title: string;
  message: string;
  link: string | null;
  entityType: NotificationEntityType;
  entityId: string | null;
  isRead: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AdminNotificationDto extends NotificationDto {
  recipientName: string | null;
  recipientEmail: string | null;
}

function toDto(doc: WithId<NotificationDocument>): NotificationDto {
  return {
    _id: doc._id.toString(),
    recipientId: doc.recipientId.toString(),
    recipientRole: doc.recipientRole,
    type: doc.type,
    title: doc.title,
    message: doc.message,
    link: doc.link ?? null,
    entityType: doc.entityType,
    entityId: doc.entityId ? doc.entityId.toString() : null,
    isRead: doc.isRead,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

function toObjectId(id: string, label: string): ObjectId {
  if (!OBJECT_ID.test(id)) throw AppError.notFound(`${label} not found.`);
  return new ObjectId(id);
}

/**
 * Run a notification side-effect without ever failing the business
 * operation that triggered it. Failures are logged (message only, no
 * payloads) and swallowed — a lost notification must never roll back a
 * successful order, payment, delivery, or review.
 */
export async function notifyBestEffort(
  label: string,
  notify: () => Promise<unknown>,
): Promise<void> {
  try {
    await notify();
  } catch (error) {
    console.warn(
      `[notifications] ${label} failed: ${
        error instanceof Error ? error.message : "unknown error"
      }`,
    );
  }
}

/**
 * Resolve a recipient from an email snapshot stored on an order/review.
 * Returns null when the account no longer exists (caller skips silently).
 * Role is re-derived exactly like verifyToken: env super admin ⇒ admin.
 */
export async function resolveRecipientByEmail(
  email: string,
): Promise<{ recipientId: ObjectId; recipientRole: AppRole } | null> {
  const user = await usersCollection().findOne(
    { email },
    { projection: { _id: 1, role: 1 } },
  );
  if (!user?._id) return null;
  return {
    recipientId: user._id,
    recipientRole: isSuperAdminEmail(email)
      ? "admin"
      : normalizeRole(user.role),
  };
}

/** All admin accounts: stored role=admin plus the env-derived super admin. */
export async function resolveAdminRecipients(): Promise<{
  recipientId: ObjectId;
  recipientRole: AppRole;
}[]> {
  const superAdminEmail = (process.env.SUPER_ADMIN_EMAIL ?? "")
    .trim()
    .toLowerCase();
  const clauses: Record<string, string>[] = [{ role: "admin" }];
  if (superAdminEmail) clauses.push({ email: superAdminEmail });

  const admins = await usersCollection()
    .find({ $or: clauses }, { projection: { _id: 1 } })
    .toArray();

  const seen = new Set<string>();
  const recipients: { recipientId: ObjectId; recipientRole: AppRole }[] = [];
  for (const admin of admins) {
    if (!admin._id) continue;
    const key = admin._id.toString();
    if (seen.has(key)) continue;
    seen.add(key);
    recipients.push({ recipientId: admin._id, recipientRole: "admin" });
  }
  return recipients;
}

/**
 * Create one notification document per recipient. Idempotent per
 * (type, entityId, recipientId) via the unique dedupeKey index: a retry
 * or racing duplicate insert is skipped, never duplicated. Recipients
 * are deduplicated within the call. Returns the number created.
 */
export async function createNotifications(
  input: CreateNotificationsInput,
): Promise<number> {
  const now = new Date();
  const seen = new Set<string>();
  let created = 0;

  for (const recipient of input.recipients) {
    const recipientKey = recipient.recipientId.toString();
    if (seen.has(recipientKey)) continue;
    seen.add(recipientKey);

    const doc: NotificationDocument = {
      recipientId: recipient.recipientId,
      recipientRole: recipient.recipientRole,
      type: input.type,
      title: input.title,
      message: input.message,
      entityType: input.entityType,
      dedupeKey: `${input.type}:${input.entityId?.toString() ?? "none"}:${recipientKey}`,
      isRead: false,
      createdAt: now,
      updatedAt: now,
    };
    if (input.entityId) doc.entityId = input.entityId;
    if (recipient.link) doc.link = recipient.link;

    try {
      await notificationsCollection().insertOne(doc);
      created += 1;
    } catch (error) {
      if (error instanceof MongoServerError && error.code === 11000) {
        continue; // already notified for this event + recipient
      }
      throw error;
    }
  }

  return created;
}

/**
 * Single entry point for business-event notifications: resolve the
 * primary recipient (from a trusted email snapshot on the business
 * document) plus every admin account, then create one document per
 * recipient. Callers wrap this in notifyBestEffort so a failure here
 * never reverses the already-committed business operation.
 */
export interface NotifyEventInput {
  type: NotificationType;
  entityType: NotificationEntityType;
  entityId?: ObjectId;
  title: string;
  message: string;
  /** Trusted email snapshot of the primary recipient (e.g. order.operatorEmail). */
  primaryEmail?: string;
  primaryLink?: string;
  /** Additional already-resolved recipients (e.g. every buyer of a dispatched batch). */
  extraRecipients?: NotificationRecipient[];
  adminLink?: string;
  /** Defaults to true; pass false for periodic/admin-only-excluded events. */
  includeAdmins?: boolean;
}

export async function notifyEvent(
  input: NotifyEventInput,
): Promise<number> {
  const recipients: NotificationRecipient[] = [];

  if (input.primaryEmail) {
    const primary = await resolveRecipientByEmail(input.primaryEmail);
    if (primary) recipients.push({ ...primary, link: input.primaryLink });
  }
  if (input.extraRecipients) recipients.push(...input.extraRecipients);

  if (input.includeAdmins !== false) {
    const admins = await resolveAdminRecipients();
    for (const admin of admins) {
      recipients.push({ ...admin, link: input.adminLink });
    }
  }

  return createNotifications({
    type: input.type,
    entityType: input.entityType,
    entityId: input.entityId,
    title: input.title,
    message: input.message,
    recipients,
  });
}

export async function listOwnNotifications(
  recipientId: ObjectId,
  query: NotificationListQuery,
) {
  const filter = buildOwnNotificationFilter(recipientId, query.filter);
  const collection = notificationsCollection();

  const [docs, total, unreadCount] = await Promise.all([
    collection
      .find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .toArray(),
    collection.countDocuments(filter),
    collection.countDocuments({ recipientId, isRead: false }),
  ]);

  const totalPages = Math.max(1, Math.ceil(total / query.limit));
  return {
    notifications: docs.map(toDto),
    total,
    page: query.page,
    limit: query.limit,
    totalPages,
    hasNextPage: query.page < totalPages,
    hasPrevPage: query.page > 1,
    unreadCount,
  };
}

export async function getOwnUnreadCount(recipientId: ObjectId): Promise<number> {
  return notificationsCollection().countDocuments({
    recipientId,
    isRead: false,
  });
}

/** Scope is always {_id, recipientId}: another user's doc reads as 404. */
export async function markOwnNotificationRead(
  recipientId: ObjectId,
  id: string,
): Promise<NotificationDto> {
  const updated = await notificationsCollection().findOneAndUpdate(
    { _id: toObjectId(id, "Notification"), recipientId },
    { $set: { isRead: true, updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!updated) throw AppError.notFound("Notification not found.");
  return toDto(updated);
}

export async function markAllOwnNotificationsRead(
  recipientId: ObjectId,
): Promise<{ updatedCount: number }> {
  const result = await notificationsCollection().updateMany(
    { recipientId, isRead: false },
    { $set: { isRead: true, updatedAt: new Date() } },
  );
  return { updatedCount: result.modifiedCount };
}

export async function deleteOwnNotification(
  recipientId: ObjectId,
  id: string,
): Promise<{ deletedCount: number }> {
  const result = await notificationsCollection().deleteOne({
    _id: toObjectId(id, "Notification"),
    recipientId,
  });
  if (!result.deletedCount) throw AppError.notFound("Notification not found.");
  return { deletedCount: result.deletedCount };
}

/**
 * Admin platform-wide list (requireAdmin enforced by route middleware).
 * Read-only: no admin mark-read/delete of others' notifications exists.
 * Recipient name/email are enrichment for the current page only.
 */
export async function listAdminNotifications(query: AdminNotificationQuery) {
  const filter = buildAdminNotificationFilter(query);
  const collection = notificationsCollection();

  const [docs, total, totalNotifications, unreadNotifications] =
    await Promise.all([
      collection
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .toArray(),
      collection.countDocuments(filter),
      collection.countDocuments({}),
      collection.countDocuments({ isRead: false }),
    ]);

  const recipientIds = [
    ...new Set(docs.map((doc) => doc.recipientId.toString())),
  ].filter(isObjectIdString);
  const recipients = recipientIds.length
    ? await usersCollection()
        .find(
          { _id: { $in: recipientIds.map((id) => new ObjectId(id)) } },
          { projection: { _id: 1, name: 1, email: 1 } },
        )
        .toArray()
    : [];
  const recipientById = new Map(
    recipients.map((user) => [
      user._id.toString(),
      { name: user.name ?? null, email: user.email ?? null },
    ]),
  );

  const totalPages = Math.max(1, Math.ceil(total / query.limit));
  const notifications: AdminNotificationDto[] = docs.map((doc) => {
    const recipient = recipientById.get(doc.recipientId.toString());
    return {
      ...toDto(doc),
      recipientName: recipient?.name ?? null,
      recipientEmail: recipient?.email ?? null,
    };
  });

  return {
    notifications,
    total,
    page: query.page,
    limit: query.limit,
    totalPages,
    hasNextPage: query.page < totalPages,
    hasPrevPage: query.page > 1,
    stats: {
      totalNotifications,
      unreadNotifications,
      readNotifications: totalNotifications - unreadNotifications,
    },
  };
}
