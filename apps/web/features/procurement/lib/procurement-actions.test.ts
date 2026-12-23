import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { createPurchaseOrderFromQuoteLinesSchema, createPurchaseOrdersFromAwardsSchema, idempotencyKeySchema, procurementDocumentReview, procurementDocumentReviewSchema, purchaseOrderApprovalReviewSchema } from "@bloqer/validators";

const companyId = "00000000-0000-4000-8000-000000000001";
const projectId = "00000000-0000-4000-8000-000000000002";
const requestId = "00000000-0000-4000-8000-000000000003";
const orderId = "00000000-0000-4000-8000-000000000004";
const updatedAt = new Date("2026-12-15T12:00:00.123Z");
const requestReview = procurementDocumentReview({ id: requestId, projectId, companyId, updatedAt });
const orderReview = procurementDocumentReview({ id: orderId, projectId, companyId, updatedAt });
const draftActor = { tenantId: "tenant", actorUserId: "actor" };

type Action = (...args: unknown[]) => Promise<Record<string, unknown>>;
function load(file: string, dependencies: Record<string, unknown>): Record<string, Action> {
  const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const exports = {};
  runInNewContext(code, { exports, require(name: string) {
    assert.ok(Object.hasOwn(dependencies, name), `Unexpected dependency: ${name}`);
    return dependencies[name];
  } });
  return exports as Record<string, Action>;
}

function environment(options: { requestProject?: string; quoteIds?: string[]; denied?: boolean; invalid?: boolean } = {}) {
  const writes: { operation: string; args: unknown[] }[] = [];
  const invalidated: [string, string | undefined][] = [];
  class ServiceError extends Error { constructor(public code: string, message: string) { super(message); } }
  const cache = { revalidatePath: (path: string, kind?: string) => invalidated.push([path, kind]) };
  const shared = load("../../../lib/revalidate-project-paths.ts", { "next/cache": cache });
  const invalidation = load("./revalidate-procurement-paths.ts", { "next/cache": cache, "@/lib/revalidate-project-paths": shared });
  const services = new Proxy({ ServiceError }, { get(target, name: string) {
    if (name === "ServiceError") return target.ServiceError;
    if (name === "getPurchaseRequestById") return async (id: string) => {
      if (options.denied) throw new ServiceError("FORBIDDEN", "Sin acceso a la solicitud");
      return { id, companyId, updatedAt, projectId: options.requestProject ?? (id === requestId ? projectId : "project") };
    };
    if (name === "listProcurementQuotesForRequest") return async () => (options.quoteIds ?? ["quote"]).map((id) => ({ id }));
    if (name === "getPurchaseOrderById") return async (id: string) => ({ id, companyId, updatedAt, currency: "ARS", totalAmount: "20.00", projectId: id === orderId ? projectId : "project" });
    if (name === "getPurchaseReceiptById") return async () => ({ id: "receipt", projectId: "project", purchaseOrderId: "order" });
    return async (...args: unknown[]) => {
      writes.push({ operation: name, args });
      return { id: "created", purchaseOrderId: "order", purchaseOrderIds: ["order"] };
    };
  } });
  const schema = { safeParse: (data: unknown) => options.invalid
    ? { success: false, error: { issues: [{ message: "Datos inválidos" }] } }
    : { success: true, data } };
  const validators = new Proxy({ createPurchaseOrderFromQuoteLinesSchema, createPurchaseOrdersFromAwardsSchema, procurementDocumentReviewSchema, purchaseOrderApprovalReviewSchema }, {
    get: (target, key) => Reflect.get(target, key) ?? schema,
  });
  const dependencies = {
    "@bloqer/services": services,
    "@bloqer/config": { getPublicAppBaseUrl: () => "https://portal.example.invalid" },
    "@bloqer/validators": validators,
    "@/lib/format-money": { formatMoneyAmount: (amount: string) => amount },
    "@/lib/auth": { getCurrentUser: async () => ({ session: { user: { id: "actor" } }, tenantCtx: { tenantId: "tenant", companyId: "company", roles: ["OWNER"] } }) },
    "next/navigation": { redirect() { throw new Error("Redirect"); } },
    "next/cache": cache,
    "@/features/procurement/lib/revalidate-procurement-paths": invalidation,
    "@/lib/revalidate-project-paths": shared,
  };
  const requests = load("../../../app/(app)/proyectos/[id]/solicitudes-compra/actions.ts", dependencies);
  const orders = load("../../../app/(app)/proyectos/[id]/ordenes-compra/actions.ts", dependencies);
  return { requests, orders, writes, invalidated };
}

