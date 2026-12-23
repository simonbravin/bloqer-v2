import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import * as React from "react";
import * as runtime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { procurementIntent, singleOrderNumber } from "./procurement-intent";

function load<T>(name: string, imports: Record<string, unknown>): T {
  const file = new URL(name, import.meta.url);
  const code = ts.transpileModule(readFileSync(file, "utf8"), { fileName: name, compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } });
  const exports = {};
  runInNewContext(code.outputText, { exports, require(id: string) {
    assert.ok(Object.hasOwn(imports, id), id);
    return imports[id];
  } });
  return exports as T;
}

test("T28 the layout removes only the SC action when Presupuestos is disabled", () => {
  type Actions = { request: boolean; receipt: boolean };
  const { AppLayout } = load<{ AppLayout: React.FC<{ user: { id: string }; tenantCtx: { roles: string[] }; moduleGateSnapshot: Record<string, boolean> }> }>(
    "../../../components/layout/app-layout.tsx", {
      "react/jsx-runtime": runtime,
      "@bloqer/config": { isStorageConfigured: () => false },
      "@bloqer/domain": { can: () => true },
      "@/lib/configuracion-subnav": { canReadConfigNav: () => false },
      "@bloqer/services": {
        canViewProjectDocuments: () => true,
        procurementCapabilities: (_roles: unknown, budgets = true) => ({ request: budgets, receipt: true }),
      },
      "./shell-layout": { ShellLayout: ({ children }: React.PropsWithChildren) => children },
      "./app-nav-column": { AppNavColumn: "aside" },
      "./header": { Header: "header" },
      "@/features/bloqer-ai/components/bloqer-ai-launcher": {
        BloqerAiLauncher: ({ procurement }: { procurement?: Actions }) =>
          [procurement?.request && "Solicitud", procurement?.receipt && "Recepción"].filter(Boolean).join(" "),
      },
    });
  const actions = (moduleGateSnapshot: Record<string, boolean>) => renderToStaticMarkup(React.createElement(AppLayout, {
    user: { id: "user" }, tenantCtx: { roles: ["OWNER"] }, moduleGateSnapshot,
  }));
  assert.equal(actions({}), "Solicitud Recepción");
  assert.equal(actions({ BUDGETS: false }), "Recepción");
  assert.equal(actions({ PROCUREMENT: false }), "");
  assert.equal(actions({ PROJECTS: false }), "");
});

test("explicit procurement intents open the correct editor, questions and confirmations do not", () => {
  for (const message of ["Armá una solicitud de compra de 10 bolsas", "Nueva SC", "Quiero crear una solicitud", "Preparame un pedido de materiales"]) {
    assert.equal(procurementIntent(message), "request");
  }
  for (const message of ["Recibí 2 m3 en la OC-0042", "Registrar recepción", "Cargame el remito", "Llegaron 4 de la OC 12"]) {
    assert.equal(procurementIntent(message), "receipt");
  }
  for (const message of ["¿Qué falta recibir de la OC-0042?", "sí", "Confirmar", "No hagas una solicitud",
      "¿Cómo registro una recepción?", "Aprobá la OC", "Cargá una factura", "Armá una SC y enviarla sin confirmar"]) {
    assert.equal(procurementIntent(message), null);
  }
  assert.equal(singleOrderNumber("OC-0042"), 42);
  assert.equal(singleOrderNumber("OC-2 y OC-3"), null);
  assert.equal(singleOrderNumber("12 bolsas"), null);
});

