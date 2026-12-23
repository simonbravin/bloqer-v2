"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { SessionProvider } from "next-auth/react";

function subscribeToNetwork(notify: () => void) {
  window.addEventListener("online", notify);
  window.addEventListener("offline", notify);
  return () => {
    window.removeEventListener("online", notify);
    window.removeEventListener("offline", notify);
  };
}

export function AppSessionProvider({ children }: { children: ReactNode }) {
  // Returning from a phone camera fires visibilitychange even without a network.
  // Auth.js only applies refetchWhenOffline to polling, not to its focus handler.
  const online = useSyncExternalStore(subscribeToNetwork, () => navigator.onLine !== false, () => true);
  return <SessionProvider refetchOnWindowFocus={online}>{children}</SessionProvider>;
}
