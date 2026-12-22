import type { Request, Response } from "express";
import { sendSuccess } from "../../utils/api-response.ts";
import { AppError } from "../../utils/app-error.ts";
import type { AuthenticatedUser } from "../../types/auth.ts";
import type { AiConversationDocument } from "./ai.model.ts";
import * as aiService from "./ai.service.ts";
import { validateChatRequest } from "./ai.validation.ts";

function toConversationDto(doc: AiConversationDocument) {
  return {
    conversationId: doc.conversationId,
    title: doc.title,
    updatedAt: doc.updatedAt.toISOString(),
    messages: doc.messages.map((m) => ({
      role: m.role,
      content: m.content,
      createdAt: m.createdAt.toISOString(),
      ...(m.intent ? { intent: m.intent } : {}),
      ...(m.batches ? { batches: m.batches } : {}),
      ...(m.crops ? { crops: m.crops } : {}),
      ...(m.suggestions ? { suggestions: m.suggestions } : {}),
      ...(m.totalAvailableKg !== undefined
        ? { totalAvailableKg: m.totalAvailableKg }
        : {}),
    })),
  };
}

function conversationIdParam(req: Request): string {
  const id = req.params.id;
  if (typeof id !== "string" || !id.trim() || id.length > 64) {
    throw AppError.notFound("Conversation not found.");
  }
  return id;
}

/**
 * POST /api/v1/ai/chat — login-only (Buyer/Operator; ADR-007).
 * Validates the body, generates the reply, persists the exchange under the
 * caller's email, and replies in the envelope. Persistence failure never
 * loses the reply (logged; the client keeps its local copy and the next
 * successful send re-upserts the full transcript).
 */
export async function chatWithAi(req: Request, res: Response) {
  const user = req.user as AuthenticatedUser;

  const parsed = validateChatRequest(req.body);
  if (!parsed.ok) {
    throw AppError.badRequest("Please check your message and try again.", parsed.errors);
  }

  const response = await aiService.answerChat(parsed.value.messages);

  try {
    await aiService.persistExchange({
      userEmail: user.email,
      conversationId: parsed.value.conversationId,
      messages: parsed.value.messages,
      reply: response.reply,
      intent: response.intent,
      batches: response.batches,
      crops: response.crops,
      suggestions: response.suggestions,
      totalAvailableKg: response.totalAvailableKg,
    });
  } catch (error) {
    console.warn("[ai] could not persist conversation:", error instanceof Error ? error.message : error);
  }

  return sendSuccess(res, response, "AI response generated successfully");
}

/** GET /api/v1/ai/conversations — the caller's saved chats, newest first. */
export async function listConversations(req: Request, res: Response) {
  const user = req.user as AuthenticatedUser;
  const docs = await aiService.getConversationsForUser(user.email);
  return sendSuccess(res, docs.map(toConversationDto), "Conversations fetched successfully.");
}

/** GET /api/v1/ai/conversations/:id — own conversation only (else 404). */
export async function getConversation(req: Request, res: Response) {
  const user = req.user as AuthenticatedUser;
  const doc = await aiService.getConversationForUser(user.email, conversationIdParam(req));
  if (!doc) throw AppError.notFound("Conversation not found.");
  return sendSuccess(res, toConversationDto(doc), "Conversation fetched successfully.");
}

/** DELETE /api/v1/ai/conversations/:id — own conversation only (else 404). */
export async function deleteConversation(req: Request, res: Response) {
  const user = req.user as AuthenticatedUser;
  const deleted = await aiService.deleteConversationForUser(
    user.email,
    conversationIdParam(req),
  );
  if (!deleted) throw AppError.notFound("Conversation not found.");
  return sendSuccess(res, { deleted: true }, "Conversation deleted.");
}
