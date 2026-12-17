import { Router } from "express";
import { requireAdmin } from "../../middlewares/require-role.ts";
import { verifyToken } from "../../middlewares/verify-token.ts";
import * as controller from "./controller.ts";

const router = Router();

// Public read (active crops only)
router.get("/crops", controller.listPublic);

// Admin management
router.get("/admin/crops", verifyToken, requireAdmin, controller.listAdmin);
router.post("/crops", verifyToken, requireAdmin, controller.create);
router.patch("/crops/:id", verifyToken, requireAdmin, controller.update);
router.delete("/crops/:id", verifyToken, requireAdmin, controller.remove);

export default router;