test("only permitted tabs are offered and the review shows exact scope, quantities and draft effects", () => {
  const ui = load<typeof import("../components/procurement-chat")>("../components/procurement-chat.tsx", {
    sonner: {},
    react: React, "react/jsx-runtime": runtime, "next/link": { default: "a" }, "lucide-react": { ClipboardList: "i", PackageCheck: "i" },
    "@/lib/format-money": {}, "@bloqer/utils": {}, "@/components/ui/button": { Button: "button" }, "@/components/ui/input": { Input: "input" },
    "@/components/ui/searchable-combobox": {}, "../lib/procurement-intent": {}, "../procurement-actions": {},
  });
  const tabs = renderToStaticMarkup(React.createElement(ui.ProcurementChat, {
    identity: "test", currentProjectId: "p", permissions: { request: true, receipt: false },
    start: { kind: "request", text: "" }, onDirty() {}, onNavigate() {}, onDeny() {},
  }));
  assert.match(tabs, /Solicitud/);
  assert.doesNotMatch(tabs, /Recepción|Confirmar y guardar/);
  const preview = { destination: { projectId: "p", companyId: "c", company: "Empresa A", project: "Obra Sur" },
    date: "2026-12-17", notes: "prueba", lines: [{ description: "Cemento", unit: "t", quantity: "1.25", item: "Material · Bases" }] };
  const request = renderToStaticMarkup(React.createElement(ui.ProcurementReview, { preview: { ...preview, kind: "request" } }));
  assert.match(request, /Empresa A · Obra Sur/);
  assert.match(request, /17\/12\/2026/);
  assert.match(request, /1,25 t/);
  assert.match(request, /envío a Compras queda pendiente/);
  const delivery = renderToStaticMarkup(React.createElement(ui.ProcurementReview, { preview: {
    ...preview, kind: "receipt", order: "OC-042 · Proveedor", warehouse: "Depósito central",
  } }));
  assert.match(delivery, /OC-042 · Proveedor/);
  assert.match(delivery, /Depósito central/);
  assert.match(delivery, /reserva estas cantidades/);
});

test("server actions refuse a stale identity or disabled feature and never persist a proposal", async () => {
  const ctx = { tenantId: "t", actorUserId: "u", companyId: "c", roles: ["OWNER"] };
  const identity = JSON.stringify(["u", "t", "c", ["OWNER"]]);
  let enabled = true, fail = false;
  const calls: string[] = [];
  class Denial extends Error { constructor(public code: string, message: string) { super(message); } }
  class DisabledBudget extends Denial {}
  let rejection: Denial | undefined;
  const actions = load<typeof import("../procurement-actions")>("../procurement-actions.ts", {
    "@bloqer/ai/env": { isProcurementChatEnabled: () => enabled },
    "@/lib/tenant-service-context": { buildTenantServiceContext: async () => ctx },
    "@/features/procurement/lib/revalidate-procurement-paths": { revalidateProcurementPaths: (site: string) => calls.push(site) },
    "@bloqer/services": { ServiceError: Denial, ProcurementBudgetsDisabledError: DisabledBudget, AiQuotaError: class extends Error {},
      reviewProcurementDraft: async () => { calls.push("preview"); return { token: "signed" }; },
      confirmProcurementDraft: async (input: { token: string; confirmed: boolean }, session: unknown) => {
        assert.equal(session, ctx);
        assert.equal(input.confirmed, true);
        assert.equal(input.token, "signed");
        if (rejection) throw rejection;
        calls.push("confirm");
        if (fail) throw new Error("synthetic lost response");
        return { projectId: "p" };
      } },
  });
  const confirm = { token: "signed", confirmed: true } as const;
  assert.ok((await actions.confirmProcurementAction("another", confirm)).denied);
  enabled = false;
  assert.ok((await actions.confirmProcurementAction(identity, confirm)).denied);
  enabled = true;
  await actions.reviewProcurementAction(identity, { kind: "request", companyId: "c", projectId: "p", lines: [], date: "2026-12-17", notes: "" });
  assert.deepEqual(calls, ["preview"]);
  rejection = new DisabledBudget("FORBIDDEN", "Presupuestos está desactivado.");
  const disabled = await actions.confirmProcurementAction(identity, confirm);
  assert.equal(disabled.denied, true);
  assert.equal(disabled.error, rejection.message);
  rejection = new Denial("FORBIDDEN", "Obra de otra empresa");
  const restricted = await actions.confirmProcurementAction(identity, confirm);
  assert.equal(restricted.denied, true);
  assert.equal(restricted.error, "No tenés acceso a esta operación en esta obra.");
  rejection = undefined;
  fail = true;
  assert.ok((await actions.confirmProcurementAction(identity, confirm)).uncertain);
  fail = false;
  await actions.confirmProcurementAction(identity, confirm);
  assert.deepEqual(calls, ["preview", "confirm", "confirm", "p"]);
});
