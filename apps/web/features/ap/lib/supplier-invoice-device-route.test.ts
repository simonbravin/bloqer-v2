import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import type { ServiceContext, SupplierInvoiceCaptureScope } from "@bloqer/services";

// Exercise the actual handler, parser, scope checks and cryptography. No application
// environment, database, network, browser, storage or model is used by this suite.
class ServiceError extends Error {
  constructor(public code: string) { super("PRIVATE_SERVICE_DETAIL"); }
}

function compile(path: string) {
  const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return (dependencies: Record<string, unknown>) => {
    const exports = {};
    runInNewContext(code, {
      exports, Request, Response, URL,
      require(name: string) {
        assert.ok(Object.hasOwn(dependencies, name), "Unexpected dependency " + name);
        return dependencies[name];
      },
    });
    return exports;
  };
}

const capture = compile("../../../../../packages/services/src/ap/supplier-invoice-capture.ts");
const route = compile("../../../app/api/documents/invoice-capture-key/route.ts");
const origin = "https://bloqer.test";
const original: SupplierInvoiceCaptureScope = {
  actorUserId: "user-a", tenantId: "tenant-a", companyId: "company-a", activeCompanyId: "company-a", projectId: "shared",
};

function setup() {
  const ctx: ServiceContext = { tenantId: original.tenantId, actorUserId: original.actorUserId, companyId: original.companyId, roles: ["OWNER"] };
  const state = { signedIn: true, active: true, module: true, secret: "SYNTHETIC_SECRET", secretReads: 0 };
  const services = capture({
    "../types": { ServiceError },
    "./ap-access": { canMutateApForScope: (roles: string[]) => roles.includes("OWNER") },
    "../company/company.service": { findActiveCompanyInTenant: async (id: string) => state.active ? id : null },
    "../tenant-modules/tenant-module-enforcement": { assertApTenantModule: async () => {
      if (!state.module) throw new ServiceError("FORBIDDEN");
    } },
    "../project/project-operational-guard": { assertProjectAllowsOperationalMutation: async (id: string) => {
      if (id === "foreign") throw new ServiceError("NOT_FOUND");
      return { companyId: id === "private" ? "company-a" : null };
    } },
  });
  const { GET } = route({
    "node:crypto": { createHmac },
    "@bloqer/services": { ...services, ServiceError },
    "@bloqer/config": { getPublicAppBaseUrl: () => origin, getAuthEnv: () => {
      state.secretReads++;
      if (!state.secret) throw new Error("PRIVATE_CONFIG_DETAIL");
      return { AUTH_SECRET: state.secret };
    } },
    "@/lib/tenant-service-context": { buildTenantServiceContext: async () => state.signedIn ? ctx : null },
  }) as { GET(req: Request): Promise<Response> };
  async function request(scope: unknown, extra: Record<string, string> = {}, host = origin) {
    const headers = new Headers(extra);
    if (scope !== undefined) headers.set("x-bloqer-invoice-scope", typeof scope === "string" ? scope : JSON.stringify(scope));
    const res = await GET(new Request(host + "/api/documents/invoice-capture-key", { headers }));
    assert.equal(res.headers.get("cache-control"), "private, no-store");
    assert.equal(res.headers.get("vary"), "Cookie");
    assert.equal(res.headers.get("cross-origin-resource-policy"), "same-origin");
    const data = await res.json();
    if (!res.ok) assert.deepEqual(Object.keys(data), ["error"]);
    assert.doesNotMatch(JSON.stringify(data), /PRIVATE_|SYNTHETIC_SECRET/);
    return { status: res.status, data };
  }
  return { ctx, state, request };
}

describe("invoice capture key", () => {
  it("rejects foreign origins, absent sessions and invalid headers before any key derivation", async () => {
    const { request, state } = setup();
    for (const site of ["cross-site", "same-site", "none"]) {
      assert.equal((await request(original, { "sec-fetch-site": site })).status, 403);
    }
    assert.equal((await request(original, { origin: "https://example.org" })).status, 403);
    for (const header of [undefined, "", "{", "x".repeat(2049), null, [], {}, { projectId: 42 }]) {
      assert.equal((await request(header)).status, 400);
    }
    state.signedIn = false;
    assert.equal((await request(original)).status, 401);
    assert.equal(state.secretReads, 0);
  });

  it("rechecks the session, company, worksite, AP permission and module gate on every request", async () => {
    const { ctx, state, request } = setup();
    assert.equal((await request(original)).status, 200);
    for (const changed of [{ tenantId: "other" }, { actorUserId: "other" }, { companyId: "other" }, { activeCompanyId: null }]) {
      assert.equal((await request({ ...original, ...changed })).status, 409);
    }
    assert.equal((await request({ ...original, projectId: "foreign" })).status, 403);
    state.active = false;
    assert.equal((await request(original)).status, 409);
    state.active = true;
    state.module = false;
    assert.equal((await request(original)).status, 403);
    state.module = true;
    ctx.roles = ["VIEWER"];
    assert.equal((await request(original)).status, 403);
    assert.equal(state.secretReads, 1);
  });

  it("keeps v1 stable after reopening, separates purpose and every access dimension and fails closed on rotation", async () => {
    const { ctx, state, request } = setup();
    const first = await request(original, { origin, "sec-fetch-site": "same-origin" }, "http://localhost:3101");
    assert.equal(first.status, 200);
    const digest = (purpose: string) => createHmac("sha256", state.secret).update(
      JSON.stringify(["bloqer/invoice-capture/v1", purpose, "tenant-a", "user-a", "company-a", "shared"]),
    );
    assert.deepEqual(first.data, { key: digest("key").digest("base64"), bucket: digest("bucket").digest("hex") });
    assert.deepEqual(await request(original), first);
    for (const change of [{ tenantId: "tenant-b" }, { actorUserId: "user-b" }, { companyId: "company-b", activeCompanyId: "company-b" },
      { projectId: "private" }, { projectId: null }]) {
      const next = { ...original, ...change };
      Object.assign(ctx, { tenantId: next.tenantId, actorUserId: next.actorUserId, companyId: next.companyId });
      const other = await request(next);
      assert.equal(other.status, 200);
      assert.notEqual(other.data.key, first.data.key);
      assert.notEqual(other.data.bucket, first.data.bucket);
    }
    state.secret = "ROTATED_SYNTHETIC_SECRET";
    const rotated = await request(original);
    assert.equal(rotated.status, 200);
    assert.notEqual(rotated.data.key, first.data.key);
    assert.notEqual(rotated.data.bucket, first.data.bucket);
    state.secret = "";
    assert.equal((await request(original)).status, 503);
  });

  it("a global selection recovers the same authorized private worksite but cannot substitute a company for a shared one", async () => {
    const { ctx, request } = setup();
    const selected = { ...original, projectId: "private" };
    const first = await request(selected);
    assert.equal(first.status, 200);
    ctx.companyId = null;
    assert.equal((await request(selected)).status, 409);
    assert.deepEqual(await request({ ...selected, activeCompanyId: null }), first);
    assert.equal((await request({ ...original, activeCompanyId: null })).status, 409);
    assert.equal((await request({ ...selected, activeCompanyId: null, companyId: "other" })).status, 409);
  });
});
