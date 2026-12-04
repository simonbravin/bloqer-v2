import { prisma, type Prisma } from "@bloqer/database";
import { can } from "@bloqer/domain";
import { AMERICAS_CURRENCY_CODES } from "@bloqer/validators";
import { resolveActiveCompanyId } from "../company/company.service";
import { changeAccess } from "../change-orders/change-order-access";
import { getTenantModuleGate } from "../tenant-modules/tenant-module.service";
import { ServiceError, type ServiceContext } from "../types";
import {
  canApproveContract, canPrepareContract, readableContractProject, scopedOriginals,
  type AddendumRow, type ContractRow, type ContractScope,
} from "./contract-access";
import {
  addendumVersion, contractStatusAt, contractVersion, effectiveTerms, legalDate, legalMoney, legalToday, proposedFields,
  reviewProposal, signedOrder, type LegalTerms,
} from "./contract-terms";

const originalSelect = { id: true, originalFileName: true, linkedEntityId: true } as const;
const signedSelect = { id: true, status: true, signedSequence: true, effectiveDate: true, beforeAmount: true, afterAmount: true, beforeEndDate: true, afterEndDate: true } as const;
export function signedAddenda(db: Prisma.TransactionClient, contract: ContractRow) {
  return db.addendum.findMany({ where: { tenantId: contract.tenantId, companyId: contract.companyId, projectId: contract.projectId,
    contractId: contract.id, status: "SIGNED" }, select: signedSelect, orderBy: [...signedOrder] });
}

function displayContract(contract: ContractRow, clientName: string, today: string, terms: LegalTerms) {
  return { id: contract.id, status: contractStatusAt(contract, terms, today), clientName,
    baseAmount: legalMoney(contract.baseAmount), currentAmount: terms.amount, currency: contract.currency,
    startDate: legalDate(contract.startDate), endDate: legalDate(contract.endDate), currentEndDate: terms.endDate };
}

export function addendumActions(row: AddendumRow, ctx: ServiceContext, activeContract: boolean, activeProject: boolean, editedTerms = false) {
  const prepare = activeContract && canPrepareContract(ctx.roles);
  const admin = activeContract && canApproveContract(ctx.roles);
  const draft = row.status === "DRAFT", review = row.status === "IN_REVIEW", approved = row.status === "APPROVED";
  return { canEdit: draft && prepare, canSubmit: draft && prepare,
    canApprove: review && admin && ctx.actorUserId !== row.createdByUserId && !editedTerms,
    canReturn: review && admin, canSign: approved && admin, canAttach: approved && admin,
    canCancel: activeProject && ((draft || review) && canPrepareContract(ctx.roles) || approved && canApproveContract(ctx.roles)) };
}

