import type { Request, Response } from "express";
import app from "../src/app.ts";
import { connectToMongoDB } from "../src/config/db.ts";
import {
  ensureIndexes,
  IndexInitializationError,
  isMongoConnectionFailure,
} from "../src/utils/ensure-indexes.ts";

/**
 * Vercel serverless entry. The Mongo client/connection are cached
 * process-wide (config/db.ts); indexes are ensured once per cold start.
 * A failed readiness check clears the cached promise so a later request can
 * retry after a transient database or index-configuration issue is resolved.
 */
let ready: Promise<void> | null = null;

function ensureReady(): Promise<void> {
  ready ??= (async () => {
    await connectToMongoDB();
    await ensureIndexes();
  })().catch((error: unknown) => {
    ready = null;
    throw error;
  });
  return ready;
}

function errorDetails(error: unknown): string {
  if (error instanceof IndexInitializationError) return error.message;
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  return "Unknown initialization error.";
}

export default async function handler(req: Request, res: Response) {
  try {
    await ensureReady();
  } catch (error) {
    const category =
      error instanceof IndexInitializationError
        ? "Required MongoDB index initialization failed"
        : isMongoConnectionFailure(error)
          ? "MongoDB connection failed"
          : "MongoDB initialization failed";
    console.error(`[api] ${category}:`, errorDetails(error));
    if (!res.headersSent) {
      res
        .status(503)
        .json({
          success: false,
          message: "Service initialization failed. Try again shortly.",
        });
    }
    return;
  }
  app(req, res);
}
