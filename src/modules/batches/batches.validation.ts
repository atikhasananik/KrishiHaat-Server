import { isDistrict } from "../../constants/districts.ts";
import { CROP_CATEGORIES } from "../crops/crops.model.ts";

export interface CreateBatchInput {
  cropId: string;
  title: string;
  description: string;
  image: string;
  district: string;
  harvestDate: string;
  totalKg: number;
  pricePerKg: number;
  minOrderKg: number;
  deliveryCharge: number;
}

export type BatchValidation =
  | { ok: true; value: CreateBatchInput }
  | { ok: false; errors: Record<string, string> };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function positiveNumber(value: unknown): number | null {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function positiveInteger(value: unknown): number | null {
  const number = positiveNumber(value);
  return number !== null && Number.isInteger(number) ? number : null;
}

/** Create/edit payload. On edit every field is optional but still valid. */
export function validateBatchInput(
  body: unknown,
  { partial = false }: { partial?: boolean } = {},
): BatchValidation {
  if (!isRecord(body)) {
    return { ok: false, errors: { body: "Expected a JSON object." } };
  }

  const errors: Record<string, string> = {};
  const value: Partial<CreateBatchInput> = {};

  const text = (field: keyof CreateBatchInput, label: string, max = 2000) => {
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

  text("title", "Title", 140);
  text("description", "Description");
  text("cropId", "Crop");

  const image = body.image;
  if (image === undefined) {
    if (!partial) errors.image = "Image URL is required.";
  } else if (typeof image !== "string" || !/^https?:\/\/\S+$/i.test(image.trim())) {
    errors.image = "Enter a valid http(s) image URL.";
  } else {
    value.image = image.trim();
  }

  const district = body.district;
  if (district === undefined) {
    if (!partial) errors.district = "District is required.";
  } else if (!isDistrict(district)) {
    errors.district = "Choose one of the 64 districts.";
  } else {
    value.district = district;
  }

  const harvestDate = body.harvestDate;
  if (harvestDate === undefined) {
    if (!partial) errors.harvestDate = "Harvest date is required.";
  } else if (
    typeof harvestDate !== "string" ||
    Number.isNaN(new Date(harvestDate).getTime())
  ) {
    errors.harvestDate = "Enter a valid harvest date.";
  } else {
    value.harvestDate = harvestDate;
  }

  const numeric = (
    field: "totalKg" | "minOrderKg",
    label: string,
    integer = true,
  ) => {
    const raw = body[field];
    if (raw === undefined) {
      if (!partial) errors[field] = `${label} is required.`;
      return;
    }
    const parsed = integer ? positiveInteger(raw) : positiveNumber(raw);
    if (parsed === null) {
      errors[field] = `${label} must be a positive ${integer ? "whole number" : "number"}.`;
      return;
    }
    value[field] = parsed;
  };

  numeric("totalKg", "Total quantity");
  numeric("minOrderKg", "Minimum order");

  for (const field of ["pricePerKg", "deliveryCharge"] as const) {
    const raw = body[field];
    const label = field === "pricePerKg" ? "Price per kg" : "Delivery charge";
    if (raw === undefined) {
      if (!partial) errors[field] = `${label} is required.`;
      continue;
    }
    const parsed = positiveNumber(raw);
    if (parsed === null) {
      errors[field] = `${label} must be a positive number.`;
      continue;
    }
    value[field] = Math.round(parsed * 100) / 100;
  }

  if (
    value.minOrderKg !== undefined &&
    value.totalKg !== undefined &&
    value.minOrderKg > value.totalKg
  ) {
    errors.minOrderKg = "Minimum order cannot exceed the total quantity.";
  }

  if (body.category !== undefined) {
    // Category is a server snapshot taken from the crop, never client input.
    errors.category = "Category is derived from the selected crop.";
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: value as CreateBatchInput };
}

export function validateBrowseQuery(query: Record<string, unknown>) {
  const errors: Record<string, string> = {};

  const page = query.page === undefined ? 1 : Number(query.page);
  if (!Number.isInteger(page) || page < 1) errors.page = "page must be ≥ 1.";

  const limit = query.limit === undefined ? 9 : Number(query.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 60) {
    errors.limit = "limit must be between 1 and 60.";
  }

  const category = typeof query.category === "string" && query.category
    ? query.category
    : undefined;
  if (category && !(CROP_CATEGORIES as readonly string[]).includes(category)) {
    errors.category = "Unknown category.";
  }

  const district = typeof query.district === "string" && query.district
    ? query.district
    : undefined;
  if (district && !isDistrict(district)) errors.district = "Unknown district.";

  const sort = typeof query.sort === "string" && query.sort ? query.sort : undefined;
  if (
    sort &&
    !["price-asc", "price-desc", "harvest-asc"].includes(sort)
  ) {
    errors.sort = "sort must be price-asc, price-desc or harvest-asc.";
  }

  let availableOnly = false;
  if (query.availableOnly !== undefined) {
    if (query.availableOnly === "true") {
      availableOnly = true;
    } else if (query.availableOnly !== "false") {
      errors.availableOnly = "availableOnly must be true or false.";
    }
  }

  const search =
    typeof query.search === "string" && query.search.trim()
      ? query.search.trim().slice(0, 120)
      : undefined;

  if (Object.keys(errors).length > 0) {
    return { ok: false as const, errors };
  }
  return {
    ok: true as const,
    value: { search, category, district, sort, availableOnly, page, limit },
  };
}

export interface OperatorBatchQuery {
  search?: string;
  status?: "open" | "dispatched" | "delivered" | "cancelled";
  category?: (typeof CROP_CATEGORIES)[number];
  page: number;
  limit: number;
  sortBy: "createdAt" | "harvestDate" | "pricePerKg" | "title";
  sortOrder: "asc" | "desc";
}

export function validateOperatorBatchQuery(
  query: Record<string, unknown>,
): { ok: true; value: OperatorBatchQuery } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};

  const page = query.page === undefined ? 1 : Number(query.page);
  if (!Number.isInteger(page) || page < 1) errors.page = "page must be ≥ 1.";

  const limit = query.limit === undefined ? 9 : Number(query.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 60) {
    errors.limit = "limit must be between 1 and 60.";
  }

  const search =
    typeof query.search === "string" && query.search.trim()
      ? query.search.trim().slice(0, 120)
      : undefined;

  const status =
    typeof query.status === "string" && query.status
      ? query.status
      : undefined;
  if (
    status &&
    !["open", "dispatched", "delivered", "cancelled"].includes(status)
  ) {
    errors.status = "Unknown harvest status.";
  }

  const category =
    typeof query.category === "string" && query.category
      ? query.category
      : undefined;
  if (
    category &&
    !(CROP_CATEGORIES as readonly string[]).includes(category)
  ) {
    errors.category = "Unknown category.";
  }

  const sortBy =
    typeof query.sortBy === "string" && query.sortBy
      ? query.sortBy
      : "createdAt";
  if (!["createdAt", "harvestDate", "pricePerKg", "title"].includes(sortBy)) {
    errors.sortBy = "Invalid sort field.";
  }

  const sortOrder =
    typeof query.sortOrder === "string" && query.sortOrder
      ? query.sortOrder
      : "desc";
  if (!["asc", "desc"].includes(sortOrder)) {
    errors.sortOrder = "sortOrder must be asc or desc.";
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      search,
      status: status as OperatorBatchQuery["status"],
      category: category as OperatorBatchQuery["category"],
      page,
      limit,
      sortBy: sortBy as OperatorBatchQuery["sortBy"],
      sortOrder: sortOrder as OperatorBatchQuery["sortOrder"],
    },
  };
}
