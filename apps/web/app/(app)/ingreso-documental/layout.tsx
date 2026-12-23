"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { clearIntakeProposals } from "@/features/ap/lib/document-intake-preview";
import { jobsiteLogoutChannel } from "@/lib/jobsite-draft-session";

/** The shell also broadcasts sign-out to open tabs. Unmount the private
 * workspace so its upload and reading cleanups run before the next login. */
export default function DocumentIntakeLayout({ children }: { children: ReactNode }) {
  const [signedOut, setSignedOut] = useState(false);
  useEffect(() => {
    let channel: BroadcastChannel | undefined;
    try {
      channel = new BroadcastChannel(jobsiteLogoutChannel);
      channel.onmessage = event => {
        if (event.data !== "logout") return;
        clearIntakeProposals();
        setSignedOut(true);
      };
    } catch { /* Server actions independently verify the current session. */ }
    return () => channel?.close();
  }, []);

  if (!signedOut) return children;
  return <div className="space-y-3 p-4">
    <p role="alert">Se cerró la sesión. Conservá los originales pendientes.</p>
    <Button variant="outline" onClick={() => window.location.reload()}>Volver a abrir Ingreso documental</Button>
  </div>;
}
