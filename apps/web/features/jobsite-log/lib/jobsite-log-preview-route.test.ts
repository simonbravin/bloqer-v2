import { aiQuotaErrorResponse } from "../../../lib/ai-rate-limit";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

class ServiceError extends Error { constructor(public code: string, message: string) { super(message); } }
class ProviderError extends Error { constructor(public code: string, message: string) { super(message); } }
const endpoint = "https://bloqer.test/api/ai/jobsite-log-preview";
function fixture() {
  const ctx = { tenantId: "session-tenant", actorUserId: "session-user" };
  const state = { signedIn: true, enabled: true, quota: true, calls: [] as Array<{ kind: string; input: Record<string, unknown>; ctx: unknown }>, error: null as Error | null };
  function service(kind: string, result: unknown) {
    return async (input: Record<string, unknown>, scope: unknown) => {
      if (!state.quota) throw { code: "AI_QUOTA_EXCEEDED", retryAfterSec: 10 }; state.calls.push({ kind, input, ctx: scope }); if (state.error) throw state.error; return result;
    };
  }
  const dependencies: Record<string, unknown> = {
    "@bloqer/config": { getPublicAppBaseUrl: () => "https://portal.bloqer.test" },
    "@bloqer/ai": { AiProviderError: ProviderError, JOBSITE_LOG_PREVIEW_MAX_BYTES: 3 * 1024 * 1024, userFacingAiProviderErrorMessage: () => "Error seguro" },
    "@bloqer/services": {
      ServiceError, jobsiteLogPreviewAvailable: () => state.enabled,
      transcribeJobsiteLogAudio: service("audio", "Relato"), previewJobsiteLogPhoto: service("photo", { logDate: null }), previewJobsiteLogText: service("text", { logDate: null }),
    },
    "@/lib/tenant-service-context": { buildTenantServiceContext: async () => state.signedIn ? ctx : null },
    "@/lib/ai-rate-limit": { aiQuotaErrorResponse },
  };
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL("../../../app/api/ai/jobsite-log-preview/route.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  runInNewContext(code, { exports, Response, Request, File, FormData, Buffer, Uint8Array, URL, require: (name: string) => { assert.ok(name in dependencies); return dependencies[name]; } });
  return { state, ctx, ...exports as { GET: () => Promise<Response>; POST: (req: Request) => Promise<Response> } };
}
function json(body = '{"projectId":"project","text":"Relato"}', headers: Record<string, string> = {}) {
  return new Request(endpoint, { method: "POST", body, headers: { "Content-Type": "application/json", ...headers } });
}
function file(kind = "photo", extra?: string) {
  const form = new FormData(); form.set("projectId", "project"); form.set("kind", kind); form.set("file", new File(["synthetic"], "foto.png", { type: "image/png" }));
  if (extra) form.append(extra, "injected");
  return new Request(endpoint, { method: "POST", body: form });
}
test("jobsite HTTP requires session, origin, feature and session quota", async () => {
  const route = fixture(); route.state.signedIn = false;
  assert.equal((await route.GET()).status, 401); assert.equal((await route.POST(json())).status, 401);
  route.state.signedIn = true;
  assert.equal((await route.POST(json(undefined, { Origin: "https://other.test" }))).status, 403);
  assert.equal((await route.POST(json(undefined, { "Sec-Fetch-Site": "cross-site" }))).status, 403);
  route.state.enabled = false;
  assert.deepEqual(await (await route.GET()).json(), { enabled: false }); assert.equal((await route.POST(json())).status, 503);
  route.state.enabled = true; route.state.quota = false;
  const response = await route.POST(json()); assert.equal(response.status, 429); assert.equal(response.headers.get("retry-after"), "10");
  assert.equal(route.state.calls.length, 0);
});
test("same-origin requests from the configured public application work behind an internal request URL", async () => {
  const route = fixture();
  const origin = "https://portal.bloqer.test";
  assert.equal((await route.POST(json(undefined, { Origin: origin, "Sec-Fetch-Site": "same-origin" }))).status, 200);
  assert.equal((await route.POST(json(undefined, { Origin: origin }))).status, 200);
  for (const fetchSite of ["cross-site", "same-site", "none"]) {
    assert.equal((await route.POST(json(undefined, { Origin: origin, "Sec-Fetch-Site": fetchSite }))).status, 403);
  }
  assert.equal((await route.POST(json(undefined, { Origin: "https://other.test", "Sec-Fetch-Site": "same-origin" }))).status, 403);
  assert.equal((await route.POST(json(undefined, { Origin: "https://other.test" }))).status, 403);
  assert.equal(route.state.calls.length, 2);
});
test("jobsite HTTP rejects unknown scope, duplicate fields, invalid kind and bounded streamed bodies", async () => {
  const route = fixture();
  for (const req of [json("{"), json("null"), json('{"projectId":"p","text":"Relato","tenantId":"injected"}'), json("x".repeat(40001)),
    file("photo", "tenantId"), file("photo", "kind"), file("photo", "file"), file("photo", "projectId"), file("command")]) {
    assert.equal((await route.POST(req)).status, 400);
  }
  for (const withLength of [true, false]) {
    const body = "x".repeat(3 * 1024 * 1024 + 64 * 1024 + 1);
    assert.equal((await route.POST(new Request(endpoint, { method: "POST", body, headers: { "Content-Type": "multipart/form-data; boundary=bad", ...(withLength ? { "Content-Length": String(body.length) } : {}) } }))).status, 400);
  }
  assert.equal(route.state.calls.length, 0);
});
test("jobsite HTTP forwards evidence with session scope and no-store", async () => {
  const route = fixture();
  for (const req of [file("audio"), file("photo"), json()]) {
    const response = await route.POST(req); assert.equal(response.status, 200); assert.equal(response.headers.get("cache-control"), "no-store");
  }
  assert.deepEqual(route.state.calls.map((call) => call.kind), ["audio", "photo", "text"]);
  for (const call of route.state.calls) assert.equal(call.ctx, route.ctx);
  assert.deepEqual(Object.keys(route.state.calls[0]!.input).sort(), ["bytes", "mimeType", "projectId", "signal"]);
  assert.deepEqual(Object.keys(route.state.calls[2]!.input).sort(), ["projectId", "signal", "text"]);
});
test("jobsite HTTP preserves ACL failures and never leaks private provider details", async () => {
  const route = fixture();
  for (const [code, status] of [["FORBIDDEN", 403], ["NOT_FOUND", 404], ["VALIDATION", 400]] as const) {
    route.state.error = new ServiceError(code, "Seguro"); assert.equal((await route.POST(json())).status, status);
  }
  for (const [error, status] of [[new ProviderError("BAD_REQUEST", "PRIVATE_DATA"), 502], [new Error("PRIVATE_DATA"), 500]] as const) {
    route.state.error = error; const response = await route.POST(json()); assert.equal(response.status, status); assert.doesNotMatch(await response.text(), /PRIVATE_DATA/);
  }
});
