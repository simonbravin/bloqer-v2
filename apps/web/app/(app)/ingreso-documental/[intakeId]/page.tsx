import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { getDocumentIntake, listAllContacts, listLinkablePurchaseOrders, listProcurementWbsOptions,
  supplierInvoiceDocumentPreviewAvailable, ServiceError } from "@bloqer/services";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";
import { PageShell } from "@/components/layout/page-shell";
import { Button } from "@/components/ui/button";
import { LIST_AP_DIRECT_PAYEES, toApPayeeOption } from "@/features/ap/lib/ap-payee-options";
import { DocumentIntakeReviewForm } from "@/features/ap/components/document-intake-review";

export default async function DocumentIntakeDetailPage({ params }: { params: Promise<{ intakeId: string }> }) {
  const ctx = await buildTenantServiceContext();
  if (!ctx) redirect("/login");
  const { intakeId } = await params;
  let item;
  try { item = await getDocumentIntake(intakeId, ctx); }
  catch (err) { if (err instanceof ServiceError && ["FORBIDDEN", "NOT_FOUND", "VALIDATION"].includes(err.code)) notFound(); throw err; }
  const [contacts, orders, wbs] = item.canEdit ? await Promise.all([
    listAllContacts(LIST_AP_DIRECT_PAYEES, ctx),
    item.projectId ? listLinkablePurchaseOrders(item.projectId, ctx) : Promise.resolve([]),
    item.projectId ? listProcurementWbsOptions(item.projectId, ctx) : Promise.resolve([]),
  ]) : [[], [], []];
  return <PageShell variant="default" className="space-y-6">
    <div className="space-y-2"><h1 className="break-words text-2xl font-bold tracking-tight">{item.source?.originalFileName ?? "Ingreso manual"}</h1>
      <p className="text-sm text-muted-foreground">{item.projectId ? "Comprobante de obra" : "Comprobante sin obra"} · Revisión {item.reviewVersion}</p>
      <Button asChild variant="ghost"><Link href={item.projectId ? `/ingreso-documental?projectId=${item.projectId}` : "/ingreso-documental"}>Volver a la bandeja</Link></Button>
    </div>
    <DocumentIntakeReviewForm initial={item} suppliers={contacts.map(toApPayeeOption)}
      poOptions={orders.map(po => ({ id: po.id, code: po.code, balanceClosed: po.balanceClosed, supplierContactId: po.supplierContactId, currency: po.currency }))}
      wbsOptions={wbs.map(node => ({ id: node.id, code: node.code, name: node.name, budgetName: node.budgetName, dominantCostType: node.dominantCostType }))}
      aiEnabled={supplierInvoiceDocumentPreviewAvailable()} />
  </PageShell>;
}
