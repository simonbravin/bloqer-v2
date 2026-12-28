import { prisma, type Prisma } from "@bloqer/database";
import {
  contractActivationSchema, createContractAddendumSchema, createProjectContractSchema, transitionContractAddendumSchema, updateContractAddendumSchema,
  type ContractActivationInput, type CreateContractAddendumInput, type CreateProjectContractInput,
  type TransitionContractAddendumInput, type UpdateContractAddendumInput,
} from "@bloqer/validators";
import { log } from "../audit/audit.service";
import { resolveDefaultCompanyIdForTenant } from "../company/company.service";
import { authorizeAddendumChangeOrder } from "../change-orders/change-order-access";
import { lockProjectForOperationalMutation } from "../project/project-operational-guard";
import { ServiceError, type ServiceContext } from "../types";
import {
  canApproveContract, canPrepareContract, lockAddendum, lockContract, readableContractProject, requireContractPermission,
  requireOriginal, type ContractRow, type ContractScope,
} from "./contract-access";
import { addendumActions, signedAddenda } from "./contract-read";
import {
  addendumVersion, contractStatusAt, contractVersion, effectiveTerms, evaluateProposal,
  hashRequest, legalDate, legalMoney, legalToday, proposedFields, reviewProposal, type LegalSnapshot,
} from "./contract-terms";

export { getProjectContract, getProjectContracts } from "./contract-read";

type Db = Prisma.TransactionClient;
type Entity = "Contract" | "Addendum";
const txOptions = { maxWait: 10_000, timeout: 30_000 };

function parse<T>(result: { success: true; data: T } | { success: false; error: { issues: { message: string }[] } }): T {
  if (!result.success) throw new ServiceError("VALIDATION", result.error.issues[0]?.message ?? "Revisá los datos del trámite.");
  return result.data;
}
const asDate = (iso: string) => new Date(iso + "T00:00:00.000Z");
function auditScope(row: ContractScope) { return { tenantId: row.tenantId, companyId: row.companyId, projectId: row.projectId }; }
function audit(tx: Db, scope: ContractScope, entityType: Entity, entityId: string, action: string, ctx: ServiceContext,
  requestHash: string, after: Prisma.InputJsonObject, before?: Prisma.InputJsonObject) {
  return log({ ...auditScope(scope), actorUserId: ctx.actorUserId, entityType, entityId, action, after: { ...after, requestHash }, before }, tx);
}
function replay(tx: Db, scope: ContractScope, entityType: Entity, entityId: string, action: string, ctx: ServiceContext, requestHash: string) {
  return tx.auditLog.findFirst({ where: { ...auditScope(scope), actorUserId: ctx.actorUserId, entityType, entityId, action,
    after: { path: ["requestHash"], equals: requestHash } }, select: { id: true } });
}
function checkVersion(actual: string, expected: string) {
  if (actual !== expected) throw new ServiceError("CONFLICT", "El trámite o las condiciones cambiaron. Actualizá la ficha antes de continuar.");
}

async function projectClient(tx: Db, projectId: string, tenantId: string) {
  const project = await tx.project.findFirstOrThrow({ where: { id: projectId, tenantId }, select: { clientContactId: true } });
  const client = await tx.contact.findFirst({ where: { id: project.clientContactId, tenantId, status: "ACTIVE",
    roles: { some: { tenantId, role: "CLIENT", status: "ACTIVE" } } }, select: { id: true } });
  if (!client) throw new ServiceError("VALIDATION", "El cliente de la obra necesita un rol de cliente activo.");
  return client.id;
}

async function withContract<T>(projectId: string, contractId: string, ctx: ServiceContext, rule: typeof canPrepareContract,
  operation: (tx: Db, row: ContractRow) => Promise<T>) {
  await readableContractProject(projectId, ctx);
  return prisma.$transaction(async tx => {
    await lockProjectForOperationalMutation(tx, projectId, ctx);
    const row = await lockContract(tx, projectId, contractId, ctx);
    await requireContractPermission(tx, row, ctx, rule);
    return operation(tx, row);
  }, txOptions);
}

