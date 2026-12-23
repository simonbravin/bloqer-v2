import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { notificationApprovalActionLabel } from "../../lib/notification-approval-action-label";
import { safeActionHref } from "../../lib/safe-action-href";

function load<T>(file: string, deps: Record<string, unknown>, globals: Record<string, unknown> = {}): T {
  const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  runInNewContext(code, { ...globals, exports, require(key: string) {
    if (key.startsWith("@/components/ui/")) return new Proxy({}, { get: (_, name) => String(name) });
    assert.ok(Object.hasOwn(deps, key), key);
    return deps[key];
  } });
  return exports as T;
}

const scope = JSON.stringify(["operator", "tenant", "company", ["PROCUREMENT", "VIEWER"]]);
const notice = {
  id: "n1", title: "Aviso privado", body: "Pago de prueba", status: "UNREAD",
  actionUrl: "/facturas/inicial", createdAt: "2026-12-17T10:00:00Z",
};
const snapshot = (actionUrl: string | null = notice.actionUrl) => ({
  unreadCount: 1, items: [{ ...notice, actionUrl }],
});
const settle = () => new Promise<void>(resolve => setImmediate(resolve));

test("P4 bell rejects a previous user, organization, company or role set before reading any notification", async () => {
  const current = { session: { user: { id: "operator" } },
    tenantCtx: { tenantId: "tenant", companyId: "company", roles: ["VIEWER", "PROCUREMENT"] } };
  let reads = 0;
  const { GET } = load<{ GET(request: Request): Promise<Response> }>("../../app/api/notifications/bell/route.ts", {
    "next/server": { NextResponse: Response },
    "@/lib/auth": { getCurrentUser: async () => current },
    "@bloqer/services": { getNotificationBellSnapshot: async () => { reads++; return snapshot(); }, notificationLeadBody: String },
  });
  const request = () => GET(new Request("https://bloqer.test/api/notifications/bell", {
    headers: { "x-bloqer-notification-scope": scope },
  }));
  assert.equal((await request()).status, 200);
  for (const change of [
    () => { current.session.user.id = "other"; },
    () => { current.session.user.id = "operator"; current.tenantCtx.tenantId = "elsewhere"; },
    () => { current.tenantCtx.tenantId = "tenant"; current.tenantCtx.companyId = "another"; },
    () => { current.tenantCtx.companyId = "company"; current.tenantCtx.roles = ["VIEWER"]; },
  ]) {
    change();
    const res = await request();
    assert.equal(res.status, 409);
    assert.doesNotMatch(await res.text(), /Aviso privado|facturas/);
  }
  assert.equal(reads, 1);
});

type Element = { type: string; props: Record<string, unknown> };
function elements(tree: unknown): Element[] {
  if (Array.isArray(tree)) return tree.flatMap(elements);
  if (!tree || typeof tree !== "object" || !("props" in tree)) return [];
  const node = tree as Element;
  return [node, ...elements(node.props.children)];
}

// Exercise the actual click, focus, logout and response handlers with controlled requests.
async function bell(mark: () => Promise<{ ok: boolean }> = async () => ({ ok: true })) {
  const window = new EventTarget();
  const document = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const slots: unknown[] = [], routes: string[] = [];
  const effects: (() => void | (() => void))[] = [];
  let index = 0, mounted = false;
  let broadcast: ((event: { data: string }) => void) | undefined;
  const requests: ((response: Response) => void)[] = [];
  const jsx = (type: string, props: Record<string, unknown>) => ({ type, props });
  const { NotificationBell } = load<{ NotificationBell(props: { identity: string }): Element }>("./notification-bell.tsx", {
    react: {
      useCallback: (fn: unknown) => fn,
      useEffect: (effect: () => void | (() => void)) => { if (!mounted) effects.push(effect); },
      useRef: (initial: unknown) => (slots[index++] ??= { current: initial }),
      useState: (initial: unknown) => {
        const i = index++;
        slots[i] ??= initial;
        return [slots[i], (value: unknown) => { slots[i] = value; }];
      },
    },
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "next/navigation": { useRouter: () => ({ push: (href: string) => routes.push(href) }) },
    "next/link": { default: "Link" }, "lucide-react": { Bell: "Bell" },
    "@/app/(app)/notificaciones/actions": { markNotificationReadAction: mark },
    "@/lib/jobsite-draft-session": { jobsiteLogoutChannel: "logout" },
    "@/lib/safe-action-href": { safeActionHref },
    "@/lib/notification-approval-action-label": { notificationApprovalActionLabel }, "@/lib/utils": { cn: () => "" },
  }, {
    window, document, setInterval: () => 1, clearInterval: () => {},
    BroadcastChannel: class {
      set onmessage(handler: (event: { data: string }) => void) { broadcast = handler; }
      close() { broadcast = undefined; }
    },
    fetch: (_url: string, init: RequestInit) => {
      assert.equal(new Headers(init.headers).get("x-bloqer-notification-scope"), scope);
      return new Promise<Response>(resolve => requests.push(resolve));
    },
  });
  const render = () => {
    index = 0;
    return NotificationBell({ identity: scope });
  };
  render();
  mounted = true;
  const cleanup = effects.map(effect => effect());
  requests.shift()!(Response.json(snapshot()));
  await settle();
  const display = () => JSON.stringify(render());
  assert.match(display(), /Aviso privado/);
  return {
    requests, routes, display,
    focus() { window.dispatchEvent(new Event("focus")); },
    logout() { broadcast?.({ data: "logout" }); },
    unmount() { for (const clear of cleanup) clear?.(); },
    select() {
      const item = elements(render()).find(node => node.type === "DropdownMenuItem" && JSON.stringify(node).includes(notice.title));
      assert.ok(item);
      (item.props.onSelect as (event: unknown) => void)({ preventDefault() {} });
    },
  };
}

