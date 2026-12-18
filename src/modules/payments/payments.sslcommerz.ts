import { AppError } from "../../utils/app-error.ts";
import type { AuthenticatedUser } from "../../types/auth.ts";
import type { OrderDocument } from "../orders/orders.model.ts";

const STORE_ID = process.env.SSL_STORE_ID;
const STORE_PASSWD = process.env.SSL_STORE_PASSWD;
const SERVER_URL = (process.env.BETTER_AUTH_URL ?? "http://localhost:8000").replace(/\/+$/, "");
const isLive = process.env.SSL_IS_SANDBOX === "false";

const GATEWAY_URL = isLive
  ? "https://securepay.sslcommerz.com/gwprocess/v4/api.php"
  : "https://sandbox.sslcommerz.com/gwprocess/v4/api.php";
const VALIDATION_URL = isLive
  ? "https://securepay.sslcommerz.com/validator/api/validationserverapi.php"
  : "https://sandbox.sslcommerz.com/validator/api/validationserverapi.php";

export function isSslConfigured() {
  return Boolean(STORE_ID && STORE_PASSWD);
}

function formBody(fields: Record<string, string>) {
  return new URLSearchParams(fields);
}

/**
 * Starts a hosted SSLCommerz checkout and returns its GatewayPageURL.
 * Throws 502 when credentials are missing or the provider refuses.
 */
export async function initiatePayment(
  order: OrderDocument & { _id: unknown },
  buyer: AuthenticatedUser,
) {
  if (!isSslConfigured()) {
    throw new AppError(502, "Payment gateway is not configured.");
  }

  const response = await fetch(GATEWAY_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formBody({
      store_id: STORE_ID as string,
      store_passwd: STORE_PASSWD as string,
      total_amount: order.totalAmount.toFixed(2),
      currency: "BDT",
      tran_id: order.tranId,
      success_url: `${SERVER_URL}/api/v1/payment/success`,
      fail_url: `${SERVER_URL}/api/v1/payment/fail`,
      cancel_url: `${SERVER_URL}/api/v1/payment/cancel`,
      ipn_url: `${SERVER_URL}/api/v1/payment/ipn`,
      cus_name: buyer.name || "KrishiHaat buyer",
      cus_email: buyer.email,
      cus_phone: order.buyerPhone,
      cus_add1: order.deliveryAddress,
      cus_city: order.deliveryDistrict,
      cus_country: "Bangladesh",
      ship_name: buyer.name || "KrishiHaat buyer",
      ship_add1: order.deliveryAddress,
      ship_city: order.deliveryDistrict,
      ship_country: "Bangladesh",
      product_name: `${order.cropName} — ${order.quantityKg} kg`,
      product_category: order.category,
      product_profile: "general",
    }),
  });

  const data = (await response.json().catch(() => null)) as {
    status?: string;
    GatewayPageURL?: string;
    failedreason?: string;
  } | null;

  if (!response.ok || data?.status !== "SUCCESS" || !data.GatewayPageURL) {
    throw new AppError(
      502,
      data?.failedreason ?? "The payment gateway refused this checkout.",
    );
  }
  return data.GatewayPageURL;
}

export interface ValidationResult {
  status: string;
  amount: number;
  currency: string;
  cardType?: string;
}

/** The ONLY confirmation source: provider Validation API by val_id. */
export async function validatePayment(valId: string): Promise<ValidationResult> {
  if (!isSslConfigured()) {
    throw new AppError(502, "Payment gateway is not configured.");
  }

  const url = `${VALIDATION_URL}?val_id=${encodeURIComponent(valId)}&store_id=${STORE_ID}&store_passwd=${STORE_PASSWD}&v=1&format=json`;
  const response = await fetch(url);
  const data = (await response.json().catch(() => null)) as {
    status?: string;
    amount?: string | number;
    currency?: string;
    card_type?: string;
  } | null;

  if (!response.ok || !data?.status) {
    throw new AppError(502, "Payment validation failed.");
  }
  return {
    status: data.status,
    amount: Number(data.amount ?? 0),
    currency: data.currency ?? "",
    cardType: data.card_type,
  };
}