export async function createProjectContract(raw: CreateProjectContractInput, ctx: ServiceContext) {
  const input = parse(createProjectContractSchema.safeParse(raw));
  const { projectId, id } = input;
  await readableContractProject(projectId, ctx);
  return prisma.$transaction(async tx => {
    const project = await lockProjectForOperationalMutation(tx, projectId, ctx);
    const companyId = await resolveDefaultCompanyIdForTenant(ctx.tenantId, project.companyId ?? ctx.companyId, tx);
    if (!companyId) throw new ServiceError("VALIDATION", "No se pudo determinar la empresa del contrato.");
    const scope = { tenantId: ctx.tenantId, companyId, projectId };
    await requireContractPermission(tx, scope, ctx, canPrepareContract);
    const signature = hashRequest(input);
    if (await replay(tx, scope, "Contract", id, "contract.created", ctx, signature)) return { id };
    const clientContactId = await projectClient(tx, projectId, ctx.tenantId);
    const { count } = await tx.contract.createMany({ skipDuplicates: true, data: [{ ...scope, id, clientContactId,
      createdByUserId: ctx.actorUserId, baseAmount: input.baseAmount, currency: input.currency,
      startDate: asDate(input.startDate), endDate: asDate(input.endDate) }] });
    if (!count) throw new ServiceError("CONFLICT", "El identificador ya pertenece a otro registro.");
    await audit(tx, scope, "Contract", id, "contract.created", ctx, signature, { status: "DRAFT", clientContactId,
      baseAmount: input.baseAmount, currency: input.currency, startDate: input.startDate, endDate: input.endDate });
    return { id };
  }, txOptions);
}

export async function activateProjectContract(projectId: string, id: string, raw: ContractActivationInput, ctx: ServiceContext) {
  const input = parse(contractActivationSchema.safeParse(raw));
  return withContract(projectId, id, ctx, canApproveContract, async (tx, row) => {
    const signature = hashRequest(input);
    if (await replay(tx, row, "Contract", id, "contract.activated", ctx, signature)) return { id };
    if (row.status !== "DRAFT") throw new ServiceError("CONFLICT", "Sólo se activa un contrato en borrador.");
    checkVersion(contractVersion(row), input.expectedVersion);
    if (await projectClient(tx, projectId, ctx.tenantId) !== row.clientContactId) {
      throw new ServiceError("CONFLICT", "Cambió el cliente de la obra. Revisá el contrato antes de activarlo.");
    }
    const originalDocumentId = await requireOriginal(tx, row, "CONTRACT", id, input.documentId, ctx);
    await tx.contract.update({ where: { id }, data: { status: "ACTIVE", originalDocumentId, activatedByUserId: ctx.actorUserId, activatedAt: new Date() } });
    await audit(tx, row, "Contract", id, "contract.activated", ctx, signature, { status: "ACTIVE", originalDocumentId, amount: legalMoney(row.baseAmount),
      currency: row.currency, startDate: legalDate(row.startDate), endDate: legalDate(row.endDate) }, { status: row.status });
    return { id };
  });
}

type DraftTerms = { amountDelta: string; newEndDate: string | null; effectiveDate: string; reason: string };
const draftValues = (input: DraftTerms) => ({ reason: input.reason, amountDelta: input.amountDelta, effectiveDate: asDate(input.effectiveDate),
  newEndDate: input.newEndDate ? asDate(input.newEndDate) : null });
const draftHash = (input: DraftTerms) => hashRequest([input.reason, input.amountDelta, input.effectiveDate, input.newEndDate]);

