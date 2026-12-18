import type { NextFunction, Request, Response } from "express";
import type { AppRole } from "../types/auth.ts";
import { AppError } from "../utils/app-error.ts";

function currentUser(req: Request) {
  if (!req.user) throw AppError.unauthorized();
  return req.user;
}

/** Role gate on top of verifyToken (403). */
export function requireRole(...roles: AppRole[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    try {
      const user = currentUser(req);
      if (!roles.includes(user.role)) {
        throw AppError.forbidden(
          "This resource belongs to a different account type.",
        );
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

export const requireUser = requireRole("user");
export const requireOperator = requireRole("operator");
export const requireAdmin = requireRole("admin");

/** Only the env-derived super admin (ADR-005) may pass — 403 otherwise. */
export function requireSuperAdmin(
  req: Request,
  _res: Response,
  next: NextFunction,
) {
  try {
    const user = currentUser(req);
    if (!user.isSuperAdmin) {
      throw AppError.forbidden(
        "Only the super admin can change account roles.",
      );
    }
    next();
  } catch (error) {
    next(error);
  }
}

/** Operators may only create/manage harvests once an admin verified them (BR-021). */
export function requireVerifiedOperator(
  req: Request,
  _res: Response,
  next: NextFunction,
) {
  try {
    const user = currentUser(req);
    if (user.role !== "operator") {
      throw AppError.forbidden(
        "This resource belongs to a different account type.",
      );
    }
    if (!user.isVerified) {
      throw AppError.forbidden(
        "Your operator account is awaiting verification.",
      );
    }
    next();
  } catch (error) {
    next(error);
  }
}
