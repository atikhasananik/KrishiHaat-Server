import "dotenv/config";
import app from "./app.ts";
import { connectToMongoDB } from "./config/db.ts";
import { ensureIndexes } from "./utils/ensure-indexes.ts";
import { isImgbbConfigured } from "./modules/batches/batches.imgbb.ts";

app.listen(process.env.PORT, () => {
  console.log("server is running...on ", process.env.PORT);
  console.log(
    "ImgBB image uploads:",
    isImgbbConfigured() ? "configured" : "NOT configured (IMGBB_API_KEY missing)",
  );
  connectToMongoDB().then(() => ensureIndexes());
});