async function activeTerms(tx: Db, row: ContractRow) {
  const [signed, tenant] = await Promise.all([signedAddenda(tx, row),
    tx.tenant.findUniqueOrThrow({ where: { id: row.tenantId }, select: { timezone: true } })]);
  const today = legalToday(tenant.timezone);
  if (contractStatusAt(row, effectiveTerms(row, signed, today), today) !== "ACTIVE") {
    throw new ServiceError("CONFLICT", "Esta operación requiere un contrato vigente.");
  }
  return signed;
}
function validateTerms(conflict: string | null) {
  if (conflict) throw new ServiceError("CONFLICT", conflict);
}
export async function createContractAddendum(projectId: string, contractId: string, raw: CreateContractAddendumInput, ctx: ServiceContext) {
  const { id, sourceChangeOrderId, ...draft } = parse(createContractAddendumSchema.safeParse(raw));
  return withContract(projectId, contractId, ctx, canPrepareContract, async (tx, contract) => {
    const origin = sourceChangeOrderId ? await authorizeAddendumChangeOrder(tx, contract, sourceChangeOrderId, ctx) : null;
    // Preserve the fingerprint of preexisting standalone addendum intents.
    const signature = hashRequest(sourceChangeOrderId ? [contractId, draftHash(draft), sourceChangeOrderId] : [contractId, draftHash(draft)]);
    if (await replay(tx, contract, "Addendum", id, "contract.addendum_added", ctx, signature)) return { id };
    if (origin && origin.status !== "APPROVED" && origin.status !== "APPLIED") {
      throw new ServiceError("CONFLICT", "Sólo se inicia una adenda desde una orden de cambio aprobada o aplicada.");
    }
    const signed = await activeTerms(tx, contract);
    validateTerms(evaluateProposal(contract, signed, draft).conflict);
    const { count } = await tx.addendum.createMany({ skipDuplicates: true, data: [{ ...auditScope(contract), id, contractId, sourceChangeOrderId: sourceChangeOrderId ?? null,
      createdByUserId: ctx.actorUserId, ...draftValues(draft) }] });
    if (!count) throw new ServiceError("CONFLICT", "El identificador ya pertenece a otro registro.");
    await audit(tx, contract, "Addendum", id, "contract.addendum_added", ctx, signature,
      { contractId, ...draft, status: "DRAFT", ...(sourceChangeOrderId ? { sourceChangeOrderId } : {}) });
    if (sourceChangeOrderId) await log({ ...auditScope(contract), actorUserId: ctx.actorUserId, entityType: "ChangeOrder",
      entityId: sourceChangeOrderId, action: "change_order.addendum_linked", after: { addendumId: id, contractId } }, tx);
    return { id };
  });
}

export async function updateContractAddendum(projectId: string, contractId: string, id: string, raw: UpdateContractAddendumInput, ctx: ServiceContext) {
  const { expectedVersion, ...draft } = parse(updateContractAddendumSchema.safeParse(raw));
  return withContract(projectId, contractId, ctx, canPrepareContract, async (tx, contract) => {
    const row = await lockAddendum(tx, contract, id);
    const signature = hashRequest([expectedVersion, draftHash(draft)]);
    if (await replay(tx, contract, "Addendum", id, "addendum.updated", ctx, signature)) return { id };
    const signed = await activeTerms(tx, contract);
    if (row.status !== "DRAFT") throw new ServiceError("CONFLICT", "Sólo se permite editar una adenda en borrador.");
    checkVersion(addendumVersion(row, reviewProposal(contract, signed, row)), expectedVersion);
    validateTerms(evaluateProposal(contract, signed, draft).conflict);
    const old = { reason: row.reason, ...proposedFields(row) };
    if (draftHash(draft) === draftHash(old)) return { id };
    await tx.addendum.update({ where: { id }, data: draftValues(draft) });
    await audit(tx, contract, "Addendum", id, "addendum.updated", ctx, signature, { ...draft, status: "DRAFT" }, old);
    return { id };
  });
}

const steps = {
  submit: { flag: "canSubmit", event: "addendum.submitted_for_review", target: "IN_REVIEW" },
  approve: { flag: "canApprove", event: "addendum.approved", target: "APPROVED" },
  return: { flag: "canReturn", event: "addendum.returned_to_draft", target: "DRAFT" },
  sign: { flag: "canSign", event: "addendum.signed", target: "SIGNED" },
  cancel: { flag: "canCancel", event: "addendum.cancelled", target: "CANCELLED" },
} as const;
const snapshotValues = (snapshot: LegalSnapshot) => ({ ...snapshot, beforeEndDate: asDate(snapshot.beforeEndDate), afterEndDate: asDate(snapshot.afterEndDate) });

