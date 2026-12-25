import { getGroqClient, getGroqModel } from "../../config/groq.config.ts";
import { AppError } from "../../utils/app-error.ts";
import {
  listAvailableCropsForAi,
  searchAvailableBatchesForAi,
  summarizeAvailableBatchesForAi,
  type AiBatchSearchCriteria,
  type AiCropSummary,
} from "../batches/batches.service.ts";
import type {
  AiBatchResult,
  AiChatMessage,
  AiChatResponse,
  AiCropResult,
} from "./ai.interface.ts";
import { parseAiIntent, type ParsedAiIntent, type SearchAiIntent } from "./ai.intent.ts";
import {
  aiConversationsCollection,
  type AiConversationDocument,
} from "./ai.model.ts";
import { KRISHI_AI_SYSTEM_PROMPT } from "./ai.system-prompt.ts";

const UNAVAILABLE_MESSAGE =
  "Krishi AI is not available right now. Please try again later.";
const BUSY_MESSAGE =
  "Krishi AI is busy right now. Please wait a moment and try again.";
const DB_UNAVAILABLE_MESSAGE =
  "Live harvest listings are unavailable right now. Please try again shortly.";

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
  crops?: AiCropResult[];
  suggestions?: string[];
  totalAvailableKg?: number;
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
        ? {
            intent: prior.intent,
            batches: prior.batches,
            ...(prior.crops ? { crops: prior.crops } : {}),
            ...(prior.suggestions ? { suggestions: prior.suggestions } : {}),
            ...(prior.totalAvailableKg !== undefined
              ? { totalAvailableKg: prior.totalAvailableKg }
              : {}),
          }
        : {}),
    };
  });
  messages.push({
    role: "assistant",
    content: input.reply,
    createdAt: now,
    intent: input.intent,
    batches: input.batches,
    ...(input.crops ? { crops: input.crops } : {}),
    ...(input.suggestions ? { suggestions: input.suggestions } : {}),
    ...(input.totalAvailableKg !== undefined
      ? { totalAvailableKg: input.totalAvailableKg }
      : {}),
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

function isBengaliMessage(message: string): boolean {
  return /\p{Script=Bengali}/u.test(message);
}

/** Safe operational log: intent/criteria shape/counts only — never raw text, PII or keys. */
function logAi(
  event: string,
  intent: string,
  criteria?: AiBatchSearchCriteria,
  hits?: number,
): void {
  const parts = [
    `[ai] ${event}`,
    `intent=${intent}`,
    ...(criteria
      ? [
          `terms=${criteria.terms.join(",") || "-"}`,
          ...(criteria.category ? [`category=${criteria.category}`] : []),
          ...(criteria.district ? [`district=${criteria.district}`] : []),
          ...(criteria.maxPricePerKg
            ? [`maxPrice=${criteria.maxPricePerKg.value}`]
            : []),
          `sort=${criteria.sortBy}`,
        ]
      : []),
    ...(hits !== undefined ? [`hits=${hits}`] : []),
  ];
  console.info(parts.join(" "));
}

function productGroundingContext(
  batches: AiBatchResult[],
  criteria: AiBatchSearchCriteria,
  totals?: { batchCount: number; totalAvailableKg: number },
): string {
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
    appliedCriteria: {
      terms: criteria.terms,
      ...(criteria.category ? { category: criteria.category } : {}),
      ...(criteria.district ? { district: criteria.district } : {}),
      ...(criteria.maxPricePerKg
        ? { maxPricePerKg: criteria.maxPricePerKg }
        : {}),
      ...(criteria.minPricePerKg
        ? { minPricePerKg: criteria.minPricePerKg }
        : {}),
      ...(criteria.availableKg ? { availableKg: criteria.availableKg } : {}),
      sortBy: criteria.sortBy,
    },
    ...(totals
      ? {
          matchingBatches: totals.batchCount,
          totalAvailableKg: totals.totalAvailableKg,
        }
      : {}),
    results,
  })}`;
}

function noMatchReply(message: string): string {
  return isBengaliMessage(message)
    ? "দুঃখিত, এই মুহূর্তে মিলে এমন কোনো খোলা ও মজুত থাকা ব্যাচ খুঁজে পাইনি। পরে আবার Harvest Batches পেজে দেখুন।"
    : "Sorry, I couldn't find any matching batches that are currently open and in stock. Please check the Harvest Batches page again later.";
}

/** Deterministic follow-up prompts the client renders as clickable chips. */
function noMatchSuggestions(
  criteria: AiBatchSearchCriteria,
  message: string,
): string[] {
  if (isBengaliMessage(message)) {
    return ["সব খোলা ব্যাচ দেখাও", "সবথেকে সস্তা ব্যাচ দেখাও"];
  }
  const suggestions = ["Show all available batches"];
  if (criteria.terms.includes("tomato")) {
    suggestions.push("Show vegetables");
  }
  const termText = criteria.terms.join(" ");
  if (criteria.district && termText) {
    suggestions.push(`Show ${termText} in other districts`);
  }
  if (criteria.maxPricePerKg && termText) {
    suggestions.push(`Show ${termText} at any price`);
  }
  if (!suggestions.includes("Show the cheapest available batch")) {
    suggestions.push("Show the cheapest available batch");
  }
  return suggestions.slice(0, 3);
}

function batchLine(batch: AiBatchResult): string {
  return `- ${batch.title} (${batch.cropName}) — ৳${batch.pricePerKg}/kg, ${batch.availableKg} kg available, ${batch.district}, ${batch.farmName}`;
}

/** Groq-failure fallback: still surfaces the real retrieved records. */
function marketplaceFallback(message: string, batches: AiBatchResult[]): string {
  const lines = batches.map(batchLine).join("\n");
  if (isBengaliMessage(message)) {
    return `আপনার অনুরোধের সঙ্গে মেলে এমন ${batches.length}টি খোলা ব্যাচ পেয়েছি:\n${lines}\nঅর্ডারের আগে ব্যাচের পাতায় বর্তমান মজুত দেখে নিন।`;
  }
  return `I found ${batches.length} open batch${batches.length === 1 ? "" : "es"} matching your request:\n${lines}\nCheck each batch page for current availability before ordering.`;
}

/** Fallback only (Groq primary): varied small-talk replies by sub-cue. */
function conversationReply(message: string): string {
  const bn = isBengaliMessage(message);
  if (/thank|ধন্যবাদ/.test(message)) {
    return bn
      ? "স্বাগতম! আর কিছু সাহায্য লাগলে বলুন।"
      : "You're welcome! Happy to help — looking for fresh crops today, or need a hand with something else?";
  }
  if (/bye|goodbye|বিদায়/.test(message)) {
    return bn
      ? "বিদায়! আবার দরকার হলে আসবেন।"
      : "Goodbye! Come back anytime you need fresh harvests or farming tips.";
  }
  if (/how are you|how'?s it going|কেমন আছ/.test(message)) {
    return bn
      ? "ভালো আছি, ধন্যবাদ! আপনি কেমন আছেন? আজ কী খুঁজছেন — কোনো ফসল, নাকি KrishiHaat নিয়ে সাহায্য দরকার?"
      : "I'm doing well, thanks for asking! How can I help today — find a crop, or explain how KrishiHaat works?";
  }
  return bn
    ? "সালাম! আমি কৃষি AI 🌱, KrishiHaat-এর বন্ধুসুলভ সহকারী। ফসল খুঁজতে পারেন — যেমন ‘গাজীপুরে আম আছে?’ — অথবা চাষ ও KrishiHaat ব্যবহার নিয়ে প্রশ্ন করতে পারেন।"
    : "Hello! 👋 Welcome to KrishiHaat — I'm Krishi AI. Looking for fresh crops today, or do you need help with something? Try “mangoes under 100 taka in Gazipur”.";
}

/** Fallback only (Groq primary): identity answers, never claiming to be human. */
function identityReply(message: string): string {
  const bn = isBengaliMessage(message);
  if (/created|made|built|developer|creator|বানিয়েছে|তৈরি করেছে/.test(message)) {
    return bn
      ? "আমি একটি AI সহকারী, মানুষ নই। KrishiHaat দল আমাকে ওয়েবসাইটের ভেতরে সবার জন্য সহজে বাজার ও চাষের তথ্য পেতে সাহায্য করতে বানিয়েছে।"
      : "I'm an AI assistant, not a human. The KrishiHaat team built me into the website to help visitors discover harvests, compare prices, and use the marketplace easily.";
  }
  if (/human|robot|bot|ai\??$|এআই/.test(message) || /are you an? (?:ai|human|robot|bot)/i.test(message)) {
    return bn
      ? "হ্যাঁ, আমি AI — মানুষ নই। আমি Krishi AI, KrishiHaat-এর নিজস্ব সহকারী।"
      : "Yes — I'm an AI assistant, not a human. I'm Krishi AI, built into KrishiHaat to help with crops, prices, farms and using the site.";
  }
  if (/what can you do|help me with|কী করতে পার|কি করতে পার/.test(message)) {
    return bn
      ? "আমি সাহায্য করতে পারি: উপলব্ধ ফসল ও ব্যাচ খুঁজতে, দাম তুলনা করতে, কৃষক ও খামার খুঁজতে, harvest ও মজুত বুঝতে, KrishiHaat কীভাবে কাজ করে ব্যাখ্যা করতে, এবং সাধারণ চাষের প্রশ্নের উত্তর দিতে।"
      : "I can help you discover available crops and harvest batches, compare prices, find farmers and farms, understand harvest and availability, learn how pre-ordering works on KrishiHaat, and answer general farming questions. Just ask naturally — in English or Bengali.";
  }
  return bn
    ? "হ্যালো! আমি কৃষি AI 🌱, KrishiHaat-এর বন্ধুসুলভ AI সহকারী। আমি আপনাকে তাজা harvest খুঁজতে, উপলব্ধ ফসল দেখতে, দাম তুলনা করতে এবং আমাদের মার্কেটপ্লেস কীভাবে কাজ করে বুঝতে সাহায্য করতে পারি।"
    : "Hey! I'm Krishi AI 🌱, your friendly assistant at KrishiHaat. I can help you discover fresh harvests, explore available crops, compare prices, and understand how our marketplace works.";
}

function unclearReply(message: string): string {
  return isBengaliMessage(message)
    ? "দুঃখিত, ঠিক বুঝতে পারিনি। একটু খুলে বলবেন? যেমন: ‘গাজীপুরে আম আছে?’ অথবা ‘টমেটো কীভাবে সংরক্ষণ করবো?’"
    : "Sorry, I didn't quite catch that. Could you tell me a little more? For example: “Show me mangoes under 100 taka” or “How do I store tomatoes?”";
}

/** Per-intent clickable follow-ups (prompts chosen to route correctly). */
function intentSuggestions(intent: AiChatResponse["intent"], message: string): string[] {
  const bn = isBengaliMessage(message);
  switch (intent) {
    case "identity":
    case "general_conversation":
      return bn
        ? ["আমি কী করতে পারি?", "উপলব্ধ ফসল দেখাও।", "KrishiHaat কীভাবে কাজ করে?"]
        : [
            "What can you help me with?",
            "Explore available crops.",
            "How does KrishiHaat work?",
          ];
    case "platform_help":
      return bn
        ? ["কীভাবে অর্ডার করবো?", "আমার অর্ডার কীভাবে ট্র্যাক করবো?", "সাপোর্টের সাথে কীভাবে যোগাযোগ করবো?"]
        : [
            "How can I pre-order crops?",
            "How do I track my order?",
            "How can I contact support?",
          ];
    case "unclear":
      return bn
        ? ["উপলব্ধ ফসল দেখাও।", "KrishiHaat কীভাবে কাজ করে?"]
        : ["Show all available batches.", "How does KrishiHaat work?"];
    case "marketplace_discovery":
    case "product_search":
    case "farm_search":
    case "crop_search":
      return bn
        ? ["সব খোলা ব্যাচ দেখাও", "সবথেকে সস্তা ব্যাচ দেখাও", "উপলব্ধ ফসল দেখাও।"]
        : [
            "Show all available batches.",
            "Show the cheapest available batch.",
            "What crops are available?",
          ];
    default:
      return [];
  }
}

/**
 * Groq-first generation with a deterministic fallback: AI writes the reply
 * normally; the fallback only fires when Groq is down/unconfigured/empty.
 */
async function generateOrFallback(
  deps: AnswerDependencies,
  messages: AiChatMessage[],
  grounding: string | undefined,
  fallback: () => string,
  intentLabel: string,
): Promise<string> {
  try {
    const reply = await deps.generate(messages, grounding);
    if (reply.trim()) return reply;
    throw new Error("empty_reply");
  } catch (error) {
    console.warn(
      `[ai] using deterministic fallback for ${intentLabel} (${safeFailureLabel(error)})`,
    );
    return fallback();
  }
}

function platformReply(message: string): string {
  const bn = isBengaliMessage(message);
  if (/available quantity|মজুত|quantity mean|কতটুকু/.test(message)) {
    return bn
      ? "‘Available quantity’ মানে ব্যাচে এখনো অর্ডারের জন্য বাকি কেজি। এটি ব্যাচের মোট কেজি থেকে কেনা কেজি বাদ দিয়ে হিসাব হয়; শূন্য হলে ব্যাচটি Sold Out। অর্ডারের আগে ব্যাচের পাতায় বর্তমান সংখ্যা দেখে নিন।"
      : "“Available quantity” is the kilograms still open for pre-order on that batch. It starts at the batch total and falls as buyers pay; at zero the batch is Sold Out. Check the batch page for the current figure before ordering.";
  }
  if (/track|my order|order status|dashboard|আমার অর্ডার|ট্র্যাক|ড্যাশবোর্ড/.test(message)) {
    return bn
      ? "আপনার অর্ডার দেখতে লগইন করে Buyer dashboard-এ My Orders খুলুন। অর্ডারের অবস্থা Confirmed থেকে Dispatched হয়ে Delivered হয় — dashboard-এর অবস্থাই সবচেয়ে নির্ভরযোগ্য তথ্য।"
      : "To track an order, log in and open My Orders in your Buyer dashboard. Orders move Confirmed → Dispatched → Delivered, and the dashboard status is always the most up-to-date information.";
  }
  if (/support|contact|সাপোর্ট|যোগাযোগ/.test(message)) {
    return bn
      ? "KrishiHaat-এ ক্রেতা–কৃষক সরাসরি মেসেজিং বা আলাদা support inbox নেই। অর্ডার সংক্রান্ত তথ্যের জন্য Buyer dashboard দেখুন, আর pre-order ও পেমেন্ট নিয়ে জানতে হোমপেজের FAQ পড়ুন।"
      : "KrishiHaat doesn't offer buyer–farmer messaging or a separate support inbox right now. For order updates, check your Buyer dashboard; the homepage FAQ explains pre-ordering and payments.";
  }
  if (/delivery|ডেলিভারি/.test(message) && !/charge|available quantity/.test(message)) {
    return bn
      ? "ফসল ওঠার পর কৃষক ব্যাচ পাঠিয়ে delivered হিসেবে চিহ্নিত করেন; ডেলিভারির সময় harvest তারিখের কাছাকাছি হলেও আবহাওয়ার কারণে বদলাতে পারে। প্রতিটি ব্যাচের পাতায় delivery charge ও harvest তারিখ দেখে নিন।"
      : "After harvest, the farmer dispatches the batch and marks it delivered; harvest dates are a timeframe (weather can shift them), not a guaranteed delivery date. Each batch page shows its delivery charge and harvest date before you order.";
  }
  if (/sell|seller|operator|farmer|বিক্রি|খামারি|বিক্রেতা/.test(message) && !/pre-?order|buy|কিনতে|অর্ডার/.test(message)) {
    return bn
      ? "খামারি হিসেবে বিক্রি করতে: Operator হিসেবে রেজিস্টার করে farm name দিন, Admin যাচাই করলে (verified) খোলা ব্যাচ তৈরি করুন — সক্রিয় ফসল বেছে, ভবিষ্যতের harvest তারিখ, মোট কেজি, দাম/kg, সর্বনিম্ন অর্ডার ও delivery charge দিয়ে।"
      : "To sell as a farmer: register as an Operator with your farm name, wait for Admin verification, then create a batch from an active crop with a future harvest date, total kg, price/kg, minimum order and delivery charge. Only verified operators can publish.";
  }
  return bn
    ? "KrishiHaat একটি farm-to-home harvest pre-order মার্কেটপ্লেস। যাচাইকৃত খামারিরা আসন্ন ফসলের ব্যাচ পোস্ট করে; ক্রেতারা কেজি হিসেবে আগাম অর্ডার করে Stripe Checkout-এ পুরো টাকা পরিশোধ করে এবং ফসল ওঠার পর ডেলিভারি পায়। Harvest Batches পেজে খোলা ব্যাচ দেখুন, ব্যাচের পাতায় দাম ও মজুত যাচাই করে অর্ডার করুন।"
    : "KrishiHaat is a farm-to-home harvest pre-order marketplace. Verified farmer groups list an upcoming harvest; buyers pre-order whole kilograms and pay in full at Stripe Checkout before harvest, and produce is delivered after harvest. Browse open batches on the Harvest Batches page, check price and available quantity on the batch page, then place your order from there.";
}

function cropCatalogueReply(crops: AiCropResult[], message: string): string {
  if (crops.length === 0) return noMatchReply(message);
  const bn = isBengaliMessage(message);
  const lines = crops
    .map(
      (crop) =>
        `- ${crop.name} (${crop.category}): ${crop.batchCount} open batch${crop.batchCount === 1 ? "" : "es"}, ${crop.totalAvailableKg} kg available, from ৳${crop.cheapestPricePerKg}/kg`,
    )
    .join("\n");
  return bn
    ? `এই মুহূর্তে খোলা ও মজুত থাকা ব্যাচসহ ফসলগুলো:\n${lines}`
    : `Crops with batches currently open and in stock:\n${lines}`;
}

/** Prices the model may legitimately mention: returned prices/charges + used bounds. */
function claimedPrices(reply: string): number[] {
  const found: number[] = [];
  const pattern =
    /(?:৳\s*(\d[\d,]*(?:\.\d{1,2})?)|(\d[\d,]*(?:\.\d{1,2})?)\s*(?:tk|taka|bdt))/gi;
  for (const match of reply.matchAll(pattern)) {
    const raw = match[1] ?? match[2];
    if (raw) found.push(Number(raw.replaceAll(",", "")));
  }
  return found.filter((value) => Number.isFinite(value));
}

function isGroundedReply(
  reply: string,
  batches: AiBatchResult[],
  criteria: AiBatchSearchCriteria,
): boolean {
  const allowed = new Set<number>([
    ...batches.flatMap((batch) => [batch.pricePerKg, batch.deliveryCharge]),
    ...(criteria.maxPricePerKg ? [criteria.maxPricePerKg.value] : []),
    ...(criteria.minPricePerKg ? [criteria.minPricePerKg.value] : []),
  ]);
  return claimedPrices(reply).every((value) => allowed.has(value));
}

function safeFailureLabel(error: unknown): string {
  const name = error instanceof Error ? error.name : "error";
  return name.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40) || "error";
}

interface AnswerDependencies {
  searchBatches: (
    criteria: AiBatchSearchCriteria,
  ) => Promise<AiBatchResult[]>;
  summarizeBatches: (
    criteria: AiBatchSearchCriteria,
  ) => Promise<{ batchCount: number; totalAvailableKg: number }>;
  listCrops: (criteria?: Partial<AiBatchSearchCriteria>) => Promise<AiCropResult[]>;
  generate: (messages: AiChatMessage[], grounding?: string) => Promise<string>;
}

function toAiCropResult(crop: AiCropSummary): AiCropResult {
  return { ...crop };
}

const answerDependencies: AnswerDependencies = {
  searchBatches: async (criteria) =>
    (await searchAvailableBatchesForAi(criteria)).map(toAiBatchResult),
  summarizeBatches: (criteria) => summarizeAvailableBatchesForAi(criteria),
  listCrops: async (criteria) =>
    (await listAvailableCropsForAi(criteria)).map(toAiCropResult),
  generate: generateReply,
};

/**
 * Elliptical follow-ups ("under 100 taka", "in Gazipur") inherit the missing
 * product criteria from the most recent earlier product/farm search.
 */
function withInheritedCriteria(
  messages: AiChatMessage[],
  parsed: ParsedAiIntent,
): ParsedAiIntent {
  if (parsed.intent !== "product_search" && parsed.intent !== "farm_search") {
    return parsed;
  }
  const criteria = parsed.criteria;
  // No concrete product requested yet (e.g. "under 100 taka", "in Gazipur",
  // "cheapest?") — inherit the missing product criteria from context.
  const incomplete = criteria.terms.length === 0 && !criteria.category;
  if (!incomplete) return parsed;
  const userMessages = messages.filter((m) => m.role === "user");
  for (let index = userMessages.length - 2; index >= 0; index -= 1) {
    const previous = parseAiIntent(userMessages[index]!.content);
    if (previous.intent !== "product_search" && previous.intent !== "farm_search") {
      continue;
    }
    const prior = previous.criteria;
    if (prior.terms.length === 0 && !prior.category && !prior.district) continue;
    return {
      intent: parsed.intent,
      criteria: {
        ...prior,
        ...criteria,
        terms: criteria.terms.length > 0 ? criteria.terms : prior.terms,
        category: criteria.category ?? prior.category,
        district: criteria.district ?? prior.district,
        minPricePerKg: criteria.minPricePerKg ?? prior.minPricePerKg,
        maxPricePerKg: criteria.maxPricePerKg ?? prior.maxPricePerKg,
        quantityQuestion:
          criteria.quantityQuestion ?? prior.quantityQuestion,
        matchFarmName: criteria.matchFarmName ?? prior.matchFarmName,
      },
    };
  }
  return parsed;
}

/** Search first for marketplace intents, then generate a grounded answer. */
export async function answerChat(
  messages: AiChatMessage[],
  dependencies: Partial<AnswerDependencies> = {},
): Promise<AiChatResponse> {
  const deps: AnswerDependencies = { ...answerDependencies, ...dependencies };
  const latestUserMessage = [...messages].reverse().find((message) => message.role === "user");
  if (!latestUserMessage) {
    throw AppError.badRequest("Send a message to Krishi AI.");
  }

  const parsedIntent = withInheritedCriteria(
    messages,
    parseAiIntent(latestUserMessage.content),
  );

  // Identity, small talk, website help and unclear turns are answered by
  // Groq (no DB query); deterministic replies are fallbacks only, used if
  // Groq is down/unconfigured/empty so these turns always work.
  if (
    parsedIntent.intent === "identity" ||
    parsedIntent.intent === "general_conversation" ||
    parsedIntent.intent === "platform_help" ||
    parsedIntent.intent === "unclear"
  ) {
    const intent = parsedIntent.intent;
    logAi("ai_conversation_turn", intent);
    const grounding =
      intent === "identity"
        ? "This is an identity question about you. Answer warmly as Krishi AI, the friendly AI assistant built into KrishiHaat. Say clearly that you are an AI assistant (never a human). Briefly cover what you can help with: discovering crops and harvest batches, comparing prices, finding farmers/farms, understanding availability, using KrishiHaat, and general farming questions. Reply in the user's language, in 2-4 short sentences."
        : intent === "general_conversation"
          ? "This is a greeting or thank-you/small-talk turn. Reply naturally and briefly in the user's language, warmly and politely, then offer help with finding crops, farming questions, or using KrishiHaat. Do not mention products or searches unless asked."
          : intent === "unclear"
            ? "The user's message is unclear. Politely ask one short clarifying question in the user's language, with one concrete example of what they could ask (for example finding a crop with a price/district, or a farming question). Do not claim any product information."
            : undefined;
    const fallback =
      intent === "identity"
        ? () => identityReply(latestUserMessage.content)
        : intent === "general_conversation"
          ? () => conversationReply(latestUserMessage.content)
          : intent === "unclear"
            ? () => unclearReply(latestUserMessage.content)
            : () => platformReply(latestUserMessage.content);
    const reply = await generateOrFallback(deps, messages, grounding, fallback, intent);
    return {
      reply,
      intent,
      batches: [],
      suggestions: intentSuggestions(intent, latestUserMessage.content),
    };
  }

  if (parsedIntent.intent === "general_agriculture") {
    logAi("general_question", parsedIntent.intent);
    return {
      reply: await deps.generate(messages),
      intent: parsedIntent.intent,
      batches: [],
    };
  }

  const criteria = parsedIntent.criteria;
  const searchIntent = parsedIntent.intent satisfies SearchAiIntent;

  const catalogueCue = /\bcrops?\b|ফসল|সবজি/i.test(latestUserMessage.content);
  if (
    searchIntent === "crop_search" ||
    (searchIntent === "marketplace_discovery" && catalogueCue)
  ) {
    let crops: AiCropResult[];
    try {
      crops = await deps.listCrops(criteria);
    } catch (error) {
      console.error(
        `[ai] live crop search failed (${safeFailureLabel(error)}) intent=${searchIntent}`,
      );
      throw new AppError(503, DB_UNAVAILABLE_MESSAGE);
    }
    logAi("crop_search", searchIntent, criteria, crops.length);
    return {
      reply: cropCatalogueReply(crops, latestUserMessage.content),
      intent: searchIntent,
      batches: [],
      crops,
      suggestions:
        crops.length > 0
          ? intentSuggestions(searchIntent, latestUserMessage.content)
          : noMatchSuggestions(criteria, latestUserMessage.content),
    };
  }

  let batches: AiBatchResult[];
  let totals: { batchCount: number; totalAvailableKg: number } | undefined;
  try {
    batches = await deps.searchBatches(criteria);
    if (criteria.quantityQuestion) {
      totals = await deps.summarizeBatches(criteria);
    }
  } catch (error) {
    logAi("db_search_failed", searchIntent, criteria);
    console.error(`[ai] live batch search failed (${safeFailureLabel(error)})`);
    throw new AppError(503, DB_UNAVAILABLE_MESSAGE);
  }

  logAi("batch_search", searchIntent, criteria, batches.length);

  if (batches.length === 0) {
    return {
      reply: noMatchReply(latestUserMessage.content),
      intent: searchIntent,
      batches: [],
      suggestions: noMatchSuggestions(criteria, latestUserMessage.content),
      ...(totals ? { totalAvailableKg: totals.totalAvailableKg } : {}),
    };
  }

  const totalsField = totals ? { totalAvailableKg: totals.totalAvailableKg } : {};
  const successSuggestions = intentSuggestions(
    searchIntent,
    latestUserMessage.content,
  );
  try {
    const reply = await deps.generate(
      messages,
      productGroundingContext(batches, criteria, totals),
    );
    if (!reply.trim() || !isGroundedReply(reply, batches, criteria)) {
      console.warn("[ai] discarded invalid grounded reply (invalid_ai_output)");
      return {
        reply: marketplaceFallback(latestUserMessage.content, batches),
        intent: searchIntent,
        batches,
        suggestions: successSuggestions,
        ...totalsField,
      };
    }
    return {
      reply,
      intent: searchIntent,
      batches,
      suggestions: successSuggestions,
      ...totalsField,
    };
  } catch (error) {
    console.warn(`[ai] using grounded batch reply fallback (${safeFailureLabel(error)})`);
    return {
      reply: marketplaceFallback(latestUserMessage.content, batches),
      intent: searchIntent,
      batches,
      suggestions: successSuggestions,
      ...totalsField,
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
        // Grounded marketplace answers stay close to the retrieved records.
        temperature: grounding ? 0.2 : 0.7,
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
