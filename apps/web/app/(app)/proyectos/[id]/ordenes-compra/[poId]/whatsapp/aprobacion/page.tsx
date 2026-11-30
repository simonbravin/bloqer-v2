import { notFound, redirect } from "next/navigation";
import { getApprovalWhatsApp, getApprovalWhatsAppReview, ServiceError } from "@bloqer/services";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";
import { PageShell } from "@/components/layout/page-shell";
import { PageListHeader } from "@/components/ui/page-list-header";
import { Button } from "@/components/ui/button";
import { ApprovalWhatsAppPanel } from "@/features/communications/approval-whatsapp-panel";

export const maxDuration = 120;

export default async function ApprovalWhatsAppPage({ params, searchParams }: {
  params: Promise<{ id: string; poId: string }>; searchParams: Promise<{ delivery?: string }>;
}) {
  const ctx = await buildTenantServiceContext(); if (!ctx) redirect("/login");
  const { id, poId } = await params, query = await searchParams;
  try {
    const initial = await getApprovalWhatsApp(poId, id, ctx);
    const review = query.delivery ? await getApprovalWhatsAppReview(poId, id, query.delivery, ctx) : null;
    return <PageShell>
      <PageListHeader title={`${initial.code} · Aviso de aprobación`} subtitle="Avisá por WhatsApp a un aprobador habilitado que haya dado su consentimiento."
        actions={<Button asChild variant="outline"><a href={`/proyectos/${id}/ordenes-compra/${poId}`}>Volver a la OC</a></Button>} />
      <ApprovalWhatsAppPanel projectId={id} purchaseOrderId={poId} initial={initial} initialReview={review} />
    </PageShell>;
  } catch (error) {
    if (error instanceof ServiceError && ["FORBIDDEN", "NOT_FOUND"].includes(error.code)) notFound();
    throw error;
  }
}
