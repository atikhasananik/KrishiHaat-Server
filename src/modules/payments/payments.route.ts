import { Router } from "express";
import {
  requireAdmin,
  requireOperator,
  requireUser,
} from "../../middlewares/require-role.ts";
import { verifyToken } from "../../middlewares/verify-token.ts";
import * as controller from "./payments.controller.ts";

export const paymentsRouter = Router();

// Provider-driven callbacks (form POSTs, no JWT — validated by the service)
paymentsRouter.post("/payment/success", controller.paymentSuccess);
paymentsRouter.post("/payment/fail", controller.paymentFail);
paymentsRouter.post("/payment/cancel", controller.paymentCancel);
paymentsRouter.post("/payment/ipn", controller.paymentIpn);

// Buyer history + operator receipts + admin audit
paymentsRouter.get("/payments/my", verifyToken, requireUser, controller.listMyPayments);
paymentsRouter.get("/operator/payments", verifyToken, requireOperator, controller.listOperatorPayments);
paymentsRouter.get("/admin/payments", verifyToken, requireAdmin, controller.listAdminPayments);
