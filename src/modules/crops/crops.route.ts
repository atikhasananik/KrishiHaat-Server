import { Router } from "express";
import { requireAdmin } from "../../middlewares/require-role.ts";
import { verifyToken } from "../../middlewares/verify-token.ts";
import * as controller from "./crops.controller.ts";

export const cropsRouter = Router();

// Public read (active crops only)
cropsRouter.get("/crops", controller.listPublicCrops);

// Admin management
cropsRouter.get("/admin/crops", verifyToken, requireAdmin, controller.listAdminCrops);
cropsRouter.post("/crops", verifyToken, requireAdmin, controller.createCrop);
cropsRouter.patch("/crops/:id", verifyToken, requireAdmin, controller.updateCrop);
cropsRouter.delete("/crops/:id", verifyToken, requireAdmin, controller.deleteCrop);

