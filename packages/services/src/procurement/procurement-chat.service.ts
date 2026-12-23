import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { createAiProviderFromEnv, getBloqerAiEnv, preparePurchaseRequestTranscript } from "@bloqer/ai";
import { isProcurementChatEnabled } from "@bloqer/ai/env";
import { getAuthEnv } from "@bloqer/config";
import { Prisma } from "@bloqer/database";
import { createPurchaseRequestSchema, createPurchaseReceiptSchema } from "@bloqer/validators";
import { admitAiRequest } from "../ai/ai-quota.service";
import { listWarehouses } from "../inventory/warehouse.service";
import { ServiceError, type ServiceContext } from "../types";
import { getCompanyProcurementSettings } from "./company-procurement-settings.service";
import { canUseProcurementInventory } from "./procurement-access";
import { assertReceiptQtyWithinRemaining } from "./purchase-receipt-guards";
import { procurementChatContext, procurementDenied, procurementDestinations, type ProcurementDestination } from "./procurement-chat-access";
import { listPurchaseRequestWbsOptions, getPurchaseOrderById } from "./purchase-order.service";
import { createPurchaseReceipt, findActiveDraftReceiptId, getPoLinesForReceiptForm, listReceiptOrderOptions } from "./purchase-receipt.service";
import { createPurchaseRequest } from "./purchase-request.service";

export { ProcurementBudgetsDisabledError } from "./procurement-chat-access";

const id = z.string().guid();
const target = z.object({ projectId: id, companyId: id }).strict();
const kind = z.enum(["request", "receipt"]);
const quantity = z.string().trim().regex(/^\d{1,14}(?:[.,]\d{1,4})?$/).refine(v => /[1-9]/.test(v)).transform(v => v.replace(",", "."));
const header = target.extend({ date: z.string().date(), notes: z.string().trim().max(2000) });
const request = header.extend({ kind: z.literal("request"), lines: z.array(z.object({
  wbsNodeId: id, description: z.string().trim().min(1).max(500), unit: z.string().trim().max(40),
  lineType: z.enum(["MATERIAL", "SERVICE", "OTHER"]), quantity,
}).strict()).min(1).max(30) });
const receipt = header.extend({ kind: z.literal("receipt"), purchaseOrderId: id, warehouseId: id.nullable(),
  lines: z.array(z.object({ purchaseOrderLineId: id, quantity }).strict()).min(1).max(300) });
const draftSchema = z.discriminatedUnion("kind", [request, receipt]);
export type ProcurementChatDraft = z.input<typeof draftSchema>;
type Target = z.infer<typeof target>;

function validated<T>(result: { success: true; data: T } | { success: false }): T {
  if (!result.success) throw new ServiceError("VALIDATION", "Revisá la obra, la fecha y los renglones. Usá cantidades positivas con hasta cuatro decimales.");
  return result.data;
}

export async function procurementChatDestinations(input: unknown, session: ServiceContext) {
  if (!isProcurementChatEnabled()) throw procurementDenied();
  const data = validated(z.object({ kind, currentProjectId: id.optional() }).strict().safeParse(input));
  return procurementDestinations(session, data.kind, data.currentProjectId);
}

async function authorized(session: ServiceContext, selection: Target, operation: ProcurementChatDraft["kind"]) {
  if (!isProcurementChatEnabled()) throw procurementDenied();
  return procurementChatContext(session, selection.projectId, operation, undefined, selection);
}

export async function procurementRequestOptions(input: unknown, session: ServiceContext) {
  const selection = validated(target.safeParse(input));
  const { ctx } = await authorized(session, selection, "request");
  const rows = await listPurchaseRequestWbsOptions(selection.projectId, ctx);
  await authorized(session, selection, "request");
  return { nodes: rows.map(row => ({
    id: row.id, name: row.code + " · " + row.name + " · " + row.budgetName,
  })) };
}

