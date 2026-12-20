import "dotenv/config";
import app from "./app.ts";
import { client, connectToMongoDB } from "./config/db.ts";
import {
  ensureIndexes,
  IndexInitializationError,
  isMongoConnectionFailure,
} from "./utils/ensure-indexes.ts";
import { isImgbbConfigured } from "./utils/imgbb.ts";
import { getGroqModel, isGroqConfigured } from "./config/groq.config.ts";

function errorDetails(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  return "Unknown startup error.";
}

async function failStartup(category: string, error: unknown): Promise<void> {
  console.error(`[startup] ${category}:`, errorDetails(error));
  try {
    await client.close();
  } catch (closeError) {
    console.error(
      "[startup] Could not close MongoDB client after initialization failure:",
      errorDetails(closeError),
    );
  }
  process.exitCode = 1;
}

async function startServer(): Promise<void> {
  try {
    await connectToMongoDB();
  } catch (error) {
    await failStartup("MongoDB connection failed", error);
    return;
  }

  try {
    await ensureIndexes();
  } catch (error) {
    const category =
      error instanceof IndexInitializationError
        ? "Required MongoDB index initialization failed"
        : isMongoConnectionFailure(error)
          ? "MongoDB connection failed while checking required indexes"
          : "MongoDB initialization failed";
    await failStartup(category, error);
    return;
  }

  app.listen(process.env.PORT, () => {
    console.log("server is running...on ", process.env.PORT);
    console.log(
      "ImgBB image uploads:",
      isImgbbConfigured()
        ? "configured"
        : "NOT configured (IMGBB_API_KEY missing)",
    );
    console.log(
      "Groq AI (Krishi AI):",
      isGroqConfigured()
        ? `configured (model: ${getGroqModel()})`
        : "NOT configured (GROQ_API_KEY missing)",
    );
  });
}

void startServer();
