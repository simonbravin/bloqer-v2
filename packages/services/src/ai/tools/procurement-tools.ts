import { z } from "zod";
import { canViewApProjectArea } from "../../ap/ap-access";
import { getPurchaseOrderBillingSummary } from "../../ap/supplier-invoice-from-po.service";
import {
  getPurchaseOrderById,
  searchPurchaseOrdersByProject,
} from "../../procurement/purchase-order.service";
import { searchPurchaseRequestsByProject } from "../../procurement/purchase-request.service";
import { getProjectProcurementHub } from "../../procurement/project-procurement-hub.service";
import { listProcurementQuotesForRequest } from "../../procurement/procurement-quote.service";
import { getPoLinesForReceiptForm, listReceiptsByProject } from "../../procurement/purchase-receipt.service";
import { orderProjectForChat, procurementChatContext, procurementDenied } from "../../procurement/procurement-chat-access";
import { canViewProcurementProjectArea } from "../../procurement/procurement-access";
import type { AiExecutionContext } from "../types";
import { defineBloqerAiTool, nowIso } from "../types";
import { AI_DATA_CLASS } from "../policy/data-class";
import { minimizeNotes } from "../policy/minimize";
import { ServiceError } from "../../types";

const documentNumber = z.number().int().positive().max(2147483647);
const numberProperty = { type: "integer", minimum: 1, maximum: 2147483647, description: "Sólo la parte numérica del código, sin prefijo ni ceros iniciales." };
async function purchaseArea(ctx: AiExecutionContext, requested: string | undefined, capability: "viewOrders" | "viewRequests") {
  if (requested && ctx.currentProjectId && requested !== ctx.currentProjectId) throw procurementDenied();
  const projectId = ctx.currentProjectId || requested;
  if (!projectId) throw new ServiceError("VALIDATION", "Indicá una obra o abrila para consultar Compras.");
  const { ctx: actor, destination, gate } = await procurementChatContext(ctx.service, projectId, capability);
  return { projectId, actor, gate, scope: { company: destination.company, project: destination.project } };
}

const searchPrSchema = z.object({
  projectId: z.string().guid().optional(),
  status: z.string().max(40).optional(),
  limit: z.number().int().min(1).max(30).optional(),
}).strict();

export const searchPurchaseRequestsTool = defineBloqerAiTool({
  name: "search_purchase_requests",
  description: "Lista solicitudes de compra de un proyecto (filtro opcional por estado).",
  risk: "READ",
  requiredModules: ["PROJECTS", "PROCUREMENT"],
  policy: {
    dataClass: AI_DATA_CLASS.PROJECT_OPERATIONAL,
    scope: "PROJECT",
    accessKind: "purchase_requests",
  },
  inputSchema: searchPrSchema,
  jsonSchema: {
    type: "object",
    properties: {
      projectId: { type: "string", format: "uuid" },
      status: { type: "string" },
      limit: { type: "integer", minimum: 1, maximum: 30 },
    },
    additionalProperties: false,
  },
  statusLabel: "Consultando solicitudes de compra…",
  async execute(ctx, args) {
    const { projectId, actor, scope } = await purchaseArea(ctx, args.projectId, "viewRequests");
    const limit = args.limit ?? 20;
    const result = await searchPurchaseRequestsByProject(projectId, actor, { status: args.status, limit });
    const rows = result.requests.map((r) => ({
      id: r.id,
      number: r.number,
      status: r.status,
      code: r.code,
      neededByDate:
        r.neededByDate instanceof Date
          ? r.neededByDate.toISOString().slice(0, 10)
          : (r.neededByDate as string | null),
      href: `/proyectos/${projectId}/solicitudes-compra/${r.id}`,
    }));
    const href = `/proyectos/${projectId}/solicitudes-compra`;
    return {
      data: { ...scope, total: result.total, requests: rows },
      provenance: { sourceType: "bloqer_data", entityType: "Project", entityId: projectId, route: href, asOf: nowIso() },
      truncation: { total: result.total, returned: rows.length },
      ui: { links: [{ label: "Ver solicitudes", href }], summaryLabel: "Consultando solicitudes de compra…" },
    };
  },
});

