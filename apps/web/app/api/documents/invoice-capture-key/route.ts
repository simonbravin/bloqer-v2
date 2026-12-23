import { createHmac } from "node:crypto";
import { getAuthEnv, getPublicAppBaseUrl } from "@bloqer/config";
import { readInvoiceCaptureScope, ServiceError, supplierInvoiceCaptureContext } from "@bloqer/services";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = {
  "Cache-Control": "private, no-store",
  Vary: "Cookie",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
};

function unavailable(status: number) {
  return Response.json({ error: "No pudimos verificar el acceso a la copia del comprobante." }, { status, headers });
}

/** The device must be online and authorized each time it reopens a capture. */
export async function GET(req: Request) {
  const origin = req.headers.get("origin");
  const site = req.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin") return unavailable(403);
  // A reverse proxy may expose an internal URL to Next.
  if (origin !== null && origin !== new URL(req.url).origin &&
      !(site === "same-origin" && origin === getPublicAppBaseUrl())) return unavailable(403);

  try {
    const ctx = await buildTenantServiceContext();
    if (!ctx) return unavailable(401);
    const expected = readInvoiceCaptureScope(req.headers.get("x-bloqer-invoice-scope"));
    if (!expected) return unavailable(400);
    const { projectId } = expected;
    const authorized = await supplierInvoiceCaptureContext(ctx, expected, projectId);
    if (!authorized.companyId) return unavailable(409);

    // The active selection is checked against the session above. A private worksite
    // has the same effective company in both its global and selected-company views.
    const root = getAuthEnv().AUTH_SECRET;
    const derive = (purpose: "key" | "bucket") => createHmac("sha256", root)
      .update(JSON.stringify(["bloqer/invoice-capture/v1", purpose, authorized.tenantId,
        authorized.actorUserId, authorized.companyId, projectId]));
    return Response.json({ key: derive("key").digest("base64"), bucket: derive("bucket").digest("hex") }, { headers });
  } catch (error) {
    if (error instanceof ServiceError) {
      if (error.code === "UNAUTHORIZED") return unavailable(401);
      if (error.code === "CONFLICT") return unavailable(409);
      return unavailable(403);
    }
    return unavailable(503);
  }
}
