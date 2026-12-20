import { getGroqClient, getGroqModel } from "../../config/groq.config.ts";
import { AppError } from "../../utils/app-error.ts";
import {
  searchAvailableBatchesForAi,
  type AiBatchSearchCriteria,
} from "../batches/batches.service.ts";
import type {
  AiBatchResult,
  AiChatMessage,
  AiChatResponse,
} from "./ai.interface.ts";
import { parseAiIntent } from "./ai.intent.ts";
import {
  aiConversationsCollection,
  type AiConversationDocument,
} from "./ai.model.ts";
import { KRISHI_AI_SYSTEM_PROMPT } from "./ai.system-prompt.ts";

const UNAVAILABLE_MESSAGE =
  "Krishi AI is not available right now. Please try again later.";
const BUSY_MESSAGE =
  "Krishi AI is busy right now. Please wait a moment and try again.";

/** Conversation title from the first user message (mirrors the client). */
function deriveConversationTitle(messages: AiChatMessage[]): string {
  const firstUser = messages.find((m) => m.role === "user");
  const trimmed = (firstUser?.content ?? "New conversation").replace(/\s+/g, " ").trim();
  return trimmed.length > 42 ? `${trimmed.slice(0, 42)}…` : trimmed || "New conversation";
}

/**
 * Persists one successful exchange (client history + new reply) under the
 * owner's email, replacing the stored transcript. Best-effort by design:
 * the caller logs and swallows failures because the client keeps its own
 * local copy and the next successful send re-upserts (self-healing).
 */
export async function persistExchange(input: {
  userEmail: string;
  conversationId: string;
  messages: AiChatMessage[];
  reply: string;
  intent: AiChatResponse["intent"];
  batches: AiBatchResult[];
}): Promise<void> {
  const now = new Date();
  const collection = aiConversationsCollection();
  const priorConversation = await collection.findOne(
    { conversationId: input.conversationId, userEmail: input.userEmail },
    { projection: { messages: 1 } },
  );
  const priorMessages = priorConversation?.messages ?? [];
  let priorCursor = 0;
  const messages = input.messages.map((message) => {
    const priorIndex = priorMessages.findIndex(
      (prior, index) =>
        index >= priorCursor &&
        prior.role === message.role &&
        prior.content === message.content,
    );
    const prior = priorIndex >= 0 ? priorMessages[priorIndex] : undefined;
    if (priorIndex >= 0) priorCursor = priorIndex + 1;
    return {
      ...message,
      createdAt: prior?.createdAt ?? now,
      ...(message.role === "assistant" && prior?.batches
        ? { intent: prior.intent, batches: prior.batches }
        : {}),
    };
  });
  messages.push({
    role: "assistant",
    content: input.reply,
    createdAt: now,
    intent: input.intent,
    batches: input.batches,
  });
  await collection.updateOne(
    { conversationId: input.conversationId, userEmail: input.userEmail },
    {
      $set: {
        title: deriveConversationTitle(input.messages),
        messages,
        updatedAt: now,
      },
      $setOnInsert: {
        conversationId: input.conversationId,
        userEmail: input.userEmail,
        createdAt: now,
      },
    },
    { upsert: true },
  );
}

export async function getConversationsForUser(
  userEmail: string,
): Promise<AiConversationDocument[]> {
  return aiConversationsCollection()
    .find({ userEmail })
    .sort({ updatedAt: -1 })
    .limit(20)
    .toArray();
}

export async function getConversationForUser(
  userEmail: string,
  conversationId: string,
): Promise<AiConversationDocument | null> {
  return aiConversationsCollection().findOne({ conversationId, userEmail });
}

export async function deleteConversationForUser(
  userEmail: string,
  conversationId: string,
): Promise<boolean> {
  const result = await aiConversationsCollection().deleteOne({
    conversationId,
    userEmail,
  });
  return result.deletedCount > 0;
}

function providerErrorStatus(error: unknown): number | undefined {
  if (typeof error === "object" && error !== null && "status" in error) {
    const status = (error as { status?: unknown }).status;
    return typeof status === "number" ? status : undefined;
  }
  return undefined;
}

function toAiBatchResult(batch: Awaited<ReturnType<typeof searchAvailableBatchesForAi>>[number]): AiBatchResult {
  return {
    _id: batch._id!.toString(),
    title: batch.title,
    cropName: batch.cropName,
    category: batch.category,
    image: batch.image,
    district: batch.district,
    harvestDate: batch.harvestDate.toISOString(),
    totalKg: batch.totalKg,
    availableKg: batch.availableKg,
    pricePerKg: batch.pricePerKg,
    minOrderKg: batch.minOrderKg,
    deliveryCharge: batch.deliveryCharge,
    status: "open",
    farmName: batch.farmName,
    averageRating: batch.averageRating,
    totalReviews: batch.totalReviews,
    soldOut: false,
  };
}

function productGroundingContext(batches: AiBatchResult[]): string {
  const results = batches.map((batch) => ({
    batchId: batch._id,
    title: batch.title,
    cropName: batch.cropName,
    category: batch.category,
    farmName: batch.farmName,
    district: batch.district,
    harvestDate: batch.harvestDate,
    pricePerKg: batch.pricePerKg,
    availableKg: batch.availableKg,
    totalKg: batch.totalKg,
    minOrderKg: batch.minOrderKg,
    deliveryCharge: batch.deliveryCharge,
    status: batch.status,
  }));
  return `Verified live MongoDB search results (JSON):\n${JSON.stringify({
    intent: "product_search",
    results,
  })}`;
}

