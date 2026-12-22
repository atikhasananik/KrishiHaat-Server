import { DISTRICTS } from "../../constants/districts.ts";
import type { AiBatchSearchCriteria, PriceBound } from "../batches/batches.service.ts";
import type { CropCategory } from "../crops/crops.model.ts";

export type SearchAiIntent =
  | "product_search"
  | "crop_search"
  | "farm_search"
  | "marketplace_discovery";

export type ParsedAiIntent =
  | { intent: SearchAiIntent; criteria: AiBatchSearchCriteria }
  | { intent: "general_agriculture" }
  | { intent: "platform_help" }
  | { intent: "general_conversation" }
  | { intent: "identity" }
  | { intent: "unclear" };
export type AiIntent = ParsedAiIntent["intent"];

const CATEGORY_TERMS: ReadonlyArray<{
  category: CropCategory;
  terms: readonly string[];
}> = [
  { category: "Fruit", terms: ["fruit", "fruits", "ফল"] },
  { category: "Vegetable", terms: ["vegetable", "vegetables", "veggie", "veggies", "সবজি", "শাকসবজি", "তরকারি"] },
  { category: "Rice & Grain", terms: ["rice", "grain", "grains", "ধান", "চাল"] },
  { category: "Fish", terms: ["fish", "মাছ"] },
  { category: "Honey & Dairy", terms: ["honey", "dairy", "মধু", "দুগ্ধ"] },
  { category: "Spice", terms: ["spice", "spices", "মসলা"] },
];

/**
 * Stop words are checked against the raw token BEFORE singularisation
 * (and again after), so `batches`/`does`/`this` can never leak into
 * search terms as `batche`/`doe`/`thi` — the previous bug.
 */
const STOP_WORDS = new Set([
  "a", "an", "and", "any", "are", "available", "availability", "batch", "batches",
  "all", "another", "browse", "every", "explore", "everything",
  "best", "buy", "can", "cheapest", "cheaper", "cost", "costs", "could", "current",
  "currently", "did", "do", "does", "expensive", "find", "for", "fresh", "from",
  "get", "give", "good", "have", "has", "here", "highest", "how", "i", "in", "info",
  "information", "is", "it", "least", "list", "looking", "lowest", "many", "me",
  "mean", "means", "most", "much", "my", "near", "need", "now", "of", "on", "order",
  "please", "pre", "price", "prices", "product", "products", "quantity", "rate",
  "rates", "search", "season", "see", "sell", "selling", "sells", "show", "some",
  "suitable", "tell", "thanks", "thank", "than", "that", "the", "there", "this",
  "to", "today", "upcoming", "us", "want", "was", "were", "what", "when", "where",
  "which", "who", "whom", "whose", "why", "with", "work", "works", "would", "you",
  "your", "per", "kg", "kgs", "kilogram", "kilograms", "taka", "tk", "bdt",
  "under", "below", "over", "above", "more", "less", "up", "down", "at", "upto",
  "crop", "crops", "district", "districts", "harvest", "harvests", "harvested", "month",
  "farm", "farms", "farmer", "farmers", "hello", "hi", "hey", "district",
  // Bengali function words (compared after suffix stripping where noted).
  "আমি", "আমার", "আমাকে", "চাই", "দেখাও", "দেখান", "দেখি", "আছে", "আছেন",
  "পাব", "পাওয়া", "পাবেন", "খুঁজছি", "খুঁজুন", "কোন", "কোনো", "কোনটা",
  "এখন", "বর্তমানে", "আজ", "কত", "কতটুকু", "কতগুলো", "দাম", "কিনতে", "কেনা",
  "বিক্রি", "থেকে", "এ", "তে", "এর", "কে", "খামার", "ফার্ম", "কৃষক", "কৃষকের",
  "খামারি", "পণ্য", "পণ্যগুলো", "ব্যাচ", "সব", "খোলা", "জেলা", "ছাড়া", "অন্য",
  "সবথেকে", "সবচেয়ে", "সস্তা", "দামি", "বেশি", "কম", "নিচে", "উপরে", "মধ্যে",
  "ভিতরে", "পর্যন্ত", "সর্বোচ্চ", "সর্বনিম্ন", "টাকা", "টাকার", "এই", "মাস",
  "কাঁচা", "কেমন", "কী", "কি", "হ্যালো", "সালাম", "ধন্যবাদ",
  "করে", "করেন", "করতে", "করুন", "হয়", "হবে", "হল", "দেয়", "দেন", "যায়",
  "আসে", "বলুন", "জানতে", "জানাবেন", "কারা", "কাদের", "কে",
  "জন্য", "খুঁজে", "দাও", "দিয়ে", "দিন", "একটু", "উপলব্ধ", "খুঁজো",
]);

