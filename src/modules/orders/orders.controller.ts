import type { Request, Response } from "express";
import { sendError, sendSuccess } from "../../utils/api-response.ts";
import type { AuthenticatedUser } from "../../types/auth.ts";
import { initiatePayment } from "../payments/payments.sslcommerz.ts";
import * as ordersService from "./orders.service.ts";
import { toOrderDto } from "./orders.dto.ts";
import { validateCreateOrder } from "./orders.validation.ts";

function principal(req: Request): AuthenticatedUser {
  return req.user as AuthenticatedUser;
}

/** Create the pending order, then initiate SSLCommerz checkout. */
export async function createOrder(req: Request, res: Response) {
  const parsed = validateCreateOrder(req.body);
  if (!parsed.ok) {
    return sendError(res, 400, "Check the order details.", parsed.errors);
  }

  const user = principal(req);
  const order = await ordersService.createOrder(user, parsed.value);
  const dto = toOrderDto(order);

  try {
    const gatewayUrl = await initiatePayment(order, user);
    return sendSuccess(
      res,
      { order: dto, gatewayUrl },
      "Order created. Redirecting to payment.",
      201,
    );
  } catch {
    // Order stays pending/unpaid so the buyer can retry payment later.
    return sendError(
      res,
      502,
      "Payment gateway is not configured yet. Your order is saved — pay later from My Orders.",
    );
  }
}

/** (Re-)initiate payment for a still-pending order. */
export async function payOrder(req: Request, res: Response) {
  const user = principal(req);
  const order = await ordersService.getPayableOrder(
    user.email,
    String(req.params.id),
  );
  const gatewayUrl = await initiatePayment(order, user);
  return sendSuccess(res, { gatewayUrl }, "Payment ready.");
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

/** Operator buyer list for one batch (owner only). */
export async function listBatchOrders(req: Request, res: Response) {
  const result = await ordersService.listBatchOrders(
    principal(req).email,
    String(req.params.id),
  );
  return sendSuccess(
    res,
    {
      summary: result.summary,
      orders: result.orders.map(toOrderDto),
    },
    "Batch orders.",
  );
}
