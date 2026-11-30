export type WhatsAppInboundSender = { senderPhoneNumber: string | null; senderBusinessScopedUserId: string | null };
export type WhatsAppInboundRecipientIdentity = { phoneNumber: string; businessScopedUserId: string | null };

/** D-152: a matching phone never overrides a contradictory known BSUID. */
export function matchesWhatsAppInboundSender(sender: WhatsAppInboundSender, recipient: WhatsAppInboundRecipientIdentity): boolean {
  if (sender.senderPhoneNumber) {
    return sender.senderPhoneNumber === recipient.phoneNumber
      && (!sender.senderBusinessScopedUserId || !recipient.businessScopedUserId || sender.senderBusinessScopedUserId === recipient.businessScopedUserId);
  }
  return Boolean(sender.senderBusinessScopedUserId && recipient.businessScopedUserId === sender.senderBusinessScopedUserId);
}

export function isWhatsAppInboundOptOut(messageType: string, textBody: string | null): boolean {
  return messageType === "text" && textBody !== null && /^(BAJA|STOP)$/.test(textBody.trim().toUpperCase());
}

/** Meta supplies whole seconds: compare delivery times against this exclusive boundary.
 * Consent cutoffs deliberately keep occurredAt itself, protecting any later renewal.
 */
export function whatsAppInboundDeliveryCutoff(occurredAt: Date): Date {
  return new Date((Math.floor(occurredAt.getTime() / 1000) + 1) * 1000);
}

/** Millisecond precision still permits rapid consecutive actions to have distinct versions. */
export function nextWhatsAppInboundVersion(previous: Date, now = new Date()): Date {
  return new Date(Math.max(now.getTime(), previous.getTime() + 1));
}
