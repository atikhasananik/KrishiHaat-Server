import "dotenv/config";
import { auth } from "../modules/auth/auth.ts";
import { connectToMongoDB, db } from "../config/db.ts";

/**
 * Provision an admin account. Admin self-registration is impossible by
 * design (the signup hook forces user/operator), so an admin is created
 * through the normal auth flow and then promoted server-side.
 *
 * Usage:
 *   ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD=secret123 npm run seed:admin
 */
const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD;
const name = process.env.ADMIN_NAME?.trim() || "KrishiHaat Admin";

async function main() {
  if (!email || !password) {
    console.error(
      "Set ADMIN_EMAIL and ADMIN_PASSWORD (and optionally ADMIN_NAME).",
    );
    process.exitCode = 1;
    return;
  }
  if (password.length < 6) {
    console.error("ADMIN_PASSWORD must be at least 6 characters.");
    process.exitCode = 1;
    return;
  }

  await connectToMongoDB();

  const existing = await db.collection("users").findOne({ email });
  if (existing) {
    await db.collection("users").updateOne(
      { email },
      { $set: { role: "admin", isVerified: true, updatedAt: new Date() } },
    );
    console.log(`Promoted existing account ${email} to admin.`);
    return;
  }

  await auth.api.signUpEmail({
    body: { email, password, name },
  });
  await db.collection("users").updateOne(
    { email },
    { $set: { role: "admin", isVerified: true, updatedAt: new Date() } },
  );
  console.log(`Created admin account ${email}.`);
}

main()
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
