export const changeOrderStatusLabels: Record<string, string> = {
  DRAFT: "Borrador", SUBMITTED: "Pendiente de aprobación", APPROVED: "Aprobada",
  REJECTED: "Rechazada", APPLIED: "Aplicada", CANCELLED: "Cancelada",
};

export type ChangeOrderTransition = "submit" | "approve" | "reject" | "revise" | "apply" | "cancel";

export const changeOrderTransitions: Record<ChangeOrderTransition, { label: string; confirm: string; prompt: string }> = {
  submit: { label: "Enviar a aprobación", confirm: "Confirmar envío", prompt: "Se enviarán a revisión las partidas y la estimación que figuran en esta ficha." },
  approve: { label: "Aprobar orden", confirm: "Confirmar aprobación", prompt: "Tu aprobación alcanzará las partidas y la estimación operativa de esta orden." },
  reject: { label: "Rechazar orden", confirm: "Confirmar rechazo", prompt: "Indicá qué debe revisarse antes de volver a presentar la orden." },
  revise: { label: "Volver a borrador", confirm: "Confirmar revisión", prompt: "La orden volverá a borrador para que se puedan corregir sus condiciones." },
  apply: { label: "Registrar aplicación", confirm: "Confirmar aplicación", prompt: "La orden quedará aplicada y sus partidas quedarán cerradas. Podrás seguir el estado de las adendas vinculadas." },
  cancel: { label: "Cancelar orden", confirm: "Confirmar cancelación", prompt: "La orden quedará cancelada. Se conservarán el motivo y los antecedentes." },
};
