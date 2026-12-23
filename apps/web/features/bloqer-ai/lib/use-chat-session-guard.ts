"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { jobsiteLogoutChannel } from "@/lib/jobsite-draft-session";

export function useChatSessionGuard(hasText: boolean, invoice: boolean, onDeny: () => void) {
  const router = useRouter();
  const [paused, setPaused] = useState(false);
  const [checking, startCheck] = useTransition();
  const away = useRef(false);

  // A closed sheet can still contain a conversation or an unsent question.
  useEffect(() => {
    let channel: BroadcastChannel | undefined;
    try {
      channel = new BroadcastChannel(jobsiteLogoutChannel);
      channel.onmessage = event => { if (event.data === "logout") onDeny(); };
    } catch { /* On return the server layout also checks the current membership. */ }
    function restored(event: PageTransitionEvent) {
      if (event.persisted) onDeny();
    }
    window.addEventListener("pageshow", restored);
    return () => {
      channel?.close();
      window.removeEventListener("pageshow", restored);
    };
  }, [onDeny]);

  // The invoice panel checks its destination separately. Defer checking any
  // previous text until the user returns to it, without issuing an AI request.
  useEffect(() => {
    if (!hasText) return;
    function pause() {
      away.current = true;
      setPaused(true);
    }
    function resume() {
      if (!away.current || invoice || document.hidden || !navigator.onLine) return;
      away.current = false;
      startCheck(() => {
        router.refresh();
        setPaused(false);
      });
    }
    function visibility() {
      if (document.hidden) pause();
      else resume();
    }
    if (document.hasFocus()) resume();
    window.addEventListener("blur", pause);
    window.addEventListener("focus", resume);
    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.removeEventListener("blur", pause);
      window.removeEventListener("focus", resume);
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [hasText, invoice, router]);

  return hasText && !invoice && (paused || checking);
}
