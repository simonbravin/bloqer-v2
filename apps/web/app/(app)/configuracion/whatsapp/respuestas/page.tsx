import { notFound, redirect } from "next/navigation";
import { getWhatsAppCompanySelection, listWhatsAppInboundMessages, listWhatsAppInboundLinkCandidates, ServiceError } from "@bloqer/services";
import { PageShell } from "@/components/layout/page-shell";
import { PageListHeader } from "@/components/ui/page-list-header";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";
import { WhatsAppInboundInbox } from "@/features/communications/whatsapp-inbound-inbox";
import { whatsappInboundHref, whatsappInboundPage, whatsappInboundReviewFilter, type WhatsAppInboundQuery } from "@/features/communications/whatsapp-inbound-query";
import { whatsappInboundAdminAction } from "./actions";

const path = "/configuracion/whatsapp/respuestas";

export default async function WhatsAppInboundPage({ searchParams }: { searchParams: Promise<WhatsAppInboundQuery> }) {
  const ctx = await buildTenantServiceContext();
  if (!ctx) redirect("/login");
  if (!ctx.roles.some(role => role === "OWNER" || role === "ADMIN")) notFound();
  const query = await searchParams;
  try {
    const selection = await getWhatsAppCompanySelection(ctx, query.empresa);
    const company = selection.company;
    const scoped = company ? { ...ctx, companyId: company.id } : null;
    const data = scoped ? await listWhatsAppInboundMessages(scoped, {
      page: whatsappInboundPage(query.page), reviewStatus: whatsappInboundReviewFilter(query.revision),
    }) : null;
    const selected = data?.canManage && data.items.some(item => item.id === query.linkFor) ? query.linkFor : undefined;
    const candidates = scoped && selected ? await listWhatsAppInboundLinkCandidates(scoped, { messageId: selected, page: whatsappInboundPage(query.linkPage) }) : null;
    return <PageShell className="space-y-6">
      <PageListHeader title="Respuestas de WhatsApp" subtitle="Revisá las respuestas recibidas y vinculalas con el envío correspondiente."
        actions={<Button asChild variant="outline"><a href={whatsappInboundHref("/configuracion/whatsapp", { empresa: company?.id })}>Volver a WhatsApp</a></Button>} />
      <form method="get" action={path} className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 space-y-1"><Label htmlFor="whatsapp-inbound-company">Empresa</Label>
          <select id="whatsapp-inbound-company" name="empresa" required defaultValue={company?.id ?? ""} className="flex h-10 w-full max-w-full rounded-md border bg-background px-3 text-sm">
            <option value="">Elegí una empresa</option>
            {selection.companies.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select>
        </div>
        <Button type="submit" variant="outline" disabled={!selection.companies.length}>Ver empresa</Button>
      </form>
      {company && data ? <WhatsAppInboundInbox data={data} path={path} query={query} companyId={company.id} companyName={company.name} allowManagement candidates={candidates} action={whatsappInboundAdminAction} />
        : <p className="text-sm text-muted-foreground">{selection.companies.length ? "Elegí una empresa para revisar sus respuestas." : "No hay empresas activas disponibles."}</p>}
    </PageShell>;
  } catch (error) {
    if (error instanceof ServiceError && ["FORBIDDEN", "NOT_FOUND"].includes(error.code)) notFound();
    throw error;
  }
}
