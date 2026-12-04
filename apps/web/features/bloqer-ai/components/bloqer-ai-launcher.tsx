import { isBloqerAiEnabled } from "@bloqer/ai/env";
import { BloqerAiChat } from "./bloqer-ai-chat";

/** Server wrapper: only mount chat UI when feature flag is on. */
export function BloqerAiLauncher({ currentProjectId, canSearchDocuments }: { currentProjectId?: string | null; canSearchDocuments: boolean }) {
  // `@bloqer/ai/env` — no provider SDK.
  if (!isBloqerAiEnabled()) return null;
  return <BloqerAiChat enabled currentProjectId={currentProjectId} canSearchDocuments={canSearchDocuments} />;
}
