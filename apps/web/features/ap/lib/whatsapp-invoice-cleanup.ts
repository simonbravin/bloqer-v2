const prefix = (scope: string) => "bloqer:whatsapp:cleanup:" + scope + ":";

/** No original, filename, destination or pending command on this device.
 * A marker only asks the server to check a terminal receipt on reconnect. */
export function markStagingCheck(scope: string, id: string, pending: boolean) {
  try {
    if (pending) window.localStorage.setItem(prefix(scope) + id, "1");
    else window.localStorage.removeItem(prefix(scope) + id);
  } catch { /* Explicit retries still perform cleanup if storage is disabled. */ }
}

export async function resumeStagingChecks(scope: string, check: (id: string) => Promise<{ data?: boolean } | { error: string }>) {
  const ids: string[] = [];
  const start = prefix(scope);
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k?.startsWith(start)) ids.push(k.slice(start.length));
    }
  } catch { return; }
  for (const id of ids) {
    try {
      const result = await check(id);
      // False means there is no committed cleanup to finish. Any user
      // decision (including an interrupted discard) must remain explicit.
      if ("data" in result && typeof result.data === "boolean") markStagingCheck(scope, id, false);
    } catch { /* Let the next online event or inbox visit retry. */ }
  }
}