const CATEGORY_WORDS = new Set(CATEGORY_TERMS.flatMap((item) => item.terms));

/** Bengali district names -> canonical English district (substring match, so locative suffixes like গাজীপুরে still hit গাজীপুর). */
const BENGALI_DISTRICTS: ReadonlyArray<readonly [string, string]> = [
  ["বাগেরহাট", "Bagerhat"], ["বান্দরবান", "Bandarban"], ["বরগুনা", "Barguna"],
  ["বরিশাল", "Barishal"], ["ভোলা", "Bhola"], ["বগুড়া", "Bogura"],
  ["ব্রাহ্মণবাড়িয়া", "Brahmanbaria"], ["চাঁদপুর", "Chandpur"],
  ["চাঁপাইনবাবগঞ্জ", "Chapainawabganj"], ["চট্টগ্রাম", "Chattogram"],
  ["চুয়াডাঙ্গা", "Chuadanga"], ["কক্সবাজার", "Cox's Bazar"], ["কুমিল্লা", "Cumilla"],
  ["ঢাকা", "Dhaka"], ["দিনাজপুর", "Dinajpur"], ["ফরিদপুর", "Faridpur"],
  ["ফেনী", "Feni"], ["গাইবান্ধা", "Gaibandha"], ["গাজীপুর", "Gazipur"],
  ["গোপালগঞ্জ", "Gopalganj"], ["হবিগঞ্জ", "Habiganj"], ["জামালপুর", "Jamalpur"],
  ["যশোর", "Jashore"], ["ঝালকাঠি", "Jhalokati"], ["ঝিনাইদহ", "Jhenaidah"],
  ["জয়পুরহাট", "Joypurhat"], ["খাগড়াছড়ি", "Khagrachhari"], ["খুলনা", "Khulna"],
  ["কিশোরগঞ্জ", "Kishoreganj"], ["কুড়িগ্রাম", "Kurigram"], ["কুষ্টিয়া", "Kushtia"],
  ["লক্ষ্মীপুর", "Lakshmipur"], ["লালমনিরহাট", "Lalmonirhat"], ["মাদারীপুর", "Madaripur"],
  ["মাগুরা", "Magura"], ["মানিকগঞ্জ", "Manikganj"], ["মেহেরপুর", "Meherpur"],
  ["মৌলভীবাজার", "Moulvibazar"], ["মুন্সীগঞ্জ", "Munshiganj"], ["ময়মনসিংহ", "Mymensingh"],
  ["নওগাঁ", "Naogaon"], ["নড়াইল", "Narail"], ["নারায়ণগঞ্জ", "Narayanganj"],
  ["নরসিংদী", "Narsingdi"], ["নেত্রকোণা", "Netrokona"], ["নীলফামারী", "Nilphamari"],
  ["নোয়াখালী", "Noakhali"], ["পাবনা", "Pabna"], ["পঞ্চগড়", "Panchagarh"],
  ["পটুয়াখালী", "Patuakhali"], ["পিরোজপুর", "Pirojpur"], ["রাজবাড়ী", "Rajbari"],
  ["রাজশাহী", "Rajshahi"], ["রাঙ্গামাটি", "Rangamati"], ["রংপুর", "Rangpur"],
  ["সাতক্ষীরা", "Satkhira"], ["শরীয়তপুর", "Shariatpur"], ["শেরপুর", "Sherpur"],
  ["সিরাজগঞ্জ", "Sirajganj"], ["সুনামগঞ্জ", "Sunamganj"], ["সিলেট", "Sylhet"],
  ["টাঙ্গাইল", "Tangail"], ["ঠাকুরগাঁও", "Thakurgaon"],
];

