import { Router } from "express";
import { requireAdmin } from "../../middlewares/require-role.ts";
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

// Any authenticated user may upload their own profile picture to ImgBB.
usersRouter.post(
  "/users/upload-image",
  verifyToken,
  uploadImageFile,
  controller.uploadProfileImage,
);

