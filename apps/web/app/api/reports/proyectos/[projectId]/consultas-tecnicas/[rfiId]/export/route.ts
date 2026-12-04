import { NextResponse } from "next/server";
import { exportRfiHistory } from "@bloqer/services";
import { isUuid } from "@bloqer/utils";
import { csvResponse, reportExportErrorResponse, requireReportExportContext } from "@/lib/report-export-http";

export const runtime = "nodejs";

export async function GET(_request: Request, { params }: { params: Promise<{ projectId: string; rfiId: string }> }) {
  const auth = await requireReportExportContext();
  if (!auth.ok) return auth.response;
  const { projectId, rfiId } = await params;
  if (!isUuid(projectId) || !isUuid(rfiId)) return NextResponse.json({ error: "Consulta no encontrada" }, { status: 404 });
  try {
    const result = await exportRfiHistory(projectId, rfiId, auth.ctx);
    return csvResponse(result.content, result.filename);
  } catch (error) {
    return reportExportErrorResponse(error);
  }
}
