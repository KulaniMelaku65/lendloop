#!/usr/bin/env node
// Prints the LendLoop signature headers for a body, for testing endpoints with curl.
// Usage: node scripts/sign-request.mjs <secret> '<raw JSON body or empty string>'
import { createHmac } from "node:crypto";

const [secret, body = ""] = process.argv.slice(2);
if (!secret) {
  console.error("Usage: node scripts/sign-request.mjs <secret> '<raw body>'");
  process.exit(1);
}
const ts = String(Date.now());
const sig = createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");
console.log(`-H "X-LendLoop-Timestamp: ${ts}" -H "X-LendLoop-Signature: ${sig}"`);
