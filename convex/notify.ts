import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { daysBetween, today } from "./lib/dates";
import { signedHeaders } from "./lib/hmac";

const MAX_ATTEMPTS = 5;
const kind = v.union(v.literal("request_notification"), v.literal("overdue_reminder"));

/** 30s, 1m, 2m, 4m between attempts. */
function backoffMs(attempt: number): number {
  return 30_000 * 2 ** (attempt - 1);
}

// ---------------------------------------------------------------------------
// Payloads: only the fields n8n needs to send one message (data minimisation).
// No ids of other users, no descriptions, no addresses.
// ---------------------------------------------------------------------------

type Recipient = { role: "owner" | "borrower"; firstName: string; email: string };

function recipientsFor(
  status: Doc<"loans">["status"],
  owner: Doc<"users">,
  borrower: Doc<"users">,
): Recipient[] {
  const o: Recipient = { role: "owner", firstName: owner.firstName, email: owner.email };
  const b: Recipient = { role: "borrower", firstName: borrower.firstName, email: borrower.email };
  switch (status) {
    case "requested":
      return [o];
    case "approved":
    case "declined":
    case "returned":
      return [b];
    case "cancelled":
      // Cancelled by the borrower or because the listing was removed: tell both.
      return [o, b];
    default:
      throw new Error(`Unknown loan status: ${String(status)}`);
  }
}

export const buildPayload = internalQuery({
  args: { loanId: v.id("loans"), idempotencyKey: v.string() },
  handler: async (ctx, { loanId, idempotencyKey }) => {
    const loan = await ctx.db.get(loanId);
    if (!loan) return null;
    const [tool, owner, borrower] = await Promise.all([
      ctx.db.get(loan.toolId),
      ctx.db.get(loan.ownerId),
      ctx.db.get(loan.borrowerId),
    ]);
    if (!owner || !borrower) return null;
    // The key records which status change this message is about, even if the
    // loan has moved on by the time a retry runs.
    const event = idempotencyKey.split(":")[1] as Doc<"loans">["status"];
    return {
      idempotencyKey,
      loanId,
      event,
      toolName: tool?.name ?? "a tool",
      startDate: loan.startDate,
      endDate: loan.endDate,
      recipients: recipientsFor(event, owner, borrower),
    };
  },
});

export const eventByKey = internalQuery({
  args: { idempotencyKey: v.string() },
  handler: async (ctx, { idempotencyKey }) =>
    await ctx.db
      .query("automationEvents")
      .withIndex("by_key", (q) => q.eq("idempotencyKey", idempotencyKey))
      .unique(),
});

/**
 * Upserts the event row for one delivery attempt. Never downgrades a "sent"
 * row (n8n's write-back can arrive before this runs).
 */
export const recordAttempt = internalMutation({
  args: {
    idempotencyKey: v.string(),
    loanId: v.id("loans"),
    kind,
    status: v.union(v.literal("pending"), v.literal("failed")),
    attempt: v.number(),
    detail: v.string(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_key", (q) => q.eq("idempotencyKey", args.idempotencyKey))
      .unique();
    if (existing) {
      if (existing.status === "sent") return;
      await ctx.db.patch(existing._id, {
        status: args.status,
        attempts: Math.max(existing.attempts, args.attempt),
        detail: args.detail,
        updatedAt: Date.now(),
      });
      return;
    }
    await ctx.db.insert("automationEvents", {
      idempotencyKey: args.idempotencyKey,
      loanId: args.loanId,
      kind: args.kind,
      status: args.status,
      attempts: args.attempt,
      detail: args.detail,
      updatedAt: Date.now(),
    });
  },
});

/**
 * Sends a signed loan event to the n8n request-notification webhook.
 * On failure, reschedules itself with exponential backoff up to MAX_ATTEMPTS,
 * then marks the event "failed" so admins can see it.
 */
export const send = internalAction({
  args: { loanId: v.id("loans"), idempotencyKey: v.string(), attempt: v.number() },
  handler: async (ctx, { loanId, idempotencyKey, attempt }) => {
    const prior = await ctx.runQuery(internal.notify.eventByKey, { idempotencyKey });
    if (prior?.status === "sent") return; // already delivered: retries are no-ops

    const payload = await ctx.runQuery(internal.notify.buildPayload, { loanId, idempotencyKey });
    if (!payload) return; // loan was deleted in the meantime

    const url = process.env.N8N_WEBHOOK_URL;
    const secret = process.env.N8N_WEBHOOK_SECRET;
    const record = (status: "pending" | "failed", detail: string) =>
      ctx.runMutation(internal.notify.recordAttempt, {
        idempotencyKey,
        loanId,
        kind: "request_notification",
        status,
        attempt,
        detail,
      });

    if (!url || !secret) {
      await record("failed", "N8N_WEBHOOK_URL or N8N_WEBHOOK_SECRET is not set.");
      return;
    }

    const body = JSON.stringify(payload);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await signedHeaders(secret, body)) },
        body,
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`n8n responded ${res.status}`);
      await record("pending", "Accepted by n8n; waiting for delivery confirmation.");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const final = attempt >= MAX_ATTEMPTS;
      await record(final ? "failed" : "pending", `Attempt ${attempt} failed: ${message}`);
      if (!final) {
        await ctx.scheduler.runAfter(backoffMs(attempt), internal.notify.send, {
          loanId,
          idempotencyKey,
          attempt: attempt + 1,
        });
      }
    } finally {
      clearTimeout(timer);
    }
  },
});

