import { Router } from "express";
import {
  requireAdmin,
  requireOperator,
  requireUser,
} from "../../middlewares/require-role.ts";
import { verifyToken } from "../../middlewares/verify-token.ts";
import * as controller from "./stats.controller.ts";

export const statsRouter = Router();

statsRouter.get("/admin/stats", verifyToken, requireAdmin, controller.getAdminStats);
statsRouter.get("/admin/revenue-chart", verifyToken, requireAdmin, controller.getRevenueChart);
statsRouter.get("/operator/stats", verifyToken, requireOperator, controller.getOperatorStats);
statsRouter.get("/user/stats", verifyToken, requireUser, controller.getUserStats);

