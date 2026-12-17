import "dotenv/config";
import app from "./app.ts";
import { connectToMongoDB } from "./config/db.ts";

app.listen(process.env.PORT, () => {
  console.log("server is running...on ", process.env.PORT);
  connectToMongoDB()
});
