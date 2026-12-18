import type { AppRole } from "../../types/auth.ts";

/** Roles accepted by the admin user endpoints (mirrors the stored AppRole). */
export const USER_ROLES: readonly string[] = ["user", "operator", "admin"];

export interface AdminUsersQuery {
  search?: string;
  role?: string;
  sortBy: "name" | "createdAt";
  sortOrder: "asc" | "desc";
}

export function validateAdminUsersQuery(
  query: Record<string, unknown>,
):
  | { ok: true; value: AdminUsersQuery }
  | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};

  let search: string | undefined;
  if (query.search !== undefined) {
    if (typeof query.search !== "string") {
      errors.search = "Search must be a single text value.";
    } else {
      const trimmed = query.search.trim();
      if (trimmed.length > 120) {
        errors.search = "Search must be 120 characters or fewer.";
      } else {
        search = trimmed || undefined;
      }
    }
  }

  let role: string | undefined;
  if (query.role !== undefined) {
    if (typeof query.role !== "string") {
      errors.role = "Role must be a single value.";
    } else if (query.role && !isKnownRole(query.role)) {
      errors.role = "Unknown role filter.";
    } else {
      role = query.role || undefined;
    }
  }

  const sortBy =
    query.sortBy === undefined || query.sortBy === ""
      ? "createdAt"
      : query.sortBy;
  if (typeof sortBy !== "string" || !["name", "createdAt"].includes(sortBy)) {
    errors.sortBy = "Sort by must be name or createdAt.";
  }

  const defaultSortOrder = sortBy === "name" ? "asc" : "desc";
  const sortOrder =
    query.sortOrder === undefined || query.sortOrder === ""
      ? defaultSortOrder
      : query.sortOrder;
  if (
    typeof sortOrder !== "string" ||
    !["asc", "desc"].includes(sortOrder)
  ) {
    errors.sortOrder = "Sort order must be asc or desc.";
  }
  if (sortBy === "name" && sortOrder === "desc") {
    errors.sortOrder = "Name sorting is supported in ascending order only.";
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  return {
    ok: true,
    value: {
      search,
      role,
      sortBy: sortBy as AdminUsersQuery["sortBy"],
      sortOrder: sortOrder as AdminUsersQuery["sortOrder"],
    },
  };
}

export function isKnownRole(role: string): boolean {
  return USER_ROLES.includes(role);
}

/** {isVerified: boolean} body field; null when missing or not a boolean. */
export function parseIsVerified(body: unknown): boolean | null {
  const value = (body as { isVerified?: unknown } | null)?.isVerified;
  return typeof value === "boolean" ? value : null;
}

/** {role} body field for role changes; null when missing/unknown. */
export function parseRoleBody(body: unknown): AppRole | null {
  const role = (body as { role?: unknown } | null)?.role;
  return typeof role === "string" && USER_ROLES.includes(role)
    ? (role as AppRole)
    : null;
}
