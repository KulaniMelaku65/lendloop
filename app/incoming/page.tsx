"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { ActivityLine, StatusBadge } from "@/components/LoanBits";
import { errorMessage, useMe } from "@/lib/hooks";
import type { FunctionReturnType } from "convex/server";
import type { ReactNode } from "react";

type IncomingLoan = FunctionReturnType<typeof api.loans.incoming>[number];

export default function Incoming() {
  const me = useMe();
  const loans = useQuery(api.loans.incoming, me ? {} : "skip");
  const decide = useMutation(api.loans.decide);
  const markReturned = useMutation(api.loans.markReturned);
  const [error, setError] = useState<string | null>(null);

  async function run(fn: () => Promise<unknown>) {
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const pending = loans?.filter((l) => l.status === "requested") ?? [];
  const active = loans?.filter((l) => l.status === "approved") ?? [];
  const past = loans?.filter((l) => !["requested", "approved"].includes(l.status)) ?? [];

  const approve = (id: Id<"loans">) => run(() => decide({ loanId: id, approve: true }));
  const decline = (id: Id<"loans">) => run(() => decide({ loanId: id, approve: false }));
  const returned = (id: Id<"loans">) => run(() => markReturned({ loanId: id }));

  return (
    <>
      <h1>Incoming requests</h1>
      <p className="sub">Requests for your tools, and tools you&apos;ve currently lent out.</p>
      {error && <p className="error">{error}</p>}

      {loans === undefined ? (
        <p className="empty">Loading…</p>
      ) : (
        <>
          <h2>Waiting for you ({pending.length})</h2>
          {pending.length === 0 && <p className="empty">Nothing waiting.</p>}
          {pending.map((l) => (
            <LoanRow key={l.id} l={l}>
              <button className="primary" onClick={() => approve(l.id)}>Approve</button>
              <button onClick={() => decline(l.id)}>Decline</button>
            </LoanRow>
          ))}

          <h2>Lent out ({active.length})</h2>
          {active.length === 0 && <p className="empty">Nothing lent out right now.</p>}
          {active.map((l) => (
            <LoanRow key={l.id} l={l}>
              <button onClick={() => returned(l.id)}>Mark returned</button>
            </LoanRow>
          ))}

          {past.length > 0 && (
            <>
              <h2>History</h2>
              {past.map((l) => (
                <LoanRow key={l.id} l={l} />
              ))}
            </>
          )}
        </>
      )}
    </>
  );
}

function LoanRow({ l, children }: { l: IncomingLoan; children?: ReactNode }) {
  return (
    <div className="card">
      <div className="row">
        <strong>{l.toolName}</strong>
        <StatusBadge status={l.status} overdue={l.overdue} />
        <span className="spacer" />
        <span className="muted">{l.otherFirstName}</span>
      </div>
      <div className="muted">{l.startDate} → {l.endDate}</div>
      {children && <div className="row" style={{ marginTop: 6 }}>{children}</div>}
      <ActivityLine activity={l.activity} />
    </div>
  );
}
