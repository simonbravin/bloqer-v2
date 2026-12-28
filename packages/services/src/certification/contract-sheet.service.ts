import { randomUUID } from "node:crypto";
import { prisma } from "@bloqer/database";
import { can } from "@bloqer/domain";
import { publishContractSheetSchema, type PublishContractSheetInput } from "@bloqer/validators";
import { log } from "../audit/audit.service";
import {
  canApproveContract,
  canViewContract,
  lockAddendum,
  lockContract,
  readableContractProject,
  requireContractPermission,
} from "../contracts/contract-access";
import { legalDate } from "../contracts/contract-terms";
import {
  serializeMoneyDecimal,
  serializeQtyDecimal,
  serializeRatePctDecimal,
} from "../finance/money-decimal";
import {
  assertProjectAllowsOperationalMutation,
  lockProjectForOperationalMutation,
} from "../project/project-operational-guard";
import { requireProjectAccess } from "../security/access";
import {
  assertTenantModuleEnabledWithGate,
  getTenantModuleGate,
} from "../tenant-modules/tenant-module.service";
import { ServiceError, type ServiceContext } from "../types";
import { _lockCertificationProject } from "./certification-calc.service";
import { assertProjectCertificationMode, readCertificationMode } from "./certification-mode";
import {
  assertCertificationBudget,
  assertCertificationBudgetActive,
  assertCertificationNode,
  authorizeCertification,
  certificationBudgetSelect,
} from "./certification-scope";
import { contractHistory } from "./contract-basis";
import { checkSheetDistribution } from "./contract-sheet-calc";

function canPublishSheet(roles: ServiceContext["roles"]) {
  return (
    canApproveContract(roles) &&
    can(roles, "EDIT", "CERTIFICATIONS") &&
    can(roles, "VIEW", "BUDGETS")
  );
}

/** Read only headers. Never send the documents, audit history or the unselected workbooks to the browser. */
export async function listContractSheetOptions(projectId: string, ctx: ServiceContext) {
  await authorizeCertification(ctx, "VIEW");
  const project = await readableContractProject(projectId, ctx);
  if (!can(project.liveRoles, "VIEW", "CERTIFICATIONS"))
    throw new ServiceError("FORBIDDEN", "Sin acceso a certificaciones.");
  const { tenantId } = ctx;
  const scope = { tenantId, projectId, companyId: project.contractCompanyId ?? undefined };
  const [gate, rows] = await Promise.all([
    getTenantModuleGate(ctx),
    prisma.contract.findMany({
      where: {
        ...scope,
        type: "CLIENT",
        status: "ACTIVE",
        client: { tenantId },
        company: { tenantId, status: "ACTIVE" },
      },
      select: {
        id: true,
        clientContactId: true,
        project: { select: { clientContactId: true } },
        companyId: true,
        client: { select: { legalName: true } },
        currency: true,
        baseAmount: true,
        startDate: true,
        addenda: {
          where: { ...scope, status: "SIGNED", amountDelta: { not: 0 } },
          select: { id: true, companyId: true, effectiveDate: true, afterAmount: true },
          orderBy: [{ effectiveDate: "desc" }, { signedSequence: "desc" }],
        },
      },
      orderBy: [{ startDate: "desc" }, { id: "asc" }],
    }),
  ]);
  const contracts = rows
    .filter((c) => c.clientContactId === c.project.clientContactId)
    .map((c) => ({
      id: c.id,
      clientName: c.client.legalName,
      currency: c.currency,
      baseAmount: serializeMoneyDecimal(c.baseAmount),
      startDate: legalDate(c.startDate),
      addenda: c.addenda.map((a) => {
        if (!a.afterAmount || a.companyId !== c.companyId)
          throw new ServiceError("CONFLICT", "Revisá la empresa y el monto de la adenda.");
        return {
          id: a.id,
          effectiveDate: legalDate(a.effectiveDate),
          afterAmount: serializeMoneyDecimal(a.afterAmount),
        };
      }),
    }));
  const headers = await prisma.contractSheet.findMany({
    where: { ...scope, contractId: { in: contracts.map((c) => c.id) } },
    select: {
      id: true,
      companyId: true,
      budgetId: true,
      contractId: true,
      addendumId: true,
      effectiveDate: true,
      amount: true,
      budget: { select: certificationBudgetSelect },
      contract: { select: { currency: true, companyId: true } },
    },
    orderBy: [
      { effectiveDate: "desc" },
      { addendum: { signedSequence: { sort: "desc", nulls: "last" } } },
    ],
  });
  const sheets = headers.map((h) => {
    assertCertificationBudget(h.budget, project, h.companyId, ctx);
    if (h.contract.companyId !== h.companyId || h.contract.currency !== h.budget.currency)
      throw new ServiceError("CONFLICT", "Revisá la empresa y la moneda de la planilla.");
    return {
      id: h.id,
      budgetId: h.budgetId,
      contractId: h.contractId,
      addendumId: h.addendumId,
      effectiveDate: legalDate(h.effectiveDate),
      amount: serializeMoneyDecimal(h.amount),
      currency: h.contract.currency,
    };
  });
  const state = await readCertificationMode(prisma, projectId, ctx);
  const canPublish =
    state.mode === "OFFICIAL" &&
    !state.conflictingDrafts &&
    project.status === "ACTIVE" &&
    gate.isEnabled("BUDGETS") &&
    canPublishSheet(ctx.roles) &&
    canPublishSheet(project.liveRoles);
  return { canPublish, contracts, sheets };
}

