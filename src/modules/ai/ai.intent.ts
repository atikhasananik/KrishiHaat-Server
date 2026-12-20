import { DISTRICTS } from "../../constants/districts.ts";
import type { AiBatchSearchCriteria, PriceBound } from "../batches/batches.service.ts";
import type { CropCategory } from "../crops/crops.model.ts";

export type ParsedAiIntent =
  | { intent: "product_search"; criteria: AiBatchSearchCriteria }
  | { intent: "general_agriculture" };
export type AiIntent = ParsedAiIntent["intent"];

const CATEGORY_TERMS: ReadonlyArray<{
  category: CropCategory;
  terms: readonly string[];
}> = [
  { category: "Fruit", terms: ["fruit", "fruits"] },
  { category: "Vegetable", terms: ["vegetable", "vegetables", "veggie", "veggies"] },
  { category: "Rice & Grain", terms: ["rice", "grain", "grains"] },
  { category: "Fish", terms: ["fish"] },
  { category: "Honey & Dairy", terms: ["honey", "dairy"] },
  { category: "Spice", terms: ["spice", "spices"] },
];

const STOP_WORDS = new Set([
  "a", "an", "and", "any", "are", "available", "batch", "batches", "best", "buy",
  "can", "cheapest", "cheaper", "could", "did", "do", "does", "for", "fresh",
  "good", "have", "i", "in", "is", "it", "least", "lowest", "me", "of",
  "please", "product", "products", "show", "some", "the", "there", "to",
  "want", "what", "which", "with", "you", "your", "would", "under", "below",
  "less", "than", "up", "at", "most", "over", "above", "more", "least",
  "much", "from", "sells",
  "price", "prices", "cost", "costs", "taka", "tk", "bdt", "this", "month",
  "farm", "farms", "sell", "selling", "currently", "now", "harvest", "expensive",
  "১০০", "টাকা", "টাকার", "নিচে", "কম", "বেশি", "উপরে", "সর্বোচ্চ",
  "পর্যন্ত", "এর", "আমি", "আমার", "চাই", "দেখাও", "দেখান", "আছে", "আছেন",
  "পাব", "পাওয়া", "খুঁজছি", "কোন", "কোনো", "এখন", "বর্তমানে", "খামার",
  "ফার্ম", "পণ্য", "পণ্যগুলো",
]);

const CATEGORY_WORDS = new Set(CATEGORY_TERMS.flatMap((item) => item.terms));
const MARKETPLACE_CUE =
  /\b(?:want|need|find|show|list|available|sell(?:s|ing)?|have|cheapest|cheaper|lowest|price|cost|buy|product|products|batch|batches|how much|which farms?)\b|চাই|দেখাও|দেখান|আছে|আছেন|পাব|পাওয়া|খুঁজছি|দাম|বিক্রি|কিনতে|কোন খামার|কোন ফার্ম/i;
const GENERAL_AGRICULTURE_CUE =
  /\b(?:how to|how do i|how can i|what is|tell me about|explain|grow|growing|cultivat\w*|plant\w*|soil|irrigat\w*|fertili[sz]\w*|pest\w*|disease\w*|prun\w*|seedling\w*|crop rotation|nutrition|harvest timing)\b|কীভাবে|চাষ|মাটি|সেচ|সার|পোকা|রোগ|বীজ|পরাগ/i;
const GREETING_ONLY =
  /^(?:hi|hello|hey|thanks|thank you|assalamu alaikum|সালাম|হ্যালো|ধন্যবাদ)[.!?\s]*$/i;

const BENGALI_DIGITS: Record<string, string> = {
  "০": "0", "১": "1", "২": "2", "৩": "3", "৪": "4",
  "৫": "5", "৬": "6", "৭": "7", "৮": "8", "৯": "9",
};

