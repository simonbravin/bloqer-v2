/** Only called on a completed Auth.js sign-in. Google must attest when the
 * user actually authenticated. A silently refreshed OAuth session is insufficient. */
export function recentAuthentication(provider: string | undefined, authTime: unknown, now: number) {
  if (provider === "credentials") return now;
  if (provider !== "google" || typeof authTime !== "number" || !Number.isSafeInteger(authTime)) return;
  const at = authTime * 1000;
  return at <= now && now - at <= 300_000 ? at : undefined;
}
