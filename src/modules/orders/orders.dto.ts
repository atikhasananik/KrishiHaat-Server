import type { WithId } from "mongodb";
import type { OrderDocument } from "./orders.model.ts";
import type { PaymentDocument } from "../payments/payments.model.ts";

export function toOrderDto(
  order: WithId<OrderDocument> & { reviewed?: boolean },
) {
  return {
    ...order,
    paymentProvider: undefined,
    _id: order._id.toString(),
    batchId: order.batchId.toString(),
    harvestDate: order.harvestDate.toISOString(),
    createdAt: order.createdAt.toISOString(),
  };
}

/** Build the receipt DTO from stored order + payment records only.
 *
 * Nothing is accepted from the client: every field comes from the database,
 * so prices/amounts are the original stored snapshots.
 */
export function toReceiptDto(
  order: WithId<OrderDocument>,
  payment: WithId<PaymentDocument>,
) {
  const subtotal = Math.round(order.quantityKg * order.pricePerKg * 100) / 100;
  const deliveryCharge = order.deliveryCharge ?? 0;

  return {
    receiptNumber: `KH-RECEIPT-${order.tranId}`,
    orderId: order._id.toString(),
    orderDate: order.createdAt.toISOString(),
    paymentDate: (payment.paidAt ?? payment.updatedAt)?.toISOString() ?? null,
    paymentStatus: "paid",
    paymentMethod: "Stripe Checkout",
    transactionId: order.tranId,
    orderStatus: order.status,
    buyer: {
      name: order.buyerName,
      email: order.buyerEmail,
      phone: order.buyerPhone,
    },
    delivery: {
      address: order.deliveryAddress,
      district: order.deliveryDistrict,
    },
    farmName: order.farmName,
    batchTitle: order.batchTitle,
    items: [
      {
        productName: order.cropName,
        quantity: order.quantityKg,
        unit: "kg",
        unitPrice: order.pricePerKg,
        subtotal,
      },
    ],
    subtotal,
    deliveryCharge,
    totalAmount: order.totalAmount,
    currency: "BDT",
  };
}
