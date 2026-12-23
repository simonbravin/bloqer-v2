import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import * as React from "react";
import * as runtime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

function load<T>(name: string, imports: Record<string, unknown>): T {
  const source = readFileSync(new URL("./" + name, import.meta.url), "utf8");
  const js = ts.transpileModule(source, { fileName: name, compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } });
  const exports = {};
  runInNewContext(js.outputText, { exports, require(id: string) {
    assert.ok(Object.hasOwn(imports, id), id);
    return imports[id];
  } });
  return exports as T;
}

function panel() {
  const reauthentication = load("../auth/components/reauthenticate.tsx", {
    react: React, "react/jsx-runtime": runtime, "next-auth/react": {},
    "@/components/ui/button": { Button: "button" }, "@/components/ui/input": { Input: "input" },
  });
  return load<typeof import("./whatsapp-link-panel")>("whatsapp-link-panel.tsx", {
    react: React, "react/jsx-runtime": runtime, "next/link": { default: "a" }, "next/navigation": { useRouter: () => ({}) },
    "@/features/auth/components/reauthenticate": reauthentication,
    "lucide-react": { RefreshCw: "i", Smartphone: "i", ShieldCheck: "i" }, "@/components/ui/button": { Button: "button" },
    "@/components/ui/input": { Input: "input" }, "@/components/ui/label": { Label: "label" }, "./whatsapp-link-actions": {},
  });
}

const identity = { user: "user", tenant: "tenant", activeCompany: "company", email: "test@example.invalid" };
const now = new Date(2026, 11, 16).toISOString();
const pending = { id: "r", requestedAt: now, expiresAt: now, codeChecked: false, sameSession: true, suffix: "7306", status: "VERIFYING" as const };
const company = { invoiceIntake: false, name: "Synthetic", id: "company", connection: { id: "conn", companyId: "company", displayPhoneNumber: "+5490000" },
  link: { id: "l", suffix: "1842" }, pending };

test("the holder enters their code only in the initiating session and can block even with dispatch disabled", () => {
  const { MyWhatsAppLinks } = panel();
  const render = (item: React.ComponentProps<typeof MyWhatsAppLinks>["data"]["companies"][number], enabled = true) =>
    renderToStaticMarkup(React.createElement(MyWhatsAppLinks, { identity, data: { fresh: true, enabled, companies: [item] } }));
  const verify = render(company);
  assert.doesNotMatch(verify, /Revisar en Ingreso documental/);
  assert.match(render({ ...company, invoiceIntake: true, pending: null }), /Revisar en Ingreso documental/);
  assert.match(verify, /Verificar código/);
  assert.match(verify, /1842/);
  assert.match(verify, /7306/);
  assert.doesNotMatch(verify, /Aprobar/);
  const stale = render({ ...company, pending: { ...pending, sameSession: false } });
  assert.doesNotMatch(stale, /Verificar código/);
  assert.match(stale, /Cancelar solicitud/);
  const awaiting = render({ ...company, pending: { ...pending, status: "PENDING_APPROVAL" } });
  assert.match(awaiting, /Pendiente de aprobación/);
  assert.doesNotMatch(awaiting, /Verificar código/);
  const disabled = render({ ...company, pending: null }, false);
  assert.match(disabled, /Bloquear ahora/);
  assert.doesNotMatch(disabled, /Solicitar cambio/);
});

test("an administrator can see the masked change, but cannot edit the phone or enter the OTP", () => {
  const { WhatsAppLinkInbox } = panel();
  const view = (fresh: boolean) => renderToStaticMarkup(React.createElement(WhatsAppLinkInbox, {
    identity, companyId: "company", data: { fresh, enabled: true, active: [],
      pending: [{ ...pending, status: "PENDING_APPROVAL", previous: "1842", verifiedAt: now, name: "Test holder" }] },
  }));
  assert.match(view(true), /1842.*7306/);
  assert.match(view(true), /Aprobar/);
  assert.match(view(true), /Rechazar/);
  assert.doesNotMatch(view(true), /type="tel"|one-time-code/);
  assert.match(view(false), /Verificar mi identidad/);
  assert.match(view(false), /disabled=""[^>]*>Aprobar/);
});

test("a changed browser account, tenant or active company cannot decide a pending request from another tab", async () => {
  let calls = 0;
  const actions = load<typeof import("./whatsapp-link-actions")>("whatsapp-link-actions.ts", {
    "next/cache": { revalidatePath: () => {} }, "next/headers": { headers: async () => new Headers() },
    "@/lib/auth": { getCurrentUser: async () => ({ session: { user: { id: "user", loginInstance: "auth-instance" } },
      tenantCtx: { tenantId: "tenant", companyId: "company", roles: ["ADMIN"] } }) },
    "@bloqer/services": { ServiceError: Error, decideWhatsAppLink: async (input: Record<string, unknown>, ctx: Record<string, unknown>) => {
      assert.equal(ctx.actorUserId, "user");
      assert.equal(ctx.loginInstance, "auth-instance");
      assert.deepEqual(Object.keys(input).sort(), ["approve", "companyId", "requestId"]);
      calls++;
    } },
  });
  const form = new FormData();
  for (const [name, value] of Object.entries({ ...identity, companyId: "company", operation: "approve", requestId: "r",
    actorUserId: "forged", loginInstance: "forged", phoneNumber: "forged" })) form.set(name, value);
  for (const key of ["user", "tenant", "activeCompany"] as const) {
    form.set(key, "stale");
    assert.ok((await actions.whatsappLinkAction(form)).error);
    form.set(key, identity[key]);
  }
  assert.equal(calls, 0);
  assert.ok((await actions.whatsappLinkAction(form)).message);
  assert.equal(calls, 1);
});
