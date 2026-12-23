import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { isStorageConfigured } from "@bloqer/config";
import { listWhatsAppInvoices, listDocumentIntakes, canMutateApForScope, getProjectShellInfo, ServiceError } from "@bloqer/services";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";
import { PageShell } from "@/components/layout/page-shell";
import { Button } from "@/components/ui/button";
import { WhatsAppInvoiceInbox } from "@/features/ap/components/whatsapp-invoice-inbox";
import { DocumentIntakeInbox } from "@/features/ap/components/document-intake-inbox";

export default async function DocumentIntakePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await buildTenantServiceContext();
  if (!ctx) redirect("/login");
  const search = await searchParams;
  const projectId = search.projectId || null;
  const filter = search.filter === "finalized" || search.filter === "discarded" ? search.filter : "pending";
  const whatsapp = search.batchKey || search.cursorId ? [] : await listWhatsAppInvoices(ctx, { filter, projectId });
  let result, project;
  try {
    [result, project] = await Promise.all([
      ctx.companyId ? listDocumentIntakes(ctx, { ...(projectId ? { projectId } : {}), filter, batchKey: search.batchKey,
        ...(search.cursorDate && search.cursorId ? { cursor: { createdAt: search.cursorDate, id: search.cursorId } } : {}) }) : null,
      projectId ? getProjectShellInfo(projectId, ctx) : null,
    ]);
  }
  catch (err) { if (err instanceof ServiceError && ["FORBIDDEN", "NOT_FOUND"].includes(err.code)) notFound(); throw err; }
  const projectInactive = project !== null && project.status !== "ACTIVE";
  const scope = ctx.companyId ? { tenantId: ctx.tenantId, actorUserId: ctx.actorUserId,
    activeCompanyId: ctx.companyId, companyId: ctx.companyId, projectId } : null;
  const canCreate = !projectInactive && canMutateApForScope(ctx.roles, projectId);
  function href(nextFilter: string, cursor?: { createdAt: string; id: string }) {
    const params = new URLSearchParams({ filter: nextFilter });
    if (projectId) params.set("projectId", projectId);
    if (search.batchKey) params.set("batchKey", search.batchKey);
    if (cursor) { params.set("cursorDate", cursor.createdAt); params.set("cursorId", cursor.id); }
    return `/ingreso-documental?${params}`;
  }
  return <PageShell variant="default" className="space-y-6">
    <div className="space-y-2"><h1 className="text-2xl font-bold tracking-tight">Ingreso documental</h1>
      <p className="text-sm text-muted-foreground">{projectId ? "Comprobantes de esta obra" : ctx.companyId ? "Comprobantes de la empresa activa" : "Comprobantes de tus obras"}. {projectInactive ? "La obra no está activa. Podés consultar los ingresos registrados." : "Guardá originales y revisiones. Retomá desde cualquier dispositivo."}</p>
      {!projectId && ctx.companyId ? <p className="text-xs text-muted-foreground">Las cargas manuales de esta pantalla quedan sin obra. Para imputar a una obra, abrí Ingreso documental desde sus facturas proveedor.</p> : null}
    </div>
    <div className="flex flex-wrap gap-2">{([['pending', 'Pendientes'], ['finalized', 'Borradores creados'], ['discarded', 'Descartados']] as const).map(([value, label]) =>
      <Button key={value} asChild variant={filter === value ? "secondary" : "outline"}><Link href={href(value)}>{label}</Link></Button>)}
      <Button asChild variant="ghost"><Link href={projectId ? `/proyectos/${projectId}/facturas-proveedor` : "/finanzas/facturas-proveedor"}>Volver a facturas</Link></Button>
    </div>
    <WhatsAppInvoiceInbox groups={whatsapp} filter={filter}
      recoveryScope={JSON.stringify([ctx.tenantId, ctx.actorUserId, ctx.companyId])} />
    {scope && result ? <DocumentIntakeInbox key={JSON.stringify([scope, canCreate])} scope={scope} items={result.data}
      canCreate={canCreate} storageConfigured={isStorageConfigured()} /> :
      <p className="text-sm text-muted-foreground">Seleccioná una empresa para consultar los demás ingresos o cargar originales manualmente.</p>}
    {result?.nextCursor ? <Button asChild variant="outline"><Link href={href(filter, result.nextCursor)}>Ver siguientes ingresos</Link></Button> : null}
  </PageShell>;
}
