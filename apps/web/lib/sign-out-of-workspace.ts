"use client";

import { signOut } from "next-auth/react";
import { toast } from "sonner";
import { clearActiveTenantCookieAction } from "./auth-session-actions";
import { endJobsiteDraftSession } from "./jobsite-draft-session";

export async function signOutOfWorkspace(callbackUrl?: string) {
  endJobsiteDraftSession();
  // An unavailable preferences action must not prevent the actual sign-out.
  await clearActiveTenantCookieAction().catch(() => undefined);
  try {
    await signOut({ redirect: false });
  } catch {
    toast.error("No pudimos confirmar el cierre de sesión. Revisá tu conexión y volvé a intentarlo.");
    return;
  }
  // A resolved signOut can still carry an error URL. Let /login check the
  // actual session on the same origin before it can reopen the old dashboard.
  const callback = callbackUrl ? `&callbackUrl=${encodeURIComponent(callbackUrl)}` : "";
  window.location.replace(`/login?signOut=1${callback}`);
}
