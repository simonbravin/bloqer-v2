import { prisma } from "@bloqer/database";
import { fiscalDocumentKindLabel, isFiscalDocumentKind } from "@bloqer/domain";
import { getProjectShellInfo } from "../project/project.service";
import { listCompanyPayables, type CompanyPayableListFilters } from "../ap/payable.service";
import {
  listSupplierInvoicesByProject,
  listCompanySupplierInvoices,
  type CompanySupplierInvoiceListFilters,
} from "../ap/supplier-invoice.service";
import { listInvoicesByProject } from "../ar/sales-invoice.service";
import { listPurchaseOrdersByProject } from "../procurement/purchase-order.service";
import { listPurchaseRequestsByProject } from "../procurement/purchase-request.service";
import { listReceiptsByProject } from "../procurement/purchase-receipt.service";
import { listPaymentsByProject } from "../ap/payment.service";
import { listCollectionsByProject } from "../treasury/collection.service";
import { ServiceError, type ServiceContext } from "../types";
import {
  assertOperationalExportLimit,
  collectOperationalExportPages,
  matchesOperationalListStatus,
  normalizeOperationalListSearch,
} from "./operational-list-export-pure";
import { buildXlsxSheet } from "./xlsx-export.service";
import { safeReportFilename } from "./filename.service";
import type { ReportXlsxPayload } from "./report-export.types";

export type ProjectOperationalListKind =
  | "supplier-invoices"
  | "sales-invoices"
  | "purchase-orders"
  | "purchase-requests"
  | "purchase-receipts"
  | "payments"
  | "collections";
export type OperationalListExportParams = Record<string, string | undefined>;
export type OperationalListExportTable = {
  title: string;
  filenameBase: string;
  projectLabel: string;
  /** For purchasing, null means a shared project with a consolidated session. */
  companyDisplayName?: string | null;
  filterLine: string;
  columns: { key: string; label: string; flex?: number }[];
  rows: Record<string, string>[];
};

const INVOICE_STATUSES = ["DRAFT", "ISSUED", "CANCELLED"] as const;
const ORDER_STATUSES = [
  "DRAFT",
  "SUBMITTED",
  "APPROVED",
  "CONFIRMED",
  "PARTIALLY_RECEIVED",
  "RECEIVED",
  "CANCELLED",
] as const;
const REQUEST_STATUSES = [
  "DRAFT",
  "SUBMITTED",
  "QUOTE_SELECTED",
  "COMPLETED",
  "CANCELLED",
] as const;
const STATUS_LABELS: Record<string, string> = {
  DRAFT: "Borrador",
  ISSUED: "Emitida",
  CANCELLED: "Anulada",
  SUBMITTED: "Enviada",
  APPROVED: "Aprobada",
  CONFIRMED: "Confirmada",
  PARTIALLY_RECEIVED: "Recepción parcial",
  RECEIVED: "Recibida",
  QUOTE_SELECTED: "Adjudicada",
  COMPLETED: "Completada",
  OPEN: "Pendiente",
  PARTIAL: "Parcialmente pagada",
  PAID: "Saldada",
  OVERDUE: "Vencida",
};
const TITLES: Record<ProjectOperationalListKind, [string, string]> = {
  "supplier-invoices": ["Facturas proveedor", "facturas_proveedor"],
  "sales-invoices": ["Facturas emitidas", "facturas_emitidas"],
  "purchase-orders": ["Órdenes de compra", "ordenes_compra"],
  "purchase-requests": ["Solicitudes de compra", "solicitudes_compra"],
  "purchase-receipts": ["Recepciones", "recepciones"],
  payments: ["Pagos", "pagos"],
  collections: ["Cobranzas", "cobranzas"],
};
function selectedStatus<T extends string>(
  value: string | undefined,
  valid: readonly T[],
): T | undefined {
  return valid.includes(value as T) ? (value as T) : undefined;
}
function date(value: Date | string | null): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : (value?.slice(0, 10) ?? "");
}
function label(status: string): string {
  return STATUS_LABELS[status] ?? status;
}
function columns(items: [string, string, number?][]): OperationalListExportTable["columns"] {
  return items.map(([key, label, flex]) => ({ key, label, flex }));
}

type PurchaseDocument = {
  tenantId: string;
  projectId: string | null;
  companyId: string;
  companyName?: string | null;
};

/** The scope is determined by the authorized session and project, even if the
 * filter happens to return a single company or no rows at all. */
