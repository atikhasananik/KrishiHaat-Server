import type { Response } from "express";

/** `{ success, message, data }` success envelope (API-SPEC §1). */
export function sendSuccess<T>(
  res: Response,
  data: T,
  message = "OK",
  statusCode = 200,
) {
  return res.status(statusCode).json({ success: true, message, data });
}

/** `{ success: false, message, errors? }` error envelope. */
export function sendError(
  res: Response,
  statusCode: number,
  message: string,
  errors?: Record<string, string>,
) {
  return res.status(statusCode).json({
    success: false,
    message,
    ...(errors ? { errors } : {}),
  });
}
