import assert from "node:assert/strict";
import test from "node:test";
import { parseAiIntent } from "./ai.intent.ts";

test("parses product names and availability requests into bounded searches", () => {
  const mango = parseAiIntent("I want mango.");
  assert.equal(mango.intent, "product_search");
  if (mango.intent === "product_search") {
    assert.deepEqual(mango.criteria.terms, ["mango"]);
  }

  const vegetables = parseAiIntent("Show me available vegetables.");
  assert.equal(vegetables.intent, "product_search");
  if (vegetables.intent === "product_search") {
    assert.equal(vegetables.criteria.category, "Vegetable");
    assert.deepEqual(vegetables.criteria.terms, []);
  }

  const current = parseAiIntent("What is currently available?");
  assert.equal(current.intent, "product_search");

  const tomatoes = parseAiIntent("Do you have fresh tomatoes?");
  assert.equal(tomatoes.intent, "product_search");
  if (tomatoes.intent === "product_search") {
    assert.deepEqual(tomatoes.criteria.terms, ["tomato"]);
  }

  const dhaka = parseAiIntent("Show me vegetables in Dhaka");
  assert.equal(dhaka.intent, "product_search");
  if (dhaka.intent === "product_search") {
    assert.equal(dhaka.criteria.district, "Dhaka");
    assert.deepEqual(dhaka.criteria.terms, []);
  }
});

test("parses price, district, and harvest month constraints", () => {
  const parsed = parseAiIntent(
    "Show me rice under 100 taka in Dhaka this month",
    new Date("2026-12-20T12:00:00.000Z"),
  );
  assert.equal(parsed.intent, "product_search");
  if (parsed.intent === "product_search") {
    assert.equal(parsed.criteria.category, "Rice & Grain");
    assert.equal(parsed.criteria.district, "Dhaka");
    assert.deepEqual(parsed.criteria.maxPricePerKg, {
      value: 100,
      inclusive: false,
    });
    assert.deepEqual(parsed.criteria.harvestDateRange, {
      from: new Date("2026-11-30T18:00:00.000Z"),
      before: new Date("2026-12-31T18:00:00.000Z"),
    });
  }
});

test("resolves Bangla crop names to stored English terms", () => {
  const parsed = parseAiIntent("আমি আম চাই");
  assert.equal(parsed.intent, "product_search");
  if (parsed.intent === "product_search") {
    assert.deepEqual(parsed.criteria.terms, ["mango"]);
  }

  const banglaPrice = parseAiIntent("টমেটো ১০০ টাকার নিচে");
  assert.equal(banglaPrice.intent, "product_search");
  if (banglaPrice.intent === "product_search") {
    assert.deepEqual(banglaPrice.criteria.terms, ["tomato"]);
    assert.deepEqual(banglaPrice.criteria.maxPricePerKg, {
      value: 100,
      inclusive: false,
    });
  }
});

test("stop words never leak into terms as singularised junk", () => {
  const cases: ReadonlyArray<readonly [string, string[]]> = [
    ["Show me available mango batches.", ["mango"]],
    ["How much does mango cost?", ["mango"]],
    ["Find the cheapest available tomatoes.", ["tomato"]],
    ["mango price today", ["mango"]],
    ["I need mangoes under 100 taka per kg in Gazipur.", ["mango"]],
  ];
  for (const [message, expectedTerms] of cases) {
    const parsed = parseAiIntent(message);
    assert.equal(parsed.intent, "product_search", message);
    if (parsed.intent === "product_search") {
      assert.deepEqual(parsed.criteria.terms, expectedTerms, message);
    }
  }
});

test("parses sorts, quantity and farm questions", () => {
  const expensive = parseAiIntent("most expensive mango");
  assert.equal(expensive.intent, "product_search");
  if (expensive.intent === "product_search") {
    assert.equal(expensive.criteria.sortBy, "price-desc");
  }

  const quantity = parseAiIntent("How much mango is available?");
  assert.equal(quantity.intent, "product_search");
  if (quantity.intent === "product_search") {
    assert.equal(quantity.criteria.quantityQuestion, true);
    assert.deepEqual(quantity.criteria.terms, ["mango"]);
  }

  const farm = parseAiIntent("Which farmer sells mangoes?");
  assert.equal(farm.intent, "farm_search");
  if (farm.intent === "farm_search") {
    assert.deepEqual(farm.criteria.terms, ["mango"]);
    assert.equal(farm.criteria.matchFarmName, true);
  }

  const farmBn = parseAiIntent("কোন কৃষক আম বিক্রি করে?");
  assert.equal(farmBn.intent, "farm_search");
  if (farmBn.intent === "farm_search") {
    assert.deepEqual(farmBn.criteria.terms, ["mango"]);
  }

  const cheapestBn = parseAiIntent("সবথেকে সস্তা টমেটো দেখাও");
  assert.equal(cheapestBn.intent, "product_search");
  if (cheapestBn.intent === "product_search") {
    assert.deepEqual(cheapestBn.criteria.terms, ["tomato"]);
    assert.equal(cheapestBn.criteria.sortBy, "price");
  }
});