test("request creation rejects a different route project before writing or invalidating", async () => {
  const env = environment();
  const result = await env.requests.createPurchaseRequestAction("project", { projectId: "other" }, "company");
  assert.equal(typeof result.error, "string"); assert.equal(env.writes.length, 0); assert.equal(env.invalidated.length, 0);
});

test("request creation requires the company reviewed in the opened form", async () => {
  const env = environment();
  for (const company of [undefined, null, ""]) {
    const result = await env.requests.createPurchaseRequestAction("project", { projectId: "project" }, company);
    assert.ok(typeof result.error === "string");
    assert.match(result.error, /empresa/);
  }
  assert.equal(env.writes.length, 0);
  assert.equal(env.invalidated.length, 0);
  await env.requests.createPurchaseRequestAction("project", { projectId: "project", idempotencyKey: requestId }, "company", draftActor);
  assert.equal(env.writes[0]?.args[2], "company");
});

test("T02/T04 require the original account and a manual key before creating or recovering a draft", async () => {
  for (const [area, name] of [["orders", "createPurchaseOrderAction"], ["requests", "createPurchaseRequestAction"]] as const) {
    const env = environment();
    const create = env[area][name]!;
    const input = { projectId, idempotencyKey: requestId };
    for (const actor of [undefined, { ...draftActor, tenantId: "foreign" }, { ...draftActor, actorUserId: "other" }]) {
      assert.ok((await create(projectId, input, companyId, actor)).error);
    }
    assert.ok((await create(projectId, { projectId }, companyId, draftActor)).error);
    assert.ok((await create("other", input, companyId, draftActor)).error);
    assert.equal(env.writes.length, 0);
    assert.equal(env.invalidated.length, 0);
    await create(projectId, input, companyId, draftActor);
    assert.equal((env.writes[0]?.args[0] as typeof input).idempotencyKey, requestId);
    assert.equal(env.writes[0]?.args[2], companyId);
    assert.ok(env.invalidated.some(([path]) => path.endsWith("/created")));
  }
});

test("T02/T04 verifying a lost response only confirms a readable document of that actor and destination", async () => {
  const scope = { ...draftActor, companyId, projectId };
  class ServiceError extends Error {}
  let saved = { projectId, companyId, createdBy: "actor", tenantId: "tenant" };
  let denied = false;
  const lookup = async () => { if (denied) throw new ServiceError(); return saved; };
  const { verifyProcurementDraftAction: verify } = load("../procurement-draft-actions.ts", {
    "@bloqer/validators": { idempotencyKeySchema },
    "@bloqer/services": { ServiceError, getPurchaseOrderById: lookup, getPurchaseRequestById: lookup },
    "@/lib/auth": { getCurrentUser: async () => ({ session: { user: { id: "actor" } }, tenantCtx: { tenantId: "tenant", companyId, roles: ["OWNER"] } }) },
  });
  assert.ok(verify);
  for (const kind of ["order", "request"]) {
    assert.equal(await verify(kind, orderId, scope), true);
    assert.equal(await verify(kind, "invalid", scope), false);
    for (const field of ["actorUserId", "tenantId", "companyId", "projectId"]) {
      assert.equal(await verify(kind, orderId, { ...scope, [field]: "other" }), false);
    }
    for (const field of ["createdBy", "tenantId", "companyId", "projectId"]) {
      const original = saved;
      saved = { ...original, [field]: "other" };
      assert.equal(await verify(kind, orderId, scope), false);
      saved = original;
    }
    denied = true;
    assert.equal(await verify(kind, orderId, scope), false);
    denied = false;
  }
});

test("request lifecycle actions bind the route project before calling their mutation", async () => {
  for (const action of ["submitPurchaseRequestAction", "cancelPurchaseRequestAction"]) {
    const env = environment({ requestProject: "other" });
    const result = await env.requests[action]!(requestId, projectId, requestReview);
    assert.equal(typeof result.error, "string"); assert.equal(env.writes.length, 0);
  }
});

