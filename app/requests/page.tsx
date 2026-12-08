"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import { ActivityLine, StatusBadge } from "@/components/LoanBits";
import { errorMessage, useMe } from "@/lib/hooks";

export default function MyRequests() {
  const me = useMe();
  const loans = useQuery(api.loans.myRequests, me ? {} : "skip");
  const cancel = useMutation(api.loans.cancel);
  const [error, setError] = useState<string | null>(null);

  return (
    <>
      <h1>My requests</h1>
      <p className="sub">Tools you&apos;ve asked to borrow, and what happened next.</p>
      {error && <p className="error">{error}</p>}

      {loans === undefined ? (
        <p className="empty">Loading…</p>
      ) : loans.length === 0 ? (
        <p className="empty">No requests yet.</p>
      ) : (
        loans.map((l) => (
          <div className="card" key={l.id}>
            <div className="row">
              <strong>{l.toolName}</strong>
              <StatusBadge status={l.status} overdue={l.overdue} />
              <span className="spacer" />
              <span className="muted">from {l.otherFirstName}</span>
            </div>
            <div className="muted">{l.startDate} → {l.endDate}</div>
            {l.overdue && <p className="error">This was due back on {l.endDate}. Please return it to {l.otherFirstName}.</p>}
            {l.status === "requested" && (
              <button
                onClick={async () => {
                  setError(null);
                  try {
                    await cancel({ loanId: l.id });
                  } catch (err) {
                    setError(errorMessage(err));
                  }
                }}
              >
                Withdraw request
              </button>
            )}
            <ActivityLine activity={l.activity} />
          </div>
        ))
      )}
    </>
  );
}
