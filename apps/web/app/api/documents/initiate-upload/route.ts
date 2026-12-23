import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { revalidatePath } from "next/cache";
import { documentRevalidatePaths } from "@/features/documents/lib/document-revalidate-paths";
import { readInvoiceCaptureScope, supplierInvoiceCaptureContext, getDocumentById, initiateDocumentUpload, ServiceError } from "@bloqer/services";
import { initiateUploadSchema } from "@bloqer/validators";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) {
    return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Cuerpo inválido" }, { status: 400 });
  }

  const parsed = initiateUploadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues.map((e) => e.message).join(", ") },
      { status: 400 },
    );
  }

  const ctx = {
    actorUserId: current.session.user.id!,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };

  try {
    const scope = req.headers.get("x-bloqer-invoice-scope");
    const uploadCtx = scope === null ? ctx :
      await supplierInvoiceCaptureContext(ctx, readInvoiceCaptureScope(scope), parsed.data.projectId ?? null);
    const result = await initiateDocumentUpload(parsed.data, uploadCtx, { invoiceCapture: scope !== null });
    if (result.status === "ACTIVE") {
      const doc = await getDocumentById(result.documentId, uploadCtx);
      for (const path of documentRevalidatePaths({ ...doc, documentId: doc.id })) revalidatePath(path);
    }
    return NextResponse.json(result, {
      status: result.created ? 201 : 200,
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (err) {
    if (err instanceof ServiceError) {
      const status =
        err.code === "FORBIDDEN" ? 403 : err.code === "NOT_FOUND" ? 404 : err.code === "CONFLICT" ? 409 : 400;
      return NextResponse.json({ error: err.message }, { status });
    }
    throw err;
  }
}