test("resolves Bengali categories and districts", () => {
  const bnVegetables = parseAiIntent("গাজীপুর থেকে সবজি দেখাও");
  assert.equal(bnVegetables.intent, "product_search");
  if (bnVegetables.intent === "product_search") {
    assert.equal(bnVegetables.criteria.category, "Vegetable");
    assert.equal(bnVegetables.criteria.district, "Gazipur");
    assert.deepEqual(bnVegetables.criteria.terms, []);
  }

  const bnMango = parseAiIntent("গাজীপুরে আম আছে?");
  assert.equal(bnMango.intent, "product_search");
  if (bnMango.intent === "product_search") {
    assert.equal(bnMango.criteria.district, "Gazipur");
    assert.deepEqual(bnMango.criteria.terms, ["mango"]);
  }

  const bnBanana = parseAiIntent("কলা দেখাও");
  assert.equal(bnBanana.intent, "product_search");
  if (bnBanana.intent === "product_search") {
    assert.deepEqual(bnBanana.criteria.terms, ["banana"]);
  }

  // Inflected Bengali (আমের = আম + ের) must resolve to the stored crop term.
  const bnPrice = parseAiIntent("আমের দাম কত?");
  assert.equal(bnPrice.intent, "product_search");
  if (bnPrice.intent === "product_search") {
    assert.deepEqual(bnPrice.criteria.terms, ["mango"]);
  }

  const monthOnly = parseAiIntent("harvests this month");
  assert.equal(monthOnly.intent, "product_search");
  if (monthOnly.intent === "product_search") {
    assert.deepEqual(monthOnly.criteria.terms, []);
    assert.ok(monthOnly.criteria.harvestDateRange);
  }
});

test("routes greetings, platform help and catalogue questions separately", () => {
  assert.deepEqual(parseAiIntent("Hello"), { intent: "general_conversation" });
  assert.deepEqual(parseAiIntent("hello there"), {
    intent: "general_conversation",
  });
  assert.deepEqual(parseAiIntent("How does KrishiHaat work?"), {
    intent: "platform_help",
  });
  assert.deepEqual(parseAiIntent("Pre-order a harvest batch"), {
    intent: "platform_help",
  });
  assert.deepEqual(parseAiIntent("What does available quantity mean?"), {
    intent: "platform_help",
  });

  const catalogue = parseAiIntent("What crops are available in Gazipur?");
  assert.equal(catalogue.intent, "crop_search");
  if (catalogue.intent === "crop_search") {
    assert.equal(catalogue.criteria.district, "Gazipur");
    assert.deepEqual(catalogue.criteria.terms, []);
  }
});

test("keeps general growing questions out of marketplace search", () => {
  const parsed = parseAiIntent("How do I grow tomatoes in a small garden?");
  assert.deepEqual(parsed, { intent: "general_agriculture" });

  const categoryAdvice = parseAiIntent("What vegetables grow well in Dhaka?");
  assert.deepEqual(categoryAdvice, { intent: "general_agriculture" });

  const storage = parseAiIntent("How should I store harvested vegetables?");
  assert.deepEqual(storage, { intent: "general_agriculture" });
});

test("identity questions never enter product search", () => {
  const identityPrompts = [
    "What's your name?",
    "WHO are you?",
    "Who are you?",
    "What can you do?",
    "What can you help me with?",
    "Are you an AI?",
    "Who created you?",
    "তোমার নাম কী?",
    "আপনি কে?",
  ];
  for (const prompt of identityPrompts) {
    assert.deepEqual(parseAiIntent(prompt), { intent: "identity" }, prompt);
  }

  // Guards: who/what questions about products stay marketplace searches.
  const farm = parseAiIntent("Which farmer sells mangoes?");
  assert.equal(farm.intent, "farm_search");
  const whoBuys = parseAiIntent("Who sells mangoes in Gazipur?");
  assert.equal(whoBuys.intent, "product_search");
  if (whoBuys.intent === "product_search") {
    assert.deepEqual(whoBuys.criteria.terms, ["mango"]);
    assert.equal(whoBuys.criteria.district, "Gazipur");
  }
});

