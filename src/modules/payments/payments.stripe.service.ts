import { ObjectId } from "mongodb";
import Stripe from "stripe";
import { client } from "../../config/db.ts";
import {
  getStripeClient,
  getStripeWebhookSecret,
} from "../../config/stripe.config.ts";
import { AppError } from "../../utils/app-error.ts";
import { batchesCollection } from "../batches/batches.model.ts";
import {
  notifyBestEffort,
  notifyEvent,
} from "../notifications/notifications.service.ts";
import { ordersCollection } from "../orders/orders.model.ts";
import * as ordersService from "../orders/orders.service.ts";
import { paymentsCollection, type PaymentDocument } from "./payments.model.ts";

const STRIPE_CURRENCY = "bdt";
const CLIENT_URL = (process.env.CLIENT_URL ?? "http://localhost:3000").replace(
  /\/+$/,
  "",
);

export function stripeAmountInMinorUnits(amount: number): number {
  const amountMinor = Math.round(amount * 100);
  if (
    !Number.isFinite(amount) ||
    amount <= 0 ||
    !Number.isSafeInteger(amountMinor) ||
    Math.abs(amount * 100 - amountMinor) > 1e-7
  ) {
    throw AppError.badRequest("The order amount cannot be charged.");
  }
  return amountMinor;
}

function stripeError() {
  return new AppError(502, "Stripe could not prepare this payment. Try again.");
}

/** Shape of a real Checkout Session ID (`cs_test_…` / `cs_live_…`). */
export function isCheckoutSessionId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 200 &&
    /^cs_(test|live)_[A-Za-z0-9_]+$/.test(value)
  );
}

function paymentObjectId(value: unknown): ObjectId | null {
  if (typeof value !== "string" || !/^[0-9a-fA-F]{24}$/.test(value)) {
    return null;
  }
  return new ObjectId(value);
}

function paymentIdFromMetadata(
  metadata: Stripe.Metadata | null | undefined,
): ObjectId | null {
  return paymentObjectId(metadata?.paymentId);
}

function paymentIntentId(
  value: string | Stripe.PaymentIntent | null,
): string | undefined {
  return typeof value === "string" ? value : value?.id;
}

function sessionMatchesPayment(
  checkout: Stripe.Checkout.Session,
  payment: PaymentDocument & { _id: ObjectId },
): boolean {
  const orderId = payment.orderId.toString();
  return (
    checkout.metadata?.paymentId === payment._id.toString() &&
    checkout.metadata?.orderId === orderId &&
    checkout.client_reference_id === orderId &&
    (!payment.stripeCheckoutSessionId ||
      payment.stripeCheckoutSessionId === checkout.id)
  );
}

async function findStripePayment(paymentId: ObjectId) {
  return paymentsCollection().findOne({
    _id: paymentId,
    provider: "stripe",
  });
}

async function recordStripeEvent(
  paymentId: ObjectId,
  eventId: string,
  fields: Partial<PaymentDocument> = {},
) {
  await paymentsCollection().updateOne(
    {
      _id: paymentId,
      provider: "stripe",
      stripeEventIds: { $ne: eventId },
    },
    {
      $addToSet: { stripeEventIds: eventId },
      $set: { ...fields, updatedAt: new Date() },
    },
  );
}

async function flagStripeReview(
  paymentId: ObjectId,
  eventId: string,
  reason: string,
) {
  await paymentsCollection().updateOne(
    {
      _id: paymentId,
      provider: "stripe",
      stripeEventIds: { $ne: eventId },
    },
    {
      $addToSet: { stripeEventIds: eventId },
      $set: {
        stripeReviewRequired: true,
        stripeReviewReason: reason,
        updatedAt: new Date(),
      },
    },
  );
}

