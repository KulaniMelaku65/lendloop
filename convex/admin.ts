import { ConvexError, v } from "convex/values";
import { query, mutation } from "./_generated/server";
import { requireAdmin } from "./lib/auth";
import { today } from "./lib/dates";

/** Every loan, newest first. Admins see first names, not emails. */
export const allLoans = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const loans = await ctx.db.query("loans").order("desc").take(300);
    const t = today();
    return await Promise.all(
      loans.map(async (l) => {
        const [tool, owner, borrower] = await Promise.all([
          ctx.db.get(l.toolId),
          ctx.db.get(l.ownerId),
          ctx.db.get(l.borrowerId),
        ]);
        const events = await ctx.db
          .query("automationEvents")
          .withIndex("by_loan", (q) => q.eq("loanId", l._id))
          .order("desc")
          .take(1);
        return {
          id: l._id,
          toolName: tool?.name ?? "(removed tool)",
          ownerFirstName: owner?.firstName ?? "?",
          borrowerFirstName: borrower?.firstName ?? "?",
          startDate: l.startDate,
          endDate: l.endDate,
          status: l.status,
          overdue: l.status === "approved" && l.endDate < t,
          lastAutomation: events[0]
            ? { kind: events[0].kind, status: events[0].status, at: events[0].updatedAt }
            : null,
        };
      }),
    );
  },
});

/** Lenders (users who own at least one tool) with their Trusted Lender flag. */
export const lenders = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const users = await ctx.db.query("users").take(500);
    const rows = await Promise.all(
      users.map(async (u) => {
        const tools = await ctx.db
          .query("tools")
          .withIndex("by_owner", (q) => q.eq("ownerId", u._id))
          .collect();
        return { id: u._id, firstName: u.firstName, trustedLender: u.trustedLender, toolCount: tools.length };
      }),
    );
    return rows.filter((r) => r.toolCount > 0);
  },
});

export const setTrustedLender = mutation({
  args: { userId: v.id("users"), trusted: v.boolean() },
  handler: async (ctx, { userId, trusted }) => {
    await requireAdmin(ctx);
    const user = await ctx.db.get(userId);
    if (!user) throw new ConvexError("User not found.");
    await ctx.db.patch(userId, { trustedLender: trusted });
  },
});

/** Failed n8n runs reported by the error workflow. */
export const automationErrors = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const rows = await ctx.db.query("automationErrors").order("desc").take(50);
    return rows.map((r) => ({
      id: r._id,
      workflow: r.workflow,
      node: r.node ?? null,
      message: r.message,
      createdAt: r.createdAt,
    }));
  },
});

/** Notifications that never reached n8n after all retries. */
export const failedDeliveries = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const rows = await ctx.db.query("automationEvents").order("desc").take(200);
    return rows
      .filter((r) => r.status === "failed")
      .map((r) => ({ id: r._id, kind: r.kind, attempts: r.attempts, detail: r.detail ?? "", at: r.updatedAt }));
  },
});
