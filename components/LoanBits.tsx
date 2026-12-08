"use client";

import { timeAgo } from "@/lib/hooks";

type Status = "requested" | "approved" | "declined" | "cancelled" | "returned";

export function StatusBadge({ status, overdue }: { status: Status; overdue?: boolean }) {
  if (overdue) return <span className="badge warn">Overdue</span>;
  const cls = status === "approved" ? "ok" : status === "requested" ? "warn" : "";
  const label = status === "approved" ? "On loan" : status[0].toUpperCase() + status.slice(1);
  return <span className={`badge ${cls}`}>{label}</span>;
}

type Activity = {
  kind: "request_notification" | "overdue_reminder";
  status: "pending" | "sent" | "failed";
  at: number;
  attempts: number;
};

/** "Reminder sent 2 days ago" style automation history for one loan. */
export function ActivityLine({ activity }: { activity: Activity[] }) {
  if (activity.length === 0) return null;
  return (
    <div className="activity">
      {activity.slice(0, 3).map((a, i) => {
        const what = a.kind === "overdue_reminder" ? "Overdue reminder" : "Notification";
        const state =
          a.status === "sent"
            ? "sent"
            : a.status === "failed"
              ? `failed after ${a.attempts} attempt${a.attempts === 1 ? "" : "s"}`
              : "queued";
        return (
          <div key={i}>
            {what} {state} · {timeAgo(a.at)}
          </div>
        );
      })}
    </div>
  );
}
