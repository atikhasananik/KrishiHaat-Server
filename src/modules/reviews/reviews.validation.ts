const OBJECT_ID = /^[0-9a-fA-F]{24}$/;
export const MIN_REVIEW_COMMENT_LENGTH = 10;
export const MAX_REVIEW_COMMENT_LENGTH = 500;
export const DEFAULT_REVIEW_PAGE_SIZE = 5;
export const MAX_REVIEW_PAGE_SIZE = 20;

export interface CreateReviewInput {
  orderId: string;
  rating: number;
  comment: string;
}

export interface ReviewPageQuery {
  page: number;
  limit: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function validateCreateReview(
  body: unknown,
):
  | { ok: true; value: CreateReviewInput }
  | { ok: false; errors: Record<string, string> } {
  if (!isRecord(body)) {
    return { ok: false, errors: { body: "Expected a JSON object." } };
  }

  const errors: Record<string, string> = {};
  for (const field of Object.keys(body)) {
    if (!["orderId", "rating", "comment"].includes(field)) {
      errors[field] = "Unsupported field.";
    }
  }

  const orderId = typeof body.orderId === "string" ? body.orderId.trim() : "";
  if (!OBJECT_ID.test(orderId)) {
    errors.orderId = "A valid order is required.";
  }

  const rating = body.rating;
  if (
    typeof rating !== "number" ||
    !Number.isInteger(rating) ||
    rating < 1 ||
    rating > 5
  ) {
    errors.rating = "Choose a whole-number rating from 1 to 5.";
  }

  const comment =
    typeof body.comment === "string"
      ? body.comment.trim().replace(/\r\n?/g, "\n")
      : "";
  if (comment.length < MIN_REVIEW_COMMENT_LENGTH) {
    errors.comment = `Write at least ${MIN_REVIEW_COMMENT_LENGTH} characters.`;
  } else if (comment.length > MAX_REVIEW_COMMENT_LENGTH) {
    errors.comment = `Keep your review to ${MAX_REVIEW_COMMENT_LENGTH} characters or fewer.`;
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: { orderId, rating: rating as number, comment },
  };
}

export function validateReviewPageQuery(
  query: Record<string, unknown>,
):
  | { ok: true; value: ReviewPageQuery }
  | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const page =
    query.page === undefined
      ? 1
      : typeof query.page === "string"
        ? Number(query.page)
        : Number.NaN;
  if (!Number.isInteger(page) || page < 1 || page > 10_000) {
    errors.page = "page must be a whole number between 1 and 10000.";
  }

  const limit =
    query.limit === undefined
      ? DEFAULT_REVIEW_PAGE_SIZE
      : typeof query.limit === "string"
        ? Number(query.limit)
        : Number.NaN;
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > MAX_REVIEW_PAGE_SIZE
  ) {
    errors.limit = `limit must be between 1 and ${MAX_REVIEW_PAGE_SIZE}.`;
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { page, limit } };
}

export function reviewerDisplayName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return parts[0] ?? "Verified buyer";
  const firstName = parts[0]!;
  const lastInitial = Array.from(parts[parts.length - 1]!)[0];
  return lastInitial ? `${firstName} ${lastInitial}.` : firstName;
}
