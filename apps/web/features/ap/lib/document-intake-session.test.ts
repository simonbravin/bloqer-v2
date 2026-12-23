import assert from "node:assert/strict";
import { createHash, randomUUID, webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import type { ServiceContext, SupplierInvoiceCaptureScope } from "@bloqer/services";
import * as validators from "@bloqer/validators";

// Exercise the server actions and browser transport with an independent session per call.
function load<T>(path: string, dependencies: Record<string, unknown>, globals: Record<string, unknown> = {}): T {
  const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  runInNewContext(code, { exports, crypto: webcrypto, File, FormData, ...globals, require(name: string) {
    assert.ok(Object.hasOwn(dependencies, name), name);
    return dependencies[name];
  } });
  return exports as T;
}

const scope: SupplierInvoiceCaptureScope = {
  tenantId: randomUUID(), actorUserId: randomUUID(), activeCompanyId: "A", companyId: "A", projectId: randomUUID(),
};
const actionPath = "@/app/(app)/ingreso-documental/actions";
const source = { originalFileName: "a.pdf", sizeBytes: 4, mimeType: "application/pdf",
  sha256: createHash("sha256").update("demo").digest("hex") };
const file = new File(["demo"], source.originalFileName, { type: source.mimeType });
class ServiceError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

function setup() {
  const session: ServiceContext = { actorUserId: scope.actorUserId, tenantId: scope.tenantId, companyId: "A", roles: ["OWNER"] };
  const record = { id: randomUUID(), projectId: scope.projectId, review: "shared review", source: { ...source, verified: true } };
  const calls: string[] = [];
  const step = (name: string, ctx: ServiceContext, expectedProjectId: string | null) => {
    assert.equal(ctx.companyId, "A");
    assert.equal(ctx.actorUserId, session.actorUserId);
    assert.equal(ctx.tenantId, session.tenantId);
    if (expectedProjectId !== record.projectId) throw new ServiceError("NOT_FOUND", "Ingreso no encontrado");
    calls.push(name);
  };
  const services = {
    ServiceError,
    documentIntakeSession: async (_id: string, ctx: ServiceContext) => ({ ctx: { ...ctx, companyId: ctx.companyId ?? "A" } }),
    prepareDocumentIntake: async (input: { projectId: string | null }, ctx: ServiceContext) => {
      step("prepare", ctx, input.projectId);
      return record;
    },
    recoverDocumentIntake: async (_key: string, ctx: ServiceContext, projectId: string | null) => {
      step("recover", ctx, projectId);
      return record;
    },
    resumeDocumentIntakeUpload: async (_id: string, ctx: ServiceContext, _chat: unknown, projectId: string | null) => {
      step("resume", ctx, projectId);
      return { source, uploadUrl: "synthetic" };
    },
    confirmDocumentIntakeSource: async (_id: string, ctx: ServiceContext, _chat: unknown, projectId: string | null) => {
      step("confirm", ctx, projectId);
      return record;
    },
    getDocumentIntake: async (_id: string, ctx: ServiceContext, _chat: unknown, projectId: string | null) => {
      step("get", ctx, projectId);
      return record;
    },
    getDocumentDownloadUrl: async () => "synthetic",
    getIntakeParentInvoice: async () => { throw new ServiceError("NOT_FOUND", "Missing parent"); },
  };
  const actions = load<typeof import("../../../app/(app)/ingreso-documental/actions")>("../../../app/(app)/ingreso-documental/actions.ts", {
    "@bloqer/services": services, "next/cache": {}, "@/lib/revalidate-project-paths": {},
    "@/lib/tenant-service-context": { buildTenantServiceContext: async () => ({ ...session }) },
  });
  const client = (transfer?: unknown) => load<typeof import("./document-intake-client")>("./document-intake-client.ts",
    { [actionPath]: actions, "@bloqer/validators": validators }, { XMLHttpRequest: transfer });
  return { session, actions, record, client, calls, services };
}

test("T38 revoked private originals and missing intakes deny access, transport failures stay recoverable", async () => {
  const { services, actions, record } = setup();
  const originalSession = services.documentIntakeSession;
  services.documentIntakeSession = async () => { throw new ServiceError("NOT_FOUND", "Receipt unavailable"); };
  assert.equal((await actions.intakeOriginalAction(record.id, scope)).denied, true);
  assert.equal((await actions.getIntakeAction(record.id, scope)).denied, true);
  services.documentIntakeSession = originalSession;
  // The missing parent alone does not deny the intake. A concurrent revocation does.
  assert.equal((await actions.intakeNoteParentAction(record.id, randomUUID(), scope)).denied, false);
  services.getDocumentIntake = async () => { throw new ServiceError("NOT_FOUND", "Intake unavailable"); };
  assert.equal((await actions.intakeNoteParentAction(record.id, randomUUID(), scope)).denied, true);
  assert.equal((await actions.getIntakeAction(record.id, scope)).denied, true);
  services.getDocumentIntake = async () => { throw new Error("Network unavailable"); };
  const missing = await actions.getIntakeAction(record.id, scope);
  assert.equal(missing.denied, false);
  assert.equal(missing.uncertain, true);
});

test("T38 prepare, recover, resume, confirm and open the original fail closed across a workspace change", async () => {
  const { actions, record, calls } = setup();
  const key = randomUUID();
  for (const changed of [{ actorUserId: "other" }, { tenantId: "other" }, { activeCompanyId: null },
    { companyId: "B" }, { projectId: randomUUID() }, { projectId: null }]) {
    const wrong = { ...scope, ...changed };
    const responses = await Promise.all([
      actions.prepareIntakeAction({ idempotencyKey: key, projectId: scope.projectId }, wrong),
      actions.recoverIntakeAction(key, wrong),
      actions.resumeIntakeUploadAction(record.id, wrong),
      actions.confirmIntakeSourceAction(record.id, wrong),
      actions.getIntakeAction(record.id, wrong),
      actions.intakeOriginalAction(record.id, wrong),
    ]);
    assert.ok(responses.every(response => response.error && !response.uncertain && !response.data));
  }
  assert.deepEqual(calls, []);
});

test("T38 a new authorized collaborator may resume an existing intake in the same destination", async () => {
  const { actions, record, calls, session } = setup();
  const idempotencyKey = randomUUID();
  for (const projectId of [scope.projectId, null]) {
    const same = { ...scope, actorUserId: session.actorUserId, projectId };
    record.projectId = projectId;
    const prepared = await actions.prepareIntakeAction({ idempotencyKey, projectId }, same);
    assert.equal(prepared.data?.id, record.id);
    session.actorUserId = randomUUID();
    assert.ok((await actions.recoverIntakeAction(idempotencyKey, same)).denied);
    const collaborator = { ...same, actorUserId: session.actorUserId };
    const recovered = await actions.recoverIntakeAction(idempotencyKey, collaborator);
    assert.equal(recovered.data?.id, record.id);
    assert.deepEqual({ ...recovered.data }, { id: record.id, finalized: false, discarded: false, verified: true });
    assert.deepEqual(recovered.data, prepared.data);
    assert.ok((await actions.resumeIntakeUploadAction(record.id, collaborator)).data);
    assert.equal((await actions.confirmIntakeSourceAction(record.id, collaborator)).data?.id, record.id);
    assert.deepEqual(calls.splice(0), ["prepare", "recover", "resume", "confirm"]);
  }
});

test("T38 cancel an upload on unmount or refuse confirmation if the actor changes after a PUT", async () => {
  for (const unmount of [true, false]) {
    const { session, client, record, calls } = setup();
    const controller = new AbortController();
    const pending = Promise.withResolvers<void>();
    class Upload {
      upload = {};
      status = 200;
      onabort!: () => void;
      onload!: () => void;
      onloadend!: () => void;
      open() {}
      setRequestHeader() {}
      send() {
        pending.resolve();
        if (!unmount) {
          session.actorUserId = randomUUID();
          this.onload();
          this.onloadend();
        }
      }
      abort() { this.onabort(); this.onloadend(); }
    }
    const transfer = client(Upload).uploadIntakeFile(record.id, file, () => {}, scope, controller.signal);
    await pending.promise;
    if (unmount) controller.abort();
    await assert.rejects(transfer, unmount ? /interrumpió/ : /Cambió la sesión/);
    assert.deepEqual(calls, ["resume"]);
  }
});

test("T38 a personal receipt in a global session sends its authorized scope and keeps AI proposals private", async () => {
  const { session, client, actions, record } = setup();
  session.companyId = null;
  const personal = { ...scope, activeCompanyId: null };
  const api = load<typeof import("./document-intake-preview")>("./document-intake-preview.ts",
    { [actionPath]: actions, "./document-intake-client": client() }, {
      fetch: async (url: string, init: RequestInit) => {
        if (url === "synthetic") return new Response(file);
        assert.equal(url, "/api/ai/supplier-invoice-preview");
        assert.equal(new Headers(init.headers).get("x-bloqer-invoice-scope"), JSON.stringify(personal));
        assert.equal((init.body as FormData).get("projectId"), personal.projectId);
        return Response.json({ preview: { supplierName: "Synthetic supplier" } });
      },
    });
  for (const other of [{ ...personal, actorUserId: "other" }, scope, { ...personal, projectId: null }, personal]) {
    await api.readIntakeOriginal(record.id, 3, personal, new AbortController().signal);
    const proposal = api.takeIntakeProposal(record.id, 3, JSON.stringify(other));
    assert.equal(proposal?.supplierName ?? null, other === personal ? "Synthetic supplier" : null);
  }
});
