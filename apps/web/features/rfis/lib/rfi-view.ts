export { projectOperationContext as rfiContext, handleProjectOperationPageError as handleRfiPageError } from "@/lib/project-operation-context";

export const rfiViews = [
  { key: "todas", label: "Todas" },
  { key: "entrada", label: "Entrada" },
  { key: "salida", label: "Salida" },
  { key: "agenda", label: "Agenda de vencimientos" },
] as const;

export const rfiStatusLabels: Record<string, string> = {
  DRAFT: "Borrador", SUBMITTED: "Enviada", ANSWERED: "Respondida", CLOSED: "Cerrada", CANCELLED: "Cancelada",
};
