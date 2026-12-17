import type { AuthenticatedUser } from "./auth.ts";

declare global {
  namespace Express {
    interface Request {
      /** Set by verifyToken after the DB user lookup (authoritative). */
      user?: AuthenticatedUser;
    }
  }
}

export {};
