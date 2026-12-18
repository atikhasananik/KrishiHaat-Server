import type { NextFunction, Request, Response } from "express";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { db } from "../config/db.ts";
import { isSuperAdminEmail, normalizeRole } from "../types/auth.ts";
import { AppError } from "../utils/app-error.ts";

const authBaseUrl = process.env.BETTER_AUTH_URL ?? "http://localhost:8000";

let jwks: ReturnType<typeof createRemoteJWKSet> | undefined;

function getJwks() {
  jwks ??= createRemoteJWKSet(
    new URL("/api/v1/auth/jwks", authBaseUrl),
  );
  return jwks;
}

/**
 * 401 unless a valid Better Auth JWT is present. The user is then
 * reloaded from MongoDB: role and isVerified are authoritative there,
 * never taken from token claims (AUTHORIZATION §1–2).
 */
export async function verifyToken(
  req: Request,
  _res: Response,
  next: NextFunction,
) {
  try {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      throw AppError.unauthorized();
    }

    const token = header.slice("Bearer ".length).trim();
    if (!token) throw AppError.unauthorized();

    const { payload } = await jwtVerify(token, getJwks(), {
      issuer: authBaseUrl,
      audience: authBaseUrl,
    });

    const email = typeof payload.email === "string" ? payload.email : null;
    if (!email) throw AppError.unauthorized("Invalid session token.");

    const stored = await db.collection("users").findOne({ email });
    if (!stored) {
      throw AppError.unauthorized("This account no longer exists.");
    }

    const isSuperAdmin = isSuperAdminEmail(stored.email);
    req.user = {
      id: String(stored._id),
      email: String(stored.email),
      name: String(stored.name ?? ""),
      // Super admin (ADR-005): env-derived; effective role is always
      // admin even if the stored role was never flipped.
      role: isSuperAdmin ? "admin" : normalizeRole(stored.role),
      isVerified: stored.isVerified === true,
      isSuperAdmin,
      farmName:
        typeof stored.farmName === "string" ? stored.farmName : null,
    };

    next();
  } catch (error) {
    if (error instanceof AppError) return next(error);
    return next(AppError.unauthorized("Invalid or expired session."));
  }
}