/** Only the data needed to choose explicit links, without loading costs or APU lines. */
export async function listContractLinkCandidates(
  projectId: string,
  budgetId: string,
  contractId: string,
  ctx: ServiceContext,
) {
  await authorizeCertification(ctx, "EDIT");
  const project = await requireProjectAccess(projectId, ctx);
  assertTenantModuleEnabledWithGate(await getTenantModuleGate(ctx), "BUDGETS");
  const contract = await prisma.contract.findFirst({
    where: { id: contractId, projectId, tenantId: ctx.tenantId, type: "CLIENT", status: "ACTIVE" },
    select: { tenantId: true, companyId: true, projectId: true, currency: true },
  });
  if (!contract) throw new ServiceError("NOT_FOUND", "Contrato de cliente no encontrado.");
  await requireContractPermission(prisma, contract, ctx, canPublishSheet);
  await assertProjectCertificationMode(prisma, projectId, "OFFICIAL", ctx);
  const budget = await prisma.budget.findFirst({
    where: { id: budgetId, projectId, tenantId: ctx.tenantId },
    select: certificationBudgetSelect,
  });
  if (!budget || budget.currency !== contract.currency)
    throw new ServiceError("CONFLICT", "Revisá el presupuesto de esta obra y su moneda.");
  assertCertificationBudget(budget, project, contract.companyId, ctx);
  assertCertificationBudgetActive(budget.status);
  const nodes = await prisma.wbsNode.findMany({
    where: { budgetId, type: "ITEM", costItem: { budgetId, quantity: { gt: 0 } } },
    select: {
      id: true,
      code: true,
      name: true,
      costItem: { select: { unit: true, quantity: true } },
    },
    orderBy: [{ sortOrder: "asc" }, { code: "asc" }],
  });
  return nodes.map((n) => ({
    id: n.id,
    code: n.code,
    name: n.name,
    unit: n.costItem!.unit,
    quantity: serializeQtyDecimal(n.costItem!.quantity),
  }));
}