async function identifyPurchaseCompanies(
  ctx: ServiceContext,
  project: { id: string; companyId: string | null },
  documents: PurchaseDocument[],
  rows: OperationalListExportTable["rows"],
) {
  const companyId = ctx.companyId ?? project.companyId;
  const conflict = () => new ServiceError("CONFLICT", "No se pudo verificar la empresa y obra del listado. Volvé a descargarlo.");
  if (ctx.companyId && project.companyId && ctx.companyId !== project.companyId) throw conflict();
  const names = new Map<string, string>();
  const ids = new Set<string>(companyId ? [companyId] : []);
  for (const doc of documents) {
    if (doc.tenantId !== ctx.tenantId || doc.projectId !== project.id || !doc.companyId ||
        (companyId && doc.companyId !== companyId)) throw conflict();
    ids.add(doc.companyId);
    if (doc.companyName) names.set(doc.companyId, doc.companyName);
  }
  // Some list readers omit the name for scoped sessions. Resolve only the
  // missing labels, never a default company or a company supplied by URL.
  const missing = [...ids].filter(id => !names.has(id));
  if (missing.length) {
    const companies = await prisma.company.findMany({
      where: { tenantId: ctx.tenantId, id: { in: missing } },
      select: { id: true, name: true, legalName: true },
    });
    for (const company of companies) names.set(company.id, company.legalName?.trim() || company.name);
  }
  if ([...ids].some(id => !names.get(id))) throw conflict();
  documents.forEach((doc, index) => { rows[index]!.company = names.get(doc.companyId)!; });
  return companyId ? names.get(companyId)! : null;
}