const searchPoSchema = z.object({
  projectId: z.string().guid().optional(),
  status: z.string().max(40).optional(),
  supplier: z.string().trim().min(1).max(120).optional(),
  pendingApproval: z.boolean().optional(),
  pendingReceipt: z.boolean().optional(),
  limit: z.number().int().min(1).max(30).optional(),
}).strict();

export const searchPurchaseOrdersTool = defineBloqerAiTool({
  name: "search_purchase_orders",
  description: "Lista órdenes de compra de un proyecto por proveedor, estado o pendientes de aprobación o recepción.",
  risk: "READ",
  requiredModules: ["PROJECTS", "PROCUREMENT"],
  policy: {
    dataClass: AI_DATA_CLASS.PROJECT_OPERATIONAL,
    scope: "PROJECT",
    accessKind: "purchase_orders",
  },
  inputSchema: searchPoSchema,
  jsonSchema: {
    type: "object",
    properties: {
      projectId: { type: "string", format: "uuid" },
      status: { type: "string" },
      supplier: { type: "string", description: "Parte de la razón social o nombre de fantasía" },
      pendingApproval: { type: "boolean" },
      pendingReceipt: { type: "boolean" },
      limit: { type: "integer", minimum: 1, maximum: 30 },
    },
    additionalProperties: false,
  },
  statusLabel: "Consultando órdenes de compra…",
  async execute(ctx, args) {
    const { projectId, actor, scope } = await purchaseArea(ctx, args.projectId, "viewOrders");
    const limit = args.limit ?? 20;
    const result = await searchPurchaseOrdersByProject(projectId, actor, {
      status: args.status,
      supplier: args.supplier,
      pendingApproval: args.pendingApproval,
      pendingReceipt: args.pendingReceipt,
      limit,
    });
    const rows = result.orders.map((o) => ({
      id: o.id,
      code: o.code,
      status: o.status,
      balanceClosed: !!o.balanceClosure,
      currentTotalAmount: o.balanceClosure?.amounts.retained.totalAmount ?? o.totalAmount,
      supplierName: o.supplierName,
      totalAmount: o.totalAmount,
      currency: o.currency,
      href: `/proyectos/${projectId}/ordenes-compra/${o.id}`,
    }));
    const href = `/proyectos/${projectId}/ordenes-compra`;
    return {
      data: { ...scope, total: result.total, orders: rows },
      provenance: { sourceType: "bloqer_data", entityType: "Project", entityId: projectId, route: href, asOf: nowIso() },
      truncation: { total: result.total, returned: rows.length },
      ui: { links: [{ label: "Ver órdenes", href }], summaryLabel: "Consultando órdenes de compra…" },
    };
  },
});

