import { ObjectId, type Filter } from "mongodb";
import type { AppRole } from "../../types/auth.ts";
import {
  NOTIFICATION_ENTITY_TYPES,
  NOTIFICATION_TYPES,
  type NotificationDocument,
  type NotificationEntityType,
  type NotificationType,
} from "./notifications.model.ts";

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

export const DEFAULT_NOTIFICATION_PAGE_SIZE = 20;
export const MAX_NOTIFICATION_PAGE_SIZE = 50;
export const MAX_NOTIFICATION_SEARCH_LENGTH = 100;

export type NotificationListFilter = "all" | "unread";

export interface NotificationListQuery {
  filter: NotificationListFilter;
  page: number;
  limit: number;
}

export interface AdminNotificationQuery {
  recipientId?: string;
  recipientRole?: AppRole;
  type?: NotificationType;
  entityType?: NotificationEntityType;
  isRead?: boolean;
  from?: Date;
  to?: Date;
  search?: string;
  page: number;
  limit: number;
}

export type QueryValidation<T> =
  | { ok: true; value: T }
  | { ok: false; errors: Record<string, string> };

export function isObjectIdString(value: unknown): value is string {
  return typeof value === "string" && OBJECT_ID.test(value);
}

function parsePage(query: Record<string, unknown>, errors: Record<string, string>) {
  const page =
    query.page === undefined
      ? 1
      : typeof query.page === "string"
        ? Number(query.page)
        : Number.NaN;
  if (!Number.isInteger(page) || page < 1 || page > 10_000) {
    errors.page = "page must be a whole number between 1 and 10000.";
  }
  return page;
}

function parseLimit(query: Record<string, unknown>, errors: Record<string, string>) {
  const limit =
    query.limit === undefined
      ? DEFAULT_NOTIFICATION_PAGE_SIZE
      : typeof query.limit === "string"
        ? Number(query.limit)
        : Number.NaN;
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > MAX_NOTIFICATION_PAGE_SIZE
  ) {
    errors.limit = `limit must be between 1 and ${MAX_NOTIFICATION_PAGE_SIZE}.`;
  }
  return limit;
}

/**
 * Personal list query. Unknown params (including any client-supplied
 * userId/recipientId/role) are ignored by construction: the recipient
 * filter is built only from the authenticated principal (see
 * buildOwnNotificationFilter), never from the query string.
 */
export function validateNotificationListQuery(
  query: Record<string, unknown>,
): QueryValidation<NotificationListQuery> {
  const errors: Record<string, string> = {};

  const filter =
    query.filter === undefined
      ? "all"
      : query.filter === "all" || query.filter === "unread"
        ? query.filter
        : undefined;
  if (filter === undefined) {
    errors.filter = "filter must be all or unread.";
  }

  const page = parsePage(query, errors);
  const limit = parseLimit(query, errors);

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { filter: filter!, page, limit } };
}

const ROLES: readonly string[] = ["user", "operator", "admin"];

function parseDateParam(
  value: unknown,
  field: string,
  errors: Record<string, string>,
): Date | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    errors[field] = `${field} must be an ISO date string.`;
    return undefined;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    errors[field] = `${field} must be a valid date.`;
    return undefined;
  }
  return date;
}

/** Admin platform-wide list query (requireAdmin is enforced by middleware). */
export function validateAdminNotificationQuery(
  query: Record<string, unknown>,
): QueryValidation<AdminNotificationQuery> {
  const errors: Record<string, string> = {};
  const value: AdminNotificationQuery = {
    page: parsePage(query, errors),
    limit: parseLimit(query, errors),
  };

  if (query.recipientId !== undefined) {
    if (isObjectIdString(query.recipientId)) {
      value.recipientId = query.recipientId;
    } else {
      errors.recipientId = "recipientId must be a valid ID.";
    }
  }

  if (query.recipientRole !== undefined) {
    if (typeof query.recipientRole === "string" && ROLES.includes(query.recipientRole)) {
      value.recipientRole = query.recipientRole as AppRole;
    } else {
      errors.recipientRole = "recipientRole must be user, operator, or admin.";
    }
  }

  if (query.type !== undefined) {
    if (
      typeof query.type === "string" &&
      (NOTIFICATION_TYPES as readonly string[]).includes(query.type)
    ) {
      value.type = query.type as NotificationType;
    } else {
      errors.type = "Unknown notification type filter.";
    }
  }

  if (query.entityType !== undefined) {
    if (
      typeof query.entityType === "string" &&
      (NOTIFICATION_ENTITY_TYPES as readonly string[]).includes(query.entityType)
    ) {
      value.entityType = query.entityType as NotificationEntityType;
    } else {
      errors.entityType = "Unknown entity type filter.";
    }
  }

  if (query.isRead !== undefined) {
    if (query.isRead === "true") value.isRead = true;
    else if (query.isRead === "false") value.isRead = false;
    else errors.isRead = "isRead must be true or false.";
  }

  value.from = parseDateParam(query.from, "from", errors);
  value.to = parseDateParam(query.to, "to", errors);
  if (value.from && value.to && value.from.getTime() > value.to.getTime()) {
    errors.from = "from must be on or before to.";
  }

  if (query.search !== undefined) {
    if (typeof query.search !== "string") {
      errors.search = "search must be a string.";
    } else {
      const search = query.search.trim();
      if (search.length > MAX_NOTIFICATION_SEARCH_LENGTH) {
        errors.search = `search must be ${MAX_NOTIFICATION_SEARCH_LENGTH} characters or fewer.`;
      } else if (search.length > 0) {
        value.search = search;
      }
    }
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value };
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The ONLY own-list filter shape: recipientId always comes from the
 * verified principal. Client query params can never widen this filter.
 */
export function buildOwnNotificationFilter(
  recipientId: ObjectId,
  filter: NotificationListFilter,
): Filter<NotificationDocument> {
  return filter === "unread"
    ? { recipientId, isRead: false }
    : { recipientId };
}

/** Admin filter from the validated admin query (admin guard is middleware). */
export function buildAdminNotificationFilter(
  query: AdminNotificationQuery,
): Filter<NotificationDocument> {
  const filter: Filter<NotificationDocument> = {};

  if (query.recipientId) filter.recipientId = new ObjectId(query.recipientId);
  if (query.recipientRole) filter.recipientRole = query.recipientRole;
  if (query.type) filter.type = query.type;
  if (query.entityType) filter.entityType = query.entityType;
  if (query.isRead !== undefined) filter.isRead = query.isRead;

  if (query.from || query.to) {
    filter.createdAt = {
      ...(query.from ? { $gte: query.from } : {}),
      ...(query.to ? { $lte: query.to } : {}),
    };
  }

  if (query.search) {
    const rx = new RegExp(escapeRegex(query.search), "i");
    filter.$or = [{ title: rx }, { message: rx }];
  }

  return filter;
}
