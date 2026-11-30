import type { JobsiteLogProposal } from "@bloqer/ai";
import { serializeRichNote } from "@bloqer/utils";

/** Initialize only a new form. Unknown dates stay blank; operative rows are always manual. */
export function jobsiteLogProposalDefaults(proposal: JobsiteLogProposal) {
  return {
    logDate: proposal.logDate ?? "",
    title: proposal.title ?? "", workFront: proposal.workFront ?? "",
    shift: proposal.shift ?? "", weather: proposal.weather ?? "",
    generalNotes: proposal.generalNotes ? serializeRichNote(proposal.generalNotes.split(/\r?\n/).map((text) => ({
      type: "p" as const, children: [{ type: "text" as const, text }],
    }))) : "",
    progress: [], labor: [], materials: [], issues: [],
  };
}
