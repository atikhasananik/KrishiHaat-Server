import { CROP_CATEGORIES, type CropCategory } from "./crops.model.ts";

export interface CropInput {
  name: string;
  category: CropCategory;
  image: string;
  season: string;
  description: string;
  isActive?: boolean;
}

export type ValidationResult =
  | { ok: true; value: CropInput }
  | { ok: false; errors: Record<string, string> };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Hand-written validator (no new dependency). On PATCH every field is
 * optional, but a supplied field still has to be valid.
 */
export function validateCropInput(
  body: unknown,
  { partial = false }: { partial?: boolean } = {},
): ValidationResult {
  if (!isRecord(body)) {
    return { ok: false, errors: { body: "Expected a JSON object." } };
  }

  const errors: Record<string, string> = {};
  const value: Partial<CropInput> = {};

  const text = (field: keyof CropInput, label: string, max = 2000) => {
    const raw = body[field];
    if (raw === undefined) {
      if (!partial) errors[field] = `${label} is required.`;
      return;
    }
    if (typeof raw !== "string" || !raw.trim()) {
      errors[field] = `${label} cannot be empty.`;
      return;
    }
    if (raw.trim().length > max) {
      errors[field] = `${label} is too long.`;
      return;
    }
    (value as Record<string, unknown>)[field] = raw.trim();
  };

  text("name", "Name", 120);
  text("season", "Season", 120);
  text("description", "Description", 2000);

  const image = body.image;
  if (image === undefined) {
    if (!partial) errors.image = "Image URL is required.";
  } else if (
    typeof image !== "string" ||
    // Absolute http(s) URL, or a same-origin path like /images/crops/mango.webp
    !/^(\/[^/\s]\S*|https?:\/\/\S+)$/i.test(image.trim())
  ) {
    errors.image =
      "Enter a valid http(s) image URL or a same-site path (e.g. /images/crops/mango.webp).";
  } else {
    value.image = image.trim();
  }

  const category = body.category;
  if (category === undefined) {
    if (!partial) errors.category = "Category is required.";
  } else if (
    typeof category !== "string" ||
    !(CROP_CATEGORIES as readonly string[]).includes(category)
  ) {
    errors.category = `Category must be one of: ${CROP_CATEGORIES.join(", ")}.`;
  } else {
    value.category = category as CropCategory;
  }

  if (body.isActive !== undefined) {
    if (typeof body.isActive !== "boolean") {
      errors.isActive = "isActive must be a boolean.";
    } else {
      value.isActive = body.isActive;
    }
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: value as CropInput };
}
