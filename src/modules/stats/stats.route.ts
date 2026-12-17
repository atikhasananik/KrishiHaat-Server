import { Router } from "express";
import {
  requireAdmin,
  requireOperator,
} from "../../middlewares/require-role.ts";
import { verifyToken } from "../../middlewares/verify-token.ts";
import * as controller from "./stats.controller.ts";

export const statsRouter = Router();

statsRouter.get("/admin/stats", verifyToken, requireAdmin, controller.getAdminStats);
statsRouter.get("/operator/stats", verifyToken, requireOperator, controller.getOperatorStats);

