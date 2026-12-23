import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { markStagingCheck, resumeStagingChecks } from "../lib/whatsapp-invoice-cleanup";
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
  runInNewContext(js.outputText, { exports, Response, Uint8Array, require(id: string) {
    assert.ok(Object.hasOwn(imports, id), id);
    return imports[id];
  } });
  return exports as T;
}

test("T12/T13 reconnect checks only private markers in the current session scope without resubmitting a command", async t => {
  const values = new Map<string, string>();
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { localStorage: {
    get length() { return values.size; },
    key: (n: number) => [...values.keys()][n] ?? null,
    setItem: (k: string, v: string) => values.set(k, v),
    removeItem: (k: string) => values.delete(k),
  } } });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, "window", descriptor);
    else Reflect.deleteProperty(globalThis, "window");
  });
  markStagingCheck("me", "opaque", true);
  markStagingCheck("other", "foreign", true);
  await resumeStagingChecks("me", async () => { throw new Error("offline"); });
  assert.equal(values.size, 2);
  const checks: string[] = [];
  await resumeStagingChecks("me", async id => { checks.push(id); return { data: true }; });
  await resumeStagingChecks("me", async id => { checks.push(id); return { data: false }; });
  assert.deepEqual(checks, ["opaque"]);
  assert.equal(values.size, 1);
});

function inbox() {
  return load<typeof import("./whatsapp-invoice-inbox")>("whatsapp-invoice-inbox.tsx", {
    react: React, "react/jsx-runtime": runtime, "next/navigation": { useRouter: () => ({}) }, "next/link": { default: "a" },
    "lucide-react": { FileText: "i", ImageIcon: "i", MessageCircle: "i" }, "@/components/ui/button": { Button: "button" },
    "@/app/(app)/ingreso-documental/actions": {}, "../lib/whatsapp-invoice-cleanup": {},
  });
}

test("a received document requires an explicit destination and cannot create an invoice from the inbox", () => {
  const { WhatsAppInvoiceInbox } = inbox();
  const receipt = { id: "private", mimeType: "application/pdf", sizeBytes: 4200, receivedAt: "2026-12-16T12:00:00.000Z",
    intakeId: null, projectId: null, ready: false };
  const group = { companyName: "Empresa de prueba", choices: [{ projectId: "p", name: "Obra de prueba" }], receipts: [receipt] };
  const render = (groups: React.ComponentProps<typeof WhatsAppInvoiceInbox>["groups"]) =>
    renderToStaticMarkup(React.createElement(WhatsAppInvoiceInbox, { groups, filter: "pending", recoveryScope: "me" }));
  assert.equal(render([]), "");
  const html = render([group]);
  assert.match(html, /Empresa de prueba/);
  assert.match(html, /Elegí el destino/);
  assert.match(html, /<option value="p">Obra de prueba/);
  assert.match(html, /disabled=""[^>]*>Revisar/);
  assert.match(html, /href="\/api\/whatsapp\/invoices\/private"/);
  assert.doesNotMatch(html, /Sin obra|Crear borrador|Guardar revisión/);
  const assigned = { ...receipt, intakeId: "ingreso", projectId: "p" };
  const interrupted = render([{ ...group, receipts: [assigned] }]);
  assert.match(interrupted, /Retomar transferencia/);
  assert.doesNotMatch(interrupted, /<select|Descartar/);
  const ready = render([{ ...group, receipts: [{ ...assigned, ready: true }] }]);
  assert.match(ready, /href="\/ingreso-documental\/ingreso"/);
  assert.match(ready, /Continuar revisión/);
  assert.doesNotMatch(ready, /<select|\/api\/whatsapp/);
});

test("original preview takes identity only from the session, is uncached, and conceals denied reads", async () => {
  const ctx = { actorUserId: "user" };
  let signedIn = false, allowed = false, reads = 0;
  class Denied extends Error {}
  const { GET } = load<typeof import("../../../app/api/whatsapp/invoices/[receiptId]/route")>(
    "../../../app/api/whatsapp/invoices/[receiptId]/route.ts", {
      "@/lib/tenant-service-context": { buildTenantServiceContext: async () => signedIn ? ctx : null },
      "@bloqer/services": { ServiceError: Denied, readWhatsAppInvoiceOriginal: async (id: string, actor: unknown) => {
        reads++;
        assert.equal(id, "private");
        assert.equal(actor, ctx);
        if (!allowed) throw new Denied("private");
        return { bytes: new Uint8Array([1, 2]), mimeType: "image/jpeg" };
      } },
    });
  const read = () => GET(new Request("http://localhost/?companyId=other"), { params: Promise.resolve({ receiptId: "private" }) });
  assert.equal((await read()).status, 401);
  assert.equal(reads, 0);
  signedIn = true;
  const denied = await read();
  assert.equal(denied.status, 404);
  assert.equal(await denied.text(), "");
  allowed = true;
  const ok = await read();
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("Content-Type"), "image/jpeg");
  assert.equal(ok.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(ok.headers.get("Cache-Control"), "private, no-store");
  assert.equal((await ok.arrayBuffer()).byteLength, 2);
});
