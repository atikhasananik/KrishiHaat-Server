import type { Request, Response } from "express";
import type { WithId } from "mongodb";
import { sendError, sendSuccess } from "../../utils/api-response.ts";
import { isSuperAdminEmail, normalizeRole, type AuthenticatedUser } from "../../types/auth.ts";
import type { UserDocument } from "./users.model.ts";
import * as usersService from "./users.service.ts";
import {
  parseIsVerified,
  parseRoleBody,
  validateAdminUsersQuery,
} from "./users.validation.ts";
import { uploadImageToImgbb } from "../../utils/imgbb.ts";

/** Never expose auth internals or hashes; only the fields the table needs. */
function toDto(user: WithId<UserDocument>) {
  const isSuperAdmin = isSuperAdminEmail(user.email);
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    image: user.image ?? null,
    // Effective role: the env-derived super admin always reads admin.
    role: isSuperAdmin ? "admin" : normalizeRole(user.role),
    isSuperAdmin,
    phone: user.phone ?? null,
    district: user.district ?? null,
    farmName: user.farmName ?? null,
    isVerified: user.isVerified === true,
    createdAt: user.createdAt?.toISOString?.() ?? null,
  };
}

export async function listPlatformUsers(req: Request, res: Response) {
  const parsed = validateAdminUsersQuery(
    req.query as Record<string, unknown>,
  );
  if (!parsed.ok) {
    return sendError(res, 400, "Invalid user filters.", parsed.errors);
  }
  const users = await usersService.listUsers(parsed.value);
  return sendSuccess(
    res,
    {
      users: users.map(toDto),
      currentUserIsSuperAdmin: req.user?.isSuperAdmin === true,
    },
    "Users.",
  );
}

export async function setOperatorVerification(req: Request, res: Response) {
  const isVerified = parseIsVerified(req.body);
  if (isVerified === null) {
    return sendError(res, 400, "isVerified must be a boolean.");
  }
  const user = await usersService.setOperatorVerified(
    String(req.params.id),
    isVerified,
  );
  return sendSuccess(
    res,
    toDto(user),
    isVerified ? "Operator verified." : "Operator unverified.",
  );
}

/** Change an account's role — super admin only (route guard + service). */
export async function changeUserRole(req: Request, res: Response) {
  const role = parseRoleBody(req.body);
  if (!role) {
    return sendError(res, 400, "Unknown role.");
  }
  const actor = req.user as AuthenticatedUser;
  const user = await usersService.changeUserRole(
    actor,
    String(req.params.id),
    role,
  );
  return sendSuccess(res, toDto(user), "Role changed.");
}

/** Multipart profile-picture upload → ImgBB URL (any authenticated role). */
export async function uploadProfileImage(req: Request, res: Response) {
  const file = req.file as
    | { buffer: Buffer; mimetype: string; originalname: string }
    | undefined;
  if (!file) {
    return sendError(res, 400, "No image file was sent.");
  }
  const url = await uploadImageToImgbb(file);
  return sendSuccess(res, { url }, "Image uploaded successfully");
}