export const getPurchaseOrderTool = defineBloqerAiTool({
  name: "get_purchase_order",
  description: "Detalle de OC por número (OC-042 → number 42) o ID. Cantidades pedidas, recibidas y disponibles para otra recepción por renglón.",
  risk: "READ",
  requiredModules: ["PROJECTS", "PROCUREMENT"],
  policy: {
    dataClass: AI_DATA_CLASS.PROJECT_OPERATIONAL,
    scope: "PROJECT",
    accessKind: "purchase_orders",
  },
  inputSchema: z.object({ projectId: z.string().guid().optional(), purchaseOrderId: z.string().guid().optional(),
    number: documentNumber.optional() }).strict().refine(x => Boolean(x.purchaseOrderId) !== Boolean(x.number)),
  jsonSchema: {
    type: "object",
    properties: { projectId: { type: "string", format: "uuid" }, purchaseOrderId: { type: "string", format: "uuid" }, number: numberProperty },
    additionalProperties: false,
  },
  statusLabel: "Consultando orden de compra…",
  async execute(ctx, args) {
    const lookup = args.purchaseOrderId ? await orderProjectForChat(args.purchaseOrderId, ctx.service) : undefined;
    if (lookup && args.projectId && lookup !== args.projectId) throw procurementDenied();
    const { projectId, actor, scope } = await purchaseArea(ctx, args.projectId ?? lookup, "viewOrders");
    const po = args.purchaseOrderId ? await getPurchaseOrderById(args.purchaseOrderId, actor)
      : (await searchPurchaseOrdersByProject(projectId, actor, { number: args.number, limit: 1 })).orders[0];
    if (!po || po.projectId !== projectId || po.companyId !== actor.companyId) throw procurementDenied();
    const lines = !po.balanceClosure && ["CONFIRMED", "PARTIALLY_RECEIVED"].includes(po.status)
      ? await getPoLinesForReceiptForm(po.id, po.lines, actor) : null;
    const href = `/proyectos/${po.projectId}/ordenes-compra/${po.id}`;
    return {
      data: {
        id: po.id,
        code: po.code,
        status: po.status,
        ...scope, balanceClosed: !!po.balanceClosure,
        currentTotalAmount: po.balanceClosure?.amounts.retained.totalAmount ?? po.totalAmount,
        lines: po.lines.slice(0, 30).map((line, i) => ({ description: minimizeNotes(line.description, 140),
          unit: line.unit, ordered: line.quantity, received: line.receivedQuantity, closed: line.closedQuantity ?? null,
          availableToReceive: lines?.[i]?.remainingQuantity ?? null })),
        supplierName: po.supplierName,
        totalAmount: po.totalAmount,
        currency: po.currency,
        lineCount: po.lines.length,
        notes: minimizeNotes(po.notes),
        href,
      },
      provenance: {
        sourceType: "bloqer_data",
        entityType: "PurchaseOrder",
        entityId: po.id,
        route: href,
        asOf: nowIso(),
      },
      ui: { links: [{ label: "Abrir OC", href }] },
    };
  },
});

export const getPendingPurchaseOrdersTool = defineBloqerAiTool({
  name: "get_pending_purchase_orders",
  description: "Resumen de OC pendientes (aprobación / recepción) vía hub de compras + top items.",
  risk: "READ",
  requiredModules: ["PROJECTS", "PROCUREMENT"],
  policy: {
    dataClass: AI_DATA_CLASS.PROJECT_OPERATIONAL,
    scope: "PROJECT",
    accessKind: "purchase_orders",
  },
  inputSchema: z.object({ projectId: z.string().guid().optional() }).strict(),
  jsonSchema: {
    type: "object",
    properties: { projectId: { type: "string", format: "uuid" } },
    additionalProperties: false,
  },
  statusLabel: "Consultando OC pendientes…",
  async execute(ctx, args) {
    const { projectId, actor, scope } = await purchaseArea(ctx, args.projectId, "viewOrders");
    const hub = await getProjectProcurementHub(projectId, actor);
    const [approval, receipt] = await Promise.all([
      searchPurchaseOrdersByProject(projectId, actor, { pendingApproval: true, limit: 10 }),
      searchPurchaseOrdersByProject(projectId, actor, { pendingReceipt: true, limit: 10 }),
    ]);
    const pendingApproval = approval.orders
      .map((o) => ({ id: o.id, code: o.code, supplierName: o.supplierName, totalAmount: o.totalAmount, currency: o.currency }));
    const pendingReceipt = receipt.orders
      .map((o) => ({ id: o.id, code: o.code, status: o.status, supplierName: o.supplierName }));
    const href = `/proyectos/${projectId}/compras`;
    return {
      data: {
        ...scope, hub: hub.purchaseOrders,
        pendingApproval,
        pendingReceipt,
      },
      provenance: { sourceType: "bloqer_data", entityType: "Project", entityId: projectId, route: href, asOf: nowIso() },
      ui: {
        summaryLabel: "Consultando OC pendientes…",
        links: [
          { label: "Hub de compras", href },
          { label: "Órdenes pendientes", href: `/proyectos/${projectId}/ordenes-compra` },
          ...pendingApproval.slice(0, 5).map((o) => ({
            label: o.code ? `Ver ${o.code}` : "Ver OC",
            href: `/proyectos/${projectId}/ordenes-compra/${o.id}`,
          })),
        ],
      },
    };
  },
});

