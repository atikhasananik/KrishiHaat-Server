import { Router } from "express";
import {
  requireOperator,
  requireUser,
} from "../../middlewares/require-role.ts";
import { verifyToken } from "../../middlewares/verify-token.ts";
import * as controller from "./orders.controller.ts";

export const ordersRouter = Router();

// Buyer (role "user" only — operators/admins cannot order)
ordersRouter.post("/orders", verifyToken, requireUser, controller.createOrder);
ordersRouter.get("/orders/my", verifyToken, requireUser, controller.listMyOrders);
ordersRouter.get("/orders/:id", verifyToken, requireUser, controller.getMyOrder);
ordersRouter.get("/orders/:orderId/receipt", verifyToken, requireUser, controller.getOrderReceipt);
ordersRouter.post("/orders/:id/pay", verifyToken, requireUser, controller.payOrder);

// Operator buyer list for one batch
ordersRouter.get(
  "/batches/:id/orders",
  verifyToken,
  requireOperator,
  controller.listBatchOrders,
);

// Operator delivery management (own dispatched harvests only). The bulk
// route is registered before :id/deliver so the literal segment wins.
ordersRouter.patch(
  "/orders/deliver-all",
  verifyToken,
  requireOperator,
  controller.deliverAllOrders,
);
ordersRouter.patch(
  "/orders/:id/deliver",
  verifyToken,
  requireOperator,
  controller.deliverOrder,
);
