import { Router } from "express";
import {
  requireAdmin,
  requireOperator,
} from "../../middlewares/require-role.ts";
import { verifyToken } from "../../middlewares/verify-token.ts";
import * as controller from "./controller.ts";

const router = Router();

router.get("/admin/stats", verifyToken, requireAdmin, controller.admin);
router.get("/operator/stats", verifyToken, requireOperator, controller.operator);

export default router;
