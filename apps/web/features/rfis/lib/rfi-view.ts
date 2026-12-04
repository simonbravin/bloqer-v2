export { projectOperationContext as rfiContext, handleProjectOperationPageError as handleRfiPageError } from "@/lib/project-operation-context";

export const rfiStatusLabels: Record<string, string> = {
  DRAFT: "Borrador", SUBMITTED: "Enviada", ANSWERED: "Respondida", CLOSED: "Cerrada", CANCELLED: "Cancelada",
};
