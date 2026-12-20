import type { Request, Response } from "express";
import type { AuthenticatedUser } from "../../types/auth.ts";
import { sendError, sendSuccess } from "../../utils/api-response.ts";
import * as reviewsService from "./reviews.service.ts";
import {
  validateCreateReview,
  validateReviewPageQuery,
} from "./reviews.validation.ts";

function principal(req: Request): AuthenticatedUser {
  return req.user as AuthenticatedUser;
}

export async function createReview(req: Request, res: Response) {
  const parsed = validateCreateReview(req.body);
  if (!parsed.ok) {
    return sendError(res, 400, "Check the review details.", parsed.errors);
  }
  const review = await reviewsService.createReview(principal(req), parsed.value);
  return sendSuccess(res, review, "Review saved.", 201);
}

export async function listReviewsForBatch(req: Request, res: Response) {
  const parsed = validateReviewPageQuery(
    req.query as Record<string, unknown>,
  );
  if (!parsed.ok) {
    return sendError(res, 400, "Invalid review pagination.", parsed.errors);
  }
  const result = await reviewsService.listReviewsForBatch(
    String(req.params.batchId),
    parsed.value,
  );
  return sendSuccess(res, result, "Harvest reviews.");
}
