import type { Request, Response } from "express";
import { ObjectId } from "mongodb";
import type { AuthenticatedUser } from "../../types/auth.ts";
import { sendError, sendSuccess } from "../../utils/api-response.ts";
import * as wishlistService from "./wishlist.service.ts";
import { validateWishlistListQuery } from "./wishlist.validation.ts";

/**
 * Wishlist identity comes ONLY from the verified principal
 * (verifyToken reloads id/role from the DB). No client-supplied
 * userId is ever read here; requireUser in routes restricts to buyers.
 */
function principalId(req: Request): ObjectId {
  const user = req.user as AuthenticatedUser;
  return new ObjectId(user.id);
}

export async function saveToWishlist(req: Request, res: Response) {
  const result = await wishlistService.saveToWishlist(
    principalId(req),
    String(req.params.batchId),
  );
  return sendSuccess(
    res,
    result,
    result.alreadySaved ? "Already in your wishlist." : "Saved to your wishlist.",
    result.alreadySaved ? 200 : 201,
  );
}

export async function removeFromWishlist(req: Request, res: Response) {
  const result = await wishlistService.removeFromWishlist(
    principalId(req),
    String(req.params.batchId),
  );
  return sendSuccess(res, result, "Removed from your wishlist.");
}

export async function listWishlist(req: Request, res: Response) {
  const parsed = validateWishlistListQuery(
    req.query as Record<string, unknown>,
  );
  if (!parsed.ok) {
    return sendError(res, 400, "Invalid wishlist query.", parsed.errors);
  }
  const result = await wishlistService.listWishlist(
    principalId(req),
    parsed.value,
  );
  return sendSuccess(res, result, "Your saved harvests.");
}

export async function getWishlistCount(req: Request, res: Response) {
  const count = await wishlistService.getWishlistCount(principalId(req));
  return sendSuccess(res, { count }, "Wishlist count.");
}

export async function getWishlistStatus(req: Request, res: Response) {
  const result = await wishlistService.getWishlistStatus(
    principalId(req),
    String(req.params.batchId),
  );
  return sendSuccess(res, result, "Wishlist status.");
}
