# KrishiHaat Server

Express 5 + TypeScript REST API for **KrishiHaat**, a farm-to-home harvest pre-order marketplace for Bangladesh. Verified farmer groups (Operators) publish upcoming harvest batches; Buyers pre-order kilograms and pay through Stripe Checkout; Admins manage crops, verify operators, and monitor platform activity.

The API is mounted at `/api/v1`, with Better Auth at `/api/v1/auth`. It uses the native MongoDB driver (no Mongoose/ODM), Better Auth + short-lived JWTs, Stripe Checkout, Groq for Krishi AI, and ImgBB for server-proxied image uploads.

The separate Next.js client lives at [KrishiHaat](https://github.com/atikhasananik/KrishiHaat).

## Table of Contents

- [Project Overview](#project-overview)
- [Implemented Features](#implemented-features)
- [Tech Stack](#tech-stack)
- [Architecture and Request Lifecycle](#architecture-and-request-lifecycle)
- [Project Structure](#project-structure)
- [Getting Started](#getting-started)
- [Environment Variables](#environment-variables)
- [Database Collections and Indexes](#database-collections-and-indexes)
- [Authentication and Authorization](#authentication-and-authorization)
- [API Reference](#api-reference)
- [Krishi AI Integration (Groq)](#krishi-ai-integration-groq)
- [Stripe Payment Flow and Webhook](#stripe-payment-flow-and-webhook)
- [Error Handling and Security](#error-handling-and-security)
- [Scripts](#scripts)
- [Deployment](#deployment)
- [Known Limitations and Not Implemented](#known-limitations-and-not-implemented)
- [Related Frontend Repository](#related-frontend-repository)

## Project Overview

KrishiHaat is a harvest pre-order marketplace designed to remove middlemen between farmers and city buyers. Operators list a harvest before it is harvested with crop, farm, district, harvest date, quantity, and price per kg. Buyers pay in full before harvest and receive produce after harvest.

This repository is the **API and business-logic boundary**:

- It validates all input and computes prices, order totals, and stock changes on the server.
- It owns authentication, roles, operator verification, ownership checks, and all database access.
- It creates Stripe Checkout Sessions and confirms payment only through signed Stripe webhooks and server-side session verification.
- It calls Groq for Krishi AI and ImgBB for image uploads using server-only keys.
- The Next.js client never accesses MongoDB directly and never receives provider secrets.

Documented production origins from ADR-014:

| Application | Origin |
|---|---|
| Frontend (Next.js) | `https://krishihaat-lemon.vercel.app` |
| Backend (Express) | `https://krishi-haat-server-tau.vercel.app` |

## Implemented Features

- **Authentication** via Better Auth: email/password registration and sign-in, Google OAuth, session cookies, and 15-minute JWTs through the JWT plugin/JWKS.
- **Role-based access control** for Buyers (`user`), Operators (`operator`), Admins (`admin`), and the environment-derived super admin.
- **Crop catalogue**: public active-crop reads and Admin CRUD; crops in use by batches cannot be deleted.
- **Harvest batch marketplace**: public browse/search/filter/sort/pagination, public batch details with farm ratings, verified-operator creation/editing/status transitions/deletion, and Admin overview.
- **Orders**: Buyer order creation with server-computed totals, Stripe Checkout hand-off, buyer order history/details, operator batch-order views, and single/bulk delivery marking.
- **Payments**: Stripe Checkout only, BDT minor-unit amounts, signed raw-body webhooks, idempotent finalization, transactionally guarded stock decrement, and buyer/operator/admin payment views.
- **Ratings and reviews**: one immutable review per eligible paid-and-delivered order, public paginated batch reviews, and farm-wide average rating/total review counts.
- **Wishlist** (ADR-017): buyer-only saved batches in a dedicated `wishlists` collection (references only, resolved live at read time), duplicate-safe via a unique `(userId, batchId)` index.
- **Notifications** (ADR-016): server-generated per-recipient notifications from domain events (orders, payments, batch lifecycle, wishlist saves, reviews) with internal dedupe keys; personal read/mark/delete plus an admin read-only platform list.
- **Image uploads**: authenticated profile uploads and verified-operator batch uploads proxied to ImgBB from memory (JPEG/PNG/WEBP, max 5 MB).
- **Krishi AI**: login-only chat for Buyers/Operators, deterministic intent/search parsing, live open-batch grounding, Groq responses with safe fallbacks, and per-account conversation persistence.
- **Stats**: admin platform stats and revenue-by-category chart, operator harvest stats, and buyer order stats.
- **Database readiness**: native MongoDB connection with cached client, startup index verification, and fail-fast startup/cold-start behavior.
- **Tests**: 79 unit tests across ten files — Stripe helpers, review/wishlist/notification validation, AI intent/service behavior, AI batch search filters, batch stock-update planning (KH-AUD-02), registration role policy (KH-AUD-01), and index definitions.

## Tech Stack

| Layer | Technology | Notes |
|---|---|---|
| Runtime | Node.js + TypeScript | ES modules (`"type": "module"`), `tsx` for dev/tests |
| Web framework | Express 5 | Async controllers, central error handler |
| Database | `mongodb` native driver v7 | No Mongoose/ODM; database `KrishiHaat` |
| Auth | Better Auth 1.7.30 | Email/password, Google OAuth, JWT plugin, MongoDB adapter |
| JWT verification | `jose` | Remote JWKS verification |
| Payments | Stripe SDK v23 | Hosted Checkout Sessions + signed webhooks |
| AI | `groq-sdk` v1.6 | Server-side only; default model `openai/gpt-oss-120b` |
| Image uploads | `multer` + ImgBB API | In-memory multipart upload, server-side key |
| Rate limiting | `express-rate-limit` | 20 requests/min/IP on `POST /ai/chat` |
| Deployment | Vercel serverless function | `api/index.ts` + `vercel.json` |
| Package manager | npm | `package-lock.json` is committed |

## Architecture and Request Lifecycle

The application follows the layering convention `routes → controllers → services → models`:

- **Routes** declare paths and middleware chains only.
- **Controllers** handle HTTP concerns: validation result mapping, request user extraction, response envelopes.
- **Services** contain business rules, ownership checks, queries, transactions, and external integrations.
- **Models** define document types and typed collection accessors only.
- **Validators** are hand-written per module and return `{ ok: true, value } | { ok: false, errors }`.

### Middleware order (`src/app.ts`)

```text
Request
  → CORS (credentials enabled, origin = CLIENT_URL)
  → Better Auth catch-all: /api/v1/auth/*splat (reads raw request itself)
  → Raw JSON body parser for POST /api/v1/payments/webhook (Stripe signature verification)
  → express.json()
  → /api/v1 router
      → verifyToken (Bearer JWT + DB user reload)
      → role/verification middleware
      → controller → service → MongoDB / Stripe / Groq / ImgBB
  → notFoundHandler (404 envelope)
  → errorHandler (central 4-argument error handler)
```

Important details:

- Better Auth is mounted **before** `express.json()` because it reads the raw request body itself.
- The Stripe webhook route receives the raw request buffer via `express.raw()` before JSON parsing; signature verification requires the exact bytes.
- CORS uses the single configured `CLIENT_URL` origin with credentials, never a wildcard.
- The Vercel entry (`api/index.ts`) ensures MongoDB is connected and required indexes are checked once per cold start, then delegates to the same Express app. Initialization failures return `503 { success: false, message: "Service initialization failed. Try again shortly." }`.

### API response envelope

All application endpoints under `/api/v1` use:

```json
{ "success": true, "message": "OK", "data": {} }
```

```json
{ "success": false, "message": "Human-readable error.", "errors": { "field": "Details." } }
```

`errors` is present only when field-level validation details exist. Better Auth endpoints under `/api/v1/auth/*` return Better Auth's own response shapes. The root health route `GET /api/v1/` is also an exception and returns plain `{ "msg": "server is running..." }`.

## Project Structure

```text
KrishiHaat-Server/
├── api/
│   └── index.ts                 # Vercel serverless entry: Mongo + index readiness, then app
├── src/
│   ├── app.ts                   # Express app, CORS, Better Auth, raw webhook, router, error handlers
│   ├── server.ts                # Local server bootstrap: env, Mongo connect, indexes, listen
│   ├── config/
│   │   ├── db.ts                # Native MongoClient cache, connection helper, KrishiHaat DB
│   │   ├── groq.config.ts       # Lazy Groq client, model/key config
│   │   └── stripe.config.ts     # Lazy Stripe client + webhook secret validation
│   ├── constants/
│   │   └── districts.ts         # Canonical 64-district list
│   ├── middlewares/
│   │   ├── verify-token.ts      # JWKS JWT verification + DB user reload
│   │   ├── require-role.ts      # Role, super-admin, verified-operator gates
│   │   └── error-handler.ts     # 404 + central error envelope handler
│   ├── modules/
│   │   ├── auth/                # Better Auth instance, database hooks, role-policy helpers
│   │   ├── users/               # Admin user listing, verification, role changes, profile upload
│   │   ├── crops/               # Crop CRUD + validation
│   │   ├── batches/             # Harvest catalogue, operator management, AI search
│   │   ├── orders/              # Buyer orders + operator delivery management
│   │   ├── payments/            # Stripe Checkout, webhook, verify-session, payment lists
│   │   ├── reviews/             # Review creation, public batch reviews, ratings
│   │   ├── notifications/       # Per-recipient event notifications, dedupe, admin list
│   │   ├── wishlist/            # Buyer saved batches (references only, live-resolved)
│   │   ├── stats/               # Admin/operator/buyer stats + revenue chart
│   │   └── ai/                  # Chat validation, intent parser, Groq orchestration, history
│   ├── routes/
│   │   └── index.ts             # Mounts module routers under /api/v1
│   ├── types/
│   │   ├── auth.ts              # AppRole, AuthenticatedUser, super-admin helper
│   │   └── express.d.ts         # Express Request.user augmentation
│   └── utils/
│       ├── api-response.ts      # sendSuccess / sendError envelope helpers
│       ├── app-error.ts         # Typed AppError with status + field errors
│       ├── ensure-indexes.ts    # Index inspection/creation + fail-fast errors
│       ├── index-definitions.ts # Complete index manifest and matching helpers
│       └── imgbb.ts             # Multer memory upload + ImgBB upload fallback
├── tsconfig.json                # Strict TS config; currently noEmit: true
├── vercel.json                  # Builds api/index.ts and routes /api/(.*)
└── package.json
```

## Getting Started

### Prerequisites

- Node.js and npm (the project uses `tsx` and TypeScript; npm lockfile is committed).
- Access to the project's MongoDB Atlas cluster. The connection string is assembled in `src/config/db.ts` from `MONGODB_URER_NAME` and `MONGODB_URER_PASSWORD`; the database name is `KrishiHaat`. There is no `MONGODB_URI` variable.
- Optional feature credentials:
  - Google OAuth client for Google sign-in.
  - Stripe test credentials for Checkout and webhook testing.
  - ImgBB API key for image uploads.
  - Groq API key for live Krishi AI replies.

### Local setup

```bash
git clone https://github.com/atikhasananik/KrishiHaat-Server.git
cd KrishiHaat-Server
npm install
cp .env.example .env
# Fill in real values in .env (never commit it)
npm run dev
```

`npm run dev` starts `tsx watch src/server.ts`. The server listens on `process.env.PORT` (example `.env` uses `8000`). On startup it:

1. Connects to MongoDB.
2. Verifies/creates the required indexes.
3. Starts listening and logs whether ImgBB and Groq are configured (boolean + model only; never keys).

If MongoDB connection or index initialization fails, startup exits with a non-zero code after logging a safe category. The API is then available at `http://localhost:8000/api/v1/`.

### Useful local checks

```bash
npm run typecheck   # tsc --noEmit
npm test            # tsx --test across the ten test files (79 tests)
npm run dev         # local development server
```

See [Scripts](#scripts) for the build/start caveat.

## Environment Variables

Copy `.env.example` to `.env` and replace placeholders. Never commit real values or print secrets. All values in this server environment are server-side only; never prefix them with `NEXT_PUBLIC_`.

| Variable | Required | Description |
|---|---|---|
| `PORT` | Local | Port for `src/server.ts` (example: `8000`). Vercel manages its own runtime. |
| `CLIENT_URL` | Yes | Exact frontend origin used for CORS, Better Auth `trustedOrigins`, Better Auth error redirects, and Stripe success/cancel URLs. Local: `http://localhost:3000`. Production: `https://krishihaat-lemon.vercel.app`. |
| `BETTER_AUTH_URL` | Yes | Better Auth base URL and JWT issuer/audience. Local: `http://localhost:8000`. Production: the exact frontend HTTPS origin (`https://krishihaat-lemon.vercel.app`) per ADR-014. In production it must equal `CLIENT_URL`. |
| `BETTER_AUTH_SECRET` | Yes | Secret used by Better Auth. Keep stable and server-only. |
| `GOOGLE_OAUTH_CLIENT_ID` | For Google sign-in; production-required | Google OAuth client ID. |
| `GOOGLE_OAUTH_CLIENT_SECRET` | For Google sign-in; production-required | Google OAuth client secret. |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Optional compatibility | Legacy fallback names accepted when the preferred `GOOGLE_OAUTH_*` pair is not both set. |
| `SUPER_ADMIN_EMAIL` | To designate super admin | Email that becomes the environment-derived super admin. A matching account is created/treated as `admin`; only this account can change roles. |
| `MONGODB_URER_NAME` | Yes | MongoDB username (note the existing spelling `URER`). |
| `MONGODB_URER_PASSWORD` | Yes | MongoDB password. |
| `STRIPE_SECRET_KEY` | For payments | Stripe secret key. Missing key makes checkout endpoints return `503` ("Stripe payments are not configured."). |
| `STRIPE_WEBHOOK_SECRET` | For payments | Stripe webhook signing secret. Missing key makes webhook endpoints return `503` ("Stripe webhooks are not configured."). |
| `IMGBB_API_KEY` | For image uploads | Server-only ImgBB key. Missing key makes uploads return `502` ("Image uploads are not configured."). |
| `GROQ_API_KEY` | For Krishi AI replies | Server-only Groq key. Missing key leaves the rest of the API working; chat returns a safe `502`. |
| `GROQ_MODEL` | Optional | Groq model override. Default: `openai/gpt-oss-120b`. |

Runtime variables such as `NODE_ENV` and `VERCEL_ENV` are supplied by the platform. When `VERCEL_ENV=production` (or `NODE_ENV=production` outside Vercel), `src/modules/auth/auth.ts` enforces that `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET`, `CLIENT_URL`, and Google credentials are present and that `BETTER_AUTH_URL`/`CLIENT_URL` are valid matching HTTPS origins.

### Google OAuth callback URIs

| Environment | Authorized redirect URI |
|---|---|
| Local | `http://localhost:8000/api/v1/auth/callback/google` |
| Production | `https://krishihaat-lemon.vercel.app/api/v1/auth/callback/google` |

Register the matching URI in Google Cloud Console. In production, the browser hits the frontend origin and the Next.js rewrite forwards `/api/v1/*` to this Express app, keeping OAuth state and session cookies first-party.

## Database Collections and Indexes

The server uses the **native `mongodb` driver** with the database name `KrishiHaat`. The client is cached on `globalThis` so warm serverless invocations reuse one client and one connection attempt. Pool size is `5` and server selection timeout is `10s`; a failed connection attempt clears its cached promise so a later request can retry.

### Collections

Application data uses nine collections: the five core collections plus four documented, owner-approved extensions:

| Collection | Purpose | Key fields |
|---|---|---|
| `users` | Better Auth user records + app profile fields | `name`, `email`, `image`, `role`, `phone`, `district`, `address`, `farmName`, `isVerified`, timestamps |
| `crops` | Admin-managed crop catalogue | `name` (unique), `category`, `image`, `season`, `description`, `isActive`, `createdAt` |
| `batches` | Harvest listings with live stock | `cropId`, `cropName`, `category`, `title`, `description`, `image`, `district`, `harvestDate`, `totalKg`, `availableKg`, `pricePerKg`, `minOrderKg`, `deliveryCharge`, `status`, operator/farm snapshots, `createdAt` |
| `orders` | Buyer pre-orders with snapshots and totals | `batchId`, batch/crop/operator/buyer snapshots, `quantityKg`, `pricePerKg`, `deliveryCharge`, `totalAmount`, `status`, `paymentStatus`, `tranId`, `createdAt` |
| `payments` | Stripe payment attempts and audit fields | `orderId`, `batchId`, `tranId`, `provider: "stripe"`, `amount`, `amountMinor`, `currency`, `status`, Stripe session/intent/event fields, review flags, email/crop snapshots |
| `ai_conversations` | Krishi AI saved conversations (ADR-007) | `conversationId`, `userEmail`, `title`, `messages[]` (with optional `intent`/batch snapshots), timestamps |
| `reviews` | Immutable order reviews (ADR-015) | `orderId`, `batchId`, `buyerEmail`, `operatorEmail`, `farmName`, `reviewerDisplayName`, `rating`, `comment`, `verifiedPurchase`, timestamps |
| `notifications` | Per-recipient event notifications (ADR-016) | `recipientId`, `recipientRole`, `type`, `title`, `message`, optional `link`/`entityType`/`entityId`, internal `dedupeKey`, `isRead`, timestamps |
| `wishlists` | Buyer saved batches (ADR-017) | `userId`, `batchId`, timestamps (references only; batch data resolved live from `batches`) |

Better Auth's infrastructure collections (sessions, accounts, verification/JWKS data) are managed separately by the Better Auth MongoDB adapter and are outside the application collection count.

### Relationships and scoping

- `batches.cropId` references `crops._id`.
- `orders.batchId` references `batches._id`.
- `payments.orderId` references `orders._id`; `payments.batchId` references the batch.
- `reviews.orderId` and `reviews.batchId` reference the reviewed order and batch.
- There are no additional user-ID foreign-key fields. Ownership/scoping uses email snapshots from the verified token (`buyerEmail`, `operatorEmail`) and services re-check ownership.
- Derived values are computed, not stored as counters: `soldKg = totalKg - availableKg`, and `soldOut = status === "open" && availableKg === 0`. Farm ratings are aggregated from `reviews` by `operatorEmail`.

### Indexes

`ensureIndexes()` runs at startup (and once per Vercel cold start) using the manifest in `src/utils/index-definitions.ts`:

| Collection | Indexes |
|---|---|
| `users` | `{ role: 1, isVerified: 1 }`; `{ createdAt: -1, _id: 1 }`; `{ name: 1, _id: 1 }`; `{ role: 1, createdAt: -1, _id: 1 }`; `{ role: 1, name: 1, _id: 1 }` |
| `crops` | `{ name: 1 }` **unique** |
| `batches` | `{ operatorEmail: 1, createdAt: -1 }`; `{ operatorEmail: 1, status: 1, createdAt: -1 }`; `{ operatorEmail: 1, category: 1, createdAt: -1 }`; `{ operatorEmail: 1, harvestDate: 1 }`; `{ operatorEmail: 1, pricePerKg: 1 }`; `{ operatorEmail: 1, title: 1 }`; `{ status: 1, harvestDate: 1 }`; `{ status: 1, createdAt: -1 }`; `{ status: 1, category: 1, createdAt: -1 }`; `{ status: 1, district: 1, createdAt: -1 }`; `{ status: 1, pricePerKg: 1 }` |
| `orders` | `{ tranId: 1 }` **unique**; `{ buyerEmail: 1, createdAt: -1 }`; `{ batchId: 1 }`; `{ operatorEmail: 1 }` |
| `payments` | `{ tranId: 1 }` **unique partial** where `status: "VALID"` (`one_valid_payment_per_tran`); `{ orderId: 1, provider: 1 }` **unique partial** where `provider: "stripe"` (`one_stripe_attempt_per_order`); `{ stripeCheckoutSessionId: 1 }` **unique sparse** (`unique_stripe_checkout_session`); `{ buyerEmail: 1, createdAt: -1 }`; `{ operatorEmail: 1 }` |
| `reviews` | `{ orderId: 1 }` **unique** (`one_review_per_order`); `{ operatorEmail: 1 }` (`reviews_operator_idx`); `{ batchId: 1, createdAt: -1, _id: -1 }` (`reviews_batch_created_idx`) |
| `notifications` | `{ recipientId: 1, createdAt: -1, _id: -1 }`; `{ recipientId: 1, isRead: 1, createdAt: -1, _id: -1 }`; `{ dedupeKey: 1 }` **unique**; `{ recipientRole: 1, createdAt: -1, _id: -1 }`; `{ createdAt: -1, _id: -1 }` |
| `wishlists` | `{ userId: 1, batchId: 1 }` **unique**; `{ userId: 1, createdAt: -1, _id: -1 }` |
| `ai_conversations` | `{ userEmail: 1, conversationId: 1 }` **unique**; `{ userEmail: 1, updatedAt: -1 }` |

Index initialization behavior:

- Existing indexes with equivalent keys and semantic options are reused regardless of name.
- Only missing indexes are created.
- Before creating a unique index, the server checks for duplicate values without modifying data.
- If an existing index has the same keys but incompatible options, or duplicates prevent a unique index, initialization fails with a clear error. **No index is automatically dropped or renamed and no documents are modified.**
- Local startup exits non-zero on failure; Vercel cold start returns `503` until the issue is resolved and the next invocation retries.

## Authentication and Authorization

### Better Auth setup

`src/modules/auth/auth.ts` configures Better Auth with:

- `basePath`: `/api/v1/auth`
- MongoDB adapter using the native driver client and `KrishiHaat` database
- `trustedOrigins`: `[CLIENT_URL]`
- Email/password enabled with minimum password length `6`
- Google social provider when Google credentials are configured
- Session cookie cache enabled for `5` minutes (UX cache only; API authZ always reloads the user from MongoDB)
- JWT plugin with `15m` expiration, issuer/audience `BETTER_AUTH_URL`, and payload claims `{ id, email, role }` (role claim is advisory)
- Additional user fields: `role`, `phone`, `district`, `address`, `farmName`, and server-owned `isVerified`

Registration hooks enforce:

- `SUPER_ADMIN_EMAIL` matching accounts become `admin`.
- Otherwise, only exact `user`/`operator` requests are accepted; an explicit `admin` or unsupported role value is **rejected** (`400`), never coerced. Omitting the role defaults to `user`.
- A `user.update.before` hook additionally rejects any profile update carrying a `role` value, so no signed-in user can change their own role through Better Auth's generic `update-user` endpoint (KH-AUD-01). Role changes remain super-admin-only via `PATCH /admin/users/:id/role`.
- Operator registration requires `farmName`.
- `isVerified` is always initialized to `false` by the server.

### JWT verification and role enforcement

Protected routes use `verifyToken` followed by one of the role/verification guards:

1. `verifyToken` requires `Authorization: Bearer <jwt>`. It verifies the signature using the Better Auth JWKS endpoint (`/api/v1/auth/jwks`), checks issuer/audience `BETTER_AUTH_URL`, then reloads the user from the `users` collection by email.
2. The effective role and `isVerified` come from the database, not token claims. `SUPER_ADMIN_EMAIL` accounts are always treated as `admin` and marked `isSuperAdmin`.
3. Missing/invalid/expired tokens return `401`. Wrong role, unverified operator requirements, or non-super-admin role changes return `403`. Ownership failures in services also return `403` or `404` where resource lookup is scoped to the owner.

Guards:

| Guard | Allows |
|---|---|
| `requireUser` | Role `user` (Buyer) only |
| `requireOperator` | Role `operator` only |
| `requireAdmin` | Role `admin` only |
| `requireSuperAdmin` | Only the environment-derived super admin |
| `requireVerifiedOperator` | Operator with `isVerified === true` |

Batch creation (`POST /batches`) and batch image upload (`POST /batches/upload-image`) require a verified operator. Batch edit/status/delete routes require an operator plus service-level ownership and state checks. Admin verification applies only to operator accounts.

### Roles and permissions

| Capability | Buyer (`user`) | Operator (`operator`) | Admin (`admin`) | Super Admin |
|---|---|---|---|---|
| Browse public crops/batches/reviews, use public payment webhook | Public | Public | Public | Public |
| Place orders, pay, view own orders/payments, review eligible orders | Yes | No | No | No |
| Use Krishi AI chat/history | Yes | Yes | No | No |
| Create/upload batches | No | Verified only | No | No |
| Manage own batches, view batch orders, mark deliveries, view own payments/stats | No | Yes | No | No |
| Manage crops, list all users/batches/payments, verify operators, view platform stats/revenue | No | No | Yes | Yes |
| Change another account's role | No | No | No | Yes (not self or super admin; resets `isVerified` to `false`) |

### Better Auth endpoints

Better Auth owns the catch-all `/api/v1/auth/*splat` route. Its responses follow Better Auth, not the application envelope. Common endpoints used by this project:

| Method | Endpoint | Purpose |
|---|---|---|
| `POST` | `/api/v1/auth/sign-up/email` | Register with email/password and optional profile fields (`role`, `phone`, `district`, `address`, `farmName`). Role is sanitized by the server. |
| `POST` | `/api/v1/auth/sign-in/email` | Sign in with `{ email, password }`; sets the session cookie. |
| `POST` | `/api/v1/auth/sign-in/social` | Start Google OAuth (body includes `provider: "google"`, `callbackURL`, `errorCallbackURL`); returns the provider URL. |
| `GET` | `/api/v1/auth/callback/google` | Google OAuth callback (handled by Better Auth). |
| `GET` | `/api/v1/auth/get-session` | Current session/user; used by the client guard and Next.js Proxy role checks. |
| `GET` | `/api/v1/auth/token` | Issue the short-lived JWT used as `Authorization: Bearer` for `/api/v1` calls. |
| `GET` | `/api/v1/auth/jwks` | Public JWKS used by `verifyToken`. |
| `POST` | `/api/v1/auth/sign-out` | Sign out and clear the session cookie. |
| `POST` | `/api/v1/auth/update-user` | Update allowed user profile fields for the signed-in account (name, image, phone, district, address, farmName). |

Better Auth also exposes its standard supporting endpoints under the same catch-all; consult Better Auth documentation for those routes. This repository configures only the features above.

## API Reference

- **Base URL (local):** `http://localhost:8000/api/v1`
- **Base URL (production):** `https://krishi-haat-server-tau.vercel.app/api/v1` (browser traffic reaches it through the frontend `/api/v1` rewrite)
- **Auth header for protected routes:** `Authorization: Bearer <jwt>` (JWT from Better Auth `/api/v1/auth/token`)
- **Content type:** `application/json` for JSON requests; `multipart/form-data` with field `image` for uploads
- **Response envelope:** `{ success, message, data }` or `{ success, message, errors? }` (except Better Auth routes and the root health route)

### Health

| Method | Endpoint | Access | Notes |
|---|---|---|---|
| `GET` | `/` | Public | Returns plain `{ "msg": "server is running..." }` (not the standard envelope). |

### Crops

| Method | Endpoint | Access | Request / behavior |
|---|---|---|---|
| `GET` | `/crops` | Public | Returns active crops sorted by `name`. |
| `GET` | `/admin/crops` | Admin | Returns all crops (active and inactive), sorted by `name`. |
| `POST` | `/crops` | Admin | Body: `{ name, category, image, season, description, isActive? }`. `category` must be one of `Fruit`, `Vegetable`, `Rice & Grain`, `Fish`, `Honey & Dairy`, `Spice`; `image` is an `http(s)` URL or same-site path; `name` is unique. Returns `201` with the crop. |
| `PATCH` | `/crops/:id` | Admin | Partial crop update; supplied fields must still be valid. Returns updated crop. |
| `DELETE` | `/crops/:id` | Admin | Deletes a crop. Returns `409` if a batch references the crop. Returns `{ deleted: true }`. |

### Batches (harvests)

| Method | Endpoint | Access | Request / behavior |
|---|---|---|---|
| `GET` | `/batches` | Public | Query: `search` (title/crop/farm, max 120 chars), `category`, `district` (one of 64), `sort` (`price-asc`, `price-desc`, `harvest-asc`; default newest first), `availableOnly` (`true`/`false`), `page` (default `1`), `limit` (default `9`, max `60`). Returns only `status: "open"` batches with `{ batches, total, page, limit, totalPages, hasNextPage, hasPrevPage }`. Each batch includes derived `soldKg`, `soldOut`, `averageRating`, and `totalReviews`. |
| `GET` | `/batches/:id` | Public | Returns one batch with derived fields and farm ratings; `404` if not found. |
| `POST` | `/batches` | Verified Operator | Body: `{ cropId, title, description, image, district, harvestDate, totalKg, pricePerKg, minOrderKg, deliveryCharge }`. Crop must exist and be active; harvest date must be in the future; district must be canonical; positive numeric/whole-number rules apply; `minOrderKg <= totalKg`. Server snapshots crop name/category, operator name/email, and farm name; initializes `availableKg = totalKg` and `status = "open"`. Returns `201`. |
| `GET` | `/operator/batches` | Operator | Own batches only. Query: `search`, `status` (`open`, `dispatched`, `delivered`, `cancelled`), `category`, `page` (default `1`), `limit` (default `9`, max `60`), `sortBy` (`createdAt`, `harvestDate`, `pricePerKg`, `title`; default `createdAt`), `sortOrder` (`asc`/`desc`; default `desc`). Returns paginated shape. |
| `POST` | `/batches/upload-image` | Verified Operator | Multipart field `image`; JPEG/PNG/WEBP only, max 5 MB; uploaded server-side to ImgBB. Returns `{ url }`. |
| `PATCH` | `/batches/:id` | Operator (owner) | Partial update of an own **open** batch. `cropId` must be an active crop; `totalKg` cannot fall below already-sold kg; availability is adjusted atomically at write time with a conditional `$inc` delta guarded by the snapshot `totalKg` and a minimum-availability threshold, so a concurrent payment settle can never resurrect sold stock (KH-AUD-02); new harvest date must be in the future. Returns updated batch. |
| `PATCH` | `/batches/:id/status` | Operator (owner) | Body: `{ status }` where status is `dispatched` or `cancelled`. Legal transition is only `open → dispatched` or `open → cancelled`. Dispatch requires at least one eligible paid, undelivered order; dispatch changes only batch status. Cancel also updates `confirmed` orders to `status: "cancelled"`, `paymentStatus: "refund_pending"`. Returns `{ batch }`. |
| `DELETE` | `/batches/:id` | Operator (owner) | Deletes an own batch if it has no confirmed/dispatched/delivered orders; otherwise `409`. Returns `{ deleted: true }`. |
| `GET` | `/admin/batches` | Admin | All batches, optional `?status=` filter (`open`, `dispatched`, `delivered`, `cancelled`). Returns an array. |

Batch statuses: `open`, `dispatched`, `delivered` (legacy status retained in schema/read paths; current transitions no longer write it), `cancelled`.

### Users and uploads

| Method | Endpoint | Access | Request / behavior |
|---|---|---|---|
| `GET` | `/admin/users` | Admin | Query: `search` (name/email, max 120), `role` (`user`, `operator`, `admin`), `sortBy` (`name` or `createdAt`; default `createdAt`), `sortOrder` (`asc`/`desc`; default `desc` for `createdAt`, `asc` for `name`). `name` sorting supports ascending only. Returns `{ users, currentUserIsSuperAdmin }`; user DTOs omit auth internals and include effective role/super-admin flag. |
| `PATCH` | `/admin/users/:id/verify` | Admin | Body: `{ isVerified: boolean }`. Applies only to operator accounts (`400` otherwise). Returns updated user DTO. |
| `PATCH` | `/admin/users/:id/role` | Super Admin | Body: `{ role: "user" \| "operator" \| "admin" }`. Cannot change the super admin or own account; cannot set the same role; resets `isVerified` to `false`. Returns updated user DTO. |
| `POST` | `/users/upload-image` | Any authenticated user | Multipart field `image`; JPEG/PNG/WEBP only, max 5 MB; uploaded server-side to ImgBB. Returns `{ url }`. |

### Orders

| Method | Endpoint | Access | Request / behavior |
|---|---|---|---|
| `POST` | `/orders` | Buyer | Body: `{ batchId, quantityKg, buyerPhone, deliveryDistrict, deliveryAddress }`; optional `paymentProvider` must be `"stripe"` if supplied. Server checks batch is open, harvest date is in the future, quantity is a positive integer within `minOrderKg..availableKg`, and district is canonical. Server computes `totalAmount = quantityKg * pricePerKg + deliveryCharge`, creates a `pending`/`unpaid` order with snapshots and a unique `tranId`, starts a Stripe Checkout Session, and returns `201` with `{ order, gatewayUrl, sessionId }`. |
| `GET` | `/orders/my` | Buyer | Own orders newest first; optional `?status=` filter (`pending`, `confirmed`, `dispatched`, `delivered`, `failed`, `cancelled`). Each order includes `reviewed` boolean. |
| `GET` | `/orders/:id` | Buyer (owner) | One own order; `404` if missing or not owned. |
| `POST` | `/orders/:id/pay` | Buyer (owner) | Re-initiates Checkout for an own `pending`/`unpaid` order. Returns `{ gatewayUrl, sessionId }`; an open Stripe session is reused. Returns `409` if the order is no longer awaiting payment or the session expired/completed. |
| `GET` | `/batches/:id/orders` | Operator (owner) | Buyer list for an own batch. Returns `{ batchStatus, summary: { totalOrders, totalKgSold, kgLeft, revenue }, orders }`. Summary counts paid/confirmed/dispatched/delivered orders for sold kg and revenue. |
| `PATCH` | `/orders/deliver-all` | Operator (owner) | Body: `{ batchId }`. Batch must be own and `dispatched`; marks all eligible own orders (`paymentStatus: "paid"` and status `confirmed` or `dispatched`) as `delivered`. Returns `{ batchId, updatedCount }`. |
| `PATCH` | `/orders/:id/deliver` | Operator (owner) | Marks one eligible paid, undelivered order of an own `dispatched` batch as `delivered`. Returns updated order; `409` if batch is not dispatched, order is already delivered, or order is ineligible. |

Order statuses: `pending`, `confirmed`, `dispatched`, `delivered`, `failed`, `cancelled`. Payment statuses: `unpaid`, `paid`, `refund_pending`.

### Payments

| Method | Endpoint | Access | Request / behavior |
|---|---|---|---|
| `GET` | `/payments/my` | Buyer | Own payment records, newest first. |
| `GET` | `/payments/verify-session` | Buyer (owner) | Query: `session_id`. Retrieves the Stripe Checkout Session server-side, enforces buyer ownership/session match, and runs the same idempotent finalizer as the webhook when paid (or expired cancel path). Returns `{ status: "paid" \| "pending" \| "failed" \| "expired", paymentId, orderId, tranId, amount, currency }`. |
| `GET` | `/payments/:paymentId` | Buyer (owner) | One own payment record; `404` if missing or not owned. |
| `POST` | `/payments/webhook` | Stripe (signed raw body) | Public to Stripe; protected by raw-body `Stripe-Signature` verification. Processes supported Checkout/PaymentIntent events idempotently. Returns `{ received: true }` in the envelope. |
| `GET` | `/operator/payments` | Operator | Payments for this operator's batches, optional `?status=` (`PENDING`, `VALID`, `FAILED`, `CANCELLED`). Returns `{ payments, totalValidRevenue }`. |
| `GET` | `/admin/payments` | Admin | All payments, optional `?status=`. Returns `{ payments, totalValidRevenue }`. |

Payment record statuses: `PENDING`, `VALID`, `FAILED`, `CANCELLED`. The provider is always `stripe`.

### Reviews

| Method | Endpoint | Access | Request / behavior |
|---|---|---|---|
| `POST` | `/reviews` | Buyer | Body: exactly `{ orderId, rating, comment }`. `rating` must be an integer `1–5`; `comment` is trimmed and must be `10–500` characters. The order must belong to the buyer and be successfully paid and delivered. One review per order; duplicates return `409` (also enforced by a unique `reviews.orderId` index). Returns `201` with the minimized public review DTO. |
| `GET` | `/reviews/batch/:batchId` | Public | Query: `page` (default `1`, max `10000`), `limit` (default `5`, max `20`). Returns newest-first `{ reviews, total, page, limit, totalPages, hasNextPage }` with `reviewerDisplayName`, `rating`, `comment`, `verifiedPurchase: true`, `createdAt`. Buyer emails/full names are not public. |

### Wishlist

Buyer-only (`user`); every query is scoped to the authenticated principal (`userId` from the verified token, never client-supplied).

| Method | Endpoint | Access | Request / behavior |
|---|---|---|---|
| `GET` | `/wishlist` | Buyer | Own saved batches, newest first, paginated (`page` default 1, `limit` default 20, max 50). Batch data is resolved live from `batches`; a deleted batch resolves to `batch: null` instead of being silently dropped. |
| `GET` | `/wishlist/count` | Buyer | `{ count }` of the caller's saved batches. |
| `GET` | `/wishlist/:batchId/status` | Buyer | `{ saved: boolean }` for one batch. |
| `POST` | `/wishlist/:batchId` | Buyer | Saves an existing batch (404 if the batch does not exist). Idempotent: re-saving returns the existing entry (unique `(userId, batchId)` index) and emits a `WISHLIST_SAVED` notification only for a new save. |
| `DELETE` | `/wishlist/:batchId` | Buyer | Removes the caller's save; 404 if not saved. |

### Notifications

Personal endpoints require `verifyToken` (all roles) and are scoped to `recipientId` = authenticated principal; there is no client create endpoint — notifications are generated internally by domain events with unique `dedupeKey` suppression of duplicates.

| Method | Endpoint | Access | Request / behavior |
|---|---|---|---|
| `GET` | `/notifications` | Any authenticated | Own notifications, newest first, paginated (max 50/page); supports validated filters (type/read state/date range). |
| `GET` | `/notifications/unread-count` | Any authenticated | `{ unreadCount }` for the caller. |
| `PATCH` | `/notifications/read-all` | Any authenticated | Marks all of the caller's notifications read; returns `{ updatedCount }`. |
| `PATCH` | `/notifications/:id/read` | Any authenticated (owner) | Marks one own notification read; 404 if missing or another user's. |
| `DELETE` | `/notifications/:id` | Any authenticated (owner) | Deletes one own notification; 404 if missing or another user's. |
| `GET` | `/admin/notifications` | Admin | Read-only platform-wide list with validated filters, escaped search, max 50/page. |

### Stats

| Method | Endpoint | Access | Response fields |
|---|---|---|---|
| `GET` | `/admin/stats` | Admin | `{ totalUsers, totalFarmers, totalBuyers, totalOrders, totalHarvests, pendingApprovals, totalRevenue }` |
| `GET` | `/admin/revenue-chart` | Admin | Array of `{ category, revenue, orders }` grouped from validated payments. |
| `GET` | `/operator/stats` | Operator | Own `{ totalHarvests, openHarvests, totalKgListed, totalKgSold, totalRevenue }`. |
| `GET` | `/user/stats` | Buyer | Own `{ totalOrders, activeOrders, completedOrders, pendingOrders, totalKgPurchased, totalSpent }`. |

### AI

| Method | Endpoint | Access | Request / behavior |
|---|---|---|---|
| `POST` | `/ai/chat` | Buyer or Operator | Body: `{ conversationId, messages }`. `conversationId` is required and max 64 chars; `messages` has 1–50 items; each item has only `role` (`user`/`assistant`) and non-empty `content` (max 2000 chars); the last message must be from `user`. Rate-limited to 20 requests/min/IP. Returns `{ reply, intent, batches, crops?, suggestions?, totalAvailableKg? }`. |
| `GET` | `/ai/conversations` | Buyer or Operator | Own saved conversations, newest first, capped at 20. |
| `GET` | `/ai/conversations/:id` | Buyer or Operator | One own conversation; `404` if missing or owned by another account. |
| `DELETE` | `/ai/conversations/:id` | Buyer or Operator | Deletes one own conversation; returns `{ deleted: true }` or `404`. |

### Request examples

Create an order (Buyer JWT):

```bash
curl -X POST http://localhost:8000/api/v1/orders \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer <buyer-jwt>' \
  -d '{
    "batchId": "<batch-object-id>",
    "quantityKg": 10,
    "buyerPhone": "01712345678",
    "deliveryDistrict": "Dhaka",
    "deliveryAddress": "House 1, Road 2, Dhanmondi"
  }'
```

Example response (`201`):

```json
{
  "success": true,
  "message": "Order created. Redirecting to Stripe Checkout.",
  "data": {
    "order": {
      "_id": "<order-object-id>",
      "batchId": "<batch-object-id>",
      "quantityKg": 10,
      "totalAmount": 860,
      "status": "pending",
      "paymentStatus": "unpaid",
      "tranId": "KH..."
    },
    "gatewayUrl": "https://checkout.stripe.com/c/pay/...",
    "sessionId": "cs_test_..."
  }
}
```

Create a review (Buyer JWT):

```bash
curl -X POST http://localhost:8000/api/v1/reviews \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer <buyer-jwt>' \
  -d '{
    "orderId": "<order-object-id>",
    "rating": 5,
    "comment": "Fresh produce and excellent quality."
  }'
```

Example review response (`201`):

```json
{
  "success": true,
  "message": "Review saved.",
  "data": {
    "_id": "<review-id>",
    "rating": 5,
    "comment": "Fresh produce and excellent quality.",
    "reviewerDisplayName": "Amina R.",
    "verifiedPurchase": true,
    "createdAt": "<timestamp>"
  }
}
```

## Krishi AI Integration (Groq)

### What it does

Krishi AI answers farming questions in English or Bangla and searches live KrishiHaat inventory for marketplace requests. A deterministic server parser resolves intents (`product_search`, `crop_search`, `farm_search`, `marketplace_discovery`, `general_agriculture`, `platform_help`, `general_conversation`, `identity`, `unclear`), stored product names and titles, Bengali product/district/category aliases, safe spelling correction for crop names, canonical districts, price bounds, available-quantity filters, sort preferences (cheapest/most expensive/highest quantity), quantity questions (summed `totalAvailableKg` across all matches), farm questions (matching `farmName`), a requested current month, and elliptical follow-ups inheriting criteria from earlier in the conversation. Identity, conversation, platform-help and unclear turns are answered by Groq without a DB query (deterministic fallbacks only if Groq fails); marketplace intents query MongoDB first and Groq answers from those records. Search results must be `status: "open"` with `availableKg > 0`, and are capped at five. The assistant does not search users, orders, or payments.

### How it uses Groq

The browser never calls Groq. For marketplace questions, the AI service searches through the existing batch service first, then sends Groq only a compact JSON context of those matches. The API returns `{ reply, intent, batches }`; `batches` contains only public card fields and can be rendered as linked batch cards. Matching batch snapshots are saved with assistant messages in `ai_conversations` so saved conversations retain their cards; the UI warns that inventory can change and links to the live batch page.

- A successful no-match search returns a deterministic honest response without calling Groq.
- If MongoDB search fails, the endpoint returns `503` and does not ask Groq to guess.
- If Groq fails after a successful product search, real cards remain available with a deterministic fallback reply.
- A general farming question still returns a friendly `502` when Groq fails or is not configured.
- Provider/database internals and secrets are not returned.

### Configuration

```env
# in server .env (never commit real values, never prefix with NEXT_PUBLIC_)
GROQ_API_KEY=your_groq_api_key
GROQ_MODEL=openai/gpt-oss-120b   # optional; this is the built-in default
```

Restart the server after changing `.env`. On startup the server logs whether Groq is configured (boolean + model only, never the key). Without a key, the chat endpoint returns a friendly `502` and the rest of the API is unaffected.

### Endpoints and limits

- `POST /api/v1/ai/chat` — login required (Buyer/Operator JWT per ADR-007; guests `401`, admins `403`), rate-limited to 20 requests/min/IP.
- `GET /api/v1/ai/conversations`, `GET /api/v1/ai/conversations/:id`, `DELETE /api/v1/ai/conversations/:id` — saved history for the caller's own account only.

Request (the client sends recent history capped at 20 messages; server accepts up to 50):

```json
{
  "conversationId": "<client-generated-uuid>",
  "messages": [
    { "role": "user", "content": "ধান চাষের জন্য কোন মাটি ভালো?" }
  ]
}
```

Successful marketplace response:

```json
{
  "success": true,
  "message": "AI response generated successfully",
  "data": {
    "reply": "I found a matching open harvest.",
    "intent": "product_search",
    "batches": [
      {
        "_id": "<actual-batch-object-id>",
        "title": "Himsagar Mango",
        "cropName": "Mango",
        "category": "Fruit",
        "image": "<stored-public-image-url>",
        "district": "Rajshahi",
        "harvestDate": "<ISO date>",
        "totalKg": 80,
        "availableKg": 50,
        "pricePerKg": 80,
        "minOrderKg": 5,
        "deliveryCharge": 60,
        "status": "open",
        "farmName": "Green Valley Farm",
        "averageRating": 4.5,
        "totalReviews": 12,
        "soldOut": false
      }
    ]
  }
}
```

For general questions, `intent` is `general_agriculture` and `batches` is empty; greetings return `general_conversation` and platform how-to questions return `platform_help` (both deterministic, no DB/Groq call). `crop_search` returns live crop summaries in `crops`; quantity questions include `totalAvailableKg`; no-match responses include `suggestions`. A product match still returns real batches with a deterministic record-grounded fallback if Groq fails or quotes prices outside the retrieved records. A no-match product response is still `200` with an honest `reply` and an empty array. Errors use the standard envelope: `401` missing/invalid login, `403` wrong account type (admin), `400` invalid request, `429` rate limited, `503` live MongoDB search unavailable, `502` general-answer Groq failure.

```bash
curl -X POST http://localhost:8000/api/v1/ai/chat \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer <logged-in-user-jwt>' \
  -d '{"conversationId":"<uuid>","messages":[{"role":"user","content":"Which harvest batches are open now?"}]}'
```

### Conversation persistence

- `POST /ai/chat` validates the request, generates the reply, persists the exchange under the caller's email, and returns the envelope.
- Conversation persistence is best-effort: if saving fails, the reply is still returned and the next successful send re-upserts the full transcript.
- Saved messages retain `intent` and batch snapshots for assistant replies.
- Listing returns at most 20 newest conversations; ownership is scoped by `userEmail` from the verified token.

### Code map

| File | Role |
|---|---|
| `src/config/groq.config.ts` | Lazy Groq client + model/key from env |
| `src/modules/ai/ai.system-prompt.ts` | Krishi AI system instruction (server-owned) |
| `src/modules/ai/ai.intent.ts` | Deterministic product/general intent and bounded search-criteria extraction |
| `src/modules/ai/ai.validation.ts` | Request validation (roles, lengths, field allow-list) |
| `src/modules/ai/ai.service.ts` | Intent orchestration, structured grounding, safe provider fallback, persistence |
| `src/modules/batches/batches.service.ts` | Validated available-batch search and grouped farm ratings |
| `src/modules/ai/ai.rate-limit.ts` | 20/min/IP limiter for chat |
| `src/modules/ai/ai.controller.ts` / `ai.route.ts` | Envelope responses / routes |

## Stripe Payment Flow and Webhook

Stripe Checkout is the only supported payment provider (ADR-010). There is no SSLCommerz flow.

### Payment flow

1. A signed-in Buyer calls `POST /api/v1/orders`. The server validates the batch, quantity, district, and harvest date, computes `totalAmount`, creates a `pending`/`unpaid` order, and starts a Stripe Checkout Session.
2. The server creates (or reuses) one Stripe payment record per order (`provider: "stripe"`, unique per order). It charges the server-computed total in BDT as integer paisa (`BDT × 100`) using Checkout `price_data`, with `metadata.paymentId`/`orderId`, `client_reference_id`, success/cancel URLs, and idempotency key `krishi-order-<orderId>`.
3. The API returns `{ order, gatewayUrl, sessionId }` (`201`); the frontend redirects the browser to `gatewayUrl`.
4. If the Buyer returns to retry payment (`POST /orders/:id/pay`), the server reuses an existing open Checkout Session URL if available. If the session expired, it finalizes cancellation and returns `409` asking for a new order. Completed/awaiting-confirmation sessions also return `409`.
5. The browser success/cancel redirect is **informational only**. The backend's Stripe webhook and `GET /payments/verify-session` are the confirmation paths.
6. Stripe sends signed events to `POST /api/v1/payments/webhook`. The app verifies the raw-body signature with `STRIPE_WEBHOOK_SECRET` before parsing JSON.
7. The server finalizes the payment/order idempotently. Successful payment/order/stock updates run in a MongoDB transaction:
   - Payment becomes `VALID`; order becomes `confirmed`/`paid`.
   - Stock is decremented only through the single atomic conditional update requiring `status: "open"` and `availableKg >= quantityKg`, with `$inc: { availableKg: -quantityKg }`; stock never becomes negative.
   - If valid payment arrives after stock is gone, the payment stays `VALID` and the order becomes `cancelled`/`refund_pending` for manual follow-up.
   - Amount/currency/order mismatch flags `stripeReviewRequired` / a review reason instead of silently applying an invalid payment.
8. Event IDs are stored on the payment record (`stripeEventIds`), so duplicate or replayed events are ignored. A later real webhook and `verify-session` (which uses a synthetic `verify:<sessionId>` event ID) cannot double-apply.

Handled events:

- `checkout.session.completed` (settles only when Checkout reports paid; unpaid async sessions are not treated as paid)
- `checkout.session.async_payment_succeeded`
- `checkout.session.async_payment_failed` (fails payment/order)
- `checkout.session.expired` (cancels/expires pending checkout)
- `payment_intent.payment_failed` (recorded without failing an open Checkout Session that can be retried)

### Configuration

Set these server-only values in `.env` and restart the API:

```env
STRIPE_SECRET_KEY=sk_test_your_secret_key
STRIPE_WEBHOOK_SECRET=whsec_your_webhook_secret
```

Both must be configured before starting a Stripe checkout. Never prefix them with `NEXT_PUBLIC_`, commit them, or log their values. `.env.example` contains placeholders only. Missing Stripe configuration returns `503` with a safe message.

**BDT merchant caveat:** Stripe lists BDT as a supported presentment currency; amounts are sent as integer paisa. However, **Stripe does not list Bangladesh as a supported merchant-account country.** Use credentials for a business in a Stripe-supported country and confirm BDT is enabled for that account. The application cannot verify account eligibility until real credentials are supplied.

### Local test-mode webhook

1. Configure the Stripe test-mode secret key and start the API.
2. Forward signed events to the raw-body endpoint:

   ```bash
   stripe listen --forward-to localhost:8000/api/v1/payments/webhook
   ```

3. Copy the `whsec_…` value printed by Stripe CLI into the server `.env` as `STRIPE_WEBHOOK_SECRET`, then restart the API.
4. With an authenticated Buyer JWT, create an order and open the returned `gatewayUrl`. Complete Checkout with a Stripe test card such as `4242 4242 4242 4242`; use a future expiry and any CVC.
5. Confirm the CLI reports event delivery and re-read the buyer order/payment. The signed webhook—not the redirect—must set payment/order status and decrement stock exactly once.

### Payment endpoints summary

- `POST /api/v1/orders` — creates order + Checkout Session (`order`, `gatewayUrl`, `sessionId`).
- `POST /api/v1/orders/:id/pay` — re-initiates/reuses Checkout for an own pending order (`gatewayUrl`, `sessionId`).
- `GET /api/v1/payments/verify-session?session_id=...` — buyer-owned server-side verification fallback returning mapped status.
- `GET /api/v1/payments/:paymentId` — buyer-owned payment details.
- `POST /api/v1/payments/webhook` — public signed Stripe webhook.
- `GET /api/v1/operator/payments` and `GET /api/v1/admin/payments` — scoped payment lists with valid revenue totals.

## Error Handling and Security

### Error handling

- `AppError` carries an HTTP status, safe client message, and optional field errors; the central `errorHandler` converts it to the standard error envelope.
- Validation errors return `400` with field-level `errors` where applicable.
- Authentication failures return `401`; role, verification, super-admin, and ownership denials return `403`; missing resources return `404`; state conflicts return `409`.
- Provider failures return safe gateway errors (`502`) without leaking upstream internals; unconfigured Stripe/ImgBB or DB failures return safe `503` messages.
- Unmatched API routes return a `404` envelope; unexpected errors are logged server-side and returned as generic `500` ("Something went wrong on our side.") without stack traces or secrets.
- Better Auth route errors follow Better Auth's own error format.

### Security measures

- **Server-side validation everywhere**: hand-written validators reject unknown/invalid fields and enforce enums, lengths, numeric bounds, canonical districts, and field allow-lists (for example, AI chat rejects client `system` messages and extra fields; reviews accept only `orderId`, `rating`, `comment`).
- **Never trust client money/state**: prices, delivery charges, totals, payment status, roles, stock, and `returnTo`-style redirect decisions are server-recomputed or server-owned. Order creation accepts only batch/quantity/contact/address fields.
- **JWT verification + DB reload**: `verifyToken` verifies JWKS signature/issuer/audience and then reloads role/verification state from `users`; token claims are advisory. This means role changes and verification revocation take effect on API access without waiting for JWT expiry.
- **Registration hardening**: only Buyer/Operator self-registration — an explicit `admin`/unsupported role is rejected (`400`), never coerced; admin only via `SUPER_ADMIN_EMAIL`; `isVerified` starts false; operator requires `farmName`. A `user.update.before` hook rejects any profile update carrying `role`, so roles can be changed only through the super-admin endpoint (KH-AUD-01).
- **Ownership scoping**: buyer/operator queries are filtered by token email (`buyerEmail`/`operatorEmail`), with ownership re-checked in services. Reviews/orders/conversations return `404` or `403` for non-owned resources as appropriate.
- **Payment integrity**: raw-body Stripe signature verification, event-id idempotency, Stripe session/payment/order/amount/currency matching, atomic conditional stock decrement, and MongoDB transactions for successful settlement.
- **Uploads**: multer memory storage (files never touch disk), MIME type allow-list (JPEG/PNG/WEBP), 5 MB max, server-side ImgBB key, no client key exposure. Upload failures return safe `400`/`502` envelopes.
- **Secrets**: Better Auth, MongoDB, Google OAuth, Stripe, ImgBB, and Groq values exist only in server environment variables. Logs print configuration booleans/model names, not keys. `.env` is git-ignored.
- **CORS/CSRF posture**: CORS allows only the configured `CLIENT_URL` with credentials; Better Auth uses same-origin cookies in production via the frontend rewrite; state-changing API routes require Bearer JWTs, and the Stripe webhook requires a valid signature.
- **Rate limiting**: `POST /api/v1/ai/chat` is limited to 20 requests/min/IP with standard rate-limit headers and an envelope `429` response.
- **Startup safety**: Mongo/index readiness failure stops local startup and returns `503` on Vercel rather than serving requests against an unprepared database.

## Scripts

Defined in `package.json`:

| Command | Command line | Notes |
|---|---|---|
| `npm run dev` | `tsx watch src/server.ts` | Local development server; listens on `PORT` (default from `.env`, example `8000`). |
| `npm run build` | `tsc -p tsconfig.json` | **Current caveat:** `tsconfig.json` has `"noEmit": true`, so this type-checks but does not emit `dist/`. |
| `npm run start` | `node dist/server.js` | Expects emitted output in `dist/`; not produced under the current `noEmit` config. Use `npm run dev` locally and the Vercel entry in production. |
| `npm run typecheck` | `tsc --noEmit` | Type-check only. |
| `npm test` | `tsx --test ...` | Runs ten test files (79 tests) covering Stripe helpers, review/wishlist/notification validation, AI intent/service behavior, AI batch search filters, batch stock-update planning, registration role policy, and index definitions. |

There is no backend lint script configured. Run `npm run typecheck` and `npm test` before considering a change complete.

## Deployment

### Vercel configuration

`vercel.json` configures the serverless entry:

```json
{
  "builds": [{ "src": "api/index.ts", "use": "@vercel/node" }],
  "routes": [{ "src": "/api/(.*)", "dest": "api/index.ts" }]
}
```

`api/index.ts`:

- Imports the Express app from `src/app.ts`.
- Caches a readiness promise per cold start that connects to MongoDB and runs `ensureIndexes()`.
- On readiness failure, returns `503` with `{ success: false, message: "Service initialization failed. Try again shortly." }` and clears the cached promise so a later invocation can retry.
- On success, delegates the request to the Express app.

Because `api/index.ts` is the production entry, the `npm run build`/`npm start` `noEmit` caveat does not block Vercel deployment. Do not deploy with `npm start` unless the TypeScript build config is changed to emit output.

### Production environment checklist

Set these values in the Vercel project for the backend (placeholders shown; never commit real values):

```env
CLIENT_URL=https://krishihaat-lemon.vercel.app
BETTER_AUTH_URL=https://krishihaat-lemon.vercel.app
BETTER_AUTH_SECRET=<stable-server-secret>
GOOGLE_OAUTH_CLIENT_ID=<google-client-id>
GOOGLE_OAUTH_CLIENT_SECRET=<google-client-secret>
SUPER_ADMIN_EMAIL=<super-admin-email>
MONGODB_URER_NAME=<mongodb-username>
MONGODB_URER_PASSWORD=<mongodb-password>
STRIPE_SECRET_KEY=<stripe-secret-key>
STRIPE_WEBHOOK_SECRET=<stripe-webhook-secret>
IMGBB_API_KEY=<imgbb-api-key>
GROQ_API_KEY=<groq-api-key>
GROQ_MODEL=openai/gpt-oss-120b
```

Deployment notes:

1. Per ADR-014, production `BETTER_AUTH_URL` and `CLIENT_URL` must both be the **frontend** HTTPS origin (`https://krishihaat-lemon.vercel.app`), and `NEXT_PUBLIC_BETTER_AUTH_URL` on the frontend must match. The backend origin is configured on the frontend as `API_PROXY_TARGET` and `API_ORIGIN` (`https://krishi-haat-server-tau.vercel.app`).
2. Register the production Google callback URI `https://krishihaat-lemon.vercel.app/api/v1/auth/callback/google` in Google Cloud Console. Keep the localhost callback registered for development.
3. Configure the Stripe webhook endpoint in the Stripe Dashboard to point to `https://krishi-haat-server-tau.vercel.app/api/v1/payments/webhook` (the direct backend origin) and store its signing secret as `STRIPE_WEBHOOK_SECRET`.
4. Ensure MongoDB network access allows Vercel and that the configured MongoDB user can read/write the `KrishiHaat` database and create the required indexes. If an incompatible existing index or duplicate data blocks index creation, the API returns `503` until the database is corrected; the server never drops or renames indexes automatically.
5. Redeploy after changing environment variables. Keep `BETTER_AUTH_SECRET` stable across deployments so existing sessions remain valid.

## Known Limitations and Not Implemented

- **`npm run build` does not emit `dist/`** under the current `noEmit: true` TypeScript config; `npm start` therefore expects output that is not currently produced. Local development uses `npm run dev`; production uses the Vercel `api/index.ts` entry.
- **No automated Stripe refund execution.** When stock is unavailable after a valid payment or an operator cancels a batch with confirmed orders, the order is marked `cancelled`/`refund_pending` for manual follow-up. There is no refund API or automatic refund call in this repository.
- **Stripe merchant-country limitation.** BDT is supported as a presentment currency, but Stripe does not list Bangladesh as a supported merchant-account country; a Stripe-supported-country account with BDT enabled is required.
- **No additional payment providers.** Stripe Checkout is the only payment provider (ADR-010); SSLCommerz is not implemented.
- **No self-registration for admins.** Admin access is env-derived via `SUPER_ADMIN_EMAIL`; only the super admin can change roles.
- **Index management is non-destructive.** The server creates missing indexes but never drops or renames incompatible existing indexes; database operators must resolve conflicts manually.
- **Backend docs folder is empty.** Project-level requirements/architecture/design docs live in the sibling frontend repository under `docs/`.
- **MongoDB host and database name are hardcoded.** `src/config/db.ts` builds the Atlas URI from `MONGODB_URER_NAME`/`MONGODB_URER_PASSWORD` but the shard hostnames and database name (`KrishiHaat`) are literals with no env override (audit KH-AUD-10). Until that is made environment-driven, there is no isolated local/staging database topology: any run of this code targets the configured Atlas cluster, and payment finalization additionally requires a replica set (transactions). Do not run dev/test workloads against a production database.

## Related Frontend Repository

- **Frontend:** [https://github.com/atikhasananik/KrishiHaat](https://github.com/atikhasananik/KrishiHaat) — local sibling directory `../krishihaat/`.
- **Frontend README:** setup, environment variables, Better Auth/Google sign-in flow, dashboard features, Krishi AI chat UI, and deployment.
- **Project documentation:** see `../krishihaat/docs/PROJECT-CONTEXT.md` and `../krishihaat/docs/decisions/` (including ADR-002 native MongoDB driver, ADR-003 Better Auth + JWT, ADR-005 env super admin, ADR-007 AI chat persistence, ADR-014 same-origin OAuth/API proxy, ADR-015 ratings and reviews, ADR-016 notifications, ADR-017 wishlist collection, and ADR-018 internationalization). Security audit findings and remediations (KH-AUD-01 role escalation, KH-AUD-02 batch stock race) are recorded in `../krishihaat/docs/QA-SECURITY-AUDIT.md`.
