import { openDocumentPdfStream, ServiceError } from "@bloqer/services";
import { getDocumentPageCitation } from "@bloqer/services/document-search";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";

type Params = { id: string; documentId: string; pagina: string };

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<Params> }) {
  const headers = new Headers({ "Cache-Control": "private, no-store", "Vary": "Cookie", "X-Content-Type-Options": "nosniff" });
  const ctx = await buildTenantServiceContext();
  if (!ctx) return new Response(null, { status: 401, headers });
  const { id, documentId, pagina } = await params;
  if (!/^[1-9]\d{0,5}$/.test(pagina)) return new Response(null, { status: 404, headers });
  try {
    await getDocumentPageCitation(id, documentId, Number(pagina), ctx);
    const file = await openDocumentPdfStream(documentId, ctx, req.headers.get("range"));
    headers.set("Accept-Ranges", "bytes");
    if (file.status === 416) {
      headers.set("Content-Range", `bytes */${file.size}`);
      return new Response(null, { status: 416, headers });
    }
    headers.set("Content-Type", "application/pdf");
    headers.set("Content-Disposition", file.disposition);
    headers.set("Content-Length", String(file.length));
    if (file.contentRange) headers.set("Content-Range", file.contentRange);
    return new Response(file.body, { status: file.status, headers });
  } catch (error) {
    const status = error instanceof ServiceError ? (error.code === "CONFLICT" ? 409 : 404) : 503;
    return new Response(null, { status, headers });
  }
}
