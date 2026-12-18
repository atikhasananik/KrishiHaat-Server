import { ObjectId } from "mongodb";
import type { AuthenticatedUser } from "../../types/auth.ts";
import { AppError } from "../../utils/app-error.ts";
import { batchesCollection } from "../batches/batches.model.ts";
import {
  generateTranId,
  ordersCollection,
  ORDER_STATUSES,
  type OrderStatus,
} from "./orders.model.ts";
import type { CreateOrderInput } from "./orders.validation.ts";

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
export function listMyOrders(buyerEmail: string, status?: OrderStatus) {
  return ordersCollection()
    .find(status ? { buyerEmail, status } : { buyerEmail })
    .sort({ createdAt: -1 })
    .toArray();
}

export async function getMyOrder(buyerEmail: string, id: string) {
  const order = await ordersCollection().findOne({
    _id: toObjectId(id, "Order"),
    buyerEmail,
  });
  if (!order) throw AppError.notFound("Order not found.");
  return order;
}

export async function getOrderByTranId(tranId: string) {
  return ordersCollection().findOne({ tranId });
}

/** Pending order owned by the buyer — used before (re-)initiating payment. */
export async function getPayableOrder(buyerEmail: string, id: string) {
  const order = await getMyOrder(buyerEmail, id);
  if (order.status !== "pending" || order.paymentStatus !== "unpaid") {
    throw AppError.conflict("This order is no longer awaiting payment.");
  }
  return order;
}

/** FAILED/CANCELLED outcome: pending order becomes failed, stock untouched. */
export async function failOrder(orderId: ObjectId) {
  await ordersCollection().updateOne(
    { _id: orderId, status: "pending" },
    { $set: { status: "failed" } },
  );
}

/**
 * VALID outcome: atomically decrement stock, then confirm the order.
 * Returns false when the stock race was lost (caller marks refund_pending).
 */
export async function confirmOrderPaid(orderId: ObjectId, batchId: ObjectId, quantityKg: number) {
  const stock = await batchesCollection().findOneAndUpdate(
    { _id: batchId, status: "open", availableKg: { $gte: quantityKg } },
    { $inc: { availableKg: -quantityKg } },
    { returnDocument: "after" },
  );
  if (!stock) return false;

  await ordersCollection().updateOne(
    { _id: orderId },
    { $set: { status: "confirmed", paymentStatus: "paid" } },
  );
  return true;
}

/** VALID payment arrived but stock is gone: keep the money evidence, refund-pending. */
export async function refundPendingOrder(orderId: ObjectId) {
  await ordersCollection().updateOne(
    { _id: orderId },
    { $set: { status: "cancelled", paymentStatus: "refund_pending" } },
  );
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
