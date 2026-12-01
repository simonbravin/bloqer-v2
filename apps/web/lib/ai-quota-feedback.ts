/** Server-provided cooldown; presentation only, never an authorization mechanism. */
export function aiQuotaFeedback(response: Pick<Response, "status" | "headers">, fallback: string, now = Date.now()) {
  if (response.status !== 429) return { message: fallback, retryAt: 0 };
  const seconds = Number(response.headers.get("Retry-After"));
  if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 3600) return { message: fallback, retryAt: 0 };
  return { message: `${fallback} Podés volver a intentar en ${seconds} ${seconds === 1 ? "segundo" : "segundos"}.`, retryAt: now + seconds * 1000 };
}
