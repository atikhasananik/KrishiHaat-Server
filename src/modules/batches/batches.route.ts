import { Router } from "express";
import {
  requireAdmin,
  requireOperator,
  requireVerifiedOperator,
} from "../../middlewares/require-role.ts";
import { verifyToken } from "../../middlewares/verify-token.ts";
import * as controller from "./batches.controller.ts";
import { uploadBatchImageFile } from "./batches.imgbb.ts";

export const batchesRouter = Router();

// Public catalogue
batchesRouter.get("/batches", controller.browseBatches);
batchesRouter.get("/batches/:id", controller.getBatchDetails);

// Operator (verified for writes)
batchesRouter.post(
  "/batches",
  verifyToken,
  requireVerifiedOperator,
  controller.createBatch,
);
batchesRouter.get("/operator/batches", verifyToken, requireOperator, controller.listMyBatches);
batchesRouter.post(
  "/batches/upload-image",
  verifyToken,
  requireVerifiedOperator,
  uploadBatchImageFile,
  controller.uploadBatchImage,
);
batchesRouter.patch("/batches/:id", verifyToken, requireOperator, controller.updateBatch);
batchesRouter.patch("/batches/:id/status", verifyToken, requireOperator, controller.transitionBatchStatus);
batchesRouter.delete("/batches/:id", verifyToken, requireOperator, controller.deleteBatch);

// Admin overview
batchesRouter.get("/admin/batches", verifyToken, requireAdmin, controller.listAllBatches);

