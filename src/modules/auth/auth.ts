import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { APIError } from "better-auth/api";
import { jwt } from "better-auth/plugins";
import { client, db } from "../../config/db.ts";
import { isSuperAdminEmail } from "../../types/auth.ts";

/**
 * Better Auth server instance (AUTHENTICATION.md §2–§3).
 * Owns users/sessions in MongoDB via the native driver adapter; the
 * frontend never touches the database or the secret.
 */
const googleClientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
const googleClientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
// Production frontend and API are different sites (*.vercel.app), so the
// default SameSite=Lax session cookie is withheld on cross-site XHR.
// None+Secure lets the browser send it; http (local dev) keeps Lax.
const isHttpsBaseUrl = process.env.BETTER_AUTH_URL?.startsWith("https://") ?? false;

export const auth = betterAuth({
  database: mongodbAdapter(db, { client }),
  baseURL: process.env.BETTER_AUTH_URL,
  basePath: "/api/v1/auth",
  trustedOrigins: [process.env.CLIENT_URL ?? "http://localhost:3000"],
  advanced: isHttpsBaseUrl
    ? { defaultCookieAttributes: { sameSite: "none" as const, secure: true } }
    : undefined,
  // Session snapshot cached in a signed cookie (5 min): get-session is
  // served without a DB hit until expiry, then refreshes from MongoDB.
  // UX-only staleness — API authZ always reloads role/isVerified from DB.
  session: {
    cookieCache: {
      enabled: true,
      strategy: "jwt",
      maxAge: 300,
    },
  },
  // OAuth state is verified against the DB verification record (random,
  // single-use, 10-min expiry) plus PKCE — the signed state cookie check
  // below is redundant and cross-site browsers drop it between initiation
  // and callback. Skipping it keeps Google sign-in working on lemon.vercel.app
  // → tau.vercel.app while keeping all remaining state protections intact.
  account: {
    skipStateCookieCheck: true,
  },
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 6,
  },
  ...(googleClientId && googleClientSecret
    ? {
        socialProviders: {
          google: {
            clientId: googleClientId,
            clientSecret: googleClientSecret,
          },
        },
      }
    : {}),
  plugins: [
    // Challenge 2: short-lived JWTs for the custom REST API. The role
    // claim is advisory only; middlewares reload the user from MongoDB.
    jwt({
      sessionCookieCache: true,
      jwt: {
        issuer: process.env.BETTER_AUTH_URL,
        audience: process.env.BETTER_AUTH_URL,
        expirationTime: "15m",
        definePayload: ({ user }) => ({
          id: user.id,
          email: user.email,
          role: user.role,
        }),
      },
    }),
  ],
  user: {
    modelName: "users",
    additionalFields: {
      role: {
        type: "string",
        required: false,
        defaultValue: "user",
        input: true,
      },
      phone: { type: "string", required: false, input: true },
      district: { type: "string", required: false, input: true },
      address: { type: "string", required: false, input: true },
      farmName: { type: "string", required: false, input: true },
      isVerified: {
        type: "boolean",
        required: false,
        defaultValue: false,
        input: false,
      },
    },
  },
  databaseHooks: {
    user: {
      create: {
        /**
         * Sanitisation (AUTHENTICATION.md §3.1, BR-033): keep `operator`
         * only when submitted exactly; anything else (incl. `admin`)
         * becomes `user`. `isVerified` is always server-owned. The hook
         * is idempotent and performs no side effects (retry-safe).
         */
        before: async (user) => {
          // Super admin (ADR-005): the env-configured owner account is
          // created directly as admin; everyone else can never
          // self-register as admin.
          const role = isSuperAdminEmail(user.email)
            ? "admin"
            : user.role === "operator"
              ? "operator"
              : "user";
          if (role === "operator" && !user.farmName) {
            throw new APIError("BAD_REQUEST", {
              message:
                "Farm/Group name is required for operator accounts.",
            });
          }
          return { data: { ...user, role, isVerified: false } };
        },
      },
    },
  },
});
