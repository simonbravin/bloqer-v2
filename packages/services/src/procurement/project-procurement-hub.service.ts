import { prisma } from "@bloqer/database";
import { getTenantModuleGate } from "../tenant-modules/tenant-module.service";
import { ServiceContext, ServiceError } from "../types";
import { canViewProcurementProjectArea, canViewPurchaseRequests } from "./procurement-access";
import { requireProjectAccess } from "../security/access";
import { procurementCompany, procurementCompanyName } from "./procurement-company";
import { procurementHubFilters, recentReceiptDates, type ProcurementHubSelection } from "./procurement-hub-filters";

export type { ProcurementHubSelection };

const pageSize = 10;

async function readIndicatorPage(filters: ReturnType<typeof procurementHubFilters>, selection: ProcurementHubSelection, ctx: ServiceContext) {
  const pagination = {
    take: pageSize, skip: (selection.page - 1) * pageSize,
    orderBy: [{ number: "desc" as const }, { id: "asc" as const }],
  };
  if (selection.kind === "requests") {
    const rows = await prisma.purchaseRequest.findMany({
      ...pagination, where: filters.requests[selection.metric],
      select: {
        id: true, number: true, neededByDate: true, company: procurementCompany, _count: { select: { lines: true } },
        lines: { take: 1, orderBy: [{ sortOrder: "asc" }, { id: "asc" }], select: { description: true } },
      },
    });
    return rows.map((row) => ({
      id: row.id, code: `SC-${String(row.number).padStart(3, "0")}`,
      companyName: procurementCompanyName(row.company, ctx),
      description: row.lines[0]?.description ?? "Sin ítems", lineCount: row._count.lines, date: row.neededByDate,
    }));
  }
  const rows = await prisma.purchaseOrder.findMany({
    ...pagination, where: filters.orders[selection.metric],
    select: {
      id: true, number: true, expectedDeliveryDate: true, company: procurementCompany, _count: { select: { lines: true } },
      supplierContact: { select: { tenantId: true, legalName: true, fantasyName: true } },
    },
  });
  return rows.map((row) => {
    if (row.supplierContact.tenantId !== filters.source.tenantId) {
      throw new ServiceError("CONFLICT", "El proveedor no pertenece a la organización de la orden");
    }
    return {
      id: row.id, code: `OC-${String(row.number).padStart(3, "0")}`,
      companyName: procurementCompanyName(row.company, ctx),
      description: row.supplierContact.fantasyName || row.supplierContact.legalName,
      lineCount: row._count.lines, date: row.expectedDeliveryDate,
    };
  });
}

export type ProjectProcurementHub = {
  projectId: string;
  consolidated: boolean;
  /** Do not present inaccessible order/receipt sources as empty counts. */
  canViewOrders: boolean;
  documents?: {
    rows: Awaited<ReturnType<typeof readIndicatorPage>>;
    page: number;
    pageSize: number;
    total: number;
  };
  purchaseRequests: {
    openDraft: number;
    submitted: number;
    quoteSelected: number;
    awaitingQuotes: number;
  };
  purchaseOrders: {
    draft: number;
    submitted: number;
    approved: number;
    confirmedOpen: number;
    partiallyReceived: number;
  };
  receipts: {
    recentConfirmed: number;
  };
  links: {
    hub: string;
    solicitudes: string;
    ordenes: string;
    recepciones: string;
    reporteCompras: string;
    reporteProveedores: string;
  };
};

function canViewHub(roles: ServiceContext["roles"]): boolean {
  return canViewProcurementProjectArea(roles) || canViewPurchaseRequests(roles);
}

export async function getProjectProcurementHub(
  projectId: string,
  ctx: ServiceContext,
  selection?: ProcurementHubSelection,
): Promise<ProjectProcurementHub> {
  if (!canViewHub(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver el hub de compras");
  }

  const gate = await getTenantModuleGate(ctx);
  if (!gate.isEnabled("PROCUREMENT")) {
    throw new ServiceError("FORBIDDEN", "Módulo de compras deshabilitado");
  }

  if (!gate.isEnabled("PROJECTS")) throw new ServiceError("FORBIDDEN", "Módulo de proyectos deshabilitado");
  const project = await requireProjectAccess(projectId, ctx);
  const canViewOrders = canViewProcurementProjectArea(ctx.roles);
  const filters = procurementHubFilters(projectId, ctx, project.companyId);
  if (selection) {
    if (selection.kind === "orders" && !canViewOrders) throw new ServiceError("FORBIDDEN", "Sin acceso a órdenes");
    if (!Number.isSafeInteger(selection.page) || selection.page < 1 || selection.page > 100_000 ||
      (selection.kind !== "requests" && selection.kind !== "orders") ||
      !Object.hasOwn(filters[selection.kind], selection.metric)) {
      throw new ServiceError("VALIDATION", "Indicador o página de compras inválidos");
    }
  }
  const { requests, orders } = filters;
  const [openDraft, submitted, quoteSelected, awaitingQuotes, poDraft, poSubmitted, poApproved,
    confirmedOpen, partiallyReceived, receiptsRecent, rows] = await Promise.all([
    prisma.purchaseRequest.count({ where: requests.openDraft }),
    prisma.purchaseRequest.count({ where: requests.submitted }),
    prisma.purchaseRequest.count({ where: requests.quoteSelected }),
    prisma.purchaseRequest.count({ where: requests.awaitingQuotes }),
    canViewOrders ? prisma.purchaseOrder.count({ where: orders.draft }) : 0,
    canViewOrders ? prisma.purchaseOrder.count({ where: orders.submitted }) : 0,
    canViewOrders ? prisma.purchaseOrder.count({ where: orders.approved }) : 0,
    canViewOrders ? prisma.purchaseOrder.count({ where: filters.confirmedOpen }) : 0,
    canViewOrders ? prisma.purchaseOrder.count({ where: filters.partiallyReceived }) : 0,
    canViewOrders ? prisma.purchaseReceipt.count({
      where: {
        ...filters.source, status: "CONFIRMED",
        receiptDate: recentReceiptDates(),
      },
    }) : 0,
    selection ? readIndicatorPage(filters, selection, ctx) : undefined,
  ]);
  const purchaseRequests = { openDraft, submitted, quoteSelected, awaitingQuotes };
  const purchaseOrders = { draft: poDraft, submitted: poSubmitted, approved: poApproved, confirmedOpen, partiallyReceived };

  const base = `/proyectos/${projectId}`;
  return {
    projectId,
    consolidated: filters.consolidated,
    canViewOrders,
    purchaseRequests,
    purchaseOrders,
    ...(selection && rows ? { documents: {
      rows, page: selection.page, pageSize,
      total: selection.kind === "requests" ? purchaseRequests[selection.metric] : purchaseOrders[selection.metric],
    } } : {}),
    receipts: { recentConfirmed: receiptsRecent },
    links: {
      hub: `${base}/compras`,
      solicitudes: `${base}/solicitudes-compra`,
      ordenes: `${base}/ordenes-compra`,
      recepciones: `${base}/recepciones`,
      reporteCompras: `${base}/reportes/compras-proveedores`,
      reporteProveedores: `${base}/reportes/proveedores`,
    },
  };
}
