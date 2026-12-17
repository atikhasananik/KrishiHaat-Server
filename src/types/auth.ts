/** Roles that exist in the KrishiHaat user model. */
export type AppRole = "user" | "operator" | "admin";

/** Principal attached to the request after verifyToken. */
export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: AppRole;
  isVerified: boolean;
  farmName: string | null;
}

/** Normalise an arbitrary stored role; anything unknown is a Buyer. */
export function normalizeRole(role: unknown): AppRole {
  return role === "operator" || role === "admin" ? role : "user";
}
