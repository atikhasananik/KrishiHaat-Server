/** Roles the chat endpoint accepts from the client. The system prompt is
 *  always added server-side — a client-supplied "system" message is rejected. */
export type AiRole = "user" | "assistant";

export interface AiChatMessage {
  role: AiRole;
  content: string;
}

export interface AiChatRequest {
  messages: AiChatMessage[];
}

export interface AiChatResponse {
  reply: string;
}
