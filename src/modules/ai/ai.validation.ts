import type { AiChatMessage, AiChatRequest } from "./ai.interface.ts";

/** Request limits for the public chat endpoint (abuse + cost control). */
export const MAX_CHAT_MESSAGES = 50;
export const MAX_CHAT_CONTENT_LENGTH = 2000;

const ALLOWED_ROLES: readonly string[] = ["user", "assistant"];

/** Client conversation ids are UUIDs; cap generously but finitely. */
export const MAX_CONVERSATION_ID_LENGTH = 64;

/**
 * Validates `POST /api/v1/ai/chat` bodies in the house style
 * (`{ ok: true, value } | { ok: false, errors }`). Only `messages` and
 * `conversationId` are accepted at the top level, and only `role`/`content`
 * per message — the client can never inject a system prompt or extra fields.
 */
export function validateChatRequest(
  body: unknown,
):
  | { ok: true; value: AiChatRequest }
  | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, errors: { messages: "A messages array is required." } };
  }

  const fields = Object.keys(body);
  for (const field of fields) {
    if (field !== "messages" && field !== "conversationId") {
      errors[field] = "Unsupported field.";
    }
  }

  const rawConversationId = (body as { conversationId?: unknown }).conversationId;
  const conversationId =
    typeof rawConversationId === "string" ? rawConversationId.trim() : "";
  if (!conversationId || conversationId.length > MAX_CONVERSATION_ID_LENGTH) {
    errors.conversationId = "A conversationId is required.";
  }

  const rawMessages = (body as { messages?: unknown }).messages;
  if (!Array.isArray(rawMessages) || rawMessages.length === 0) {
    errors.messages = "Send at least one message.";
    return { ok: false, errors };
  }
  if (rawMessages.length > MAX_CHAT_MESSAGES) {
    errors.messages = `Send at most ${MAX_CHAT_MESSAGES} messages per request.`;
    return { ok: false, errors };
  }

  const messages: AiChatMessage[] = [];
  rawMessages.forEach((raw, index) => {
    const at = `messages[${index}]`;
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      errors[at] = "Each message must be an object with role and content.";
      return;
    }

    for (const field of Object.keys(raw)) {
      if (field !== "role" && field !== "content") {
        errors[`${at}.${field}`] = "Unsupported field.";
      }
    }

    const { role, content } = raw as { role?: unknown; content?: unknown };

    if (typeof role !== "string" || !ALLOWED_ROLES.includes(role)) {
      errors[`${at}.role`] =
        role === "system"
          ? "System messages are set by the server."
          : "Role must be user or assistant.";
      return;
    }
    if (typeof content !== "string" || content.trim().length === 0) {
      errors[`${at}.content`] = "Message content must not be empty.";
      return;
    }
    if (content.length > MAX_CHAT_CONTENT_LENGTH) {
      errors[`${at}.content`] = `Messages are limited to ${MAX_CHAT_CONTENT_LENGTH} characters.`;
      return;
    }

    messages.push({ role: role as AiChatMessage["role"], content: content.trim() });
  });

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  if (messages[messages.length - 1]?.role !== "user") {
    return {
      ok: false,
      errors: { messages: "The last message must come from the user." },
    };
  }

  return { ok: true, value: { conversationId, messages } };
}
