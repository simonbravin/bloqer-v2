/** Maintained AG-06 SQL regressions for request/quote/award contracts and races. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";

import { Prisma, prisma } from "@bloqer/database";
import { procurementDocumentReview as reviewed, type CreatePurchaseRequestInput } from "@bloqer/validators";

import { clearProjectAccessModeCache } from "../security/access";
import { assertAuditDatabaseIdentity } from "../testing/audit-fixture";
import { ServiceError, type ServiceContext } from "../types";
import { listProcurementWbsOptions, listPurchaseRequestWbsOptions } from "./purchase-order.service";
import { reviewQuoteAward } from "./fixtures/review-quote-award";
import {
  createProcurementQuote, deleteProcurementQuote, listProcurementQuotesDetailedForRequest,
  listProcurementQuotesForRequest, updateProcurementQuote,
} from "./procurement-quote.service";
import {
  createPurchaseOrderFromQuoteLines, createPurchaseOrdersFromAwards,
  onPurchaseOrderCancelledLinkedToRequest, selectProcurementQuoteAndCreatePo,
} from "./purchase-request-to-po.service";
import {
  cancelPurchaseRequest, createPurchaseRequest, getPurchaseRequestById,
  getPurchaseRequestPoLinks, listPurchaseRequestsByProject, searchPurchaseRequestsByProject,
  returnPurchaseRequest, submitPurchaseRequest, updatePurchaseRequest,
} from "./purchase-request.service";

const live = process.env.BLOQER_AUDIT_LIVE === "1";
const serviceError = (...codes: string[]) => (error: unknown) => error instanceof ServiceError && codes.includes(error.code);

describe("AG-06 request, quotation and award contracts on isolated SQL", { skip: !live, concurrency: false }, () => {
  const tenantId = randomUUID(), foreignTenantId = randomUUID();
  const companyId = randomUUID(), otherCompanyId = randomUUID(), foreignCompanyId = randomUUID();
  const actorUserId = randomUUID(), memberUserId = randomUUID();
  const otherOwnerId = randomUUID();
  const foremanId = randomUUID(), managerId = randomUUID();
  const userIds = [actorUserId, memberUserId, foremanId, managerId, otherOwnerId];
  const contactId = randomUUID(), secondContactId = randomUUID(), foreignContactId = randomUUID();
  const otherProductId = randomUUID(), foreignProductId = randomUUID();
  const tenantIds = [tenantId, foreignTenantId];
  const ctx: ServiceContext = { tenantId, companyId, actorUserId, roles: ["OWNER"] };
  let verified = false;

  before(async () => {
    // Reject even an apparently local database until both connection URLs AND
    // current_database() have matched the maintained audit allowlist.
    await assertAuditDatabaseIdentity(prisma);
    verified = true;
    clearProjectAccessModeCache();
    await prisma.$transaction(async (tx) => {
      await tx.tenant.createMany({ data: tenantIds.map((id) => ({ id, name: "Synthetic AG06 requests", slug: `audit-ag06-requests-${id}`, projectAccessMode: "MEMBERSHIP_SCOPED" as const })) });
      await tx.company.createMany({ data: [
        { id: companyId, tenantId, name: "Synthetic AG06 request company" },
        { id: otherCompanyId, tenantId, name: "Synthetic AG06 other company" },
        { id: foreignCompanyId, tenantId: foreignTenantId, name: "Synthetic AG06 foreign company" },
      ] });
      await tx.user.createMany({ data: userIds.map((id) => ({ id, email: `audit-ag06-requests-${id}@example.test`, status: "ACTIVE" as const })) });
      await tx.userMembership.createMany({ data: [
        { tenantId, companyId, userId: actorUserId, roles: ["OWNER"] },
        { tenantId, companyId: otherCompanyId, userId: otherOwnerId, roles: ["OWNER"] },
        { tenantId, companyId, userId: memberUserId, roles: ["PROCUREMENT"] },
        { tenantId, companyId, userId: foremanId, roles: ["SITE_FOREMAN"] },
        { tenantId, companyId, userId: managerId, roles: ["PROJECT_MANAGER"] },
      ] });
      await tx.contact.createMany({ data: [
        { id: contactId, tenantId, legalName: "Synthetic AG06 supplier A" },
        { id: secondContactId, tenantId, legalName: "Synthetic AG06 supplier B" },
        { id: foreignContactId, tenantId: foreignTenantId, legalName: "Synthetic AG06 foreign supplier" },
      ] });
      await tx.contactRole.createMany({ data: [
        { tenantId, contactId, role: "CLIENT" }, { tenantId, contactId, role: "SUPPLIER" },
        { tenantId, contactId: secondContactId, role: "SUPPLIER" },
        { tenantId: foreignTenantId, contactId: foreignContactId, role: "CLIENT" },
        { tenantId: foreignTenantId, contactId: foreignContactId, role: "SUPPLIER" },
      ] });
      await tx.product.createMany({ data: [
        { id: otherProductId, tenantId, companyId: otherCompanyId, sku: "synthetic-other", name: "Synthetic other product" },
        { id: foreignProductId, tenantId: foreignTenantId, companyId: foreignCompanyId, sku: "synthetic-foreign", name: "Synthetic foreign product" },
      ] });
      await tx.companyProcurementSettings.createMany({ data: [companyId, otherCompanyId, foreignCompanyId].map((id) => ({ companyId: id, minQuotesRequired: 1, apPaymentNotificationChannel: "IN_APP" as const })) });
    }, { timeout: 30_000 });
  });

  after(async () => {
    clearProjectAccessModeCache();
    if (!verified) return;
    try {
      await prisma.$transaction(async (tx) => {
        const tenants = { in: tenantIds };
        await tx.emailDeliveryLog.deleteMany({ where: { tenantId: tenants } });
        await tx.notification.deleteMany({ where: { tenantId: tenants } });
        await tx.userNotificationEmailPreference.deleteMany({ where: { tenantId: tenants } });
        await tx.tenantNotificationEmailPolicy.deleteMany({ where: { tenantId: tenants } });
        await tx.purchaseRequestLine.updateMany({ where: { purchaseRequest: { tenantId: tenants } }, data: { awardedPurchaseOrderId: null } });
        await tx.purchaseOrderLine.deleteMany({ where: { purchaseOrder: { tenantId: tenants } } });
        await tx.purchaseOrder.deleteMany({ where: { tenantId: tenants } });
        await tx.procurementQuoteLine.deleteMany({ where: { procurementQuote: { tenantId: tenants } } });
        await tx.procurementQuote.deleteMany({ where: { tenantId: tenants } });
        await tx.purchaseRequestLine.deleteMany({ where: { purchaseRequest: { tenantId: tenants } } });
        await tx.purchaseRequest.deleteMany({ where: { tenantId: tenants } });
        await tx.auditLog.deleteMany({ where: { tenantId: tenants } });
        await tx.costAnalysisLine.deleteMany({ where: { budget: { tenantId: tenants } } });
        await tx.costItem.deleteMany({ where: { budget: { tenantId: tenants } } });
        await tx.wbsNode.deleteMany({ where: { budget: { tenantId: tenants } } });
        await tx.budget.deleteMany({ where: { tenantId: tenants } });
        await tx.projectMembership.deleteMany({ where: { tenantId: tenants } });
        await tx.project.deleteMany({ where: { tenantId: tenants } });
        await tx.product.deleteMany({ where: { tenantId: tenants } });
        await tx.contactRole.deleteMany({ where: { tenantId: tenants } });
        await tx.contact.deleteMany({ where: { tenantId: tenants } });
        await tx.companyProcurementSettings.deleteMany({ where: { companyId: { in: [companyId, otherCompanyId, foreignCompanyId] } } });
        await tx.userMembership.deleteMany({ where: { tenantId: tenants } });
        await tx.tenantModuleSetting.deleteMany({ where: { tenantId: tenants } });
        await tx.company.deleteMany({ where: { tenantId: tenants } });
        await tx.tenant.deleteMany({ where: { id: tenants } });
        await tx.user.deleteMany({ where: { id: { in: userIds } } });
      }, { timeout: 60_000 });
    } finally { await prisma.$disconnect(); }
  });

  async function scope(options: { tenant?: string; company?: string | null; currency?: string; projectId?: string } = {}) {
    const ownerTenant = options.tenant ?? tenantId;
    const ownerCompany = options.company === undefined ? companyId : options.company;
    const projectId = options.projectId ?? randomUUID();
    const budgetId = randomUUID(), wbsNodeId = randomUUID(), costItemId = randomUUID();
    const apuId = randomUUID(), laborApuId = randomUUID();
    await prisma.$transaction(async (tx) => {
      if (!options.projectId) await tx.project.create({ data: {
        id: projectId, tenantId: ownerTenant, companyId: null,
        clientContactId: ownerTenant === tenantId ? contactId : foreignContactId,
        code: randomUUID(), name: "Synthetic AG06 request project", status: "ACTIVE", country: "AR",
      } });
      const latest = await tx.budget.aggregate({ where: { projectId }, _max: { versionNumber: true } });
      // The real partial unique allows one APPROVED principal per project;
      // additional fixture budgets are addenda attached to that principal.
      const principal = await tx.budget.findFirst({ where: { projectId, tenantId: ownerTenant, parentBudgetId: null }, select: { id: true } });
      await tx.budget.create({ data: { id: budgetId, tenantId: ownerTenant, companyId: ownerCompany, projectId, parentBudgetId: principal?.id ?? null, versionNumber: (latest._max.versionNumber ?? 0) + 1, name: "Synthetic AG06 request budget", currency: options.currency ?? "ARS", status: "APPROVED" } });
      await tx.wbsNode.create({ data: { id: wbsNodeId, budgetId, type: "ITEM", code: "1", name: "Synthetic AG06 request WBS" } });
      await tx.costItem.create({ data: { id: costItemId, budgetId, wbsNodeId, unit: "m2", quantity: "10", unitCostDirect: "40", totalCostDirect: "400" } });
      await tx.costAnalysisLine.createMany({ data: [
        { id: apuId, budgetId, costItemId, category: "MATERIAL", description: "Synthetic material APU", unit: "kg", coefficient: "2", unitCost: "10", totalCost: "20" },
        { id: laborApuId, budgetId, costItemId, category: "LABOR", description: "Synthetic labor APU", unit: "h", coefficient: "1", unitCost: "20", totalCost: "20" },
      ] });
    }, { timeout: 30_000 });
    return { projectId, budgetId, wbsNodeId, costItemId, apuId, laborApuId, companyId: ownerCompany, tenantId: ownerTenant };
  }
  type Scope = Awaited<ReturnType<typeof scope>>;
  const lineInput = (s: Scope, overrides: Partial<CreatePurchaseRequestInput["lines"][number]> = {}): CreatePurchaseRequestInput["lines"][number] => ({
    wbsNodeId: s.wbsNodeId, costAnalysisLineId: s.apuId,
    description: "Synthetic material request", unit: "kg", quantity: "2.5", lineType: "MATERIAL", sortOrder: 0, ...overrides,
  });
  async function request(s: Scope, options: { context?: ServiceContext; lines?: CreatePurchaseRequestInput["lines"]; submitted?: boolean } = {}) {
    const context = options.context ?? ctx;
    const created = await createPurchaseRequest({ projectId: s.projectId, neededByDate: "2026-11-04", notes: "Synthetic request notes", lines: options.lines ?? [lineInput(s)] }, context);
    if (options.submitted) await submitPurchaseRequest(created.id, context, reviewed(created));
    return getPurchaseRequestById(created.id, context);
  }
  type Request = Pick<Awaited<ReturnType<typeof request>>, "id" | "lines">;
  const quoteLines = (pr: Request, unitPrice = "12") => pr.lines.map((line, sortOrder) => ({ purchaseRequestLineId: line.id, unitPrice, taxRate: "0", discountPct: "0", offerKind: "QUOTED" as const, sortOrder }));
  async function quote(pr: Request, options: { supplier?: string; currency?: string; fxRate?: string; unitPrice?: string; context?: ServiceContext } = {}) {
    return createProcurementQuote({ purchaseRequestId: pr.id, supplierContactId: options.supplier ?? contactId, currency: options.currency ?? "ARS", fxRate: options.fxRate, iibbPerceptionRate: "0", validUntil: "2050-01-01", lines: quoteLines(pr, options.unitPrice) }, options.context ?? ctx);
  }

  /** Pause only the service's transaction ENTRY; all interleaved operations and
   * assertions still execute against PostgreSQL. No timing-dependent sleeps. */
  async function interleaveAfterPreview<T>(action: () => Promise<T>, interleaving: () => Promise<unknown>): Promise<T> {
    const original = prisma.$transaction;
    const transact = original.bind(prisma);
    let release!: () => void, reached!: () => void, intercepted = false;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const atTransaction = new Promise<void>((resolve) => { reached = resolve; });
    // Prisma exposes this method through a dynamic proxy descriptor; Node's
    // mock.method cannot replace it. Direct replacement is restored exactly.
    prisma.$transaction = (async (work: (tx: Prisma.TransactionClient) => Promise<unknown>, options: object) => {
      if (!intercepted) { intercepted = true; reached(); await gate; }
      return transact(work, options);
    }) as typeof prisma.$transaction;
    const pending = Promise.resolve().then(action);
    try {
      await Promise.race([atTransaction, pending.then(() => { throw new Error("Expected a service transaction boundary"); })]);
      await interleaving();
      release();
      return await pending;
    } finally { release(); prisma.$transaction = original; await pending.catch(() => undefined); }
  }

  it("creates on a shared project using the active company and excludes another company's requests", async () => {
    const a = await scope(), b = await scope({ projectId: a.projectId, company: otherCompanyId });
    const own = await request(a), other = await request(b, { context: { ...ctx, actorUserId: otherOwnerId, companyId: otherCompanyId } });
    assert.equal(own.companyId, companyId);
    const listed = await listPurchaseRequestsByProject(a.projectId, ctx);
    assert.deepEqual(listed.map((row) => row.id), [own.id]);
    await assert.rejects(() => getPurchaseRequestById(other.id, ctx), serviceError("FORBIDDEN"));
  });

  it("T04 recovers one manual request under simultaneous submissions and keeps later edits intact", async () => {
    const a = await scope(), idempotencyKey = randomUUID();
    const input = { projectId: a.projectId, neededByDate: "2026-12-17", lines: [lineInput(a)], idempotencyKey };
    const save = () => createPurchaseRequest(input, ctx, companyId);
    const [first, second] = await Promise.all([save(), save()]);
    assert.equal(first.id, idempotencyKey);
    assert.equal(second.id, first.id);
    assert.equal(second.lines[0]?.id, first.lines[0]?.id);
    const edited = await updatePurchaseRequest(first.id, { notes: "Later revision" }, ctx, reviewed(first));
    assert.equal((await save()).notes, edited.notes);
    await assert.rejects(createPurchaseRequest({ ...input, notes: edited.notes }, ctx, companyId), serviceError("CONFLICT"));
    await assert.rejects(createPurchaseRequest({ ...input, lines: [lineInput(a, { quantity: "4" })] }, ctx, companyId), serviceError("CONFLICT"));
    assert.equal(await prisma.purchaseRequest.count({ where: { tenantId, projectId: a.projectId } }), 1);
    assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: first.id, action: "purchase_request.created" } }), 1);
    const next = await createPurchaseRequest({ ...input, idempotencyKey: randomUUID() }, ctx, companyId);
    assert.notEqual(next.id, first.id);
    assert.equal(next.number, first.number + 1);
  });

  it("T04 cannot recover a request across actors, company, project, tenant or revoked membership", async () => {
    const a = await scope({ company: null }), b = await scope(), idempotencyKey = randomUUID();
    const member = { tenantId, projectId: a.projectId, userId: foremanId };
    await prisma.projectMembership.create({ data: member });
    const input = { projectId: a.projectId, neededByDate: "2026-12-17", lines: [lineInput(a)], idempotencyKey };
    const foreman: ServiceContext = { ...ctx, actorUserId: foremanId, roles: ["SITE_FOREMAN"] };
    const save = () => createPurchaseRequest(input, foreman, companyId);
    await save();
    await assert.rejects(createPurchaseRequest(input, ctx, companyId), serviceError("CONFLICT"));
    const other = { ...ctx, actorUserId: otherOwnerId, companyId: otherCompanyId };
    await assert.rejects(createPurchaseRequest(input, other, otherCompanyId), serviceError("CONFLICT"));
    await assert.rejects(createPurchaseRequest({ ...input, projectId: b.projectId, lines: [lineInput(b)] }, ctx, companyId), serviceError("CONFLICT"));
    await assert.rejects(createPurchaseRequest(input, { ...ctx, tenantId: foreignTenantId, companyId: foreignCompanyId }),
      serviceError("NOT_FOUND", "FORBIDDEN"));
    await assert.rejects(interleaveAfterPreview(save, () => prisma.projectMembership.deleteMany({ where: member })), serviceError("FORBIDDEN"));
    assert.equal(await prisma.purchaseRequest.count({ where: { tenantId, projectId: { in: [a.projectId, b.projectId] } } }), 1);
    await prisma.projectMembership.create({ data: member });
    assert.equal((await save()).id, idempotencyKey);
  });

  it("keeps the order's company and all reviewed partidas when redirecting direct entry to a request", async () => {
    const a = await scope({ company: null });
    const b = await scope({ projectId: a.projectId, company: null });
    const data = {
      projectId: a.projectId, neededByDate: "2026-12-18",
      lines: [lineInput(a), lineInput(b, { sortOrder: 1, costAnalysisLineId: null, quantity: "2.1256" })],
    };
    await assert.rejects(
      () => createPurchaseRequest(data, { ...ctx, companyId: otherCompanyId }, companyId),
      serviceError("CONFLICT"),
    );
    assert.equal(await prisma.purchaseRequest.count({ where: { tenantId, projectId: a.projectId } }), 0);
    const prepared = await createPurchaseRequest(data, ctx, companyId);
    assert.equal(prepared.companyId, companyId);
    assert.equal(prepared.status, "DRAFT");
    assert.deepEqual(prepared.lines.map((line) => [line.wbsNodeId, line.costAnalysisLineId]), [
      [a.wbsNodeId, a.apuId], [b.wbsNodeId, null],
    ]);
    assert.equal(prepared.lines[1]!.quantity, "2.1256");
    assert.equal(await prisma.purchaseOrder.count({ where: { tenantId, projectId: a.projectId } }), 0);
  });

  it("lets the assigned foreman select a budget item and the assigned manager open that exact draft", async () => {
    const own = await scope();
    await scope({ projectId: own.projectId, company: otherCompanyId });
    const foreman: ServiceContext = { ...ctx, actorUserId: foremanId, roles: ["SITE_FOREMAN"] };
    const manager: ServiceContext = { ...ctx, actorUserId: managerId, roles: ["PROJECT_MANAGER"] };
    await assert.rejects(listPurchaseRequestWbsOptions(own.projectId, foreman), serviceError("FORBIDDEN"));
    await prisma.projectMembership.create({ data: { tenantId, projectId: own.projectId, userId: foremanId } });
    const options = await listPurchaseRequestWbsOptions(own.projectId, foreman);
    assert.deepEqual(options.map(option => option.id), [own.wbsNodeId]);
    assert.ok(options[0]!.apuLines.some(item => item.id === own.apuId));
    assert.equal(options[0]!.availableSaldo, null);
    assert.equal(options[0]!.budgetUnitCost, null);
    assert.ok(options[0]!.apuLines.every(item => item.unitCost === ""));
    assert.equal(options[0]!.directUnitCost, undefined);
    assert.equal(options[0]!.materialReferences, undefined);
    await assert.rejects(listProcurementWbsOptions(own.projectId, foreman), serviceError("FORBIDDEN"));

    const draft = await request(own, { context: foreman });
    assert.equal(draft.lines[0]!.apuUnitCost, null);
    assert.equal(draft.estimatedAmount, null);
    await assert.rejects(getPurchaseRequestById(draft.id, manager), serviceError("FORBIDDEN"));
    await prisma.projectMembership.create({ data: { tenantId, projectId: own.projectId, userId: managerId } });
    const listed = await listPurchaseRequestsByProject(own.projectId, manager);
    assert.deepEqual(listed.map(row => [row.code, row.id]), [[draft.code, draft.id]]);
    const saved = await getPurchaseRequestById(listed[0]!.id, manager);
    assert.ok(saved.lines[0]!.apuUnitCost);
    assert.equal(saved.estimatedAmount, "25.00");
    assert.equal(saved.requestedByUserId, foremanId);
    assert.equal(saved.status, "DRAFT");
    assert.equal(saved.submittedAt, null);
    assert.deepEqual(saved.lines.map(line => [line.wbsNodeId, line.costAnalysisLineId, line.quantity, line.unit]), [
      [own.wbsNodeId, own.apuId, "2.5000", "kg"],
    ]);
    assert.equal((await getPurchaseRequestPoLinks(saved.id, manager)).hasAny, false);
  });

  it("scopes every request mutation and child-link read to tenant, company and project membership", async () => {
    const s = await scope(), pr = await request(s);
    const foreignContext = { ...ctx, tenantId: foreignTenantId, companyId: foreignCompanyId };
    const otherCompanyContext = { ...ctx, companyId: otherCompanyId };
    const unassigned = { ...ctx, actorUserId: memberUserId, roles: ["PROCUREMENT" as const] };
    const operations = [
      (c: ServiceContext) => getPurchaseRequestById(pr.id, c),
      (c: ServiceContext) => getPurchaseRequestPoLinks(pr.id, c),
      (c: ServiceContext) => updatePurchaseRequest(pr.id, { notes: "Must not write" }, c, reviewed(pr)),
      (c: ServiceContext) => submitPurchaseRequest(pr.id, c, reviewed(pr)),
      (c: ServiceContext) => returnPurchaseRequest(pr.id, "Must not write", c, reviewed(pr)),
      (c: ServiceContext) => cancelPurchaseRequest(pr.id, c, reviewed(pr)),
    ];
    for (const run of operations) {
      await assert.rejects(() => run(foreignContext), serviceError("NOT_FOUND"));
      await assert.rejects(() => run(otherCompanyContext), serviceError("FORBIDDEN"));
      await assert.rejects(() => run(unassigned), serviceError("FORBIDDEN"));
    }
    assert.equal((await prisma.purchaseRequest.findUniqueOrThrow({ where: { id: pr.id } })).status, "DRAFT");
  });

  it("never creates a request in an inactive company, including a private project opened from global", async () => {
    const work = await scope();
    await prisma.project.update({ where: { id: work.projectId }, data: { companyId } });
    await prisma.company.update({ where: { id: companyId }, data: { status: "INACTIVE" } });
    try {
      for (const context of [ctx, { ...ctx, companyId: null }]) {
        await assert.rejects(request(work, { context }), serviceError("NOT_FOUND"));
      }
      assert.equal(await prisma.purchaseRequest.count({ where: { projectId: work.projectId } }), 0);
    } finally {
      await prisma.company.update({ where: { id: companyId }, data: { status: "ACTIVE" } });
    }
  });

  it("enforces procurement gates and read-only roles before writing a request", async () => {
    const s = await scope(), input = { projectId: s.projectId, neededByDate: "2026-11-04", lines: [lineInput(s)] };
    await assert.rejects(() => createPurchaseRequest(input, { ...ctx, roles: ["VIEWER"] }), serviceError("FORBIDDEN"));
    await prisma.tenantModuleSetting.create({ data: { tenantId, moduleKey: "PROCUREMENT", isEnabled: false } });
    try { await assert.rejects(() => createPurchaseRequest(input, ctx), serviceError("FORBIDDEN")); }
    finally { await prisma.tenantModuleSetting.deleteMany({ where: { tenantId, moduleKey: "PROCUREMENT" } }); }
    assert.equal(await prisma.purchaseRequest.count({ where: { projectId: s.projectId } }), 0);
  });

  it("rejects cross-company WBS/APU/products and cross-tenant products without partial documents", async () => {
    const s = await scope(), other = await scope({ projectId: s.projectId, company: otherCompanyId });
    const badLines = [
      lineInput(other), lineInput(s, { costAnalysisLineId: other.apuId }),
      lineInput(s, { productId: otherProductId }), lineInput(s, { productId: foreignProductId }),
    ];
    for (const line of badLines) await assert.rejects(() => request(s, { lines: [line] }), serviceError("NOT_FOUND", "FORBIDDEN", "CONFLICT"));
    assert.equal(await prisma.purchaseRequest.count({ where: { projectId: s.projectId } }), 0);
  });

  it("T24 the shortcut never adds a newly priced line and rechecks the exact set of free lines", async () => {
    const s = await scope();
    const pr = await request(s, { submitted: true, lines: [
      lineInput(s), lineInput(s, { description: "Synthetic labor request", costAnalysisLineId: s.laborApuId,
        lineType: "SERVICE", unit: "h", quantity: "1.5", sortOrder: 1 }),
    ] });
    const q = await createProcurementQuote({
      purchaseRequestId: pr.id, supplierContactId: contactId, currency: "ARS", iibbPerceptionRate: "0", validUntil: "2050-01-01",
      lines: quoteLines(pr).map((line, index) => index === 0 ? line : { ...line, unitPrice: "0", offerKind: "NOT_QUOTED" as const }),
    }, ctx);
    const [displayed] = await listProcurementQuotesDetailedForRequest(pr.id, ctx);
    const group = { procurementQuoteId: q.id, awardRevision: displayed!.awardRevision, purchaseRequestLineIds: [pr.lines[0]!.id] };
    await assert.rejects(interleaveAfterPreview(
      () => selectProcurementQuoteAndCreatePo(group, ctx),
      () => updateProcurementQuote(q.id, pr.id, { lines: quoteLines(pr) }, ctx),
    ), { code: "CONFLICT", message: /oferta cambió/ });
    const [fresh] = await listProcurementQuotesDetailedForRequest(pr.id, ctx);
    const current = { ...group, awardRevision: fresh!.awardRevision };
    await assert.rejects(selectProcurementQuoteAndCreatePo(current, ctx), { code: "CONFLICT", message: /ítems pendientes/ });
    assert.equal(await prisma.purchaseOrder.count({ where: { purchaseRequestId: pr.id } }), 0);
    assert.equal(await prisma.purchaseRequestLine.count({ where: { purchaseRequestId: pr.id, awardedPurchaseOrderId: { not: null } } }), 0);
    const reviewed = { ...current, purchaseRequestLineIds: pr.lines.map(line => line.id).reverse() };
    const result = await selectProcurementQuoteAndCreatePo(reviewed, ctx);
    const order = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: result.purchaseOrderId }, include: { lines: true } });
    assert.equal(order.status, "DRAFT");
    assert.equal(order.totalAmount.toFixed(2), fresh?.totalAmount);
    assert.deepEqual(new Set(order.lines.map(line => line.purchaseRequestLineId)), new Set(reviewed.purchaseRequestLineIds));
  });

  it("T24 price-only changes abort both paths, including the first group of a multi-supplier award", async () => {
    const s = await scope();
    const pr = await request(s, { submitted: true, lines: [
      lineInput(s), lineInput(s, { description: "Second item", sortOrder: 1 }),
    ] });
    const a = await quote(pr), b = await quote(pr, { supplier: secondContactId });
    const offers = await listProcurementQuotesDetailedForRequest(pr.id, ctx);
    const first = { procurementQuoteId: a.id, purchaseRequestLineIds: [pr.lines[0]!.id], awardRevision: offers.find(offer => offer.id === a.id)!.awardRevision };
    const second = { procurementQuoteId: b.id, purchaseRequestLineIds: [pr.lines[1]!.id], awardRevision: offers.find(offer => offer.id === b.id)!.awardRevision };
    const quick = () => selectProcurementQuoteAndCreatePo({ ...second, purchaseRequestLineIds: pr.lines.map(line => line.id) }, ctx);
    const batch = () => createPurchaseOrdersFromAwards(pr.id, [first, second], ctx);
    // A historical line-only change does not bump the quote header timestamp.
    const line = await prisma.procurementQuoteLine.findFirstOrThrow({ where: { procurementQuoteId: b.id, purchaseRequestLineId: pr.lines[1]!.id } });
    await prisma.procurementQuoteLine.update({ where: { id: line.id }, data: { unitPrice: line.unitPrice.plus(1) } });
    await assert.rejects(quick(), { code: "CONFLICT", message: /oferta cambió/ });
    await assert.rejects(batch(), { code: "CONFLICT", message: /oferta cambió/ });
    await prisma.procurementQuoteLine.update({ where: { id: line.id }, data: { unitPrice: line.unitPrice } });
    await assert.rejects(interleaveAfterPreview(batch, () => updateProcurementQuote(b.id, pr.id, {
      lines: quoteLines(pr).map((line, index) => index === 0 ? line : { ...line, unitPrice: "13" }),
    }, ctx)), { code: "CONFLICT", message: /oferta cambió/ });
    await assert.rejects(quick(), { code: "CONFLICT", message: /oferta cambió/ });
    assert.equal(await prisma.purchaseOrder.count({ where: { purchaseRequestId: pr.id } }), 0);
    assert.equal(await prisma.purchaseRequestLine.count({ where: { purchaseRequestId: pr.id, awardedPurchaseOrderId: { not: null } } }), 0);
    assert.equal(await prisma.procurementQuote.count({ where: { purchaseRequestId: pr.id, status: "RECEIVED" } }), 2);
    const fresh = (await listProcurementQuotesDetailedForRequest(pr.id, ctx)).find(offer => offer.id === b.id)!;
    const result = await createPurchaseOrdersFromAwards(pr.id, [first, { ...second, awardRevision: fresh.awardRevision }], ctx);
    assert.equal(result.purchaseOrderIds.length, 2);
    const order = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: result.purchaseOrderIds[1] }, include: { lines: true } });
    assert.equal(order.supplierContactId, secondContactId);
    assert.equal(order.lines[0]?.unitPrice.toString(), "13");
    assert.equal(order.lines[0]?.purchaseRequestLineId, pr.lines[1]!.id);
  });

  it("T29 rechecks the active catalog on SC creation, line replacement and both award paths", async () => {
    const s = await scope();
    const product = await prisma.product.create({ data: { tenantId, companyId, unit: "kg", sku: randomUUID(), name: "Synthetic item" } });
    const lines = [lineInput(s, { productId: product.id })];
    const pr = await request(s, { submitted: true, lines });
    const q = await quote(pr);
    const draft = await request(s);
    const group = await reviewQuoteAward(q.id);
    const single = () => selectProcurementQuoteAndCreatePo(group, ctx);
    const batch = () => createPurchaseOrdersFromAwards(pr.id, [group], ctx);
    const checkDenied = async (code: "CONFLICT" | "FORBIDDEN") => {
      await assert.rejects(request(s, { lines }), serviceError(code));
      await assert.rejects(updatePurchaseRequest(draft.id, { lines }, ctx, reviewed(draft)), serviceError(code));
      await assert.rejects(single(), serviceError(code));
      await assert.rejects(batch(), serviceError(code));
      assert.equal(await prisma.purchaseOrder.count({ where: { tenantId, projectId: s.projectId } }), 0);
      assert.equal((await prisma.purchaseRequestLine.findUniqueOrThrow({ where: { id: pr.lines[0]!.id } })).awardedPurchaseOrderId, null);
      assert.equal((await prisma.procurementQuote.findUniqueOrThrow({ where: { id: q.id } })).status, "RECEIVED");
    };
    await prisma.product.update({ where: { id: product.id }, data: { status: "INACTIVE" } });
    await checkDenied("CONFLICT");
    await prisma.product.update({ where: { id: product.id }, data: { status: "ACTIVE" } });
    const gate = await prisma.tenantModuleSetting.create({ data: { tenantId, moduleKey: "INVENTORY", isEnabled: false } });
    try {
      await checkDenied("FORBIDDEN");
      const withoutProduct = await request(s, { submitted: true });
      const plain = await quote(withoutProduct);
      assert.ok((await selectProcurementQuoteAndCreatePo(await reviewQuoteAward(plain.id), ctx)).purchaseOrderId);
    } finally {
      await prisma.tenantModuleSetting.delete({ where: { id: gate.id } });
    }
    const result = await batch();
    const row = await prisma.purchaseOrderLine.findFirstOrThrow({ where: { purchaseOrderId: result.purchaseOrderIds[0]! } });
    assert.equal(row.productId, product.id);
  });

  it("serializes company-wide request numbers across different projects", async () => {
    const a = await scope(), b = await scope();
    const [left, right] = await Promise.all([request(a), request(b)]);
    assert.notEqual(left.number, right.number);
    assert.equal(Math.abs(left.number - right.number), 1);
  });

  it("T19 requires another review before snapshotting lines edited after submission preview", async () => {
    const s = await scope(), pr = await request(s);
    await assert.rejects(interleaveAfterPreview(
      () => submitPurchaseRequest(pr.id, ctx, reviewed(pr)),
      () => updatePurchaseRequest(pr.id, { lines: [lineInput(s, { quantity: "3.125" })] }, ctx, reviewed(pr)),
    ), { code: "CONFLICT", message: /cambió/ });
    const edited = await getPurchaseRequestById(pr.id, ctx);
    assert.equal(edited.status, "DRAFT");
    assert.equal(edited.lines[0]!.budgetUnitCostSnapshot, null);
    assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: pr.id, action: "purchase_request.submitted" } }), 0);
    await submitPurchaseRequest(pr.id, ctx, reviewed(edited));
    const saved = await prisma.purchaseRequest.findUniqueOrThrow({ where: { id: pr.id }, include: { lines: true } });
    assert.equal(saved.status, "SUBMITTED");
    assert.notEqual(saved.lines[0]!.id, pr.lines[0]!.id);
    assert.equal(saved.lines[0]!.quantity.toFixed(4), "3.1250");
    assert.equal(saved.lines[0]!.budgetUnitCostSnapshot?.toFixed(4), "10.0000");
    assert.equal(saved.lines[0]!.budgetQuantitySnapshot?.toFixed(4), "20.0000");
  });

  it("T19 permits only one of two editors of the same request and preserves the winning revision", async () => {
    const s = await scope(), pr = await request(s);
    const initial = reviewed(pr);
    const attempts = await Promise.allSettled(["first", "second"].map((notes, i) =>
      updatePurchaseRequest(pr.id, { notes, lines: [lineInput(s, { quantity: String(i + 3) })] }, ctx, initial),
    ));
    const winner = attempts.findIndex(result => result.status === "fulfilled");
    assert.notEqual(winner, -1);
    const rejected = attempts[1 - winner]!;
    assert.ok(rejected.status === "rejected" && serviceError("CONFLICT")(rejected.reason));
    const current = await getPurchaseRequestById(pr.id, ctx);
    assert.equal(current.notes, ["first", "second"][winner]);
    assert.equal(current.lines[0]!.quantity, `${winner + 3}.0000`);
    assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: pr.id, action: "purchase_request.updated" } }), 1);
    for (const review of [initial, { ...reviewed(current), companyId: otherCompanyId }, { ...reviewed(current), projectId: randomUUID() }]) {
      await assert.rejects(updatePurchaseRequest(pr.id, { notes: "Stale" }, ctx, review), serviceError("CONFLICT"));
      await assert.rejects(submitPurchaseRequest(pr.id, ctx, review), serviceError("CONFLICT"));
      await assert.rejects(cancelPurchaseRequest(pr.id, ctx, review), serviceError("CONFLICT"));
    }
    const saved = await updatePurchaseRequest(pr.id, { notes: "Reviewed" }, ctx, reviewed(current));
    assert.equal(saved.notes, "Reviewed");
    assert.equal(saved.lines[0]!.id, current.lines[0]!.id);
  });

  for (const shared of [true, false]) {
    for (const batch of [true, false]) {
      it(`T03 rejects inactive company at ${batch ? "batch" : "single"} award on a ${shared ? "shared" : "private"} project and allows a fresh authorized award`, async () => {
        const s = await scope();
        if (!shared) await prisma.project.update({ where: { id: s.projectId }, data: { companyId } });
        const pr = await request(s, { submitted: true });
        const q = await quote(pr);
        const group = await reviewQuoteAward(q.id);
        const award = () => batch
          ? createPurchaseOrdersFromAwards(pr.id, [group], ctx)
          : selectProcurementQuoteAndCreatePo(group, ctx);
        const setStatus = (status: "ACTIVE" | "INACTIVE") => prisma.company.update({ where: { id: companyId }, data: { status } });
        try {
          await assert.rejects(interleaveAfterPreview(async () => await award(), () => setStatus("INACTIVE")), {
            code: "CONFLICT", message: /empresa.*no está disponible/,
          });
          await assert.rejects(award(), serviceError("CONFLICT"));
          assert.equal(await prisma.purchaseOrder.count({ where: { tenantId, projectId: s.projectId } }), 0);
          assert.equal(await prisma.purchaseRequestLine.count({ where: { purchaseRequestId: pr.id, awardedPurchaseOrderId: { not: null } } }), 0);
          assert.equal((await prisma.purchaseRequest.findUniqueOrThrow({ where: { id: pr.id } })).status, "SUBMITTED");
          assert.equal((await prisma.procurementQuote.findUniqueOrThrow({ where: { id: q.id } })).status, "RECEIVED");
        } finally {
          await setStatus("ACTIVE");
        }
        await award();
        const order = await prisma.purchaseOrder.findFirstOrThrow({ where: { tenantId, projectId: s.projectId } });
        assert.equal(order.status, "DRAFT");
        assert.equal(order.companyId, companyId);
        assert.equal((await prisma.purchaseRequestLine.findUniqueOrThrow({ where: { id: pr.lines[0]!.id } })).awardedPurchaseOrderId, order.id);
      });
    }
  }

  it("T19 a repeated request submission requires a new review before returning or cancelling it", async () => {
    const s = await scope(), first = await request(s, { submitted: true });
    const returned = await returnPurchaseRequest(first.id, "Check materials", ctx, reviewed(first));
    const corrected = await updatePurchaseRequest(first.id, { notes: "New scope" }, ctx, reviewed(returned));
    const submitted = await submitPurchaseRequest(first.id, ctx, reviewed(corrected));
    for (const review of [reviewed(first), { ...reviewed(submitted), companyId: otherCompanyId }]) {
      await assert.rejects(returnPurchaseRequest(first.id, "Old review", ctx, review), serviceError("CONFLICT"));
      await assert.rejects(cancelPurchaseRequest(first.id, ctx, review), serviceError("CONFLICT"));
    }
    assert.equal((await getPurchaseRequestById(first.id, ctx)).status, "SUBMITTED");
    assert.equal((await cancelPurchaseRequest(first.id, ctx, reviewed(submitted))).status, "CANCELLED");
  });

  it("rechecks all quotation history when quote creation wins after return's preview", async () => {
    const s = await scope(), pr = await request(s, { submitted: true });
    await assert.rejects(() => interleaveAfterPreview(() => returnPurchaseRequest(pr.id, "Corregir materiales", ctx, reviewed(pr)), () => quote(pr)), serviceError("CONFLICT"));
    const saved = await prisma.purchaseRequest.findUniqueOrThrow({ where: { id: pr.id }, include: { lines: true } });
    assert.equal(saved.status, "SUBMITTED"); assert.equal(saved.returnedAt, null);
    assert.equal(saved.lines[0]!.budgetUnitCostSnapshot?.toFixed(4), "10.0000");
  });

  it("rejects a stale quote payload when return, edit and resubmit replace its previewed lines", async () => {
    const s = await scope(), pr = await request(s, { submitted: true });
    await assert.rejects(() => interleaveAfterPreview(() => quote(pr), async () => {
      const returned = await returnPurchaseRequest(pr.id, "Revisar cantidades", ctx, reviewed(pr));
      const edited = await updatePurchaseRequest(pr.id, { lines: [lineInput(s, { quantity: "4" })] }, ctx, reviewed(returned));
      await submitPurchaseRequest(pr.id, ctx, reviewed(edited));
    }), serviceError("CONFLICT"));
    const saved = await prisma.purchaseRequest.findUniqueOrThrow({ where: { id: pr.id }, include: { lines: true } });
    assert.equal(saved.status, "SUBMITTED"); assert.equal(saved.lines[0]!.quantity.toFixed(4), "4.0000");
    assert.equal(await prisma.procurementQuote.count({ where: { purchaseRequestId: pr.id } }), 0);
  });

  it("rechecks linked active orders when an award wins after cancellation's preview", async () => {
    const s = await scope(), pr = await request(s, { submitted: true }), q = await quote(pr);
    await assert.rejects(() => interleaveAfterPreview(() => cancelPurchaseRequest(pr.id, ctx, reviewed(pr)), async () => selectProcurementQuoteAndCreatePo(await reviewQuoteAward(q.id), ctx)), serviceError("CONFLICT"));
    assert.equal((await prisma.purchaseRequest.findUniqueOrThrow({ where: { id: pr.id } })).status, "QUOTE_SELECTED");
    assert.equal(await prisma.purchaseOrder.count({ where: { purchaseRequestId: pr.id, status: "DRAFT" } }), 1);
  });

  it("rolls return and cancellation back atomically when their audit insertion fails", async () => {
    const s = await scope(), pr = await request(s, { submitted: true });
    const original = prisma.$transaction;
    const transact = original.bind(prisma);
    prisma.$transaction = (async (work: (tx: Prisma.TransactionClient) => Promise<unknown>, options: object) => transact(async (tx) => {
      const audit = new Proxy(tx.auditLog, { get(target, key) { return key === "create" ? async () => { throw new Error("synthetic request audit failure"); } : Reflect.get(target, key); } });
      return work(new Proxy(tx, { get(target, key) { return key === "auditLog" ? audit : Reflect.get(target, key); } }));
    }, options)) as typeof prisma.$transaction;
    try {
      await assert.rejects(() => returnPurchaseRequest(pr.id, "Volver a revisar", ctx, reviewed(pr)), /synthetic request audit failure/);
      await assert.rejects(() => cancelPurchaseRequest(pr.id, ctx, reviewed(pr)), /synthetic request audit failure/);
    } finally { prisma.$transaction = original; }
    const saved = await prisma.purchaseRequest.findUniqueOrThrow({ where: { id: pr.id }, include: { lines: true } });
    assert.equal(saved.status, "SUBMITTED"); assert.equal(saved.returnedAt, null);
    assert.equal(saved.lines[0]!.budgetUnitCostSnapshot?.toFixed(4), "10.0000");
    assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: pr.id, action: { in: ["purchase_request.returned_for_changes", "purchase_request.cancelled"] } } }), 0);
  });

  it("D126 blocks return for rejected and superseded histories without rewriting any offer", async () => {
    for (const status of ["REJECTED", "SUPERSEDED"] as const) {
      const s = await scope(), pr = await request(s, { submitted: true }), q = await quote(pr);
      await prisma.procurementQuote.update({ where: { id: q.id }, data: { status } });
      await assert.rejects(() => returnPurchaseRequest(pr.id, "Cambiar materiales", ctx, reviewed(pr)), serviceError("CONFLICT"));
      assert.equal((await prisma.procurementQuote.findUniqueOrThrow({ where: { id: q.id } })).status, status);
      assert.equal((await prisma.purchaseRequest.findUniqueOrThrow({ where: { id: pr.id } })).status, "SUBMITTED");
    }
  });

  it("D126 keeps auditable quotation history after its last received offer is deleted", async () => {
    const s = await scope();
    const original = await request(s, { submitted: true, lines: [lineInput(s, { unit: "barra" })] });
    await prisma.purchaseRequestLine.update({
      where: { id: original.lines[0]!.id }, data: { budgetUnitCostSnapshot: "10", budgetQuantitySnapshot: "20" },
    });
    const unrelated = await request(s, { submitted: true });
    assert.equal((await getPurchaseRequestById(original.id, ctx)).hasQuoteHistory, false);
    await assert.rejects(interleaveAfterPreview(
      () => returnPurchaseRequest(original.id, "Corregir unidad", ctx, reviewed(original)),
      async () => {
        const q = await quote(original);
        await deleteProcurementQuote(q.id, original.id, ctx);
      },
    ), serviceError("CONFLICT"));
    assert.deepEqual(await listProcurementQuotesForRequest(original.id, ctx), []);
    assert.equal((await getPurchaseRequestById(original.id, ctx)).hasQuoteHistory, true);
    assert.equal((await getPurchaseRequestById(unrelated.id, ctx)).hasQuoteHistory, false);
    await returnPurchaseRequest(unrelated.id, "Revisar cantidades", ctx, reviewed(unrelated));

    // A partially retained audit trail may start with the later resubmission.
    await prisma.auditLog.deleteMany({ where: { tenantId, entityId: original.id, action: "purchase_request.submitted" } });
    await assert.rejects(returnPurchaseRequest(original.id, "Rectificar unidad", ctx, reviewed(original)), serviceError("CONFLICT"));
    const draft = await prisma.purchaseRequest.update({ where: { id: original.id }, data: { status: "DRAFT" } });
    await assert.rejects(updatePurchaseRequest(original.id, { lines: [lineInput(s, { unit: "kg" })] }, ctx, reviewed(draft)), serviceError("CONFLICT"));
    const edited = await updatePurchaseRequest(original.id, { notes: "Aclaración de cabecera" }, ctx, reviewed(draft));
    await prisma.costAnalysisLine.update({ where: { id: s.apuId }, data: { unit: "barra", unitCost: "99" } });
    const resubmitted = await submitPurchaseRequest(original.id, ctx, reviewed(edited));
    assert.equal(resubmitted.lines[0]!.budgetUnitCostSnapshot, null);
    // If only the deletion survives, it identifies the SC but cannot date the original quote.
    await prisma.auditLog.deleteMany({ where: { tenantId, projectId: s.projectId, action: "procurement_quote.received" } });
    const legacy = await getPurchaseRequestById(original.id, ctx);
    assert.equal(legacy.hasQuoteHistory, true);
    assert.equal(legacy.lines[0]!.budgetUnitCostSnapshot, null);
    assert.equal(legacy.lines[0]!.apuUnitCost, "99.0000");
    await assert.rejects(returnPurchaseRequest(original.id, "Rectificar unidad", ctx, reviewed(legacy)), serviceError("CONFLICT"));
    const [saved] = await prisma.purchaseRequestLine.findMany({ where: { purchaseRequestId: original.id } });
    assert.equal(saved?.id, original.lines[0]!.id);
    assert.equal(saved?.unit, "barra");
    assert.equal(saved?.budgetUnitCostSnapshot?.toFixed(4), "10.0000");
  });

  it("Q-061 retires a quoted request in bars and submits a separately documented quantity in kg", async () => {
    const s = await scope();
    const original = await request(s, { submitted: true, lines: [lineInput(s, { unit: "barra", quantity: "3" })] });
    const [item] = original.lines;
    assert.ok(item);
    const { id: quoteId } = await quote(original);
    const [offer] = await listProcurementQuotesDetailedForRequest(original.id, ctx);
    assert.ok(offer);
    assert.equal(offer.status, "RECEIVED");
    assert.equal(offer.totalAmount, "36.00");
    assert.equal(original.estimatedAmount, null);
    assert.equal(offer.lines[0]!.budgetUnitCostSnapshot, null);
    const correctedLine = lineInput(s, { unit: "kg", quantity: "48.75" });
    await assert.rejects(updatePurchaseRequest(original.id, { lines: [correctedLine] }, ctx, reviewed(original)), serviceError("CONFLICT"));
    await assert.rejects(returnPurchaseRequest(original.id, "Unidad incorrecta", ctx, reviewed(original)), serviceError("CONFLICT"));
    assert.equal((await getPurchaseRequestPoLinks(original.id, ctx)).hasAny, false);
    const history = await prisma.procurementQuote.findUniqueOrThrow({
      where: { id: quoteId }, select: { receivedAt: true, validUntil: true, supplierContactId: true, lines: true },
    });
    const cancelled = await cancelPurchaseRequest(original.id, ctx, reviewed(original));
    assert.equal(cancelled.status, "CANCELLED");
    assert.deepEqual(cancelled.lines, original.lines);
    assert.deepEqual(cancelled.neededByDate, original.neededByDate);
    assert.deepEqual(cancelled.submittedAt, original.submittedAt);
    await assert.rejects(cancelPurchaseRequest(original.id, ctx, reviewed(cancelled)), serviceError("CONFLICT"));
    await assert.rejects(selectProcurementQuoteAndCreatePo({
      procurementQuoteId: quoteId, awardRevision: offer.awardRevision, purchaseRequestLineIds: [item.id],
    }, ctx), serviceError("CONFLICT"));

    const replacement = await createPurchaseRequest({
      projectId: s.projectId, neededByDate: "2026-11-06",
      notes: `Reemplaza ${original.code}. Pesaje sintético: 48,75 kg.`, lines: [correctedLine],
    }, ctx);
    assert.equal(replacement.status, "DRAFT");
    const submitted = await submitPurchaseRequest(replacement.id, ctx, reviewed(replacement));
    assert.equal(submitted.status, "SUBMITTED");
    assert.notEqual(submitted.code, original.code);
    assert.notEqual(submitted.lines[0]!.id, item.id);
    assert.equal(submitted.neededByDate?.toISOString().slice(0, 10), "2026-11-06");
    assert.deepEqual(submitted.lines.map(line => [line.wbsNodeId, line.costAnalysisLineId, line.quantity, line.unit]), [
      [s.wbsNodeId, s.apuId, "48.7500", "kg"],
    ]);
    assert.equal(submitted.estimatedAmount, "487.50");
    assert.deepEqual(await listProcurementQuotesDetailedForRequest(submitted.id, ctx), []);
    const [rejected] = await listProcurementQuotesDetailedForRequest(original.id, ctx);
    assert.notEqual(rejected?.awardRevision, offer.awardRevision);
    assert.deepEqual(rejected, { ...offer, status: "REJECTED", awardRevision: rejected?.awardRevision });
    assert.deepEqual(await prisma.procurementQuote.findUniqueOrThrow({
      where: { id: quoteId }, select: { receivedAt: true, validUntil: true, supplierContactId: true, lines: true },
    }), history);
    const where = { tenantId, companyId, projectId: s.projectId };
    assert.equal(await prisma.purchaseRequest.count({ where }), 2);
    assert.equal(await prisma.purchaseOrder.count({ where }), 0);
    assert.equal(await prisma.purchaseReceipt.count({ where }), 0);
    assert.equal(await prisma.stockMovement.count({ where }), 0);
    assert.equal(await prisma.supplierInvoice.count({ where }), 0);
    assert.equal(await prisma.payable.count({ where }), 0);
    assert.equal(await prisma.payment.count({ where }), 0);
    assert.equal(await prisma.accountMovement.count({ where }), 0);
  });

  it("Q-061 shows only unit-compatible budget references on requests and their quotation history", async () => {
    const s = await scope();
    const pr = await request(s, { submitted: true, lines: [
      lineInput(s, { unit: "barras" }),
      lineInput(s, { costAnalysisLineId: null, description: "Synthetic material APU", unit: "barras", sortOrder: 1 }),
      lineInput(s, { costAnalysisLineId: null, unit: " M2 ", sortOrder: 2 }),
      lineInput(s, { unit: " KG ", sortOrder: 3 }),
    ] });
    const snapshots = () => prisma.purchaseRequestLine.findMany({
      where: { purchaseRequestId: pr.id }, orderBy: { sortOrder: "asc" },
      select: { budgetUnitCostSnapshot: true, budgetQuantitySnapshot: true },
    });
    assert.deepEqual((await snapshots()).map(line => [
      line.budgetUnitCostSnapshot?.toString() ?? null, line.budgetQuantitySnapshot?.toString() ?? null,
    ]), [[null, null], [null, null], ["40", "10"], ["10", "20"]]);
    await quote(pr);
    // Old submissions could already hold a per-kg reference on a request for bars.
    await prisma.purchaseRequestLine.updateMany({
      where: { purchaseRequestId: pr.id, unit: "barras" },
      data: { budgetUnitCostSnapshot: "19.50", budgetQuantitySnapshot: "30.25" },
    });
    const historical = await snapshots();
    const [listed] = await listPurchaseRequestsByProject(s.projectId, ctx);
    const detail = await getPurchaseRequestById(pr.id, ctx);
    const [received] = await listProcurementQuotesDetailedForRequest(pr.id, ctx);
    assert.ok(listed && received);
    for (const lines of [listed.lines, detail.lines, received.lines]) {
      assert.deepEqual(lines.map(line => line.budgetUnitCostSnapshot), [null, null, "40.0000", "10.0000"]);
    }
    assert.deepEqual(await snapshots(), historical);
  });

  it("Q-061 does not revive a per-kg snapshot when a subsequent budget edit changes the unit to bars", async () => {
    const s = await scope();
    const draft = await request(s, { lines: [
      lineInput(s, { unit: "barra" }),
      lineInput(s, { unit: "barra", description: "Synthetic material APU", costAnalysisLineId: null, sortOrder: 1 }),
      lineInput(s, { unit: "kg", sortOrder: 2 }),
    ] });
    // A budget edit before the first submission is part of its actual baseline.
    await prisma.costAnalysisLine.update({ where: { id: s.apuId }, data: { unitCost: "11.50" } });
    const sent = await submitPurchaseRequest(draft.id, ctx, reviewed(draft));
    assert.deepEqual(sent.lines.map(line => line.budgetUnitCostSnapshot), [null, null, "11.5000"]);
    await quote(sent);
    await prisma.purchaseRequestLine.updateMany({
      where: { purchaseRequestId: sent.id, unit: "barra" },
      data: { budgetUnitCostSnapshot: "11.50", budgetQuantitySnapshot: "20" },
    });
    await prisma.costAnalysisLine.update({ where: { id: s.apuId }, data: { unit: "barra", unitCost: "99" } });
    // D-126 preserves the old snapshots on resubmission of a legacy draft with offers.
    const legacyDraft = await prisma.purchaseRequest.update({ where: { id: sent.id }, data: { status: "DRAFT" } });
    const resubmitted = await submitPurchaseRequest(sent.id, ctx, reviewed(legacyDraft));
    assert.deepEqual(resubmitted.lines.map(line => line.budgetUnitCostSnapshot), [null, null, null]);
    assert.deepEqual(resubmitted.lines.map(line => line.apuUnitCost), ["99.0000", null, null]);
    const [listed] = await listPurchaseRequestsByProject(s.projectId, ctx);
    const [offer] = await listProcurementQuotesDetailedForRequest(sent.id, ctx);
    assert.ok(listed && offer);
    assert.deepEqual(listed.lines.map(line => line.budgetUnitCostSnapshot), [null, null, null]);
    assert.deepEqual(offer.lines.map(line => line.budgetUnitCostSnapshot), [null, null, null]);
    assert.equal(await prisma.purchaseRequestLine.count({
      where: { purchaseRequestId: sent.id, budgetUnitCostSnapshot: "11.50", budgetQuantitySnapshot: "20" },
    }), 3);
  });

  it("D126 keeps historical draft line identities and permits only non-destructive header edits", async () => {
    const s = await scope(), pr = await request(s, { submitted: true }), q = await quote(pr);
    await prisma.procurementQuote.update({ where: { id: q.id }, data: { status: "REJECTED" } });
    // Reproduce a legacy DRAFT left by the old permissive return rule.
    const draft = await prisma.purchaseRequest.update({ where: { id: pr.id }, data: { status: "DRAFT", neededByDate: null } });
    const header = await updatePurchaseRequest(pr.id, { notes: "Header correction" }, ctx, reviewed(draft));
    const edited = await updatePurchaseRequest(pr.id, { lines: [lineInput(s)] }, ctx, reviewed(header));
    await assert.rejects(() => updatePurchaseRequest(pr.id, { notes: "Must roll back", lines: [lineInput(s, { quantity: "8" })] }, ctx, reviewed(edited)), serviceError("CONFLICT"));
    const saved = await prisma.purchaseRequest.findUniqueOrThrow({ where: { id: pr.id }, include: { lines: true } });
    assert.equal(saved.neededByDate, null); assert.equal(saved.notes, "Header correction");
    assert.equal(saved.lines[0]!.id, pr.lines[0]!.id); assert.equal(saved.lines[0]!.quantity.toFixed(4), "2.5000");
    assert.equal(saved.lines[0]!.budgetUnitCostSnapshot?.toFixed(4), "10.0000");
    const history = await prisma.procurementQuoteLine.findFirstOrThrow({ where: { procurementQuoteId: q.id } });
    assert.equal(history.purchaseRequestLineId, pr.lines[0]!.id); assert.equal(history.lineTotal.toFixed(2), "30.00");
    await prisma.costAnalysisLine.update({ where: { id: s.apuId }, data: { unitCost: "99" } });
    await submitPurchaseRequest(pr.id, ctx, reviewed(saved));
    const resubmitted = await prisma.purchaseRequestLine.findUniqueOrThrow({ where: { id: pr.lines[0]!.id } });
    assert.equal(resubmitted.budgetUnitCostSnapshot?.toFixed(4), "10.0000");
    assert.equal(resubmitted.budgetQuantitySnapshot?.toFixed(4), "20.0000");
    assert.equal((await prisma.procurementQuote.findUniqueOrThrow({ where: { id: q.id } })).status, "REJECTED");
  });

  it("returns a request without quotes, edits and resubmits with fresh snapshots and audit", async () => {
    const s = await scope(), pr = await request(s, { submitted: true });
    const returned = await returnPurchaseRequest(pr.id, "Ajustar alcance", ctx, reviewed(pr));
    assert.equal((await prisma.purchaseRequestLine.findFirstOrThrow({ where: { purchaseRequestId: pr.id } })).budgetUnitCostSnapshot, null);
    await prisma.costAnalysisLine.update({ where: { id: s.apuId }, data: { unitCost: "11.25" } });
    const edited = await updatePurchaseRequest(pr.id, { lines: [lineInput(s, { quantity: "3" })] }, ctx, reviewed(returned));
    await submitPurchaseRequest(pr.id, ctx, reviewed(edited));
    const saved = await prisma.purchaseRequest.findUniqueOrThrow({ where: { id: pr.id }, include: { lines: true } });
    assert.equal(saved.status, "SUBMITTED"); assert.equal(saved.returnReason, null);
    assert.equal(saved.lines[0]!.budgetUnitCostSnapshot?.toFixed(4), "11.2500");
    assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: pr.id, action: "purchase_request.returned_for_changes" } }), 1);
  });

  it("uses native budget currency, withholds partial estimates and never exposes raw Prisma joins", async () => {
    const s = await scope({ currency: "USD" }), pr = await request(s);
    assert.equal(pr.estimatedAmount, "25.00"); assert.equal(pr.estimatedAmountCurrency, "USD");
    assert.equal(pr.lines[0]!.budgetCurrency, "USD");
    assert.ok(!Object.hasOwn(pr, "quotes")); assert.ok(!Object.hasOwn(pr, "purchaseOrders"));
    assert.equal(typeof pr.lines[0]!.quantity, "string");
    const edited = await updatePurchaseRequest(pr.id, { lines: [lineInput(s), lineInput(s, { description: "No APU source", costAnalysisLineId: null, sortOrder: 1 })] }, ctx, reviewed(pr));
    assert.equal((await getPurchaseRequestById(pr.id, ctx)).estimatedAmount, null);
    await updatePurchaseRequest(pr.id, { lines: [lineInput(s, { unit: "m3" })] }, ctx, reviewed(edited));
    assert.equal((await getPurchaseRequestById(pr.id, ctx)).estimatedAmount, null);
    const local = await scope({ projectId: s.projectId, currency: "ARS" });
    const mixed = await request(s, { submitted: true, lines: [lineInput(s), lineInput(local, { sortOrder: 1 })] });
    assert.equal(mixed.hasMultipleWbs, true); assert.equal(mixed.estimatedAmount, null);
    assert.deepEqual(mixed.lines.map((line) => line.budgetCurrency), ["USD", "ARS"]);
    await quote(mixed);
    const detailed = await listProcurementQuotesDetailedForRequest(mixed.id, ctx);
    assert.deepEqual(detailed[0]!.lines.map((line) => line.budgetCurrency), ["USD", "ARS"]);
  });

  it("does not replace a missing submitted snapshot with a later live APU cost", async () => {
    const s = await scope(), pr = await request(s, { submitted: true });
    await prisma.purchaseRequestLine.update({ where: { id: pr.lines[0]!.id }, data: { budgetUnitCostSnapshot: null } });
    await prisma.costAnalysisLine.update({ where: { id: s.apuId }, data: { unitCost: "99" } });
    assert.equal((await getPurchaseRequestById(pr.id, ctx)).estimatedAmount, null);
  });

  it("requires manual foreign FX, preserves omitted FX/currency on edit and serializes six decimal places", async () => {
    const s = await scope(), pr = await request(s, { submitted: true });
    await assert.rejects(() => quote(pr, { currency: "USD" }), serviceError("VALIDATION"));
    assert.equal(await prisma.procurementQuote.count({ where: { purchaseRequestId: pr.id } }), 0);
    const q = await quote(pr, { currency: "USD", fxRate: "1234.567891" });
    await updateProcurementQuote(q.id, pr.id, { lines: quoteLines(pr, "13") }, ctx);
    await assert.rejects(() => updateProcurementQuote(q.id, pr.id, { currency: "EUR", lines: quoteLines(pr) }, ctx), serviceError("VALIDATION"));
    const saved = await prisma.procurementQuote.findUniqueOrThrow({ where: { id: q.id } });
    assert.equal(saved.currency, "USD"); assert.equal(saved.fxRate.toFixed(6), "1234.567891");
    const brief = await listProcurementQuotesForRequest(pr.id, ctx), detailed = await listProcurementQuotesDetailedForRequest(pr.id, ctx);
    assert.equal(brief[0]!.fxRate, "1234.567891"); assert.equal(detailed[0]!.fxRate, "1234.567891");
    assert.equal(detailed[0]!.totalAmount, "32.50");
  });

  it("revalidates a supplier's active role before quote edits and awards", async () => {
    const s = await scope(), pr = await request(s, { submitted: true }), q = await quote(pr, { supplier: secondContactId });
    await prisma.contact.update({ where: { id: secondContactId }, data: { status: "ARCHIVED" } });
    try {
      await assert.rejects(() => updateProcurementQuote(q.id, pr.id, { lines: quoteLines(pr) }, ctx), serviceError("CONFLICT", "FORBIDDEN"));
      await assert.rejects(async () => selectProcurementQuoteAndCreatePo(await reviewQuoteAward(q.id), ctx), serviceError("CONFLICT", "FORBIDDEN"));
      assert.equal(await prisma.purchaseOrder.count({ where: { purchaseRequestId: pr.id } }), 0);
    } finally { await prisma.contact.update({ where: { id: secondContactId }, data: { status: "ACTIVE" } }); }
  });

  it("records partial multi-PO FX totals and preserves LABOR typification from an explicit legacy APU", async () => {
    const s = await scope({ currency: "USD" });
    const pr = await request(s, { submitted: true, lines: [lineInput(s), lineInput(s, { description: "Synthetic labor request", costAnalysisLineId: s.laborApuId, lineType: "SERVICE", unit: "h", quantity: "1.5", sortOrder: 1 })] });
    await prisma.purchaseRequestLine.update({ where: { id: pr.lines[1]!.id }, data: { costType: null } });
    const q = await quote(pr, { currency: "USD", fxRate: "1234.567891", unitPrice: "10" });
    const first = await createPurchaseOrderFromQuoteLines(await reviewQuoteAward(q.id, [pr.lines[0]!.id]), ctx);
    assert.equal((await getPurchaseRequestById(pr.id, ctx)).status, "SUBMITTED");
    const second = await createPurchaseOrderFromQuoteLines(await reviewQuoteAward(q.id, [pr.lines[1]!.id]), ctx);
    const orders = await prisma.purchaseOrder.findMany({ where: { id: { in: [first.purchaseOrderId, second.purchaseOrderId] } }, include: { lines: true }, orderBy: { number: "asc" } });
    assert.equal(orders[0]!.totalAmount.toFixed(2), "25.00"); assert.equal(orders[0]!.totalAmountArs.toFixed(2), "30864.20");
    assert.equal(orders[1]!.totalAmount.toFixed(2), "15.00"); assert.equal(orders[1]!.totalAmountArs.toFixed(2), "18518.52");
    assert.equal(orders[1]!.lines[0]!.costType, "LABOR");
    assert.equal((await getPurchaseRequestById(pr.id, ctx)).status, "QUOTE_SELECTED");
    const links = await getPurchaseRequestPoLinks(pr.id, ctx);
    assert.equal(links.activeOrders.length, 2); assert.equal(links.awardedLineCount, 2);
    assert.equal(links.activeOrders.find(order => order.id === first.purchaseOrderId)?.totalAmount, "25.00");
    assert.equal(links.activeOrders.find(order => order.id === second.purchaseOrderId)?.totalAmount, "15.00");
    assert.ok(links.activeOrders.every(order => order.currency === "USD" && order.supplierName));
    await prisma.projectMembership.create({ data: { tenantId, projectId: s.projectId, userId: foremanId } });
    const limited = await getPurchaseRequestPoLinks(pr.id, { ...ctx, actorUserId: foremanId, roles: ["SITE_FOREMAN"] });
    assert.equal(limited.activeOrders.length, 2);
    assert.ok(limited.activeOrders.every(order => !("totalAmount" in order) && !("supplierName" in order) && !("currency" in order)));
  });

  it("SC-only roles retain request progress without prices, suppliers or quote data across all projections", async () => {
    const s = await scope();
    const foreman: ServiceContext = { ...ctx, actorUserId: foremanId, roles: ["SITE_FOREMAN"] };
    await prisma.projectMembership.create({ data: { tenantId, projectId: s.projectId, userId: foremanId } });
    const draft = await request(s, { context: foreman });
    const submitted = await submitPurchaseRequest(draft.id, foreman, reviewed(draft));
    assert.equal(submitted.lines[0]!.budgetUnitCostSnapshot, null);
    const offer = await quote(submitted);
    const po = await selectProcurementQuoteAndCreatePo(await reviewQuoteAward(offer.id), ctx);
    const [detail, list, search, links] = await Promise.all([
      getPurchaseRequestById(draft.id, foreman), listPurchaseRequestsByProject(s.projectId, foreman),
      searchPurchaseRequestsByProject(s.projectId, foreman), getPurchaseRequestPoLinks(draft.id, foreman),
    ]);
    for (const row of [detail, list[0]!, search.requests[0]!]) {
      assert.equal(row.status, "QUOTE_SELECTED");
      assert.equal(row.receivedQuoteCount, 1);
      assert.equal(row.lines[0]!.awardedPurchaseOrderId, po.purchaseOrderId);
      assert.equal(row.lines[0]!.budgetUnitCostSnapshot, null);
      assert.equal(row.lines[0]!.apuUnitCost, null);
      assert.equal(row.selectedSupplierName, null);
      assert.equal(row.estimatedAmount, null);
      assert.equal(row.estimatedAmountCurrency, null);
      assert.equal(row.estimatedAmountSource, null);
      assert.ok(!("purchaseOrders" in row) && !("quotes" in row));
    }
    assert.equal(links.active!.selectedProcurementQuoteId, null);
    await assert.rejects(listProcurementQuotesForRequest(draft.id, foreman), serviceError("FORBIDDEN"));
    await assert.rejects(listProcurementQuotesDetailedForRequest(draft.id, foreman), serviceError("FORBIDDEN"));
    const authorized = await getPurchaseRequestById(draft.id, ctx);
    assert.equal(authorized.estimatedAmount, "30.00");
    assert.equal(authorized.estimatedAmountSource, "orders");
    assert.equal(authorized.selectedSupplierName, "Synthetic AG06 supplier A");
    assert.ok(authorized.lines[0]!.budgetUnitCostSnapshot);
    assert.equal((await listProcurementQuotesDetailedForRequest(draft.id, ctx))[0]!.id, offer.id);
  });

  it("a malformed foreign quote FK cannot change another tenant's offers on award, reversal or request cancellation", async () => {
    const pr = await request(await scope(), { submitted: true });
    const offer = await quote(pr);
    const foreign = { tenantId: foreignTenantId, purchaseRequestId: pr.id, supplierContactId: foreignContactId };
    const received = await prisma.procurementQuote.create({ data: { ...foreign, status: "RECEIVED" } });
    const rejected = await prisma.procurementQuote.create({ data: { ...foreign, status: "REJECTED" } });
    const status = async (id: string) => (await prisma.procurementQuote.findUniqueOrThrow({ where: { id } })).status;
    const po = await selectProcurementQuoteAndCreatePo(await reviewQuoteAward(offer.id), ctx);
    assert.equal(await status(offer.id), "SELECTED");
    assert.equal(await status(received.id), "RECEIVED");
    await prisma.$transaction(async (tx) => {
      await tx.purchaseOrder.update({ where: { id: po.purchaseOrderId }, data: { status: "CANCELLED" } });
      await onPurchaseOrderCancelledLinkedToRequest(po.purchaseOrderId, ctx, tx);
    });
    assert.equal(await status(offer.id), "RECEIVED");
    assert.equal(await status(rejected.id), "REJECTED");
    const unawarded = await prisma.purchaseRequest.findUniqueOrThrow({ where: { id: pr.id } });
    await cancelPurchaseRequest(pr.id, ctx, reviewed(unawarded));
    assert.equal(await status(offer.id), "REJECTED");
    assert.equal(await status(received.id), "RECEIVED");
  });

  it("allocates distinct company-wide order numbers for concurrent awards in separate projects", async () => {
    const a = await scope(), b = await scope(), left = await request(a, { submitted: true }), right = await request(b, { submitted: true });
    const q1 = await quote(left), q2 = await quote(right);
    const [one, two] = await Promise.all([reviewQuoteAward(q1.id), reviewQuoteAward(q2.id)]);
    const results = await Promise.all([selectProcurementQuoteAndCreatePo(one, ctx), selectProcurementQuoteAndCreatePo(two, ctx)]);
    const saved = await prisma.purchaseOrder.findMany({ where: { id: { in: results.map((row) => row.purchaseOrderId) } } });
    assert.equal(new Set(saved.map((row) => row.number)).size, 2);
  });

  it("recovers canceled legacy award pointers before reaward and retains the historical canceled order", async () => {
    const s = await scope(), pr = await request(s, { submitted: true }), q = await quote(pr);
    const original = await selectProcurementQuoteAndCreatePo(await reviewQuoteAward(q.id), ctx);
    // Reproduce a canceled legacy document whose old callback missed the cache/FK.
    await prisma.purchaseOrder.update({ where: { id: original.purchaseOrderId }, data: { status: "CANCELLED" } });
    const next = await selectProcurementQuoteAndCreatePo(await reviewQuoteAward(q.id), ctx);
    assert.notEqual(next.purchaseOrderId, original.purchaseOrderId);
    const oldLine = await prisma.purchaseOrderLine.findFirstOrThrow({ where: { purchaseOrderId: original.purchaseOrderId } });
    assert.equal(oldLine.isActiveAward, false); assert.equal(oldLine.procurementQuoteLineId, null);
    assert.equal(oldLine.purchaseRequestLineId, pr.lines[0]!.id);
    assert.equal((await prisma.purchaseRequestLine.findUniqueOrThrow({ where: { id: pr.lines[0]!.id } })).awardedPurchaseOrderId, next.purchaseOrderId);
    assert.equal(await prisma.purchaseOrder.count({ where: { purchaseRequestId: pr.id } }), 2);
  });

  it("rejects malformed historical quote sources and foreign suppliers before exposing their joined data", async () => {
    const a = await scope(), b = await scope(), own = await request(a, { submitted: true }), other = await request(b, { submitted: true }), q = await quote(own);
    const ql = await prisma.procurementQuoteLine.findFirstOrThrow({ where: { procurementQuoteId: q.id } });
    await prisma.procurementQuoteLine.update({ where: { id: ql.id }, data: { purchaseRequestLineId: other.lines[0]!.id } });
    await assert.rejects(() => listProcurementQuotesDetailedForRequest(own.id, ctx), serviceError("CONFLICT"));
    await prisma.procurementQuoteLine.update({ where: { id: ql.id }, data: { purchaseRequestLineId: own.lines[0]!.id } });
    await prisma.procurementQuote.update({ where: { id: q.id }, data: { supplierContactId: foreignContactId } });
    await assert.rejects(() => listProcurementQuotesForRequest(own.id, ctx), serviceError("CONFLICT"));
    await assert.rejects(() => listProcurementQuotesDetailedForRequest(own.id, ctx), serviceError("CONFLICT"));
  });

  it("rejects a legacy foreign WBS/APU at read and award boundaries with no new order", async () => {
    const s = await scope(), foreign = await scope({ tenant: foreignTenantId, company: foreignCompanyId });
    const pr = await request(s, { submitted: true }), q = await quote(pr);
    await prisma.purchaseRequestLine.update({ where: { id: pr.lines[0]!.id }, data: { wbsNodeId: foreign.wbsNodeId, costAnalysisLineId: foreign.apuId } });
    await assert.rejects(() => getPurchaseRequestById(pr.id, ctx), serviceError("CONFLICT"));
    await assert.rejects(async () => selectProcurementQuoteAndCreatePo(await reviewQuoteAward(q.id), ctx), serviceError("CONFLICT", "NOT_FOUND", "FORBIDDEN"));
    assert.equal(await prisma.purchaseOrder.count({ where: { purchaseRequestId: pr.id } }), 0);
  });

  it("batch awards remain atomic when a later group is invalid", async () => {
    const s = await scope(), pr = await request(s, { submitted: true, lines: [lineInput(s), lineInput(s, { description: "Second request line", sortOrder: 1 })] });
    const q = await quote(pr);
    await assert.rejects(async () => createPurchaseOrdersFromAwards(pr.id, [
      await reviewQuoteAward(q.id, [pr.lines[0]!.id]),
      { procurementQuoteId: randomUUID(), awardRevision: "a".repeat(64), purchaseRequestLineIds: [pr.lines[1]!.id] },
    ], ctx), serviceError("NOT_FOUND"));
    assert.equal(await prisma.purchaseOrder.count({ where: { purchaseRequestId: pr.id } }), 0);
    assert.equal(await prisma.purchaseRequestLine.count({ where: { purchaseRequestId: pr.id, awardedPurchaseOrderId: { not: null } } }), 0);
  });

  it("linked cancellation preserves terminal history and never clears another request's award cache", async () => {
    const s = await scope(), pr = await request(s, { submitted: true }), q = await quote(pr);
    const po = await selectProcurementQuoteAndCreatePo(await reviewQuoteAward(q.id), ctx);
    const other = await request(s);
    await prisma.$transaction(async (tx) => {
      await tx.purchaseOrder.update({ where: { id: po.purchaseOrderId }, data: { status: "CANCELLED" } });
      await tx.purchaseRequest.update({ where: { id: pr.id }, data: { status: "CANCELLED" } });
      await tx.procurementQuote.update({ where: { id: q.id }, data: { status: "REJECTED" } });
      await tx.purchaseRequestLine.update({ where: { id: other.lines[0]!.id }, data: { awardedPurchaseOrderId: po.purchaseOrderId } });
      await onPurchaseOrderCancelledLinkedToRequest(po.purchaseOrderId, ctx, tx);
    }, { timeout: 30_000 });
    assert.equal((await prisma.purchaseRequest.findUniqueOrThrow({ where: { id: pr.id } })).status, "CANCELLED");
    assert.equal((await prisma.procurementQuote.findUniqueOrThrow({ where: { id: q.id } })).status, "REJECTED");
    assert.equal((await prisma.purchaseRequestLine.findUniqueOrThrow({ where: { id: other.lines[0]!.id } })).awardedPurchaseOrderId, po.purchaseOrderId);
    await assert.rejects(() => getPurchaseRequestPoLinks(other.id, ctx), serviceError("CONFLICT"));
  });
});
