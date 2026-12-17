import express, { type Express } from "express";
import cors from "cors";
import router from "./routes/index.ts";

const app = express();

app.use(cors());
app.use(express.json());

app.use("/api/v1", router);

export default app;