export async function publishContractSheet(input: PublishContractSheetInput, ctx: ServiceContext) {
  await authorizeCertification(ctx, "EDIT");
  const result = publishContractSheetSchema.safeParse(input);
  if (!result.success)
    throw new ServiceError("VALIDATION", result.error.issues[0]?.message ?? "Planilla inválida.");
  const { projectId, budgetId, contractId, addendumId, items, sourceName } = result.data;
  await assertProjectAllowsOperationalMutation(projectId, ctx);
  return prisma.$transaction(
    async (tx) => {
      const project = await lockProjectForOperationalMutation(tx, projectId, ctx);
      await _lockCertificationProject(tx, projectId);
      const contract = await lockContract(tx, projectId, contractId, ctx);
      const { tenantId, companyId } = contract;
      const scope = { tenantId, companyId, projectId, contractId, budgetId };
      const gate = await getTenantModuleGate(ctx, tx);
      assertTenantModuleEnabledWithGate(gate, "CERTIFICATIONS");
      assertTenantModuleEnabledWithGate(gate, "BUDGETS");
      await requireContractPermission(tx, scope, ctx, canPublishSheet);
      await assertProjectCertificationMode(tx, projectId, "OFFICIAL", ctx);
      const budget = await tx.budget.findFirst({
        where: { id: budgetId, tenantId, projectId },
        select: certificationBudgetSelect,
      });
      if (!budget) throw new ServiceError("NOT_FOUND", "Presupuesto no encontrado.");
      assertCertificationBudget(budget, project, companyId, ctx);
      assertCertificationBudgetActive(budget.status);
      if (
        contract.status !== "ACTIVE" ||
        contract.currency !== budget.currency ||
        !(await tx.project.findFirst({
          where: { id: projectId, tenantId, clientContactId: contract.clientContactId },
          select: { id: true },
        }))
      )
        throw new ServiceError(
          "CONFLICT",
          "El contrato debe estar activo y coincidir con la moneda del presupuesto y el cliente de la obra.",
        );
      const original = await tx.contractSheet.findFirst({
        where: { tenantId, projectId, addendumId: null, OR: [{ contractId }, { budgetId }] },
      });
      if (!addendumId && original)
        throw new ServiceError(
          "CONFLICT",
          "El contrato o presupuesto ya tiene una planilla original.",
        );
      if (
        addendumId &&
        (!original || original.contractId !== contractId || original.budgetId !== budgetId)
      )
        throw new ServiceError(
          "CONFLICT",
          "Primero confirmá la planilla original de este contrato y presupuesto.",
        );
      if (
        !original &&
        (await tx.certification.findFirst({
          where: { tenantId, projectId, budgetId, status: { in: ["DRAFT", "ISSUED", "APPROVED"] } },
          select: { id: true },
        }))
      )
        throw new ServiceError(
          "CONFLICT",
          "Hay certificados de este presupuesto. Conciliá los antecedentes antes de cambiar de fuente.",
        );
      const amendment = addendumId ? await lockAddendum(tx, contract, addendumId) : null;
      if (
        amendment &&
        (amendment.status !== "SIGNED" ||
          !amendment.afterAmount ||
          amendment.amountDelta.isZero() ||
          (await tx.contractSheet.findFirst({
            where: { tenantId, addendumId },
            select: { id: true },
          })))
      )
        throw new ServiceError(
          "CONFLICT",
          "La adenda debe estar firmada, modificar el monto y no tener otra planilla.",
        );
      const effectiveDate = amendment?.effectiveDate ?? contract.startDate;
      const amount = amendment?.afterAmount ?? contract.baseAmount;
      const control = checkSheetDistribution(items, amount);
      if (amendment) {
        const history = await contractHistory(tx, scope);
        const next = new Map(items.map((item) => [item.code, item]));
        if (history.amount.gt(amount))
          throw new ServiceError(
            "CONFLICT",
            "La adenda deja el contrato por debajo de lo certificado.",
          );
        for (const [code, prev] of history.byCode) {
          const item = next.get(code);
          if (
            !item ||
            item.unit !== prev.unit ||
            !prev.quantity.eq(item.quantity) ||
            prev.amount.gt(item.amount)
          )
            throw new ServiceError(
              "CONFLICT",
              "La adenda no conserva la unidad, el cómputo o el importe ya certificado de " + code,
            );
        }
      }
      const nodeIds = [...new Set(items.flatMap((i) => i.wbsNodeIds ?? []))];
      if (nodeIds.length > 2000)
        throw new ServiceError("VALIDATION", "Demasiadas partidas de obra vinculadas.");
      if (nodeIds.length) {
        const nodes = await tx.wbsNode.findMany({
          where: { id: { in: nodeIds }, budgetId, budget: { tenantId, projectId } },
          select: {
            id: true,
            budgetId: true,
            type: true,
            costItem: { select: { budgetId: true, wbsNodeId: true } },
          },
        });
        if (nodes.length !== nodeIds.length)
          throw new ServiceError("CONFLICT", "Hay vínculos fuera del presupuesto operativo.");
        for (const node of nodes) assertCertificationNode(node, budgetId);
      }
      const sheet = await tx.contractSheet.create({
        data: {
          ...scope,
          addendumId,
          effectiveDate,
          amount,
          sourceName,
          createdBy: ctx.actorUserId,
        },
      });
      const rows = items.map(({ wbsNodeIds, ...item }, sortOrder) => ({
        data: { ...item, tenantId, sheetId: sheet.id, id: randomUUID(), sortOrder },
        wbsNodeIds,
      }));
      await tx.contractSheetItem.createMany({ data: rows.map((r) => r.data) });
      const links = rows.flatMap((r) =>
        (r.wbsNodeIds ?? []).map((wbsNodeId) => ({ tenantId, wbsNodeId, itemId: r.data.id })),
      );
      if (links.length) await tx.contractSheetLink.createMany({ data: links });
      await log(
        {
          tenantId,
          companyId,
          projectId,
          actorUserId: ctx.actorUserId,
          entityType: "Contract",
          entityId: contractId,
          action: "contract.sheet_published",
          after: {
            sheetId: sheet.id,
            budgetId,
            addendumId: addendumId ?? null,
            items: rows.length,
            links: links.length,
            amount: serializeMoneyDecimal(amount),
            difference: control.difference,
          },
          ipAddress: ctx.ipAddress,
        },
        tx,
      );
      return { id: sheet.id, ...control };
    },
    { timeout: 30000, maxWait: 10000 },
  );
}

