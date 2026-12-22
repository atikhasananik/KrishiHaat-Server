import type { ObjectId } from "mongodb";
import { db } from "../../config/db.ts";
import type {
  AiBatchResult,
  AiChatMessage,
  AiCropResult,
  AiIntent,
} from "./ai.interface.ts";

/**
 * `ai_conversations` collection (ADR-007: the one sanctioned addition beyond
 * the original five application collections). One document per client-owned
 * conversation, scoped by the owner's email snapshot from the verified token.
 * Per module convention this file holds types + the collection accessor only;
 * all queries live in `ai.service.ts`.
 */
export interface StoredAiMessage extends AiChatMessage {
  createdAt: Date;
  intent?: AiIntent;
  batches?: AiBatchResult[];
  crops?: AiCropResult[];
  suggestions?: string[];
  totalAvailableKg?: number;
}

export interface AiConversationDocument {
  _id?: ObjectId;
  /** Client-generated conversation UUID; unique per user (see indexes). */
  conversationId: string;
  /** Owner email snapshot from the verified JWT — the scoping key. */
  userEmail: string;
  title: string;
  messages: StoredAiMessage[];
  createdAt: Date;
  updatedAt: Date;
}

export function aiConversationsCollection() {
  return db.collection<AiConversationDocument>("ai_conversations");
}
