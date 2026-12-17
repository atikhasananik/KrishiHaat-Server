import type { ObjectId } from "mongodb";
import { db } from "../../config/db.ts";

/** Better Auth's `users` collection (application collection #1 of 5). */
export interface UserDocument {
  _id?: ObjectId;
  name: string;
  email: string;
  emailVerified?: boolean;
  image?: string | null;
  role?: string;
  phone?: string | null;
  district?: string | null;
  address?: string | null;
  farmName?: string | null;
  isVerified?: boolean;
  createdAt: Date;
  updatedAt?: Date;
}

export function usersCollection() {
  return db.collection<UserDocument>("users");
}
