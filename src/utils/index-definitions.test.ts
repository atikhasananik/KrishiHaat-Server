import assert from "node:assert/strict";
import test from "node:test";
import type { IndexDescription } from "mongodb";
import {
  assertNoDuplicateIndexDefinitions,
  buildUniqueKeyCheckPipeline,
  findEquivalentIndex,
  INDEX_DEFINITIONS,
} from "./index-definitions.ts";

test("the index manifest has no duplicate key definitions per collection", () => {
  assert.doesNotThrow(() =>
    assertNoDuplicateIndexDefinitions(INDEX_DEFINITIONS),
  );
});

test("duplicate key definitions are rejected even when names differ", () => {
  assert.throws(
    () =>
      assertNoDuplicateIndexDefinitions([
        {
          collection: "reviews",
          key: { operatorEmail: 1 },
          options: { name: "operatorEmail_1" },
        },
        {
          collection: "reviews",
          key: { operatorEmail: 1 },
          options: { name: "reviews_operator_idx", unique: true },
        },
      ]),
    /Duplicate index definitions/,
  );
});

test("a legacy default-named reviews index satisfies the named definition", () => {
  const required = INDEX_DEFINITIONS.find(
    (definition) =>
      definition.collection === "reviews" &&
      "operatorEmail" in definition.key,
  );
  assert.ok(required);

  const existing: IndexDescription = {
    name: "operatorEmail_1",
    key: { operatorEmail: 1 },
  };
  assert.equal(findEquivalentIndex([existing], required), existing);
});

test("the existing default-named compound review index is reusable", () => {
  const required = INDEX_DEFINITIONS.find(
    (definition) =>
      definition.collection === "reviews" && "batchId" in definition.key,
  );
  assert.ok(required);

  const existing: IndexDescription = {
    name: "batchId_1_createdAt_-1__id_-1",
    key: { batchId: 1, createdAt: -1, _id: -1 },
  };
  assert.equal(findEquivalentIndex([existing], required), existing);
});

test("matching index keys with different semantic options are not reused", () => {
  const required = INDEX_DEFINITIONS.find(
    (definition) =>
      definition.collection === "reviews" &&
      "operatorEmail" in definition.key,
  );
  assert.ok(required);

  const uniqueExisting: IndexDescription = {
    name: "operatorEmail_1",
    key: { operatorEmail: 1 },
    unique: true,
  };
  assert.equal(findEquivalentIndex([uniqueExisting], required), undefined);
});

test("unique partial indexes require the same uniqueness scope", () => {
  const required = INDEX_DEFINITIONS.find(
    (definition) =>
      definition.collection === "payments" && "tranId" in definition.key,
  );
  assert.ok(required);

  const matching: IndexDescription = {
    name: "legacy_valid_transaction",
    key: { tranId: 1 },
    unique: true,
    partialFilterExpression: { status: "VALID" },
  };
  const wrongPartialFilter: IndexDescription = {
    ...matching,
    partialFilterExpression: { status: "FAILED" },
  };

  assert.equal(findEquivalentIndex([matching], required), matching);
  assert.equal(findEquivalentIndex([wrongPartialFilter], required), undefined);
});

test("sparse unique indexes require sparse semantics", () => {
  const required = INDEX_DEFINITIONS.find(
    (definition) =>
      definition.collection === "payments" &&
      "stripeCheckoutSessionId" in definition.key,
  );
  assert.ok(required);

  const matching: IndexDescription = {
    name: "legacy_session_id",
    key: { stripeCheckoutSessionId: 1 },
    unique: true,
    sparse: true,
  };
  const nonSparse: IndexDescription = {
    ...matching,
    sparse: false,
  };

  assert.equal(findEquivalentIndex([matching], required), matching);
  assert.equal(findEquivalentIndex([nonSparse], required), undefined);
});

test("unique-index preflight respects partial and sparse filters", () => {
  const partialUnique = INDEX_DEFINITIONS.find(
    (definition) =>
      definition.collection === "payments" && "tranId" in definition.key,
  );
  const sparseUnique = INDEX_DEFINITIONS.find(
    (definition) =>
      definition.collection === "payments" &&
      "stripeCheckoutSessionId" in definition.key,
  );
  const ordinaryIndex = INDEX_DEFINITIONS.find(
    (definition) =>
      definition.collection === "reviews" &&
      "operatorEmail" in definition.key,
  );
  assert.ok(partialUnique);
  assert.ok(sparseUnique);
  assert.ok(ordinaryIndex);

  const partialPipeline = buildUniqueKeyCheckPipeline(partialUnique);
  assert.deepEqual(partialPipeline[0], {
    $match: { status: "VALID" },
  });
  assert.deepEqual(partialPipeline[1], {
    $group: { _id: { tranId: "$tranId" }, count: { $sum: 1 } },
  });

  const sparsePipeline = buildUniqueKeyCheckPipeline(sparseUnique);
  assert.deepEqual(sparsePipeline[0], {
    $match: { $or: [{ stripeCheckoutSessionId: { $exists: true } }] },
  });
  assert.deepEqual(buildUniqueKeyCheckPipeline(ordinaryIndex), []);
});

test("compound key order must match", () => {
  const required = INDEX_DEFINITIONS.find(
    (definition) =>
      definition.collection === "reviews" && "batchId" in definition.key,
  );
  assert.ok(required);

  const wrongOrder: IndexDescription = {
    name: "createdAt_-1_batchId_1__id_-1",
    key: { createdAt: -1, batchId: 1, _id: -1 },
  };
  assert.equal(findEquivalentIndex([wrongOrder], required), undefined);
});
