import assert from "node:assert/strict";
import test from "node:test";
import type { AiBatchResult } from "./ai.interface.ts";
import { answerChat } from "./ai.service.ts";
import { AppError } from "../../utils/app-error.ts";

const mangoBatch: AiBatchResult = {
  _id: "66a000000000000000000001",
  title: "Himsagar Mango",
  cropName: "Mango",
  category: "Fruit",
  image: "https://images.example.test/mango.jpg",
  district: "Rajshahi",
  harvestDate: "2026-06-15T00:00:00.000Z",
  totalKg: 80,
  availableKg: 50,
  pricePerKg: 80,
  minOrderKg: 5,
  deliveryCharge: 60,
  status: "open",
  farmName: "Green Valley Farm",
  averageRating: 4.5,
  totalReviews: 12,
  soldOut: false,
};

const userMessage = (content: string) => [{ role: "user" as const, content }];

test("retrieves matches before Groq and passes only structured live context", async () => {
  let context = "";
  let criteriaTerms: string[] = [];
  const response = await answerChat(userMessage("I want mango"), {
    searchBatches: async (criteria) => {
      criteriaTerms = criteria.terms;
      return [mangoBatch];
    },
    generate: async (_messages, grounding) => {
      context = grounding ?? "";
      return "I found a mango harvest.";
    },
  });

  assert.deepEqual(criteriaTerms, ["mango"]);
  assert.equal(response.intent, "product_search");
  assert.equal(response.batches[0]?._id, mangoBatch._id);
  assert.match(context, /"batchId":"66a000000000000000000001"/);
  assert.match(context, /"pricePerKg":80/);
  assert.doesNotMatch(context, /operatorEmail|buyerEmail/);
});