test("bell route and menu distinguish the current approval status from the original OC notice", async () => {
  const ui = await bell();
  const order = { ...notice, title: "OC pendiente de aprobación", actionUrl: "/proyectos/obra/ordenes-compra/oc" };
  for (const approvalAction of [
    { canApprove: true, summary: "Pendiente de aprobación", actionLabel: "Revisar aprobación" },
    { canApprove: false, summary: "Orden aprobada", actionLabel: "Ver orden de compra" },
    { canApprove: false, summary: "La aprobación ya no está disponible para vos.", actionLabel: null },
  ]) {
    const { GET } = load<{ GET(request: Request): Promise<Response> }>("../../app/api/notifications/bell/route.ts", {
      "next/server": { NextResponse: Response },
      "@/lib/auth": { getCurrentUser: async () => ({ session: { user: { id: "operator" } },
        tenantCtx: { tenantId: "tenant", companyId: "company", roles: ["PROCUREMENT", "VIEWER"] } }) },
      "@bloqer/services": { notificationLeadBody: String, getNotificationBellSnapshot: async () => ({
        unreadCount: 2, items: [
          { ...order, approvalAction, actionUrl: approvalAction.actionLabel ? order.actionUrl : null },
          { ...notice, id: "n2" },
        ],
      }) },
    });
    const response = await GET(new Request("https://bloqer.test/api/notifications/bell", {
      headers: { "x-bloqer-notification-scope": scope },
    }));
    const { items } = await response.clone().json();
    assert.deepEqual(items[0].approvalAction, approvalAction);
    assert.equal(items[1].approvalAction, undefined);
    ui.focus();
    ui.requests.shift()!(response);
    await settle();
    const view = ui.display();
    assert.ok(view.includes("Estado actual: " + approvalAction.summary));
    assert.match(view, /Aviso recibido: /);
    assert.equal(view.includes("Revisar aprobación"), approvalAction.canApprove);
    assert.equal(view.includes("Ver orden de compra"), approvalAction.actionLabel === "Ver orden de compra");
  }
});

for (const status of [401, 403, 409]) {
  test(`P4 bell removes its badge, body and pending destination on GET ${status} even with a late response`, async () => {
    let finish!: (value: { ok: boolean }) => void;
    const ui = await bell(() => new Promise(resolve => { finish = resolve; }));
    ui.select();
    ui.focus();
    ui.focus();
    ui.requests[1]!(new Response(null, { status }));
    await settle();
    ui.requests[0]!(Response.json(snapshot()));
    finish({ ok: true });
    await settle();
    assert.doesNotMatch(ui.display(), /Aviso privado|Pago de prueba|sin leer/);
    assert.deepEqual(ui.routes, []);
  });
}

test("P4 a failed mark-read authorization never follows the previous link", async () => {
  for (const mark of [
    async () => ({ ok: false }),
    async () => { throw Object.assign(new Error("Denied"), { status: 403 }); },
  ]) {
    const ui = await bell(mark);
    ui.select();
    await settle();
    assert.doesNotMatch(ui.display(), /Aviso privado|sin leer/);
    assert.deepEqual(ui.routes, []);
  }
});

test("P4 a transport error marking read still opens the currently authorized destination", async () => {
  for (const actionUrl of ["/facturas/vigente", null]) {
    const ui = await bell(async () => { throw new TypeError("network error"); });
    ui.select();
    await settle();
    ui.requests.shift()!(Response.json(snapshot(actionUrl)));
    await settle();
    assert.deepEqual(ui.routes, [actionUrl ?? "/notificaciones#aviso-n1"]);
  }
});

test("P4 logout and remount invalidate an in-flight destination check", async () => {
  for (const exit of ["logout", "unmount"] as const) {
    const ui = await bell();
    ui.select();
    await settle();
    ui[exit]();
    ui.requests.shift()!(Response.json(snapshot()));
    await settle();
    if (exit === "logout") assert.doesNotMatch(ui.display(), /Aviso privado|sin leer/);
    assert.deepEqual(ui.routes, []);
  }
});