/**
 * Bengali (and common English synonym) product tokens -> the English term
 * actually stored in batch `title`/`cropName`. A token only resolves to a
 * term the catalogue search can match; `টমেটো→tomato` correctly yields a
 * no-match today because no tomato batch exists — never an invented listing.
 */
const PRODUCT_TERM_ALIASES: Readonly<Record<string, string>> = {
  "আম": "mango", "কলা": "banana", "পেয়ারা": "guava", "পেঁপে": "papaya",
  "পেপে": "papaya", "বেগুন": "eggplant", "মরিচ": "chili", "লঙ্কা": "chili",
  "টমেটো": "tomato", "আলু": "potato", "পেঁয়াজ": "onion", "শসা": "cucumber",
  "লেবু": "lemon", "লাউ": "lau", "পটল": "potol", "ঝিঙা": "jhinga",
  "ঢেঁড়স": "dherosh", "বরবটি": "borboti", "ধান": "rice", "চাল": "rice",
  "মাছ": "fish", "মধু": "honey", "মসলা": "spice",
  "brinjal": "eggplant", "aubergine": "eggplant",
};

const STRONG_MARKETPLACE_CUE =
  /\b(?:want|need|find|show|list|available|buy|sell(?:s|ing)?|have|price|cost|cheapest|cheaper|lowest|expensive|order|looking for|how much)\b|চাই|দেখাও|দেখান|আছে|আছেন|পাব|পাওয়া|খুঁজছি|দাম|বিক্রি|কিনতে|কিনব/i;
const GENERAL_AGRICULTURE_CUE =
  /\b(?:why|how does|how to|how do i|how can i|how should i|what is|what causes|difference between|tell me about|explain|grow|growing|cultivat\w*|plant\w*|soil|irrigat\w*|fertili[sz]\w*|pest\w*|diseas\w*|prun\w*|seedling\w*|crop rotation|nutrition|harvest timing|store|storage|storing|improv\w*|production|yield|suitable|schedules?|identify|ripen\w*|care for|taking care)\b|কীভাবে|কিভাবে|চাষ|মাটি|সেচ|সার|পোকা|রোগ|বীজ|পরাগ|সংরক্ষণ|কেন/i;
/**
 * Website/platform help. The subject-specific `how does … work` patterns are
 * deliberate: a bare `how does .*work` used to swallow general questions
 * like "How does photosynthesis work?" into platform help.
 */
const PLATFORM_CUE =
  /\b(?:what is krishihaat|what is this (?:site|website|platform)|how does (?:krishihaat|the platform|this (?:site|website|platform)|pre-?order|ordering|delivery|the marketplace) work|how does .*work on krishihaat|how (?:can|do|to) i (?:pre-?order|order|buy|sell|register|sign up|track)|how (?:can|do) i track (?:my )?order|track (?:my )?order|order (?:status|tracking)|where is my order|my orders?|become (?:a|an) (?:farmer|operator|seller)|contact (?:support|us|the team)|customer support|register|sign up|log ?in|dashboard|available quantity mean|what does available quantity|delivery charge|how does delivery work|pay in full|cash on delivery|pre-?order a harvest)\b|কীভাবে.*(?:অর্ডার|কিনব|বিক্রি করব|রেজিস্টার|নিবন্ধন)|অর্ডার করব|অর্ডার.*ট্র্যাক|আমার অর্ডার|সাপোর্ট|রেজিস্টার|প্ল্যাটফর্ম|ওয়েবসাইটে.*কাজ করে|krishihaat.*কাজ করে|মজুত.*মানে/i;
/** Platform cues specific enough to win even when a crop term is present. */
const PLATFORM_STRONG_CUE =
  /\b(?:what is krishihaat|krishihaat work|track (?:my )?order|order (?:status|tracking)|my orders?|become (?:a|an) (?:farmer|operator|seller)|contact (?:support|us|the team)|customer support|register|sign up|log ?in|dashboard|available quantity|delivery charge|how does delivery work)\b|সাপোর্ট|আমার অর্ডার|অর্ডার.*ট্র্যাক/i;
