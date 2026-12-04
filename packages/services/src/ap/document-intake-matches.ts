import { Prisma, prisma } from "@bloqer/database";
import { intakeDocumentKind, type DocumentIntakeReview } from "@bloqer/validators";
import { canViewCompanyAp, canViewApProjectArea } from "./ap-access";
import { apInvoiceParents, apInvoiceLineParents, assertApReadRoot, assertApInvoiceLineParents } from "./ap-integrity";
import { resolveAccessibleProjectScope, requireProjectAccessIfPresent } from "../security/access";
import { ServiceError, type ServiceContext } from "../types";
import { normalizeFiscalDigits, reviewedFiscalReference } from "./intake-fiscal-reference";

/** Filter before exposing any match. A hidden row never contributes a count or indicator. */
export async function findDocumentIntakeMatches(
  companyId: string, review: DocumentIntakeReview, ctx: ServiceContext,
  options: { tx?: Prisma.TransactionClient; excludeInvoiceId?: string } = {},
) {
  const reference = reviewedFiscalReference(review.fiscalReference, review.invoice.invoiceLetter);
  const db = options.tx ?? prisma;
  const scope = await resolveAccessibleProjectScope(ctx);
  const companyRead = canViewCompanyAp(ctx.roles);
  const projectRead = canViewApProjectArea(ctx.roles);
  const accessible = Prisma.sql`(${companyRead} AND "projectId" IS NULL OR ${projectRead} AND "projectId" IS NOT NULL
    AND ${scope === "ALL" ? Prisma.sql`TRUE` : scope.projectIds.length
      ? Prisma.sql`"projectId" IN (${Prisma.join(scope.projectIds)})` : Prisma.sql`FALSE`})`;
  const kind = intakeDocumentKind(review);
  const matches: Array<{ id: string; number: number; documentKind: typeof kind; status: string; projectId: string | null }> = [];
  if (reference.reviewed) {
    const candidates = await db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT id FROM supplier_invoices WHERE "tenantId" = ${ctx.tenantId} AND "companyId" = ${companyId}
      AND "documentKind" = ${kind}::"FiscalDocumentKind" AND "fiscalReferenceReviewedAt" IS NOT NULL
      AND "fiscalIssuerCuit" = ${reference.fiscalIssuerCuit}
      AND "invoiceLetter"::text = ${review.invoice.invoiceLetter}
      AND coalesce(nullif(ltrim("fiscalPointOfSale", '0'), ''), '0') = ${normalizeFiscalDigits(reference.fiscalPointOfSale!)}
      AND coalesce(nullif(ltrim("fiscalVoucherNumber", '0'), ''), '0') = ${normalizeFiscalDigits(reference.fiscalVoucherNumber!)}
      AND id <> ${options.excludeInvoiceId ?? ""} AND ${accessible}
      ORDER BY "createdAt" DESC, id DESC LIMIT 50`);
    for (const { id } of candidates) {
      const invoice = await db.supplierInvoice.findFirst({ where: { id, tenantId: ctx.tenantId, companyId },
        include: { ...apInvoiceParents, lines: { include: apInvoiceLineParents } } });
      if (!invoice) continue;
      try {
        await requireProjectAccessIfPresent(invoice.projectId, ctx);
        assertApReadRoot(invoice, ctx);
        assertApInvoiceLineParents(invoice, invoice.lines);
      } catch (err) {
        if (err instanceof ServiceError && ["FORBIDDEN", "NOT_FOUND", "CONFLICT"].includes(err.code)) continue;
        throw err;
      }
      matches.push({ id, number: invoice.number, documentKind: kind, status: invoice.status, projectId: invoice.projectId });
    }
  }
  let issuerMismatch = false;
  if (review.invoice.supplierContactId && reference.fiscalIssuerCuit) {
    const contact = await db.contact.findFirst({ where: { id: review.invoice.supplierContactId, tenantId: ctx.tenantId },
      select: { taxId: true, taxIdType: true, country: true } });
    issuerMismatch = Boolean(contact?.country === "AR" && contact.taxIdType === "CUIT" && contact.taxId &&
      contact.taxId.replace(/[ -]/g, "") !== reference.fiscalIssuerCuit);
  }
  return { matches, referenceChecked: reference.reviewed, issuerMismatch,
    scopeNotice: "Comprobación limitada a documentos que podés consultar" };
}
