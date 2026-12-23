import { readWhatsAppInvoiceOriginal, ServiceError } from "@bloqer/services";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin", "Referrer-Policy": "no-referrer" };

export async function GET(_request: Request, { params }: { params: Promise<{ receiptId: string }> }) {
  const ctx = await buildTenantServiceContext();
  if (!ctx) return new Response(null, { status: 401, headers });
  try {
    const { bytes, mimeType } = await readWhatsAppInvoiceOriginal((await params).receiptId, ctx);
    return new Response(new Uint8Array(bytes), { headers: { ...headers, "Content-Type": mimeType,
      "Content-Disposition": "inline", "Content-Security-Policy": "frame-ancestors 'self'; object-src 'none'" } });
  } catch (error) {
    return new Response(null, { status: error instanceof ServiceError ? 404 : 503, headers });
  }
}
