import { Router } from "express";
import { requireAdmin, requireSuperAdmin } from "../../middlewares/require-role.ts";
import { verifyToken } from "../../middlewares/verify-token.ts";
import { uploadImageFile } from "../../utils/imgbb.ts";
import * as controller from "./users.controller.ts";

export const usersRouter = Router();

usersRouter.get("/admin/users", verifyToken, requireAdmin, controller.listPlatformUsers);
usersRouter.patch(
  "/admin/users/:id/verify",
  verifyToken,
  requireAdmin,
  controller.setOperatorVerification,
);
// Role changes are super-admin only (ADR-005); regular admins keep verify.
usersRouter.patch(
  "/admin/users/:id/role",
  verifyToken,
  requireSuperAdmin,
  controller.changeUserRole,
);

// Any authenticated user may upload their own profile picture to ImgBB.
usersRouter.post(
  "/users/upload-image",
  verifyToken,
  uploadImageFile,
  controller.uploadProfileImage,
);

