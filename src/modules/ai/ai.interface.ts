import type { CropCategory } from "../crops/crops.model.ts";
import type { AiIntent } from "./ai.intent.ts";

/** Roles the chat endpoint accepts from the client. The system prompt is
 *  always added server-side — a client-supplied "system" message is rejected. */
export type AiRole = "user" | "assistant";

export interface AiChatMessage {
  role: AiRole;
  content: string;
}

export interface AiChatRequest {
  /** Client-generated conversation UUID; the exchange is persisted under it. */
  conversationId: string;
  messages: AiChatMessage[];
}

export type { AiIntent } from "./ai.intent.ts";

/** Public, bounded batch facts for chat cards and grounded model context. */
export interface AiBatchResult {
  _id: string;
  title: string;
  cropName: string;
  category: CropCategory;
  image: string;
  district: string;
  harvestDate: string;
  totalKg: number;
  availableKg: number;
  pricePerKg: number;
  minOrderKg: number;
  deliveryCharge: number;
  status: "open";
  farmName: string;
  averageRating: number;
  totalReviews: number;
  soldOut: false;
}

export interface AiChatResponse {
  reply: string;
  intent: AiIntent;
  batches: AiBatchResult[];
}
