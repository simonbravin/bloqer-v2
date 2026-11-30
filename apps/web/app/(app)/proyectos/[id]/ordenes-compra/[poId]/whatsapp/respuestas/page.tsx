import { notFound, redirect } from "next/navigation";
import { getPurchaseOrderWhatsApp, listWhatsAppInboundMessages, ServiceError } from "@bloqer/services";
import { PageShell } from "@/components/layout/page-shell";
import { PageListHeader } from "@/components/ui/page-list-header";
import { Button } from "@/components/ui/button";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";
import { WhatsAppInboundInbox } from "@/features/communications/whatsapp-inbound-inbox";
import { whatsappInboundPage, whatsappInboundReviewFilter, type WhatsAppInboundQuery } from "@/features/communications/whatsapp-inbound-query";
import { whatsappInboundOrderAction } from "./actions";

export default async function PurchaseOrderWhatsAppInboundPage({ params, searchParams }: {
  params: Promise<{ id: string; poId: string }>;
  searchParams: Promise<WhatsAppInboundQuery>;
}) {
  const ctx = await buildTenantServiceContext();
  if (!ctx) redirect("/login");
  const { id, poId } = await params, query = await searchParams;
  try {
    const [order, data] = await Promise.all([
      getPurchaseOrderWhatsApp(poId, id, ctx),
      listWhatsAppInboundMessages(ctx, { projectId: id, purchaseOrderId: poId, page: whatsappInboundPage(query.page), reviewStatus: whatsappInboundReviewFilter(query.revision) }),
    ]);
    const path = `/proyectos/${id}/ordenes-compra/${poId}/whatsapp/respuestas`;
    return <PageShell className="space-y-6">
      <PageListHeader title={`${order.code} · Respuestas de WhatsApp`} subtitle="Sólo se muestran las respuestas vinculadas a esta OC."
        actions={<Button asChild variant="outline"><a href={`/proyectos/${id}/ordenes-compra/${poId}/whatsapp`}>Volver a WhatsApp de la OC</a></Button>} />
      <WhatsAppInboundInbox data={data} path={path} query={query} allowManagement={false} candidates={null} action={whatsappInboundOrderAction.bind(null, id, poId)} />
    </PageShell>;
  } catch (error) {
    if (error instanceof ServiceError && ["FORBIDDEN", "NOT_FOUND"].includes(error.code)) notFound();
    throw error;
  }
}
