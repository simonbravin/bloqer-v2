import type { Prisma } from "@bloqer/database";
import { productCalendarDateUtc } from "@bloqer/utils";
import type { ServiceContext } from "../types";
import { procurementDocumentScope } from "./procurement-company";

/** Fourteen inclusive calendar dates in the product timezone, for Prisma @db.Date. */
export function recentReceiptDates(now = new Date()) {
  const today = productCalendarDateUtc(now);
  const first = new Date(today);
  first.setUTCDate(first.getUTCDate() - 13);
  return { gte: first, lte: today };
}

/** Keep each indicator and its paginated drill-down on the same source scope. */
export function procurementHubFilters(projectId: string, ctx: ServiceContext, projectCompanyId: string | null) {
  const source = procurementDocumentScope(projectId, ctx, projectCompanyId);
  const open = { ...source, closures: { none: { reopenedAt: null } } };
  const requests = {
    openDraft: { ...source, status: "DRAFT" },
    submitted: { ...source, status: "SUBMITTED" },
    awaitingQuotes: {
      ...source, status: "SUBMITTED",
      quotes: { none: { tenantId: ctx.tenantId, status: { in: ["RECEIVED", "SELECTED"] } } },
    },
    quoteSelected: { ...source, status: "QUOTE_SELECTED" },
  } satisfies Record<string, Prisma.PurchaseRequestWhereInput>;
  const orders = {
    draft: { ...source, status: "DRAFT" },
    submitted: { ...source, status: "SUBMITTED" },
    approved: { ...source, status: "APPROVED" },
  } satisfies Record<string, Prisma.PurchaseOrderWhereInput>;
  const confirmedOpen = { ...open, status: "CONFIRMED" } satisfies Prisma.PurchaseOrderWhereInput;
  const partiallyReceived = { ...open, status: "PARTIALLY_RECEIVED" } satisfies Prisma.PurchaseOrderWhereInput;
  return {
    source, requests, orders, confirmedOpen, partiallyReceived, consolidated: !source.companyId,
    awaitingReceipt: { ...open, status: { in: [confirmedOpen.status, partiallyReceived.status] } },
  };
}

type Filters = ReturnType<typeof procurementHubFilters>;
export type ProcurementHubSelection = (
  | { kind: "requests"; metric: keyof Filters["requests"] }
  | { kind: "orders"; metric: keyof Filters["orders"] }
) & { page: number };
