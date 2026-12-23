import { isSameOriginAiRequest } from "../../../lib/ai-request-origin";
import { aiQuotaErrorResponse } from "../../../lib/ai-rate-limit";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { z } from "zod";

const projectId = "a0000010-0000-4000-8000-000000000010";
function fixture() {
  const service = { actorUserId: "session-user", tenantId: "session-tenant", companyId: "session-company", roles: ["PROJECT_MANAGER"] };
  const state = { authenticated: true, denied: false, admissions: 0, executions: 0, quotaError: null as null | { code: string; retryAfterSec?: number }, providerCalls: 0, checked: [] as string[], context: null as null | Record<string, unknown> };
  const dependencies: Record<string, unknown> = {
    "zod": { z }, "node:fs": {}, "node:path": {},
    "@/features/help/lib/search": { searchHelpArticles: () => [] },
    "@/features/help/lib/catalog": { HELP_ARTICLES: [] },
    "@/features/bloqer-ai/lib/safe-ai-content": { filterSafeAiLinks: () => [] },
    "@/features/bloqer-ai/lib/chat-history": { AI_CHAT_MAX_MESSAGE_CHARS: 8000, AI_CHAT_MAX_MESSAGES: 40 },
    "@/lib/auth": { getCurrentUser: async () => state.authenticated ? { tenantCtx: { tenantName: "Fixture" }, session: { user: { id: service.actorUserId, name: "Test" } } } : null },
    "@/lib/tenant-service-context": { buildTenantServiceContext: async () => service },
    "@/lib/ai-request-origin": { isSameOriginAiRequest },
    "@/lib/ai-rate-limit": { aiQuotaErrorResponse },
    "@bloqer/domain": { OVERVIEW_MODULES: ["PROJECTS"] },
    "@bloqer/services": {
      admitAiRequest: async (ctx: unknown) => { assert.equal(ctx, service); state.admissions++; if (state.quotaError) throw state.quotaError; },
      requireProjectAccess: async (id: string, ctx: unknown) => { assert.equal(ctx, service); state.checked.push(id); if (state.denied) throw new Error("PRIVATE_OTHER_COMPANY"); },
      buildAiExecutionContext: (input: Record<string, unknown>) => { state.context = input; return input; },
      getTenantModuleGate: async () => ({ isEnabled: () => true }),
      createDefaultBloqerAiToolRegistry: () => ({ definitions: () => [] }),
      aiCanViewCompanyAp: () => false, aiCanViewCompanyAr: () => false, aiCanViewTreasury: () => false,
    },
    "@bloqer/ai": {
      isBloqerAiEnabled: () => true, ensureBundledKnowledgeLoaded: () => true,
      getBloqerAiEnv: () => ({ timeoutMs: 1000 }),
      createAiProviderFromEnv: () => { state.providerCalls++; return {}; },
      buildBloqerAiSystemPrompt: () => "system",
      runAgent: async function* () { state.executions++; yield { type: "done", assistantText: "Fixture" }; },
    },
  };
  const code = ts.transpileModule(readFileSync(new URL("../../../app/api/ai/chat/route.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  runInNewContext(code, { exports, Response, URL, TextEncoder, ReadableStream, AbortController, AbortSignal, require(name: string) {
    assert.ok(Object.hasOwn(dependencies, name), name); return dependencies[name];
  } });
  return { service, state, ...exports as { POST(req: Request): Promise<Response> } };
}
function request(extra: Record<string, unknown> = {}) {
  return new Request("https://bloqer.test/api/ai/chat", { method: "POST", body: JSON.stringify({ messages: [{ role: "user", content: "¿Cómo viene esta obra?" }], ...extra }) });
}

test("chat denies an inaccessible explicit project without calling AI or falling back to company scope", async () => {
  const route = fixture(); route.state.denied = true;
  const response = await route.POST(request({ currentProjectId: projectId }));
  assert.equal(response.status, 403);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.doesNotMatch(await response.text(), /PRIVATE_OTHER_COMPANY/);
  assert.deepEqual(route.state.checked, [projectId]);
  assert.equal(route.state.providerCalls, 0); assert.equal(route.state.context, null); assert.equal(route.state.admissions, 0);
});

