import { Prisma, prisma } from "@bloqer/database";
import { can } from "@bloqer/domain";
import { PO_INVOICE_LINKABLE_STATUSES } from "../procurement/procurement-constants";
import { assertProjectAllowsOperationalMutation } from "../project/project-operational-guard";
import { requireProjectAccess, projectIdWhereForScope, resolveAccessibleProjectScope } from "../security/access";
import { getTenantModuleGate, assertTenantModuleEnabledWithGate } from "../tenant-modules/tenant-module.service";
import { ServiceError, type ServiceContext } from "../types";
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
      tenantId: ctx.tenantId, projectId,
      ...(companyId ? { companyId } : {}),
      company: { tenantId: ctx.tenantId },
      supplierContact: { tenantId: ctx.tenantId },
      status: { in: [...PO_INVOICE_LINKABLE_STATUSES] },
    },
    select: {
      id: true, number: true, companyId: true, currency: true, supplierContactId: true,
      supplierContact: { select: { legalName: true } },
    },
    orderBy: [{ number: "asc" }, { id: "asc" }],
  });
  return orders.map(({ number, supplierContact, ...order }) => ({
    ...order, code: `OC-${String(number).padStart(3, "0")}`, supplierName: supplierContact.legalName,
  }));
}

function amounts(amount: Prisma.Decimal, applied: Prisma.Decimal, refunded: Prisma.Decimal) {
  return { amount: amount.toFixed(2), applied: applied.toFixed(2), refunded: refunded.toFixed(2),
    available: amount.minus(applied).minus(refunded).toFixed(2) };
}

export async function getSupplierAdvanceStatement(ctx: ServiceContext,
  filters: { projectId?: string; supplierContactId?: string; page?: number } = {}) {
  const gate = await getTenantModuleGate(ctx);
  assertTenantModuleEnabledWithGate(gate, "AP");
  if (filters.projectId ? !can(ctx.roles, "VIEW", "AP") : !canViewCompanyAp(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permiso para consultar el estado de anticipos.");
  }
  const scope = filters.projectId ? { projectId: (await requireProjectAccess(filters.projectId, ctx)).id } :
    projectIdWhereForScope(await resolveAccessibleProjectScope(ctx));
  const base: Prisma.SupplierAdvanceWhereInput = { ...scope, tenantId: ctx.tenantId,
    ...(ctx.companyId ? { companyId: ctx.companyId } : {}), company: { tenantId: ctx.tenantId },
    project: { tenantId: ctx.tenantId }, supplierContact: { tenantId: ctx.tenantId },
    purchaseOrder: { tenantId: ctx.tenantId }, account: { tenantId: ctx.tenantId } };
  const where = { ...base, ...(filters.supplierContactId ? { supplierContactId: filters.supplierContactId } : {}) };
  const pageSize = 25;
  const page = Number.isSafeInteger(filters.page) && filters.page! > 0 ? Math.min(filters.page!, 1000000) : 1;
  const { count, rows, groups, namedSuppliers, movements, companies } = await prisma.$transaction(async tx => {
    const totalsQuery = tx.supplierAdvance.groupBy({
      where: { ...where, cancelledAt: null },
      by: ["companyId", "supplierContactId", "currency"],
      orderBy: [{ companyId: "asc" }, { supplierContactId: "asc" }, { currency: "asc" }],
      _sum: { amount: true, appliedAmount: true, refundedAmount: true },
    });
    const [count, rows, groups, namedSuppliers] = await Promise.all([
      tx.supplierAdvance.count({ where }),
      tx.supplierAdvance.findMany({
        where, skip: (page - 1) * pageSize, take: pageSize, orderBy: [{ paymentDate: "desc" }, { id: "desc" }],
        include: {
          purchaseOrder: { select: { number: true } }, project: { select: { name: true } },
          applications: {
            where: { tenantId: ctx.tenantId, payable: { tenantId: ctx.tenantId } },
            select: { id: true, amount: true, reversedAt: true,
              payable: { select: { supplierInvoice: { select: { id: true, number: true } } } } },
          },
        },
      }),
      totalsQuery,
      tx.contact.findMany({ where: { tenantId: ctx.tenantId, supplierAdvances: { some: base } },
        select: { id: true, legalName: true }, orderBy: { legalName: "asc" } }),
    ]);
    const [movements, companies] = await Promise.all([
      gate.isEnabled("TREASURY") && can(ctx.roles, "VIEW", "TREASURY") && rows.length > 0
        ? tx.accountMovement.findMany({
          where: { tenantId: ctx.tenantId, sourceType: "SUPPLIER_ADVANCE",
            OR: rows.map(row => ({ sourceId: row.id, projectId: row.projectId, companyId: row.companyId, accountId: row.accountId, currency: row.currency })) },
          select: { id: true, sourceId: true, type: true, status: true, amount: true, movementDate: true, description: true },
          orderBy: [{ movementDate: "desc" }, { id: "asc" }],
        }) : [],
      tx.company.findMany({ where: { tenantId: ctx.tenantId, id: { in: [...new Set(groups.map(g => g.companyId))] } },
        select: { id: true, name: true } }),
    ]);
    return { count, rows, groups, namedSuppliers, movements, companies };
  }, { isolationLevel: "RepeatableRead", maxWait: 10_000, timeout: 20_000 });
  const zero = new Prisma.Decimal(0);
  const names = new Map(namedSuppliers.map(s => [s.id, s.legalName]));
  const companyNames = new Map(companies.map(c => [c.id, c.name]));
  return { count, page, pageSize, suppliers: namedSuppliers,
    totals: groups.map(g => ({ companyId: g.companyId, company: companyNames.get(g.companyId) ?? "", supplierContactId: g.supplierContactId,
      supplier: names.get(g.supplierContactId) ?? "", currency: g.currency, ...amounts(g._sum.amount ?? zero, g._sum.appliedAmount ?? zero, g._sum.refundedAmount ?? zero) })),
    rows: rows.map(row => ({ id: row.id, projectId: row.projectId, project: row.project.name, supplierContactId: row.supplierContactId,
      supplier: names.get(row.supplierContactId) ?? "", order: `OC-${String(row.purchaseOrder.number).padStart(3, "0")}`,
      currency: row.currency, date: row.paymentDate.toISOString().slice(0, 10), cancelled: Boolean(row.cancelledAt),
      ...amounts(row.amount, row.appliedAmount, row.refundedAmount),
      applications: row.applications.map(a => ({ id: a.id, amount: a.amount.toFixed(2), reversed: !!a.reversedAt,
        invoiceId: a.payable.supplierInvoice.id, invoiceCode: `FP-${String(a.payable.supplierInvoice.number).padStart(5, "0")}` })),
      movements: movements.filter(m => m.sourceId === row.id).map(m => ({ id: m.id, type: m.type, status: m.status,
        amount: m.amount.toFixed(2), date: m.movementDate.toISOString().slice(0, 10), description: m.description })),
    })),
  };
}
