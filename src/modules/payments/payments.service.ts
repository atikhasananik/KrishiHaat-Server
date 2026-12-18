import { paymentsCollection, type PaymentRecordStatus } from "./payments.model.ts";
import { isSslConfigured, validatePayment } from "./payments.sslcommerz.ts";
import * as ordersService from "../orders/orders.service.ts";
import type { OrderDocument } from "../orders/orders.model.ts";
import type { WithId } from "mongodb";

type Order = WithId<OrderDocument>;

export interface CallbackForm {
  tranId?: string;
  valId?: string;
  amount?: string;
  cardType?: string;
}

function basePayment(order: Order) {
  return {
    orderId: order._id,
    batchId: order.batchId,
    tranId: order.tranId,
    amount: order.totalAmount,
    currency: "BDT",
    buyerEmail: order.buyerEmail,
    operatorEmail: order.operatorEmail,
    cropName: order.cropName,
    category: order.category,
    createdAt: new Date(),
  };
}

/** Append a payment row; a duplicate VALID tranId is an idempotent no-op. */
async function recordPayment(
  order: Order,
  status: "VALID" | "FAILED" | "CANCELLED",
  extras: { valId?: string; amount?: number; cardType?: string } = {},
) {
  try {
    await paymentsCollection().insertOne({
      ...basePayment(order),
      ...extras,
      status,
    });
  } catch (error) {
    // Unique partial index on (tranId, VALID): the other callback already won.
    const code = (error as { code?: number }).code;
    if (code !== 11000) throw error;
  }
}

/**
 * Browser/IPN payloads are hints only. Confirmation happens solely when
 * the Validation API says VALID/VALIDATED and the amount matches.
 */
export async function handleSuccess(form: CallbackForm): Promise<"success" | "fail"> {
  const tranId = form.tranId ?? "";
  const order = tranId ? await ordersService.getOrderByTranId(tranId) : null;
  if (!order) return "fail";

  // Idempotent replay (browser + IPN): already settled, nothing to do.
  if (order.paymentStatus === "paid" || order.paymentStatus === "refund_pending") {
    return "success";
  }
  if (order.status !== "pending") return "fail";

  if (!form.valId || !isSslConfigured()) {
    await recordPayment(order, "FAILED");
    await ordersService.failOrder(order._id);
    return "fail";
  }

  let validation;
  try {
    validation = await validatePayment(form.valId);
  } catch {
    await recordPayment(order, "FAILED", { valId: form.valId });
    await ordersService.failOrder(order._id);
    return "fail";
  }

  const valid =
    (validation.status === "VALID" || validation.status === "VALIDATED") &&
    validation.currency === "BDT" &&
    Math.round(validation.amount * 100) ===
      Math.round(order.totalAmount * 100);

  if (!valid) {
    await recordPayment(order, "FAILED", {
      valId: form.valId,
      cardType: validation.cardType ?? form.cardType,
    });
    await ordersService.failOrder(order._id);
    return "fail";
  }

  await recordPayment(order, "VALID", {
    valId: form.valId,
    amount: order.totalAmount,
    cardType: validation.cardType ?? form.cardType,
  });

  const confirmed = await ordersService.confirmOrderPaid(
    order._id,
    order.batchId,
    order.quantityKg,
  );
  if (!confirmed) {
    // Money taken but stock exhausted: refund-pending, never oversell.
    await ordersService.refundPendingOrder(order._id);
  }
  return "success";
}

/** Fail/cancel: record the attempt, fail the pending order, stock untouched. */
export async function handleFailure(
  form: CallbackForm,
  status: "FAILED" | "CANCELLED",
) {
  const tranId = form.tranId ?? "";
  const order = tranId ? await ordersService.getOrderByTranId(tranId) : null;
  if (!order) return;
  await recordPayment(order, status, { cardType: form.cardType });
  await ordersService.failOrder(order._id);
}

export function listMyPayments(buyerEmail: string) {
  return paymentsCollection()
    .find({ buyerEmail })
    .sort({ createdAt: -1 })
    .toArray();
}

export async function listAdminPayments(status?: string) {
  const filter: { status?: PaymentRecordStatus } =
    status === "VALID" || status === "FAILED" || status === "CANCELLED"
      ? { status }
      : {};

  const [payments, revenue] = await Promise.all([
    paymentsCollection().find(filter).sort({ createdAt: -1 }).toArray(),
    paymentsCollection()
      .aggregate<{ total: number }>([
        { $match: { status: "VALID" } },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ])
      .toArray(),
  ]);

  return {
    payments,
    totalValidRevenue: Math.round((revenue[0]?.total ?? 0) * 100) / 100,
  };
}

/** Operator-scoped payments received + own VALID revenue (token email scope). */
export async function listOperatorPayments(
  operatorEmail: string,
  status?: string,
) {
  const filter: { operatorEmail: string; status?: PaymentRecordStatus } =
    status === "VALID" || status === "FAILED" || status === "CANCELLED"
      ? { operatorEmail, status }
      : { operatorEmail };

  const [payments, revenue] = await Promise.all([
    paymentsCollection().find(filter).sort({ createdAt: -1 }).toArray(),
    paymentsCollection()
      .aggregate<{ total: number }>([
        { $match: { operatorEmail, status: "VALID" } },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ])
      .toArray(),
  ]);

  return {
    payments,
    totalValidRevenue: Math.round((revenue[0]?.total ?? 0) * 100) / 100,
  };
}
