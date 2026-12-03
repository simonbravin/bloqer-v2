import { z } from "zod";
import { richNoteToPlainText } from "@bloqer/utils";

const text = z.string();
const fieldsSchema = z.object({
  reviewedVersion: text.optional(),
  logDate: text, title: text, workFront: text, shift: text, weather: text, generalNotes: text,
  progress: z.array(z.object({ wbsNodeId: text, description: text, quantityCompleted: text, physicalPct: text, notes: text })),
  labor: z.array(z.object({ contactId: text, subcontractId: text, crewDescription: text, workersCount: text, hoursWorked: text, notes: text })),
  materials: z.array(z.object({ productId: text, warehouseId: text, wbsNodeId: text.optional(), description: text, quantity: text, notes: text })),
  issues: z.array(z.object({ type: text, severity: text, description: text, status: text, notes: text })),
});

// Only the text fields consumed by the create action. Files and provider output never enter a pending request.
const submittedSchema = z.object({
  title: text, workFront: text, logDate: text, shift: text, weather: text, generalNotes: text,
  projectId: text, companyId: text, draftScope: text, idempotencyKey: z.string().uuid(),
  progress: text, labor: text, materials: text, issues: text,
});
const draftSchema = z.discriminatedUnion("stage", [
  z.object({ stage: z.literal("narrative"), text }),
  z.object({ stage: z.literal("form"), values: fieldsSchema, key: z.string().uuid(), sent: submittedSchema.optional() }),
]);
const storedSchema = z.object({ version: z.literal(1), scope: text, draft: draftSchema });
export type JobsiteLogDraftValues = z.infer<typeof fieldsSchema>;
export type JobsiteLogTabDraft = z.infer<typeof draftSchema>;
export type JobsiteLogFormDraft = Extract<JobsiteLogTabDraft, { stage: "form" }>;
export type JobsiteLogDraftRecovery = {
  scope: string;
  restored: JobsiteLogTabDraft | null;
  save: (draft: JobsiteLogTabDraft) => boolean;
  clear: () => void;
};

export { jobsiteDraftScope } from "../../../lib/jobsite-draft-session";

export function readJobsiteDraft(storage: Storage, scope: string): JobsiteLogTabDraft | null {
  const raw = storage.getItem(scope);
  if (raw === null) return null;
  let stored: unknown;
  try { stored = JSON.parse(raw); } catch { /* discard an unreadable local copy */ }
  const result = storedSchema.safeParse(stored);
  if (result.success && result.data.scope === scope) {
    const draft = result.data.draft;
    if (draft.stage !== "form" || !draft.sent || (draft.sent.draftScope === scope && draft.sent.idempotencyKey === draft.key)) {
      return draft;
    }
  }
  storage.removeItem(scope);
  return null;
}

export function writeJobsiteDraft(storage: Storage, scope: string, draft: JobsiteLogTabDraft): void {
  // Strip React row keys and any unrelated properties before saving on the device.
  const value = storedSchema.parse({ version: 1, scope, draft });
  const notesText = value.draft.stage === "form" ? richNoteToPlainText(value.draft.values.generalNotes) : undefined;
  storage.setItem(scope, JSON.stringify({ ...value, notesText }));
}

export function captureJobsiteSubmission(data: FormData): NonNullable<JobsiteLogFormDraft["sent"]> {
  const values = Object.fromEntries(Object.keys(submittedSchema.shape).map(key => [key, data.get(key) ?? ""]));
  return submittedSchema.parse(values);
}

export function restoreJobsiteSubmission(sent: NonNullable<JobsiteLogFormDraft["sent"]>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(sent)) data.set(name, value);
  return data;
}
