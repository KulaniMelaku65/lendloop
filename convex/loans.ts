import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { requireUser } from "./lib/auth";
import { overlaps, today, validateRange } from "./lib/dates";

type LoanStatus = Doc<"loans">["status"];

/** Changes status, bumps the version and queues a signed notification to n8n. */
async function setStatus(
  ctx: MutationCtx,
  loan: Doc<"loans">,
  status: LoanStatus,
  extra: Partial<Doc<"loans">> = {},
) {
  const statusVersion = loan.statusVersion + 1;
  await ctx.db.patch(loan._id, { ...extra, status, statusVersion });
  await ctx.scheduler.runAfter(0, internal.notify.send, {
    loanId: loan._id,
    idempotencyKey: `${loan._id}:${status}:${statusVersion}`,
    attempt: 1,
  });
}

async function hasApprovedOverlap(
  ctx: QueryCtx,
  toolId: Id<"tools">,
  startDate: string,
  endDate: string,
  excludeLoanId?: Id<"loans">,
): Promise<boolean> {
  const loans = await ctx.db
    .query("loans")
    .withIndex("by_tool", (q) => q.eq("toolId", toolId))
    .collect();
  return loans.some(
    (l) =>
      l._id !== excludeLoanId &&
      l.status === "approved" &&
      overlaps(l.startDate, l.endDate, startDate, endDate),
  );
}

/** Last few automation events for a loan, for the "reminder sent 2 days ago" view. */
async function activityFor(ctx: QueryCtx, loanId: Id<"loans">) {
  const events = await ctx.db
    .query("automationEvents")
    .withIndex("by_loan", (q) => q.eq("loanId", loanId))
    .order("desc")
    .take(5);
  return events.map((e) => ({ kind: e.kind, status: e.status, at: e.updatedAt, attempts: e.attempts }));
}

function isOverdue(loan: Doc<"loans">): boolean {
  return loan.status === "approved" && loan.endDate < today();
}

export const request = mutation({
  args: { toolId: v.id("tools"), startDate: v.string(), endDate: v.string() },
  handler: async (ctx, { toolId, startDate, endDate }) => {
    const me = await requireUser(ctx);
    validateRange(startDate, endDate);

    const tool = await ctx.db.get(toolId);
    if (!tool) throw new ConvexError("Tool not found.");
    if (tool.ownerId === me._id) throw new ConvexError("You can't borrow your own tool.");
    if (await hasApprovedOverlap(ctx, toolId, startDate, endDate)) {
      throw new ConvexError("That tool is already lent out for some of those dates.");
    }

    const mine = await ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", me._id))
      .collect();
    const duplicate = mine.some(
      (l) =>
        l.toolId === toolId &&
        l.status === "requested" &&
        overlaps(l.startDate, l.endDate, startDate, endDate),
    );
    if (duplicate) throw new ConvexError("You already have a pending request for those dates.");

    const loanId = await ctx.db.insert("loans", {
      toolId,
      ownerId: tool.ownerId,
      borrowerId: me._id,
      startDate,
      endDate,
      status: "requested",
      statusVersion: 1,
    });
    await ctx.scheduler.runAfter(0, internal.notify.send, {
      loanId,
      idempotencyKey: `${loanId}:requested:1`,
      attempt: 1,
    });
    return loanId;
  },
});

/** Tool owner approves or declines. Approving declines other overlapping pending requests. */
export const decide = mutation({
  args: { loanId: v.id("loans"), approve: v.boolean() },
  handler: async (ctx, { loanId, approve }) => {
    const me = await requireUser(ctx);
    const loan = await ctx.db.get(loanId);
    if (!loan) throw new ConvexError("Request not found.");
    if (loan.ownerId !== me._id) throw new ConvexError("Only the tool's owner can decide on this request.");
    if (loan.status !== "requested") throw new ConvexError("This request has already been handled.");

    if (!approve) {
      await setStatus(ctx, loan, "declined");
      return;
    }
    if (await hasApprovedOverlap(ctx, loan.toolId, loan.startDate, loan.endDate, loan._id)) {
      throw new ConvexError("You've already approved another loan for overlapping dates.");
    }
    await setStatus(ctx, loan, "approved");

    const others = await ctx.db
      .query("loans")
      .withIndex("by_tool", (q) => q.eq("toolId", loan.toolId))
      .collect();
    for (const other of others) {
      if (
        other._id !== loan._id &&
        other.status === "requested" &&
        overlaps(other.startDate, other.endDate, loan.startDate, loan.endDate)
      ) {
        await setStatus(ctx, other, "declined");
      }
    }
  },
});

/** Borrower withdraws a request that hasn't been decided yet. */
export const cancel = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await ctx.db.get(loanId);
    if (!loan) throw new ConvexError("Request not found.");
    if (loan.borrowerId !== me._id) throw new ConvexError("You can only cancel your own requests.");
    if (loan.status !== "requested") throw new ConvexError("Only pending requests can be cancelled.");
    await setStatus(ctx, loan, "cancelled");
  },
});

/** Owner (or admin) confirms the tool came back. */
export const markReturned = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await ctx.db.get(loanId);
    if (!loan) throw new ConvexError("Loan not found.");
    if (loan.ownerId !== me._id && me.role !== "admin") {
      throw new ConvexError("Only the tool's owner can mark it returned.");
    }
    if (loan.status !== "approved") throw new ConvexError("Only approved loans can be marked returned.");
    await setStatus(ctx, loan, "returned", { returnedAt: Date.now() });
  },
});

/** Loans where I'm the borrower. The owner is shown by first name only. */
export const myRequests = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", me._id))
      .order("desc")
      .collect();
    return await Promise.all(
      loans.map(async (l) => {
        const tool = await ctx.db.get(l.toolId);
        const owner = await ctx.db.get(l.ownerId);
        return {
          id: l._id,
          toolName: tool?.name ?? "(removed tool)",
          otherFirstName: owner?.firstName ?? "Neighbour",
          startDate: l.startDate,
          endDate: l.endDate,
          status: l.status,
          overdue: isOverdue(l),
          activity: await activityFor(ctx, l._id),
        };
      }),
    );
  },
});

/** Requests and loans on my tools. The borrower is shown by first name only. */
export const incoming = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_owner", (q) => q.eq("ownerId", me._id))
      .order("desc")
      .collect();
    return await Promise.all(
      loans.map(async (l) => {
        const tool = await ctx.db.get(l.toolId);
        const borrower = await ctx.db.get(l.borrowerId);
        return {
          id: l._id,
          toolName: tool?.name ?? "(removed tool)",
          otherFirstName: borrower?.firstName ?? "Neighbour",
          startDate: l.startDate,
          endDate: l.endDate,
          status: l.status,
          overdue: isOverdue(l),
          activity: await activityFor(ctx, l._id),
        };
      }),
    );
  },
});