test("chat uses server identity and revalidated project despite forged authorization fields", async () => {
  const route = fixture();
  const response = await route.POST(request({ currentProjectId: projectId, tenantId: "forged", companyId: "forged", actorUserId: "forged", roles: ["OWNER"] }));
  assert.equal(response.status, 200); await response.text();
  assert.equal(route.state.context?.service, route.service);
  assert.equal(route.state.context?.currentProjectId, projectId);
  assert.deepEqual(route.state.checked, [projectId]); assert.equal(route.state.providerCalls, 1);
});

test("chat permits an intentional company context but requires an authenticated session", async () => {
  const route = fixture();
  const response = await route.POST(request()); assert.equal(response.status, 200); await response.text();
  assert.equal(route.state.context?.currentProjectId, undefined); assert.equal(route.state.context?.service, route.service);
  route.state.authenticated = false;
  assert.equal((await route.POST(request({ currentProjectId: projectId }))).status, 401);
  assert.equal(route.state.providerCalls, 1);
});

const history = [
  { role: "user", content: "Consulta de la primera cuenta" },
  { role: "assistant", content: "RESPUESTA_PRIVADA" },
  { role: "user", content: "¿Y la semana que viene?" },
];

test("chat rejects a stale or missing tab identity before using history, project access or AI quota", async () => {
  const route = fixture();
  const { actorUserId, tenantId, companyId, roles } = route.service;
  for (const expectedIdentity of [
    undefined,
    JSON.stringify(["different-user", tenantId, companyId, roles]),
    JSON.stringify([actorUserId, "different-tenant", companyId, roles]),
    JSON.stringify([actorUserId, tenantId, "different-company", roles]),
    JSON.stringify([actorUserId, tenantId, null, roles]),
    JSON.stringify([actorUserId, tenantId, companyId, ["OWNER"]]),
  ]) {
    // Claiming a first turn cannot turn an old conversation into a standalone question.
    const response = await route.POST(request({ messages: history, expectedIdentity, currentProjectId: projectId, isFirstAssistantTurn: true }));
    assert.equal(response.status, 409);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.doesNotMatch(await response.text(), /RESPUESTA_PRIVADA|session-|different-/);
  }
  assert.equal((await route.POST(request({ expectedIdentity: "obsolete-tab" }))).status, 409);
  assert.deepEqual(route.state.checked, []);
  assert.equal(route.state.context, null);
  assert.equal(route.state.admissions, 0);
  assert.equal(route.state.providerCalls, 0);
  assert.equal(route.state.executions, 0);
});

test("chat accepts the same membership in a different role order and still rechecks the worksite", async () => {
  const route = fixture();
  const { actorUserId, tenantId, companyId, roles } = route.service;
  roles.push("FINANCE");
  const expectedIdentity = JSON.stringify([actorUserId, tenantId, companyId, ["FINANCE", "PROJECT_MANAGER"]]);
  const payload = { messages: history, expectedIdentity, currentProjectId: projectId };
  const response = await route.POST(request(payload));
  assert.equal(response.status, 200);
  await response.text();
  assert.deepEqual(roles, ["PROJECT_MANAGER", "FINANCE"]);
  route.state.denied = true;
  assert.equal((await route.POST(request(payload))).status, 403);
  assert.deepEqual(route.state.checked, [projectId, projectId]);
  assert.equal(route.state.admissions, 1);
  assert.equal(route.state.executions, 1);
});

test("chat maps shared quota denial and unavailable storage before running the agent", async () => {
  for (const quotaError of [{ code: "AI_QUOTA_EXCEEDED", retryAfterSec: 12 }, { code: "AI_QUOTA_UNAVAILABLE" }]) {
    const route = fixture(); route.state.quotaError = quotaError;
    const response = await route.POST(request());
    assert.equal(response.status, quotaError.retryAfterSec ? 429 : 503);
    assert.equal(route.state.admissions, 1); assert.equal(route.state.executions, 0);
  }
});
