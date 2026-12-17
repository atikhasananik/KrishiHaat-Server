import { Router } from "express";
import { requireAdmin } from "../../middlewares/require-role.ts";
import { verifyToken } from "../../middlewares/verify-token.ts";
import * as controller from "./users.controller.ts";

export const usersRouter = Router();

usersRouter.get("/admin/users", verifyToken, requireAdmin, controller.listPlatformUsers);
usersRouter.patch(
  "/admin/users/:id/verify",
  verifyToken,
  requireAdmin,
  controller.setOperatorVerification,
);

