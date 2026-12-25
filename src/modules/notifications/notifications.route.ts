import { Router } from "express";
import { requireAdmin } from "../../middlewares/require-role.ts";
import { verifyToken } from "../../middlewares/verify-token.ts";
import * as controller from "./notifications.controller.ts";

export const notificationsRouter = Router();

// Personal endpoints (all roles): verifyToken only — every query is
// scoped to recipientId = authenticated principal in the service.
// Literal segments are registered before "/notifications/:id/read" so
// "read-all" and "unread-count" can never be captured as an ID.
notificationsRouter.get(
  "/notifications",
  verifyToken,
  controller.listOwnNotifications,
);
notificationsRouter.get(
  "/notifications/unread-count",
  verifyToken,
  controller.getOwnUnreadCount,
);
notificationsRouter.patch(
  "/notifications/read-all",
  verifyToken,
  controller.markAllOwnNotificationsRead,
);
notificationsRouter.patch(
  "/notifications/:id/read",
  verifyToken,
  controller.markOwnNotificationRead,
);
notificationsRouter.delete(
  "/notifications/:id",
  verifyToken,
  controller.deleteOwnNotification,
);

// Admin platform-wide list (read-only; no admin modify/delete actions).
notificationsRouter.get(
  "/admin/notifications",
  verifyToken,
  requireAdmin,
  controller.listAdminNotifications,
);