const CROP_CATALOGUE_CUE =
  /\b(?:what|which) crops?\b.*\b(?:available|season|open|now|here)\b|\bavailable crops?\b|\bwhich crops?\b|কোন ফসল|কোন সবজি|কী কী ফসল|কী কী সবজি|উপলব্ধ ফসল/i;
const FARM_CUE = /\bfarm(?:er|ers|s)?\b|কৃষক|খামার|ফার্ম/i;
const QUANTITY_CUE =
  /\bhow (?:much|many)\b|কতটুকু|কতগুলো|কত\s+\S{1,30}\s+(?:আছে|পাওয়া|আছেন)/i;
const DISCOVERY_CUE =
  /\b(?:show|list|browse|explore|see|get|find)\b[^?.!]*\b(?:all|every|available|upcoming|cheapest|latest|newest|highest|largest)\b|\b(?:available|all) (?:harvest )?batches\b|\bupcoming harvests\b|\bnext harvests?\b|\bhighest (?:available )?quantity\b|সব[^?.!]*ব্যাচ|সব[^?.!]*ফসল|উপলব্ধ ব্যাচ/i;
/**
 * Identity questions, anchored on you/your so "Who sells mangoes?" (a farm
 * search) can never match. Checked before conversation/product handling.
 */
const IDENTITY_CUE =
  /\bwhat(?:'s| is) your name[.!?\s]*$|\bwho are you[.!?\s]*$|\bwhat can you do[.!?\s]*$|\bwhat do you do[.!?\s]*$|\bwhat can you help(?: me)? with[.!?\s]*$|\bare you (?:an? )?(?:ai|artificial intelligence|human|robot|bot|real person)\b|\bwho (?:created|made|built|developed) you\b|\bwho (?:is|are) your (?:creator|maker|developer)\b|\bdo you have a name\b|\btell me about yourself\b|তোমার নাম (?:কী|কি)|আপনার নাম (?:কী|কি)|তুমি কে|আপনি কে|তুমি কী করতে পারো|আপনি কী করতে পারেন|কী করতে পারি|তোমাকে কে (?:বানিয়েছে|তৈরি করেছে)|আপনি কি (?:ai|এআই)|তোমার পরিচয়/i;
/** Whole-message small talk (greeting / how-are-you / thanks / bye), EN + BN. */
const CONVERSATION_CUE =
  /^(?:hi|hello|hey|hello there|hi there|hey there|good (?:morning|afternoon|evening|night)|how are you|how'?s it going|how is it going|thanks|thank you|bye|goodbye|see you|assalamu ?alaikum|alaikum assalam|সালাম|আসসালামু আলাইকুম|হ্যালো|শুভ (?:সকাল|বিকাল|সন্ধ্যা)|কেমন আছো|কেমন আছেন|কেমন আছিস|ধন্যবাদ|বিদায়)[.!?।\s]*$/i;

/** Crop vocabulary used only for safe spelling correction + unclear checks. */
const KNOWN_PRODUCT_TERMS = new Set([
  "mango", "banana", "guava", "papaya", "eggplant", "chili", "green", "rice",
  "fish", "honey", "spice", "tomato", "potato", "onion", "cucumber", "lemon",
  "lau", "potol", "jhinga", "dherosh", "borboti", "seasonal", "aromatic",
  "pure", "ground", "river", "okra", "bean", "gourd",
]);

const MISSPELLED_TERMS: Readonly<Record<string, string>> = {
  tometo: "tomato", tomatoe: "tomato", tomatto: "tomato", tomatos: "tomato",
  mangoo: "mango", mago: "mango", mannago: "mango",
  bananna: "banana", bannana: "banana", bonana: "banana",
  potatto: "potato", pototo: "potato",
  eggplent: "eggplant", brinjal: "eggplant",
  guaava: "guava", papayaa: "papaya", chillies: "chili", chilli: "chili",
};

const BENGALI_DIGITS: Record<string, string> = {
  "০": "0", "১": "1", "২": "2", "৩": "3", "৪": "4",
  "৫": "5", "৬": "6", "৭": "7", "৮": "8", "৯": "9",
};

// Note: inflected forms use the vowel sign ে (U+09C7), so "ের" is listed
// alongside the independent-letter "এর" (আমের = আম + ের, not আম + এর).
const BN_SUFFIXES = ["গুলো", "দেরকে", "দের", "গুলা", "ের", "এর", "কে", "তে", "য়", "ে"] as const;

function toAsciiDigits(value: string): string {
  return value.replace(/[০-৯]/g, (digit) => BENGALI_DIGITS[digit] ?? digit);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Strip at most two Bengali inflection suffixes (এর/তে/য়/ে/দের/গুলো…). */
function stripBnSuffix(token: string): string {
  if (!/\p{Script=Bengali}/u.test(token)) return token;
  let result = token;
  for (let rounds = 0; rounds < 2; rounds += 1) {
    const suffix = BN_SUFFIXES.find(
      (value) => result.endsWith(value) && result.length > value.length + 1,
    );
    if (!suffix) break;
    result = result.slice(0, -suffix.length);
  }
  return result;
}

function categoryFromText(text: string): CropCategory | undefined {
  for (const { category, terms } of CATEGORY_TERMS) {
    if (
      terms.some((term) =>
        new RegExp(`(^|[^a-z\\p{L}])${escapeRegex(term)}($|[^a-z\\p{L}])`, "iu").test(text) ||
        // Bengali inflected forms (সবজিতে, গাজীপুরে) still contain the base term.
        (/\p{Script=Bengali}/u.test(term) && text.includes(term)),
      )
    ) {
      return category;
    }
  }
  return undefined;
}

function districtFromText(text: string): string | undefined {
  const english = DISTRICTS.find((district) =>
    new RegExp(
      `(^|[^a-z])${escapeRegex(district.toLowerCase())}($|[^a-z])`,
      "i",
    ).test(text),
  );
  if (english) return english;
  return BENGALI_DISTRICTS.find(([alias]) => text.includes(alias))?.[1];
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
            String.raw`(?:under|below|less than|cheaper than)\s*${money}\s*${number}|${number}\s*${money}\s*(?:এর\s*)?(?:নিচে|কম|মধ্যে|ভিতরে)`,
            "i",
          ),
        ) ??
        text.match(
          new RegExp(String.raw`(?:up to|at most|maximum of)\s*${money}\s*${number}`, "i"),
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

  const inclusive = /up to|at most|maximum|at least|সর্বোচ্চ|পর্যন্ত|মধ্যে|ভিতরে/i.test(match[0]);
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

function editDistance(a: string, b: string): number {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 0; j <= b.length; j += 1) rows[0]![j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      rows[i]![j] = Math.min(
        rows[i - 1]![j]! + 1,
        rows[i]![j - 1]! + 1,
        rows[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
  }
  return rows[a.length]![b.length]!;
}

/**
 * Safe spelling correction for product terms only: curated misspellings
 * first, then a unique edit-distance-1 (or 2 for long words) match against
 * the known crop vocabulary. Never applied to Bengali tokens, short words,
 * stop words or district/category tokens (callers filter those first).
 */
function resolveSpelling(normalized: string): string {
  const curated = MISSPELLED_TERMS[normalized];
  if (curated) return curated;
  if (!/^[a-z]{4,}$/i.test(normalized) || KNOWN_PRODUCT_TERMS.has(normalized)) {
    return normalized;
  }
  const maxDistance = normalized.length >= 7 ? 2 : 1;
  let best: string | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;
  let tied = false;
  for (const known of KNOWN_PRODUCT_TERMS) {
    const distance = editDistance(normalized, known);
    if (distance < bestDistance) {
      best = known;
      bestDistance = distance;
      tied = false;
    } else if (distance === bestDistance) {
      tied = true;
    }
  }
  return best && !tied && bestDistance <= maxDistance ? best : normalized;
}

/** Quantity filters ("at least 500 kg available", "৫০০ কেজির বেশি"). */
function parseAvailableKgBound(
  text: string,
): { bound?: PriceBound; matchedText?: string } {
  const patterns: ReadonlyArray<{
    regex: RegExp;
    inclusive: boolean;
  }> = [
    {
      regex: /(?:at least|minimum(?: of)?|অন্তত|কমপক্ষে)\s*([\d,]+)\s*(?:kg|kilograms?|কেজি)\b/i,
      inclusive: true,
    },
    {
      regex: /(?:more than|over|above|greater than|বেশি(?:\s*হয়ে)?)\s*([\d,]+)\s*(?:kg|kilograms?|কেজি)\b/i,
      inclusive: false,
    },
    {
      regex: /([\d,]+)\s*(?:kg|kilograms?|কেজি)\s*(?:এর বেশি|থেকে বেশি|available|in stock)\b/i,
      inclusive: false,
    },
    {
      regex: /([\d,]+)\s*(?:kg|kilograms?|কেজি)\s*(?:or more|or above)\b/i,
      inclusive: true,
    },
  ];
  for (const { regex, inclusive } of patterns) {
    const match = text.match(regex);
    if (!match) continue;
    const value = Number(match[1]!.replaceAll(",", ""));
    if (Number.isFinite(value) && value > 0) {
      return { bound: { value, inclusive }, matchedText: match[0] };
    }
  }
  return {};
}

function isDistrictToken(token: string, district: string | undefined): boolean {
  const lower = token.toLowerCase();
  if (district?.toLowerCase().split(/[^\p{L}\p{M}\s]/gu).includes(lower)) return true;
  if (DISTRICTS.some((value) => value.toLowerCase() === lower)) return true;
  const base = stripBnSuffix(token);
  return BENGALI_DISTRICTS.some(([alias]) => alias === token || alias === base);
}

export function parseAiIntent(
  message: string,
  now = new Date(),
): ParsedAiIntent {
  const text = toAsciiDigits(message.normalize("NFC").toLowerCase());
  const isBengali = /\p{Script=Bengali}/u.test(text);

  // Identity and small talk never enter the product-search pipeline.
  if (IDENTITY_CUE.test(text)) {
    return { intent: "identity" };
  }
  if (CONVERSATION_CUE.test(text.trim())) {
    return { intent: "general_conversation" };
  }

  const category = categoryFromText(text);
  const district = districtFromText(text);
  // Quantity ("500 kg") is parsed before price and stripped from the text
  // used for price bounds, so "more than 500 kg" is never misread as price.
  const quantityBound = parseAvailableKgBound(text);
  const priceText = quantityBound.matchedText
    ? text.replace(quantityBound.matchedText, " ")
    : text;
  const minPricePerKg = parsePriceBound(priceText, "min");
  const maxPricePerKg = parsePriceBound(priceText, "max");
  const hasPriceBound = Boolean(minPricePerKg || maxPricePerKg);
  const harvestDateRange =
    /\bthis month\b|এই মাস/i.test(text) ? currentBangladeshMonth(now) : undefined;

  // Extract product terms first: intent precedence below depends on whether
  // a concrete product (or none) was actually requested.
  const rawTokens = text
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 0);

  const terms: string[] = [];
  for (const rawToken of rawTokens) {
    const baseToken = stripBnSuffix(rawToken);
    const alias = PRODUCT_TERM_ALIASES[baseToken] ?? PRODUCT_TERM_ALIASES[rawToken];
    const candidate = alias ?? rawToken;
    const normalized = normalizeProductTerm(candidate);
    // Stop/category/district checks run on raw, base and normalized forms —
    // never only on the singularised form (the `batche`/`doe`/`thi` bug).
    if (
      STOP_WORDS.has(rawToken) ||
      STOP_WORDS.has(baseToken) ||
      STOP_WORDS.has(normalized) ||
      CATEGORY_WORDS.has(rawToken) ||
      CATEGORY_WORDS.has(baseToken) ||
      CATEGORY_WORDS.has(normalized) ||
      isDistrictToken(rawToken, district) ||
      isDistrictToken(baseToken, district) ||
      !normalized ||
      normalized.length <= 1 ||
      /^\d+$/.test(normalized)
    ) {
      continue;
    }
    const resolved = alias ? normalized : resolveSpelling(normalized);
    if (
      STOP_WORDS.has(resolved) ||
      CATEGORY_WORDS.has(resolved) ||
      isDistrictToken(resolved, district)
    ) {
      continue;
    }
    if (!terms.includes(resolved)) terms.push(resolved);
    if (terms.length >= 5) break;
  }

  const hasStrongMarketplaceCue = STRONG_MARKETPLACE_CUE.test(text);
  const isGeneralQuestion =
    GENERAL_AGRICULTURE_CUE.test(text) && !hasStrongMarketplaceCue && !hasPriceBound;

  // Website help wins when the cue is specific (track/support/register/…)
  // or when no concrete product was requested ("How can I pre-order crops?"
  // has no product term) — "How can I buy mangoes?" stays a product search.
  if (
    PLATFORM_CUE.test(text) &&
    (PLATFORM_STRONG_CUE.test(text) || terms.length === 0)
  ) {
    return { intent: "platform_help" };
  }
  if (isGeneralQuestion) {
    return { intent: "general_agriculture" };
  }
  if (CROP_CATALOGUE_CUE.test(text) && terms.length === 0) {
    const scoped = Boolean(category || district);
    return {
      // Unscoped catalogue browsing is marketplace discovery; a scoped
      // catalogue ("crops in Gazipur") stays a crop search.
      intent: scoped ? "crop_search" : "marketplace_discovery",
      criteria: {
        terms,
        ...(category ? { category } : {}),
        ...(district ? { district } : {}),
        sortBy: "harvest",
      },
    };
  }

  const sortBy: AiBatchSearchCriteria["sortBy"] =
    /highest (?:available )?quantity|largest (?:available )?quantity|most quantity|বেশি পরিমাণ|সর্বোচ্চ পরিমাণ/i.test(text)
      ? "quantity"
      : /দামি|সবচেয়ে বেশি দাম|most expensive|highest price/i.test(text)
        ? "price-desc"
        : /\b(?:cheapest|cheaper|lowest price|least expensive)\b|সস্তা|সবচেয়ে কম|সর্বনিম্ন|কম দাম/i.test(text)
          ? "price"
          : "harvest";

  const criteria: AiBatchSearchCriteria = {
    terms,
    ...(category ? { category } : {}),
    ...(district ? { district } : {}),
    ...(minPricePerKg ? { minPricePerKg } : {}),
    ...(maxPricePerKg ? { maxPricePerKg } : {}),
    ...(quantityBound.bound ? { availableKg: quantityBound.bound } : {}),
    ...(harvestDateRange ? { harvestDateRange } : {}),
    ...(QUANTITY_CUE.test(text) && hasStrongMarketplaceCue
      ? { quantityQuestion: true }
      : {}),
    sortBy,
  };

  if (FARM_CUE.test(text) && (terms.length > 0 || category || district)) {
    return { intent: "farm_search", criteria: { ...criteria, matchFarmName: true } };
  }

  const hasSpecificCriteria =
    terms.length > 0 ||
    Boolean(category || district || hasPriceBound || quantityBound.bound || harvestDateRange);
  if (!hasSpecificCriteria && DISCOVERY_CUE.test(text)) {
    return { intent: "marketplace_discovery", criteria };
  }
  // Cue-less message with nothing recognisable (or a single unknown word
  // such as "hmm"/"asdf"): ask for clarification instead of searching. A
  // single KNOWN product term ("Mango") is a real product search.
  if (
    !hasStrongMarketplaceCue &&
    !category &&
    !district &&
    !hasPriceBound &&
    !quantityBound.bound &&
    !harvestDateRange &&
    (terms.length === 0 ||
      (terms.length === 1 && !KNOWN_PRODUCT_TERMS.has(terms[0]!)))
  ) {
    return { intent: "unclear" };
  }
  if (!hasStrongMarketplaceCue && terms.length > 2 && !category && !district && !hasPriceBound) {
    return { intent: "general_agriculture" };
  }

  return { intent: "product_search", criteria };
}
