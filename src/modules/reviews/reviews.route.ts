import { Router } from "express";
import { requireUser } from "../../middlewares/require-role.ts";
import { verifyToken } from "../../middlewares/verify-token.ts";
import * as controller from "./reviews.controller.ts";

export const reviewsRouter = Router();

reviewsRouter.post(
  "/reviews",
  verifyToken,
  requireUser,
  controller.createReview,
);
reviewsRouter.get(
  "/reviews/batch/:batchId",
  controller.listReviewsForBatch,
);
