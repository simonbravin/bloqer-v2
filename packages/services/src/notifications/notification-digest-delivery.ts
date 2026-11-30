import type { EmailSendResult } from "@bloqer/email";

type DigestDeliveryOperations = {
  send: () => Promise<EmailSendResult>;
  rememberAcceptance: (messageId: string) => Promise<unknown>;
  markSent: (messageId: string | undefined) => Promise<void>;
};

/** A confirmed response stays in memory while local writes retry; the provider is called once. */
export async function sendDigestEmailAndRecordAcceptance(operations: DigestDeliveryOperations): Promise<EmailSendResult> {
  const result = await operations.send();
  if (!result.ok || result.provider === "disabled") return result;

  if (result.messageId) {
    try {
      // Keep the existing recovery checkpoint if the process dies before SENT.
      await operations.rememberAcceptance(result.messageId);
    } catch {
      // The response still proves acceptance. markSent persists its ID as well.
    }
  }
  try {
    await operations.markSent(result.messageId);
  } catch {
    await operations.markSent(result.messageId);
  }
  return result;
}
