"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { aiQuotaFeedback } from "./ai-quota-feedback";

export function useAiQuotaCooldown() {
  const until = useRef(0);
  const [retryAt, setRetryAt] = useState(0);
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    if (!retryAt) return;
    const timer = setTimeout(() => setBlocked(false), Math.max(0, retryAt - Date.now()));
    return () => clearTimeout(timer);
  }, [retryAt]);
  const onResponse = useCallback((response: Pick<Response, "status" | "headers">, fallback: string) => {
    const feedback = aiQuotaFeedback(response, fallback);
    if (feedback.retryAt > until.current) {
      until.current = feedback.retryAt;
      setRetryAt(feedback.retryAt);
      setBlocked(true);
    }
    return feedback.message;
  }, []);
  return { blocked, onResponse, isBlocked: () => until.current > Date.now() };
}