async function finishStripeOrder(
  paymentId: ObjectId,
  eventId: string,
  outcome: "FAILED" | "CANCELLED",
) {
  const session = client.startSession();
  try {
    await session.withTransaction(async () => {
      const payments = paymentsCollection();
      const payment = await payments.findOne(
        { _id: paymentId, provider: "stripe" },
        { session },
      );
      if (!payment || payment.stripeEventIds?.includes(eventId)) return;

      const orders = ordersCollection();
      const order = await orders.findOne({ _id: payment.orderId }, { session });
      if (!order) throw AppError.notFound("Order not found.");

      if (
        payment.status === "PENDING" &&
        order.status === "pending" &&
        order.paymentStatus === "unpaid" &&
        order.buyerEmail === payment.buyerEmail
      ) {
        await payments.updateOne(
          { _id: paymentId, status: "PENDING" },
          {
            $set: { status: outcome, updatedAt: new Date() },
            $addToSet: { stripeEventIds: eventId },
          },
          { session },
        );
        const orderUpdate = await orders.updateOne(
          {
            _id: order._id,
            status: "pending",
            paymentStatus: "unpaid",
          },
          { $set: { status: "failed" } },
          { session },
        );
        if (orderUpdate.modifiedCount !== 1) {
          throw AppError.conflict("Order payment state changed during processing.");
        }
        return;
      }

      await payments.updateOne(
        { _id: paymentId },
        {
          $addToSet: { stripeEventIds: eventId },
          $set: { updatedAt: new Date() },
        },
        { session },
      );
    });
  } finally {
    await session.endSession();
  }
}

