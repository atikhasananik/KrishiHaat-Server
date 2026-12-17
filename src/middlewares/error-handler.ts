import type { NextFunction, Request, Response } from "express";
import { AppError } from "../utils/app-error.ts";
import { sendError } from "../utils/api-response.ts";

/** 404 envelope for unmatched API routes. */
export function notFoundHandler(req: Request, res: Response) {
  return sendError(res, 404, `No route matches ${req.method} ${req.path}.`);
}

/**
 * Central 4-arg error handler (must be registered last). Known
 * AppErrors keep their status/message; everything else is logged and
 * reported as a generic 500 without leaking internals.
 */
export function errorHandler(
  error: unknown,
  _req: Request,
  res: Response,
  next: NextFunction,
) {
  if (res.headersSent) return next(error);

  if (error instanceof AppError) {
    return sendError(res, error.statusCode, error.message, error.errors);
  }

  console.error("[api] unhandled error:", error);
  return sendError(res, 500, "Something went wrong on our side.");
}
