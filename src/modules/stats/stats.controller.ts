import type { Request, Response } from "express";
import { sendSuccess } from "../../utils/api-response.ts";
import type { AuthenticatedUser } from "../../types/auth.ts";
import * as statsService from "./stats.service.ts";

export async function getAdminStats(_req: Request, res: Response) {
  return sendSuccess(res, await statsService.getAdminStats(), "Platform stats.");
}

export async function getOperatorStats(req: Request, res: Response) {
  const user = req.user as AuthenticatedUser;
  return sendSuccess(
    res,
    await statsService.getOperatorStats(user.email),
    "Operator stats.",
  );
}

export async function getUserStats(req: Request, res: Response) {
  const user = req.user as AuthenticatedUser;
  return sendSuccess(
    res,
    await statsService.getUserStats(user.email),
    "Buyer stats.",
  );
}

export async function getRevenueChart(_req: Request, res: Response) {
  return sendSuccess(
    res,
    await statsService.getRevenueChart(),
    "Revenue by crop category.",
  );
}
