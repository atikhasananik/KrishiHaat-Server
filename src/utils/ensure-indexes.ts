import {
  MongoNetworkError,
  MongoServerError,
  MongoServerSelectionError,
  MongoTopologyClosedError,
  type Collection,
  type Document,
  type IndexDescription,
} from "mongodb";
import { db } from "../config/db.ts";
import {
  assertNoDuplicateIndexDefinitions,
  buildUniqueKeyCheckPipeline,
  findEquivalentIndex,
  indexKeysMatch,
  INDEX_DEFINITIONS,
  type IndexDefinition,
} from "./index-definitions.ts";

export class IndexInitializationError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "IndexInitializationError";
  }
}

export function isMongoConnectionFailure(error: unknown): boolean {
  if (
    error instanceof MongoNetworkError ||
    error instanceof MongoServerSelectionError ||
    error instanceof MongoTopologyClosedError
  ) {
    return true;
  }

  if (!(error instanceof MongoServerError)) return false;
  return [
    "HostUnreachable",
    "HostNotFound",
    "NetworkTimeout",
    "ShutdownInProgress",
    "PrimarySteppedDown",
  ].includes(error.codeName ?? "");
}

interface CollectionIndexes {
  collection: Collection<Document>;
  missing: IndexDefinition[];
}

function groupByCollection(): Map<string, IndexDefinition[]> {
  const grouped = new Map<string, IndexDefinition[]>();
  for (const definition of INDEX_DEFINITIONS) {
    const definitions = grouped.get(definition.collection) ?? [];
    definitions.push(definition);
    grouped.set(definition.collection, definitions);
  }
  return grouped;
}

function requestedIndexName(definition: IndexDefinition): string {
  if (definition.options?.name) return definition.options.name;
  return Object.entries(definition.key)
    .map(([field, direction]) => `${field}_${direction}`)
    .join("_");
}

function indexFailure(
  definition: IndexDefinition,
  detail: string,
  cause?: unknown,
): IndexInitializationError {
  return new IndexInitializationError(
    `Index initialization failed for "${definition.collection}.${requestedIndexName(definition)}": ${detail}`,
    cause === undefined ? undefined : { cause },
  );
}

async function assertNoDuplicateValues(
  collection: Collection<Document>,
  definition: IndexDefinition,
): Promise<void> {
  const options = definition.options;
  if (!options?.unique) return;
  const pipeline = buildUniqueKeyCheckPipeline(definition);

  const aggregateOptions = options.collation
    ? { collation: options.collation }
    : undefined;
  let duplicate: { _id: Document; count: number } | null;
  try {
    duplicate = await collection
      .aggregate<{ _id: Document; count: number }>(
        pipeline,
        aggregateOptions,
      )
      .next();
  } catch (error) {
    if (isMongoConnectionFailure(error)) throw error;
    if (error instanceof IndexInitializationError) throw error;
    const detail =
      error instanceof MongoServerError
        ? `MongoDB ${error.codeName ?? error.code} while checking duplicate values`
        : `${error instanceof Error ? error.name : "Unknown error"} while checking duplicate values`;
    throw indexFailure(definition, detail, error);
  }
  if (duplicate) {
    throw indexFailure(
      definition,
      `duplicate values prevent the required unique index (at least ${duplicate.count} documents share a key); no data was changed.`,
    );
  }
}

async function inspectCollectionIndexes(
  collectionName: string,
  definitions: IndexDefinition[],
): Promise<CollectionIndexes> {
  const collection = db.collection<Document>(collectionName);
  let existingIndexes: IndexDescription[];
  try {
    existingIndexes = await collection.listIndexes().toArray();
  } catch (error) {
    if (error instanceof MongoServerError && error.code === 26) {
      existingIndexes = [];
    } else if (isMongoConnectionFailure(error)) {
      throw error;
    } else if (error instanceof MongoServerError) {
      throw new IndexInitializationError(
        `Could not inspect indexes for collection "${collectionName}" (MongoDB ${error.codeName ?? error.code}).`,
        { cause: error },
      );
    } else {
      throw new IndexInitializationError(
        `Could not inspect indexes for collection "${collectionName}" (${error instanceof Error ? error.name : "unknown error"}).`,
        { cause: error },
      );
    }
  }

  const missing: IndexDefinition[] = [];
  for (const definition of definitions) {
    if (findEquivalentIndex(existingIndexes, definition)) continue;

    const sameKeyIndex = existingIndexes.find((existing) =>
      indexKeysMatch(existing, definition),
    );
    if (sameKeyIndex) {
      throw indexFailure(
        definition,
        `existing index "${sameKeyIndex.name ?? "(unnamed)"}" has the same keys but incompatible options; no index was renamed or dropped.`,
      );
    }
    missing.push(definition);
  }

  return { collection, missing };
}

async function createMissingIndex(
  collection: Collection<Document>,
  definition: IndexDefinition,
): Promise<void> {
  try {
    await collection.createIndex(definition.key, definition.options);
  } catch (error) {
    if (isMongoConnectionFailure(error)) throw error;

    if (error instanceof MongoServerError) {
      const detail =
        error.code === 85 || error.code === 86
          ? `MongoDB reported ${error.codeName ?? error.code}; an existing index has conflicting options or name. No index was dropped or renamed.`
          : error.code === 11000
            ? "duplicate values appeared while building the unique index; no documents were modified."
            : `MongoDB reported ${error.codeName ?? error.code}.`;
      throw indexFailure(definition, detail, error);
    }

    throw indexFailure(
      definition,
      `MongoDB returned ${error instanceof Error ? error.name : "an unknown error"}.`,
      error,
    );
  }
}

/**
 * Reuse existing indexes with matching keys and semantic options, regardless
 * of their names. Only absent indexes are created; incompatible indexes fail
 * clearly and are never dropped or renamed automatically.
 */
export async function ensureIndexes(): Promise<void> {
  try {
    assertNoDuplicateIndexDefinitions(INDEX_DEFINITIONS);
  } catch (error) {
    throw new IndexInitializationError(
      error instanceof Error ? error.message : "Duplicate index definitions.",
      { cause: error },
    );
  }

  const grouped = groupByCollection();
  const inspected = await Promise.all(
    [...grouped].map(([collection, definitions]) =>
      inspectCollectionIndexes(collection, definitions),
    ),
  );

  for (const item of inspected) {
    for (const definition of item.missing) {
      await assertNoDuplicateValues(item.collection, definition);
    }
  }

  await Promise.all(
    inspected.flatMap(({ collection, missing }) =>
      missing.map((definition) => createMissingIndex(collection, definition)),
    ),
  );
}
