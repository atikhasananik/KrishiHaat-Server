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
  assert.doesNotMatch(response.reply, /80|Green Valley/);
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
