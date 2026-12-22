import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { buildProjectWorkspaceNavSections } from "@bloqer/services/project-workspace-nav";
import { tenantGateFromSnapshot } from "@/features/projects/tenant-gate-from-snapshot";
import { isFieldImmersivePath } from "@/lib/field-immersive-routes";
import { fieldPendingEmptyObraCta } from "@/lib/field-pending-empty-cta";
import { isPendingInboxPath } from "@/lib/field-pending-path";
import { fieldQuickActionHref, listFieldQuickActions } from "@/lib/field-quick-actions";
import { buildGlobalNavSections } from "@/lib/global-workspace-nav";
import { pendingCountAriaLabel } from "@/lib/pending-count-badge";

type Element = { type: string; props: Record<string, unknown> };
const jsx = (type: string, props: Record<string, unknown>): Element => ({ type, props });

function descendants(tree: unknown, type: string): Element[] {
  if (Array.isArray(tree)) return tree.flatMap((node) => descendants(node, type));
  if (!tree || typeof tree !== "object" || !("props" in tree)) return [];
  const node = tree as Element;
  return [...(node.type === type ? [node] : []), ...descendants(node.props.children, type)];
}

function loadComponent<T>(filename: string, dependencies: Record<string, unknown>, globals: Record<string, unknown> = {}): T {
  const compiled = ts.transpileModule(readFileSync(new URL(filename, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  runInNewContext(compiled, {
    ...globals,
    exports,
    require: (name: string) => {
      if (name === "react/jsx-runtime") return { jsx, jsxs: jsx, Fragment: "fragment" };
      assert.ok(Object.hasOwn(dependencies, name), `Unmocked Field dependency: ${name}`);
      return dependencies[name];
    },
  });
  return exports as T;
}

const currentProject = "11111111-1111-4111-8111-111111111111";
const staleProject = "22222222-2222-4222-8222-222222222222";

function bottomNav(pathname: string, projectsEnabled = true, isMdUp = false, storageConfigured = true) {
  const pathProjectId = pathname.startsWith(`/proyectos/${currentProject}`) ? currentProject : null;
  const component = loadComponent<{ FieldBottomNav: (props: unknown) => unknown }>("./field-bottom-nav.tsx", {
    react: { useState: () => [null, () => {}], useRef: () => ({ current: null }), useEffect: () => {} },
    "next/link": { default: "link" },
    "next/navigation": { usePathname: () => pathname },
    "lucide-react": { ClipboardList: "icon", HardHat: "icon", Home: "icon", Menu: "icon", Plus: "icon" },
    "@/lib/utils": { cn: (...parts: unknown[]) => parts.filter(Boolean).join(" ") },
    "@/lib/field-immersive-routes": { isFieldImmersivePath },
    "@/lib/field-project-context": { useFieldProjectContext: () => ({ canViewProjects: projectsEnabled, pathProjectId, convenienceProjectId: staleProject }) },
    "@/lib/pending-count-badge": { pendingCountAriaLabel },
    "@/lib/pending-inbox-count-context": { usePendingInboxCount: () => ({ tenantCount: 6 }) },
    "@/lib/media-query": { MD_UP_QUERY: "(min-width: 768px)", useMediaQuery: () => isMdUp },
    "@/components/layout/sidebar-shell-context": { focusShellSidebarToggle: () => {} },
    "@/components/ui/pending-count-badge": { PendingCountBadge: "badge" },
    "./field-plus-sheet": { FieldPlusSheet: "plus-sheet" },
    "./field-more-sheet": { FieldMoreSheet: "more-sheet" },
  });
  return component.FieldBottomNav({ roles: ["OWNER"], moduleGateSnapshot: { PROJECTS: projectsEnabled }, storageConfigured });
}

test("Obra and Más cannot turn a stale saved UUID into project navigation from global pages", () => {
  const tree = bottomNav("/dashboard");
  const obra = descendants(tree, "link").find((node) => node.props["aria-label"] === "Obra");
  assert.equal(obra?.props.href, "/proyectos");
  assert.equal(descendants(tree, "more-sheet")[0]!.props.projectId, null);
});

function loadMoreSheet(signOutOfWorkspace: () => void) {
  const { FieldMoreSheet } = loadComponent<{ FieldMoreSheet: (props: unknown) => unknown }>("./field-more-sheet.tsx", {
    react: { useMemo: (fn: () => unknown) => fn() },
    "next/link": { default: "link" },
    "@bloqer/services/project-workspace-nav": { buildProjectWorkspaceNavSections },
    "@/lib/global-workspace-nav": { buildGlobalNavSections },
    "@/features/projects/tenant-gate-from-snapshot": { tenantGateFromSnapshot },
    "@/lib/sign-out-of-workspace": { signOutOfWorkspace },
    "@/lib/pending-count-badge": { pendingCountAriaLabel },
    "@/lib/field-pending-path": { isPendingInboxPath },
    "@/lib/pending-inbox-count-context": { usePendingInboxCount: () => ({ tenantCount: 6, projectCount: 2 }) },
    "@/components/ui/pending-count-badge": { PendingCountBadge: "badge" },
    "@/components/ui/sheet": {
      Sheet: "sheet", SheetContent: "sheet-content", SheetDescription: "description", SheetHeader: "header", SheetTitle: "title",
    },
  });
  return FieldMoreSheet;
}

test("Más closes the sheet and signs out through the shared workspace action", () => {
  const events: string[] = [];
  const FieldMoreSheet = loadMoreSheet(() => events.push("sign-out"));
  const sheet = FieldMoreSheet({
    open: true, roles: ["OWNER"], moduleGateSnapshot: {}, projectId: currentProject,
    onOpenChange: (open: boolean) => events.push(open ? "open" : "close"),
  });
  const button = descendants(sheet, "button").find((node) => node.props.children === "Cerrar sesión");
  assert.ok(button && typeof button.props.onClick === "function");
  assert.deepEqual(events, []);
  button.props.onClick();
  assert.deepEqual(events, ["close", "sign-out"]);
});

test("Más keeps its ordered field links, their project permissions and the distinct global inbox", () => {
  const FieldMoreSheet = loadMoreSheet(() => assert.fail("Rendering links must not sign out"));
  const props = { open: true, onOpenChange: () => {}, roles: ["OWNER"], moduleGateSnapshot: {}, projectId: currentProject };
  const links = descendants(FieldMoreSheet(props), "link");
  const base = `/proyectos/${currentProject}`;
  const expected = [
    ["", "Resumen"], ["/pendientes", "Pendientes"], ["/libro-obra", "Libro de obra"], ["/materiales", "Materiales"],
    ["/mano-obra", "Mano de obra"], ["/equipos", "Equipos"], ["/compras", "Tablero de compras"], ["/documentos", "Documentos"],
    ["/cronograma", "Cronograma"], ["/cuentas-por-pagar", "Cuentas por pagar"], ["/cuentas-por-cobrar", "Cuentas por cobrar"],
  ];
  const projectLinks = links.filter((node) => String(node.props.href).startsWith(base));
  assert.deepEqual(projectLinks.map((node) => [String(node.props.href).slice(base.length), descendants(node, "span")[0]?.props.children]), expected);
  assert.equal(links.find((node) => node.props.href === `${base}/pendientes`)?.props["aria-label"], "Pendientes, 2 pendientes");
  assert.equal(links.find((node) => node.props.href === "/pendientes")?.props["aria-label"], "Pendientes · todas las obras, 6 pendientes");

  const filtered = descendants(FieldMoreSheet({ ...props, moduleGateSnapshot: { PROCUREMENT: false, AP: false } }), "link");
  assert.deepEqual(filtered.filter((node) => String(node.props.href).startsWith(base)).map((node) => node.props.href),
    expected.filter(([suffix]) => suffix !== "/compras" && suffix !== "/cuentas-por-pagar").map(([suffix]) => base + suffix));
  const global = descendants(FieldMoreSheet({ ...props, projectId: null }), "link");
  assert.equal(global.some((node) => String(node.props.href).startsWith(base)), false);
  assert.equal(global.find((node) => node.props.href === "/pendientes")?.props["aria-label"], "Pendientes, 6 pendientes");
});

test("Obra marks the projects index active, retains the current route, and respects its module gate", () => {
  const index = descendants(bottomNav("/proyectos"), "link").find((node) => node.props["aria-label"] === "Obra");
  assert.equal(index?.props["aria-current"], "page");
  const scoped = descendants(bottomNav(`/proyectos/${currentProject}/libro-obra`), "link")
    .find((node) => node.props["aria-label"] === "Obra");
  assert.equal(scoped?.props.href, `/proyectos/${currentProject}`);
  assert.equal(descendants(bottomNav("/dashboard", false), "link").some((node) => node.props["aria-label"] === "Obra"), false);
});

test("Field overlays only mount below the tablet breakpoint", () => {
  const mobile = bottomNav("/dashboard");
  const tablet = bottomNav("/dashboard", true, true);
  for (const overlay of ["plus-sheet", "more-sheet"]) {
    assert.equal(descendants(mobile, overlay).length, 1);
    assert.equal(descendants(tablet, overlay).length, 0);
  }
});

test("the company inbox remains a separate destination while viewing a project's pending work", () => {
  const global = descendants(bottomNav("/pendientes"), "link").find((link) => link.props.href === "/pendientes");
  assert.equal(global?.props["aria-current"], "page");
  const scoped = descendants(bottomNav(`/proyectos/${currentProject}/pendientes`), "link");
  const companyInbox = scoped.find((link) => link.props.href === "/pendientes");
  assert.equal(companyInbox?.props["aria-current"], undefined);
  assert.equal(companyInbox?.props["aria-label"], "Pendientes · todas las obras, 6 pendientes");
  assert.equal(scoped.find((link) => link.props.href === `/proyectos/${currentProject}`)?.props["aria-current"], "location");
});

test("a specialist's filtered inbox shows the active filter and offers accessible destinations", () => {
  const { FieldPendingInbox } = loadComponent<{ FieldPendingInbox: (props: unknown) => unknown }>("./field-pending-inbox.tsx", {
    react: { useMemo: (fn: () => unknown) => fn(), useState: (value: unknown) => [value, () => {}] },
    "next/link": { default: "link" }, "next/navigation": { useRouter: () => ({}) },
    "@bloqer/services/field-pending-labels": { filterPendingView: (items: unknown[]) => items },
    "./field-pending-card": { FieldPendingCard: "pending-card" },
    "@/components/ui/button": { Button: "button" }, "@/components/ui/badge": { Badge: "badge" },
    "@/components/ui/input": { Input: "input" }, "@/lib/utils": { cn: () => "" },
    "@/features/reports/report-export-actions": { ReportExportActions: "export" },
    "@/lib/field-project-context": { useFieldProjectContext: () => ({ canViewProjects: false }) },
    "@/lib/field-pending-empty-cta": { fieldPendingEmptyObraCta },
  }, { URLSearchParams });
  const props = {
    list: { items: [], counts: { total: 0 }, queryMs: 1 },
    projectId: currentProject, projects: [],
  };
  const global = FieldPendingInbox(props);
  const select = descendants(global, "select").find((node) => node.props.value === currentProject);
  assert.ok(select);
  assert.equal(descendants(select, "option").find((node) => node.props.value === currentProject)?.props.children, "Obra seleccionada");
  for (const tree of [global, FieldPendingInbox({ ...props, lockProject: true })]) {
    const links = descendants(tree, "link");
    assert.equal(links.some((node) => node.props.href === "/proyectos" || node.props.href === `/proyectos/${currentProject}`), false);
    assert.ok(links.some((node) => node.props.href === "/notificaciones"));
  }
});

function mountRegistrar() {
  const state: unknown[] = [];
  let stateIndex = 0;
  let deps: unknown[] | undefined;
  let cleanup: (() => void) | void;
  let commitEffect: (() => void) | undefined;
  let pathProjectId: string | null = null;
  let open = true;
  const pushed: string[] = [];
  const saved: string[] = [];
  const requests: { respond(projects: unknown[]): void; fail(): void; signal: AbortSignal }[] = [];
  const component = loadComponent<{ FieldPlusSheet: (props: unknown) => unknown }>("./field-plus-sheet.tsx", {
    react: {
      useEffect(body: () => (() => void) | void, next: unknown[]) {
        if (deps && next.every((value, index) => value === deps?.[index])) return;
        commitEffect = () => { cleanup?.(); deps = next; cleanup = body(); };
      },
      useState(initial: unknown) {
        const index = stateIndex++;
        if (!(index in state)) state[index] = initial;
        return [state[index], (next: unknown) => { state[index] = typeof next === "function" ? next(state[index]) : next; }];
      },
    },
    "next/navigation": { useRouter: () => ({ push: (href: string) => pushed.push(href) }) },
    "@/components/ui/button": { Button: "button" },
    "@/components/ui/sheet": {
      Sheet: "sheet", SheetContent: "sheet-content", SheetDescription: "description", SheetHeader: "header", SheetTitle: "title",
    },
    "@/features/projects/tenant-gate-from-snapshot": { tenantGateFromSnapshot },
    "@/lib/field-project-context": { useFieldProjectContext: () => ({ pathProjectId }) },
    "@/lib/last-project-cookie": { writeLastProjectIdCookie: (id: string) => saved.push(id) },
    "@/lib/field-quick-actions": { fieldQuickActionHref, listFieldQuickActions },
    "./field-project-picker": { FieldProjectPickerSheet: "picker" },
  }, {
    AbortController,
    fetch: (url: string, options: RequestInit) => new Promise((resolve) => {
      assert.equal(url, "/api/field/projects");
      assert.equal(options.cache, "no-store");
      requests.push({
        signal: options.signal!,
        respond: (projects) => resolve({ ok: true, json: async () => ({ projects }) }),
        fail: () => resolve({ ok: false }),
      });
    }),
  });
  return {
    pushed,
    saved,
    requests,
    render(projectId: string | null, nextOpen = open, roles = ["OWNER"], moduleGateSnapshot = {}, storageConfigured = true) {
      pathProjectId = projectId;
      open = nextOpen;
      stateIndex = 0;
      commitEffect = undefined;
      const tree = component.FieldPlusSheet({
        open, onOpenChange: (value: boolean) => { open = value; },
        roles, moduleGateSnapshot, storageConfigured, convenienceProjectId: staleProject,
      });
      const buttons = descendants(tree, "button");
      const effect = commitEffect as (() => void) | undefined;
      effect?.();
      return {
        tree,
        button(label: string) { return buttons.find((node) => node.props.children === label); },
        click(label: string) {
          const button = buttons.find((node) => node.props.children === label);
          assert.ok(button, label);
          (button.props.onClick as () => void)();
        },
      };
    },
  };
}

const flushRegistration = () => new Promise<void>((resolve) => setImmediate(resolve));
const obraA = { id: currentProject, code: "A", name: "Obra norte" };
const obraB = { id: staleProject, code: "B", name: "Obra sur" };

function projectChoices(tree: unknown) {
  const picker = descendants(tree, "picker")[0]!;
  assert.equal(picker.props.open, true);
  const { FieldProjectPickerSheet } = loadComponent<{ FieldProjectPickerSheet: (props: unknown) => unknown }>("./field-project-picker.tsx", {
    "@/components/ui/button": { Button: "button" },
    "@/components/ui/sheet": { Sheet: "sheet", SheetContent: "content", SheetDescription: "description", SheetHeader: "header", SheetTitle: "title" },
  });
  const sheet = FieldProjectPickerSheet(picker.props);
  return {
    choices: descendants(sheet, "button"),
    cancel: () => (descendants(sheet, "sheet")[0]!.props.onOpenChange as (open: boolean) => void)(false),
  };
}

test("Field Home applies only the validated preference from the same visit", () => {
  let cookie: string | null = obraA.id;
  const changes: (string | null)[] = [];
  const { FieldHomeProjectPreference } = loadComponent<{
    FieldHomeProjectPreference: (value: { requested: string | null; resolved: string | null }) => unknown;
  }>("./mobile-field-home.tsx", {
    react: { useEffect: (effect: () => void) => effect() },
    "next/link": {}, "@/features/projects/components/project-status-badge": {},
    "@/components/ui/button": {}, "@/lib/format": {}, "@/lib/field-quick-actions": {},
    "@/lib/last-project-cookie": {
      readLastProjectIdFromDocument: () => cookie,
      clearLastProjectIdCookie: () => { changes.push(null); cookie = null; },
      writeLastProjectIdCookie: (id: string) => { changes.push(id); cookie = id; },
    },
  });
  FieldHomeProjectPreference({ requested: obraA.id, resolved: obraA.id });
  assert.deepEqual(changes, []);
  cookie = obraB.id;
  FieldHomeProjectPreference({ requested: obraA.id, resolved: null });
  assert.equal(cookie, obraB.id);
  FieldHomeProjectPreference({ requested: obraB.id, resolved: null });
  assert.equal(cookie, null);
  FieldHomeProjectPreference({ requested: null, resolved: obraA.id });
  assert.deepEqual(changes, [null, obraA.id]);
});

test("Registrar waits for authorization and keeps the latest work even if the previous response arrives late", async () => {
  const registrar = mountRegistrar();
  assert.equal(registrar.render(obraA.id).button("Nuevo parte"), undefined);
  assert.equal(registrar.render(obraB.id).button("Nuevo parte"), undefined);
  assert.equal(registrar.requests[0]!.signal.aborted, true);
  registrar.requests[1]!.respond([obraB]);
  await flushRegistration();
  registrar.requests[0]!.respond([obraA]);
  await flushRegistration();
  const current = registrar.render(obraB.id);
  assert.equal(descendants(current.tree, "description")[0]?.props.children, "B · Obra sur");
  current.click("Nuevo parte");
  assert.deepEqual(registrar.pushed, [`/proyectos/${obraB.id}/libro-obra/nuevo`]);

  registrar.render(obraB.id, false);
  assert.equal(registrar.render(obraB.id, true).button("Nuevo parte"), undefined);
  registrar.requests[2]!.fail();
  await flushRegistration();
  const failed = registrar.render(obraB.id);
  assert.equal(failed.button("Nuevo parte"), undefined);
  failed.click("Reintentar");
  registrar.render(obraB.id);
  registrar.requests[3]!.respond([obraA]);
  await flushRegistration();
  registrar.render(obraB.id).click("Nuevo parte");
  const { choices } = projectChoices(registrar.render(obraB.id).tree);
  assert.equal(choices.length, 1);
  (choices[0]!.props.onClick as () => void)();
  assert.equal(registrar.saved.at(-1), obraA.id);
  assert.deepEqual(registrar.pushed, [`/proyectos/${obraB.id}/libro-obra/nuevo`, `/proyectos/${obraA.id}/libro-obra/nuevo`]);
});

test("Registrar hides only the upload shortcut when storage is unavailable", async () => {
  for (const available of [false, true]) {
    const nav = bottomNav("/dashboard", true, false, available);
    const storage = descendants(nav, "plus-sheet")[0]!.props.storageConfigured;
    assert.equal(storage, available);
    const registrar = mountRegistrar();
    const show = () => registrar.render(null, true, ["OWNER"], {}, storage);
    show();
    registrar.requests[0]!.respond([obraB]);
    await flushRegistration();
    const menu = show();
    assert.equal(Boolean(menu.button("Subir documento/foto")), available);
    assert.ok(menu.button("Nuevo parte"));
    assert.ok(menu.button("Registrar consumo"));
    assert.ok(menu.button("Solicitud de compra"));
  }
});

test("Registrar can switch active works without Projects, saving the choice only on action", async () => {
  for (const path of [obraB.id, null]) {
    const registrar = mountRegistrar();
    const show = () => registrar.render(path, undefined, ["SITE_FOREMAN"], { PROJECTS: false });
    show();
    registrar.requests[0]!.respond([obraA, obraB]);
    await flushRegistration();
    show().click("Cambiar de obra");
    projectChoices(show().tree).cancel();
    assert.equal(descendants(show().tree, "description")[0]?.props.children, "B · Obra sur");
    show().click("Cambiar de obra");
    const { choices } = projectChoices(show().tree);
    assert.equal(choices.length, 2);
    (choices[0]!.props.onClick as () => void)();
    const menu = show();
    assert.equal(descendants(menu.tree, "description")[0]?.props.children, "A · Obra norte");
    assert.equal(menu.button("Subir documento/foto"), undefined);
    assert.equal(registrar.requests.length, 1);
    assert.deepEqual(registrar.saved, []);
    assert.deepEqual(registrar.pushed, []);
    menu.click("Nuevo parte");
    assert.deepEqual(registrar.saved, [obraA.id]);
    assert.deepEqual(registrar.pushed, [`/proyectos/${obraA.id}/libro-obra/nuevo`]);
  }
});

test("closing Registrar discards an uncommitted change of work", async () => {
  const registrar = mountRegistrar();
  registrar.render(null);
  registrar.requests[0]!.respond([obraA, obraB]);
  await flushRegistration();
  registrar.render(null).click("Cambiar de obra");
  const { choices } = projectChoices(registrar.render(null).tree);
  (choices[0]!.props.onClick as () => void)();
  const sheet = descendants(registrar.render(null).tree, "sheet")[0]!;
  (sheet.props.onOpenChange as (open: boolean) => void)(false);
  registrar.render(null);
  registrar.render(null, true);
  registrar.requests[1]!.respond([obraA, obraB]);
  await flushRegistration();
  assert.equal(descendants(registrar.render(null).tree, "description")[0]?.props.children, "B · Obra sur");
  assert.deepEqual(registrar.saved, []);
  assert.deepEqual(registrar.pushed, []);
});

test("Registrar uses the saved active work only after checking it, handles zero works and skips loading for read-only users", async () => {
  const registrar = mountRegistrar();
  registrar.render(null, true, ["VIEWER"]);
  assert.equal(registrar.requests.length, 0);
  assert.equal(registrar.render(null).button("Nuevo parte"), undefined);
  registrar.requests[0]!.respond([obraB]);
  await flushRegistration();
  assert.equal(registrar.render(null).button("Cambiar de obra"), undefined);
  registrar.render(null).click("Nuevo parte");
  assert.deepEqual(registrar.pushed, [`/proyectos/${obraB.id}/libro-obra/nuevo`]);
  registrar.render(null, false);
  registrar.render(null, true);
  registrar.requests[1]!.respond([]);
  await flushRegistration();
  const empty = registrar.render(null);
  assert.equal(empty.button("Nuevo parte"), undefined);
  assert.equal(descendants(empty.tree, "description")[0]?.props.children, "No hay obras disponibles.");
});
