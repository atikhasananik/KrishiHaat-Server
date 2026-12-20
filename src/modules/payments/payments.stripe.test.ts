import assert from "node:assert/strict";
import test from "node:test";

const webhookSecret = "whsec_unit_test_secret";
process.env.STRIPE_SECRET_KEY = "sk_test_unit_test_secret";
process.env.STRIPE_WEBHOOK_SECRET = webhookSecret;

const [{ default: Stripe }, stripeService] = await Promise.all([
  import("stripe"),
  import("./payments.stripe.service.ts"),
]);

test("BDT amounts are converted to Stripe minor units without accepting fractions", () => {
  assert.equal(stripeService.stripeAmountInMinorUnits(125.5), 12550);
  assert.throws(() => stripeService.stripeAmountInMinorUnits(0));
  assert.throws(() => stripeService.stripeAmountInMinorUnits(1.001));
});

test("checkout session IDs are shape-validated before any Stripe call", () => {
  assert.equal(stripeService.isCheckoutSessionId("cs_test_a1B2c3"), true);
  assert.equal(stripeService.isCheckoutSessionId("cs_live_a1B2c3"), true);
  assert.equal(stripeService.isCheckoutSessionId(""), false);
  assert.equal(stripeService.isCheckoutSessionId("cs_test_"), false);
  assert.equal(stripeService.isCheckoutSessionId("pi_123"), false);
  assert.equal(stripeService.isCheckoutSessionId("cs_test_has space"), false);
  assert.equal(stripeService.isCheckoutSessionId(undefined), false);
  assert.equal(stripeService.isCheckoutSessionId(42), false);
});

test("webhook processing verifies the raw-body signature", async () => {
  const payload = JSON.stringify({
    id: "evt_unit_test",
    object: "event",
    api_version: "2025-03-31.basil",
    created: Math.floor(Date.now() / 1000),
    data: { object: { id: "cus_unit_test", object: "customer" } },
    livemode: false,
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    type: "customer.created",
  });
  const stripe = new Stripe("sk_test_unit_test_secret");
  const signature = stripe.webhooks.generateTestHeaderString({
    payload,
    secret: webhookSecret,
  });

  await assert.rejects(
    stripeService.handleStripeWebhook(Buffer.from(payload), "invalid"),
    /Invalid Stripe webhook signature/,
  );
  assert.deepEqual(
    await stripeService.handleStripeWebhook(Buffer.from(payload), signature),
    { received: true },
  );
});
