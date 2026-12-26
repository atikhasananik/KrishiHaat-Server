import assert from "node:assert/strict";
import test from "node:test";
import { buildTotalKgUpdate } from "./batches.service.ts";

// KH-AUD-02 regression tests for the pure stock-adjustment planner behind
// updateBatch's atomic conditional $inc write. Live concurrent-transaction
// reproduction against a real MongoDB is BLOCKED in this environment (no
// isolated replica-set test DB; db.ts hardcodes the Atlas host — see
// QA-SECURITY-AUDIT.md KH-AUD-10), so interleavings below are asserted at
// the arithmetic level the MongoDB single-document atomic update relies on:
// $inc applies to the CURRENT stored availableKg, never to the snapshot.

test("editing totalKg without concurrent purchases applies the exact delta", () => {
  const plan = buildTotalKgUpdate({ totalKg: 100, availableKg: 100 }, 100);
  assert.deepEqual(plan, { ok: true, deltaKg: 0, minAvailableKg: 0, soldKg: 0 });
});

test("increasing totalKg updates available stock by the same delta", () => {
  const plan = buildTotalKgUpdate({ totalKg: 100, availableKg: 30 }, 150);
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.equal(plan.deltaKg, 50);
  assert.equal(plan.soldKg, 70);
  // 30 available + 50 delta = 80 <= 150 total; sold stays 70.
  assert.equal(30 + plan.deltaKg, 80);
});

test("reducing totalKg below committed (settled) stock is rejected", () => {
  // Committed = totalKg - availableKg (pending orders hold no stock).
  const plan = buildTotalKgUpdate({ totalKg: 100, availableKg: 30 }, 69);
  assert.deepEqual(plan, { ok: false, soldKg: 70 });
});

test("reducing totalKg to exactly the committed quantity is allowed", () => {
  const plan = buildTotalKgUpdate({ totalKg: 100, availableKg: 30 }, 70);
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.equal(plan.deltaKg, -30);
  assert.equal(plan.minAvailableKg, 30);
  assert.equal(30 + plan.deltaKg, 0); // available lands on exactly 0, never negative
});

test("sold-out batch can be increased but not decreased", () => {
  const grow = buildTotalKgUpdate({ totalKg: 100, availableKg: 0 }, 120);
  assert.equal(grow.ok, true);
  if (grow.ok) assert.equal(grow.deltaKg, 20);

  const shrink = buildTotalKgUpdate({ totalKg: 100, availableKg: 0 }, 90);
  assert.deepEqual(shrink, { ok: false, soldKg: 100 });
});

test("concurrent settle is preserved: delta applies to post-settle availability", () => {
  // Snapshot at edit-read time: total 100, available 30 (sold 70).
  const plan = buildTotalKgUpdate({ totalKg: 100, availableKg: 30 }, 140);
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.equal(plan.deltaKg, 40);

  // A payment settle of 10 kg lands before the edit writes: available 20.
  const availableAfterSettle = 20;
  const availableAfterEdit = availableAfterSettle + plan.deltaKg; // $inc on current value
  assert.equal(availableAfterEdit, 60);
  // Sold after both operations: 140 - 60 = 80 = 70 (before) + 10 (settled).
  // The settled 10 kg is NOT resurrected as available stock.
  assert.equal(140 - availableAfterEdit, 80);
  assert.ok(availableAfterEdit >= 0 && availableAfterEdit <= 140);
});

test("write-time guard blocks a decrease overtaken by a settle", () => {
  // Edit wants 100 -> 80 (reduction 20) based on available 30.
  const plan = buildTotalKgUpdate({ totalKg: 100, availableKg: 30 }, 80);
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.equal(plan.minAvailableKg, 20);
  // Settle of 15 kg lands first: available 15 < guard 20, so the atomic
  // filter (availableKg >= minAvailableKg) does not match and the edit
  // is rejected with 409 instead of writing a negative/resurrected value.
  const availableAfterSettle = 15;
  assert.equal(availableAfterSettle >= plan.minAvailableKg, false);
});
