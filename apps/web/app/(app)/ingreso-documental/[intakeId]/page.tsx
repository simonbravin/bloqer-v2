import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { can } from "@bloqer/domain";
import { documentIntakeSession, getDocumentIntake, getTenantModuleGate, listAllContacts, listLinkablePurchaseOrders, listProcurementWbsOptions,
  supplierInvoiceDocumentPreviewAvailable, ServiceError } from "@bloqer/services";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";
import { PageShell } from "@/components/layout/page-shell";
import { Button } from "@/components/ui/button";
import { LIST_AP_DIRECT_PAYEES, toApPayeeOption } from "@/features/ap/lib/ap-payee-options";
import { canChooseProjectInvoiceSources } from "@/features/ap/lib/project-invoice-sources";
import { DocumentIntakeReviewForm } from "@/features/ap/components/document-intake-review";

export default async function DocumentIntakeDetailPage({ params }: { params: Promise<{ intakeId: string }> }) {
  const session = await buildTenantServiceContext();
  if (!session) redirect("/login");
  const { intakeId } = await params;
  let item, ctx, destination;
  try {
    ({ ctx, destination } = await documentIntakeSession(intakeId, session));
    item = await getDocumentIntake(intakeId, ctx);
  }
  catch (err) { if (err instanceof ServiceError && ["FORBIDDEN", "NOT_FOUND", "VALIDATION"].includes(err.code)) notFound(); throw err; }
  if (!ctx.companyId) notFound();
  const scope = { tenantId: session.tenantId, actorUserId: session.actorUserId,
    activeCompanyId: session.companyId, companyId: ctx.companyId, projectId: item.projectId };
  const gate = item.canEdit ? await getTenantModuleGate(ctx) : null;
  const sourcesAvailable = gate !== null && (item.projectId
    ? canChooseProjectInvoiceSources(ctx.roles, gate)
    : gate.isEnabled("DIRECTORY") && can(ctx.roles, "VIEW", "DIRECTORY"));
  const [contacts, orders, wbs] = sourcesAvailable ? await Promise.all([
    listAllContacts(LIST_AP_DIRECT_PAYEES, ctx),
    item.projectId ? listLinkablePurchaseOrders(item.projectId, ctx) : Promise.resolve([]),
    item.projectId ? listProcurementWbsOptions(item.projectId, ctx) : Promise.resolve([]),
  ]) : [[], [], []];
  return <PageShell variant="default" className="space-y-6">
    <DocumentIntakeReviewForm key={JSON.stringify([scope, intakeId, item.canEdit])} scope={scope}
      initial={item} sourcesAvailable={sourcesAvailable} suppliers={contacts.map(toApPayeeOption)}
      poOptions={orders.map(po => ({ id: po.id, code: po.code, balanceClosed: po.balanceClosed, supplierContactId: po.supplierContactId, currency: po.currency }))}
      wbsOptions={wbs.map(node => ({ id: node.id, code: node.code, name: node.name, budgetName: node.budgetName, dominantCostType: node.dominantCostType }))}
      aiEnabled={supplierInvoiceDocumentPreviewAvailable()}>
      <div className="space-y-2"><h1 className="break-words text-2xl font-bold tracking-tight">{item.source?.originalFileName ?? "Ingreso manual"}</h1>
        {destination && <p className="text-sm font-medium">WhatsApp · {destination.companyName} · {destination.projectName}</p>}
        <p className="text-sm text-muted-foreground">{item.projectId ? "Comprobante de obra" : "Comprobante sin obra"} · Revisión {item.reviewVersion}</p>
        <Button asChild variant="ghost"><Link href={item.projectId ? `/ingreso-documental?projectId=${item.projectId}` : "/ingreso-documental"}>Volver a la bandeja</Link></Button>
      </div>
    </DocumentIntakeReviewForm>
  </PageShell>;
}
