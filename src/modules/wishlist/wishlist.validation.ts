const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

export const DEFAULT_WISHLIST_PAGE_SIZE = 20;
export const MAX_WISHLIST_PAGE_SIZE = 50;

export interface WishlistListQuery {
  page: number;
  limit: number;
}

export type QueryValidation<T> =
  | { ok: true; value: T }
  | { ok: false; errors: Record<string, string> };

export function isObjectIdString(value: unknown): value is string {
  return typeof value === "string" && OBJECT_ID.test(value);
}

/**
 * Personal list query. The owner is never part of the query: the filter
 * is built only from the authenticated principal (see service), so any
 * client-supplied userId is ignored by construction.
 */
export function validateWishlistListQuery(
  query: Record<string, unknown>,
): QueryValidation<WishlistListQuery> {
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
      ? DEFAULT_WISHLIST_PAGE_SIZE
      : typeof query.limit === "string"
        ? Number(query.limit)
        : Number.NaN;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_WISHLIST_PAGE_SIZE) {
    errors.limit = `limit must be between 1 and ${MAX_WISHLIST_PAGE_SIZE}.`;
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { page, limit } };
}
