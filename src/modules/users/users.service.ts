import { ObjectId, type Filter, type Sort } from "mongodb";
import { AppError } from "../../utils/app-error.ts";
import {
  isSuperAdminEmail,
  normalizeRole,
  type AppRole,
  type AuthenticatedUser,
} from "../../types/auth.ts";
import { usersCollection, type UserDocument } from "./users.model.ts";
import type { AdminUsersQuery } from "./users.validation.ts";

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function listUsers(options: AdminUsersQuery) {
  const filter: Filter<UserDocument> = {};
  if (options.role) filter.role = options.role;
  if (options.search) {
    const search = new RegExp(escapeRegex(options.search), "i");
    filter.$or = [{ name: search }, { email: search }];
  }

  const direction = options.sortOrder === "asc" ? 1 : -1;
  const sort: Sort =
    options.sortBy === "name"
      ? { name: direction, _id: 1 }
      : { createdAt: direction, _id: 1 };

  return usersCollection().find(filter).sort(sort).toArray();
}

export async function setOperatorVerified(
  id: string,
  isVerified: boolean,
) {
  if (!OBJECT_ID.test(id)) throw AppError.notFound("User not found.");
  const _id = new ObjectId(id);

  const user = await usersCollection().findOne({ _id });
  if (!user) throw AppError.notFound("User not found.");
  if (normalizeRole(user.role) !== "operator") {
    throw AppError.badRequest("Only operator accounts can be verified.");
  }

  const updated = await usersCollection().findOneAndUpdate(
    { _id },
    { $set: { isVerified, updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!updated) throw AppError.notFound("User not found.");
  return updated;
}

/**
 * Change an account's role (super admin only — ADR-005). The super
 * admin account itself and the actor's own account are untouchable.
 * isVerified always resets: a promoted operator must be verified
 * before publishing, and stale verification never follows a role.
 */
export async function changeUserRole(
  actor: AuthenticatedUser,
  id: string,
  role: AppRole,
) {
  if (!actor.isSuperAdmin) {
    throw AppError.forbidden("Only the super admin can change account roles.");
  }
  if (!OBJECT_ID.test(id)) throw AppError.notFound("User not found.");
  const _id = new ObjectId(id);

  const user = await usersCollection().findOne({ _id });
  if (!user) throw AppError.notFound("User not found.");
  if (isSuperAdminEmail(user.email)) {
    throw AppError.forbidden("The super admin's role can't be changed.");
  }
  if (String(user._id) === actor.id) {
    throw AppError.badRequest("You can't change your own role.");
  }
  if (normalizeRole(user.role) === role) {
    throw AppError.badRequest("This account already has that role.");
  }

  const updated = await usersCollection().findOneAndUpdate(
    { _id },
    { $set: { role, isVerified: false, updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!updated) throw AppError.notFound("User not found.");
  return updated;
}
