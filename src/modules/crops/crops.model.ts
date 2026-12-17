import type { ObjectId } from "mongodb";
import { db } from "../../config/db.ts";

export const CROP_CATEGORIES = [
  "Fruit",
  "Vegetable",
  "Rice & Grain",
  "Fish",
  "Honey & Dairy",
  "Spice",
] as const;

export type CropCategory = (typeof CROP_CATEGORIES)[number];

export interface CropDocument {
  _id?: ObjectId;
  name: string;
  category: CropCategory;
  image: string;
  season: string;
  description: string;
  isActive: boolean;
  createdAt: Date;
}

/** Application collection #2 of 5 (DATABASE.md §4). */
export function cropsCollection() {
  return db.collection<CropDocument>("crops");
}
