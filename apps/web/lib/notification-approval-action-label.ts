/** Display the service's current eligibility; absence of a projection never invites approval. */
export function notificationApprovalActionLabel(action?: { canApprove: boolean }): string {
  return action?.canApprove ? "Revisar aprobación" : "Ver orden de compra";
}
