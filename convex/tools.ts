import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { requireToolOwnerOrAdmin, requireUser } from "./lib/auth";
import { today } from "./lib/dates";
import { CATEGORIES, toolCondition } from "./schema";

function cleanToolInput(input: { name: string; category: string; description: string }) {
  const name = input.name.trim();
  const description = input.description.trim();
  if (name.length < 2 || name.length > 80) throw new ConvexError("Name must be 2–80 characters.");
  if (description.length > 500) throw new ConvexError("Description must be 500 characters or fewer.");
  if (!(CATEGORIES as readonly string[]).includes(input.category)) {
    throw new ConvexError("Unknown category.");
  }
  return { name, category: input.category, description };
}

async function isOnLoanToday(ctx: QueryCtx, toolId: Id<"tools">): Promise<boolean> {
  const t = today();
  const loans = await ctx.db
    .query("loans")
    .withIndex("by_tool", (q) => q.eq("toolId", toolId))
    .collect();
  return loans.some((l) => l.status === "approved" && l.startDate <= t && t <= l.endDate);
}

/** Public, unauthenticated: name and category only. No ids, owners or descriptions. */
export const listPublic = query({
  args: {},
  handler: async (ctx) => {
    const tools = await ctx.db.query("tools").order("desc").take(100);
    return tools.map((t) => ({ name: t.name, category: t.category }));
  },
});

/** Signed-in browse view, optionally filtered by category. Owners appear by first name only. */
export const listAll = query({
  args: { category: v.optional(v.string()) },
  handler: async (ctx, { category }) => {
    const me = await requireUser(ctx);
    const tools: Doc<"tools">[] = category
      ? await ctx.db
          .query("tools")
          .withIndex("by_category", (q) => q.eq("category", category))
          .collect()
      : await ctx.db.query("tools").order("desc").take(200);

    return await Promise.all(
      tools.map(async (t) => {
        const owner = await ctx.db.get(t.ownerId);
        return {
          id: t._id,
          name: t.name,
          category: t.category,
          condition: t.condition,
          description: t.description,
          ownerFirstName: owner?.firstName ?? "Neighbour",
          ownerTrusted: owner?.trustedLender ?? false,
          isMine: t.ownerId === me._id,
          available: !(await isOnLoanToday(ctx, t._id)),
        };
      }),
    );
  },
});

export const listMine = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) => q.eq("ownerId", me._id))
      .collect();
    return await Promise.all(
      tools.map(async (t) => ({
        id: t._id,
        name: t.name,
        category: t.category,
        condition: t.condition,
        description: t.description,
        available: !(await isOnLoanToday(ctx, t._id)),
      })),
    );
  },
});

export const categories = query({
  args: {},
  handler: async () => [...CATEGORIES],
});

export const create = mutation({
  args: {
    name: v.string(),
    category: v.string(),
    condition: toolCondition,
    description: v.string(),
  },
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    const clean = cleanToolInput(args);
    return await ctx.db.insert("tools", { ...clean, condition: args.condition, ownerId: me._id });
  },
});

export const update = mutation({
  args: {
    toolId: v.id("tools"),
    name: v.string(),
    category: v.string(),
    condition: toolCondition,
    description: v.string(),
  },
  handler: async (ctx, { toolId, name, category, condition, description }) => {
    await requireToolOwnerOrAdmin(ctx, toolId);
    const clean = cleanToolInput({ name, category, description });
    await ctx.db.patch(toolId, { ...clean, condition });
  },
});

/**
 * Owners can delete a listing that isn't currently lent out. Admins can remove
 * any listing. Open requests are cancelled and both sides are notified.
 */
export const remove = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const { user } = await requireToolOwnerOrAdmin(ctx, toolId);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_tool", (q) => q.eq("toolId", toolId))
      .collect();

    const active = loans.filter((l) => l.status === "approved");
    if (active.length > 0 && user.role !== "admin") {
      throw new ConvexError("This tool has an approved loan. Mark it returned before deleting.");
    }

    for (const loan of loans) {
      if (loan.status === "requested" || loan.status === "approved") {
        const statusVersion = loan.statusVersion + 1;
        await ctx.db.patch(loan._id, { status: "cancelled", statusVersion });
        await ctx.scheduler.runAfter(0, internal.notify.send, {
          loanId: loan._id,
          idempotencyKey: `${loan._id}:cancelled:${statusVersion}`,
          attempt: 1,
        });
      }
    }
    await ctx.db.delete(toolId);
  },
});
