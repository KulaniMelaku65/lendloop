import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, verifySignature } from "./lib/hmac";

// Endpoints n8n calls. Every request must be signed with N8N_CALLBACK_SECRET
// (a different secret from the one Convex uses to sign outbound webhooks).

const http = httpRouter();

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function readVerified(req: Request): Promise<{ ok: true; raw: string } | { ok: false }> {
  const raw = req.method === "GET" ? "" : await req.text();
  const ok = await verifySignature(
    process.env.N8N_CALLBACK_SECRET,
    req.headers.get(TIMESTAMP_HEADER),
    req.headers.get(SIGNATURE_HEADER),
    raw,
  );
  return ok ? { ok: true, raw } : { ok: false };
}

function parseObject(raw: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

const str = (x: unknown, max = 200): string | null =>
  typeof x === "string" && x.length > 0 && x.length <= max ? x : null;

/** Daily reminder workflow: list overdue loans still needing today's reminder. */
http.route({
  path: "/n8n/overdue-loans",
  method: "GET",
  handler: httpAction(async (ctx, req) => {
    const verified = await readVerified(req);
    if (!verified.ok) return json({ error: "invalid signature" }, 401);
    const loans = await ctx.runQuery(internal.notify.overdueLoans, {});
    return json({ loans });
  }),
});

/** Write-back after n8n sent (or failed to send) a notification or reminder. */
http.route({
  path: "/n8n/automation-log",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    const verified = await readVerified(req);
    if (!verified.ok) return json({ error: "invalid signature" }, 401);

    const body = parseObject(verified.raw);
    const idempotencyKey = str(body?.idempotencyKey);
    const loanId = str(body?.loanId, 64);
    const kind = body?.kind;
    const status = body?.status;
    const detail = typeof body?.detail === "string" ? body.detail : undefined;
    if (
      !idempotencyKey ||
      !loanId ||
      (kind !== "request_notification" && kind !== "overdue_reminder") ||
      (status !== "sent" && status !== "failed")
    ) {
      return json({ error: "invalid payload" }, 400);
    }

    const result = await ctx.runMutation(internal.notify.recordCallback, {
      idempotencyKey,
      loanId,
      kind,
      status,
      detail,
    });
    return json(result, result.ok ? 200 : 404);
  }),
});

/** Error workflow: record a failed execution so it's visible on the admin page. */
http.route({
  path: "/n8n/workflow-error",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    const verified = await readVerified(req);
    if (!verified.ok) return json({ error: "invalid signature" }, 401);

    const body = parseObject(verified.raw);
    const executionId = str(body?.executionId, 100);
    const workflow = str(body?.workflow, 100);
    const message = str(body?.message, 2000);
    const node = str(body?.node, 100) ?? undefined;
    if (!executionId || !workflow || !message) return json({ error: "invalid payload" }, 400);

    const result = await ctx.runMutation(internal.notify.recordWorkflowError, {
      executionId,
      workflow,
      node,
      message,
    });
    return json(result);
  }),
});

export default http;
