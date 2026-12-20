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

test("matches stored Bangla crop names without adding translated aliases", () => {
  const parsed = parseAiIntent("আমি আম চাই");
  assert.equal(parsed.intent, "product_search");
  if (parsed.intent === "product_search") {
    assert.deepEqual(parsed.criteria.terms, ["আম"]);
  }

  const banglaPrice = parseAiIntent("টমেটো ১০০ টাকার নিচে");
  assert.equal(banglaPrice.intent, "product_search");
  if (banglaPrice.intent === "product_search") {
    assert.deepEqual(banglaPrice.criteria.terms, ["টমেটো"]);
    assert.deepEqual(banglaPrice.criteria.maxPricePerKg, {
      value: 100,
      inclusive: false,
    });
  }
});

test("keeps general growing questions out of marketplace search", () => {
  const parsed = parseAiIntent("How do I grow tomatoes in a small garden?");
  assert.deepEqual(parsed, { intent: "general_agriculture" });

  const categoryAdvice = parseAiIntent("What vegetables grow well in Dhaka?");
  assert.deepEqual(categoryAdvice, { intent: "general_agriculture" });
});
