# KrishiHaat Server

Express 5 + TypeScript API for KrishiHaat (farm-to-home harvest pre-order marketplace). Mounted at `/api/v1`; Better Auth at `/api/v1/auth`.

```bash
npm install
cp .env.example .env   # then fill in real values
npm run dev            # tsx watch src/server.ts (default PORT=8000)
npm run typecheck
```

## Krishi AI chatbot (Groq)

**What it does:** Krishi AI answers farming questions in English or Bangla and searches live KrishiHaat inventory for marketplace requests. A deterministic server parser recognizes stored product names, existing categories, canonical districts, price bounds, and a requested current month; Bengali product names match only when they exist in batch data. Search results must be `status: "open"` with `availableKg > 0`, and are capped at five. The assistant does not search users, orders, or payments.

**How it uses Groq:** the browser never calls Groq. For marketplace questions the AI service searches through the existing batch service first, then sends Groq only a compact JSON context of those matches. The API returns `{reply, intent, batches}`; `batches` contains only public card fields and can be rendered as linked batch cards. Matching batch snapshots are saved with assistant messages in `ai_conversations` so saved conversations retain their cards; the UI warns that inventory can change and links to the live batch page. A successful no-match search returns a deterministic honest response without calling Groq. If MongoDB search fails, the endpoint returns 503 and does not ask Groq to guess. If Groq fails after a successful product search, real cards remain available with a deterministic fallback reply; a general farming question still returns a friendly 502.

**Configure:**

```bash
# in server .env (never commit real values, never prefix with NEXT_PUBLIC_)
GROQ_API_KEY=your_groq_api_key
GROQ_MODEL=openai/gpt-oss-120b   # optional; this is the built-in default
```

Restart the server after changing `.env`. On startup the server logs whether Groq is configured (boolean + model only, never the key). Without a key the chat endpoint returns a friendly `502` and the rest of the API is unaffected.

**Endpoint:** `POST /api/v1/ai/chat` — **login required** (Buyer/Operator JWT, owner decision ADR-007; guests 401, admins 403), rate-limited to 20 requests/min/IP. Saved-history endpoints: `GET /ai/conversations`, `GET /ai/conversations/:id`, `DELETE /ai/conversations/:id` (own conversations only).

Request (recent client history is capped at 20 messages):

```json
{ "conversationId": "<client-generated-uuid>", "messages": [ { "role": "user", "content": "ধান চাষের জন্য কোন মাটি ভালো?" } ] }
```

Successful marketplace response:

```json
{
  "success": true,
  "message": "AI response generated successfully",
  "data": {
    "reply": "I found a matching open harvest.",
    "intent": "product_search",
    "batches": [{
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
    }]
  }
}
```

For general questions, `intent` is `general_agriculture` and `batches` is empty. A no-match product response is still `200` with an honest `reply` and an empty array. Errors use the standard envelope: `401` missing/invalid login, `403` wrong account type (admin), `400` invalid request, `429` rate limited, `503` live MongoDB search unavailable, `502` general-answer Groq failure. Provider/database internals and secrets are not returned.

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
| `src/modules/ai/ai.intent.ts` | Deterministic product/general intent and bounded search-criteria extraction |
| `src/modules/ai/ai.validation.ts` | Request validation (roles, lengths, field allow-list) |
| `src/modules/ai/ai.service.ts` | Intent orchestration, structured grounding, safe provider fallback, persistence |
| `src/modules/batches/batches.service.ts` | Validated available-batch search and grouped farm ratings |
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
