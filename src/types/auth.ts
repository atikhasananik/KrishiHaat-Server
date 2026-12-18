/** Roles that exist in the KrishiHaat user model. */
export type AppRole = "user" | "operator" | "admin";

/** Principal attached to the request after verifyToken. */
export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: AppRole;
  isVerified: boolean;
  isSuperAdmin: boolean;
  farmName: string | null;
}

/**
 * The super admin is env-derived, not a stored role (ADR-005): the one
 * account whose email matches SUPER_ADMIN_EMAIL (server .env only) acts
 * as an admin with exclusive role-change rights. Unset env ⇒ nobody.
 */
const SUPER_ADMIN_EMAIL = (process.env.SUPER_ADMIN_EMAIL ?? "")
  .trim()
  .toLowerCase();

export function isSuperAdminEmail(email: unknown): boolean {
  return (
    !!SUPER_ADMIN_EMAIL &&
    typeof email === "string" &&
    email.trim().toLowerCase() === SUPER_ADMIN_EMAIL
  );
}

/** Normalise an arbitrary stored role; anything unknown is a Buyer. */
export function normalizeRole(role: unknown): AppRole {
  return role === "operator" || role === "admin" ? role : "user";
}
