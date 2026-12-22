"use client";

import { ArrowRight } from "lucide-react";
import { useSession } from "next-auth/react";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { AuthCard } from "@/features/auth/components/auth-card";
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
    <main className="flex min-h-svh items-center justify-center bg-gradient-to-b from-muted/70 to-background p-4 sm:p-6 dark:from-muted/30">
      <AuthCard
        title="Cambió la sesión"
        description="Volvé a ingresar para continuar con la cuenta correcta."
        announce
        logoHref={null}
      >
        <Button asChild className="h-11 w-full">
          <a href="/login?signOut=1">
            Revisar la sesión
            <ArrowRight aria-hidden />
          </a>
        </Button>
      </AuthCard>
    </main>
  );
}