test("returns a deterministic no-match response without calling Groq", async () => {
  let generated = false;
  const response = await answerChat(userMessage("Do you have tomatoes?"), {
    searchBatches: async () => [],
    generate: async () => {
      generated = true;
      return "This must not be used.";
    },
  });

  assert.equal(response.intent, "product_search");
  assert.deepEqual(response.batches, []);
  assert.match(response.reply, /couldn't find any matching batches/i);
  assert.equal(generated, false);
});

test("returns real matching batches with a safe fallback when Groq fails", async () => {
  const response = await answerChat(userMessage("I want mango"), {
    searchBatches: async () => [mangoBatch],
    generate: async () => {
      throw new Error("provider timed out");
    },
  });

  assert.equal(response.batches.length, 1);
  assert.match(response.reply, /found 1 open batch/i);
  // Fallback surfaces the real retrieved record instead of losing it.
  assert.match(response.reply, /৳80\/kg/);
  assert.match(response.reply, /Green Valley Farm/);
});

test("does not call Groq or fabricate results when MongoDB search fails", async () => {
  let generated = false;
  await assert.rejects(
    () =>
      answerChat(userMessage("I want mango"), {
        searchBatches: async () => {
          throw new Error("database unavailable");
        },
        generate: async () => {
          generated = true;
          return "invented";
        },
      }),
    (error: unknown) =>
      error instanceof AppError &&
      error.statusCode === 503 &&
      /Live harvest listings are unavailable/.test(error.message),
  );
  assert.equal(generated, false);
});

test("identity and conversation turns are Groq-answered without DB search", async () => {
  let searched = false;
  const generated: string[] = [];
  const deps = {
    searchBatches: async () => {
      searched = true;
      return [];
    },
    generate: async (_messages: unknown, grounding?: string) => {
      generated.push(grounding ?? "");
      return "I'm Krishi AI, your friendly assistant at KrishiHaat.";
    },
  };

  const identity = await answerChat(userMessage("What's your name?"), deps);
  assert.equal(identity.intent, "identity");
  assert.match(identity.reply, /Krishi AI/);
  assert.match(generated[0] ?? "", /identity question/);
  assert.deepEqual(identity.suggestions, [
    "What can you help me with?",
    "Explore available crops.",
    "How does KrishiHaat work?",
  ]);

  const greeting = await answerChat(userMessage("How are you?"), deps);
  assert.equal(greeting.intent, "general_conversation");
  assert.equal(searched, false);
  assert.equal(generated.length, 2);
});

test("identity, conversation and platform fallbacks work when Groq fails", async () => {
  const failing = {
    generate: async () => {
      throw new Error("provider down");
    },
  };

  const identity = await answerChat(userMessage("Who created you?"), failing);
  assert.equal(identity.intent, "identity");
  assert.match(identity.reply, /AI assistant, not a human/);
  assert.deepEqual(identity.batches, []);

  const thanks = await answerChat(userMessage("Thank you"), failing);
  assert.equal(thanks.intent, "general_conversation");
  assert.match(thanks.reply, /welcome/i);

  const platform = await answerChat(
    userMessage("How do I track my order?"),
    failing,
  );
  assert.equal(platform.intent, "platform_help");
  assert.match(platform.reply, /Buyer dashboard/);
  assert.deepEqual(platform.suggestions, [
    "How can I pre-order crops?",
    "How do I track my order?",
    "How can I contact support?",
  ]);

  const unclear = await answerChat(userMessage("hmm"), failing);
  assert.equal(unclear.intent, "unclear");
  assert.match(unclear.reply, /didn't quite catch that/);
});

test("marketplace discovery searches the DB with browse criteria", async () => {
  let seenSort: string | undefined;
  const response = await answerChat(
    userMessage("Which batch has the highest quantity?"),
    {
      searchBatches: async (criteria) => {
        seenSort = criteria.sortBy;
        assert.deepEqual(criteria.terms, []);
        return [mangoBatch];
      },
      generate: async () => "The largest batch is Himsagar Mango.",
    },
  );
  assert.equal(response.intent, "marketplace_discovery");
  assert.equal(seenSort, "quantity");
  assert.equal(response.batches.length, 1);
  assert.ok((response.suggestions?.length ?? 0) > 0);
});

test("unscoped crop catalogue is discovery, scoped stays crop_search", async () => {
  const listCrops = async () => [
    {
      name: "Mango",
      category: "Fruit" as const,
      image: "https://images.example.test/mango.jpg",
      batchCount: 2,
      totalAvailableKg: 300,
      cheapestPricePerKg: 96,
    },
  ];

  const discovery = await answerChat(
    userMessage("What crops are available?"),
    { listCrops },
  );
  assert.equal(discovery.intent, "marketplace_discovery");
  assert.equal(discovery.crops?.[0]?.name, "Mango");

  const scoped = await answerChat(
    userMessage("What crops are available in Gazipur?"),
    { listCrops },
  );
  assert.equal(scoped.intent, "crop_search");
});

test("crop catalogue questions return live crop summaries without Groq", async () => {
  let generated = false;
  const response = await answerChat(
    userMessage("What crops are available in Gazipur?"),
    {
      listCrops: async (criteria) => {
        assert.equal(criteria?.district, "Gazipur");
        return [
          {
            name: "Mango",
            category: "Fruit" as const,
            image: "https://images.example.test/mango.jpg",
            batchCount: 2,
            totalAvailableKg: 300,
            cheapestPricePerKg: 96,
          },
        ];
      },
      generate: async () => {
        generated = true;
        return "unused";
      },
    },
  );

  assert.equal(response.intent, "crop_search");
  assert.equal(response.crops?.[0]?.name, "Mango");
  assert.match(response.reply, /Mango.*৳96\/kg/);
  assert.equal(generated, false);
});

test("quantity questions pass summed totals into the grounding context", async () => {
  let context = "";
  const response = await answerChat(userMessage("How much mango is available?"), {
    searchBatches: async () => [mangoBatch],
    summarizeBatches: async (criteria) => {
      assert.deepEqual(criteria.terms, ["mango"]);
      return { batchCount: 16, totalAvailableKg: 12345 };
    },
    generate: async (_messages, grounding) => {
      context = grounding ?? "";
      return "There are 12345 kg of mango across open batches.";
    },
  });

  assert.equal(response.totalAvailableKg, 12345);
  assert.match(context, /"totalAvailableKg":12345/);
  assert.match(context, /"matchingBatches":16/);
});

test("discards grounded replies quoting prices outside the retrieved records", async () => {
  const response = await answerChat(userMessage("I want mango"), {
    searchBatches: async () => [mangoBatch],
    generate: async () => "Mango is only ৳45/kg at Green Valley Farm!",
  });

  assert.equal(response.batches.length, 1);
  assert.match(response.reply, /৳80\/kg/);
  assert.doesNotMatch(response.reply, /৳45/);
});

test("elliptical follow-ups inherit product criteria from context", async () => {
  let seenTerms: string[] = [];
  await answerChat(
    [
      { role: "user", content: "I want mango" },
      { role: "assistant", content: "Here are mango batches." },
      { role: "user", content: "under 100 taka" },
    ],
    {
      searchBatches: async (criteria) => {
        seenTerms = criteria.terms;
        assert.deepEqual(criteria.maxPricePerKg, { value: 100, inclusive: false });
        return [mangoBatch];
      },
      generate: async () => "Under 100 taka mango batches.",
    },
  );
  assert.deepEqual(seenTerms, ["mango"]);
});

test("general farming questions bypass MongoDB batch search", async () => {
  let searched = false;
  const response = await answerChat(userMessage("How do I grow tomatoes?"), {
    searchBatches: async () => {
      searched = true;
      return [];
    },
    generate: async (_messages, grounding) => {
      assert.equal(grounding, undefined);
      return "Prepare well-drained soil.";
    },
  });

  assert.equal(response.intent, "general_agriculture");
  assert.deepEqual(response.batches, []);
  assert.equal(searched, false);
});
