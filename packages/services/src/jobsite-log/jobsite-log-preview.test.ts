import { AiQuotaError } from "../ai/ai-quota-policy";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createFakeAiProvider, type AiProvider } from "@bloqer/ai";
import { ServiceError, type ServiceContext } from "../types";
import { previewJobsiteLogPhoto, previewJobsiteLogText, transcribeJobsiteLogAudio } from "./jobsite-log-preview.service";

const projectId = "00000000-0000-4000-8000-000000000001";
const ctx: ServiceContext = { tenantId: "tenant", companyId: "company", actorUserId: "user", roles: ["OWNER"] };
const wav = new Uint8Array(Buffer.from("RIFF0000WAVEsynthetic"));
const proposal = { logDate: null, title: null, workFront: null, shift: null, weather: null, generalNotes: "Se trabajó en frente norte." };
function fixture() {
  let calls = 0, sniffs = 0;
  const provider: AiProvider = createFakeAiProvider();
  provider.capabilities.supportsStructuredOutput = true; provider.capabilities.supportsVision = true;
  provider.transcribeAudio = async () => { calls++; return "Se trabajó en frente norte."; };
  provider.generateResponse = async () => { calls++; return { message: { role: "assistant", content: JSON.stringify(proposal) }, finishReason: "stop", usage: {} }; };
  const deps: NonNullable<Parameters<typeof previewJobsiteLogText>[2]> = {
    admit: async () => {}, enabled: () => true, assertModule: async (scope) => { assert.equal(scope, ctx); },
    assertProject: async (id, scope) => { assert.equal(id, projectId); assert.equal(scope.tenantId, ctx.tenantId); return { id, tenantId: ctx.tenantId, companyId: "company", status: "ACTIVE", country: "AR" }; },
    resolveCompany: async () => "company", provider: () => provider, transcriptionModel: () => "test-transcription",
    config: () => ({ enabled: true, providerId: "fake", model: "test", timeoutMs: 5000, maxToolCalls: 0, maxAgentTurns: 0, maxOutputTokens: 4000 }),
    sniff: async () => { sniffs++; },
  };
  return { deps, provider, calls: () => calls, sniffs: () => sniffs };
}
test("text, transcription and photo produce ephemeral proposals with no creation dependency", async () => {
  const f = fixture();
  assert.equal(await transcribeJobsiteLogAudio({ projectId, bytes: wav, mimeType: "audio/wav" }, ctx, f.deps), proposal.generalNotes);
  assert.deepEqual(await previewJobsiteLogText({ projectId, text: "Relato" }, ctx, f.deps), proposal);
  assert.deepEqual(await previewJobsiteLogPhoto({ projectId, bytes: new Uint8Array([1]), mimeType: "image/jpeg" }, ctx, f.deps), proposal);
  assert.equal(f.calls(), 3); assert.equal(f.sniffs(), 1);
});
test("WAV and M4A aliases reach transcription with a canonical MIME only when the signature matches", async () => {
  const f = fixture();
  const m4a = Buffer.from("0000ftypM4A ");
  const requestedTypes: string[] = [];
  f.provider.transcribeAudio = async ({ mimeType }) => {
    requestedTypes.push(mimeType);
    return "Se trabajó en frente norte.";
  };
  for (const [bytes, mimeType] of [[wav, "audio/x-wav"], [m4a, "audio/x-m4a"]] as const) {
    await transcribeJobsiteLogAudio({ projectId, bytes, mimeType }, ctx, f.deps);
  }
  for (const [bytes, mimeType] of [[m4a, "audio/x-wav"], [wav, "audio/x-m4a"]] as const) {
    await assert.rejects(transcribeJobsiteLogAudio({ projectId, bytes, mimeType }, ctx, f.deps), { code: "VALIDATION" });
  }
  assert.deepEqual(requestedTypes, ["audio/wav", "audio/mp4"]);
});
test("feature, role, module, project and company guards precede every provider request", async () => {
  const f = fixture();
  const input = { projectId, text: "Relato" };
  await assert.rejects(previewJobsiteLogText(input, ctx, { ...f.deps, enabled: () => false }), { code: "FORBIDDEN" });
  await assert.rejects(previewJobsiteLogText(input, { ...ctx, actorUserId: "" }, f.deps), { code: "UNAUTHORIZED" });
  await assert.rejects(previewJobsiteLogText(input, { ...ctx, roles: ["VIEWER"] }, { ...f.deps, assertModule: async () => {} }), { code: "FORBIDDEN" });
  await assert.rejects(previewJobsiteLogText(input, ctx, { ...f.deps, assertModule: async () => { throw new ServiceError("FORBIDDEN", "disabled"); } }), { code: "FORBIDDEN" });
  for (const code of ["FORBIDDEN", "CONFLICT", "NOT_FOUND"] as const) {
    await assert.rejects(previewJobsiteLogText(input, ctx, { ...f.deps, assertProject: async () => { throw new ServiceError(code, "blocked"); } }), { code });
  }
  for (const change of [{ tenantId: "other-tenant" }, { companyId: "other-company" }]) {
    await assert.rejects(previewJobsiteLogText(input, ctx, { ...f.deps, assertProject: async () => ({ id: projectId, tenantId: "tenant", companyId: "company", status: "ACTIVE", country: "AR", ...change }) }), { code: "FORBIDDEN" });
  }
  await assert.rejects(previewJobsiteLogText(input, ctx, { ...f.deps, resolveCompany: async () => null }), { code: "VALIDATION" });
  assert.equal(f.calls(), 0);
});
test("size, MIME, byte mismatch, invalid narrative and cancellation stop before AI", async () => {
  const f = fixture();
  for (const text of ["", "x".repeat(8001)]) {
    await assert.rejects(previewJobsiteLogText({ projectId, text }, ctx, f.deps), { code: "VALIDATION" });
  }
  await assert.rejects(transcribeJobsiteLogAudio({ projectId, bytes: wav, mimeType: "image/png" }, ctx, f.deps));
  for (const [bytes, mimeType] of [[new Uint8Array(), "image/jpeg"], [new Uint8Array(3 * 1024 * 1024 + 1), "image/png"], [new Uint8Array([1]), "application/pdf"]] as const) {
    await assert.rejects(previewJobsiteLogPhoto({ projectId, bytes, mimeType }, ctx, f.deps));
  }
  await assert.rejects(previewJobsiteLogPhoto({ projectId, bytes: new Uint8Array([1]), mimeType: "image/jpeg" }, ctx, { ...f.deps, sniff: async () => { throw new ServiceError("VALIDATION", "mismatch"); } }));
  await assert.rejects(previewJobsiteLogText({ projectId, text: "Relato", signal: AbortSignal.abort() }, ctx, f.deps));
  assert.equal(f.calls(), 0);
});
test("an audio without recognizable speech returns an actionable validation error", async () => {
  const f = fixture();
  f.provider.transcribeAudio = async () => "  ";
  await assert.rejects(transcribeJobsiteLogAudio({ projectId, bytes: wav, mimeType: "audio/wav" }, ctx, f.deps), {
    code: "VALIDATION", message: /No se reconoció voz/,
  });
});

