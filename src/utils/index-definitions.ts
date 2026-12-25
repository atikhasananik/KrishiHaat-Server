import { isDeepStrictEqual } from "node:util";
import type {
  CreateIndexesOptions,
  Document,
  IndexDescription,
  IndexDirection,
} from "mongodb";

export interface IndexDefinition {
  collection: string;
  key: Readonly<Record<string, IndexDirection>>;
  options?: CreateIndexesOptions;
}

export const INDEX_DEFINITIONS: readonly IndexDefinition[] = [
  { collection: "users", key: { role: 1, isVerified: 1 } },
  { collection: "users", key: { createdAt: -1, _id: 1 } },
  { collection: "users", key: { name: 1, _id: 1 } },
  { collection: "users", key: { role: 1, createdAt: -1, _id: 1 } },
  { collection: "users", key: { role: 1, name: 1, _id: 1 } },
  {
    collection: "crops",
    key: { name: 1 },
    options: { unique: true },
  },
  {
    collection: "orders",
    key: { tranId: 1 },
    options: { unique: true },
  },
  { collection: "orders", key: { buyerEmail: 1, createdAt: -1 } },
  { collection: "orders", key: { batchId: 1 } },
  { collection: "orders", key: { operatorEmail: 1 } },
  {
    collection: "payments",
    key: { tranId: 1 },
    options: {
      unique: true,
      partialFilterExpression: { status: "VALID" },
      name: "one_valid_payment_per_tran",
    },
  },
  {
    collection: "payments",
    key: { orderId: 1, provider: 1 },
    options: {
      unique: true,
      partialFilterExpression: { provider: "stripe" },
      name: "one_stripe_attempt_per_order",
    },
  },
  {
    collection: "payments",
    key: { stripeCheckoutSessionId: 1 },
    options: {
      unique: true,
      sparse: true,
      name: "unique_stripe_checkout_session",
    },
  },
  { collection: "payments", key: { buyerEmail: 1, createdAt: -1 } },
  { collection: "payments", key: { operatorEmail: 1 } },
  {
    collection: "reviews",
    key: { orderId: 1 },
    options: { unique: true, name: "one_review_per_order" },
  },
  {
    collection: "reviews",
    key: { operatorEmail: 1 },
    options: { name: "reviews_operator_idx" },
  },
  {
    collection: "reviews",
    key: { batchId: 1, createdAt: -1, _id: -1 },
    options: { name: "reviews_batch_created_idx" },
  },
  { collection: "batches", key: { operatorEmail: 1, createdAt: -1 } },
  {
    collection: "batches",
    key: { operatorEmail: 1, status: 1, createdAt: -1 },
  },
  {
    collection: "batches",
    key: { operatorEmail: 1, category: 1, createdAt: -1 },
  },
  { collection: "batches", key: { operatorEmail: 1, harvestDate: 1 } },
  { collection: "batches", key: { operatorEmail: 1, pricePerKg: 1 } },
  { collection: "batches", key: { operatorEmail: 1, title: 1 } },
  { collection: "batches", key: { status: 1, harvestDate: 1 } },
  { collection: "batches", key: { status: 1, createdAt: -1 } },
  { collection: "batches", key: { status: 1, category: 1, createdAt: -1 } },
  { collection: "batches", key: { status: 1, district: 1, createdAt: -1 } },
  { collection: "batches", key: { status: 1, pricePerKg: 1 } },
  {
    collection: "notifications",
    key: { recipientId: 1, createdAt: -1, _id: -1 },
    options: { name: "notifications_recipient_created_idx" },
  },
  {
    collection: "notifications",
    key: { recipientId: 1, isRead: 1, createdAt: -1, _id: -1 },
    options: { name: "notifications_recipient_unread_idx" },
  },
  {
    collection: "notifications",
    key: { dedupeKey: 1 },
    options: { unique: true, name: "unique_notification_dedupe_key" },
  },
  {
    collection: "notifications",
    key: { recipientRole: 1, createdAt: -1, _id: -1 },
    options: { name: "notifications_role_created_idx" },
  },
  {
    collection: "notifications",
    key: { createdAt: -1, _id: -1 },
    options: { name: "notifications_created_idx" },
  },
  {
    collection: "wishlists",
    key: { userId: 1, batchId: 1 },
    options: { unique: true, name: "unique_user_batch_wishlist" },
  },
  {
    collection: "wishlists",
    key: { userId: 1, createdAt: -1, _id: -1 },
    options: { name: "wishlists_user_created_idx" },
  },
  {
    collection: "ai_conversations",
    key: { userEmail: 1, conversationId: 1 },
    options: { unique: true },
  },
  {
    collection: "ai_conversations",
    key: { userEmail: 1, updatedAt: -1 },
  },
];

