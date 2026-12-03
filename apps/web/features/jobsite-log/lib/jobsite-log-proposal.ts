import type { JobsiteLogProposal } from "@bloqer/ai";
import { serializeRichNote } from "@bloqer/utils";
import { createJobsiteLogSchema } from "@bloqer/validators";

function narrativeToNotes(narrative: string | null): string {
  if (!narrative) return "";
  return serializeRichNote(narrative.split(/\r?\n/).map((text) => ({
    type: "p", children: [{ type: "text", text }],
  })));
}

export function jobsiteLogNotesFit(narrative: string | null): boolean {
  return createJobsiteLogSchema.shape.generalNotes.safeParse(narrativeToNotes(narrative)).success;
}

/** Initialize only a new form. Unknown dates stay blank; operative rows are always manual. */
export function jobsiteLogProposalDefaults(proposal: JobsiteLogProposal) {
  return {
    logDate: proposal.logDate ?? "",
    title: proposal.title ?? "", workFront: proposal.workFront ?? "",
    shift: proposal.shift ?? "", weather: proposal.weather ?? "",
    generalNotes: narrativeToNotes(proposal.generalNotes),
    progress: [], labor: [], materials: [], issues: [],
  };
}
