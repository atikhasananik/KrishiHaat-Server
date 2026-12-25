import { ObjectId } from "mongodb";
import type { AuthenticatedUser } from "../../types/auth.ts";
import { AppError } from "../../utils/app-error.ts";
import { batchesCollection } from "../batches/batches.model.ts";
import {
  notifyBestEffort,
  notifyEvent,
} from "../notifications/notifications.service.ts";
import { paymentsCollection } from "../payments/payments.model.ts";
import { getReviewedOrderIds } from "../reviews/reviews.service.ts";
import {
  generateTranId,
  ordersCollection,
  ORDER_STATUSES,
  type OrderStatus,
} from "./orders.model.ts";
import type { CreateOrderInput } from "./orders.validation.ts";
import { toReceiptDto } from "./orders.dto.ts";

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;
const PAID_STATUSES: OrderStatus[] = ["confirmed", "dispatched", "delivered"];

export function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function toObjectId(id: string, label: string): ObjectId {
  if (!OBJECT_ID.test(id)) throw AppError.notFound(`${label} not found.`);
  return new ObjectId(id);
}

/** Creates a pending/unpaid order with server-computed totals and snapshots. */
export async function createOrder(
  buyer: AuthenticatedUser,
  input: CreateOrderInput,
) {
  const batch = await batchesCollection().findOne({
    _id: toObjectId(input.batchId, "Harvest"),
  });
  if (!batch) throw AppError.notFound("Harvest not found.");
  if (batch.status !== "open") {
    throw AppError.badRequest("This harvest is no longer open.");
  }
  if (batch.harvestDate.getTime() <= Date.now()) {
    throw AppError.badRequest("This harvest date has already passed.");
  }
  if (input.quantityKg < batch.minOrderKg) {
    throw AppError.badRequest(
      `Minimum order for this harvest is ${batch.minOrderKg} kg.`,
    );
  }
  if (input.quantityKg > batch.availableKg) {
    throw AppError.badRequest("Not enough kg left in this harvest.");
  }

  const totalAmount = roundMoney(
    input.quantityKg * batch.pricePerKg + batch.deliveryCharge,
  );

  const document = {
    batchId: batch._id as ObjectId,
    batchTitle: batch.title,
    cropName: batch.cropName,
    category: batch.category,
    image: batch.image,
    harvestDate: batch.harvestDate,
    operatorEmail: batch.operatorEmail,
    operatorName: batch.operatorName,
    farmName: batch.farmName,
    buyerName: buyer.name,
    buyerEmail: buyer.email,
    buyerPhone: input.buyerPhone,
    deliveryAddress: input.deliveryAddress,
    deliveryDistrict: input.deliveryDistrict,
    quantityKg: input.quantityKg,
    pricePerKg: batch.pricePerKg,
    deliveryCharge: batch.deliveryCharge,
    totalAmount,
    status: "pending" as OrderStatus,
    paymentStatus: "unpaid" as const,
    tranId: generateTranId(),
    createdAt: new Date(),
  };

  const result = await ordersCollection().insertOne(document);

  // Post-success side effect only: never fail a created order.
  await notifyBestEffort("order placed", () =>
    notifyEvent({
      type: "ORDER_PLACED",
      entityType: "order",
      entityId: result.insertedId,
      title: "New order received",
      message: `${buyer.name} ordered ${input.quantityKg} kg of ${batch.cropName}.`,
      primaryEmail: batch.operatorEmail,
      primaryLink: `/dashboard/operator/my-batches/${batch._id}`,
      adminLink: "/dashboard/admin/transactions",
    }),
  );
  return { ...document, _id: result.insertedId };
}

export function assertOrderStatus(value: string | undefined): OrderStatus | undefined {
  if (!value) return undefined;
  if (!(ORDER_STATUSES as readonly string[]).includes(value)) {
    throw AppError.badRequest("Unknown order status filter.");
  }
  return value as OrderStatus;
}