function noMatchReply(message: string): string {
  return /\p{Script=Bengali}/u.test(message)
    ? "দুঃখিত, এই মুহূর্তে মিলে এমন কোনো খোলা ও মজুত থাকা ব্যাচ খুঁজে পাইনি। পরে আবার Harvest Batches পেজে দেখুন।"
    : "Sorry, I couldn't find any matching batches that are currently open and in stock. Please check the Harvest Batches page again later.";
}

function marketplaceFallback(message: string, count: number): string {
  if (/\p{Script=Bengali}/u.test(message)) {
    return `আপনার অনুরোধের সঙ্গে মেলে এমন ${count}টি খোলা ব্যাচ পেয়েছি। অর্ডারের আগে ব্যাচের পাতায় বর্তমান মজুত দেখে নিন।`;
  }
  return `I found ${count} open batch${count === 1 ? "" : "es"} matching your request. Check each batch page for current availability before ordering.`;
}

function safeFailureLabel(error: unknown): string {
  const name = error instanceof Error ? error.name : "error";
  return name.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40) || "error";
}

interface AnswerDependencies {
  searchBatches: (
    criteria: AiBatchSearchCriteria,
  ) => Promise<AiBatchResult[]>;
  generate: (messages: AiChatMessage[], grounding?: string) => Promise<string>;
}

const answerDependencies: AnswerDependencies = {
  searchBatches: async (criteria) =>
    (await searchAvailableBatchesForAi(criteria)).map(toAiBatchResult),
  generate: generateReply,
};

/** Search first for marketplace intents, then generate a grounded answer. */
export async function answerChat(
  messages: AiChatMessage[],
  dependencies: AnswerDependencies = answerDependencies,
): Promise<AiChatResponse> {
  const latestUserMessage = [...messages].reverse().find((message) => message.role === "user");
  if (!latestUserMessage) {
    throw AppError.badRequest("Send a message to Krishi AI.");
  }

  const parsedIntent = parseAiIntent(latestUserMessage.content);
  if (parsedIntent.intent === "general_agriculture") {
    return {
      reply: await dependencies.generate(messages),
      intent: parsedIntent.intent,
      batches: [],
    };
  }

  let batches: AiBatchResult[];
  try {
    batches = await dependencies.searchBatches(parsedIntent.criteria);
  } catch (error) {
    console.error(`[ai] live batch search failed (${safeFailureLabel(error)})`);
    throw new AppError(
      503,
      "Live harvest listings are unavailable right now. Please try again shortly.",
    );
  }

  if (batches.length === 0) {
    return {
      reply: noMatchReply(latestUserMessage.content),
      intent: parsedIntent.intent,
      batches: [],
    };
  }

  try {
    return {
      reply: await dependencies.generate(
        messages,
        productGroundingContext(batches),
      ),
      intent: parsedIntent.intent,
      batches,
    };
  } catch (error) {
    console.warn(`[ai] using grounded batch reply fallback (${safeFailureLabel(error)})`);
    return {
      reply: marketplaceFallback(latestUserMessage.content, batches.length),
      intent: parsedIntent.intent,
      batches,
    };
  }
}

/**
 * Generates the next Krishi AI reply for a validated conversation.
 * The client sends history each request; successful exchanges are then
 * persisted by `persistExchange` (ADR-007). All provider failures become
 * friendly 502s (API-SPEC D-API-6 pattern) — no internals reach the client.
 */
export async function generateReply(
  messages: AiChatMessage[],
  grounding?: string,
): Promise<string> {
  const client = getGroqClient();
  if (!client) throw new AppError(502, UNAVAILABLE_MESSAGE);

  const systemPrompt = grounding
    ? `${KRISHI_AI_SYSTEM_PROMPT}\n\n${grounding}`
    : KRISHI_AI_SYSTEM_PROMPT;

  try {
    const completion = await client.chat.completions.create(
      {
        model: getGroqModel(),
        temperature: 0.7,
        max_completion_tokens: 1024,
        messages: [
          { role: "system", content: systemPrompt },
          ...messages.map((m) => ({ role: m.role, content: m.content })),
        ],
      },
      { timeout: 30_000, maxRetries: 1 },
    );

    const reply = completion.choices[0]?.message?.content?.trim();
    if (!reply) throw new AppError(502, BUSY_MESSAGE);
    return reply;
  } catch (error) {
    if (error instanceof AppError) throw error;

    const status = providerErrorStatus(error);
    const name = error instanceof Error ? error.name : "";
    // Log status/name only — never the key or message contents.
    console.error(`[ai] Groq request failed (status: ${status ?? "unknown"}, ${name || "error"})`);

    if (status === 429) throw new AppError(502, BUSY_MESSAGE);
    if (name.toLowerCase().includes("timeout")) {
      throw new AppError(502, "Krishi AI took too long to respond. Please try again.");
    }
    throw new AppError(502, "Krishi AI could not answer right now. Please try again.");
  }
}
