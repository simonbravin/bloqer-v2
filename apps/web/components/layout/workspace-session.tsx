"use client";

import { useSession } from "next-auth/react";
import { useEffect, useState, type ReactNode } from "react";
import { jobsiteLogoutChannel } from "@/lib/jobsite-draft-session";

/** A persistent Next layout can outlive the account that rendered its forms. */
export function WorkspaceSession({ userId, children }: { userId: string; children: ReactNode }) {
  const { data } = useSession();
  const [closed, setClosed] = useState(false);
  const changed = Boolean(data?.user?.id && data.user.id !== userId);
  // Latch a confirmed account switch. A later failed refresh must never
  // remount the first user's private UI from the persistent layout.
  if (changed && !closed) setClosed(true);

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    let channel: BroadcastChannel;
    try {
      channel = new BroadcastChannel(jobsiteLogoutChannel);
    } catch {
      return; // A restricted browser can still report a new actor through Auth.js.
    }
    channel.onmessage = event => {
      if (event.data === "logout") setClosed(true);
    };
    return () => channel.close();
  }, []);

  // A null provider result can also mean a failed network request. Preserve
  // offline drafts unless logout was explicit or another user was confirmed.
  if (!closed && !changed) return children;

  return (
    <main className="mx-auto max-w-md space-y-3 p-6">
      <p role="alert">Cambió la sesión. Volvé a ingresar para continuar con la cuenta correcta.</p>
      <a className="underline" href="/login?signOut=1">Revisar la sesión</a>
    </main>
  );
}
