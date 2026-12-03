import { notFound, redirect } from "next/navigation";
import { ServiceError } from "@bloqer/services";
import { getDocumentPageCitation } from "@bloqer/services/document-search";
import { PageShell } from "@/components/layout/page-shell";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/format";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";

type Params = { id: string; documentId: string; pagina: string };

export const dynamic = "force-dynamic";

export default async function DocumentCitationPage({ params }: { params: Promise<Params> }) {
  const ctx = await buildTenantServiceContext();
  if (!ctx) redirect("/login");
  const { id, documentId, pagina } = await params;
  if (!/^[1-9]\d{0,5}$/.test(pagina)) notFound();
  let page;
  try { page = await getDocumentPageCitation(id, documentId, Number(pagina), ctx); }
  catch (err) {
    if (err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }
  const detail = `/proyectos/${id}/documentos/${documentId}`;
  return <PageShell variant="default" breadcrumbLabel={`Página ${pagina}`} className="max-w-4xl space-y-5">
    <header className="space-y-1">
      <h1 className="break-words text-xl font-semibold">{page.fileName} · página {pagina}</h1>
      <p className="text-sm text-muted-foreground">Versión del {formatDateTime(page.registeredAt)}{page.archived && " · Archivada"}</p>
    </header>
    <div className="flex flex-wrap gap-2">
      <Button asChild><a href={`${detail}/paginas/${pagina}/original#page=${pagina}`}>Abrir página en el PDF original</a></Button>
      <Button asChild variant="outline"><a href={detail}>Ver detalle de esta versión</a></Button>
    </div>
    <div className="whitespace-pre-wrap break-words rounded-lg border bg-card p-5">{page.text}</div>
  </PageShell>;
}
