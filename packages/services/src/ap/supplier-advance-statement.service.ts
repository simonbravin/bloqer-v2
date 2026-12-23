import { Prisma, prisma } from "@bloqer/database";
import { can } from "@bloqer/domain";
import { PO_INVOICE_LINKABLE_STATUSES } from "../procurement/procurement-constants";
import { assertProjectAllowsOperationalMutation } from "../project/project-operational-guard";
import { projectIdWhereForScope, resolveAccessibleProjectScope } from "../security/access";
import { getTenantModuleGate, assertTenantModuleEnabledWithGate } from "../tenant-modules/tenant-module.service";
import { ServiceError, type ServiceContext } from "../types";
import { requireApProjectReadScope } from "./ap-integrity";
import {
  advanceAmounts,
  readAdvanceMovements,
  readApprovedScopeAdvances,
  type AdvanceRead,
} from "./supplier-advance-read";
import { canRegisterApPayment, canViewApProjectArea, canViewCompanyAp } from "./ap-access";

/** D-157. Only the fields needed to identify the order and match the source account. */
export async function listSupplierAdvanceOrders(projectId: string, ctx: ServiceContext) {
  if (!canViewApProjectArea(ctx.roles) || !canRegisterApPayment(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permiso para registrar anticipos a proveedores.");
  }
  const gate = await getTenantModuleGate(ctx);
  for (const module of ["AP", "PROCUREMENT", "TREASURY"] as const) {
    assertTenantModuleEnabledWithGate(gate, module);
  }
  const project = await assertProjectAllowsOperationalMutation(projectId, ctx);
  const companyId = project.companyId ?? ctx.companyId;
  const orders = await prisma.purchaseOrder.findMany({
    where: {
      tenantId: ctx.tenantId,
      projectId,
      ...(companyId ? { companyId } : {}),
      company: { tenantId: ctx.tenantId },
      supplierContact: { tenantId: ctx.tenantId },
      status: { in: [...PO_INVOICE_LINKABLE_STATUSES] },
    },
    select: {
      id: true,
      number: true,
      companyId: true,
      currency: true,
      supplierContactId: true,
      company: { select: { name: true, legalName: true } },
      supplierContact: { select: { legalName: true } },
    },
    orderBy: [{ number: "asc" }, { id: "asc" }],
  });
  return orders.map(({ number, supplierContact, company, ...order }) => ({
    companyName: company.legalName?.trim() || company.name,
    ...order,
    code: `OC-${String(number).padStart(3, "0")}`,
    supplierName: supplierContact.legalName,
  }));
}

export async function getSupplierAdvanceStatement(
  ctx: ServiceContext,
  filters: { projectId?: string; supplierContactId?: string; advanceId?: string; page?: number } = {},
) {
  const gate = await getTenantModuleGate(ctx);
  assertTenantModuleEnabledWithGate(gate, "AP");
  if (filters.projectId ? !canViewApProjectArea(ctx.roles) : !canViewCompanyAp(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permiso para consultar el estado de anticipos.");
  }
  const scope = filters.projectId
    ? await requireApProjectReadScope(filters.projectId, ctx)
    : projectIdWhereForScope(await resolveAccessibleProjectScope(ctx));
  const pageSize = 25;
  const requestedPage = Number.isSafeInteger(filters.page) && filters.page! > 0 ? filters.page! : 1;
  const canSeeCash = gate.isEnabled("TREASURY") && can(ctx.roles, "VIEW", "TREASURY");
  return prisma.$transaction(
    async (tx) => {
      const all = await readApprovedScopeAdvances(tx, ctx, {
        ...scope,
        ...(filters.advanceId ? { id: filters.advanceId, supplierContactId: filters.supplierContactId } : {}),
      });
      const suppliers = filters.advanceId
        ? []
        : [
            ...new Map(
              all.map((row) => [
                row.supplierContactId,
                {
                  id: row.supplierContactId,
                  legalName: row.supplierContact.legalName,
                },
              ]),
            ).values(),
          ].sort((a, b) => a.legalName.localeCompare(b.legalName, "es"));
      const selected = filters.supplierContactId
        ? all.filter((row) => row.supplierContactId === filters.supplierContactId)
        : all;
      const groups = new Map<
        string,
        Pick<AdvanceRead, "amount" | "appliedAmount" | "refundedAmount"> & {
          companyId: string;
          company: string;
          supplierContactId: string;
          supplier: string;
          currency: string;
        }
      >();
      for (const row of selected) {
        if (row.cancelledAt) continue;
        const key = JSON.stringify([row.companyId, row.supplierContactId, row.currency]);
        const group = groups.get(key) ?? {
          companyId: row.companyId,
          company: row.company.legalName?.trim() || row.company.name,
          supplierContactId: row.supplierContactId,
          supplier: row.supplierContact.legalName,
          currency: row.currency,
          amount: new Prisma.Decimal(0),
          appliedAmount: new Prisma.Decimal(0),
          refundedAmount: new Prisma.Decimal(0),
        };
        group.amount = group.amount.plus(row.amount);
        group.appliedAmount = group.appliedAmount.plus(row.appliedAmount);
        group.refundedAmount = group.refundedAmount.plus(row.refundedAmount);
        groups.set(key, group);
      }
      const page = Math.min(requestedPage, Math.max(1, Math.ceil(selected.length / pageSize)));
      const rows = selected.slice((page - 1) * pageSize, page * pageSize);
      const movements = canSeeCash ? await readAdvanceMovements(tx, ctx, rows) : [];
      return {
        count: selected.length,
        page,
        pageSize,
        suppliers,
        totals: [...groups.values()].map((group) => {
          const { companyId, company, supplierContactId, supplier, currency } = group;
          return { companyId, company, supplierContactId, supplier, currency, ...advanceAmounts(group) };
        }),
        rows: rows.map((row) => ({
          id: row.id,
          projectId: row.projectId,
          project: row.project.name,
          supplierContactId: row.supplierContactId,
          companyId: row.companyId,
          company: row.company.legalName?.trim() || row.company.name,
          supplier: row.supplierContact.legalName,
          order: `OC-${String(row.purchaseOrder.number).padStart(3, "0")}`,
          currency: row.currency,
          date: row.paymentDate.toISOString().slice(0, 10),
          cancelled: Boolean(row.cancelledAt),
          ...advanceAmounts(row),
          applications: row.applications.map((a) => ({
            id: a.id,
            amount: a.amount.toFixed(2),
            reversed: !!a.reversedAt,
            invoiceId: a.payable.supplierInvoice.id,
            invoiceCode: `FP-${String(a.payable.supplierInvoice.number).padStart(5, "0")}`,
          })),
          movements: movements
            .filter((m) => m.sourceId === row.id)
            .map((m) => ({
              id: m.id,
              type: m.type,
              status: m.status,
              amount: m.amount.toFixed(2),
              date: m.movementDate.toISOString().slice(0, 10),
              description: m.description,
            })),
        })),
      };
    },
    { isolationLevel: "RepeatableRead", maxWait: 10_000, timeout: 20_000 },
  );
}
