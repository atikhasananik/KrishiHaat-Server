import assert from "node:assert/strict";
import test from "node:test";
import { isReviewEligible } from "./reviews.service.ts";
import {
  MAX_REVIEW_COMMENT_LENGTH,
  MIN_REVIEW_COMMENT_LENGTH,
  validateCreateReview,
  validateReviewPageQuery,
  reviewerDisplayName,
} from "./reviews.validation.ts";

const validInput = {
  orderId: "0123456789abcdef01234567",
  rating: 5,
  comment: "Fresh produce and excellent quality.",
};

test("review submission validates required fields and rejects client identity", () => {
  assert.deepEqual(validateCreateReview(validInput), {
    ok: true,
    value: validInput,
  });
  const withClientIdentity = validateCreateReview({
    ...validInput,
    buyerId: "buyer-from-client",
    farmId: "farm-from-client",
  });
  assert.equal(withClientIdentity.ok, false);
  if (!withClientIdentity.ok) {
    assert.equal(withClientIdentity.errors.buyerId, "Unsupported field.");
    assert.equal(withClientIdentity.errors.farmId, "Unsupported field.");
  }
});

test("review validation rejects ratings outside the integer 1–5 range", () => {
  for (const rating of [0, 6, 2.5, "5"]) {
    const result = validateCreateReview({ ...validInput, rating });
    assert.equal(result.ok, false);
    if (!result.ok) assert.ok(result.errors.rating);
  }
});

test("review comments are trimmed and constrained to 10–500 characters", () => {
  const trimmed = validateCreateReview({
    ...validInput,
    comment: "  " + "x".repeat(MIN_REVIEW_COMMENT_LENGTH) + "  ",
  });
  assert.equal(trimmed.ok, true);
  if (trimmed.ok) assert.equal(trimmed.value.comment.length, 10);

  const maximumLength = validateCreateReview({
    ...validInput,
    comment: "x".repeat(MAX_REVIEW_COMMENT_LENGTH),
  });
  assert.equal(maximumLength.ok, true);

  for (const comment of [
    "short",
    "x".repeat(MAX_REVIEW_COMMENT_LENGTH + 1),
  ]) {
    const result = validateCreateReview({ ...validInput, comment });
    assert.equal(result.ok, false);
    if (!result.ok) assert.ok(result.errors.comment);
  }
});

test("only paid, delivered orders are review eligible", () => {
  assert.equal(
    isReviewEligible({ status: "delivered", paymentStatus: "paid" }),
    true,
  );
  assert.equal(
    isReviewEligible({ status: "confirmed", paymentStatus: "paid" }),
    false,
  );
  assert.equal(
    isReviewEligible({ status: "delivered", paymentStatus: "unpaid" }),
    false,
  );
  assert.equal(
    isReviewEligible({ status: "cancelled", paymentStatus: "refund_pending" }),
    false,
  );
});

test("review pagination is bounded and defaults to the first five", () => {
  assert.deepEqual(validateReviewPageQuery({}), {
    ok: true,
    value: { page: 1, limit: 5 },
  });
  assert.equal(validateReviewPageQuery({ page: ["1"] }).ok, false);
  assert.equal(validateReviewPageQuery({ limit: "21" }).ok, false);
});

test("public reviewer names retain only the first name and last initial", () => {
  assert.equal(reviewerDisplayName("Atik Hasan Anik"), "Atik A.");
  assert.equal(reviewerDisplayName("Rahim"), "Rahim");
  assert.equal(reviewerDisplayName("   "), "Verified buyer");
});
