import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as validators from "@bloqer/validators";
import * as paymentAttempt from "../../ap/lib/payment-attempt";

type Result = { ok?: true; id?: string; error?: string; currentBalance?: string; verify?: boolean };
function load(path: string, dependencies: Record<string, unknown>) {
  const compiled = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const exports = {};
  runInNewContext(compiled, { exports, require(name: string) {
    assert.ok(Object.hasOwn(dependencies, name), `Unexpected dependency ${name}`);
    return dependencies[name];
  } });
  return exports as Record<string, (...args: unknown[]) => Promise<Result>>;
}
class ServiceError extends Error { constructor(readonly code: string, message: string) { super(message); } }
class PayableBalanceChangedError extends ServiceError {
  constructor(readonly currentBalance: string) { super("CONFLICT", "Cambió el saldo"); }
}
const ids = { project: "11111111-1111-4111-8111-111111111111", obligation: "22222222-2222-4222-8222-222222222222", movement: "33333333-3333-4333-8333-333333333333", account: "44444444-4444-4444-8444-444444444444" };
function environment(services: Record<string, unknown>) {
  const invalidated: { path: string; type?: string }[] = [];
  const ctx = { actorUserId: "actor", tenantId: "tenant", companyId: "company", roles: ["OWNER"] };
  const dependencies: Record<string, unknown> = {
    "@bloqer/services": { ServiceError, PayableBalanceChangedError, ...services }, "@bloqer/validators": validators,
    "@/features/ap/lib/payment-attempt": paymentAttempt,
    "@/lib/auth": { getCurrentUser: async () => ({ session: { user: { id: "actor" } }, tenantCtx: ctx }) },
    "next/navigation": { redirect: (path: string) => { throw new Error(`REDIRECT:${path}`); } },
    "next/cache": { revalidatePath: (path: string, type?: string) => invalidated.push({ path, type }) },
  };
  dependencies["@/lib/revalidate-project-paths"] = load("../../../lib/revalidate-project-paths.ts", dependencies);
  return { dependencies, invalidated, ctx };
}

for (const domain of ["ar", "ap"] as const) {
  test(`project ${domain} cash cancellation forwards its reason and invalidates all dependent details without post-commit reads`, async () => {
    const calls: unknown[][] = [];
    const service = domain === "ar" ? "cancelCollection" : "cancelPayment";
    const env = environment({ [service]: async (...args: unknown[]) => { calls.push(args); return { projectId: ids.project }; } });
    const actions = load(domain === "ar" ? "../../../app/(app)/proyectos/[id]/cobranzas/actions.ts" : "../../../app/(app)/proyectos/[id]/cuentas-por-pagar/actions.ts", env.dependencies);
    const result = await actions[`${service}Action`]!(ids.movement, ids.project, "Duplicado");
    assert.equal(result.ok, true); assert.equal(calls.length, 1);
    assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), [ids.movement, env.ctx, ids.project, "Duplicado"]);
    for (const path of [`/proyectos/${ids.project}`, "/finanzas", "/tesoreria", "/contabilidad", "/reportes"]) {
      assert.ok(env.invalidated.some((entry) => entry.path === path && entry.type === "layout"), `Missing ${path}`);
    }
    assert.ok(!env.invalidated.some((entry) => entry.path === "/proyectos" || entry.path === "/"));
  });
}

