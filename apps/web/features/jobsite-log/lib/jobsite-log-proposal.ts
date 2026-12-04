import { serializeRichNote } from "@bloqer/utils";
import { createJobsiteLogSchema } from "@bloqer/validators";

export function narrativeToNotes(narrative: string | null): string {
  if (!narrative) return "";
  return serializeRichNote(narrative.split(/\r?\n/).map((text) => ({
    type: "p", children: [{ type: "text", text }],
  })));
}

export function jobsiteLogNotesFit(narrative: string | null): boolean {
  return createJobsiteLogSchema.shape.generalNotes.safeParse(narrativeToNotes(narrative)).success;
}
