import { Router } from "express";
import { requireUser } from "../../middlewares/require-role.ts";
import { verifyToken } from "../../middlewares/verify-token.ts";
import * as controller from "./wishlist.controller.ts";

export const wishlistRouter = Router();

// Buyer-only personal wishlist: verifyToken + requireUser (403 for
// operators/admins). Every query is scoped to userId = authenticated
// principal in the service. The literal "/wishlist/count" and the
// "/status" segment are registered before/alongside ":batchId" routes
// so "count" can never be captured as a batch ID.
wishlistRouter.get(
  "/wishlist",
  verifyToken,
  requireUser,
  controller.listWishlist,
);
wishlistRouter.get(
  "/wishlist/count",
  verifyToken,
  requireUser,
  controller.getWishlistCount,
);
wishlistRouter.get(
  "/wishlist/:batchId/status",
  verifyToken,
  requireUser,
  controller.getWishlistStatus,
);
wishlistRouter.post(
  "/wishlist/:batchId",
  verifyToken,
  requireUser,
  controller.saveToWishlist,
);
wishlistRouter.delete(
  "/wishlist/:batchId",
  verifyToken,
  requireUser,
  controller.removeFromWishlist,
);
