import type { Request, Response } from "express";
import type { WithId } from "mongodb";
import { sendError, sendSuccess } from "../../utils/api-response.ts";
import type { AuthenticatedUser } from "../../types/auth.ts";
import { BATCH_STATUSES, type BatchDocument } from "./batches.model.ts";
import * as batchesService from "./batches.service.ts";
import { uploadImageToImgbb } from "../../utils/imgbb.ts";
import {
  validateBatchInput,
  validateBrowseQuery,
  validateOperatorBatchQuery,
} from "./batches.validation.ts";

function toDto(batch: WithId<BatchDocument>) {
  return {
    ...batch,
    _id: batch._id.toString(),
    cropId: batch.cropId.toString(),
    harvestDate: batch.harvestDate.toISOString(),
    createdAt: batch.createdAt.toISOString(),
    soldKg: batch.totalKg - batch.availableKg,
    soldOut: batch.status === "open" && batch.availableKg === 0,
  };
}

/** verifyToken guarantees the principal on protected routes. */
function principal(req: Request): AuthenticatedUser {
  return req.user as AuthenticatedUser;
}

export async function browseBatches(req: Request, res: Response) {
  const parsed = validateBrowseQuery(req.query as Record<string, unknown>);
  if (!parsed.ok) {
    return sendError(res, 400, "Invalid filters.", parsed.errors);
  }
  const result = await batchesService.browseBatches(parsed.value);
  return sendSuccess(
    res,
    { ...result, batches: result.batches.map(toDto) },
    "Open harvests.",
  );
}

export async function getBatchDetails(req: Request, res: Response) {
  const batch = await batchesService.getBatchById(String(req.params.id));
  return sendSuccess(res, toDto(batch), "Harvest.");
}

export async function createBatch(req: Request, res: Response) {
  const parsed = validateBatchInput(req.body);
  if (!parsed.ok) {
    return sendError(res, 400, "Check the harvest details.", parsed.errors);
  }
  const batch = await batchesService.createBatch(principal(req), parsed.value);
  return sendSuccess(res, toDto(batch), "Harvest published.", 201);
}

export async function listMyBatches(req: Request, res: Response) {
  const parsed = validateOperatorBatchQuery(
    req.query as Record<string, unknown>,
  );
  if (!parsed.ok) {
    return sendError(res, 400, "Invalid filters.", parsed.errors);
  }
  const result = await batchesService.listOperatorBatches(
    principal(req).email,
    parsed.value,
  );
  return sendSuccess(
    res,
    { ...result, batches: result.batches.map(toDto) },
    "Your harvests.",
  );
}

export async function updateBatch(req: Request, res: Response) {
  const parsed = validateBatchInput(req.body, { partial: true });
  if (!parsed.ok) {
    return sendError(res, 400, "Check the harvest details.", parsed.errors);
  }
  const batch = await batchesService.updateBatch(
    principal(req),
    String(req.params.id),
    parsed.value,
  );
  return sendSuccess(res, toDto(batch), "Harvest updated.");
}

export async function deleteBatch(req: Request, res: Response) {
  await batchesService.deleteBatch(principal(req), String(req.params.id));
  return sendSuccess(res, { deleted: true }, "Harvest deleted.");
}

/** Multipart image upload → ImgBB URL (file parsed by utils/imgbb.ts). */
export async function uploadBatchImage(req: Request, res: Response) {
  const file = req.file as
    | { buffer: Buffer; mimetype: string; originalname: string }
    | undefined;
  if (!file) {
    return sendError(res, 400, "No image file was sent.");
  }
  const url = await uploadImageToImgbb(file);
  return sendSuccess(res, { url }, "Image uploaded successfully");
}

export async function transitionBatchStatus(req: Request, res: Response) {
  const status = (req.body as { status?: unknown })?.status;
  if (typeof status !== "string") {
    return sendError(res, 400, "A target status is required.");
  }
  const result = await batchesService.transitionBatchStatus(
    principal(req),
    String(req.params.id),
    status,
  );
  return sendSuccess(
    res,
    { batch: toDto(result.batch), cascadedOrders: result.cascadedOrders },
    "Harvest status updated.",
  );
}

export async function listAllBatches(req: Request, res: Response) {
  const status =
    typeof req.query.status === "string" && req.query.status
      ? req.query.status
      : undefined;
  if (status && !(BATCH_STATUSES as readonly string[]).includes(status)) {
    return sendError(res, 400, "Unknown harvest status.");
  }
  const batches = await batchesService.listAllBatches(status);
  return sendSuccess(res, batches.map(toDto), "All harvests.");
}
