import type { WithId } from "mongodb";
import type { OrderDocument } from "./orders.model.ts";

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