export async function transitionContractAddendum(projectId: string, contractId: string, id: string, raw: TransitionContractAddendumInput, ctx: ServiceContext) {
  const input = parse(transitionContractAddendumSchema.safeParse(raw));
  const step = steps[input.action];
  const admin = input.action === "approve" || input.action === "return" || input.action === "sign";
  return withContract(projectId, contractId, ctx, admin ? canApproveContract : canPrepareContract, async (tx, contract) => {
    const row = await lockAddendum(tx, contract, id);
    if (input.action === "approve") {
      const editedTerms = await tx.auditLog.findFirst({ where: { ...auditScope(row), entityType: "Addendum", entityId: id,
        actorUserId: ctx.actorUserId, action: "addendum.updated" }, select: { id: true } });
      if (row.createdByUserId === ctx.actorUserId || editedTerms) {
        throw new ServiceError("FORBIDDEN", "La adenda debe aprobarla un administrador o propietario que no haya creado ni editado sus condiciones.");
      }
    }
    if (input.action === "cancel" && (row.status === "APPROVED" || row.approvedAt)) await requireContractPermission(tx, row, ctx, canApproveContract);
    const signature = hashRequest(input);
    if (await replay(tx, row, "Addendum", id, step.event, ctx, signature)) return { id };
    // A pending legal procedure can still be withdrawn with a reason after the contract expires.
    const signed = input.action === "cancel" ? await signedAddenda(tx, contract) : await activeTerms(tx, contract);
    const actions = addendumActions(row, ctx, true, true);
    if (!actions[step.flag]) throw new ServiceError("CONFLICT", "Esta acción no está disponible en el estado actual.");
    const review = reviewProposal(contract, signed, row);
    if (input.action === "submit" || input.action === "approve" || input.action === "sign") validateTerms(review.conflict);
    checkVersion(addendumVersion(row, review), input.expectedVersion);
    const data: Prisma.AddendumUncheckedUpdateInput = { status: step.target };
    const evidence: Record<string, string | number | null> = { contractId, status: step.target };
    if ("reason" in input) evidence.reason = input.reason;
    if (input.action === "approve" || input.action === "sign") {
      Object.assign(evidence, review.snapshot!, proposedFields(row), { reason: row.reason, currency: contract.currency });
      Object.assign(data, snapshotValues(review.snapshot!));
    }
    if (input.action === "approve") Object.assign(data, { approvedByUserId: ctx.actorUserId, approvedAt: new Date() });
    if (input.action === "sign") {
      // The project lock serializes signature with certification issue even before the new sheet exists.
      if (row.amountDelta.lt(0)) {
        const certified = await tx.certification.aggregate({
          where: { tenantId: row.tenantId, projectId, companyId: row.companyId,
            contractSheet: { contractId }, status: { in: ["ISSUED", "APPROVED"] } },
          _sum: { totalAmount: true },
        });
        if (certified._sum.totalAmount?.gt(review.snapshot!.afterAmount)) {
          throw new ServiceError("CONFLICT", "La reducción dejaría el contrato por debajo de lo ya certificado. Revisá los antecedentes antes de firmar.");
        }
      }
      const originalDocumentId = await requireOriginal(tx, row, "ADDENDUM", id, input.documentId, ctx);
      const signedSequence = signed.reduce((max, item) => Math.max(max, item.signedSequence!), 0) + 1;
      Object.assign(data, { signedByUserId: ctx.actorUserId, signedAt: new Date(), signedSequence, originalDocumentId });
      Object.assign(evidence, { signedSequence, originalDocumentId, approvedByUserId: row.approvedByUserId });
    }
    await tx.addendum.update({ where: { id }, data });
    await audit(tx, row, "Addendum", id, step.event, ctx, signature, evidence, { status: row.status });
    return { id };
  });
}