for (const relationship of ["correct", "different-parent", "project-collection", "read-denied"] as const) {
  test(`corporate collection cancellation validates source/parent before mutation: ${relationship}`, async () => {
    const events: string[] = [];
    let committed = false;
    const env = environment({
      assertCompanyReceivableMutable: async () => { assert.equal(committed, false); events.push("parent"); if (relationship === "read-denied") throw new ServiceError("FORBIDDEN", "Denied"); },
      getCollectionById: async () => { assert.equal(committed, false); events.push("collection"); return { receivableId: relationship === "different-parent" ? "other" : ids.obligation, projectId: relationship === "project-collection" ? ids.project : null }; },
      cancelCollection: async (...args: unknown[]) => { committed = true; events.push("cancel"); assert.equal(args[3], "Duplicado"); },
    });
    const actions = load("../../../app/(app)/finanzas/cuentas-por-cobrar/actions.ts", env.dependencies);
    const result = await actions.cancelCompanyCollectionAction!(ids.obligation, ids.movement, "Duplicado");
    if (relationship === "correct") {
      assert.equal(result.ok, true); assert.deepEqual(events, ["parent", "collection", "cancel"]);
      assert.ok(env.invalidated.some((entry) => entry.path === "/finanzas" && entry.type === "layout"));
    } else { assert.ok(result.error); assert.equal(committed, false); assert.deepEqual(env.invalidated, []); }
  });
}

test("company payment action rejects a project source before creating cash", async () => {
  let writes = 0;
  const env = environment({ getCompanyPayableById: async () => { throw new ServiceError("FORBIDDEN", "Company only"); }, createPayment: async () => { writes++; } });
  const actions = load("../../../app/(app)/finanzas/cuentas-por-pagar/actions.ts", env.dependencies);
  const result = await actions.createCompanyPaymentAction!({ payableId: ids.obligation, reviewedBalance: "100", accountId: ids.account, paymentDate: "2026-11-05", payFullBalance: true, idempotencyKey: ids.movement },
    { ...env.ctx, activeCompanyId: env.ctx.companyId, projectId: null, payableId: ids.obligation });
  assert.equal(result.error, "Company only"); assert.equal(writes, 0); assert.deepEqual(env.invalidated, []);
});

for (const projectId of [null, ids.project]) {
  test(`T27 only a verified change of balance can trigger a fresh review (project=${!!projectId})`, async () => {
    let calls = 0;
    const getPayable = async () => ({ companyId: "company", projectId });
    const env = environment({ getCompanyPayableById: getPayable, getPayableById: getPayable,
      createPayment: async (input: { reviewedBalance: string }) => {
        calls++;
        assert.equal(input.reviewedBalance, "60.00");
        if (calls === 1) throw new PayableBalanceChangedError("100.00");
        throw new ServiceError("CONFLICT", "Otro intento");
      } });
    const actions = load(projectId ? "../../../app/(app)/proyectos/[id]/cuentas-por-pagar/actions.ts" : "../../../app/(app)/finanzas/cuentas-por-pagar/actions.ts", env.dependencies);
    const scope = { ...env.ctx, activeCompanyId: env.ctx.companyId, projectId, payableId: ids.obligation };
    const pay = (reviewedBalance?: string) => {
      const payload = { payableId: ids.obligation, reviewedBalance, accountId: ids.account, paymentDate: "2026-12-17",
        payFullBalance: true, idempotencyKey: ids.movement };
      return projectId ? actions.createPaymentAction!(projectId, payload, scope) : actions.createCompanyPaymentAction!(payload, scope);
    };
    assert.ok((await pay()).error);
    assert.equal(calls, 0);
    const changed = await pay("60");
    assert.equal(changed.currentBalance, "100.00");
    assert.equal(changed.verify, undefined);
    const uncertain = await pay("60");
    assert.equal(uncertain.currentBalance, undefined);
    assert.equal(uncertain.verify, true);
    assert.equal(calls, 2);
    assert.deepEqual(env.invalidated, []);
  });

  test(`T06 payment retry checks the active user, company, project and payable before writing (project=${!!projectId})`, async () => {
    let writes = 0, companyId = "company";
    const getPayable = async () => ({ companyId, projectId });
    const env = environment({ getCompanyPayableById: getPayable, getPayableById: getPayable, createPayment: async () => {
      writes++; return { id: "confirmed", projectId };
    } });
    const actions = load(projectId ? "../../../app/(app)/proyectos/[id]/cuentas-por-pagar/actions.ts" : "../../../app/(app)/finanzas/cuentas-por-pagar/actions.ts", env.dependencies);
    const payload = { payableId: ids.obligation, reviewedBalance: "100", accountId: ids.account, paymentDate: "2026-12-17", payFullBalance: true, idempotencyKey: ids.movement };
    const scope = { ...env.ctx, activeCompanyId: env.ctx.companyId, projectId, payableId: ids.obligation };
    const pay = (expected: unknown) => projectId ? actions.createPaymentAction!(projectId, payload, expected) : actions.createCompanyPaymentAction!(payload, expected);
    for (const wrong of [undefined, {}, { actorUserId: "old" }, { tenantId: "other" }, { companyId: "other" }, { activeCompanyId: null },
      { payableId: ids.account }, { projectId: projectId ? null : ids.project }]) {
      const result = await pay(wrong && Object.keys(wrong).length ? { ...scope, ...wrong } : wrong);
      assert.ok(result.error);
    }
    companyId = "other";
    assert.ok((await pay(scope)).error);
    assert.equal(writes, 0);
    assert.deepEqual(env.invalidated, []);
    companyId = "company";
    assert.equal((await pay(scope)).id, "confirmed");
    assert.equal(writes, 1);
  });
}