export async function interpretProcurementRequest(input: unknown, session: ServiceContext,
  dependencies = { createProvider: createAiProviderFromEnv, admit: admitAiRequest, config: getBloqerAiEnv }) {
  const data = validated(target.extend({ text: z.string().trim().min(1).max(8000) }).safeParse(input));
  const { ctx } = await authorized(session, data, "request");
  const provider = dependencies.createProvider();
  const config = dependencies.config();
  await dependencies.admit(ctx);
  // Quota admission can wait on a lock. Recheck the selected worksite before sending text.
  await authorized(session, data, "request");
  const proposal = await preparePurchaseRequestTranscript({ transcript: data.text, provider, model: config.model,
    signal: AbortSignal.timeout(Math.min(config.timeoutMs, 55_000)) });
  await authorized(session, data, "request");
  return proposal;
}

export async function procurementReceiptOrders(input: unknown, session: ServiceContext) {
  const selection = validated(target.safeParse(input));
  const { ctx } = await authorized(session, selection, "receipt");
  const rows = await listReceiptOrderOptions(selection.projectId, ctx);
  await authorized(session, selection, "receipt");
  return rows.map(({ id, code, supplierName, draftId }) => ({ id, code, supplierName, draftId }));
}

export async function procurementReceiptOptions(input: unknown, session: ServiceContext) {
  const data = validated(target.extend({ purchaseOrderId: id }).safeParse(input));
  const { ctx, gate } = await authorized(session, data, "receipt");
  const po = await getPurchaseOrderById(data.purchaseOrderId, ctx);
  if (po.projectId !== data.projectId || po.companyId !== ctx.companyId) throw procurementDenied();
  if (po.balanceClosure || !["CONFIRMED", "PARTIALLY_RECEIVED"].includes(po.status)) {
    throw new ServiceError("CONFLICT", "La orden ya no admite una nueva recepción.");
  }
  const [lines, draft, warehouses] = await Promise.all([
    getPoLinesForReceiptForm(po.id, po.lines, ctx), findActiveDraftReceiptId(po.id, ctx),
    canUseProcurementInventory(ctx.roles, gate)
      ? listWarehouses({ companyId: ctx.companyId, status: "ACTIVE" }, ctx) : [],
  ]);
  const fresh = await authorized(session, data, "receipt");
  if (warehouses.length && !canUseProcurementInventory(fresh.ctx.roles, fresh.gate)) throw procurementDenied();
  if (draft) throw new ServiceError("CONFLICT", "Esta orden ya tiene una recepción en borrador. Volvé a la lista para abrirla.");
  return { order: po.code, supplier: po.supplierName, updatedAt: po.updatedAt.toISOString(),
    warehouses: warehouses.filter(w => w.companyId === ctx.companyId && (!w.projectId || w.projectId === po.projectId))
      .map(w => ({ id: w.id, name: w.name })),
    lines: lines.map(line => ({ id: line.id, description: line.description, unit: line.unit,
      available: line.remainingQuantity, ordered: line.quantity, received: line.receivedQuantity, product: !!line.productId })) };
}

type ReviewedLine = { description: string; quantity: string; unit: string; item: string };
type Review = { destination: ProcurementDestination; kind: ProcurementChatDraft["kind"]; date: string; notes: string;
  lines: ReviewedLine[]; order?: string; warehouse?: string };
type SignedReview = { draft: z.output<typeof draftSchema>; destination: ProcurementDestination;
  key: string; expires: number; orderUpdatedAt?: string };

function signature(body: string, session: ServiceContext) {
  return createHmac("sha256", getAuthEnv().AUTH_SECRET).update(JSON.stringify([
    "procurement-review-v1", session.tenantId, session.actorUserId, session.companyId, [...session.roles].sort(), body,
  ])).digest();
}

