# KrishiHaat Server

Express 5 + TypeScript API for KrishiHaat (farm-to-home harvest pre-order marketplace). Mounted at `/api/v1`; Better Auth at `/api/v1/auth`.

```bash
npm install
cp .env.example .env   # then fill in real values
npm run dev            # tsx watch src/server.ts (default PORT=8000)
npm run typecheck
```

## Krishi AI chatbot (Groq)

**What it does:** Krishi AI is KrishiHaat's agricultural assistant. It answers farming questions (crops, soil, irrigation, fertilizer, pest management) in English or Bangla, explains how harvest pre-ordering works, and — for marketplace questions — recommends from the **live open batches** in MongoDB (crop, district, harvest date, price/kg, available kg). It never invents batches, prices, or farmer details, and it has no access to user accounts, orders, or payments.

**How it uses Groq:** the browser never calls Groq. The frontend POSTs conversation history to this server; the `modules/ai` service adds the server-owned Krishi AI system prompt plus a compact live-batches context (soonest-harvest open batches, capped at 12), then calls the Groq chat API via the official `groq-sdk`. Conversations are **saved to MongoDB** (`ai_conversations`, one document per conversation scoped by the owner's email — login required, ADR-007); the client also resends recent history (last 20 messages) with each request for context.

**Configure:**

```bash
# in server .env (never commit real values, never prefix with NEXT_PUBLIC_)
GROQ_API_KEY=your_groq_api_key
GROQ_MODEL=openai/gpt-oss-120b   # optional; this is the built-in default
```

Restart the server after changing `.env`. On startup the server logs whether Groq is configured (boolean + model only, never the key). Without a key the chat endpoint returns a friendly `502` and the rest of the API is unaffected.

**Endpoint:** `POST /api/v1/ai/chat` — **login required** (Buyer/Operator JWT, owner decision ADR-007; guests 401, admins 403), rate-limited to 20 requests/min/IP. Saved-history endpoints: `GET /ai/conversations`, `GET /ai/conversations/:id`, `DELETE /ai/conversations/:id` (own conversations only).

Request:

```json
{ "conversationId": "<client-generated-uuid>", "messages": [ { "role": "user", "content": "ধান চাষের জন্য কোন মাটি ভালো?" } ] }
```

Successful response:

```json
{ "success": true, "message": "AI response generated successfully", "data": { "reply": "..." } }
```

Errors use the standard envelope: `401` missing/invalid login, `403` wrong account type (admin), `400` invalid request (empty/oversized messages, a `system` role, unknown fields), `429` rate limited, `502` AI busy/unconfigured/provider failure (friendly message, no internals leaked).

```bash
curl -X POST http://localhost:8000/api/v1/ai/chat \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer <logged-in-user-jwt>' \
  -d '{"conversationId":"<uuid>","messages":[{"role":"user","content":"Which harvest batches are open now?"}]}'
```

**Code map:**

| File | Role |
|---|---|
| `src/config/groq.config.ts` | Lazy Groq client + model/key from env |
| `src/modules/ai/ai.system-prompt.ts` | Krishi AI system instruction |
| `src/modules/ai/ai.validation.ts` | Request validation (roles, lengths, field allow-list) |
| `src/modules/ai/ai.service.ts` | Live-batch grounding + Groq call + error mapping |
| `src/modules/ai/ai.controller.ts` / `ai.route.ts` | Envelope response / route + rate limiter |

## Ratings and Reviews

The ADR-015 extension lets a buyer leave one immutable review for their own
successfully paid and delivered order. `POST /api/v1/reviews` accepts only
`orderId`, `rating` (integer 1–5), and a trimmed `comment` (10–500 characters).
The service derives the buyer, batch, and farm/operator from the authenticated
identity and saved order; a unique `reviews.orderId` index prevents duplicate
reviews, including concurrent submissions.

Public batch responses include farm-wide `averageRating` and `totalReviews`.
`GET /api/v1/reviews/batch/:batchId?page=1&limit=5` returns newest verified
reviews with a minimized buyer name (first name + last initial), rating,
comment, and date; buyer emails and full names are not public. Rating
aggregation groups by `operatorEmail` and is performed for the page's distinct
farms, rather than querying once per batch.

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

## Stripe Checkout

Stripe Checkout is the only supported payment provider. Creating an order starts a hosted Stripe Checkout Session; the existing frontend redirects to the returned `gatewayUrl`.

Stripe Checkout charges the server-computed order total in BDT. Stripe lists BDT as a supported presentment currency; amounts are sent as integer paisa (BDT × 100). **Stripe does not list Bangladesh as a supported merchant-account country.** Use credentials for a business in a Stripe-supported country and confirm BDT is enabled for that account. The application cannot verify account eligibility until real credentials are supplied.

### Configuration

Set these server-only values in `.env` and restart the API:

```env
STRIPE_SECRET_KEY=sk_test_your_secret_key
STRIPE_WEBHOOK_SECRET=whsec_your_webhook_secret
```

Both must be configured before starting a Stripe checkout. Never prefix them with `NEXT_PUBLIC_`, commit them, or log their values. `.env.example` contains placeholders only.

### Endpoints

- `POST /api/v1/orders` — creates the order and Checkout Session. The response includes `order`, `gatewayUrl`, and `sessionId`.
- `POST /api/v1/orders/:id/pay` — re-initiates hosted checkout for the authenticated buyer's pending order; an open session is reused.
- `GET /api/v1/payments/:paymentId` — authenticated, buyer-owned payment details.
- `POST /api/v1/payments/webhook` — public to Stripe, protected by raw-body `Stripe-Signature` verification.

The browser success/cancel redirect is informational only. A matching, paid Checkout Session event is the only Stripe confirmation path. The webhook listens for `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, and `payment_intent.payment_failed`. A failed PaymentIntent can be retried within Checkout, so that event is recorded without failing the order; async failure or expiration fails the order. Webhook event IDs are persisted, and successful payment/order/stock updates run in a MongoDB transaction. If valid payment arrives after stock is gone, the payment stays `VALID` and the order becomes `cancelled`/`refund_pending`.

### Local test-mode webhook

1. Configure Stripe test-mode secret and start the API.
2. Forward signed events to the raw-body endpoint:

   ```bash
   stripe listen --forward-to localhost:8000/api/v1/payments/webhook
   ```

3. Copy the `whsec_…` value printed by Stripe CLI into the server `.env` as `STRIPE_WEBHOOK_SECRET`, then restart the API.
4. With an authenticated buyer JWT, create an order and open the returned `gatewayUrl`. Complete Checkout with a Stripe test card such as `4242 4242 4242 4242`; use a future expiry and any CVC.
5. Confirm the CLI reports the event delivery and re-read the buyer order/payment. The signed webhook—not the redirect—must set payment/order status and decrement stock exactly once.

Run local automated checks with `npm test`, `npm run typecheck`, and `npm run build`. A real Stripe sandbox flow still requires the owner's test credentials and a reachable local webhook listener.
