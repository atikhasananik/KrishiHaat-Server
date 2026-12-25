import type { Request, Response } from "express";
import { ObjectId } from "mongodb";
import type { AuthenticatedUser } from "../../types/auth.ts";
import { sendError, sendSuccess } from "../../utils/api-response.ts";
import * as notificationsService from "./notifications.service.ts";
import {
  validateAdminNotificationQuery,
  validateNotificationListQuery,
} from "./notifications.validation.ts";

/**
 * Recipient identity comes ONLY from the verified principal
 * (verifyToken reloads id/role from the DB). No client-supplied
 * userId/recipientId/role is ever read here.
 */
function principalId(req: Request): ObjectId {
  const user = req.user as AuthenticatedUser;
  return new ObjectId(user.id);
}

export async function listOwnNotifications(req: Request, res: Response) {
  const parsed = validateNotificationListQuery(
    req.query as Record<string, unknown>,
  );
  if (!parsed.ok) {
    return sendError(res, 400, "Invalid notification query.", parsed.errors);
  }
  const result = await notificationsService.listOwnNotifications(
    principalId(req),
    parsed.value,
  );
  return sendSuccess(res, result, "Your notifications.");
}

export async function getOwnUnreadCount(req: Request, res: Response) {
  const unreadCount = await notificationsService.getOwnUnreadCount(
    principalId(req),
  );
  return sendSuccess(res, { unreadCount }, "Unread notification count.");
}

export async function markOwnNotificationRead(req: Request, res: Response) {
  const notification = await notificationsService.markOwnNotificationRead(
    principalId(req),
    String(req.params.id),
  );
  return sendSuccess(res, notification, "Notification marked as read.");
}

export async function markAllOwnNotificationsRead(req: Request, res: Response) {
  const result = await notificationsService.markAllOwnNotificationsRead(
    principalId(req),
  );
  return sendSuccess(res, result, "All notifications marked as read.");
}

export async function deleteOwnNotification(req: Request, res: Response) {
  const result = await notificationsService.deleteOwnNotification(
    principalId(req),
    String(req.params.id),
  );
  return sendSuccess(res, result, "Notification deleted.");
}

/** Admin-only (requireAdmin in routes): platform-wide, read-only list. */
export async function listAdminNotifications(req: Request, res: Response) {
  const parsed = validateAdminNotificationQuery(
    req.query as Record<string, unknown>,
  );
  if (!parsed.ok) {
    return sendError(res, 400, "Invalid notification query.", parsed.errors);
  }
  const result = await notificationsService.listAdminNotifications(parsed.value);
  return sendSuccess(res, result, "Platform notifications.");
}