export async function listContractSheets(projectId: string, budgetId: string, ctx: ServiceContext) {
  await authorizeCertification(ctx, "VIEW");
  const project = await requireProjectAccess(projectId, ctx);
  const sheets = await prisma.contractSheet.findMany({
    where: {
      tenantId: ctx.tenantId,
      projectId,
      budgetId,
      ...(ctx.companyId ? { companyId: ctx.companyId } : {}),
    },
    include: {
      budget: { select: certificationBudgetSelect },
      contract: { select: { currency: true } },
      addendum: { select: { signedSequence: true } },
      items: {
        include: { links: { include: { wbsNode: { select: { budgetId: true } } } } },
        orderBy: { sortOrder: "asc" },
      },
    },
    orderBy: [
      { effectiveDate: "desc" },
      { addendum: { signedSequence: { sort: "desc", nulls: "last" } } },
    ],
  });
  if (sheets[0]) await requireContractPermission(prisma, sheets[0], ctx, canViewContract);
  return sheets.map((sheet) => {
    assertCertificationBudget(sheet.budget, project, sheet.companyId, ctx);
    if (
      sheet.companyId !== sheets[0]!.companyId ||
      sheet.contractId !== sheets[0]!.contractId ||
      sheet.budget.currency !== sheet.contract.currency
    )
      throw new ServiceError("CONFLICT", "La planilla tiene relaciones inconsistentes.");
    const items = sheet.items.map((i) => {
      if (
        i.tenantId !== ctx.tenantId ||
        i.links.some((l) => l.tenantId !== ctx.tenantId || l.wbsNode.budgetId !== budgetId)
      )
        throw new ServiceError("CONFLICT", "Hay vinculaciones inconsistentes.");
      return {
        id: i.id,
        code: i.code,
        name: i.name,
        groupCode: i.groupCode,
        groupName: i.groupName,
        unit: i.unit,
        sourceRow: i.sourceRow,
        quantity: serializeQtyDecimal(i.quantity),
        amount: serializeMoneyDecimal(i.amount),
        incidencePct: serializeRatePctDecimal(i.incidencePct),
        wbsNodeIds: i.links.map((l) => l.wbsNodeId),
      };
    });
    return {
      id: sheet.id,
      contractId: sheet.contractId,
      addendumId: sheet.addendumId,
      sourceName: sheet.sourceName,
      effectiveDate: legalDate(sheet.effectiveDate),
      currency: sheet.contract.currency,
      amount: serializeMoneyDecimal(sheet.amount),
      difference: serializeMoneyDecimal(
        sheet.items.reduce((d, i) => d.minus(i.amount), sheet.amount),
      ),
      items,
    };
  });
}