/** Existing services enforce module, role, tenant, company, project access and parent integrity. */
export async function buildProjectOperationalListExport(
  projectId: string,
  kind: ProjectOperationalListKind,
  sp: OperationalListExportParams,
  ctx: ServiceContext,
): Promise<OperationalListExportTable> {
  const [title, filename] = TITLES[kind];
  let tableColumns: OperationalListExportTable["columns"];
  let rows: OperationalListExportTable["rows"];
  let purchaseDocuments: PurchaseDocument[] | undefined;
  const filters: string[] = [];
  const search = sp.search?.trim();
  if (search && kind !== "payments" && kind !== "collections")
    filters.push(`Búsqueda: ${search}`);

  if (kind === "supplier-invoices" || kind === "sales-invoices") {
    const documentKind = isFiscalDocumentKind(sp.kind) ? sp.kind : undefined;
    if (documentKind) filters.push(`Tipo: ${fiscalDocumentKindLabel(documentKind)}`);
    if (sp.class) filters.push(`Clase: ${sp.class}`);
    const common = { search, class: sp.class, documentKind };
    tableColumns = columns([
      ["code", "Código", 0.7],
      ["letter", "Letra", 0.4],
      ["kind", "Tipo", 0.9],
      ["party", kind === "supplier-invoices" ? "Proveedor" : "Cliente", 1.2],
      ["class", "Clase", 1.1],
      ["issue", "Emisión", 0.7],
      ["due", "Vencimiento", 0.7],
      ["status", "Estado", 0.7],
      ["currency", "Moneda", 0.45],
      ["total", "Total", 0.8],
    ]);
    if (kind === "supplier-invoices") {
      const status = selectedStatus(sp.status, INVOICE_STATUSES);
      filters.push(`Estado: ${status ? label(status) : "Activas"}`);
      const data = await collectOperationalExportPages((pagination) =>
        listSupplierInvoicesByProject(projectId, ctx, {
          ...common,
          ...pagination,
          status,
          sortDir: sp.dir === "asc" ? "asc" : "desc",
        }),
      );
      tableColumns.push({ key: "paymentStatus", label: "Estado de pago", flex: 0.8 });
      purchaseDocuments = data;
      rows = data.map((inv) => ({
        code: inv.code,
        letter: inv.invoiceLetter ?? "",
        kind: fiscalDocumentKindLabel(inv.documentKind),
        party: inv.supplierName,
        class: inv.classLabel,
        issue: date(inv.issueDate),
        due: date(inv.dueDate),
        status: label(inv.status),
        currency: inv.currency,
        total: inv.totalAmount,
        paymentStatus: inv.payable ? label(inv.payable.status) : "",
      }));
    } else {
      filters.push("Estado: Activas");
      const data = await collectOperationalExportPages((pagination) =>
        listInvoicesByProject(projectId, ctx, { ...common, ...pagination }),
      );
      rows = data.map((inv) => ({
        code: inv.code,
        letter: inv.invoiceLetter ?? "",
        kind: fiscalDocumentKindLabel(inv.documentKind),
        party: inv.clientName,
        class: inv.classLabel,
        issue: date(inv.issueDate),
        due: date(inv.dueDate),
        status: label(inv.status),
        currency: inv.currency,
        total: inv.totalAmount,
      }));
    }
  } else if (kind === "purchase-orders") {
    const status = selectedStatus(sp.status, ORDER_STATUSES);
    filters.push(`Estado: ${status ? label(status) : "Activas"}`);
    const q = normalizeOperationalListSearch(search ?? "");
    const data = (await listPurchaseOrdersByProject(projectId, ctx)).filter(
      (order) =>
        matchesOperationalListStatus(order.status, status) &&
        (!q ||
          normalizeOperationalListSearch(
            `${order.code} ${order.supplierName} ${order.approvedByName ?? ""}`,
          ).includes(q)),
    );
    assertOperationalExportLimit(data.length);
    tableColumns = columns([
      ["code", "Código", 0.7],
      ["supplier", "Proveedor", 1.4],
      ["issue", "Emisión", 0.8],
      ["delivery", "Entrega prevista", 0.8],
      ["status", "Estado", 1],
      ["approvedBy", "Aprobador", 1],
      ["currency", "Moneda", 0.5],
      ["total", "Total", 0.9],
    ]);
    purchaseDocuments = data;
    rows = data.map((order) => ({
      code: order.code,
      supplier: order.supplierName,
      issue: date(order.issueDate),
      delivery: date(order.expectedDeliveryDate),
      status: order.status === "SUBMITTED" ? "Pend. aprobación" : label(order.status),
      approvedBy: order.approvedByName ?? "",
      currency: order.currency,
      total: order.totalAmount,
    }));
  } else if (kind === "purchase-requests") {
    const status = selectedStatus(sp.status, REQUEST_STATUSES);
    filters.push(`Estado: ${status ? label(status) : "Activas"}`);
    const q = normalizeOperationalListSearch(search ?? "");
    const data = (await listPurchaseRequestsByProject(projectId, ctx)).filter((request) => {
      const haystack = [
        request.code,
        request.selectedSupplierName,
        request.requestedByName,
        request.primaryWbsNodeCode,
        request.primaryWbsNodeName,
        ...request.lines.flatMap((line) => [line.description, line.wbsNodeCode, line.wbsNodeName]),
      ]
        .filter(Boolean)
        .join(" ");
      return (
        matchesOperationalListStatus(request.status, status) &&
        (!q || normalizeOperationalListSearch(haystack).includes(q))
      );
    });
    assertOperationalExportLimit(data.length);
    tableColumns = columns([
      ["code", "Código", 0.7],
      ["status", "Estado", 0.7],
      ["description", "Descripción", 1.2],
      ["wbs", "EDT", 0.7],
      ["amount", "Monto estimado", 0.9],
      ["currency", "Moneda", 0.5],
      ["source", "Origen estimación", 0.8],
      ["supplier", "Proveedor", 1],
      ["requestedBy", "Solicitante", 1],
      ["neededBy", "Necesaria para", 0.8],
    ]);
    purchaseDocuments = data;
    rows = data.map((request) => ({
      code: request.code,
      status: label(request.status),
      description: request.lines.map((line) => line.description).join("; "),
      wbs: [...new Set(request.lines.map((line) => line.wbsNodeCode).filter(Boolean))].join(", "),
      amount: request.estimatedAmount ?? "",
      currency: request.estimatedAmountCurrency ?? "",
      source:
        request.estimatedAmountSource === "budget"
          ? "Presupuesto"
          : request.estimatedAmountSource === "quote"
            ? "Cotización"
            : request.estimatedAmountSource === "orders"
              ? "Órdenes de compra"
              : "",
      supplier: request.selectedSupplierName ?? "",
      requestedBy: request.requestedByName ?? "",
      neededBy: date(request.neededByDate),
    }));
  } else if (kind === "purchase-receipts") {
    const status = selectedStatus(sp.status, ["DRAFT", "CONFIRMED", "CANCELLED"] as const);
    if (status) filters.push(`Estado: ${label(status)}`);
    const data = await listReceiptsByProject(projectId, ctx, { search, status });
    assertOperationalExportLimit(data.length);
    tableColumns = columns([
      ["code", "Código", 1.5],
      ["order", "Orden de compra", 0.8],
      ["supplier", "Proveedor", 1.2],
      ["date", "Fecha", 0.7],
      ["status", "Estado", 0.8],
      ["receivedBy", "Recibido por", 1],
      ["lines", "Ítems", 0.4],
    ]);
    purchaseDocuments = data;
    rows = data.map((receipt) => ({
      code: receipt.code,
      order: receipt.purchaseOrderCode,
      supplier: receipt.supplierName,
      date: date(receipt.receiptDate),
      status: label(receipt.status),
      receivedBy: receipt.receivedByName ?? "",
      lines: String(receipt.lines.length),
    }));
  } else {
    tableColumns = columns([
      ["id", "Identificador", 1.4],
      ["date", "Fecha", 0.8],
      ["account", "Cuenta", 1.3],
      ["status", "Estado", 0.8],
      ["currency", "Moneda", 0.5],
      ["amount", "Monto", 0.9],
      ["notes", "Notas", 1.3],
    ]);
    if (kind === "payments") {
      const data = await collectOperationalExportPages((pagination) =>
        listPaymentsByProject(projectId, ctx, pagination),
      );
      purchaseDocuments = data;
      rows = data.map((payment) => ({
        id: payment.id,
        date: date(payment.paymentDate),
        account: payment.accountName,
        status: payment.status === "CANCELLED" ? "Cancelado" : "Confirmado",
        currency: payment.currency,
        amount: payment.amount,
        notes: payment.notes ?? "",
      }));
    } else {
      const data = await collectOperationalExportPages((pagination) =>
        listCollectionsByProject(projectId, ctx, pagination),
      );
      rows = data.map((collection) => ({
        id: collection.id,
        date: date(collection.collectionDate),
        account: collection.accountName,
        status: collection.status === "CANCELLED" ? "Cancelada" : "Confirmada",
        currency: collection.currency,
        amount: collection.amount,
        notes: collection.notes ?? "",
      }));
    }
  }
  const project = await getProjectShellInfo(projectId, ctx);
  const companyDisplayName = purchaseDocuments
    ? await identifyPurchaseCompanies(ctx, project, purchaseDocuments, rows)
    : undefined;
  if (companyDisplayName === null) {
    tableColumns.splice(1, 0, { key: "company", label: "Empresa", flex: 1.1 });
    filters.unshift("Consolidado de empresas");
  }
  return {
    title,
    filenameBase: `${filename}_${project.code}`,
    projectLabel: `${project.code} · ${project.name}`,
    companyDisplayName,
    filterLine: filters.join(" · "),
    columns: tableColumns,
    rows,
  };
}

