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
