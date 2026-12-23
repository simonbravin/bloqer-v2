import { buildFieldPendingExport, type PendingExportParams, type ServiceContext } from "@bloqer/services";
import { resolvePdfReportBranding } from "./branding/pdf-branding.service";
import { FieldPendingPdfDocument } from "./pdf/field-pending-pdf";
import { renderReportPdfToBuffer } from "./pdf/pdf-renderer.service";
import { safeReportFilename } from "./filename.service";

export async function exportFieldPendingPdf(sp: PendingExportParams, ctx: ServiceContext) {
  const table = await buildFieldPendingExport(sp, ctx);
  const branding = await resolvePdfReportBranding(ctx, { projectId: table.projectId });
  const rows = table.rows.map(row => row.company
    ? { ...row, document: `${row.document}\n${row.company}` }
    : row);
  return {
    buffer: await renderReportPdfToBuffer(<FieldPendingPdfDocument
      branding={ctx.companyId ? branding : { ...branding, companyDisplayName: null }}
      filterLine={ctx.companyId ? table.filterLine : `Empresas autorizadas · ${table.filterLine}`}
      rows={rows}
    />),
    filename: safeReportFilename("pendientes", "pdf"),
  };
}