async function settleStripeSession(
  eventId: string,
  checkout: Stripe.Checkout.Session,
) {
  const paymentId = paymentIdFromMetadata(checkout.metadata);
  if (!paymentId) return;

  const payment = await findStripePayment(paymentId);
  if (!payment || !sessionMatchesPayment(checkout, payment)) {
    console.warn("[payments] Stripe session finalize skipped", {
      reason: !payment ? "payment_not_found" : "session_mismatch",
      sessionId: checkout.id,
      paymentId: paymentId.toString(),
    });
    return;
  }
  if (checkout.payment_status !== "paid") {
    console.info("[payments] Stripe session not paid yet", {
      sessionId: checkout.id,
      paymentId: paymentId.toString(),
      paymentStatus: checkout.payment_status,
    });
    await recordStripeEvent(paymentId, eventId, {
      stripeCheckoutSessionId: checkout.id,
      stripePaymentIntentId: paymentIntentId(checkout.payment_intent),
    });
    return;
  }

  const amountMinor = payment.amountMinor;
  if (
    !Number.isSafeInteger(amountMinor) ||
    stripeAmountInMinorUnits(payment.amount) !== amountMinor ||
    checkout.amount_total !== amountMinor ||
    checkout.currency !== STRIPE_CURRENCY ||
    payment.currency.toLowerCase() !== STRIPE_CURRENCY
  ) {
    console.error("[payments] Stripe amount/currency mismatch", {
      sessionId: checkout.id,
      paymentId: paymentId.toString(),
    });
    await flagStripeReview(paymentId, eventId, "amount_or_currency_mismatch");
    return;
  }

  // Set inside the transaction only on the path that actually finalizes
  // a paid order; notifications fire after the transaction commits, so
  // duplicate-webhook early returns never emit and retries dedupe.
  const finalized: {
    order: {
      orderId: ObjectId;
      buyerEmail: string;
      cropName: string;
      quantityKg: number;
      totalAmount: number;
    } | null;
  } = { order: null };

  const session = client.startSession();
  try {
    await session.withTransaction(async () => {
      const payments = paymentsCollection();
      const currentPayment = await payments.findOne(
        { _id: paymentId, provider: "stripe" },
        { session },
      );
      if (!currentPayment || currentPayment.stripeEventIds?.includes(eventId)) {
        return;
      }

      const orders = ordersCollection();
      const order = await orders.findOne(
        { _id: currentPayment.orderId },
        { session },
      );
      if (!order) throw AppError.notFound("Order not found.");

      if (
        stripeAmountInMinorUnits(order.totalAmount) !== currentPayment.amountMinor ||
        order.buyerEmail !== currentPayment.buyerEmail
      ) {
        await payments.updateOne(
          { _id: paymentId },
          {
            $addToSet: { stripeEventIds: eventId },
            $set: {
              stripeReviewRequired: true,
              stripeReviewReason: "order_mismatch",
              updatedAt: new Date(),
            },
          },
          { session },
        );
        return;
      }

      if (currentPayment.status === "VALID") {
        console.info("[payments] Stripe payment already finalized; ignoring duplicate", {
          sessionId: checkout.id,
          paymentId: paymentId.toString(),
          eventId,
        });
        await payments.updateOne(
          { _id: paymentId },
          {
            $addToSet: { stripeEventIds: eventId },
            $set: {
              stripePaymentIntentId: paymentIntentId(checkout.payment_intent),
              updatedAt: new Date(),
            },
          },
          { session },
        );
        return;
      }

      if (currentPayment.status !== "PENDING") {
        await payments.updateOne(
          { _id: paymentId },
          {
            $addToSet: { stripeEventIds: eventId },
            $set: { updatedAt: new Date() },
          },
          { session },
        );
        return;
      }

      await payments.updateOne(
        { _id: paymentId, status: "PENDING" },
        {
          $set: {
            status: "VALID",
            stripeCheckoutSessionId: checkout.id,
            stripePaymentIntentId: paymentIntentId(checkout.payment_intent),
            paidAt: new Date(),
            updatedAt: new Date(),
          },
          $addToSet: { stripeEventIds: eventId },
        },
        { session },
      );

      if (order.status !== "pending" || order.paymentStatus !== "unpaid") {
        console.error(
          "[payments] verified Stripe payment arrived for a non-pending order",
          { orderId: order._id.toString(), paymentId: paymentId.toString() },
        );
        await payments.updateOne(
          { _id: paymentId },
          {
            $set: {
              stripeReviewRequired: true,
              stripeReviewReason: "order_not_pending",
              updatedAt: new Date(),
            },
          },
          { session },
        );
        return;
      }

      const stock = await batchesCollection().findOneAndUpdate(
        {
          _id: order.batchId,
          status: "open",
          availableKg: { $gte: order.quantityKg },
        },
        { $inc: { availableKg: -order.quantityKg } },
        { returnDocument: "after", session },
      );

      const orderResult = stock
        ? await orders.updateOne(
            {
              _id: order._id,
              status: "pending",
              paymentStatus: "unpaid",
            },
            { $set: { status: "confirmed", paymentStatus: "paid" } },
            { session },
          )
        : await orders.updateOne(
            {
              _id: order._id,
              status: "pending",
              paymentStatus: "unpaid",
            },
            { $set: { status: "cancelled", paymentStatus: "refund_pending" } },
            { session },
          );
      if (orderResult.modifiedCount !== 1) {
        throw AppError.conflict("Order payment state changed during processing.");
      }
      console.info("[payments] Stripe payment finalized", {
        sessionId: checkout.id,
        paymentId: paymentId.toString(),
        orderId: order._id.toString(),
        outcome: stock ? "paid" : "refund_pending",
      });
      if (stock) {
        finalized.order = {
          orderId: order._id,
          buyerEmail: order.buyerEmail,
          cropName: order.cropName,
          quantityKg: order.quantityKg,
          totalAmount: order.totalAmount,
        };
      }
    });

    // Post-commit only (verified payment, stock decremented, order
    // confirmed). notifyBestEffort swallows failures so notification
    // problems can never roll back a settled payment.
    if (finalized.order) {
      const settled = finalized.order;
      await notifyBestEffort("payment success", async () => {
        await notifyEvent({
          type: "PAYMENT_SUCCESS",
          entityType: "payment",
          entityId: paymentId,
          title: "Payment successful",
          message: `Payment of ৳${settled.totalAmount} for ${settled.quantityKg} kg of ${settled.cropName} was successful.`,
          primaryEmail: settled.buyerEmail,
          primaryLink: "/dashboard/user/payments",
          adminLink: "/dashboard/admin/transactions",
        });
        await notifyEvent({
          type: "ORDER_CONFIRMED",
          entityType: "order",
          entityId: settled.orderId,
          title: "Order confirmed",
          message: `Your order for ${settled.quantityKg} kg of ${settled.cropName} is confirmed.`,
          primaryEmail: settled.buyerEmail,
          primaryLink: "/dashboard/user/orders",
          adminLink: "/dashboard/admin/transactions",
        });
      });
    }
  } finally {
    await session.endSession();
  }
}

async function handlePaymentIntentFailure(
  eventId: string,
  intent: Stripe.PaymentIntent,
) {
  const paymentId = paymentIdFromMetadata(intent.metadata);
  if (!paymentId) return;

  const payment = await findStripePayment(paymentId);
  if (!payment) return;
  if (intent.metadata.orderId !== payment.orderId.toString()) return;
  if (
    payment.stripePaymentIntentId &&
    payment.stripePaymentIntentId !== intent.id
  ) {
    return;
  }

  // A failed attempt can be retried inside the still-open Checkout Session.
  // Only async_payment_failed or session.expired makes the order terminal.
  await recordStripeEvent(paymentId, eventId, {
    stripePaymentIntentId: intent.id,
  });
}

