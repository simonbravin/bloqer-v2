import type { Prisma } from "@bloqer/database";

export const DIGEST_REJECTION_PREFIX = "provider_rejected: ";

/** Uncertainty has no expiry: a missing response is not proof of rejection. */
export async function findBlockingDigestLog(
  db: Prisma.TransactionClient,
  tenantId: string,
  idempotencyKey: string,
  allowConfigurableSkipRetry: boolean,
): Promise<{ id: string; status: string } | null> {
  const rows = await db.emailDeliveryLog.findMany({
    where: { tenantId, emailType: "NOTIFICATION_DIGEST", idempotencyKey },
    select: { id: true, status: true, skippedReason: true, errorMessage: true, providerMessageId: true },
    orderBy: { createdAt: "desc" },
  });
  for (const row of rows) {
    if (row.providerMessageId || row.status === "SENT" || row.status === "PENDING") return row;
    if (row.status === "FAILED" && !row.errorMessage?.startsWith(DIGEST_REJECTION_PREFIX)) return row;
    if (row.status === "SKIPPED" && (row.skippedReason === "digest_empty" ||
      (row.skippedReason === "email_not_configured" && !allowConfigurableSkipRetry))) return row;
  }
  return null;
}

/** Historical acknowledgements are reconciled locally, in bounded pages with a stable cursor. */
export async function reconcileAcceptedDigests(db: Prisma.TransactionClient, tenantId: string): Promise<void> {
  let afterId: string | undefined;
  for (;;) {
    const rows = await db.emailDeliveryLog.findMany({
      where: { tenantId, emailType: "NOTIFICATION_DIGEST", status: "PENDING",
        providerMessageId: { not: null }, ...(afterId ? { id: { gt: afterId } } : {}) },
      select: { id: true, providerMessageId: true }, orderBy: { id: "asc" }, take: 100,
    });
    for (const row of rows) {
      await db.emailDeliveryLog.updateMany({
        where: { id: row.id, tenantId, emailType: "NOTIFICATION_DIGEST", status: "PENDING", providerMessageId: row.providerMessageId },
        data: { status: "SENT", provider: "RESEND", sentAt: new Date(), skippedReason: null, errorMessage: null },
      });
    }
    if (rows.length < 100) return;
    afterId = rows[rows.length - 1]!.id;
  }
}