export function indexKeysMatch(
  existing: Pick<IndexDescription, "key">,
  required: Pick<IndexDefinition, "key">,
): boolean {
  const existingEntries =
    existing.key instanceof Map
      ? [...existing.key.entries()]
      : Object.entries(existing.key);
  return isDeepStrictEqual(existingEntries, Object.entries(required.key));
}

export function indexOptionsMatch(
  existing: IndexDescription,
  required: CreateIndexesOptions | undefined,
): boolean {
  return (
    (existing.unique ?? false) === (required?.unique ?? false) &&
    (existing.sparse ?? false) === (required?.sparse ?? false) &&
    (existing.hidden ?? false) === (required?.hidden ?? false) &&
    isDeepStrictEqual(
      existing.partialFilterExpression,
      required?.partialFilterExpression,
    ) &&
    isDeepStrictEqual(existing.expireAfterSeconds, required?.expireAfterSeconds) &&
    isDeepStrictEqual(existing.collation, required?.collation) &&
    isDeepStrictEqual(existing.storageEngine, required?.storageEngine) &&
    isDeepStrictEqual(existing.weights, required?.weights) &&
    isDeepStrictEqual(existing.default_language, required?.default_language) &&
    isDeepStrictEqual(existing.language_override, required?.language_override) &&
    isDeepStrictEqual(existing.textIndexVersion, required?.textIndexVersion) &&
    isDeepStrictEqual(
      existing["2dsphereIndexVersion"],
      required?.["2dsphereIndexVersion"],
    ) &&
    isDeepStrictEqual(existing.bits, required?.bits) &&
    isDeepStrictEqual(existing.min, required?.min) &&
    isDeepStrictEqual(existing.max, required?.max) &&
    isDeepStrictEqual(existing.bucketSize, required?.bucketSize) &&
    isDeepStrictEqual(existing.wildcardProjection, required?.wildcardProjection)
  );
}

export function findEquivalentIndex(
  existingIndexes: readonly IndexDescription[],
  required: IndexDefinition,
): IndexDescription | undefined {
  return existingIndexes.find(
    (existing) =>
      indexKeysMatch(existing, required) &&
      indexOptionsMatch(existing, required.options),
  );
}

export function assertNoDuplicateIndexDefinitions(
  definitions: readonly IndexDefinition[],
): void {
  for (let index = 0; index < definitions.length; index += 1) {
    const definition = definitions[index]!;
    const duplicate = definitions
      .slice(0, index)
      .find(
        (earlier) =>
          earlier.collection === definition.collection &&
          indexKeysMatch(earlier, definition),
      );
    if (duplicate) {
      throw new Error(
        `Duplicate index definitions for collection "${definition.collection}" and key ${JSON.stringify(Object.entries(definition.key))}.`,
      );
    }
  }
}

export function buildUniqueKeyCheckPipeline(
  definition: IndexDefinition,
): Document[] {
  const options = definition.options;
  if (!options?.unique) return [];

  const fields = Object.keys(definition.key);
  const matchClauses: Document[] = [];
  if (options.partialFilterExpression) {
    matchClauses.push(options.partialFilterExpression as Document);
  }
  if (options.sparse) {
    matchClauses.push({
      $or: fields.map((field) => ({ [field]: { $exists: true } })),
    });
  }

  const pipeline: Document[] = [];
  if (matchClauses.length === 1) {
    pipeline.push({ $match: matchClauses[0] });
  } else if (matchClauses.length > 1) {
    pipeline.push({ $match: { $and: matchClauses } });
  }
  pipeline.push(
    {
      $group: {
        _id: Object.fromEntries(fields.map((field) => [field, `$${field}`])),
        count: { $sum: 1 },
      },
    },
    { $match: { count: { $gt: 1 } } },
    { $limit: 1 },
  );
  return pipeline;
}
