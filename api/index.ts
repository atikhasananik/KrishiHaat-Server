import type { Request, Response } from "express";
import app from "../src/app.ts";
import { connectToMongoDB } from "../src/config/db.ts";
import { ensureIndexes } from "../src/utils/ensure-indexes.ts";

/**
 * Vercel serverless entry. The Mongo client/connection are cached
 * process-wide (config/db.ts); indexes are ensured once per cold start.
 * A failed connect clears the cached promise so the next request retries.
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

export default async function handler(req: Request, res: Response) {
  try {
    await ensureReady();
  } catch (error) {
    console.error("[api] MongoDB unavailable:", error);
    if (!res.headersSent) {
      res
        .status(503)
        .json({ success: false, message: "Database unavailable. Try again shortly." });
    }
    return;
  }
  app(req, res);
}
