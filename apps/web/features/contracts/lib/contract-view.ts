export { projectOperationContext as contractContext, handleProjectOperationPageError as handleContractPageError } from "@/lib/project-operation-context";

export function contractReference(id: string) {
  return id.slice(-8).toUpperCase();
}

export const contractStatusLabels: Record<string, string> = {
  DRAFT: "Borrador", ACTIVE: "Activo", EXPIRED: "Vencido", CANCELLED: "Cancelado",
};
export const addendumStatusLabels: Record<string, string> = {
  DRAFT: "Borrador", IN_REVIEW: "En revisión", APPROVED: "Aprobada", SIGNED: "Firmada", CANCELLED: "Cancelada",
};
