import { resolveAuditActionLabel } from "@bloqer/domain";
import { getProjectRfi } from "../rfis/rfi.service";
import type { ServiceContext } from "../types";
import { buildCsv } from "./csv-export.service";

export async function exportRfiHistory(projectId: string, rfiId: string, ctx: ServiceContext) {
  const rfi = await getProjectRfi(projectId, rfiId, ctx);
  const headers = ["Consulta", "Asunto", "Pregunta", "Solicitante", "Destinatario", "Vencimiento",
    "Fecha y hora (UTC)", "Acción", "Registrada por", "Respuesta", "Motivo de cierre sin respuesta"];
  const rows = rfi.history.map(event => [
    rfi.id, rfi.subject, rfi.description, rfi.raisedByName, rfi.raisedToName, rfi.dueDate ?? "",
    event.createdAt, resolveAuditActionLabel(event.action), event.actorName ?? "Sistema",
    event.action === "rfi.answered" ? rfi.response ?? "" : "",
    event.action === "rfi.closed" ? rfi.closureWithoutResponseReason ?? "" : "",
  ]);
  return { content: buildCsv(headers, rows), filename: `consulta-tecnica-${rfi.id}.csv` };
}