test("a late provider response after cancellation is discarded", async () => {
  const f = fixture(); const controller = new AbortController();
  f.provider.transcribeAudio = async () => { controller.abort(); return "No aplicar"; };
  await assert.rejects(transcribeJobsiteLogAudio({ projectId, bytes: wav, mimeType: "audio/wav", signal: controller.signal }, ctx, f.deps));
});

test("invalid inputs do not consume quota and shared denial prevents provider work", async () => {
  const f = fixture(); let admissions = 0;
  f.deps.admit = async () => { admissions++; throw new AiQuotaError(10); };
  await assert.rejects(previewJobsiteLogText({ projectId, text: "" }, ctx, f.deps));
  assert.equal(admissions, 0);
  await assert.rejects(previewJobsiteLogText({ projectId, text: "Relato" }, ctx, f.deps), { code: "AI_QUOTA_EXCEEDED" });
  await assert.rejects(previewJobsiteLogPhoto({ projectId, bytes: new Uint8Array([1]), mimeType: "image/jpeg" }, ctx, f.deps), { code: "AI_QUOTA_EXCEEDED" });
  await assert.rejects(transcribeJobsiteLogAudio({ projectId, bytes: wav, mimeType: "audio/wav" }, ctx, f.deps), { code: "AI_QUOTA_EXCEEDED" });
  assert.equal(admissions, 3); assert.equal(f.calls(), 0);
});