test("T06 verifying a recovered payment only returns the actor's confirmed ID from that debt, without writing", async () => {
  let treasury = true, canPay = true, reads = 0;
  const row = { id: "payment", tenantId: "tenant", companyId: "company", projectId: ids.project, createdBy: "actor",
    payableId: ids.obligation, status: "CONFIRMED", idempotencyKey: ids.movement };
  let current = row;
  const env = environment({
    getTenantModuleGate: async () => ({ isEnabled: () => treasury }),
    canRegisterApPayment: () => canPay,
    listPaymentsByPayable: async () => { reads++; return [current]; },
  });
  const actions = load("../../../app/(app)/finanzas/cuentas-por-pagar/actions.ts", env.dependencies);
  const scope = { ...env.ctx, activeCompanyId: "company", projectId: ids.project, payableId: ids.obligation };
  const verify = () => actions.verifyPaymentAttemptAction!(ids.movement, scope);
  treasury = false;
  assert.equal(await verify(), null);
  treasury = true;
  canPay = false;
  assert.equal(await verify(), null);
  canPay = true;
  assert.equal(await actions.verifyPaymentAttemptAction!("malformed", scope), null);
  assert.equal(await actions.verifyPaymentAttemptAction!(ids.movement, { ...scope, actorUserId: "other" }), null);
  assert.equal(reads, 0);
  for (const change of [{ status: "CANCELLED" }, { tenantId: "other" }, { companyId: "other" }, { projectId: "other" },
    { payableId: "other" }, { createdBy: "other" }, { idempotencyKey: ids.project }]) {
    current = { ...row, ...change };
    assert.equal(await verify(), null);
  }
  current = row;
  assert.equal(await verify(), "payment");
  assert.deepEqual(env.invalidated, []);
});

test("overhead preview retains closed periods without recalculating them", async () => {
  const preview = { period: "2026-11", calculationBlocked: true };
  let status = "FROZEN";
  let reads = 0;
  const env = environment({
    getOverheadPeriodCloseStatus: async () => status,
    getAutoWeightOverheadPreviewForPeriod: async () => { reads += 1; return preview; },
  });
  const actions = load("../../../app/(app)/finanzas/gastos-generales/actions.ts", env.dependencies);
  const input = { companyId: ids.project, period: preview.period };

  const closed = await actions.fetchAutoWeightPreviewAction!(input);
  assert.equal(closed.ok, true);
  assert.equal((closed as Result & { preview: unknown }).preview, null);
  assert.equal(reads, 0);

  status = "OPEN";
  const opened = await actions.fetchAutoWeightPreviewAction!(input);
  assert.equal(opened.ok, true);
  assert.equal((opened as Result & { preview: unknown }).preview, preview);
  assert.equal(reads, 1);
});
