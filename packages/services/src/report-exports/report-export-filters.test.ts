import assert from "node:assert/strict";
import { test } from "node:test";
import {
  parseCompanyPayableExportFilters,
  parseCompanySupplierInvoiceExportFilters,
  parsePortfolioProfitabilityExportFilters,
  parseProjectSupplierReportFilters,
} from "./report-export.service";

test("supplier invoice export defaults to ISSUED for scheduled/API callers", () => {
  assert.deepEqual(parseCompanySupplierInvoiceExportFilters({}), {
    status: "ISSUED",
  });
});

test("supplier invoice export ACTIVE matches Activas list (hides cancelled)", () => {
  assert.deepEqual(parseCompanySupplierInvoiceExportFilters({ status: "ACTIVE" }), {});
});

test("corporate AP export combines the active search with class and issue-date sorting", () => {
  assert.deepEqual(parseCompanySupplierInvoiceExportFilters({
    status: "ACTIVE", class: "OVERHEAD", search: "  FP-00003 ", dir: "asc", kind: "INVOICE",
  }), { class: "OVERHEAD", search: "FP-00003", sortDir: "asc", documentKind: "INVOICE" });
});

test("supplier invoice export accepts ALL for UI parity", () => {
  assert.deepEqual(
    parseCompanySupplierInvoiceExportFilters({
      status: "ALL",
      from: "2026-01-01",
      to: "2026-01-31",
    }),
    {
      includeCancelled: true,
      issueDateFrom: "2026-01-01",
      issueDateTo: "2026-01-31",
    },
  );
});

test("payable export accepts ALL without pending-only fallback", () => {
  assert.deepEqual(parseCompanyPayableExportFilters({ status: "ALL" }), {
    status: undefined,
    pendingOnly: false,
  });
});

test("T25 corporate payables retain list filters and ignore URL scope and pagination", () => {
  assert.deepEqual(parseCompanyPayableExportFilters({
    search: "  Hierros ", dir: "desc", from: "2026-12-01", to: "2026-12-15",
    companyId: "other", projectId: "other", page: "2", pageSize: "20",
  }), {
    status: undefined, pendingOnly: true, search: "Hierros", sortDir: "desc",
    dueDateFrom: "2026-12-01", dueDateTo: "2026-12-15",
  });
});

test("portfolio export preserves the browser's devengado and certificado bases", () => {
  assert.deepEqual(parsePortfolioProfitabilityExportFilters({
    status: "ACTIVE",
    costLayer: "accrued",
    revenueBasis: "certified",
  }), { status: "ACTIVE", costLayer: "accrued", revenueBasis: "certified" });
});

test("supplier exports retain the selected currency and date range", () => {
  assert.deepEqual(parseProjectSupplierReportFilters({
    dateFrom: "2026-09-01",
    dateTo: "2026-09-30",
    currency: "USD",
  }), { dateFrom: "2026-09-01", dateTo: "2026-09-30", currency: "USD" });
});
