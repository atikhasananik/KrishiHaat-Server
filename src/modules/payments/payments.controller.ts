import type { Request, Response } from "express";
import type { WithId } from "mongodb";
import { sendSuccess } from "../../utils/api-response.ts";
import type { AuthenticatedUser } from "../../types/auth.ts";
import type { PaymentDocument } from "./payments.model.ts";
import * as paymentsService from "./payments.service.ts";
import * as stripePaymentsService from "./payments.stripe.service.ts";
import { parseStatusQuery } from "./payments.validation.ts";

function toDto(payment: WithId<PaymentDocument>) {
  return {
    _id: payment._id.toString(),
    orderId: payment.orderId.toString(),
    batchId: payment.batchId.toString(),
    tranId: payment.tranId,
    provider: payment.provider,
    amount: payment.amount,
    amountMinor: payment.amountMinor,
    currency: payment.currency,
    status: payment.status,
    stripeCheckoutSessionId: payment.stripeCheckoutSessionId,
    stripePaymentIntentId: payment.stripePaymentIntentId,
    stripeReviewRequired: payment.stripeReviewRequired,
    stripeReviewReason: payment.stripeReviewReason,
    paidAt: payment.paidAt?.toISOString(),
    buyerEmail: payment.buyerEmail,
    operatorEmail: payment.operatorEmail,
    cropName: payment.cropName,
    category: payment.category,
    createdAt: payment.createdAt.toISOString(),
    updatedAt: payment.updatedAt?.toISOString(),
  };
}

export async function getMyPayment(req: Request, res: Response) {
  const user = req.user as AuthenticatedUser;
  const payment = await paymentsService.getMyPayment(
    user.email,
    String(req.params.paymentId),
  );
  return sendSuccess(res, toDto(payment), "Payment.");
}

/**
 * Post-Checkout verification fallback: the service re-reads the session
 * from Stripe and finalizes via the webhook path when paid. The public
 * status maps the internal payment record (VALID→paid, CANCELLED→expired)
 * and exposes only safe references — no Stripe intent IDs or emails.
 */
export async function verifySession(req: Request, res: Response) {
  const user = req.user as AuthenticatedUser;
  const sessionId =
    typeof req.query.session_id === "string" ? req.query.session_id : "";
  const { payment } = await stripePaymentsService.verifyStripeCheckoutSession(
    user.email,
    sessionId,
  );
  const status =
    payment.status === "VALID"
      ? "paid"
      : payment.status === "FAILED"
        ? "failed"
        : payment.status === "CANCELLED"
          ? "expired"
          : "pending";
  return sendSuccess(
    res,
    {
      status,
      paymentId: payment._id.toString(),
      orderId: payment.orderId.toString(),
      tranId: payment.tranId,
      amount: payment.amount,
      currency: payment.currency,
    },
    "Payment status.",
  );
}

/** Stripe's signature is verified against the raw body in the service. */
export async function stripeWebhook(req: Request, res: Response) {
  const result = await stripePaymentsService.handleStripeWebhook(
    req.body,
    req.get("stripe-signature"),
  );
  return sendSuccess(res, result, "Stripe webhook processed.");
}

export async function listMyPayments(req: Request, res: Response) {
  const user = req.user as AuthenticatedUser;
  const payments = await paymentsService.listMyPayments(user.email);
  return sendSuccess(res, payments.map(toDto), "Your payments.");
}

export async function listAdminPayments(req: Request, res: Response) {
  const status = parseStatusQuery(req.query.status);
  const result = await paymentsService.listAdminPayments(status);
  return sendSuccess(
    res,
    {
      payments: result.payments.map(toDto),
      totalValidRevenue: result.totalValidRevenue,
    },
    "All transactions.",
  );
}

/** Payments received for this operator's batches (operator token scope). */
export async function listOperatorPayments(req: Request, res: Response) {
  const user = req.user as AuthenticatedUser;
  const status = parseStatusQuery(req.query.status);
  const result = await paymentsService.listOperatorPayments(
    user.email,
    status,
  );
  return sendSuccess(
    res,
    {
      payments: result.payments.map(toDto),
      totalValidRevenue: result.totalValidRevenue,
    },
    "Payments received.",
  );
}