export async function exportProjectOperationalListXlsx(
  projectId: string,
  kind: ProjectOperationalListKind,
  sp: OperationalListExportParams,
  ctx: ServiceContext,
): Promise<ReportXlsxPayload> {
  const table = await buildProjectOperationalListExport(projectId, kind, sp, ctx);
  return {
    buffer: buildXlsxSheet(
      table.columns.map((column) => column.label),
      table.rows.map((row) => table.columns.map((column) => row[column.key] ?? "")),
      {
        sheetName: table.title,
        preamble: [
          [table.title],
          [table.projectLabel],
          ...(table.companyDisplayName ? [[`Empresa: ${table.companyDisplayName}`]] : []),
          [table.filterLine],
          [`${table.rows.length} registros`],
        ],
      },
    ),
    filename: safeReportFilename(table.filenameBase, "xlsx"),
  };
}

/** A change between pages can repeat a document even if the row count is unchanged.
 * Invoice numbers are not unique across companies, so check the actual row ID. */
async function readCorporateApPages<T extends PurchaseDocument & { id: string }>(
  ctx: ServiceContext,
  loadPage: (pagination: { page: number; pageSize: number }) => Promise<{ data: T[]; total: number }>,
) {
  const rows = await collectOperationalExportPages(loadPage);
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.tenantId !== ctx.tenantId || row.projectId !== null || !row.companyId ||
        (ctx.companyId ? row.companyId !== ctx.companyId : !row.companyName?.trim())) {
      throw new ServiceError("CONFLICT", "No se pudo verificar la empresa y obra del listado. Volvé a descargarlo.");
    }
    if (seen.has(row.id)) {
      throw new ServiceError("CONFLICT", "El listado cambió mientras se exportaba. Volvé a descargarlo.");
    }
    seen.add(row.id);
  }
  return rows;
}

export function readCompanyPayablesForExport(
  filters: CompanyPayableListFilters,
  ctx: ServiceContext,
) {
  return readCorporateApPages(ctx, (pagination) =>
    listCompanyPayables(ctx, { ...filters, ...pagination }),
  );
}

export function readCompanySupplierInvoicesForExport(
  filters: CompanySupplierInvoiceListFilters,
  ctx: ServiceContext,
) {
  return readCorporateApPages(ctx, (pagination) =>
    listCompanySupplierInvoices(ctx, { ...filters, ...pagination }),
  );
}
