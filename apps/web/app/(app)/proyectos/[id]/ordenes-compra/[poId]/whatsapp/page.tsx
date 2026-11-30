import { notFound, redirect } from "next/navigation";
import { getPurchaseOrderWhatsApp, getPurchaseOrderWhatsAppReview, ServiceError } from "@bloqer/services";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";
import { PageShell } from "@/components/layout/page-shell";
import { PageListHeader } from "@/components/ui/page-list-header";
import { Button } from "@/components/ui/button";
import { PurchaseOrderWhatsAppPanel } from "@/features/communications/purchase-order-whatsapp-panel";

export const maxDuration = 120;

export default async function PurchaseOrderWhatsAppPage({ params, searchParams }: {
  params: Promise<{ id: string; poId: string }>; searchParams: Promise<{ delivery?: string }>;
}) {
  const ctx = await buildTenantServiceContext(); if (!ctx) redirect("/login");
  const { id, poId } = await params, query = await searchParams;
  try {
    const initial = await getPurchaseOrderWhatsApp(poId, id, ctx);
    const review = query.delivery ? await getPurchaseOrderWhatsAppReview(poId, id, query.delivery, ctx) : null;
    return <PageShell>
      <PageListHeader title={`${initial.code} · WhatsApp`} subtitle="Revisá el destinatario, el mensaje y el PDF antes de confirmar cada envío."
        actions={<Button asChild variant="outline"><a href={`/proyectos/${id}/ordenes-compra/${poId}`}>Volver a la OC</a></Button>} />
      <nav aria-label="Seguimiento de WhatsApp de la OC" className="mt-4 flex flex-wrap gap-4 text-sm">
        <a className="underline" href={`/proyectos/${id}/ordenes-compra/${poId}/whatsapp/aprobacion`}>Avisos de aprobación e historial</a>
        <a className="underline" href={`/proyectos/${id}/ordenes-compra/${poId}/whatsapp/respuestas`}>Respuestas recibidas</a>
      </nav>
      <PurchaseOrderWhatsAppPanel projectId={id} purchaseOrderId={poId} initial={initial} initialReview={review} />
    </PageShell>;
  } catch (error) {
    if (error instanceof ServiceError && ["FORBIDDEN", "NOT_FOUND"].includes(error.code)) notFound();
    throw error;
  }
}