export const getPurchaseRequestTool = defineBloqerAiTool({
  name: "get_purchase_request",
  description: "Detalle de la SC por número y sus cotizaciones autorizadas, con importe, moneda, plazo y vigencia. Los totales pueden cubrir distintos ítems.",
  risk: "READ", requiredModules: ["PROJECTS", "PROCUREMENT"],
  policy: { dataClass: AI_DATA_CLASS.PROJECT_OPERATIONAL, scope: "PROJECT", accessKind: "purchase_requests" },
  inputSchema: z.object({ projectId: z.string().guid().optional(), number: documentNumber }).strict(),
  jsonSchema: { type: "object", properties: { projectId: { type: "string", format: "uuid" }, number: numberProperty },
    required: ["number"], additionalProperties: false },
  statusLabel: "Consultando la solicitud…",
  async execute(ctx, args) {
    const { projectId, actor, scope } = await purchaseArea(ctx, args.projectId, "viewRequests");
    const row = (await searchPurchaseRequestsByProject(projectId, actor, { number: args.number, limit: 1 })).requests[0];
    if (!row) throw new ServiceError("NOT_FOUND", "No encontré esa solicitud en esta obra.");
    const quotes = canViewProcurementProjectArea(actor.roles) ? await listProcurementQuotesForRequest(row.id, actor) : null;
    const href = "/proyectos/" + projectId + "/solicitudes-compra/" + row.id;
    return {
      data: { ...scope, code: row.code, status: row.status, neededBy: row.neededByDate?.toISOString().slice(0, 10),
        lineCount: row.lines.length, lines: row.lines.slice(0, 30).map(line => ({ description: minimizeNotes(line.description, 140),
          unit: line.unit, quantity: line.quantity, wbs: line.wbsNodeCode })),
        ...(quotes ? { quoteCount: quotes.length, quotes: quotes.slice(0, 30).map(q => ({
          supplier: q.supplierName, status: q.status, totalAmount: q.totalAmount, currency: q.currency,
          validUntil: q.validUntil, leadTimeDays: q.leadTimeDays,
        })) } : {}) },
      provenance: { sourceType: "bloqer_data", entityType: "PurchaseRequest", entityId: row.id, route: href, asOf: nowIso() },
      ui: { links: [{ label: "Ver " + row.code, href }] },
    };
  },
});

export const searchPurchaseReceiptsTool = defineBloqerAiTool({
  name: "search_purchase_receipts",
  description: "Recepciones y entregas recientes de una obra o de una OC por número. Distingue borradores, confirmadas y anuladas.",
  risk: "READ", requiredModules: ["PROJECTS", "PROCUREMENT"],
  policy: { dataClass: AI_DATA_CLASS.PROJECT_OPERATIONAL, scope: "PROJECT", accessKind: "purchase_orders" },
  inputSchema: z.object({ projectId: z.string().guid().optional(), orderNumber: documentNumber.optional(),
    status: z.enum(["DRAFT", "CONFIRMED", "CANCELLED"]).optional(), limit: z.number().int().min(1).max(20).optional() }).strict(),
  jsonSchema: { type: "object", properties: { projectId: { type: "string", format: "uuid" }, orderNumber: numberProperty,
    status: { type: "string", enum: ["DRAFT", "CONFIRMED", "CANCELLED"] }, limit: { type: "integer", minimum: 1, maximum: 20 } },
    additionalProperties: false },
  statusLabel: "Consultando recepciones…",
  async execute(ctx, args) {
    const { projectId, actor, scope } = await purchaseArea(ctx, args.projectId, "viewOrders");
    const order = args.orderNumber ? (await searchPurchaseOrdersByProject(projectId, actor,
      { number: args.orderNumber, limit: 1 })).orders[0] : null;
    if (args.orderNumber && !order) throw new ServiceError("NOT_FOUND", "No encontré esa orden en esta obra.");
    const limit = args.limit ?? 10;
    const rows = await listReceiptsByProject(projectId, actor, { status: args.status, purchaseOrderId: order?.id, limit: limit + 1 });
    const href = "/proyectos/" + projectId + "/recepciones";
    const receipts = rows.slice(0, limit).map(row => ({
      code: row.code, order: row.purchaseOrderCode, supplier: row.supplierName, status: row.status,
      date: row.receiptDate.toISOString().slice(0, 10), lineCount: row.lines.length,
      lines: row.lines.slice(0, 10).map(line => ({ description: minimizeNotes(line.lineDescription, 100),
        unit: line.unit, quantity: line.quantityReceived })), href: href + "/" + row.id,
    }));
    return { data: { ...scope, hasMore: rows.length > limit, receipts },
      provenance: { sourceType: "bloqer_data", entityType: "Project", entityId: projectId, route: href, asOf: nowIso() },
      ui: { links: [{ label: "Ver recepciones", href }, ...receipts.slice(0, 3).map(row => ({ label: row.code, href: row.href }))] } };
  },
});