test("quote create, edit, delete and batch award bind the parent request to the route", async () => {
  const calls: [string, unknown[]][] = [
    ["createProcurementQuoteAction", ["project", { purchaseRequestId: "request" }]],
    ["updateProcurementQuoteAction", ["project", "quote", "request", {}]],
    ["deleteProcurementQuoteAction", ["quote", "project", "request"]],
    ["createPurchaseOrdersFromAwardsAction", ["project", { purchaseRequestId: "request", groups: [] }]],
    ["createSupplierQuoteLinkAction", ["project", "request", "supplier"]],
    ["revokeSupplierQuoteLinkAction", ["project", "request", "invitation"]],
    ["importSupplierQuoteLinkAction", ["project", "request", "invitation", {}, ""]],
  ];
  for (const [name, args] of calls) {
    const env = environment({ requestProject: "other" });
    const result = await env.requests[name]!(...args);
    assert.equal(typeof result.error, "string"); assert.equal(env.writes.length, 0); assert.equal(env.invalidated.length, 0);
  }
});

const awardGroup = { procurementQuoteId: orderId, awardRevision: "a".repeat(64), purchaseRequestLineIds: [requestId] };

test("T24 both award actions require the exact proposal and forward the displayed version unchanged", async () => {
  for (const shortcut of [true, false]) {
    const env = environment({ quoteIds: [orderId] });
    const send = (group: unknown) => shortcut
      ? env.requests.selectQuoteAndCreatePoAction(group, projectId, requestId)
      : env.requests.createPurchaseOrdersFromAwardsAction(projectId, { purchaseRequestId: requestId, groups: [group] });
    for (const invalid of [{ ...awardGroup, awardRevision: undefined }, { ...awardGroup, purchaseRequestLineIds: [] }]) {
      assert.equal((await send(invalid)).refreshOffer, true);
    }
    assert.equal(env.writes.length, 0);
    assert.equal(env.invalidated.length, 0);
    await send(awardGroup);
    assert.equal(env.writes.length, 1);
    assert.deepEqual(env.writes[0]?.args[shortcut ? 0 : 1], shortcut ? awardGroup : [awardGroup]);
  }
});

test("quick award rejects a quote that does not belong to the bound request", async () => {
  const env = environment({ quoteIds: ["another-quote"] });
  const result = await env.requests.selectQuoteAndCreatePoAction(awardGroup, projectId, requestId);
  assert.equal(result.error, "Cotización no encontrada"); assert.equal(env.writes.length, 0);
});

test("a denied parent request never reaches an award mutation", async () => {
  const env = environment({ denied: true });
  const result = await env.requests.selectQuoteAndCreatePoAction(awardGroup, projectId, requestId);
  assert.equal(result.error, "Sin acceso a la solicitud"); assert.equal(env.writes.length, 0);
});

test("successful request submission refreshes the real request and all coverage consumers", async () => {
  const env = environment(); const result = await env.requests.submitPurchaseRequestAction(requestId, projectId, requestReview);
  assert.equal(result.ok, true); assert.equal(env.writes[0]?.operation, "submitPurchaseRequest");
  for (const suffix of ["solicitudes-compra", "materiales", "mano-obra", "equipos", "compras", "pendientes", "cronograma"]) {
    assert.ok(env.invalidated.some(([path]) => path === `/proyectos/${projectId}/${suffix}`), suffix);
  }
  assert.ok(env.invalidated.some(([path]) => path.endsWith(`/solicitudes-compra/${requestId}`)));
});

test("receipt confirmation refreshes parent orders and affected procurement detail pages", async () => {
  const env = environment(); const result = await env.orders.confirmPurchaseReceiptAction("receipt", "project", "order", "2026-12-15T12:00:00.000Z");
  assert.equal(env.writes[0]?.args.at(-1), "2026-12-15T12:00:00.000Z");
  assert.ok(env.invalidated.some(([path, kind]) => path === "/inventario" && kind === "layout"));
  assert.equal(result.ok, true);
  assert.ok(env.invalidated.some(([path]) => path === "/proyectos/project/recepciones/receipt"));
  assert.ok(env.invalidated.some(([path, kind]) => path === "/proyectos/project/solicitudes-compra/[prId]" && kind === "page"));
  assert.ok(env.invalidated.some(([path, kind]) => path === "/proyectos/project/ordenes-compra/[poId]" && kind === "page"));
});

