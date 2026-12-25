import assert from "node:assert/strict";
import test from "node:test";
import {
  isObjectIdString,
  validateWishlistListQuery,
} from "./wishlist.validation.ts";

test("wishlist list defaults to the first page of 20", () => {
  assert.deepEqual(validateWishlistListQuery({}), {
    ok: true,
    value: { page: 1, limit: 20 },
  });
  assert.deepEqual(
    validateWishlistListQuery({ page: "2", limit: "10" }),
    { ok: true, value: { page: 2, limit: 10 } },
  );
});

test("wishlist list rejects out-of-range pagination", () => {
  assert.equal(validateWishlistListQuery({ page: "0" }).ok, false);
  assert.equal(validateWishlistListQuery({ page: "1.5" }).ok, false);
  assert.equal(validateWishlistListQuery({ page: ["1"] }).ok, false);
  assert.equal(validateWishlistListQuery({ limit: "0" }).ok, false);
  assert.equal(validateWishlistListQuery({ limit: "51" }).ok, false);
  const bad = validateWishlistListQuery({ page: "0", limit: "99" });
  assert.equal(bad.ok, false);
  if (!bad.ok) {
    assert.match(bad.errors.page, /whole number/);
    assert.match(bad.errors.limit, /between 1 and 50/);
  }
});

test("wishlist query carries no owner field (principal-only scoping)", () => {
  // A smuggled userId cannot widen scope: the validated shape has no
  // recipient/owner field at all; the service filters by principal.
  const parsed = validateWishlistListQuery({
    userId: "0123456789abcdef01234567",
    page: "1",
  });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal("userId" in parsed.value, false);
  assert.deepEqual(Object.keys(parsed.value).sort(), ["limit", "page"]);
});

test("batch ID strings are shape-validated as ObjectIds", () => {
  assert.equal(isObjectIdString("0123456789abcdef01234567"), true);
  assert.equal(isObjectIdString("0123456789ABCDEF01234567"), true);
  assert.equal(isObjectIdString("not-an-id"), false);
  assert.equal(isObjectIdString("0123456789abcdef0123456"), false);
  assert.equal(isObjectIdString(42), false);
  assert.equal(isObjectIdString(undefined), false);
});
