import { closureLineSnapshotSchema } from "../procurement/purchase-order-closure-calc";
import { z } from "zod";

import {
  Prisma,
  prisma,
  readProjectProgressBaseline,
  readProjectProgressEvidence,
  type ProjectProgressEvidence,
  type ProjectProgressSourceAccess,
} from "@bloqer/database";
import { can, type PermissionModule } from "@bloqer/domain";
import { calendarPartsInTimeZone, formatCalendarDate } from "@bloqer/utils";

import { suggestCertificationFromProgress } from "../certification/certification-measurement-pure";
import { readCertificationMode } from "../certification/certification-mode";
import {
  isPositiveMoneyDecimal,
  serializeMoneyDecimal,
  serializeQtyDecimal,
  serializeRatePctDecimal,
} from "../finance/money-decimal";
import { requireProjectAccess } from "../security/access";
import {
  getTenantModuleGate,
  assertTenantModuleEnabledWithGate,
} from "../tenant-modules/tenant-module.service";
import { ServiceContext, ServiceError } from "../types";
import { compareWbsCodes } from "../budget/wbs-code-rules";
import { isCrossCompany } from "../company-scope";
import { defaultReportDateRange, monthLabel, parseFilterDate } from "./report-month";
import {
  assertReportCertificationSource,
  contractVersionAt,
  readReportContractBases,
  type ReportContractBasis,
} from "./project-progress-contract-sheets";
import {
  aggregateProjectProgressCoverage,
  projectProgressCostsAt,
  projectProgressPlanPct,
  resolveProjectProgressPhysical,
  type ProjectProgressCostEvent,
} from "./project-progress-pure";
import type {
  ProjectProgressFilters,
  ProjectProgressFinancial,
  ProjectProgressPending,
  ProjectProgressReportResult,
  ProjectProgressRow,
} from "./project-progress.types";

export * from "./project-progress.types";

