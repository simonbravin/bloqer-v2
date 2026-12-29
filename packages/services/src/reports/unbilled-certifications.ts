import { Prisma } from "@bloqer/database";
import { can } from "@bloqer/domain";
import { canViewArProjectArea, canViewCompanyAr } from "../ar/ar-access";
import { certificationWhere } from "../certification/certification-scope";
import { companyScopeFilter, isCrossCompany } from "../company-scope";
import { serializeMoneyDecimal, toMoneyDecimal } from "../finance/money-decimal";
import { currentProjectAccessWhere } from "../security/access";
import type { TenantModuleGate } from "../tenant-modules/tenant-module.service";
import type { ServiceContext } from "../types";

export type UnbilledCertificationProjection = {
  currencies: Array<{ currency: string; amount: string; count: number }>;
  items: Array<{
    certificationId: string;
    code: string;
    projectId: string;
    projectName: string;
    periodEnd: string;
    issueDate: string | null;
    currency: string;
    amount: string;
    draftInvoiceId: string | null;
  }>;
};

const company = { select: { tenantId: true } } as const;

/**
 * Current invoice backlog, independent of the horizon for AR/AP maturities.
 * One row per approved certificate. A draft doesn't create AR; an issued
 * invoice removes the certificate even when the debt is settled, credited
 * or due outside the selected horizon. Never infer a collection date.
 */
export async function readUnbilledCertifications(
  tx: Pick<Prisma.TransactionClient, "certification">,
  ctx: ServiceContext,
  gate: TenantModuleGate,
  scope?: { projectId: string; currency?: string },
): Promise<UnbilledCertificationProjection | null> {
  if (
    (scope && !scope.projectId) ||
    !gate.isEnabled("PROJECTS") ||
    !gate.isEnabled("CERTIFICATIONS") ||
    !gate.isEnabled("AR") ||
    !can(ctx.roles, "VIEW", "PROJECTS") ||
    !can(ctx.roles, "VIEW", "CERTIFICATIONS") ||
    !(scope ? canViewArProjectArea(ctx.roles) : canViewCompanyAr(ctx.roles))
  ) return null;

  const rows = await tx.certification.findMany({
    where: {
      ...certificationWhere(ctx),
      status: "APPROVED",
      ...(scope ? { projectId: scope.projectId } : {}),
      project: { is: currentProjectAccessWhere(ctx) },
      budget: {
        tenantId: ctx.tenantId,
        ...companyScopeFilter(ctx),
        ...(scope?.currency ? { currency: scope.currency } : {}),
      },
      salesInvoices: { none: { documentKind: "INVOICE", status: "ISSUED" } },
    },
    select: {
      id: true,
      number: true,
      companyId: true,
      company,
      projectId: true,
      project: { select: { name: true, companyId: true, company } },
      budget: { select: { currency: true, projectId: true, companyId: true, company } },
      totalAmount: true,
      issueDate: true,
      periodEnd: true,
      salesInvoices: {
        where: { documentKind: "INVOICE", status: "DRAFT" },
        select: {
          id: true, tenantId: true, projectId: true, companyId: true, company, currency: true,
          clientContact: { select: { tenantId: true } },
        },
      },
    },
    orderBy: [{ periodEnd: "asc" }, { projectId: "asc" }, { number: "asc" }],
  });

  const items: UnbilledCertificationProjection["items"] = [];
  const byCurrency = new Map<string, { amount: Prisma.Decimal; count: number }>();
  for (const cert of rows) {
    const { project, budget } = cert;
    const [draft] = cert.salesInvoices;
    const parents = draft ? [cert, project, budget, draft] : [cert, project, budget];
    const companies = new Set(parents.map((r) => r.companyId).filter((id) => id !== null));
    if (
      companies.size > 1 ||
      parents.some((r) => r.companyId !== null && r.company?.tenantId !== ctx.tenantId) ||
      budget.projectId !== cert.projectId ||
      cert.salesInvoices.length > 1 ||
      (draft && (draft.tenantId !== ctx.tenantId || draft.clientContact.tenantId !== ctx.tenantId ||
        draft.projectId !== cert.projectId || draft.currency !== budget.currency))
    ) return null;
    // Legacy certificates can be shared along with their project and budget.
    // A draft already assigned to a different company is not actionable here.
    if (draft && isCrossCompany(draft.companyId, ctx)) continue;

    const { currency } = budget;
    const amount = toMoneyDecimal(cert.totalAmount);
    if (amount.lte(0)) continue;
    items.push({
      certificationId: cert.id,
      code: `CERT-${String(cert.number).padStart(3, "0")}`,
      projectId: cert.projectId,
      projectName: project.name,
      periodEnd: cert.periodEnd.toISOString().slice(0, 10),
      issueDate: cert.issueDate?.toISOString().slice(0, 10) ?? null,
      currency,
      amount: serializeMoneyDecimal(amount),
      draftInvoiceId: draft?.id ?? null,
    });
    const total = byCurrency.get(currency);
    byCurrency.set(currency, {
      amount: total ? total.amount.plus(amount) : amount,
      count: (total?.count ?? 0) + 1,
    });
  }
  const currencies = [...byCurrency]
    .sort(([a], [b]) => a === "ARS" ? -1 : b === "ARS" ? 1 : a.localeCompare(b))
    .map(([currency, { amount, count }]) => ({ currency, count, amount: serializeMoneyDecimal(amount) }));
  return { currencies, items };
}
