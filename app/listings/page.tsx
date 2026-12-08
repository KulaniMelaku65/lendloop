"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { errorMessage, useMe } from "@/lib/hooks";

type Condition = "new" | "good" | "fair" | "worn";
type Draft = { name: string; category: string; condition: Condition; description: string };
const EMPTY: Draft = { name: "", category: "", condition: "good", description: "" };

export default function MyListings() {
  const me = useMe();
  const tools = useQuery(api.tools.listMine, me ? {} : "skip");
  const create = useMutation(api.tools.create);
  const [error, setError] = useState<string | null>(null);

  return (
    <>
      <h1>My listings</h1>
      <p className="sub">Tools you&apos;re happy to lend. Only you (and admins) can edit or delete them.</p>

      <h2>List a tool</h2>
      <ToolForm
        initial={EMPTY}
        submitLabel="Add listing"
        onSubmit={async (d) => {
          setError(null);
          await create(d);
        }}
        resetOnSave
      />
      {error && <p className="error">{error}</p>}

      <h2>Your tools</h2>
      {tools === undefined ? (
        <p className="empty">Loading…</p>
      ) : tools.length === 0 ? (
        <p className="empty">You haven&apos;t listed anything yet.</p>
      ) : (
        tools.map((t) => <ListingRow key={t.id} tool={t} />)
      )}
    </>
  );
}

function ListingRow({
  tool,
}: {
  tool: { id: Id<"tools">; name: string; category: string; condition: Condition; description: string; available: boolean };
}) {
  const update = useMutation(api.tools.update);
  const remove = useMutation(api.tools.remove);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (editing) {
    return (
      <div className="card">
        <ToolForm
          initial={tool}
          submitLabel="Save"
          onSubmit={async (d) => {
            await update({ toolId: tool.id, ...d });
            setEditing(false);
          }}
          onCancel={() => setEditing(false)}
        />
      </div>
    );
  }

  return (
    <div className="card">
      <div className="row">
        <strong>{tool.name}</strong>
        <span className="badge">{tool.category}</span>
        <span className={`badge ${tool.available ? "ok" : "warn"}`}>{tool.available ? "Available" : "On loan"}</span>
        <span className="spacer" />
        <button onClick={() => setEditing(true)}>Edit</button>
        <button
          className="danger"
          onClick={async () => {
            if (!confirm(`Delete "${tool.name}"? Open requests for it will be cancelled.`)) return;
            setError(null);
            try {
              await remove({ toolId: tool.id });
            } catch (err) {
              setError(errorMessage(err));
            }
          }}
        >
          Delete
        </button>
      </div>
      <div className="muted">Condition: {tool.condition}</div>
      {tool.description && <p style={{ margin: "6px 0 0" }}>{tool.description}</p>}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

function ToolForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
  resetOnSave,
}: {
  initial: Draft;
  submitLabel: string;
  onSubmit: (d: Draft) => Promise<void>;
  onCancel?: () => void;
  resetOnSave?: boolean;
}) {
  const categories = useQuery(api.tools.categories);
  const [d, setD] = useState<Draft>({
    name: initial.name,
    category: initial.category,
    condition: initial.condition,
    description: initial.description,
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <form
      className="stack"
      onSubmit={async (e) => {
        e.preventDefault();
        setError(null);
        setBusy(true);
        try {
          await onSubmit(d);
          if (resetOnSave) setD(EMPTY);
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <label>
        Name
        <input value={d.name} maxLength={80} required onChange={(e) => setD({ ...d, name: e.target.value })} />
      </label>
      <div className="row">
        <label style={{ flex: 1 }}>
          Category
          <select value={d.category} required onChange={(e) => setD({ ...d, category: e.target.value })}>
            <option value="" disabled>Choose…</option>
            {categories?.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </label>
        <label style={{ flex: 1 }}>
          Condition
          <select value={d.condition} onChange={(e) => setD({ ...d, condition: e.target.value as Condition })}>
            <option value="new">New</option>
            <option value="good">Good</option>
            <option value="fair">Fair</option>
            <option value="worn">Worn</option>
          </select>
        </label>
      </div>
      <label>
        Short description
        <textarea
          rows={2}
          maxLength={500}
          value={d.description}
          onChange={(e) => setD({ ...d, description: e.target.value })}
        />
      </label>
      <div className="row">
        <button className="primary" disabled={busy}>{submitLabel}</button>
        {onCancel && <button type="button" onClick={onCancel}>Cancel</button>}
      </div>
      {error && <p className="error">{error}</p>}
    </form>
  );
}
