"use client";

import { useConvexAuth, useMutation } from "convex/react";
import { useEffect, useRef } from "react";
import { api } from "@/convex/_generated/api";

/** Creates/refreshes the user's Convex row once per sign-in. */
export default function UserSync() {
  const { isAuthenticated } = useConvexAuth();
  const ensure = useMutation(api.users.ensure);
  const done = useRef(false);

  useEffect(() => {
    if (!isAuthenticated) {
      done.current = false;
      return;
    }
    if (done.current) return;
    done.current = true;
    ensure().catch(() => {
      done.current = false;
    });
  }, [isAuthenticated, ensure]);

  return null;
}
