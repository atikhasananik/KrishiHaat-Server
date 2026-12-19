import type { Request, Response } from "express";
import { sendSuccess } from "../../utils/api-response.ts";
import { AppError } from "../../utils/app-error.ts";
import * as aiService from "./ai.service.ts";
import { validateChatRequest } from "./ai.validation.ts";

/**
 * POST /api/v1/ai/chat — public (guests included) by owner decision.
 * Validates the body, delegates to the service, replies in the envelope.
 * Validation/provider failures become AppErrors for the central handler.
 */
export async function chatWithAi(req: Request, res: Response) {
  const parsed = validateChatRequest(req.body);
  if (!parsed.ok) {
    throw AppError.badRequest("Please check your message and try again.", parsed.errors);
  }

  const reply = await aiService.generateReply(parsed.value.messages);
  return sendSuccess(res, { reply }, "AI response generated successfully");
}
