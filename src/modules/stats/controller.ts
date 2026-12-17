import type { Request, Response } from "express";
import { sendSuccess } from "../../utils/api-response.ts";
import type { AuthenticatedUser } from "../../types/auth.ts";
import { getAdminStats, getOperatorStats } from "./service.ts";

export async function admin(_req: Request, res: Response) {
  return sendSuccess(res, await getAdminStats(), "Platform stats.");
}

export async function operator(req: Request, res: Response) {
  const user = req.user as AuthenticatedUser;
  return sendSuccess(
    res,
    await getOperatorStats(user.email),
    "Operator stats.",
  );
}
