/**
 * Role-assignment policy for Better Auth user lifecycle hooks (KH-AUD-01).
 *
 * Pure and DB-free so the rules can be unit-tested without importing the
 * auth instance or any database/client construction. `auth.ts` wires these
 * helpers into `databaseHooks.user.create.before` / `update.before`.
 *
 * Policy:
 * - Registration may request only `user` or `operator`; `admin` and any
 *   other explicit value are rejected, never silently coerced.
 * - No role at all preserves the existing default (`user`).
 * - The env-derived super administrator (ADR-005) is always `admin`,
 *   regardless of the requested role — identity is proven by account
 *   ownership (password/OAuth), not by the client-supplied value.
 * - A user update must never carry a `role` field: roles change only via
 *   the super-admin REST endpoint (PATCH /admin/users/:id/role).
 */

export type { AppRole } from "../../types/auth.ts";

export type RegistrationResolution =
  | { ok: true; role: "user" | "operator" | "admin" }
  | { ok: false; message: string };

const INVALID_ROLE_MESSAGE = "Role must be 'user' or 'operator'.";

/**
 * Resolve the role a new account may be created with.
 *
 * @param requestedRole Raw client-supplied value (any JSON type).
 * @param isSuperAdminEmail Whether the account email is the env-configured
 *   super administrator (computed by the caller via `isSuperAdminEmail`).
 */
export function resolveRegistrationRole(
  requestedRole: unknown,
  isSuperAdminEmail: boolean,
): RegistrationResolution {
  if (isSuperAdminEmail) return { ok: true, role: "admin" };
  if (requestedRole === undefined || requestedRole === "user") {
    return { ok: true, role: "user" };
  }
  if (requestedRole === "operator") return { ok: true, role: "operator" };
  return { ok: false, message: INVALID_ROLE_MESSAGE };
}

/**
 * Returns "role" when an update payload attempts to set the role field,
 * otherwise null. Any presence of the key is a violation — including
 * resending the current role — because profile updates never legitimately
 * carry `role` (see profile-form client: name/image/contacts only).
 */
export function roleUpdateViolation(data: unknown): "role" | null {
  if (
    data !== null &&
    typeof data === "object" &&
    "role" in data &&
    (data as Record<string, unknown>).role !== undefined
  ) {
    return "role";
  }
  return null;
}
