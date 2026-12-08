"use client";

import { SignInButton, SignedIn, SignedOut } from "@clerk/nextjs";
import { useQuery } from "convex/react";
import Link from "next/link";
import { api } from "@/convex/_generated/api";

/** Public landing page: tool names and categories only, no owner details. */
export default function Home() {
  const tools = useQuery(api.tools.listPublic);

  return (
    <>
      <h1>Borrow it from a neighbour.</h1>
      <p className="sub">LendLoop lets people on your street lend and borrow tools instead of buying them.</p>

      <SignedOut>
        <SignInButton mode="modal">
          <button className="primary">Sign in to lend or borrow</button>
        </SignInButton>
      </SignedOut>
      <SignedIn>
        <Link href="/tools" className="button primary">Browse tools</Link>
      </SignedIn>

      <h2>Available in the neighbourhood</h2>
      {tools === undefined ? (
        <p className="empty">Loading…</p>
      ) : tools.length === 0 ? (
        <p className="empty">No tools listed yet. Be the first.</p>
      ) : (
        <div className="grid">
          {tools.map((t, i) => (
            <div className="card" key={`${t.name}-${i}`}>
              <strong>{t.name}</strong>
              <div className="muted">{t.category}</div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
