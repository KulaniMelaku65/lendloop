// HMAC-SHA256 signing shared by outbound webhooks (Convex -> n8n) and inbound
// callbacks (n8n -> Convex). Uses Web Crypto, available in the default Convex runtime.
//
// Signed message: `${timestamp}.${rawBody}` (rawBody is "" for GET requests).
// Headers: X-LendLoop-Timestamp (ms since epoch), X-LendLoop-Signature (hex).

export const TIMESTAMP_HEADER = "X-LendLoop-Timestamp";
export const SIGNATURE_HEADER = "X-LendLoop-Signature";
const MAX_SKEW_MS = 5 * 60 * 1000;

export async function hmacHex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Constant-time string comparison so the check doesn't leak how many characters matched. */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function signedHeaders(secret: string, rawBody: string): Promise<Record<string, string>> {
  const ts = String(Date.now());
  return {
    [TIMESTAMP_HEADER]: ts,
    [SIGNATURE_HEADER]: await hmacHex(secret, `${ts}.${rawBody}`),
  };
}

/**
 * Verifies an inbound request. Rejects missing/invalid signatures and timestamps
 * outside a 5-minute window (replay protection; duplicates inside the window are
 * absorbed by idempotency keys).
 */
export async function verifySignature(
  secret: string | undefined,
  timestamp: string | null,
  signature: string | null,
  rawBody: string,
): Promise<boolean> {
  if (!secret || !timestamp || !signature) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > MAX_SKEW_MS) return false;
  const expected = await hmacHex(secret, `${timestamp}.${rawBody}`);
  return safeEqual(expected, signature.toLowerCase());
}
