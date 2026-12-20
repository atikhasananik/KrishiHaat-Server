import { Router } from "express";
import {
  requireAdmin,
  requireOperator,
  requireUser,
} from "../../middlewares/require-role.ts";
import { verifyToken } from "../../middlewares/verify-token.ts";
import * as controller from "./payments.controller.ts";

export const paymentsRouter = Router();

// Buyer history + operator receipts + admin audit
paymentsRouter.get("/payments/my", verifyToken, requireUser, controller.listMyPayments);
// Must precede /payments/:paymentId so "verify-session" is not captured as an ID.
paymentsRouter.get(
  "/payments/verify-session",
  verifyToken,
  requireUser,
  controller.verifySession,
);
paymentsRouter.get(
  "/payments/:paymentId",
  verifyToken,
  requireUser,
  controller.getMyPayment,
);
paymentsRouter.post("/payments/webhook", controller.stripeWebhook);
paymentsRouter.get("/operator/payments", verifyToken, requireOperator, controller.listOperatorPayments);
paymentsRouter.get("/admin/payments", verifyToken, requireAdmin, controller.listAdminPayments);
