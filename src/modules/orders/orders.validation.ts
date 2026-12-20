import { isDistrict } from "../../constants/districts.ts";

export interface CreateOrderInput {
  batchId: string;
  quantityKg: number;
  buyerPhone: string;
  deliveryDistrict: string;
  deliveryAddress: string;
}

export type OrderValidation =
  | { ok: true; value: CreateOrderInput }
  | { ok: false; errors: Record<string, string> };

export type DeliverAllValidation =
  | { ok: true; value: { batchId: string } }
  | { ok: false; errors: Record<string, string> };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Money fields are never accepted from the client — the server computes totals. */
export function validateCreateOrder(body: unknown): OrderValidation {
  if (!isRecord(body)) {
    return { ok: false, errors: { body: "Expected a JSON object." } };
  }

  const errors: Record<string, string> = {};

  const batchId = typeof body.batchId === "string" ? body.batchId.trim() : "";
  if (!batchId) errors.batchId = "A harvest is required.";

  const quantityKg = Number(body.quantityKg);
  if (!Number.isInteger(quantityKg) || quantityKg <= 0) {
    errors.quantityKg = "Quantity must be a positive whole number of kg.";
  }

  const buyerPhone =
    typeof body.buyerPhone === "string" ? body.buyerPhone.trim() : "";
  if (!buyerPhone) errors.buyerPhone = "Phone number is required.";

  const deliveryDistrict =
    typeof body.deliveryDistrict === "string" ? body.deliveryDistrict : "";
  if (!isDistrict(deliveryDistrict)) {
    errors.deliveryDistrict = "Choose one of the 64 districts.";
  }

  const deliveryAddress =
    typeof body.deliveryAddress === "string"
      ? body.deliveryAddress.trim()
      : "";
  if (!deliveryAddress) errors.deliveryAddress = "Delivery address is required.";

  if (
    body.paymentProvider !== undefined &&
    body.paymentProvider !== "stripe"
  ) {
    errors.paymentProvider = "Stripe is the only supported payment provider.";
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      batchId,
      quantityKg,
      buyerPhone,
      deliveryDistrict,
      deliveryAddress,
    },
  };
}

/** Bulk delivery scope: exactly one harvest. Ownership is checked in the service. */
export function validateDeliverAllInput(body: unknown): DeliverAllValidation {
  if (!isRecord(body)) {
    return { ok: false, errors: { body: "Expected a JSON object." } };
  }
  const batchId = typeof body.batchId === "string" ? body.batchId.trim() : "";
  if (!batchId) {
    return { ok: false, errors: { batchId: "A harvest is required." } };
  }
  return { ok: true, value: { batchId } };
}
