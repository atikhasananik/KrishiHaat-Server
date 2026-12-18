import type { AppRole } from "../../types/auth.ts";

/** Roles accepted by the admin user endpoints (mirrors the stored AppRole). */
export const USER_ROLES: readonly string[] = ["user", "operator", "admin"];

/** Optional ?role= filter value; undefined when absent/empty. */
export function parseRoleQuery(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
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
