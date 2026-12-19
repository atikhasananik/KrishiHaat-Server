import { rateLimit } from "express-rate-limit";
import { sendError } from "../../utils/api-response.ts";

/**
 * Per-IP limit for the public (guest-accessible) chat endpoint: protects the
 * Groq quota from anonymous abuse. Applied to /ai/chat only; every other
 * route keeps its existing auth-based protection.
 */
export const chatRateLimiter = rateLimit({
  windowMs: 60_000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, res) => {
    sendError(
      res,
      429,
      "You are sending messages too quickly. Please wait a moment and try again.",
    );
  },
});