export async function createStripeCheckoutSession(
  buyerEmail: string,
  orderId: string,
) {
  const order = await ordersService.getPayableOrder(buyerEmail, orderId);

  const stripe = getStripeClient();
  getStripeWebhookSecret();

  const amountMinor = stripeAmountInMinorUnits(order.totalAmount);
  const payments = paymentsCollection();
  let payment = await payments.findOne({
    orderId: order._id,
    provider: "stripe",
  });

  if (payment && payment.status !== "PENDING") {
    throw AppError.conflict("This Stripe checkout is no longer payable.");
  }

  if (!payment) {
    const now = new Date();
    const paymentDocument: PaymentDocument = {
      orderId: order._id,
      batchId: order.batchId,
      tranId: order.tranId,
      provider: "stripe",
      amount: order.totalAmount,
      amountMinor,
      currency: "BDT",
      status: "PENDING",
      buyerEmail: order.buyerEmail,
      operatorEmail: order.operatorEmail,
      cropName: order.cropName,
      category: order.category,
      stripeEventIds: [],
      createdAt: now,
      updatedAt: now,
    };
    try {
      const result = await payments.insertOne(paymentDocument);
      payment = { ...paymentDocument, _id: result.insertedId };
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      payment = await payments.findOne({
        orderId: order._id,
        provider: "stripe",
      });
      if (!payment) throw error;
    }
  }

  if (payment.stripeCheckoutSessionId) {
    let existingSession: Stripe.Checkout.Session;
    try {
      existingSession = await stripe.checkout.sessions.retrieve(
        payment.stripeCheckoutSessionId,
      );
    } catch {
      throw stripeError();
    }
    if (existingSession.status === "open" && existingSession.url) {
      return {
        paymentId: payment._id!.toString(),
        sessionId: existingSession.id,
        url: existingSession.url,
      };
    }
    if (existingSession.status === "expired") {
      await finishStripeOrder(payment._id!, `expired:${existingSession.id}`, "CANCELLED");
      throw AppError.conflict("This Checkout Session expired. Create a new order.");
    }
    throw AppError.conflict("Checkout is complete or awaiting payment confirmation.");
  }

  let checkout: Stripe.Checkout.Session;
  try {
    checkout = await stripe.checkout.sessions.create(
      {
        mode: "payment",
        client_reference_id: order._id.toString(),
        customer_email: order.buyerEmail,
        metadata: {
          paymentId: payment._id!.toString(),
          orderId: order._id.toString(),
        },
        payment_intent_data: {
          metadata: {
            paymentId: payment._id!.toString(),
            orderId: order._id.toString(),
          },
        },
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: STRIPE_CURRENCY,
              unit_amount: amountMinor,
              product_data: {
                name: `${order.cropName} — ${order.quantityKg} kg`,
              },
            },
          },
        ],
        success_url: `${CLIENT_URL}/payment/success?tranId=${encodeURIComponent(order.tranId)}&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${CLIENT_URL}/payment/cancel?tranId=${encodeURIComponent(order.tranId)}`,
      },
      { idempotencyKey: `krishi-order-${order._id.toString()}` },
    );
  } catch {
    throw stripeError();
  }

  if (!checkout.url || checkout.currency !== STRIPE_CURRENCY) {
    throw stripeError();
  }

  await payments.updateOne(
    { _id: payment._id, provider: "stripe" },
    {
      $set: {
        stripeCheckoutSessionId: checkout.id,
        stripeSessionExpiresAt: new Date(checkout.expires_at * 1000),
        stripePaymentIntentId: paymentIntentId(checkout.payment_intent),
        updatedAt: new Date(),
      },
    },
  );

  return {
    paymentId: payment._id!.toString(),
    sessionId: checkout.id,
    url: checkout.url,
  };
}

