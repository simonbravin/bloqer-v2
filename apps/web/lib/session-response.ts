/** An earlier read can finish after an account switch, including from a different tab. */
export function omitSessionCookies(headers: Headers): void {
  if (!headers.has("set-cookie")) return;
  const cookies = headers.getSetCookie();
  headers.delete("set-cookie");
  for (const cookie of cookies) {
    if (!/^(?:__Secure-)?authjs\.session-token(?:\.\d+)?=/.test(cookie)) {
      headers.append("set-cookie", cookie);
    }
  }
}
