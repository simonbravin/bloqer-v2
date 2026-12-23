import { isBloqerAiEnabled, isProcurementChatEnabled } from "@bloqer/ai/env";
import type { InvoiceChatIdentity } from "@bloqer/services";
import { BloqerAiChat } from "./bloqer-ai-chat";

/** Server wrapper: only mount chat UI when feature flag is on. */
export function BloqerAiLauncher({ currentProjectId, canSearchDocuments, invoiceIdentity, procurement, chatIdentity }: {
  chatIdentity: string;
  procurement?: { request: boolean; receipt: boolean };
  invoiceIdentity?: InvoiceChatIdentity;
  currentProjectId?: string | null;
  canSearchDocuments: boolean;
}) {
  // `@bloqer/ai/env` — no provider SDK.
  if (!isBloqerAiEnabled()) return null;
  return <BloqerAiChat enabled chatIdentity={chatIdentity} invoiceIdentity={invoiceIdentity}
    procurement={isProcurementChatEnabled() ? procurement : undefined}
    currentProjectId={currentProjectId} canSearchDocuments={canSearchDocuments} />;
}
