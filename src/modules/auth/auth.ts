import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { APIError } from "better-auth/api";
import { jwt } from "better-auth/plugins";
import { client, db } from "../../config/db.ts";
import { isSuperAdminEmail } from "../../types/auth.ts";
import {
  resolveRegistrationRole,
  roleUpdateViolation,
} from "./role-policy.ts";

/**
 * Better Auth server instance (AUTHENTICATION.md §2–§3).
 * Owns users/sessions in MongoDB via the native driver adapter; the
 * frontend never touches the database or the secret.
 */
const oauthGoogleCredentials = {
  clientId: process.env.GOOGLE_OAUTH_CLIENT_ID?.trim(),
  clientSecret: process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim(),
};
const legacyGoogleCredentials = {
  clientId: process.env.GOOGLE_CLIENT_ID?.trim(),
  clientSecret: process.env.GOOGLE_CLIENT_SECRET?.trim(),
};
const googleCredentials =
  oauthGoogleCredentials.clientId && oauthGoogleCredentials.clientSecret
    ? oauthGoogleCredentials
    : legacyGoogleCredentials.clientId && legacyGoogleCredentials.clientSecret
      ? legacyGoogleCredentials
      : undefined;
const googleClientId = googleCredentials?.clientId;
const googleClientSecret = googleCredentials?.clientSecret;
const isProduction =
  process.env.VERCEL_ENV !== undefined
    ? process.env.VERCEL_ENV === "production"
    : process.env.NODE_ENV === "production";

const originOf = (value?: string): string | null => {
  if (!value) return null;
  try {
    const trimmed = value.trim();
    if (value !== trimmed) return null;
    const url = new URL(trimmed);
    if (
      trimmed !== url.origin ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    ) {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
};
const authOrigin = originOf(process.env.BETTER_AUTH_URL);
const clientOrigin = originOf(process.env.CLIENT_URL);

if (isProduction) {
  const missing = [
    ["BETTER_AUTH_URL", process.env.BETTER_AUTH_URL],
    ["BETTER_AUTH_SECRET", process.env.BETTER_AUTH_SECRET],
    ["CLIENT_URL", process.env.CLIENT_URL],
    ["GOOGLE_OAUTH_CLIENT_ID (or GOOGLE_CLIENT_ID)", googleClientId],
    [
      "GOOGLE_OAUTH_CLIENT_SECRET (or GOOGLE_CLIENT_SECRET)",
      googleClientSecret,
    ],
  ]
    .filter(([, value]) => !value?.trim())
    .map(([name]) => name);

  if (missing.length > 0) {
    throw new Error(
      `[auth] Missing required production environment variables: ${missing.join(", ")}`,
    );
  }

  for (const [name, origin] of [
    ["BETTER_AUTH_URL", authOrigin],
    ["CLIENT_URL", clientOrigin],
  ] as const) {
    if (!origin || !origin.startsWith("https://")) {
      throw new Error(`[auth] ${name} must be a valid HTTPS origin in production.`);
    }
  }

  if (authOrigin !== clientOrigin) {
    throw new Error(
      "[auth] BETTER_AUTH_URL and CLIENT_URL must match the browser-facing client origin in production.",
    );
  }
}

export const auth = betterAuth({
  database: mongodbAdapter(db, { client }),
  baseURL: process.env.BETTER_AUTH_URL,
  basePath: "/api/v1/auth",
  trustedOrigins: [process.env.CLIENT_URL ?? "http://localhost:3000"],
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
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 6,
  },
  onAPIError: {
    errorURL: `${process.env.CLIENT_URL ?? "http://localhost:3000"}/login`,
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
      // `input: true` is required so registration can honour an explicit
      // `operator` choice; update-time writes are rejected by the
      // user.update.before hook below (KH-AUD-01).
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
         * Registration role policy (KH-AUD-01; AUTHENTICATION.md §3.1):
         * only `user`/`operator` may be requested; an explicit `admin` or
         * unsupported value is rejected, never coerced. No role supplied
         * keeps the `user` default. `isVerified` is always server-owned.
         * The hook is idempotent and performs no side effects (retry-safe).
         */
        before: async (user) => {
          // Super admin (ADR-005): the env-configured owner account is
          // created directly as admin; everyone else can never
          // self-register as admin.
          const resolution = resolveRegistrationRole(
            user.role,
            isSuperAdminEmail(user.email),
          );
          if (!resolution.ok) {
            throw new APIError("BAD_REQUEST", {
              message: resolution.message,
            });
          }
          const role = resolution.role;
          if (role === "operator" && !user.farmName) {
            throw new APIError("BAD_REQUEST", {
              message:
                "Farm/Group name is required for operator accounts.",
            });
          }
          return { data: { ...user, role, isVerified: false } };
        },
      },
      update: {
        /**
         * KH-AUD-01: `role` is declared `input: true` so the registration
         * flow can honour an `operator` choice (Better Auth 1.7 has no
         * create-only input mode), which also makes it writable through
         * the generic update-user endpoint. Reject any update carrying a
         * `role` value; roles change only via the super-admin REST
         * endpoint (PATCH /admin/users/:id/role, native-driver update in
         * users.service.ts, which does not pass through these hooks).
         * Throwing (not returning stripped data) is required: update
         * hooks merge returned data, they cannot delete keys.
         */
        before: async (data) => {
          if (roleUpdateViolation(data) === "role") {
            throw new APIError("BAD_REQUEST", {
              message:
                "Role cannot be changed through profile updates.",
            });
          }
        },
      },
    },
  },
});