export async function getProjectContracts(projectId: string, ctx: ServiceContext) {
  const project = await readableContractProject(projectId, ctx);
  ctx = { ...ctx, companyId: project.contractCompanyId, roles: project.liveRoles };
  const [details, companyId] = await Promise.all([
    prisma.project.findFirstOrThrow({ where: { id: projectId, tenantId: ctx.tenantId }, select: {
      client: { select: { tenantId: true, legalName: true } }, tenant: { select: { timezone: true, baseCurrency: true } },
    } }),
    resolveActiveCompanyId(ctx, project.companyId),
  ]);
  if (details.client.tenantId !== ctx.tenantId) throw new ServiceError("CONFLICT", "El cliente de la obra necesita revisión.");
  const today = legalToday(details.tenant.timezone);
  const contracts = await prisma.contract.findMany({ where: { tenantId: ctx.tenantId, projectId, companyId: project.contractCompanyId ?? undefined, type: "CLIENT" },
    include: { client: { select: { legalName: true } }, addenda: { where: { status: "SIGNED", effectiveDate: { lte: new Date(today) } },
      select: signedSelect, orderBy: [{ effectiveDate: "desc" }, { signedSequence: "desc" }], take: 1 } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
  return { rows: contracts.map(row => displayContract(row, row.client.legalName, today, effectiveTerms(row, row.addenda, today))),
    canCreate: project.status === "ACTIVE" && companyId !== null && canPrepareContract(ctx.roles), clientName: details.client.legalName,
    currencies: [...AMERICAS_CURRENCY_CODES].sort((a, b) => Number(b === details.tenant.baseCurrency) - Number(a === details.tenant.baseCurrency)) };
}

function eventReason(json: Prisma.JsonValue | null) {
  if (json && typeof json === "object" && !Array.isArray(json) && typeof json.reason === "string") return json.reason;
  return null;
}

export async function getProjectContract(projectId: string, id: string, ctx: ServiceContext) {
  const project = await readableContractProject(projectId, ctx);
  ctx = { ...ctx, companyId: project.contractCompanyId, roles: project.liveRoles };
  return prisma.$transaction(async tx => {
    const row = await tx.contract.findFirst({ where: { id, tenantId: ctx.tenantId, projectId,
      companyId: project.companyId ?? ctx.companyId ?? undefined, type: "CLIENT" }, include: { client: { select: { legalName: true } },
      tenant: { select: { timezone: true } }, addenda: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] } } });
    if (!row) throw new ServiceError("NOT_FOUND", "Contrato de cliente no encontrado.");
    const today = legalToday(row.tenant.timezone);
    const scope: ContractScope = { tenantId: row.tenantId, companyId: row.companyId, projectId };
    const addendaIds = row.addenda.map(item => item.id);
    const gate = await getTenantModuleGate(ctx, tx);
    const canViewOriginals = gate.isEnabled("DOCUMENTS") && can(ctx.roles, "VIEW", "DOCUMENTS");
    const [documents, events, changeOrderAccess] = await Promise.all([
      canViewOriginals ? tx.documentAttachment.findMany({ where: { OR: [
        scopedOriginals(scope, "CONTRACT", [id]), scopedOriginals(scope, "ADDENDUM", addendaIds),
      ] }, select: originalSelect, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }) : [],
      tx.auditLog.findMany({ where: { ...scope, OR: [{ entityType: "Contract", entityId: id }, { entityType: "Addendum", entityId: { in: addendaIds } }] },
        select: { entityId: true, action: true, actorUserId: true, createdAt: true, after: true, actor: { select: { name: true, email: true } } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }] }),
      row.addenda.some(addendum => addendum.sourceChangeOrderId) ? changeAccess(tx, projectId, ctx, row.companyId) : null,
    ]);
    const editedByMe = new Set(events.filter(event => event.action === "addendum.updated" && event.actorUserId === ctx.actorUserId).map(event => event.entityId));
    const signed = row.addenda.filter(item => item.status === "SIGNED")
      .sort((a, b) => a.effectiveDate.getTime() - b.effectiveDate.getTime() || a.signedSequence! - b.signedSequence!);
    const originalsByEntity = new Map<string, {id: string; fileName: string}[]>();
    for (const document of documents) {
      const parent = document.linkedEntityId!;
      const options = originalsByEntity.get(parent) ?? [];
      options.push({ id: document.id, fileName: document.originalFileName });
      originalsByEntity.set(parent, options);
    }
    const options = originalsByEntity.get(id) ?? [];
    const terms = effectiveTerms(row, signed, today);
    const activeProject = project.status === "ACTIVE";
    const activeContract = activeProject && contractStatusAt(row, terms, today) === "ACTIVE";
    const draft = activeProject && row.status === "DRAFT";
    return { ...displayContract(row, row.client.legalName, today, terms), companyId: row.companyId, version: contractVersion(row), canViewOriginals,
      original: options.find(doc => doc.id === row.originalDocumentId) ?? null, availableOriginals: draft ? options : [],
      canAttach: draft && canViewOriginals && canPrepareContract(ctx.roles),
      canActivate: draft && canViewOriginals && canApproveContract(ctx.roles), canCreateAddendum: activeContract && canPrepareContract(ctx.roles),
      history: events.map(event => ({ entityId: event.entityId, action: event.action, actorName: event.actor?.name || event.actor?.email || null,
        createdAt: event.createdAt.toISOString(), reason: eventReason(event.after) })),
      addenda: row.addenda.map(item => {
        const review = reviewProposal(row, signed, item);
        const actions = addendumActions(item, ctx, activeContract, activeProject, editedByMe.has(item.id));
        const originals = originalsByEntity.get(item.id) ?? [];
        return { id: item.id, status: item.status, reason: item.reason, ...proposedFields(item), version: addendumVersion(item, review),
          sourceChangeOrderId: changeOrderAccess?.view ? item.sourceChangeOrderId : null,
          beforeAmount: review.snapshot?.beforeAmount ?? null, afterAmount: review.snapshot?.afterAmount ?? null,
          beforeEndDate: review.snapshot?.beforeEndDate ?? null, afterEndDate: review.snapshot?.afterEndDate ?? null,
          signatureConflict: review.conflict, approvedAt: item.approvedAt?.toISOString() ?? null, signedAt: item.signedAt?.toISOString() ?? null,
          original: originals.find(doc => doc.id === item.originalDocumentId) ?? null, availableOriginals: actions.canSign ? originals : [],
          ...actions, canApprove: actions.canApprove && !review.conflict, canAttach: actions.canAttach && canViewOriginals,
          canSign: actions.canSign && canViewOriginals && !review.conflict };
      }),
    };
  }, { isolationLevel: "RepeatableRead" });
}
