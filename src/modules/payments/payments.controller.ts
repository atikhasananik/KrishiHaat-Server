import type { Request, Response } from "express";
import type { WithId } from "mongodb";
import { sendSuccess } from "../../utils/api-response.ts";
import type { AuthenticatedUser } from "../../types/auth.ts";
import type { PaymentDocument } from "./payments.model.ts";
import * as paymentsService from "./payments.service.ts";
import { parseCallbackForm, parseStatusQuery } from "./payments.validation.ts";

const CLIENT_URL = (process.env.CLIENT_URL ?? "http://localhost:3000").replace(/\/+$/, "");

function toDto(payment: WithId<PaymentDocument>) {
  return {
    ...payment,
    _id: payment._id.toString(),
    orderId: payment.orderId.toString(),
    batchId: payment.batchId.toString(),
    createdAt: payment.createdAt.toISOString(),
  };
}

function resultRedirect(res: Response, page: string, tranId?: string) {
  const query = tranId ? `?tranId=${encodeURIComponent(tranId)}` : "";
  return res.redirect(303, `${CLIENT_URL}/payment/${page}${query}`);
}

/** Browser return — a hint only; the service re-validates with the provider. */
export async function paymentSuccess(req: Request, res: Response) {
  const form = parseCallbackForm(req.body);
  const outcome = await paymentsService.handleSuccess(form);
  return resultRedirect(res, outcome === "success" ? "success" : "fail", form.tranId);
}

export async function paymentFail(req: Request, res: Response) {
  const form = parseCallbackForm(req.body);
  await paymentsService.handleFailure(form, "FAILED");
  return resultRedirect(res, "fail", form.tranId);
}

export async function paymentCancel(req: Request, res: Response) {
  const form = parseCallbackForm(req.body);
  await paymentsService.handleFailure(form, "CANCELLED");
  return resultRedirect(res, "cancel", form.tranId);
}

/** Server-to-server notification; same validation, JSON ack. */
export async function paymentIpn(req: Request, res: Response) {
  const form = parseCallbackForm(req.body);
  const outcome = await paymentsService.handleSuccess(form);
  return res.status(200).json({ success: outcome === "success" });
}

export async function listMyPayments(req: Request, res: Response) {
  const user = req.user as AuthenticatedUser;
  const payments = await paymentsService.listMyPayments(user.email);
  return sendSuccess(res, payments.map(toDto), "Your payments.");
}

export async function listAdminPayments(req: Request, res: Response) {
  const status = parseStatusQuery(req.query.status);
  const result = await paymentsService.listAdminPayments(status);
  return sendSuccess(
    res,
    {
      payments: result.payments.map(toDto),
      totalValidRevenue: result.totalValidRevenue,
    },
    "All transactions.",
  );
}

/** Payments received for this operator's batches (operator token scope). */
export async function listOperatorPayments(req: Request, res: Response) {
  const user = req.user as AuthenticatedUser;
  const status = parseStatusQuery(req.query.status);
  const result = await paymentsService.listOperatorPayments(
    user.email,
    status,
  );
  return sendSuccess(
    res,
    {
      payments: result.payments.map(toDto),
      totalValidRevenue: result.totalValidRevenue,
    },
    "Payments received.",
  );
}
