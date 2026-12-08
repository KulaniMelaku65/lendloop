"use client";

import { useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "@/convex/_generated/api";

/** Current user, or null/undefined until signed in and synced. */
export function useMe() {
  return useQuery(api.users.me);
}

/** Readable message from a Convex mutation error. */
export function errorMessage(err: unknown): string {
  if (err instanceof ConvexError) return String(err.data);
  if (err instanceof Error) return err.message;
  return "Something went wrong.";
}

export function timeAgo(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? "" : "s"} ago`;
}

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}
