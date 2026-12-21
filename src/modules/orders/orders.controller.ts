import type { Request, Response } from "express";
import { sendError, sendSuccess } from "../../utils/api-response.ts";
import type { AuthenticatedUser } from "../../types/auth.ts";
import * as stripePaymentsService from "../payments/payments.stripe.service.ts";
import * as ordersService from "./orders.service.ts";
import { toOrderDto } from "./orders.dto.ts";
import {
  validateCreateOrder,
  validateDeliverAllInput,
} from "./orders.validation.ts";
function principal(req: Request): AuthenticatedUser {
  return req.user as AuthenticatedUser;
}

/** Create the pending order, then start Stripe's hosted Checkout Session. */
export async function createOrder(req: Request, res: Response) {
  const parsed = validateCreateOrder(req.body);
  if (!parsed.ok) {
    return sendError(res, 400, "Check the order details.", parsed.errors);
  }

  const user = principal(req);
  const order = await ordersService.createOrder(user, parsed.value);
  const checkout = await stripePaymentsService.createStripeCheckoutSession(
    user.email,
    order._id.toString(),
  );
  return sendSuccess(
    res,
    {
      order: toOrderDto(order),
      gatewayUrl: checkout.url,
      sessionId: checkout.sessionId,
    },
    "Order created. Redirecting to Stripe Checkout.",
    201,
  );
}

/** (Re-)initiate payment for a still-pending order. */
export async function payOrder(req: Request, res: Response) {
  const user = principal(req);
  const order = await ordersService.getPayableOrder(
    user.email,
    String(req.params.id),
  );
  const checkout = await stripePaymentsService.createStripeCheckoutSession(
    user.email,
    order._id!.toString(),
  );
  return sendSuccess(
    res,
    { gatewayUrl: checkout.url, sessionId: checkout.sessionId },
    "Stripe Checkout is ready.",
  );
}

export async function listMyOrders(req: Request, res: Response) {
  const status = ordersService.assertOrderStatus(
    typeof req.query.status === "string" ? req.query.status : undefined,
  );
  const orders = await ordersService.listMyOrders(principal(req).email, status);
  return sendSuccess(res, orders.map(toOrderDto), "Your orders.");
}

export async function getMyOrder(req: Request, res: Response) {
  const order = await ordersService.getMyOrder(
    principal(req).email,
    String(req.params.id),
  );
  return sendSuccess(res, toOrderDto(order), "Order.");
}

/** Retrieve the payment receipt for one own, paid order. */
export async function getOrderReceipt(req: Request, res: Response) {
  const user = principal(req);
  const orderId = String(req.params.orderId);
  const receipt = await ordersService.getOrderReceipt(user.email, orderId);
  return sendSuccess(res, receipt, "Payment receipt.");
}

/** Operator buyer list for one batch (owner only). */
export async function listBatchOrders(req: Request, res: Response) {
  const result = await ordersService.listBatchOrders(
    principal(req).email,
    String(req.params.id),
  );
  return sendSuccess(
    res,
    {
      batchStatus: result.batch.status,
      summary: result.summary,
      orders: result.orders.map(toOrderDto),
    },
    "Batch orders.",
  );
}

/** Deliver one order of the operator's dispatched harvest (owner only). */
export async function deliverOrder(req: Request, res: Response) {
  const order = await ordersService.deliverOrder(
    principal(req).email,
    String(req.params.id),
  );
  return sendSuccess(res, toOrderDto(order), "Order marked as delivered.");
}

/** Deliver all eligible orders of one dispatched harvest (owner only). */
export async function deliverAllOrders(req: Request, res: Response) {
  const parsed = validateDeliverAllInput(req.body);
  if (!parsed.ok) {
    return sendError(res, 400, "Check the delivery details.", parsed.errors);
  }
  const result = await ordersService.deliverAllOrders(
    principal(req).email,
    parsed.value.batchId,
  );
  return sendSuccess(res, result, "Eligible orders marked as delivered.");
}
