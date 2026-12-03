const draftPrefix = "bloqer:jobsite-draft:";
export const activeJobsiteDraft = "bloqer:open-jobsite-draft";
export const jobsiteLogoutChannel = "bloqer:jobsite-logout";
const tabIdentity = "bloqer:jobsite-tab";

export function jobsiteDraftScope(tenantId: string, actorId: string, companyId: string, projectId: string, logId = "new"): string {
  return draftPrefix + [tenantId, actorId, companyId, projectId, logId].map(encodeURIComponent).join(":");
}

export function isolateJobsiteTab(): void {
  const storage = window.sessionStorage;
  let identity = storage.getItem(tabIdentity);
  // A new same-origin window with an opener gets an initial copy of its sessionStorage.
  let openerIdentity: string | null = null;
  try { openerIdentity = window.opener?.sessionStorage.getItem(tabIdentity) ?? null; } catch { /* Cross-origin opener. */ }
  if (identity && identity === openerIdentity) {
    forgetJobsiteDrafts();
    identity = null;
  }
  if (!identity) storage.setItem(tabIdentity, crypto.randomUUID());
}

export function forgetJobsiteDrafts(): void {
  try {
    const storage = window.sessionStorage;
    for (let index = storage.length - 1; index >= 0; index--) {
      const key = storage.key(index);
      if (key && (key.startsWith(draftPrefix) || key === activeJobsiteDraft)) storage.removeItem(key);
    }
  } catch { /* A restricted browser can deny tab storage. */ }
}

export function endJobsiteDraftSession(): void {
  forgetJobsiteDrafts();
  if (typeof BroadcastChannel === "undefined") return;
  try {
    const channel = new BroadcastChannel(jobsiteLogoutChannel);
    channel.postMessage("logout");
    channel.close();
  } catch { /* The copy in this tab has already been cleared. */ }
}
