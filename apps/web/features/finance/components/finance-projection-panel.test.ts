import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { ConsolidatedCashProjectionReport, FinanceProjectionSummary } from "@bloqer/services";
import { FinanceProjectionPanel, type FinanceProjectionView } from "./finance-projection-panel";

const projection: FinanceProjectionSummary = {
  dateFrom: "2026-01-31", dateTo: "2026-05-01",
  href: "/finanzas/cuentas-por-pagar", moduleWarnings: [],
  rows: [{
    currency: "ARS", cashBalance: "170.00", expectedOutflows90d: "3.00",
    projectedBalance: "167.00", isNegative: false, openPayableCount: 1,
  }],
};

function report(): ConsolidatedCashProjectionReport {
  const total = { expectedInflows: "70.00", expectedOutflows: "250.00", receivableOpenCount: 2, payableOpenCount: 2 };
  return {
    dateFrom: "2026-01-31", dateTo: "2026-05-01", timeZone: "America/Argentina/Buenos_Aires",
    unbilled: { currencies: [], items: [] },
    scope: {
      obligationCompanyId: "A", projectsRestrictedByMembership: true, treasuryTenantWide: true,
      cashIncludesFutureMovements: false,
    },
    warnings: ["Solo incluye las obras asignadas."], sectionsExcluded: [],
    rows: [{
      ...total, currency: "ARS", cashBalance: "170.00", projectedBalance: "-10.00",
      office: { expectedInflows: "10.00", expectedOutflows: "3.00", receivableOpenCount: 1, payableOpenCount: 1 },
      projects: { expectedInflows: "60.00", expectedOutflows: "247.00", receivableOpenCount: 1, payableOpenCount: 1 },
      buckets: [{ ...total, periodKey: "2026-01", periodLabel: "ene 2026", projectedBalance: "-10.00" }],
    }],
  };
}

function html(view: FinanceProjectionView) {
  return renderToStaticMarkup(createElement(FinanceProjectionPanel, { projection, view }));
}

test("office is the default and both projection links preserve the trend and month selection", () => {
  const panel = html({ trend: "caja", months: "6" });
  assert.match(panel, /href="\/finanzas\?months=6&amp;trend=caja&amp;proyeccion=consolidada#proyeccion-liquidez"/);
  assert.match(panel, /href="\/finanzas\?months=6&amp;trend=caja#proyeccion-liquidez"/);
  assert.match(panel, /Pagos de Oficina/);
  assert.match(panel, /Ver obligaciones/);
  assert.match(panel, /167,00/);
  assert.doesNotMatch(panel, /Cobros pendientes/);
});

test("the selected consolidated view displays the scope, dates, signed balances and origin detail", () => {
  const panel = html({ consolidated: report() });
  assert.match(panel, /Cobros pendientes/);
  assert.match(panel, /Pagos pendientes/);
  assert.match(panel, /Solo incluye las obras asignadas/);
  assert.match(panel, /31\/01\/2026 al 01\/05\/2026/);
  assert.match(panel, /Detalle por origen y mes · ARS/);
  assert.match(panel, /ene 2026/);
  assert.match(panel, /247,00/);
  assert.match(panel, /text-destructive/);
  assert.doesNotMatch(panel, /167,00|Ver obligaciones/);
});

test("unbilled is separate by currency, shows the draft and does not alter the issued projection", () => {
  const consolidated = report();
  const row = {
    certificationId: "cert", code: "CERT-002", projectId: "work", projectName: "Demo Sur",
    periodEnd: "2026-09-30", issueDate: "2026-10-02", currency: "ARS", amount: "2520000.00",
  };
  consolidated.unbilled = {
    currencies: [
      { currency: "ARS", amount: "2520000.00", count: 1 },
      { currency: "USD", amount: "15.50", count: 1 },
    ],
    items: [
      { ...row, draftInvoiceId: null },
      { ...row, code: "CERT-003", certificationId: "second", currency: "USD", amount: "15.50", draftInvoiceId: "draft" },
    ],
  };
  const panel = html({ consolidated });
  assert.match(panel, /Certificado por facturar/);
  assert.match(panel, /Ver pendientes de facturación \(2\)/);
  assert.match(panel, /Demo Sur · CERT-002/);
  assert.match(panel, /30\/09\/2026 · Emisión 02\/10\/2026/);
  assert.match(panel, /2\.520\.000,00/);
  assert.match(panel, /15,50/);
  assert.match(panel, /href="\/proyectos\/work\/certificaciones\/cert"/);
  assert.match(panel, /href="\/proyectos\/work\/facturas\/draft"/);
  assert.equal(panel.match(/Ver factura en borrador<\/a>/g)?.length, 1);
  assert.match(panel, /70,00/);
  assert.match(panel, /10,00/);
  assert.doesNotMatch(panel, /2\.520\.070/);
});

test("unavailable billing does not report an empty queue or expose document links", () => {
  const consolidated = report();
  assert.match(html({ consolidated }), /No hay certificaciones aprobadas/);
  consolidated.unbilled = null;
  const panel = html({ consolidated });
  assert.match(panel, /Información no disponible/);
  assert.doesNotMatch(panel, /No hay certificaciones aprobadas|\/certificaciones\/|Ver pendientes de facturación/);
});

test("only future ledger entries highlight the warning and replace today's cash label", () => {
  const consolidated = report();
  const normal = html({ consolidated });
  assert.match(normal, /Caja hoy/);
  assert.doesNotMatch(normal, /role="note"|Saldo registrado/);
  consolidated.scope.cashIncludesFutureMovements = true;
  consolidated.warnings.unshift("El saldo inicial incluye movimientos con fecha futura.");
  const warned = html({ consolidated });
  assert.match(warned, /role="note"[^>]*>El saldo inicial incluye movimientos con fecha futura/);
  assert.match(warned, /Saldo registrado/);
  assert.match(warned, /Solo incluye las obras asignadas/);
  assert.doesNotMatch(warned, /Caja hoy/);
});

test("a failed or partial consolidated view never substitutes office totals or a zero for missing data", () => {
  const missing = html({ consolidated: null });
  assert.match(missing, /No se pudo cargar/);
  assert.doesNotMatch(missing, /167,00/);
  const partial = report();
  partial.sectionsExcluded.push({ module: "TREASURY", section: "cash_balance", reason: "MISSING_PERMISSION" });
  const row = partial.rows[0]!;
  row.cashBalance = row.projectedBalance = row.buckets[0]!.projectedBalance = null;
  const panel = html({ consolidated: partial });
  assert.match(panel, /El guion indica que falta información/);
  assert.equal(panel.match(/—/g)?.length, 3);
  assert.doesNotMatch(panel, /167,00|170,00/);
});
