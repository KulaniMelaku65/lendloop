"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import { StatusBadge } from "@/components/LoanBits";
import { errorMessage, timeAgo, useMe } from "@/lib/hooks";

export default function Admin() {
  const me = useMe();
  const isAdmin = me?.role === "admin";
  const loans = useQuery(api.admin.allLoans, isAdmin ? {} : "skip");
  const lenders = useQuery(api.admin.lenders, isAdmin ? {} : "skip");
  const tools = useQuery(api.tools.listAll, isAdmin ? {} : "skip");
  const errors = useQuery(api.admin.automationErrors, isAdmin ? {} : "skip");
  const failed = useQuery(api.admin.failedDeliveries, isAdmin ? {} : "skip");
  const setTrusted = useMutation(api.admin.setTrustedLender);
  const removeTool = useMutation(api.tools.remove);
  const [error, setError] = useState<string | null>(null);

  if (me === undefined) return <p className="empty">Loading…</p>;
  if (!isAdmin) return <p className="empty">This page is for admins.</p>;

  async function run(fn: () => Promise<unknown>) {
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <>
      <h1>Admin</h1>
      <p className="sub">Moderate listings, see every loan, and check automation health.</p>
      {error && <p className="error">{error}</p>}

      <h2>Automation health</h2>
      {errors && errors.length === 0 && failed && failed.length === 0 ? (
        <p className="empty">No failed workflow runs or deliveries.</p>
      ) : (
        <>
          {errors?.map((e) => (
            <div className="card" key={e.id}>
              <div className="row">
                <span className="badge warn">n8n run failed</span>
                <strong>{e.workflow}</strong>
                {e.node && <span className="muted">at “{e.node}”</span>}
                <span className="spacer" />
                <span className="muted">{timeAgo(e.createdAt)}</span>
              </div>
              <div className="muted">{e.message}</div>
            </div>
          ))}
          {failed?.map((f) => (
            <div className="card" key={f.id}>
              <div className="row">
                <span className="badge warn">Delivery failed</span>
                <span>{f.kind === "overdue_reminder" ? "Overdue reminder" : "Notification"}</span>
                <span className="muted">after {f.attempts} attempts</span>
                <span className="spacer" />
                <span className="muted">{timeAgo(f.at)}</span>
              </div>
              <div className="muted">{f.detail}</div>
            </div>
          ))}
        </>
      )}

      <h2>All loans</h2>
      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>Tool</th><th>Lender</th><th>Borrower</th><th>Dates</th><th>Status</th><th>Last automation</th></tr>
          </thead>
          <tbody>
            {loans?.map((l) => (
              <tr key={l.id}>
                <td>{l.toolName}</td>
                <td>{l.ownerFirstName}</td>
                <td>{l.borrowerFirstName}</td>
                <td>{l.startDate} → {l.endDate}</td>
                <td><StatusBadge status={l.status} overdue={l.overdue} /></td>
                <td className="muted">
                  {l.lastAutomation
                    ? `${l.lastAutomation.kind === "overdue_reminder" ? "Reminder" : "Notification"} ${l.lastAutomation.status} · ${timeAgo(l.lastAutomation.at)}`
                    : "—"}
                </td>
              </tr>
            ))}
            {loans?.length === 0 && (
              <tr><td colSpan={6} className="muted">No loans yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <h2>Lenders</h2>
      {lenders?.length === 0 && <p className="empty">No lenders yet.</p>}
      {lenders?.map((u) => (
        <div className="card row" key={u.id}>
          <strong>{u.firstName}</strong>
          <span className="muted">{u.toolCount} tool{u.toolCount === 1 ? "" : "s"}</span>
          {u.trustedLender && <span className="badge trusted">Trusted Lender</span>}
          <span className="spacer" />
          <button onClick={() => run(() => setTrusted({ userId: u.id, trusted: !u.trustedLender }))}>
            {u.trustedLender ? "Remove Trusted Lender" : "Mark Trusted Lender"}
          </button>
        </div>
      ))}

      <h2>All listings</h2>
      {tools?.map((t) => (
        <div className="card row" key={t.id}>
          <strong>{t.name}</strong>
          <span className="badge">{t.category}</span>
          <span className="muted">by {t.ownerFirstName}</span>
          <span className="spacer" />
          <button
            className="danger"
            onClick={() => {
              if (confirm(`Remove "${t.name}"? Any open requests or loans for it will be cancelled.`)) {
                void run(() => removeTool({ toolId: t.id }));
              }
            }}
          >
            Remove listing
          </button>
        </div>
      ))}
    </>
  );
}
