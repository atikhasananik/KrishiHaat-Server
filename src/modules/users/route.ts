import { Router } from "express";
import { requireAdmin } from "../../middlewares/require-role.ts";
import { verifyToken } from "../../middlewares/verify-token.ts";
import * as controller from "./controller.ts";

const router = Router();

router.get("/admin/users", verifyToken, requireAdmin, controller.list);
router.patch(
  "/admin/users/:id/verify",
  verifyToken,
  requireAdmin,
  controller.verify,
);

export default router;