function toAsciiDigits(value: string): string {
  return value.replace(/[০-৯]/g, (digit) => BENGALI_DIGITS[digit] ?? digit);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function categoryFromText(text: string): CropCategory | undefined {
  for (const { category, terms } of CATEGORY_TERMS) {
    if (
      terms.some((term) =>
        new RegExp(`(^|[^a-z])${escapeRegex(term)}($|[^a-z])`, "i").test(text),
      )
    ) {
      return category;
    }
  }
  return undefined;
}

function districtFromText(text: string): string | undefined {
  return DISTRICTS.find((district) =>
    new RegExp(
      `(^|[^a-z])${escapeRegex(district.toLowerCase())}($|[^a-z])`,
      "i",
    ).test(text),
  );
}

function parsePriceBound(
  text: string,
  direction: "min" | "max",
): PriceBound | undefined {
  const number = String.raw`([\d,]+(?:\.\d{1,2})?)`;
  const money = String.raw`(?:৳|bdt|tk|taka|টাকা|টাকার)?`;
  const match =
    direction === "max"
      ? text.match(
          new RegExp(
            String.raw`(?:under|below|less than|cheaper than)\s*${money}\s*${number}|${number}\s*${money}\s*(?:এর\s*)?(?:নিচে|কম)`,
            "i",
          ),
        ) ??
        text.match(
          new RegExp(String.raw`(?:up to|at most)\s*${money}\s*${number}`, "i"),
        )
      : text.match(
          new RegExp(
            String.raw`(?:over|above|more than)\s*${money}\s*${number}|${number}\s*${money}\s*(?:এর\s*)?(?:উপরে|বেশি)`,
            "i",
          ),
        ) ??
        text.match(
          new RegExp(String.raw`(?:at least)\s*${money}\s*${number}`, "i"),
        );

  if (!match) return undefined;
  const rawValue = match.slice(1).find((value) => value !== undefined);
  if (!rawValue) return undefined;
  const value = Number(rawValue.replaceAll(",", ""));
  if (!Number.isFinite(value) || value <= 0) return undefined;

  const inclusive = /up to|at most|at least|সর্বোচ্চ|পর্যন্ত/i.test(match[0]);
  return { value, inclusive };
}

function currentBangladeshMonth(now: Date): { from: Date; before: Date } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "numeric",
  }).formatToParts(now);
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  const nextMonthYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const start = new Date(Date.UTC(year, month - 1, 1) - 6 * 60 * 60 * 1000);
  const end = new Date(Date.UTC(nextMonthYear, nextMonth - 1, 1) - 6 * 60 * 60 * 1000);
  return { from: start, before: end };
}

function normalizeProductTerm(token: string): string {
  if (!/^[a-z]+$/i.test(token)) return token;
  const lower = token.toLowerCase();
  if (lower.length > 4 && lower.endsWith("ies")) {
    return `${lower.slice(0, -3)}y`;
  }
  if (lower.length > 4 && lower.endsWith("oes")) {
    return lower.slice(0, -2);
  }
  if (lower.length > 3 && lower.endsWith("s") && !lower.endsWith("ss")) {
    return lower.slice(0, -1);
  }
  return lower;
}

export function parseAiIntent(
  message: string,
  now = new Date(),
): ParsedAiIntent {
  const text = toAsciiDigits(message.normalize("NFC").toLowerCase());
  const category = categoryFromText(text);
  const district = districtFromText(text);
  const minPricePerKg = parsePriceBound(text, "min");
  const maxPricePerKg = parsePriceBound(text, "max");
  const harvestDateRange =
    /\bthis month\b|এই মাস/i.test(text) ? currentBangladeshMonth(now) : undefined;
  const hasMarketplaceCue = MARKETPLACE_CUE.test(text);
  const isGeneralQuestion =
    GENERAL_AGRICULTURE_CUE.test(text) &&
    !hasMarketplaceCue &&
    !minPricePerKg &&
    !maxPricePerKg;

  if (isGeneralQuestion || GREETING_ONLY.test(text)) {
    return { intent: "general_agriculture" };
  }

  const terms = text
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .map((token) => normalizeProductTerm(token.trim()))
    .filter(
      (token) =>
        token.length > 1 &&
        !/^\d+$/.test(token) &&
        !district
          ?.toLowerCase()
          .replace(/[^\p{L}\p{M}\s]/gu, " ")
          .split(/\s+/)
          .includes(token.toLowerCase()) &&
        !STOP_WORDS.has(token) &&
        !CATEGORY_WORDS.has(token),
    )
    .slice(0, 5);

  if (
    !hasMarketplaceCue &&
    !category &&
    !district &&
    !minPricePerKg &&
    !maxPricePerKg &&
    terms.length > 2
  ) {
    return { intent: "general_agriculture" };
  }

  return {
    intent: "product_search",
    criteria: {
      terms,
      ...(category ? { category } : {}),
      ...(district ? { district } : {}),
      ...(minPricePerKg ? { minPricePerKg } : {}),
      ...(maxPricePerKg ? { maxPricePerKg } : {}),
      ...(harvestDateRange ? { harvestDateRange } : {}),
      sortBy: /\b(?:cheapest|cheaper|lowest price|least expensive)\b/i.test(text)
        ? "price"
        : "harvest",
    },
  };
}
