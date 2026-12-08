import { ConvexError } from "convex/values";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_LOAN_DAYS = 30;

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export function daysBetween(fromIso: string, toIso: string): number {
  const ms = Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`);
  return Math.round(ms / 86_400_000);
}

export function validateRange(startDate: string, endDate: string): void {
  if (!ISO_DATE.test(startDate) || !ISO_DATE.test(endDate)) {
    throw new ConvexError("Dates must be in YYYY-MM-DD format.");
  }
  if (Number.isNaN(Date.parse(startDate)) || Number.isNaN(Date.parse(endDate))) {
    throw new ConvexError("Invalid date.");
  }
  if (startDate < today()) throw new ConvexError("Start date can't be in the past.");
  if (endDate < startDate) throw new ConvexError("End date must be on or after the start date.");
  if (daysBetween(startDate, endDate) > MAX_LOAN_DAYS) {
    throw new ConvexError(`Loans can be at most ${MAX_LOAN_DAYS} days.`);
  }
}

/** Inclusive date ranges overlap when each starts before the other ends. */
export function overlaps(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}