test("closing and reopening a PO refresh both project reports and multi-project procurement", async () => {
  for (const action of ["close", "reopen"]) {
    const env = environment();
    const result = await env.orders.changePurchaseOrderBalanceAction("project", action, { purchaseOrderId: "order" });
    assert.equal(result.error, undefined);
    for (const path of [
      "/reportes/compras-multi-obra",
      "/proyectos/project/reportes/proveedores",
      "/proyectos/project/reportes/compras-proveedores",
    ]) {
      assert.ok(env.invalidated.some(([target]) => target === path), `${action}: ${path}`);
    }
  }
});

test("invalid input does not perform writes or refresh unrelated paths", async () => {
  const env = environment({ invalid: true });
  assert.equal((await env.requests.createPurchaseRequestAction("project", {})).error, "Datos inválidos");
  assert.equal(env.writes.length, 0); assert.equal(env.invalidated.length, 0);
});

test("foreign-order confirmation forwards the explicit document FX through the canonical validator", async () => {
  const env = environment();
  const result = await env.orders.confirmPurchaseOrderAction(orderId, projectId, { fxRate: "1234.567890" }, orderReview);
  assert.equal(result.ok, true);
  assert.equal(env.writes[0]!.operation, "confirmPurchaseOrder");
  assert.equal((env.writes[0]!.args[2] as { fxRate: string }).fxRate, "1234.567890");
});

test("T19 validates each review, rejects different routes and forwards only the displayed revision", async () => {
  const approvalReview = { ...orderReview, willAutoConfirm: true };
  for (const [area, name, args, review] of [
    ["orders", "submitPurchaseOrderAction", [], approvalReview],
    ["orders", "approvePurchaseOrderAction", [], approvalReview],
    ["orders", "authorizeAndCommitPurchaseOrderAction", [], orderReview],
    ["orders", "confirmPurchaseOrderAction", [{}], orderReview],
    ["orders", "returnPurchaseOrderAction", ["Corregir"], orderReview],
    ["orders", "updatePurchaseOrderAction", [{}], orderReview],
    ["orders", "cancelPurchaseOrderAction", [], orderReview],
    ["requests", "submitPurchaseRequestAction", [], requestReview],
    ["requests", "updatePurchaseRequestAction", [{}], requestReview],
    ["requests", "returnPurchaseRequestAction", ["Corregir"], requestReview],
    ["requests", "cancelPurchaseRequestAction", [], requestReview],
  ] as const) {
    const env = environment();
    const act = env[area][name]!;
    for (const invalid of [
      undefined, null, { ...review, expectedUpdatedAt: "invalid" },
      { ...review, expectedUpdatedAt: "2026-12-15T12:00:00.122Z" },
      { ...review, projectId: orderId }, { ...review, companyId: projectId }, { ...review, id: companyId },
    ]) {
      const result = await act(review.id, projectId, ...args, invalid);
      assert.equal(typeof result.error, "string", name);
      if (name === "submitPurchaseOrderAction") assert.doesNotMatch(String(result.error), /20\.00/);
    }
    assert.ok((await act(review.id, companyId, ...args, review)).error, name);
    assert.equal(env.writes.length, 0, name);
    assert.equal(env.invalidated.length, 0, name);
    const result = await act(review.id, projectId, ...args, review);
    assert.equal(result.error, undefined, name);
    assert.equal(env.writes.length, 1, name);
    assert.deepEqual(env.writes[0]!.args.at(-1), review, name);
  }
});

test("receipt writes reject missing review, project or parent mismatches before changing any data", async () => {
  for (const name of ["updatePurchaseReceiptAction", "confirmPurchaseReceiptAction", "cancelPurchaseReceiptAction"]) {
    for (const [project, po, version] of [["project", "order", ""], ["other", "order", "v1"], ["project", "another", "v1"]]) {
      const env = environment();
      const result = await env.orders[name]!("receipt", project, po, ...(name.startsWith("update") ? [{}] : []), version);
      assert.equal(typeof result.error, "string");
      assert.equal(env.writes.length, 0);
      assert.equal(env.invalidated.length, 0);
    }
  }
});