test("expands greeting and small-talk coverage (EN + BN)", () => {
  const conversationPrompts = [
    "Hello!",
    "How are you?",
    "Good morning",
    "Hey there",
    "Bye",
    "Thank you",
    "ধন্যবাদ।",
    "কেমন আছো?",
    "শুভ সকাল",
  ];
  for (const prompt of conversationPrompts) {
    assert.deepEqual(
      parseAiIntent(prompt),
      { intent: "general_conversation" },
      prompt,
    );
  }
});

test("routes website questions to platform help, not general knowledge", () => {
  const platformPrompts = [
    "What is KrishiHaat?",
    "How does KrishiHaat work?",
    "How can I pre-order crops?",
    "How do I become a farmer?",
    "How do I track my order?",
    "How can I contact support?",
  ];
  for (const prompt of platformPrompts) {
    assert.deepEqual(parseAiIntent(prompt), { intent: "platform_help" }, prompt);
  }

  // Buying a named crop stays a product search even with a buy verb.
  const buyMango = parseAiIntent("How can I buy mangoes in Gazipur?");
  assert.equal(buyMango.intent, "product_search");
});

test("keeps general knowledge questions out of platform and product search", () => {
  assert.deepEqual(parseAiIntent("Why do mangoes ripen?"), {
    intent: "general_agriculture",
  });
  assert.deepEqual(parseAiIntent("How does photosynthesis work?"), {
    intent: "general_agriculture",
  });
  assert.deepEqual(parseAiIntent("How can I store tomatoes?"), {
    intent: "general_agriculture",
  });
});

test("marketplace discovery covers browse-all, cheapest and highest-quantity", () => {
  const all = parseAiIntent("Show all available batches.");
  assert.equal(all.intent, "marketplace_discovery");
  if (all.intent === "marketplace_discovery") {
    assert.deepEqual(all.criteria.terms, []);
  }

  const cheapest = parseAiIntent("Show the cheapest available batch.");
  assert.equal(cheapest.intent, "marketplace_discovery");
  if (cheapest.intent === "marketplace_discovery") {
    assert.equal(cheapest.criteria.sortBy, "price");
  }

  const highest = parseAiIntent("Which batch has the highest quantity?");
  assert.equal(highest.intent, "marketplace_discovery");
  if (highest.intent === "marketplace_discovery") {
    assert.equal(highest.criteria.sortBy, "quantity");
  }

  const explore = parseAiIntent("Explore available crops.");
  assert.equal(explore.intent, "marketplace_discovery");

  const nearMe = parseAiIntent("Find available harvest batches near me.");
  assert.equal(nearMe.intent, "marketplace_discovery");

  const unscopedCrops = parseAiIntent("What crops are available?");
  assert.equal(unscopedCrops.intent, "marketplace_discovery");

  const upcoming = parseAiIntent("Are there any upcoming harvests?");
  assert.equal(upcoming.intent, "marketplace_discovery");
  if (upcoming.intent === "marketplace_discovery") {
    assert.deepEqual(upcoming.criteria.terms, []);
  }
});

test("corrects safe crop spelling mistakes and parses quantity filters", () => {
  const misspelled = parseAiIntent("Give me tometo");
  assert.equal(misspelled.intent, "product_search");
  if (misspelled.intent === "product_search") {
    assert.deepEqual(misspelled.criteria.terms, ["tomato"]);
  }

  const banana = parseAiIntent("Show bananna");
  assert.equal(banana.intent, "product_search");
  if (banana.intent === "product_search") {
    assert.deepEqual(banana.criteria.terms, ["banana"]);
  }

  const quantity = parseAiIntent("Show mangoes with at least 500 kg available");
  assert.equal(quantity.intent, "product_search");
  if (quantity.intent === "product_search") {
    assert.deepEqual(quantity.criteria.availableKg, {
      value: 500,
      inclusive: true,
    });
    assert.equal(quantity.criteria.minPricePerKg, undefined);
    assert.deepEqual(quantity.criteria.terms, ["mango"]);
  }
});

test("cue-less unknown messages are unclear, not product searches", () => {
  assert.deepEqual(parseAiIntent("hmm"), { intent: "unclear" });
  assert.deepEqual(parseAiIntent("asdf"), { intent: "unclear" });

  const bnTomato = parseAiIntent("আমার জন্য টমেটো খুঁজে দাও।");
  assert.equal(bnTomato.intent, "product_search");
  if (bnTomato.intent === "product_search") {
    assert.deepEqual(bnTomato.criteria.terms, ["tomato"]);
  }
});