const ZERO = new Prisma.Decimal(0);
const PENDING_KIND_PRIORITY: Record<string, number> = {
  COST_OVERRUN: 0,
  RECEIVABLE_OVERDUE: 1,
  SCHEDULE_BLOCKED: 2,
  SCHEDULE_DELAYED: 3,
  PHYSICAL_MISSING: 4,
  JOBSITE_PENDING: 5,
  CERTIFICATION_APPROVAL: 6,
  INVOICE_PENDING: 7,
  CERTIFICATION_PENDING: 8,
  COST_UNALLOCATED: 9,
  PHYSICAL_REMAINING: 10,
};
const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  });
const filtersSchema = z.object({
  dateFrom: dateSchema.optional(),
  dateTo: dateSchema.optional(),
  budgetId: z.string().guid().optional(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional(),
});

export function parseProjectProgressFilters(
  raw: Record<string, string | undefined>,
): ProjectProgressFilters {
  const parsed = filtersSchema.safeParse(
    Object.fromEntries(
      Object.entries(raw).filter(([, value]) => value !== "" && value !== undefined),
    ),
  );
  if (!parsed.success)
    throw new ServiceError(
      "VALIDATION",
      "Revisá las fechas, el presupuesto y la moneda del reporte.",
    );
  const result = parsed.data;
  const today = formatCalendarDate(calendarPartsInTimeZone());
  if (result.dateTo && result.dateTo > today)
    throw new ServiceError("VALIDATION", "El corte no puede ser posterior a hoy.");
  if (result.dateFrom && result.dateFrom > (result.dateTo ?? today))
    throw new ServiceError(
      "VALIDATION",
      "El inicio del período debe ser anterior o igual al corte.",
    );
  if (result.dateFrom) {
    const end = result.dateTo ?? today;
    const visibleMonths =
      (Number(end.slice(0, 4)) - Number(result.dateFrom.slice(0, 4))) * 12 +
      Number(end.slice(5, 7)) -
      Number(result.dateFrom.slice(5, 7)) +
      1;
    if (visibleMonths > 120)
      throw new ServiceError(
        "VALIDATION",
        "La ventana de evolución admite hasta 120 meses. Acotá Desde; el acumulado anterior se conserva.",
      );
  }
  return result;
}

export function projectProgressSourceAccess(
  ctx: ServiceContext,
  enabled: (module: PermissionModule) => boolean,
): ProjectProgressSourceAccess {
  const has = (module: PermissionModule) => enabled(module) && can(ctx.roles, "VIEW", module);
  return {
    jobsite: enabled("JOBSITE_LOG") && (has("JOBSITE_LOG") || can(ctx.roles, "VIEW", "PROJECTS")),
    schedule: enabled("SCHEDULE") && (has("SCHEDULE") || can(ctx.roles, "VIEW", "PROJECTS")),
    certifications: has("CERTIFICATIONS"),
    ar: has("AR"),
    costs:
      has("AP") &&
      has("BUDGETS") &&
      (!enabled("PROCUREMENT") || has("PROCUREMENT") || has("PURCHASE_ORDERS")) &&
      (!enabled("SUBCONTRACTS") || has("SUBCONTRACTS")),
    procurement: enabled("PROCUREMENT"),
    subcontracts: enabled("SUBCONTRACTS"),
  };
}

const dateKey = (value: Date) => value.toISOString().slice(0, 10);
const money = serializeMoneyDecimal;
const rate = serializeRatePctDecimal;

type ProgressInvoice = ProjectProgressEvidence["invoices"][number];
type ProgressInvoiceScope = Pick<ProgressInvoice,
  "tenantId" | "companyId" | "projectId" | "clientContactId" | "currency">;

function matchesProgressInvoiceScope(invoice: ProgressInvoiceScope, source: ProgressInvoiceScope) {
  return source.tenantId === invoice.tenantId && source.companyId === invoice.companyId &&
    source.projectId === invoice.projectId && source.clientContactId === invoice.clientContactId &&
    source.currency === invoice.currency;
}

function matchesProgressCollection(
  invoice: ProgressInvoice,
  collection: NonNullable<ProgressInvoice["receivable"]>["collections"][number],
) {
  return collection.companyId === invoice.companyId && collection.clientContactId === invoice.clientContactId &&
    collection.salesInvoiceId === invoice.id;
}

function ratio(numerator: Prisma.Decimal, denominator: Prisma.Decimal) {
  return denominator.gt(0) ? rate(numerator.div(denominator).mul(100)) : null;
}

/** Existing cost-control allocation: invoice line FK, then OC weights; no new cost rule. */
export function projectProgressCostEvents(
  data: ProjectProgressEvidence,
  ids: Set<string>,
  currency: string,
) {
  const events: ProjectProgressCostEvent[] = [];
  let unallocatedCount = 0;
  const foreignDates: string[] = [];
  const incompleteDates: string[] = [];
  function markIncomplete(date: string) {
    incompleteDates.push(date);
  }
  function push(event: ProjectProgressCostEvent, sourceCurrency: string) {
    if (!ids.has(event.wbsNodeId)) {
      if (!event.wbsNodeId) unallocatedCount++;
      return;
    }
    if (sourceCurrency !== currency) {
      foreignDates.push(event.date);
      return;
    }
    events.push(event);
  }
  for (const order of data.orders)
    for (const line of order.lines)
      push(
        {
          wbsNodeId: line.wbsNodeId ?? "",
          date: dateKey(order.issueDate),
          committed: line.lineSubtotal,
          commitmentId: `po-line:${line.id}`,
        },
        order.currency,
      );
  for (const order of data.orders) {
    for (const closure of order.closures ?? []) for (const closed of closure.lines) {
      const line = order.lines.find(l => l.id === closed.purchaseOrderLineId);
      if (!line) throw new ServiceError("CONFLICT", "El cierre tiene líneas ajenas a la OC");
      const released = new Prisma.Decimal(closureLineSnapshotSchema.parse(closed.amountsSnapshot).released.subtotal);
      const eventDate = (at: Date) => formatCalendarDate(calendarPartsInTimeZone(at));
      push({ wbsNodeId: line.wbsNodeId ?? "", date: eventDate(closure.closedAt), committed: released.negated(), commitmentId: `po-line:${line.id}` }, order.currency);
      if (closure.reopenedAt) push({ wbsNodeId: line.wbsNodeId ?? "", date: eventDate(closure.reopenedAt), committed: released, commitmentId: `po-line:${line.id}` }, order.currency);
    }
  }
  for (const sub of data.subcontracts)
    for (const line of sub.lines)
      push(
        {
          wbsNodeId: line.wbsNodeId ?? "",
          date: dateKey(sub.contractDate),
          committed: line.lineTotal,
          commitmentId: `sub-line:${line.id}`,
        },
        sub.currency,
      );
  for (const cert of data.subCerts)
    for (const line of cert.lines)
      push(
        {
          wbsNodeId: line.subcontractLine.wbsNodeId ?? "",
          date: dateKey(cert.certificationDate),
          accrued: line.lineTotal,
          accruedLinked: line.lineTotal,
          commitmentId: `sub-line:${line.subcontractLine.id}`,
        },
        cert.subcontract.currency,
      );
  for (const invoice of data.supplierInvoices) {
    if (invoice.subcontractCertificationId) continue;
    if (
      (invoice.documentKind === "CREDIT_NOTE" || invoice.documentKind === "DEBIT_NOTE") &&
      !invoice.purchaseOrderId &&
      !invoice.lines.some((line) => line.purchaseOrderLineId)
    ) {
      if (
        invoice.lines.length &&
        invoice.lines.every((line) => line.wbsNodeId != null && !ids.has(line.wbsNodeId))
      )
        continue;
      const parent = invoice.referencedSupplierInvoice;
      const signed = (amount: Prisma.Decimal) =>
        invoice.documentKind === "CREDIT_NOTE" ? amount.negated() : amount;
      const sameScope =
        parent &&
        parent.tenantId === invoice.tenantId &&
        parent.companyId === invoice.companyId &&
        parent.projectId === invoice.projectId &&
        parent.currency === invoice.currency &&
        parent.status === "ISSUED" &&
        parent.issueDate <= invoice.issueDate;
      if (!sameScope) {
        markIncomplete(dateKey(invoice.issueDate));
        for (const line of invoice.lines)
          push(
            {
              wbsNodeId: line.wbsNodeId ?? "",
              date: dateKey(invoice.issueDate),
              accrued: signed(line.lineSubtotal),
            },
            invoice.currency,
          );
        continue;
      }
      const commitmentsByWbs = new Map<string, Set<string>>();
      const parentWbs = new Set<string>();
      const addParent = (wbs: string | null, commitment: string | null) => {
        if (!wbs) return;
        parentWbs.add(wbs);
        if (!commitment) return;
        const entries = commitmentsByWbs.get(wbs) ?? new Set<string>();
        entries.add(commitment);
        commitmentsByWbs.set(wbs, entries);
      };
      const parentLinked = parent.lines.some((line) => line.purchaseOrderLineId);
      if (parentLinked)
        for (const line of parent.lines) {
          const wbs = line.purchaseOrderLine?.wbsNodeId ?? line.wbsNodeId;
          if (line.purchaseOrderLineId) addParent(wbs, `po-line:${line.purchaseOrderLineId}`);
          else {
            const matches = parent.purchaseOrder?.lines.filter((p) => p.wbsNodeId === wbs) ?? [];
            if (matches.length) for (const match of matches) addParent(wbs, `po-line:${match.id}`);
            else addParent(wbs, null);
          }
        }
      else if (parent.purchaseOrder)
        for (const line of parent.purchaseOrder.lines)
          addParent(line.wbsNodeId, `po-line:${line.id}`);
      else if (parent.subcontractCertification)
        for (const line of parent.subcontractCertification.lines)
          addParent(line.subcontractLine.wbsNodeId, `sub-line:${line.subcontractLine.id}`);
      else for (const line of parent.lines) addParent(line.wbsNodeId, null);
      for (const line of invoice.lines) {
        const wbsNodeId = line.wbsNodeId ?? "";
        if (wbsNodeId && !ids.has(wbsNodeId)) continue;
        const commitments = commitmentsByWbs.get(wbsNodeId);
        const attributable = parentWbs.has(wbsNodeId) && (!commitments || commitments.size <= 1);
        if (!attributable) markIncomplete(dateKey(invoice.issueDate));
        const commitmentId =
          attributable && commitments?.size === 1 ? [...commitments][0] : undefined;
        const amount = signed(line.lineSubtotal);
        push(
          {
            wbsNodeId,
            date: dateKey(invoice.issueDate),
            accrued: amount,
            ...(commitmentId ? { accruedLinked: amount, commitmentId } : {}),
          },
          invoice.currency,
        );
      }
      if (!invoice.lines.length) {
        markIncomplete(dateKey(invoice.issueDate));
        unallocatedCount++;
      }
      continue;
    }
    const signed = (value: Prisma.Decimal) =>
      invoice.documentKind === "CREDIT_NOTE" ? value.negated() : value;
    const po = invoice.purchaseOrder;
    const anyLinked = invoice.lines.some((line) => line.purchaseOrderLineId);
    if (po && !anyLinked) {
      const base = po.lines.reduce((sum, line) => sum.plus(line.lineSubtotal), ZERO);
      const amount = signed(
        invoice.lines.length
          ? invoice.lines.reduce((sum, line) => sum.plus(line.lineSubtotal), ZERO)
          : invoice.totalAmount,
      );
      if (!base.gt(0)) {
        unallocatedCount++;
        continue;
      }
      for (const line of po.lines) {
        const share = amount.mul(line.lineSubtotal).div(base);
        push(
          {
            wbsNodeId: line.wbsNodeId ?? "",
            date: dateKey(invoice.issueDate),
            accrued: share,
            accruedLinked: share,
            commitmentId: `po-line:${line.id}`,
          },
          invoice.currency,
        );
      }
    } else if (invoice.lines.length) {
      for (const line of invoice.lines) {
        const wbsNodeId = line.purchaseOrderLine?.wbsNodeId ?? line.wbsNodeId ?? "";
        const amount = signed(line.lineSubtotal);
        if (line.purchaseOrderLineId) {
          push(
            {
              wbsNodeId,
              date: dateKey(invoice.issueDate),
              accrued: amount,
              accruedLinked: amount,
              commitmentId: `po-line:${line.purchaseOrderLineId}`,
            },
            invoice.currency,
          );
        } else {
          push({ wbsNodeId, date: dateKey(invoice.issueDate), accrued: amount }, invoice.currency);
          const related = po?.lines.filter((l) => l.wbsNodeId === wbsNodeId) ?? [];
          const relatedBase = related.reduce((s, l) => s.plus(l.lineSubtotal), ZERO);
          if (relatedBase.gt(0))
            for (const l of related)
              push(
                {
                  wbsNodeId,
                  date: dateKey(invoice.issueDate),
                  accruedLinked: amount.mul(l.lineSubtotal).div(relatedBase),
                  commitmentId: `po-line:${l.id}`,
                },
                invoice.currency,
              );
        }
      }
    } else unallocatedCount++;
  }
  for (const payment of data.payments) {
    const invoice = payment.supplierInvoice;
    const anyLinked = invoice.lines.some((line) => line.purchaseOrderLineId);
    const shares = anyLinked
      ? invoice.lines.map((line) => ({
          id: line.purchaseOrderLine?.wbsNodeId ?? line.wbsNodeId,
          amount: line.lineTotal,
        }))
      : invoice.purchaseOrder
        ? invoice.purchaseOrder.lines.map((line) => ({
            id: line.wbsNodeId,
            amount: line.lineTotal,
          }))
        : invoice.subcontractCertification
          ? invoice.subcontractCertification.lines.map((line) => ({
              id: line.subcontractLine.wbsNodeId,
              amount: line.lineTotal,
            }))
          : invoice.lines.map((line) => ({ id: line.wbsNodeId, amount: line.lineTotal }));
    const total = shares.reduce((sum, share) => sum.plus(share.amount), ZERO);
    if (!total.gt(0)) {
      unallocatedCount++;
      continue;
    }
    for (const share of shares)
      push(
        {
          wbsNodeId: share.id ?? "",
          date: dateKey(payment.paymentDate),
          paid: payment.amount.mul(share.amount).div(total),
        },
        payment.currency,
      );
  }
  return {
    events,
    unallocatedCount,
    foreignCount: foreignDates.length,
    incompleteCount: incompleteDates.length,
    foreignDates,
    incompleteDates,
  };
}

export async function getProjectProgressReport(
  projectId: string,
  rawFilters: ProjectProgressFilters,
  ctx: ServiceContext,
): Promise<ProjectProgressReportResult> {
  if (!can(ctx.roles, "VIEW", "PROJECTS") && !can(ctx.roles, "VIEW", "BUDGETS"))
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver avances del proyecto.");
  const filters = parseProjectProgressFilters(rawFilters);
  const project = await requireProjectAccess(projectId, ctx);
  if (isCrossCompany(project.companyId, ctx))
    throw new ServiceError("FORBIDDEN", "El proyecto pertenece a otra empresa.");
  const gate = await getTenantModuleGate(ctx);
  assertTenantModuleEnabledWithGate(gate, "PROJECTS");
  assertTenantModuleEnabledWithGate(gate, "BUDGETS");
  const scope = {
    tenantId: ctx.tenantId,
    companyId: project.companyId,
    activeCompanyId: project.companyId ?? ctx.companyId,
    projectId,
  };
  const baseline = await readProjectProgressBaseline(scope);
  if (!baseline.project) throw new ServiceError("NOT_FOUND", "Proyecto no encontrado.");
  if (!baseline.budgets.length) return { type: "NO_APPROVED_BUDGETS" };
  if (filters.budgetId && !baseline.budgets.some((b) => b.id === filters.budgetId))
    throw new ServiceError("NOT_FOUND", "Presupuesto no encontrado o fuera del alcance vigente.");
  const candidates = filters.budgetId
    ? baseline.budgets.filter((b) => b.id === filters.budgetId)
    : baseline.budgets;
  const availableCurrencies = [...new Set(baseline.budgets.map((b) => b.currency))].sort();
  const selectedCurrencies = [...new Set(candidates.map((b) => b.currency))].sort();
  const currency =
    filters.currency ?? (selectedCurrencies.includes("ARS") ? "ARS" : selectedCurrencies[0]!);
  if (!selectedCurrencies.includes(currency))
    throw new ServiceError("VALIDATION", "La moneda no corresponde al alcance seleccionado.");
  const budgets = candidates.filter((b) => b.currency === currency);
  const budgetIds = budgets.map((b) => b.id);
  const defaults = defaultReportDateRange(12);
  const dateTo = filters.dateTo ?? defaults.dateTo;
  const dateFrom =
    filters.dateFrom ??
    (dateTo < defaults.dateFrom ? `${dateTo.slice(0, 4)}-01-01` : defaults.dateFrom);
  const scheduleQuery = new URLSearchParams({ dateFrom, dateTo, currency });
  if (filters.budgetId) scheduleQuery.set("budgetId", filters.budgetId);
  const scheduleHref = `/proyectos/${projectId}/cronograma?${scheduleQuery}`;
  const openingDate = new Date(`${dateFrom}T00:00:00Z`);
  openingDate.setUTCDate(openingDate.getUTCDate() - 1);
  const openingCut = dateKey(openingDate);
  const access = projectProgressSourceAccess(ctx, (module) => gate.isEnabled(module));
  const budgetAmounts = can(ctx.roles, "VIEW", "BUDGETS");
  const mode = access.certifications ? await readCertificationMode(prisma, projectId, ctx) : null;
  const official = mode?.mode === "OFFICIAL";
  const contractBases = access.certifications
    ? await readReportContractBases(projectId, budgets, { ...ctx, companyId: scope.activeCompanyId })
    : new Map<string, ReportContractBasis>();
  const data = await readProjectProgressEvidence(
    scope,
    budgetIds,
    parseFilterDate(dateTo, true),
    access,
  );
  const nodes = data.nodes.sort((a, b) => compareWbsCodes(a.code, b.code));
  if (nodes.some((node) => node.costItem && node.costItem.budgetId !== node.budgetId))
    throw new ServiceError(
      "CONFLICT",
      "Hay partidas con costos vinculados a otro presupuesto. Revisá su trazabilidad antes de consultar los avances.",
    );
  const ids = new Set(nodes.map((node) => node.id));
  const costData = projectProgressCostEvents(data, ids, currency);
  const costAvailabilityAt = (cut: string) => {
    const costsAvailable = access.costs && !costData.foreignDates.some((date) => date <= cut);
    return {
      costsAvailable,
      exposureAvailable: costsAvailable && !costData.incompleteDates.some((date) => date <= cut),
    };
  };
  const { costsAvailable, exposureAvailable } = costAvailabilityAt(dateTo);
  const notes = [
    "Acumulados desde el inicio hasta el corte; el período seleccionado no reinicia los saldos.",
    "Las fechas de ejecución y documentos se leen con sus estados actuales; este reporte no reconstruye estados históricos.",
    "La curva planificada es una referencia del plan actual, ponderada por el mismo costo directo que el físico; no es una línea base histórica.",
    "Facturado y cobrado incluyen impuestos según comprobantes; certificado usa el importe contractual. Sus diferencias no son automáticamente un saldo.",
    "AR incluye comprobantes vinculados a las certificaciones del alcance; ventas directas sin presupuesto vinculado quedan fuera de esta comparación contractual.",
    "Cronograma completo actual del proyecto (no acotado por presupuesto/corte). Sus tareas pendientes describen la situación de hoy.",
    "Los pendientes comerciales son acciones actuales: descuentan certificaciones y facturas vigentes incluso posteriores al corte; no reconstruyen una bandeja histórica.",
  ];
  const warnings: string[] = [];
  if (mode?.mixed)
    warnings.push("Hay antecedentes de ambas modalidades. Revisá las certificaciones históricas con Administración.");
  if (official && budgets.some((budget) => !contractBases.has(budget.id)))
    warnings.push("Los presupuestos internos sin planilla oficial aportan costos y avance físico. Su cotización no se suma a la venta contractual.");
  if (contractBases.size) {
    warnings.push(
      "En los presupuestos con planilla contractual, el certificado se computa una sola vez en el total. Las partidas de la EDT conservan sus costos y avance físico, sin distribuir ventas ni sugerir importes por certificar.",
    );
    const versions = [...contractBases.values()].map((basis) => contractVersionAt(basis, dateTo));
    if (versions.some((version) => !version)) {
      warnings.push("No hay una base contractual vigente y accesible al corte. Se omiten la venta global y su porcentaje certificado.");
    } else if (versions.some((version) => !version?.sheetId)) {
      warnings.push("Hay una adenda firmada sin planilla publicada. La venta incluye su monto vigente.");
    }
  } else if (budgetAmounts && !access.certifications) {
    notes.push("La venta corresponde al presupuesto operativo. La fuente de certificación no está disponible.");
  }
  const excludedDirectSalesHref = data.hasDirectSales ? `/proyectos/${projectId}/facturas` : null;
  if (excludedDirectSalesHref)
    warnings.push(
      "Hay facturas de venta directa sin certificación vinculada. Se consultan en Facturas y quedan fuera de la comparación contractual.",
    );
  if (costData.incompleteCount)
    warnings.push(
      "Hay notas de crédito o débito sin un vínculo inequívoco al compromiso de la factura de origen. El devengado con EDT se conserva; la exposición afectada no se calcula hasta revisar la trazabilidad.",
    );
  const sectionsExcluded: string[] = [];
  if (access.costs) {
    for (const [enabled, label, source] of [
      [access.procurement, "Compras", "órdenes de compra"],
      [access.subcontracts, "Subcontratos", "contratos y certificaciones de subcontrato"],
    ] as const) {
      if (enabled) continue;
      sectionsExcluded.push(`${label}: módulo deshabilitado; no se incluyen ${source}.`);
      warnings.push(
        `${label}: módulo deshabilitado; las capas de costo y exposición incluyen únicamente las fuentes habilitadas.`,
      );
    }
  }
  if (candidates.length !== budgets.length)
    warnings.push(
      "El alcance se presenta por moneda original. Otros presupuestos en distinta moneda no se suman a esta vista.",
    );
  if (costData.foreignCount)
    warnings.push(
      "Hay documentos de costo de otra moneda en las partidas seleccionadas. Las capas de costo no son comparables y se muestran sin calcular.",
    );
  for (const [key, label] of [
    ["jobsite", "Libro de obra"],
    ["schedule", "Cronograma"],
    ["certifications", "Certificaciones"],
    ["ar", "Facturación y cobranzas"],
    ["costs", "Costos"],
  ] as const) {
    if (!access[key])
      sectionsExcluded.push(`${label}: fuente no disponible por permisos o módulos habilitados.`);
  }
  if (!budgetAmounts)
    sectionsExcluded.push("Importes presupuestados: requiere permiso de presupuestos.");
  const measurements = new Map<string, { date: string; pct: string | null; qty: string }[]>();
  for (const log of data.logs)
    if (log.status === "APPROVED")
      for (const p of log.progress) {
        const entries = measurements.get(p.wbsNodeId) ?? [];
        entries.push({
          date: dateKey(log.logDate),
          pct: p.physicalPct == null ? null : rate(p.physicalPct),
          qty: serializeQtyDecimal(p.quantityCompleted),
        });
        measurements.set(p.wbsNodeId, entries);
      }
  const activeSchedule = data.scheduleItems.filter((item) => item.status !== "CANCELLED");
  const activeParentIds = new Set(activeSchedule.map((item) => item.parentId));
  const allParentIds = new Set(data.scheduleItems.map((item) => item.parentId));
  const leaves = activeSchedule.filter((item) => !activeParentIds.has(item.id));
  const tasks = leaves.filter((item) => item.type === "TASK");
  const tasksByWbs = new Map<string, typeof tasks>();
  for (const task of tasks) {
    if (allParentIds.has(task.id)) continue; // Former container dates are stale rollups.
    for (const link of task.wbsLinks) {
      const entries = tasksByWbs.get(link.wbsNodeId) ?? [];
      entries.push(task);
      tasksByWbs.set(link.wbsNodeId, entries);
    }
  }
  const budgetCost = nodes.reduce(
    (sum, node) => sum.plus(node.costItem?.totalCostDirect ?? ZERO),
    ZERO,
  );
  const operationalNodes = official ? [] : nodes.filter((node) => !contractBases.has(node.budgetId));
  const operationalSale = operationalNodes.reduce(
    (sum, node) => sum.plus(node.costItem?.totalSalePrice ?? ZERO),
    ZERO,
  );
  const budgetsWithItems = new Set(operationalNodes.map((node) => node.budgetId));
  const operationalBaseComplete =
    (official || budgetIds.every((id) => contractBases.has(id) || budgetsWithItems.has(id))) &&
    operationalNodes.every((node) => node.costItem != null && node.costItem.totalCostDirect.gte(0));
  function saleAt(cut: string) {
    if (!budgetAmounts || !operationalBaseComplete || (official && !contractBases.size)) return null;
    let sale = operationalSale;
    for (const basis of contractBases.values()) {
      const version = contractVersionAt(basis, cut);
      if (!version) return null;
      sale = sale.plus(version.amount);
    }
    return sale;
  }
  const budgetBaseComplete =
    nodes.length > 0 &&
    nodes.every((node) => node.costItem != null && node.costItem.totalCostDirect.gte(0));
  if (!budgetBaseComplete || !operationalBaseComplete)
    warnings.push(
      "Base presupuestaria incompleta. No se calculan los indicadores globales que dependen de partidas faltantes o sin costo directo válido.",
    );
  const activeCerts = data.certifications.filter(
    (c) => c.status === "ISSUED" || c.status === "APPROVED",
  );
  const nativeInvoices = data.invoices.filter((i) => i.currency === currency);
  const invalidSettlementDates = nativeInvoices.flatMap((invoice) => {
    const receivable = invoice.receivable;
    if (!receivable || receivable.status === "CANCELLED" ||
      !matchesProgressInvoiceScope(invoice, receivable)) return [dateKey(invoice.issueDate)];

    const badCollections = receivable.collections.filter((collection) => !matchesProgressCollection(invoice, collection));
    const badCredits = receivable.creditApplications.filter((credit) => {
      const note = credit.creditNoteSalesInvoice;
      return credit.companyId !== invoice.companyId || !matchesProgressInvoiceScope(invoice, note) ||
        note.documentKind !== "CREDIT_NOTE" || note.referencedSalesInvoiceId !== invoice.id;
    });
    return [
      ...badCollections.map((collection) => dateKey(collection.collectionDate)),
      ...badCredits.map((credit) => dateKey(credit.creditNoteSalesInvoice.issueDate)),
    ];
  });
  const arAvailabilityAt = (cut: string) =>
    access.ar &&
    data.invoices
      .filter((invoice) => dateKey(invoice.issueDate) <= cut)
      .every((invoice) => {
        if (invoice.currency !== currency) return false;
        const receivable = invoice.receivable;
        if (!receivable || !matchesProgressInvoiceScope(invoice, receivable)) return true;
        return receivable.collections.every((collection) =>
          dateKey(collection.collectionDate) > cut || !matchesProgressCollection(invoice, collection) ||
          collection.currency === currency,
        );
      });
  const settlementAvailableAt = (cut: string) =>
    arAvailabilityAt(cut) && !invalidSettlementDates.some((date) => date <= cut);
  const arAvailable = arAvailabilityAt(dateTo);
  if (access.ar && !arAvailable)
    warnings.push(
      "Hay facturas o cobranzas de otra moneda en el alcance. La sección AR está incompleta y no se calcula sin una conversión comparable.",
    );
  if (access.ar && invalidSettlementDates.some((date) => date <= dateTo))
    warnings.push(
      "Hay cuentas por cobrar, cobranzas o notas de crédito cuya relación con la factura no se pudo comprobar. Los cobros y saldos afectados no se calculan hasta revisar la trazabilidad.",
    );
  const physicalAt = (cut: string) =>
    nodes.map((node) => ({
      node,
      value: resolveProjectProgressPhysical(
        measurements.get(node.id) ?? [],
        node.costItem == null ? null : serializeQtyDecimal(node.costItem.quantity),
        cut,
      ),
    }));
  const planAt = (cut: string) =>
    nodes.map((node) => {
      const mapped = tasksByWbs.get(node.id) ?? [];
      const task = mapped.length === 1 ? mapped[0] : null;
      return {
        cost: node.costItem == null ? null : node.costItem.totalCostDirect.toFixed(4),
        pct: task
          ? projectProgressPlanPct(
              task.startDate ? dateKey(task.startDate) : null,
              task.endDate ? dateKey(task.endDate) : null,
              cut,
            )
          : null,
      };
    });
  const physicalCoverage = (rows: ReturnType<typeof physicalAt>) =>
    aggregateProjectProgressCoverage(
      rows.map(({ node, value }) => ({
        cost: node.costItem == null ? null : node.costItem.totalCostDirect.toFixed(4),
        ...value,
      })),
      access.jobsite,
    );
  const financialAt = (cut: string): ProjectProgressFinancial => {
    const budgetSale = saleAt(cut);
    const { costsAvailable, exposureAvailable } = costAvailabilityAt(cut);
    const arAvailable = arAvailabilityAt(cut);
    const settlementAvailable = settlementAvailableAt(cut);
    const certified = activeCerts
      .filter((c) => dateKey(c.issueDate ?? c.periodEnd) <= cut)
      .reduce((sum, c) => sum.plus(c.totalAmount), ZERO);
    const invoices = nativeInvoices.filter((i) => dateKey(i.issueDate) <= cut);
    const invoiced = invoices.reduce((sum, i) => sum.plus(i.totalAmount), ZERO);
    let collected = ZERO;
    let balance = ZERO;
    let overdue = ZERO;
    for (const invoice of settlementAvailable ? invoices : []) {
      if (!invoice.receivable || invoice.receivable.status === "CANCELLED") continue;
      const collections = invoice.receivable.collections
        .filter((c) => c.currency === currency && dateKey(c.collectionDate) <= cut)
        .reduce((sum, c) => sum.plus(c.amount), ZERO);
      const credits = invoice.receivable.creditApplications
        .filter((c) => dateKey(c.creditNoteSalesInvoice.issueDate) <= cut)
        .reduce((sum, c) => sum.plus(c.amount), ZERO);
      collected = collected.plus(collections);
      const remaining = Prisma.Decimal.max(
        ZERO,
        invoice.receivable.originalAmount.minus(collections).minus(credits),
      );
      balance = balance.plus(remaining);
      if (dateKey(invoice.dueDate) < cut) overdue = overdue.plus(remaining);
    }
    const costs = projectProgressCostsAt(costData.events, cut);
    const accrued = [...costs.values()].reduce((sum, row) => sum.plus(row.accrued), ZERO);
    const exposure = [...costs.values()].reduce((sum, row) => sum.plus(row.exposure), ZERO);
    const paid = [...costs.values()].reduce((sum, row) => sum.plus(row.paid), ZERO);
    return {
      budgetSale: budgetSale ? money(budgetSale) : null,
      budgetCost: budgetAmounts && budgetBaseComplete ? money(budgetCost) : null,
      certified: access.certifications ? money(certified) : null,
      invoiced: arAvailable ? money(invoiced) : null,
      collected: settlementAvailable ? money(collected) : null,
      receivableBalance: settlementAvailable ? money(balance) : null,
      overdueBalance: settlementAvailable ? money(overdue) : null,
      costAccrued: costsAvailable ? money(accrued) : null,
      costExposure: exposureAvailable ? money(exposure) : null,
      costPaid: costsAvailable ? money(paid) : null,
      certifiedPct:
        access.certifications && budgetSale
          ? ratio(certified, budgetSale)
          : null,
      costAccruedPct: costsAvailable && budgetBaseComplete ? ratio(accrued, budgetCost) : null,
      costExposurePct: exposureAvailable && budgetBaseComplete ? ratio(exposure, budgetCost) : null,
      costPaidPct: costsAvailable && budgetBaseComplete ? ratio(paid, budgetCost) : null,
      collectionPct: settlementAvailable ? ratio(collected, invoiced) : null,
    };
  };
  const physicalRows = physicalAt(dateTo);
  const physical = physicalCoverage(physicalRows);
  const plan = aggregateProjectProgressCoverage(planAt(dateTo), access.schedule);
  if (physical.hasLegacy)
    warnings.push(
      "Hay porcentajes físicos anteriores al 01/06/2026 con semántica ambigua: requieren revisión y no integran el avance validado.",
    );
  if (physical.invalidCount)
    warnings.push(
      "Hay mediciones ambiguas o fuera del alcance: se conserva su evidencia y no se validan.",
    );
  if (physical.zeroCostCount)
    warnings.push(
      `${physical.zeroCostCount} partida(s) sin peso de costo directo; visibles en detalle, no aportan al porcentaje ponderado.`,
    );
  if (access.jobsite && physical.pct == null)
    warnings.push(
      "El físico global no está validado: revisá cobertura y base. El avance observado conserva el alcance sin medir en el denominador.",
    );
  if (access.schedule && plan.pct == null)
    warnings.push(
      "Referencia del plan incompleta: se requiere una tarea primaria inequívoca y fechas válidas por partida con peso.",
    );
  const pending: ProjectProgressPending[] = [];
  const costs = projectProgressCostsAt(costData.events, dateTo);
  const budgetById = new Map(budgets.map((b) => [b.id, b]));
  const budgetByWbs = new Map(nodes.map((node) => [node.id, node.budgetId]));
  const certifiedByWbs = new Map<
    string,
    { qty: Prisma.Decimal; amount: Prisma.Decimal; currentQty: Prisma.Decimal }
  >();
  for (const cert of activeCerts) {
    const budget = budgetById.get(cert.budgetId);
    if (!budget || (budget.companyId && cert.companyId && budget.companyId !== cert.companyId))
      throw new ServiceError("CONFLICT", "La certificación no pertenece al alcance del presupuesto.");
    assertReportCertificationSource(cert, contractBases.get(cert.budgetId), ctx.tenantId);
    if (cert.contractSheetId) continue;
    const includedAtCut = dateKey(cert.issueDate ?? cert.periodEnd) <= dateTo;
    for (const line of cert.lines) {
      if (!line.wbsNodeId || budgetByWbs.get(line.wbsNodeId) !== cert.budgetId)
        throw new ServiceError("CONFLICT", "La partida certificada no pertenece al presupuesto.");
      const totals = certifiedByWbs.get(line.wbsNodeId) ?? {
        qty: ZERO,
        amount: ZERO,
        currentQty: ZERO,
      };
      totals.currentQty = totals.currentQty.plus(line.currentQty);
      if (includedAtCut) {
        totals.qty = totals.qty.plus(line.currentQty);
        totals.amount = totals.amount.plus(line.periodAmount);
      }
      certifiedByWbs.set(line.wbsNodeId, totals);
    }
  }
  const rows: ProjectProgressRow[] = physicalRows.map(({ node, value }) => {
    const ci = node.costItem;
    const operational = !official && !contractBases.has(node.budgetId);
    const certTotals = certifiedByWbs.get(node.id);
    const certQty = certTotals?.qty ?? ZERO;
    const certAmount = certTotals?.amount ?? ZERO;
    const currentCertifiedQty = certTotals?.currentQty ?? ZERO;
    const suggestion =
      value.pct != null && ci && access.certifications && operational && mode?.mode === "BLOQER"
        ? suggestCertificationFromProgress({
            progressPct: rate(value.pct),
            budgetQty: serializeQtyDecimal(ci.quantity),
            previousQty: serializeQtyDecimal(currentCertifiedQty),
            unitSalePrice: ci.unitSalePrice.toFixed(4),
          })
        : null;
    const rowCost = costs.get(node.id);
    const issues = access.jobsite ? [...value.issues] : [];
    if (!ci) issues.push("Sin base presupuestaria de costo/cantidad.");
    if (ci?.totalCostDirect.isZero())
      issues.push("Partida sin peso en el avance global (costo directo cero).");
    const mapped = tasksByWbs.get(node.id) ?? [];
    const task = mapped.length === 1 ? mapped[0] : null;
    const taskHref = task ? `${scheduleHref}&itemId=${task.id}` : scheduleHref;
    const planPct = task
      ? projectProgressPlanPct(task.startDate && dateKey(task.startDate), task.endDate && dateKey(task.endDate), dateTo)
      : null;
    if (access.schedule && planPct == null)
      issues.push("Sin tarea primaria inequívoca con fechas para el plan comparable.");
    const href = `/proyectos/${projectId}/control-costos/${node.id}`;
    if (exposureAvailable && ci && rowCost?.exposure.gt(ci.totalCostDirect))
      pending.push({
        id: `cost-overrun-${node.id}`,
        kind: "COST_OVERRUN",
        title: `${node.code} · ${node.name}`,
        detail:
          "La exposición de costo documentada supera el costo directo presupuestado de la partida.",
        href,
        amount: money(rowCost.exposure.minus(ci.totalCostDirect)),
      });
    if (access.jobsite && value.pct == null)
      pending.push({
        id: `physical-${node.id}`,
        kind: "PHYSICAL_MISSING",
        title: `${node.code} · ${node.name}`,
        detail: value.issues.join(" "),
        href: `/proyectos/${projectId}/libro-obra`,
      });
    if (value.pct?.lt(100))
      pending.push({
        id: `remaining-${node.id}`,
        kind: "PHYSICAL_REMAINING",
        title: `${node.code} · ${node.name}`,
        detail: `Pendiente físico: ${rate(new Prisma.Decimal(100).minus(value.pct))}%.`,
        href: access.schedule ? taskHref : `/proyectos/${projectId}/libro-obra`,
      });
    if (suggestion && new Prisma.Decimal(suggestion.quantity).gt(0))
      pending.push({
        id: `certify-${node.id}`,
        kind: "CERTIFICATION_PENDING",
        title: `${node.code} · ${node.name}`,
        detail:
          "Ejecución aprobada al corte pendiente de medir; descuenta todas las certificaciones vigentes, incluidas las posteriores al corte. Sugerencia revisable.",
        href: `/proyectos/${projectId}/certificaciones`,
        ...(budgetAmounts ? { amount: suggestion.amount } : {}),
        qty: suggestion.quantity,
        unit: ci?.unit ?? "",
      });
    return {
      wbsNodeId: node.id,
      wbsCode: node.code,
      wbsName: node.name,
      budgetId: node.budgetId,
      budgetName: budgetById.get(node.budgetId)!.name,
      unit: ci?.unit ?? "",
      budgetQty: ci ? serializeQtyDecimal(ci.quantity) : null,
      budgetCost: budgetAmounts && ci ? money(ci.totalCostDirect) : null,
      budgetSale: budgetAmounts && ci && operational ? money(ci.totalSalePrice) : null,
      physicalPct: value.pct == null ? null : rate(value.pct),
      physicalQty:
        access.jobsite && measurements.has(node.id) ? serializeQtyDecimal(value.qty) : null,
      physicalRemainingQty:
        value.pct != null && ci
          ? serializeQtyDecimal(ci.quantity.mul(new Prisma.Decimal(100).minus(value.pct)).div(100))
          : null,
      physicalRemainingPct:
        value.pct == null ? null : rate(new Prisma.Decimal(100).minus(value.pct)),
      planPct: planPct == null ? null : rate(planPct),
      scheduleTask: task ? { id: task.id, name: task.name } : null,
      variancePp: value.pct != null && planPct != null ? rate(value.pct.minus(planPct)) : null,
      certifiedQty: access.certifications && operational ? serializeQtyDecimal(certQty) : null,
      certifiedAmount: access.certifications && operational ? money(certAmount) : null,
      pendingCertifyQty: suggestion?.quantity ?? null,
      pendingCertifyAmount: budgetAmounts ? (suggestion?.amount ?? null) : null,
      costAccrued: costsAvailable ? money(rowCost?.accrued ?? ZERO) : null,
      costExposure: exposureAvailable ? money(rowCost?.exposure ?? ZERO) : null,
      costPaid: costsAvailable ? money(rowCost?.paid ?? ZERO) : null,
      issues,
      href,
    };
  });
  for (const log of data.logs)
    if (log.status === "SUBMITTED" && log.progress.length)
      pending.push({
        id: log.id,
        kind: "JOBSITE_PENDING",
        title: "Parte enviado pendiente de aprobación",
        detail: "Su avance todavía no integra el físico reconocido.",
        date: dateKey(log.logDate),
        href: `/proyectos/${projectId}/libro-obra/${log.id}`,
      });
  for (const cert of data.certifications) {
    if (dateKey(cert.issueDate ?? cert.periodEnd) > dateTo) continue;
    if (cert.status === "ISSUED")
      pending.push({
        id: `approve-${cert.id}`,
        kind: "CERTIFICATION_APPROVAL",
        title: `Certificación ${cert.number} pendiente de aprobación`,
        detail: "Emitida; resta la aprobación del cliente.",
        href: `/proyectos/${projectId}/certificaciones/${cert.id}`,
      });
    if (access.ar && cert.status === "APPROVED" && !cert.salesInvoices.length &&
        isPositiveMoneyDecimal(cert.totalAmount))
      pending.push({
        id: `invoice-${cert.id}`,
        kind: "INVOICE_PENDING",
        title: `Certificación ${cert.number} sin factura emitida`,
        detail: "Aprobada; revisar la facturación correspondiente.",
        href: `/proyectos/${projectId}/certificaciones/${cert.id}`,
        amount: money(cert.totalAmount),
      });
  }
  const today = formatCalendarDate(calendarPartsInTimeZone());
  const delayedTasks = tasks.filter(
    (task): task is typeof task & { endDate: Date } =>
      !allParentIds.has(task.id) &&
      task.endDate != null &&
      dateKey(task.endDate) < today &&
      task.status !== "COMPLETED",
  );
  for (const task of tasks) {
    if (task.status === "BLOCKED")
      pending.push({
        id: `blocked-${task.id}`,
        kind: "SCHEDULE_BLOCKED",
        title: task.name,
        detail: task.blockReason ?? "Tarea bloqueada.",
        href: `${scheduleHref}&itemId=${task.id}`,
      });
  }
  for (const task of delayedTasks)
    pending.push({
      id: `late-${task.id}`,
      kind: "SCHEDULE_DELAYED",
      title: task.name,
      detail: "Tarea vigente con fecha fin vencida y todavía sin completar.",
      date: dateKey(task.endDate),
      href: `${scheduleHref}&itemId=${task.id}`,
    });
  const financial = financialAt(dateTo);
  if (financial.overdueBalance && new Prisma.Decimal(financial.overdueBalance).gt(0))
    pending.push({
      id: "overdue-ar",
      kind: "RECEIVABLE_OVERDUE",
      title: "Saldo de clientes vencido al corte",
      detail: "Facturas emitidas menos cobranzas y notas de crédito aplicadas hasta el corte.",
      href: `/proyectos/${projectId}/cuentas-por-cobrar`,
      amount: financial.overdueBalance,
    });
  if (costData.unallocatedCount) {
    warnings.push(
      `${costData.unallocatedCount} línea(s) de costo sin EDT no integran los indicadores del alcance; revisá su imputación.`,
    );
    pending.push({
      id: "cost-unallocated",
      kind: "COST_UNALLOCATED",
      title: "Costos sin imputación a una partida",
      detail: "Los importes sin vínculo EDT quedan fuera del avance contractual por partida.",
      href: `/proyectos/${projectId}/control-costos`,
    });
  }
  const series = [];
  let cursor = `${dateFrom.slice(0, 7)}-01`;
  while (cursor <= dateTo) {
    const next = new Date(`${cursor}T00:00:00Z`);
    next.setUTCMonth(next.getUTCMonth() + 1);
    const end = new Date(next);
    end.setUTCDate(end.getUTCDate() - 1);
    const cut = dateKey(end) < dateTo ? dateKey(end) : dateTo;
    const f = cut === dateTo ? financial : financialAt(cut);
    const p = cut === dateTo ? physical : physicalCoverage(physicalAt(cut));
    const planPoint =
      cut === dateTo ? plan : aggregateProjectProgressCoverage(planAt(cut), access.schedule);
    series.push({
      periodKey: cursor.slice(0, 7),
      periodLabel: monthLabel(cursor.slice(0, 7)),
      physicalPct: p.pct,
      physicalObservedPct: p.observedPct,
      physicalCoveragePct: p.coveragePct,
      planPct: planPoint.pct,
      planObservedPct: planPoint.observedPct,
      certified: f.certified,
      invoiced: f.invoiced,
      collected: f.collected,
      costAccrued: f.costAccrued,
      costExposure: f.costExposure,
      costPaid: f.costPaid,
    });
    cursor = dateKey(next);
  }
  const opening = financialAt(openingCut);
  const latest = (dates: string[]) =>
    dates
      .filter((date) => date <= dateTo)
      .sort()
      .at(-1) ?? null;
  const validJobsiteNodes = new Set(
    physicalRows
      .filter(({ value }) => value.pct != null)
      .map(({ node }) => node.id),
  );
  const sourceDates = {
    jobsite: access.jobsite
      ? latest(
          data.logs
            .filter(
              (log) =>
                log.status === "APPROVED" &&
                log.progress.some((progress) => validJobsiteNodes.has(progress.wbsNodeId)),
            )
            .map((log) => dateKey(log.logDate)),
        )
      : null,
    certifications: access.certifications
      ? latest(activeCerts.map((cert) => dateKey(cert.issueDate ?? cert.periodEnd)))
      : null,
    invoices: arAvailable
      ? latest(nativeInvoices.map((invoice) => dateKey(invoice.issueDate)))
      : null,
    collections: settlementAvailableAt(dateTo)
      ? latest(
          nativeInvoices.flatMap(
            (invoice) =>
              invoice.receivable?.collections
                .filter((collection) => collection.currency === currency)
                .map((collection) => dateKey(collection.collectionDate)) ?? [],
          ),
        )
      : null,
    costs: costsAvailable ? latest(costData.events.map((event) => event.date)) : null,
  };
  let durationWeight = ZERO;
  let scheduleWeighted = ZERO;
  for (const item of leaves) {
    const duration = !allParentIds.has(item.id) ? item.durationDays : null;
    const weight = duration && duration > 0 ? duration : 1;
    durationWeight = durationWeight.plus(weight);
    scheduleWeighted = scheduleWeighted.plus(item.progressPct.mul(weight));
  }
  return {
    type: "REPORT",
    projectId,
    projectName: baseline.project.name,
    dateFrom,
    dateTo,
    currency,
    availableCurrencies,
    availableBudgets: baseline.budgets.map(({ id, name, status, currency: budgetCurrency }) => {
      const budget = { id, name, status, currency: budgetCurrency };
      const basis = contractBases.get(id);
      if (!budgetById.has(id) || !access.certifications || basis?.versions === null ||
        (!basis && (official || (!mode?.mode && !mode?.mixed)))) return budget;
      return {
        ...budget,
        certificationSource: basis ? "CONTRACT_SHEET" as const : "BUDGET" as const,
        contractSheetId: basis ? contractVersionAt(basis, dateTo)?.sheetId ?? null : null,
      };
    }),
    budgetIds,
    budgetName:
      budgets.length === 1 ? budgets[0]!.name : `Alcance vigente · ${budgets.length} presupuestos`,
    sourceAccess: access,
    excludedDirectSalesHref,
    physical,
    plan,
    schedule: {
      progressPct: durationWeight.gt(0) ? rate(scheduleWeighted.div(durationWeight)) : null,
      totalTasks: tasks.length,
      completedTasks: tasks.filter((t) => t.status === "COMPLETED").length,
      delayedTasks: delayedTasks.length,
      blockedTasks: tasks.filter((t) => t.status === "BLOCKED").length,
    },
    financial,
    opening: {
      certified: opening.certified,
      invoiced: opening.invoiced,
      collected: opening.collected,
      costAccrued: opening.costAccrued,
      costExposure: opening.costExposure,
      costPaid: opening.costPaid,
      physicalObservedPct: physicalCoverage(physicalAt(openingCut)).observedPct,
    },
    series,
    rows,
    pending: pending.sort(
      (a, b) => (PENDING_KIND_PRIORITY[a.kind] ?? 20) - (PENDING_KIND_PRIORITY[b.kind] ?? 20),
    ),
    notes,
    sourceDates,
    warnings,
    sectionsExcluded,
  };
}
