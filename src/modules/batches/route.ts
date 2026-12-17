import { Router } from "express";
import {
  requireAdmin,
  requireOperator,
  requireVerifiedOperator,
} from "../../middlewares/require-role.ts";
import { verifyToken } from "../../middlewares/verify-token.ts";
import * as controller from "./controller.ts";

const router = Router();

// Public catalogue
router.get("/batches", controller.browse);
router.get("/batches/:id", controller.detail);

// Operator (verified for writes)
router.post(
  "/batches",
  verifyToken,
  requireVerifiedOperator,
  controller.create,
);
router.get("/operator/batches", verifyToken, requireOperator, controller.listMine);
router.patch("/batches/:id", verifyToken, requireOperator, controller.update);
router.delete("/batches/:id", verifyToken, requireOperator, controller.remove);

// Admin overview
router.get("/admin/batches", verifyToken, requireAdmin, controller.listAll);

export default router;