export const getPurchaseOrderBillingTool = defineBloqerAiTool({
  name: "get_purchase_order_billing",
  description: "Importes de una OC por número. Si no hay cantidades pendientes, una diferencia de importe se revisa sin sugerir otra factura. No repartir pagos compartidos.",
  risk: "READ", requiredModules: ["PROJECTS", "PROCUREMENT", "AP"],
  policy: { dataClass: AI_DATA_CLASS.PROJECT_FINANCIAL, scope: "PROJECT", accessKind: "purchase_order_billing" },
  inputSchema: z.object({ projectId: z.string().guid().optional(), number: documentNumber }).strict(),
  jsonSchema: { type: "object", properties: { projectId: { type: "string", format: "uuid" }, number: numberProperty },
    required: ["number"], additionalProperties: false },
  statusLabel: "Consultando la facturación de la orden…",
  async execute(ctx, args) {
    const { projectId, actor, gate, scope } = await purchaseArea(ctx, args.projectId, "viewOrders");
    if (!gate.isEnabled("AP") || !canViewApProjectArea(actor.roles)) throw procurementDenied();
    const order = (await searchPurchaseOrdersByProject(projectId, actor, { number: args.number, limit: 1 })).orders[0];
    if (!order) throw new ServiceError("NOT_FOUND", "No encontré esa orden en esta obra.");
    const result = await getPurchaseOrderBillingSummary(order.id, actor);
    const fresh = await purchaseArea(ctx, projectId, "viewOrders");
    if (!fresh.gate.isEnabled("AP") || fresh.actor.companyId !== actor.companyId) throw procurementDenied();
    const href = "/proyectos/" + projectId + "/ordenes-compra/" + order.id;
    return { data: { ...scope, order: order.code, supplier: order.supplierName, currency: result.currency,
      receivedAmount: result.receivedAmount, invoicedAmount: result.invoicedAmount, draftReservedAmount: result.draftReservedAmount,
      pendingToInvoice: result.pendingToInvoice, hasPendingLines: result.pendingInvoiceLineIds.length > 0,
      ...(result.pendingInvoiceLineIds.length === 0 && result.pendingToInvoice !== "0.00" ? {
        coverageNote: "Diferencia de importe con cantidades ya facturadas o reservadas. Revisar precios y descuentos sin solicitar otra factura.",
      } : {}),
      paidExclusivelyOnOrder: result.paidAmount, hasSharedPayables: !!result.sharedPayables?.length,
      allIssuedInvoicesSettled: result.allIssuedInvoicesSettled },
      provenance: { sourceType: "bloqer_data", entityType: "PurchaseOrder", entityId: order.id, route: href, asOf: nowIso() },
      ui: { links: [{ label: "Ver " + order.code, href }] } };
  },
});
