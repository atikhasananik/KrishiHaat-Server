import "dotenv/config";
import app from "./app.ts";
import { connectToMongoDB } from "./config/db.ts";
import { ensureIndexes } from "./utils/ensure-indexes.ts";
import { isImgbbConfigured } from "./utils/imgbb.ts";
import { getGroqModel, isGroqConfigured } from "./config/groq.config.ts";

app.listen(process.env.PORT, () => {
  console.log("server is running...on ", process.env.PORT);
  console.log(
    "ImgBB image uploads:",
    isImgbbConfigured() ? "configured" : "NOT configured (IMGBB_API_KEY missing)",
  );
  console.log(
    "Groq AI (Krishi AI):",
    isGroqConfigured()
      ? `configured (model: ${getGroqModel()})`
      : "NOT configured (GROQ_API_KEY missing)",
  );
  connectToMongoDB()
    .then(() => ensureIndexes())
    .catch((error) => {
      console.error("MongoDB connection failed at startup:", error);
    });
});