/** Buyer-scoped list (always filtered by the token email). */
export async function listMyOrders(buyerEmail: string, status?: OrderStatus) {
  const orders = await ordersCollection()
    .find(status ? { buyerEmail, status } : { buyerEmail })
    .sort({ createdAt: -1 })
    .toArray();
  const reviewedOrderIds = await getReviewedOrderIds(
    orders.map((order) => order._id),
  );
  return orders.map((order) => ({
    ...order,
    reviewed: reviewedOrderIds.has(order._id.toString()),
  }));
}

export async function getMyOrder(buyerEmail: string, id: string) {
  const order = await ordersCollection().findOne({
    _id: toObjectId(id, "Order"),
    buyerEmail,
  });
  if (!order) throw AppError.notFound("Order not found.");
  return order;
}

/** Retrieve the payment receipt for one own, paid order.
 *
 * Eligibility is proven only from trusted backend records: the order must be
 * owned by the buyer, paid, and linked to a VALID Stripe payment whose
 * tranId/amount/currency match the stored order snapshot. Anything else is
 * rejected — a frontend-supplied status is never trusted.
 */
export async function getOrderReceipt(buyerEmail: string, orderId: string) {
  const order = await getMyOrder(buyerEmail, orderId);
  if (order.paymentStatus !== "paid") {
    throw AppError.conflict("This order hasn't been paid yet.");
  }

  const payment = await paymentsCollection().findOne({
    orderId: order._id,
    provider: "stripe",
    buyerEmail,
  });
  if (!payment) {
    throw AppError.conflict("No confirmed payment record found for this order.");
  }
  if (payment.status !== "VALID") {
    throw AppError.conflict("This order hasn't been paid yet.");
  }
  if (payment.tranId !== order.tranId) {
    throw AppError.conflict("The payment record doesn't match this order.");
  }
  if (roundMoney(payment.amount) !== roundMoney(order.totalAmount)) {
    throw AppError.conflict("The payment amount doesn't match this order.");
  }
  if (payment.currency.toLowerCase() !== "bdt") {
    throw AppError.conflict("The payment currency isn't supported.");
  }
  if (payment.stripeReviewRequired) {
    throw AppError.conflict("This payment is awaiting review — no receipt yet.");
  }

  return toReceiptDto(order, payment);
}

/** Pending order owned by the buyer — used before (re-)initiating payment. */
export async function getPayableOrder(buyerEmail: string, id: string) {
  const order = await getMyOrder(buyerEmail, id);
  if (order.status !== "pending" || order.paymentStatus !== "unpaid") {
    throw AppError.conflict("This order is no longer awaiting payment.");
  }
  return order;
}

/** Operator's buyer list for one of their own batches, with a summary strip. */
export async function listBatchOrders(operatorEmail: string, batchId: string) {
  const _id = toObjectId(batchId, "Harvest");
  const batch = await batchesCollection().findOne({ _id });
  if (!batch) throw AppError.notFound("Harvest not found.");
  if (batch.operatorEmail !== operatorEmail) {
    throw AppError.forbidden("This harvest belongs to another operator.");
  }

  const orders = await ordersCollection()
    .find({ batchId: _id })
    .sort({ createdAt: -1 })
    .toArray();

  const paid = orders.filter((order) => PAID_STATUSES.includes(order.status));
  return {
    batch,
    summary: {
      totalOrders: orders.length,
      totalKgSold: paid.reduce((sum, order) => sum + order.quantityKg, 0),
      kgLeft: batch.availableKg,
      revenue: roundMoney(
        paid.reduce((sum, order) => sum + order.totalAmount, 0),
      ),
    },
    orders,
  };
}

/**
 * Order states a paid order can be delivered from. `confirmed` is the
 * normal pre-delivery state; `dispatched` covers legacy orders cascaded
 * by the old batch-level dispatch before individual delivery existed.
 */
const DELIVERABLE_FROM: OrderStatus[] = ["confirmed", "dispatched"];