/**
 * Server-side verification fallback for the post-Checkout success page.
 *
 * Retrieves the session from Stripe with the server secret key, resolves
 * the owning payment, enforces buyer ownership, and — when Stripe reports
 * `paid` — runs the exact same idempotent finalizer as the webhook
 * (`settleStripeSession` with a synthetic `verify:{sessionId}` event ID,
 * so repeated calls and a later real webhook cannot double-apply).
 * An expired session runs the existing terminal-cancel finalizer; any
 * other unpaid state changes nothing and reports the record as-is.
 */
export async function verifyStripeCheckoutSession(
  buyerEmail: string,
  sessionId: unknown,
) {
  if (!isCheckoutSessionId(sessionId)) {
    throw AppError.notFound("Payment session not found.");
  }

  const stripe = getStripeClient();
  let checkout: Stripe.Checkout.Session;
  try {
    checkout = await stripe.checkout.sessions.retrieve(sessionId);
  } catch (error) {
    const stripeErr = error as { type?: string; code?: string };
    if (
      stripeErr.type === "invalid_request_error" ||
      stripeErr.code === "resource_missing"
    ) {
      throw AppError.notFound("Payment session not found.");
    }
    throw new AppError(502, "Stripe could not verify this payment. Try again.");
  }

  let payment = await paymentsCollection().findOne({
    stripeCheckoutSessionId: sessionId,
    provider: "stripe",
  });
  if (!payment) {
    const paymentId = paymentIdFromMetadata(checkout.metadata);
    if (paymentId) payment = await findStripePayment(paymentId);
  }
  if (!payment || payment.buyerEmail !== buyerEmail) {
    console.warn("[payments] verify-session: payment not found for buyer", {
      sessionId,
    });
    throw AppError.notFound("Payment session not found.");
  }
  if (!sessionMatchesPayment(checkout, payment)) {
    console.warn("[payments] verify-session: session/payment mismatch", {
      sessionId,
      paymentId: payment._id.toString(),
    });
    throw AppError.notFound("Payment session not found.");
  }

  if (checkout.payment_status === "paid") {
    await settleStripeSession(`verify:${checkout.id}`, checkout);
  } else if (checkout.status === "expired") {
    await finishStripeSessionEvent(
      `verify-expired:${checkout.id}`,
      checkout,
      "CANCELLED",
    );
  }

  const finalPayment = await findStripePayment(payment._id);
  if (!finalPayment) throw AppError.notFound("Payment session not found.");
  const order = await ordersCollection().findOne({
    _id: finalPayment.orderId,
  });
  if (!order) throw AppError.notFound("Order not found.");

  console.info("[payments] verify-session result", {
    sessionId,
    paymentId: finalPayment._id.toString(),
    stripePaymentStatus: checkout.payment_status,
    paymentStatus: finalPayment.status,
  });
  return { payment: finalPayment, order };
}

export async function handleStripeWebhook(
  rawBody: Buffer,
  signature: string | undefined,
) {
  if (!Buffer.isBuffer(rawBody) || !signature) {
    throw AppError.badRequest("A valid Stripe webhook signature is required.");
  }

  const stripe = getStripeClient();
  const webhookSecret = getStripeWebhookSecret();
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
  } catch {
    throw AppError.badRequest("Invalid Stripe webhook signature.");
  }

  console.info("[payments] Stripe webhook received", {
    eventId: event.id,
    type: event.type,
  });

  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      await settleStripeSession(
        event.id,
        event.data.object as Stripe.Checkout.Session,
      );
      break;
    case "checkout.session.async_payment_failed":
      await finishStripeSessionEvent(
        event.id,
        event.data.object as Stripe.Checkout.Session,
        "FAILED",
      );
      break;
    case "checkout.session.expired":
      await finishStripeSessionEvent(
        event.id,
        event.data.object as Stripe.Checkout.Session,
        "CANCELLED",
      );
      break;
    case "payment_intent.payment_failed":
      await handlePaymentIntentFailure(
        event.id,
        event.data.object as Stripe.PaymentIntent,
      );
      break;
    default:
      break;
  }
  return { received: true };
}

async function finishStripeSessionEvent(
  eventId: string,
  checkout: Stripe.Checkout.Session,
  outcome: "FAILED" | "CANCELLED",
) {
  const paymentId = paymentIdFromMetadata(checkout.metadata);
  if (!paymentId) return;
  const payment = await findStripePayment(paymentId);
  if (!payment || !sessionMatchesPayment(checkout, payment)) return;
  await finishStripeOrder(paymentId, eventId, outcome);
}
