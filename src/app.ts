/// <reference path="./types/express.d.ts" />
import express from "express";
import cors from "cors";
import { toNodeHandler } from "better-auth/node";
import { auth } from "./modules/auth/auth.ts";
import router from "./routes/index.ts";
import { errorHandler, notFoundHandler } from "./middlewares/error-handler.ts";

const app = express();

// Credentialed CORS for the actual frontend origin only (never a wildcard).
app.use(
  cors({
    origin: process.env.CLIENT_URL ?? "http://localhost:3000",
    credentials: true,
  }),
);

// Better Auth owns /api/v1/auth/* and reads the raw request body itself,
// so this must be mounted BEFORE express.json().
app.all("/api/v1/auth/*splat", toNodeHandler(auth));

// Stripe requires the exact request bytes for webhook signature verification.
app.use(
  "/api/v1/payments/webhook",
  express.raw({ type: "application/json", limit: "100kb" }),
);
app.use(express.json());
app.use("/api/v1", router);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
