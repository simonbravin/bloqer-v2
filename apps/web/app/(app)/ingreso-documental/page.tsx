import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { isStorageConfigured } from "@bloqer/config";
import { listDocumentIntakes, canMutateApForScope, ServiceError } from "@bloqer/services";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";
import { PageShell } from "@/components/layout/page-shell";
import { Button } from "@/components/ui/button";
import { DocumentIntakeInbox } from "@/features/ap/components/document-intake-inbox";
import { inboundEmailAddressForInbox } from "./inbound-email-address";

export default async function DocumentIntakePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await buildTenantServiceContext();
  if (!ctx) redirect("/login");
  const search = await searchParams;
  const projectId = search.projectId || null;
  const filter = search.filter === "finalized" || search.filter === "discarded" ? search.filter : "pending";
  if (!ctx.companyId) return <PageShell><h1 className="text-2xl font-bold">Ingreso documental</h1><p>Seleccioná una empresa para continuar.</p></PageShell>;
  let result;
  try { result = await listDocumentIntakes(ctx, { ...(projectId ? { projectId } : {}), filter, batchKey: search.batchKey,
    ...(search.cursorDate && search.cursorId ? { cursor: { createdAt: search.cursorDate, id: search.cursorId } } : {}) }); }
  catch (err) { if (err instanceof ServiceError && ["FORBIDDEN", "NOT_FOUND"].includes(err.code)) notFound(); throw err; }
  function href(nextFilter: string, cursor?: { createdAt: string; id: string }) {
    const params = new URLSearchParams({ filter: nextFilter });
    if (projectId) params.set("projectId", projectId);
    if (search.batchKey) params.set("batchKey", search.batchKey);
    if (cursor) { params.set("cursorDate", cursor.createdAt); params.set("cursorId", cursor.id); }
    return `/ingreso-documental?${params}`;
  }
  const inboundAddress = inboundEmailAddressForInbox(ctx, projectId);
  return <PageShell variant="default" className="space-y-6">
    <div className="space-y-2"><h1 className="text-2xl font-bold tracking-tight">Ingreso documental</h1>
      <p className="text-sm text-muted-foreground">{projectId ? "Comprobantes de esta obra" : "Comprobantes de la empresa activa"}. Guardá originales y revisiones; retomá desde cualquier dispositivo.</p>
      {!projectId ? <p className="text-xs text-muted-foreground">Las nuevas cargas de esta pantalla quedan sin obra. Para imputar a una obra, abrí Ingreso documental desde sus facturas proveedor.</p> : null}
      {inboundAddress && <p className="text-sm text-muted-foreground">Para ingresar comprobantes por correo, enviá los adjuntos a{" "}
        <a className="break-all font-medium text-primary underline underline-offset-4" href={`mailto:${encodeURIComponent(inboundAddress).replace("%40", "@")}`}>{inboundAddress}</a>.
        {" "}Revisá cada original en esta bandeja antes de crear el borrador.</p>}
    </div>
    <div className="flex flex-wrap gap-2">{([['pending', 'Pendientes'], ['finalized', 'Borradores creados'], ['discarded', 'Descartados']] as const).map(([value, label]) =>
      <Button key={value} asChild variant={filter === value ? "secondary" : "outline"}><Link href={href(value)}>{label}</Link></Button>)}
      <Button asChild variant="ghost"><Link href={projectId ? `/proyectos/${projectId}/facturas-proveedor` : "/finanzas/facturas-proveedor"}>Volver a facturas</Link></Button>
    </div>
    <DocumentIntakeInbox companyId={ctx.companyId} items={result.data} projectId={projectId} canCreate={canMutateApForScope(ctx.roles, projectId)} storageConfigured={isStorageConfigured()} />
    {result.nextCursor ? <Button asChild variant="outline"><Link href={href(filter, result.nextCursor)}>Ver siguientes ingresos</Link></Button> : null}
  </PageShell>;
}
