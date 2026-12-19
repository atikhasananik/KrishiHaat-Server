import Groq from "groq-sdk";

/**
 * Groq client (server-only). The API key is read from GROQ_API_KEY and is
 * never exposed to the frontend. Read lazily — like the ImgBB key — so the
 * server still boots (and reports "NOT configured") when the key is absent
 * instead of failing at import time. GROQ_MODEL overrides the default model.
 */
const DEFAULT_MODEL = "llama-3.3-70b-versatile";

let client: Groq | undefined;

function apiKey(): string | undefined {
  return process.env.GROQ_API_KEY?.trim() || undefined;
}

export function getGroqModel(): string {
  return process.env.GROQ_MODEL?.trim() || DEFAULT_MODEL;
}

/** Safe to log: boolean only, never the key itself. */
export function isGroqConfigured(): boolean {
  return Boolean(apiKey());
}

/** Reusable singleton client, or null when GROQ_API_KEY is not configured. */
export function getGroqClient(): Groq | null {
  const key = apiKey();
  if (!key) return null;
  client ??= new Groq({ apiKey: key });
  return client;
}
