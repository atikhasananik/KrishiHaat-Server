import assert from "node:assert/strict";
import test from "node:test";
import { buildAiBatchFilter } from "./batches.service.ts";

test("AI batch filters always exclude closed and sold-out batches", () => {
  const filter = buildAiBatchFilter({
    terms: ["tomato"],
    sortBy: "harvest",
  });

  assert.equal(filter.status, "open");
  assert.deepEqual(filter.availableKg, { $gt: 0 });
  assert.match(String(filter.$and?.[0]?.$or?.[0]?.title), /tomato/i);
});

test("AI batch filters apply category, district, price, and month constraints", () => {
  const from = new Date("2026-12-01T00:00:00.000Z");
  const before = new Date("2027-01-01T00:00:00.000Z");
  const filter = buildAiBatchFilter({
    terms: [],
    category: "Rice & Grain",
    district: "dhaka",
    minPricePerKg: { value: 20, inclusive: true },
    maxPricePerKg: { value: 100, inclusive: false },
    harvestDateRange: { from, before },
    sortBy: "price",
  });

  assert.equal(filter.category, "Rice & Grain");
  assert.equal(filter.district, "Dhaka");
  assert.deepEqual(filter.pricePerKg, { $gte: 20, $lt: 100 });
  assert.deepEqual(filter.harvestDate, { $gte: from, $lt: before });
});

test("AI search escapes user-controlled product text before building regexes", () => {
  const filter = buildAiBatchFilter({
    terms: ["mango.*"],
    sortBy: "harvest",
  });
  const titleRegex = filter.$and?.[0]?.$or?.[0]?.title;
  assert.ok(titleRegex instanceof RegExp);
  assert.equal(titleRegex.test("Mango.* is literal"), true);
  assert.equal(titleRegex.test("Mango is not a wildcard match"), false);
});