function isDeliverable(order: { status: OrderStatus; paymentStatus: string }) {
  return (
    order.paymentStatus === "paid" &&
    DELIVERABLE_FROM.includes(order.status)
  );
}

/** Load the batch, enforce token ownership and the dispatched prerequisite. */
async function assertDispatchableOwnBatch(operatorEmail: string, batchId: ObjectId) {
  const batch = await batchesCollection().findOne({ _id: batchId });
  if (!batch) throw AppError.notFound("Harvest not found.");
  if (batch.operatorEmail !== operatorEmail) {
    throw AppError.forbidden("This harvest belongs to another operator.");
  }
  if (batch.status !== "dispatched") {
    throw AppError.conflict(
      "Dispatch this harvest before marking orders as delivered.",
    );
  }
  return batch;
}

/** Deliver exactly one order of the operator's dispatched harvest. */
export async function deliverOrder(operatorEmail: string, orderId: string) {
  const order = await ordersCollection().findOne({
    _id: toObjectId(orderId, "Order"),
  });
  if (!order) throw AppError.notFound("Order not found.");

  await assertDispatchableOwnBatch(operatorEmail, order.batchId);

  if (order.status === "delivered") {
    throw AppError.conflict("This order is already delivered.");
  }
  if (!isDeliverable(order)) {
    throw AppError.conflict("This order is not eligible for delivery.");
  }

  const updated = await ordersCollection().findOneAndUpdate(
    {
      _id: order._id,
      operatorEmail,
      paymentStatus: "paid",
      status: { $in: DELIVERABLE_FROM },
    },
    { $set: { status: "delivered" as OrderStatus } },
    { returnDocument: "after" },
  );
  if (!updated) {
    throw AppError.conflict(
      "This order changed in the meantime. Refresh and try again.",
    );
  }

  await notifyBestEffort("order delivered", () =>
    notifyEvent({
      type: "ORDER_DELIVERED",
      entityType: "order",
      entityId: updated._id,
      title: "Order delivered",
      message: `Your order for ${updated.quantityKg} kg of ${updated.cropName} has been delivered.`,
      primaryEmail: updated.buyerEmail,
      primaryLink: "/dashboard/user/orders",
      adminLink: "/dashboard/admin/transactions",
    }),
  );
  return updated;
}

/**
 * Deliver every eligible order of one dispatched harvest (explicit bulk
 * action, separate from single-order delivery). Scope is the single
 * batchId — no order IDs are accepted from the client.
 */
export async function deliverAllOrders(operatorEmail: string, batchId: string) {
  const _id = toObjectId(batchId, "Harvest");
  await assertDispatchableOwnBatch(operatorEmail, _id);

  // Snapshot eligible orders first so each buyer can be notified after
  // the bulk update succeeds (updateMany returns no documents).
  const eligible = await ordersCollection()
    .find(
      {
        batchId: _id,
        operatorEmail,
        paymentStatus: "paid",
        status: { $in: DELIVERABLE_FROM },
      },
      { projection: { _id: 1, buyerEmail: 1, cropName: 1, quantityKg: 1 } },
    )
    .toArray();

  const result = await ordersCollection().updateMany(
    {
      batchId: _id,
      operatorEmail,
      paymentStatus: "paid",
      status: { $in: DELIVERABLE_FROM },
    },
    { $set: { status: "delivered" as OrderStatus } },
  );

  if (result.modifiedCount > 0) {
    await notifyBestEffort("orders delivered (bulk)", async () => {
      for (const order of eligible) {
        await notifyEvent({
          type: "ORDER_DELIVERED",
          entityType: "order",
          entityId: order._id,
          title: "Order delivered",
          message: `Your order for ${order.quantityKg} kg of ${order.cropName} has been delivered.`,
          primaryEmail: order.buyerEmail,
          primaryLink: "/dashboard/user/orders",
          adminLink: "/dashboard/admin/transactions",
        });
      }
    });
  }
  return { batchId: _id.toString(), updatedCount: result.modifiedCount };
}
