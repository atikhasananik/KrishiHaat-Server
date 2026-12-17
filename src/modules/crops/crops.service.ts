import { ObjectId } from "mongodb";
import { AppError } from "../../utils/app-error.ts";
import { batchesCollection } from "../batches/batches.model.ts";
import { cropsCollection } from "./crops.model.ts";
import type { CropInput } from "./crops.validation.ts";

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

export function toCropId(id: string): ObjectId {
  if (!OBJECT_ID.test(id)) throw AppError.notFound("Crop not found.");
  return new ObjectId(id);
}

export function listActiveCrops() {
  return cropsCollection().find({ isActive: true }).sort({ name: 1 }).toArray();
}

export function listAllCrops() {
  return cropsCollection().find({}).sort({ name: 1 }).toArray();
}

export async function createCrop(input: CropInput) {
  const duplicate = await cropsCollection().findOne({ name: input.name });
  if (duplicate) {
    throw AppError.conflict("A crop with this name already exists.");
  }

  const document = {
    ...input,
    isActive: input.isActive ?? true,
    createdAt: new Date(),
  };
  const result = await cropsCollection().insertOne(document);
  return { ...document, _id: result.insertedId };
}

export async function updateCrop(
  id: string,
  patch: Partial<CropInput>,
) {
  const _id = toCropId(id);

  if (patch.name) {
    const duplicate = await cropsCollection().findOne({
      name: patch.name,
      _id: { $ne: _id },
    });
    if (duplicate) {
      throw AppError.conflict("A crop with this name already exists.");
    }
  }

  const updated = await cropsCollection().findOneAndUpdate(
    { _id },
    { $set: patch },
    { returnDocument: "after" },
  );
  if (!updated) throw AppError.notFound("Crop not found.");
  return updated;
}

export async function deleteCrop(id: string) {
  const _id = toCropId(id);

  // BR-029: in-use crops cannot be deleted; deactivate instead.
  const inUse = await batchesCollection().countDocuments(
    { cropId: _id },
    { limit: 1 },
  );
  if (inUse > 0) {
    throw AppError.conflict(
      "This crop is used by existing harvests. Deactivate it instead.",
    );
  }

  const result = await cropsCollection().deleteOne({ _id });
  if (!result.deletedCount) throw AppError.notFound("Crop not found.");
}
