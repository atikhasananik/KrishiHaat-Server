/** SSLCommerz callback/IPN form fields (all optional strings). */
export interface CallbackForm {
  tranId?: string;
  valId?: string;
  amount?: string;
  cardType?: string;
}

/** Parse callback form fields; non-string values are dropped. */
export function parseCallbackForm(body: unknown): CallbackForm {
  const record = (body ?? {}) as Record<string, unknown>;
  const pick = (key: string) =>
    typeof record[key] === "string" ? (record[key] as string) : undefined;
  return {
    tranId: pick("tran_id"),
    valId: pick("val_id"),
    amount: pick("amount"),
    cardType: pick("card_type"),
  };
}

/** Optional ?status= filter value; undefined when absent/empty. */
export function parseStatusQuery(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}
