import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const CATEGORIES = [
  "Garden",
  "Power tools",
  "Hand tools",
  "Kitchen",
  "Outdoor & camping",
  "Cleaning",
  "Other",
] as const;

export const loanStatus = v.union(
  v.literal("requested"),
  v.literal("approved"),
  v.literal("declined"),
  v.literal("cancelled"),
  v.literal("returned"),
);

export const toolCondition = v.union(
  v.literal("new"),
  v.literal("good"),
  v.literal("fair"),
  v.literal("worn"),
);

export default defineSchema({
  // One row per Clerk user. Only what the app needs: first name for display,
  // email for notifications. No phone, address or full name is stored.
  users: defineTable({
    tokenIdentifier: v.string(),
    firstName: v.string(),
    email: v.string(),
    role: v.union(v.literal("user"), v.literal("admin")),
    trustedLender: v.boolean(),
  }).index("by_token", ["tokenIdentifier"]),

  tools: defineTable({
    ownerId: v.id("users"),
    name: v.string(),
    category: v.string(),
    condition: toolCondition,
    description: v.string(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_category", ["category"]),

  loans: defineTable({
    toolId: v.id("tools"),
    ownerId: v.id("users"),
    borrowerId: v.id("users"),
    // ISO dates (YYYY-MM-DD) compare correctly as strings.
    startDate: v.string(),
    endDate: v.string(),
    status: loanStatus,
    // Incremented on every status change; part of the notification idempotency key.
    statusVersion: v.number(),
    returnedAt: v.optional(v.number()),
  })
    .index("by_tool", ["toolId"])
    .index("by_borrower", ["borrowerId"])
    .index("by_owner", ["ownerId"])
    .index("by_status_end", ["status", "endDate"]),

  // Every outbound notification and reminder, keyed by an idempotency key so a
  // retried delivery or write-back updates the same row instead of adding one.
  automationEvents: defineTable({
    idempotencyKey: v.string(),
    loanId: v.id("loans"),
    kind: v.union(v.literal("request_notification"), v.literal("overdue_reminder")),
    status: v.union(v.literal("pending"), v.literal("sent"), v.literal("failed")),
    attempts: v.number(),
    detail: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_key", ["idempotencyKey"])
    .index("by_loan", ["loanId"]),

  // Failed n8n executions reported by the error workflow, shown to admins.
  automationErrors: defineTable({
    executionId: v.string(),
    workflow: v.string(),
    node: v.optional(v.string()),
    message: v.string(),
    createdAt: v.number(),
  }).index("by_execution", ["executionId"]),
});
