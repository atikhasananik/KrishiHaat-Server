import { db } from "../../config/db.ts";
import { getGroqClient, getGroqModel } from "../../config/groq.config.ts";
import { AppError } from "../../utils/app-error.ts";
import type { AiChatMessage } from "./ai.interface.ts";
import {
  aiConversationsCollection,
  type AiConversationDocument,
} from "./ai.model.ts";
import { KRISHI_AI_SYSTEM_PROMPT } from "./ai.system-prompt.ts";

/** How many open batches are included in the AI context per request. */
const MAX_GROUNDING_BATCHES = 12;

const UNAVAILABLE_MESSAGE =
  "Krishi AI is not available right now. Please try again later.";
const BUSY_MESSAGE =
  "Krishi AI is busy right now. Please wait a moment and try again.";

interface GroundingBatch {
  title?: unknown;
  cropName?: unknown;
  district?: unknown;
  farmName?: unknown;
  harvestDate?: unknown;
  pricePerKg?: unknown;
  minOrderKg?: unknown;
  deliveryCharge?: unknown;
  totalKg?: unknown;
  availableKg?: unknown;
}

function formatDateValue(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === "string" && value.length >= 10) return value.slice(0, 10);
  return "date not specified";
}

function formatNumber(value: unknown): string {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : "?";
}

function formatString(value: unknown): string {
  return typeof value === "string" && value.trim() ? value.trim() : "Unknown";
}

function formatBatchLine(batch: GroundingBatch): string {
  const title = formatString(batch.title).slice(0, 80);
  return (
    `- ${title} (${formatString(batch.cropName)}) by ${formatString(batch.farmName)}, ` +
    `${formatString(batch.district)}: ${formatNumber(batch.pricePerKg)} BDT/kg, ` +
    `${formatNumber(batch.availableKg)} kg available (of ${formatNumber(batch.totalKg)} kg), ` +
    `harvest ${formatDateValue(batch.harvestDate)}, ` +
    `minimum order ${formatNumber(batch.minOrderKg)} kg, ` +
    `delivery charge ${formatNumber(batch.deliveryCharge)} BDT.`
  );
}

function todayInBangladesh(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/**
 * Live grounding block from real open batches (soonest harvest first),
 * headed by today's date so "upcoming / this month" questions are judged
 * against harvest dates correctly. Failures degrade to an honest
 * "unavailable" note — the assistant is instructed never to invent
 * availability from stale or missing data.
 */
async function buildGroundingContext(): Promise<string> {
  const dateLine = `Today's date in Bangladesh: ${todayInBangladesh()}.`;
  try {
    const batches = (await db
      .collection("batches")
      .find({ status: "open", availableKg: { $gt: 0 } })
      .sort({ harvestDate: 1, _id: 1 })
      .limit(MAX_GROUNDING_BATCHES)
      .toArray()) as GroundingBatch[];

    if (batches.length === 0) {
      return `${dateLine}\nLive KrishiHaat data: there are currently no open harvest batches with available quantity. If the user asks for a batch, say so plainly and suggest checking the Harvest Batches page later.`;
    }

    return [
      dateLine,
      "Live KrishiHaat data — current open harvest batches (use ONLY these for availability, prices, and quantities; if the user asks about something not listed here, say you do not have that information):",
      ...batches.map(formatBatchLine),
    ].join("\n");
  } catch {
    console.warn("[ai] could not load open batches for grounding context");
    return `${dateLine}\nLive batch data is unavailable right now. Do not claim that any batch is available; suggest checking the Harvest Batches page directly.`;
  }
}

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
}): Promise<void> {
  const now = new Date();
  const messages = [
    ...input.messages.map((m) => ({ role: m.role, content: m.content, createdAt: now })),
    { role: "assistant" as const, content: input.reply, createdAt: now },
  ];
  await aiConversationsCollection().updateOne(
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

/**
 * Generates the next Krishi AI reply for a validated conversation.
 * The client sends history each request; successful exchanges are then
 * persisted by `persistExchange` (ADR-007). All provider failures become
 * friendly 502s (API-SPEC D-API-6 pattern) — no internals reach the client.
 */
export async function generateReply(messages: AiChatMessage[]): Promise<string> {
  const client = getGroqClient();
  if (!client) throw new AppError(502, UNAVAILABLE_MESSAGE);

  const grounding = await buildGroundingContext();
  const systemPrompt = `${KRISHI_AI_SYSTEM_PROMPT}\n\n${grounding}`;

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
