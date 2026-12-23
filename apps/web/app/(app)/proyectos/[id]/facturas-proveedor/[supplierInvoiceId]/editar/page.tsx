import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { can, fiscalDocumentKindLabel } from "@bloqer/domain";
import {
  getCompanyById,
  getPayableBySupplierInvoiceId,
  getProjectShellInfo,
  getSupplierInvoiceById,
  getTenantModuleGate,
  listAllContacts,
  listLinkablePurchaseOrders,
  listProcurementWbsOptions,
  ServiceError,
} from "@bloqer/services";
import { SupplierInvoiceEditForm, LIST_AP_DIRECT_PAYEES, toApPayeeOption, withCurrentApPayee } from "@/features/ap";
import { PageShell } from "@/components/layout/page-shell";
import { EditInvoiceOrderShares } from "@/features/ap/components/edit-invoice-order-shares";
import { EditSupplierInvoiceHeader } from "@/features/ap/components/edit-supplier-invoice-header";
import { canChooseProjectInvoiceSources } from "@/features/ap/lib/project-invoice-sources";
import { multiOrderPilotHref } from "@/app/(app)/ayuda/demo-factura-dos-ordenes/demo-environment";
import { toDateInput } from "@/lib/date-input";

interface PageProps {
  params: Promise<{ id: string; supplierInvoiceId: string }>;
}

export default async function EditarFacturaProveedorPage({ params }: PageProps) {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");

  const { id, supplierInvoiceId } = await params;
  if (!can(current.tenantCtx.roles, "EDIT", "AP")) {
    redirect(`/proyectos/${id}/facturas-proveedor/${supplierInvoiceId}`);
  }

  const ctx = {
    actorUserId: current.session.user.id!,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };

  const detailHref = `/proyectos/${id}/facturas-proveedor/${supplierInvoiceId}`;
  let invoice;
  let project;
  let allocatedOrderIds: string[];
  let referencedCancelled = false;
  try {
    [invoice, project] = await Promise.all([
      getSupplierInvoiceById(supplierInvoiceId, ctx, id),
      getProjectShellInfo(id, ctx),
    ]);
    allocatedOrderIds = invoice.allocatedPurchaseOrderIds;
    if (invoice.status === "DRAFT" && invoice.referencedSupplierInvoiceId) {
      const parent = await getSupplierInvoiceById(invoice.referencedSupplierInvoiceId, ctx, id);
      allocatedOrderIds = parent.allocatedPurchaseOrderIds;
      referencedCancelled = parent.status === "CANCELLED";
    }
  } catch (err) {
    if (err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }

  if (invoice.status !== "DRAFT" || project.status !== "ACTIVE") redirect(detailHref);
  const gate = await getTenantModuleGate(ctx);
  if (allocatedOrderIds.length) {
    if (referencedCancelled) redirect(detailHref);
    if (!gate.isEnabled("PROCUREMENT")) redirect(detailHref);
    if (invoice.documentKind !== "INVOICE") redirect(multiOrderPilotHref(allocatedOrderIds, invoice.documentKind) ?? detailHref);
    return <PageShell variant="default" className="space-y-6" breadcrumbLabel={invoice.code}>
      <h1 className="text-2xl font-bold tracking-tight">Editar reparto de {invoice.code}</h1>
      <EditInvoiceOrderShares key={invoice.updatedAt.toISOString()} projectId={id} invoiceId={invoice.id}
        version={invoice.updatedAt.toISOString()} origins={invoice.orderShares} header={invoice.iibbPerceptionAmount} currency={invoice.currency} />
    </PageShell>;
  }

  const title = `Editar ${fiscalDocumentKindLabel(invoice.documentKind).toLowerCase()} ${invoice.code}`;
  if (!canChooseProjectInvoiceSources(ctx.roles, gate)) {
    return (
      <PageShell variant="default" className="space-y-6" breadcrumbLabel={invoice.code}>
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        <EditSupplierInvoiceHeader projectId={id} invoiceId={invoice.id}
          issueDate={toDateInput(invoice.issueDate)} dueDate={toDateInput(invoice.dueDate)} notes={invoice.notes} />
      </PageShell>
    );
  }

  // In a shared project a global session can see several companies' orders.
  // Only the already-authorized invoice determines the scope of this editor.
  const invoiceCtx = { ...ctx, companyId: invoice.companyId };
  let suppliersResult, linkablePOs, wbsNodes;
  try {
    [suppliersResult, linkablePOs, wbsNodes] = await Promise.all([
      listAllContacts(LIST_AP_DIRECT_PAYEES, ctx),
      listLinkablePurchaseOrders(id, invoiceCtx, {
        includeIds: invoice.purchaseOrderId ? [invoice.purchaseOrderId] : undefined,
      }),
      listProcurementWbsOptions(id, invoiceCtx),
    ]);
  } catch (err) {
    if (err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }

  let maxCreditAmount: string | null = null;
  if (invoice.documentKind === "CREDIT_NOTE" && invoice.referencedSupplierInvoiceId) {
    try {
      const parentPayable = await getPayableBySupplierInvoiceId(
        invoice.referencedSupplierInvoiceId,
        ctx,
        id,
      );
      maxCreditAmount = parentPayable?.balanceDue ?? null;
    } catch {
      /* optional */
    }
  }

  const suppliers = withCurrentApPayee(
    suppliersResult.map(toApPayeeOption),
    { id: invoice.supplierContactId, name: invoice.supplierName },
  );

  const poOptions = linkablePOs
    .filter((po) => po.companyId === invoice.companyId && po.currency === invoice.currency)
    .map((po) => ({
      id: po.id,
      code: po.code, balanceClosed: po.balanceClosed,
      supplierContactId: po.supplierContactId,
      currency: po.currency,
    }));

  const wbsOptions = wbsNodes.map((n) => ({
    id: n.id,
    code: n.code,
    name: n.name,
    budgetName: n.budgetName,
    dominantCostType: n.dominantCostType,
  }));

  let companyCountry: string | null = null;
  let companyIvaCondition: string | null = null;
  try {
    const company = await getCompanyById(invoice.companyId, ctx);
    companyCountry = company.country;
    companyIvaCondition = company.ivaCondition;
  } catch { /* optional */ }

  return (
    <PageShell variant="default" className="space-y-6" breadcrumbLabel={invoice.code}>
      <div className="flex items-center gap-4">
        <h1 className="text-2xl font-bold tracking-tight">
          {title}
        </h1>
      </div>

      <SupplierInvoiceEditForm
        projectId={id}
        invoice={invoice}
        suppliers={suppliers}
        companyCountry={companyCountry}
        companyIvaCondition={companyIvaCondition}
        poOptions={poOptions}
        wbsOptions={wbsOptions}
        maxCreditAmount={maxCreditAmount}
      />
    </PageShell>
  );
}
