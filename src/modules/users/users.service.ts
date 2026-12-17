import { ObjectId } from "mongodb";
import { AppError } from "../../utils/app-error.ts";
import { normalizeRole } from "../../types/auth.ts";
import { usersCollection } from "./users.model.ts";

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

export function listUsers(role?: string) {
  return usersCollection()
    .find(role ? { role } : {})
    .sort({ createdAt: -1 })
    .toArray();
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