// ---------------------------------------------------------------------------
// Called from convex/http.ts after the n8n signature has been verified.
// ---------------------------------------------------------------------------

/** Overdue loans that haven't had today's reminder confirmed yet. */
export const overdueLoans = internalQuery({
  args: {},
  handler: async (ctx) => {
    const t = today();
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_status_end", (q) => q.eq("status", "approved").lt("endDate", t))
      .collect();

    const out: Array<{
      idempotencyKey: string;
      loanId: Id<"loans">;
      toolName: string;
      endDate: string;
      daysOverdue: number;
      borrower: { firstName: string; email: string };
    }> = [];
    for (const loan of loans) {
      const idempotencyKey = `${loan._id}:overdue:${t}`;
      const existing = await ctx.db
        .query("automationEvents")
        .withIndex("by_key", (q) => q.eq("idempotencyKey", idempotencyKey))
        .unique();
      if (existing?.status === "sent") continue;

      const [tool, borrower] = await Promise.all([ctx.db.get(loan.toolId), ctx.db.get(loan.borrowerId)]);
      if (!borrower) continue;
      out.push({
        idempotencyKey,
        loanId: loan._id,
        toolName: tool?.name ?? "a tool",
        endDate: loan.endDate,
        daysOverdue: daysBetween(loan.endDate, t),
        borrower: { firstName: borrower.firstName, email: borrower.email },
      });
    }
    return out;
  },
});

/**
 * Idempotent write-back from n8n. The same idempotencyKey always maps to one
 * row; a repeated "sent" is reported as a duplicate and changes nothing.
 */
export const recordCallback = internalMutation({
  args: {
    idempotencyKey: v.string(),
    loanId: v.string(),
    kind,
    status: v.union(v.literal("sent"), v.literal("failed")),
    detail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const loanId = ctx.db.normalizeId("loans", args.loanId);
    if (!loanId || !(await ctx.db.get(loanId))) return { ok: false as const, reason: "unknown loan" };
    if (!args.idempotencyKey.startsWith(`${loanId}:`)) {
      return { ok: false as const, reason: "key does not match loan" };
    }

    const detail = args.detail?.slice(0, 300);
    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_key", (q) => q.eq("idempotencyKey", args.idempotencyKey))
      .unique();

    if (existing) {
      if (existing.status === "sent") return { ok: true as const, duplicate: true };
      await ctx.db.patch(existing._id, {
        status: args.status,
        attempts: existing.attempts + (args.status === "failed" ? 1 : 0),
        detail,
        updatedAt: Date.now(),
      });
      return { ok: true as const, duplicate: false };
    }

    await ctx.db.insert("automationEvents", {
      idempotencyKey: args.idempotencyKey,
      loanId,
      kind: args.kind,
      status: args.status,
      attempts: 1,
      detail,
      updatedAt: Date.now(),
    });
    return { ok: true as const, duplicate: false };
  },
});

/** Records a failed n8n execution once, keyed by execution id. */
export const recordWorkflowError = internalMutation({
  args: {
    executionId: v.string(),
    workflow: v.string(),
    node: v.optional(v.string()),
    message: v.string(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("automationErrors")
      .withIndex("by_execution", (q) => q.eq("executionId", args.executionId))
      .unique();
    if (existing) return { ok: true, duplicate: true };
    await ctx.db.insert("automationErrors", {
      executionId: args.executionId.slice(0, 100),
      workflow: args.workflow.slice(0, 100),
      node: args.node?.slice(0, 100),
      message: args.message.slice(0, 500),
      createdAt: Date.now(),
    });
    return { ok: true, duplicate: false };
  },
});