// Ephemeral preview only. No tool in the LLM registry can call either mutation.
export async function reviewProcurementDraft(input: unknown, session: ServiceContext) {
  const draft = validated(draftSchema.safeParse(input));
  const { projectId, companyId } = draft;
  const { destination, ctx } = await authorized(session, draft, draft.kind);
  const preview: Review = { destination, kind: draft.kind, date: draft.date, notes: draft.notes, lines: [] };
  const signed: SignedReview = { draft, destination, key: randomUUID(), expires: Date.now() + 30 * 60_000 };
  if (draft.kind === "request") {
    const { nodes } = await procurementRequestOptions({ projectId, companyId }, session);
    const labels = new Map(nodes.map(node => [node.id, node.name]));
    preview.lines = draft.lines.map(line => {
      const node = labels.get(line.wbsNodeId);
      if (!node) throw procurementDenied();
      const type = { MATERIAL: "Material", SERVICE: "Servicio", OTHER: "Otro" }[line.lineType];
      return { description: line.description, unit: line.unit, quantity: line.quantity, item: type + " · " + node };
    });
  } else {
    const info = await procurementReceiptOptions({ projectId, companyId, purchaseOrderId: draft.purchaseOrderId }, session);
    const warehouse = info.warehouses.find(w => w.id === draft.warehouseId);
    if (draft.warehouseId && !warehouse) throw procurementDenied();
    preview.order = info.order + " · " + info.supplier;
    preview.warehouse = warehouse?.name ?? "Sin depósito asignado";
    signed.orderUpdatedAt = info.updatedAt;
    const settings = await getCompanyProcurementSettings(companyId, ctx);
    const tolerancePct = new Prisma.Decimal(settings.overReceiptTolerancePct);
    const seen = new Set<string>();
    preview.lines = draft.lines.map(line => {
      const row = info.lines.find(item => item.id === line.purchaseOrderLineId);
      if (!row || seen.has(row.id)) throw procurementDenied();
      seen.add(row.id);
      assertReceiptQtyWithinRemaining(new Prisma.Decimal(line.quantity), new Prisma.Decimal(row.available), row.description,
        { orderQuantity: new Prisma.Decimal(row.ordered), alreadyReceived: new Prisma.Decimal(row.received), tolerancePct });
      return { description: row.description, unit: row.unit, quantity: line.quantity,
        item: "Pendiente en la OC · " + row.available.replace(".", ",") + " " + row.unit };
    });
  }
  await authorized(session, draft, draft.kind);
  const body = Buffer.from(JSON.stringify(signed)).toString("base64url");
  return { preview, token: body + "." + signature(body, session).toString("hex") };
}

export async function confirmProcurementDraft(input: unknown, session: ServiceContext) {
  const confirmation = z.object({ confirmed: z.literal(true), token: z.string().max(300000) }).strict().safeParse(input);
  if (!confirmation.success) throw new ServiceError("VALIDATION", "Confirmá los datos revisados para guardar el borrador.");
  const [body, mac, ...extra] = confirmation.data.token.split(".");
  if (extra.length || !body || !mac || !/^[a-f0-9]{64}$/.test(mac) ||
      !timingSafeEqual(signature(body, session), Buffer.from(mac, "hex"))) throw procurementDenied();
  const signed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as SignedReview;
  if (signed.expires <= Date.now()) throw new ServiceError("CONFLICT", "La revisión venció. Verificá si ya se guardó antes de preparar otra.");
  const draft = validated(draftSchema.safeParse(signed.draft));
  if (signed.destination.projectId !== draft.projectId || signed.destination.companyId !== draft.companyId) throw procurementDenied();
  const { ctx, gate } = await authorized(session, signed.destination, draft.kind);
  const guard = { session, expires: signed.expires, destination: signed.destination, key: signed.key, orderUpdatedAt: signed.orderUpdatedAt };
  const base = "/proyectos/" + draft.projectId;
  if (draft.kind === "request") {
    const data = validated(createPurchaseRequestSchema.safeParse({ projectId: draft.projectId,
      neededByDate: draft.date, notes: draft.notes || null, lines: draft.lines.map((line, sortOrder) => ({ ...line, sortOrder })) }));
    const row = await createPurchaseRequest(data, ctx, draft.companyId, guard);
    return { code: row.code, projectId: draft.projectId, href: base + "/solicitudes-compra/" + row.id, status: row.status };
  }
  if (draft.warehouseId && !canUseProcurementInventory(ctx.roles, gate)) throw procurementDenied();
  const data = validated(createPurchaseReceiptSchema.safeParse({ purchaseOrderId: draft.purchaseOrderId,
    receiptDate: draft.date, notes: draft.notes || null, warehouseId: draft.warehouseId, idempotencyKey: signed.key,
    lines: draft.lines.map(line => ({ purchaseOrderLineId: line.purchaseOrderLineId, quantityReceived: line.quantity })) }));
  const row = await createPurchaseReceipt(data, ctx, { ...guard, warehouseId: draft.warehouseId });
  return { code: row.code, projectId: draft.projectId, href: base + "/recepciones/" + row.id, status: row.status };
}
