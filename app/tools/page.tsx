"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { errorMessage, todayIso, useMe } from "@/lib/hooks";

export default function BrowseTools() {
  const me = useMe();
  const [category, setCategory] = useState("");
  const categories = useQuery(api.tools.categories);
  const tools = useQuery(api.tools.listAll, me ? { category: category || undefined } : "skip");

  return (
    <>
      <h1>Browse tools</h1>
      <p className="sub">Request a tool for the dates you need it. The owner approves or declines.</p>

      <div className="row" style={{ marginBottom: 16, maxWidth: 320 }}>
        <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Filter by category">
          <option value="">All categories</option>
          {categories?.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      </div>

      {tools === undefined ? (
        <p className="empty">Loading…</p>
      ) : tools.length === 0 ? (
        <p className="empty">No tools in this category yet.</p>
      ) : (
        tools.map((t) => <ToolCard key={t.id} tool={t} />)
      )}
    </>
  );
}

type Tool = {
  id: Id<"tools">;
  name: string;
  category: string;
  condition: string;
  description: string;
  ownerFirstName: string;
  ownerTrusted: boolean;
  isMine: boolean;
  available: boolean;
};

function ToolCard({ tool }: { tool: Tool }) {
  const request = useMutation(api.loans.request);
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState(todayIso());
  const [end, setEnd] = useState(todayIso());
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await request({ toolId: tool.id, startDate: start, endDate: end });
      setSent(true);
      setOpen(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <div className="row">
        <strong>{tool.name}</strong>
        <span className="badge">{tool.category}</span>
        <span className={`badge ${tool.available ? "ok" : "warn"}`}>
          {tool.available ? "Available" : "On loan today"}
        </span>
        <span className="spacer" />
        <span className="muted">
          Lent by {tool.isMine ? "you" : tool.ownerFirstName}
          {tool.ownerTrusted && <> · <span className="badge trusted">Trusted Lender</span></>}
        </span>
      </div>
      <div className="muted">Condition: {tool.condition}</div>
      {tool.description && <p style={{ margin: "6px 0" }}>{tool.description}</p>}

      {!tool.isMine && !open && (
        <button onClick={() => { setOpen(true); setSent(false); }}>
          {sent ? "Request sent · request again" : "Request to borrow"}
        </button>
      )}
      {open && (
        <form className="row" onSubmit={submit}>
          <label style={{ flex: 1 }}>
            From
            <input type="date" value={start} min={todayIso()} onChange={(e) => setStart(e.target.value)} required />
          </label>
          <label style={{ flex: 1 }}>
            To
            <input type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} required />
          </label>
          <button className="primary" disabled={busy}>Send request</button>
          <button type="button" onClick={() => setOpen(false)}>Cancel</button>
        </form>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
