import type { Request, Response } from "express";
import type { WithId } from "mongodb";
import { sendError, sendSuccess } from "../../utils/api-response.ts";
import type { CropDocument } from "./crops.model.ts";
import * as cropsService from "./crops.service.ts";
import { validateCropInput } from "./crops.validation.ts";

function toDto(crop: WithId<CropDocument>) {
  return {
    ...crop,
    _id: crop._id.toString(),
    createdAt: crop.createdAt.toISOString(),
  };
}

export async function listPublicCrops(_req: Request, res: Response) {
  const crops = await cropsService.listActiveCrops();
  return sendSuccess(res, crops.map(toDto), "Active crops.");
}

export async function listAdminCrops(_req: Request, res: Response) {
  const crops = await cropsService.listAllCrops();
  return sendSuccess(res, crops.map(toDto), "All crops.");
}

export async function createCrop(req: Request, res: Response) {
  const parsed = validateCropInput(req.body);
  if (!parsed.ok) {
    return sendError(res, 400, "Check the crop details.", parsed.errors);
  }
  const crop = await cropsService.createCrop(parsed.value);
  return sendSuccess(res, toDto(crop), "Crop created.", 201);
}

export async function updateCrop(req: Request, res: Response) {
  const parsed = validateCropInput(req.body, { partial: true });
  if (!parsed.ok) {
    return sendError(res, 400, "Check the crop details.", parsed.errors);
  }
  const crop = await cropsService.updateCrop(String(req.params.id), parsed.value);
  return sendSuccess(res, toDto(crop), "Crop updated.");
}

export async function deleteCrop(req: Request, res: Response) {
  await cropsService.deleteCrop(String(req.params.id));
  return sendSuccess(res, { deleted: true }, "Crop deleted.");
}
