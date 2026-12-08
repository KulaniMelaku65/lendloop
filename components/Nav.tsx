"use client";

import { SignInButton, SignedIn, SignedOut, UserButton } from "@clerk/nextjs";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useMe } from "@/lib/hooks";

const LINKS = [
  { href: "/tools", label: "Browse" },
  { href: "/listings", label: "My listings" },
  { href: "/requests", label: "My requests" },
  { href: "/incoming", label: "Incoming" },
];

export default function Nav() {
  const pathname = usePathname();
  const me = useMe();

  return (
    <nav className="top">
      <Link href="/" className="brand">LendLoop</Link>
      <SignedIn>
        {LINKS.map((l) => (
          <Link key={l.href} href={l.href} className={`link ${pathname.startsWith(l.href) ? "active" : ""}`}>
            {l.label}
          </Link>
        ))}
        {me?.role === "admin" && (
          <Link href="/admin" className={`link ${pathname.startsWith("/admin") ? "active" : ""}`}>
            Admin
          </Link>
        )}
        <UserButton />
      </SignedIn>
      <SignedOut>
        <SignInButton mode="modal">
          <button className="primary">Sign in</button>
        </SignInButton>
      </SignedOut>
    </nav>
  );
}
