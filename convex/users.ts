import { ConvexError } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getCurrentUser } from "./lib/auth";

/**
 * Creates or refreshes the current user's row from their Clerk identity.
 * Admin role comes from the ADMIN_EMAILS Convex env var (comma-separated) and
 * only applies to a verified email, so nobody can grant themselves admin.
 */
export const ensure = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError("You need to sign in first.");

    const email = (identity.email ?? "").trim().toLowerCase();
    const adminEmails = (process.env.ADMIN_EMAILS ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
    const role =
      email && identity.emailVerified !== false && adminEmails.includes(email) ? "admin" : "user";
    const firstName =
      (identity.givenName ?? identity.name?.split(" ")[0] ?? "").trim().slice(0, 40) || "Neighbour";

    const existing = await getCurrentUser(ctx);
    if (existing) {
      if (existing.email !== email || existing.role !== role || existing.firstName !== firstName) {
        await ctx.db.patch(existing._id, { email, role, firstName });
      }
      return existing._id;
    }
    return await ctx.db.insert("users", {
      tokenIdentifier: identity.tokenIdentifier,
      firstName,
      email,
      role,
      trustedLender: false,
    });
  },
});

/** What the UI needs about the current user. Email is deliberately not returned. */
export const me = query({
  args: {},
  handler: async (ctx) => {
    const user = await getCurrentUser(ctx);
    if (!user) return null;
    return {
      id: user._id,
      firstName: user.firstName,
      role: user.role,
      trustedLender: user.trustedLender,
    };
  },
});
