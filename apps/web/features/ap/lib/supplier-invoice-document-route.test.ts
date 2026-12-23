import { isSameOriginAiRequest } from "../../../lib/ai-request-origin";
import { aiQuotaErrorResponse } from "../../../lib/ai-rate-limit";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

// Execute the real HTTP handler with fake boundaries. No auth store, DB, provider or network.
class FakeServiceError extends Error {
  constructor(public code: string, message: string) { super(message); }
}
class FakeProviderError extends Error {
  constructor(public code: string, message: string) { super(message); }
}
type PreviewInput = { projectId: string | null; mimeType: string; bytes: Uint8Array; signal: AbortSignal };
const MAX_FILE = 3 * 1024 * 1024;

function loadRoute() {
  const context = { tenantId: "session-tenant", actorUserId: "session-actor", companyId: "session-company" as string | null, roles: ["OWNER"] };
  const state = {
    signedIn: true, enabled: true, quota: true, chat: true, storage: true, logoutOnRead: false,
    session: context, intakeCompanyId: null as string | null, afterRead: null as (() => void) | null,
    blockedSite: false,
    resume: [] as Array<string | null>, error: null as Error | null,
    calls: [] as Array<{ input: PreviewInput; context: unknown }>,
    capabilityCalls: 0, rateCalls: [] as unknown[],
  };
  const dependencies: Record<string, unknown> = {
    "@bloqer/ai": {
      AiProviderError: FakeProviderError,
      SUPPLIER_INVOICE_PREVIEW_MAX_BYTES: MAX_FILE,
      userFacingAiProviderErrorMessage: () => "No se pudo completar la lectura.",
    },
    "@bloqer/ai/env": { isBloqerAiEnabled: () => state.chat },
    "@bloqer/config": { isStorageConfigured: () => state.storage },
    "@bloqer/services": {
      ServiceError: FakeServiceError,
      documentIntakeSession: async (_id: string, session: typeof context) => ({
        ctx: { ...session, companyId: state.intakeCompanyId ?? session.companyId }, destination: null,
      }),
      readInvoiceCaptureScope: (scope: string | null) => scope && JSON.parse(scope),
      supplierInvoiceCaptureContext: (ctx: typeof context, scope: typeof context & { projectId: string | null } | null, projectId: string | null) => {
        if (state.blockedSite) throw new FakeServiceError("FORBIDDEN", "Sin acceso");
        if (scope?.companyId !== ctx.companyId || scope?.projectId !== projectId) throw new FakeServiceError("CONFLICT", "Cambió la empresa");
        return ctx;
      },
      invoiceChatContext: (expected: typeof context) => {
        if (expected.companyId !== context.companyId) throw new FakeServiceError("FORBIDDEN", "Sin acceso");
        return context;
      },
      sealInvoiceChatReading: (_scope: unknown, _preview: unknown, _bytes: Uint8Array, _ctx: unknown, id: string | null) => {
        state.resume.push(id);
        return { reading: null, preview: { canApply: false } };
      },
      supplierInvoiceDocumentPreviewAvailable: () => { state.capabilityCalls += 1; return state.enabled; },
      previewSupplierInvoiceDocument: async (input: PreviewInput, ctx: unknown) => {
        if (!state.quota) throw { code: "AI_QUOTA_EXCEEDED", retryAfterSec: 7 }; state.calls.push({ input, context: ctx });
        if (state.error) throw state.error;
        if (state.logoutOnRead) state.signedIn = false;
        state.afterRead?.();
        return { canApply: false, blockingReasons: ["Fixture"], warnings: [] };
      },
    },
    "@/lib/tenant-service-context": { buildTenantServiceContext: async () => state.signedIn ? state.session : null },
    "@/lib/ai-request-origin": { isSameOriginAiRequest },
    "@/lib/ai-rate-limit": { aiQuotaErrorResponse },
  };
  const code = ts.transpileModule(readFileSync(new URL("../../../app/api/ai/supplier-invoice-preview/route.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  runInNewContext(code, {
    exports, Response, Request, File, FormData, URL, Buffer, Uint8Array,
    require(name: string) {
      assert.ok(Object.hasOwn(dependencies, name), `Unexpected dependency ${name}`);
      return dependencies[name];
    },
  });
  return { state, context, ...exports as { GET: () => Promise<Response>; POST: (req: Request) => Promise<Response> } };
}

function formRequest(options: { projectId?: string; origin?: string; extra?: string; duplicateFile?: boolean; mimeType?: string } = {}) {
  const form = new FormData();
  const file = new File(["%PDF-1.4\nSYNTHETIC TEST ONLY\n%%EOF"], "fixture.pdf", { type: options.mimeType ?? "application/pdf" });
  form.append("file", file);
  if (options.duplicateFile) form.append("file", file);
  if (options.projectId !== undefined) form.append("projectId", options.projectId);
  if (options.extra) form.append(options.extra, "untrusted");
  return new Request("https://bloqer.test/api/ai/supplier-invoice-preview", {
    method: "POST", body: form, headers: { Origin: options.origin ?? "https://bloqer.test",
      "x-bloqer-invoice-scope": JSON.stringify({ tenantId: "session-tenant", actorUserId: "session-actor",
        activeCompanyId: "session-company", companyId: "session-company", projectId: options.projectId || null }) },
  });
}

describe("supplier invoice preview HTTP boundary (mocked dependencies)", () => {
  it("requires authentication for GET and POST without consulting capabilities or preview", async () => {
    const route = loadRoute();
    route.state.signedIn = false;
    assert.equal((await route.GET()).status, 401);
    assert.equal((await route.POST(formRequest())).status, 401);
    assert.equal(route.state.capabilityCalls, 0);
    assert.equal(route.state.calls.length, 0);
  });

  it("returns a noncached capability only and blocks disabled POST before parsing", async () => {
    const route = loadRoute();
    route.state.enabled = false;
    const response = await route.GET();
    assert.deepEqual(await response.json(), { enabled: false });
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal((await route.POST(formRequest())).status, 503);
    assert.equal(route.state.calls.length, 0);
    assert.equal(route.state.rateCalls.length, 0);
  });

  it("rejects foreign origins and cross-site requests before any provider capability check", async () => {
    const route = loadRoute();
    assert.equal((await route.POST(formRequest({ origin: "https://evil.test" }))).status, 403);
    const request = formRequest();
    request.headers.set("sec-fetch-site", "cross-site");
    assert.equal((await route.POST(request)).status, 403);
    assert.equal(route.state.capabilityCalls, 0);
    assert.equal(route.state.calls.length, 0);
  });

  it("rejects a stale or missing capture before sending a direct invoice to the provider", async () => {
    const route = loadRoute();
    for (const scope of [null, { companyId: "other", projectId: null }, { companyId: "session-company", projectId: "other" }]) {
      const request = formRequest();
      if (scope) request.headers.set("x-bloqer-invoice-scope", JSON.stringify({ ...route.context, activeCompanyId: route.context.companyId, ...scope }));
      else request.headers.delete("x-bloqer-invoice-scope");
      assert.equal((await route.POST(request)).status, 409);
    }
    assert.equal(route.state.calls.length, 0);
  });

  it("T33 rejects an intake from an earlier user, tenant, company or project before reading", async () => {
    const route = loadRoute();
    const projectId = "00000000-0000-4000-8000-000000000001";
    for (const patch of [null, { actorUserId: "other" }, { tenantId: "other" }, { companyId: "other" },
      { activeCompanyId: null }, { projectId: null }]) {
      const request = formRequest({ projectId, extra: "intakeId" });
      if (patch) request.headers.set("x-bloqer-invoice-scope", JSON.stringify({
        ...route.context, projectId, activeCompanyId: route.context.companyId, ...patch,
      }));
      else request.headers.delete("x-bloqer-invoice-scope");
      assert.equal((await route.POST(request)).status, 409);
    }
    assert.equal(route.state.calls.length, 0);
    assert.equal((await route.POST(formRequest({ projectId, extra: "intakeId" }))).status, 200);
  });

  it("T33 rechecks direct, intake and chat session identity after extraction", async () => {
    for (const source of ["direct", "intake", "chat"]) {
      const { state, context, POST } = loadRoute();
      for (const patch of [null, { actorUserId: "other" }, { tenantId: "other" }, { companyId: "other" }, { roles: ["VIEWER"] }]) {
        state.session = context;
        state.signedIn = true;
        state.afterRead = () => {
          if (patch) state.session = { ...context, ...patch };
          else state.signedIn = false;
        };
        const request = formRequest({ extra: source === "intake" ? "intakeId" : undefined });
        if (source === "chat") request.headers.set("x-bloqer-invoice-chat", "1");
        const response = await POST(request);
        assert.equal(response.status, 403);
        assert.equal(response.headers.get("Cache-Control"), "no-store");
        assert.deepEqual(Object.keys(await response.json()), ["error"]);
      }
      assert.equal(state.calls.length, 5);
      assert.equal(state.resume.length, 0);
    }
  });

  it("T33 blocks a revoked worksite and honors only the same effective WhatsApp company for a global user", async () => {
    const { state, context, POST } = loadRoute();
    const projectId = "00000000-0000-4000-8000-000000000001";
    state.afterRead = () => { state.blockedSite = true; };
    assert.equal((await POST(formRequest({ projectId }))).status, 403);
    state.blockedSite = false;
    state.session = { ...context, companyId: null };
    state.intakeCompanyId = context.companyId;
    const read = () => {
      const request = formRequest({ projectId, extra: "intakeId" });
      request.headers.set("x-bloqer-invoice-scope", JSON.stringify({ ...context, projectId, activeCompanyId: null }));
      return POST(request);
    };
    state.afterRead = null;
    assert.equal((await read()).status, 200);
    state.afterRead = () => { state.intakeCompanyId = "other"; };
    assert.equal((await read()).status, 409);
    assert.equal((await read()).status, 409);
    assert.equal(state.calls.length, 3);
  });

  it("chat pins its project and authorization before reading and never accepts an intake or a confirmation as input", async () => {
    const route = loadRoute();
    for (const extra of ["intakeId", "confirm", "actorUserId", undefined]) {
      const request = formRequest({ extra });
      request.headers.set("x-bloqer-invoice-chat", "1");
      if (!extra) request.headers.set("x-bloqer-invoice-scope", JSON.stringify({ companyId: "session-company", projectId: "other" }));
      assert.ok((await route.POST(request)).status >= 400);
    }
    assert.equal(route.state.calls.length, 0);
    const request = formRequest();
    request.headers.set("x-bloqer-invoice-chat", "1");
    assert.equal((await route.POST(request)).status, 200);
    assert.equal(route.state.calls.length, 1);
    assert.equal(Reflect.get(route.state.calls[0]!.input, "forChat"), true);
  });

  it("requires the chat and storage before reading and a live session before returning a recovered review", async () => {
    const route = loadRoute();
    const id = "40000000-0000-4000-8000-000000000100";
    const read = () => {
      const request = formRequest();
      request.headers.set("x-bloqer-invoice-chat", "1");
      request.headers.set("x-bloqer-resume-intake", id);
      return route.POST(request);
    };
    for (const capability of ["chat", "storage"] as const) {
      route.state[capability] = false;
      assert.equal((await read()).status, 403);
      route.state[capability] = true;
    }
    assert.equal(route.state.calls.length, 0);
    assert.equal((await read()).status, 200);
    assert.deepEqual(route.state.resume, [id]);
    assert.equal(Reflect.has(route.state.calls[0]!.input, "intakeId"), false);
    route.state.logoutOnRead = true;
    const response = await read();
    assert.equal(response.status, 403);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(route.state.resume, [id]);
  });

  it("shares the session tenant/user quota and returns Retry-After", async () => {
    const route = loadRoute();
    route.state.quota = false;
    const response = await route.POST(formRequest());
    assert.equal(response.status, 429);
    assert.equal(response.headers.get("retry-after"), "7");
    // Shared admission is asserted at the service boundary; HTTP preserves its rejection.
    assert.equal(route.state.calls.length, 0);
  });

  it("passes only file bytes, MIME and selected project with session context to the service", async () => {
    const route = loadRoute();
    for (const projectId of [undefined, "", "00000000-0000-0000-0000-000000000001"]) {
      const response = await route.POST(formRequest({ projectId }));
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("cache-control"), "no-store");
      const call = route.state.calls.at(-1)!;
      assert.equal(call.context, route.context);
      assert.equal(call.input.projectId, projectId || null);
      assert.equal(call.input.mimeType, "application/pdf");
      assert.match(Buffer.from(call.input.bytes).toString(), /SYNTHETIC TEST ONLY/);
      assert.deepEqual(Object.keys(call.input).sort(), ["bytes", "mimeType", "projectId", "signal"]);
    }
  });

  it("rejects unexpected fields, duplicate/missing files, nonmultipart and malformed bodies", async () => {
    const route = loadRoute();
    const missing = new Request("https://bloqer.test/api/ai/supplier-invoice-preview", { method: "POST", body: new FormData() });
    const plain = new Request("https://bloqer.test/api/ai/supplier-invoice-preview", { method: "POST", body: "plain" });
    const malformed = new Request("https://bloqer.test/api/ai/supplier-invoice-preview", { method: "POST", body: "invalid multipart", headers: { "Content-Type": "multipart/form-data; boundary=test" } });
    for (const request of [formRequest({ extra: "tenantId" }), formRequest({ duplicateFile: true }), missing, plain, malformed]) {
      assert.equal((await route.POST(request)).status, 400);
    }
    assert.equal(route.state.calls.length, 0);
  });

  it("bounds oversized bodies both with and without Content-Length before parsing", async () => {
    const route = loadRoute();
    for (const withLength of [false, true]) {
      const body = Buffer.alloc(MAX_FILE + 64 * 1024 + 1);
      const request = new Request("https://bloqer.test/api/ai/supplier-invoice-preview", {
        method: "POST", body, headers: { "Content-Type": "multipart/form-data; boundary=test", ...(withLength ? { "Content-Length": String(body.length) } : {}) },
      });
      assert.equal((await route.POST(request)).status, 400);
    }
    assert.equal(route.state.calls.length, 0);
  });

  it("maps service ACL/schema/MIME errors and never echoes provider/internal payloads", async () => {
    const route = loadRoute();
    for (const [code, status] of [["FORBIDDEN", 403], ["NOT_FOUND", 404], ["VALIDATION", 400]] as const) {
      route.state.error = new FakeServiceError(code, "No se puede leer este comprobante.");
      const response = await route.POST(formRequest({ mimeType: "text/html" }));
      assert.equal(response.status, status);
    }
    route.state.error = new FakeProviderError("BAD_REQUEST", "SECRET_PROVIDER_PAYLOAD");
    const providerResponse = await route.POST(formRequest());
    assert.equal(providerResponse.status, 502);
    assert.doesNotMatch(await providerResponse.text(), /SECRET_PROVIDER_PAYLOAD/);
    route.state.error = new Error("SECRET_INTERNAL_PAYLOAD");
    const internalResponse = await route.POST(formRequest());
    assert.equal(internalResponse.status, 500);
    assert.doesNotMatch(await internalResponse.text(), /SECRET_INTERNAL_PAYLOAD/);
  });
});
