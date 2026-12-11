import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import type { ProjectListItem } from "@bloqer/services";
import { sortRowsByAccessor } from "../../../hooks/client-table-sort";
import * as projectListLabels from "./project-list-labels";

type Element = { type: string; props: Record<string, unknown> };
const jsx = (type: string, props: Record<string, unknown>) => ({ type, props });
function elements(tree: unknown, type: string): Element[] {
  if (Array.isArray(tree)) return tree.flatMap((node) => elements(node, type));
  if (!tree || typeof tree !== "object" || !("props" in tree)) return [];
  const node = tree as Element;
  return [...(node.type === type ? [node] : []), ...Object.values(node.props).flatMap((prop) => elements(prop, type))];
}

/** Actual filter bodies, controlled URL acknowledgments and debounce clock; no DOM or navigation I/O. */
function filters(kind: "directory" | "projects") {
  const pathname = kind === "directory" ? "/directorio" : "/proyectos";
  const filename = kind === "directory" ? "../../directory/components/contact-filters.tsx" : "../components/project-filters.tsx";
  const name = kind === "directory" ? "ContactFilters" : "ProjectFilters";
  const slots: unknown[] = [];
  let cursor = 0;
  let urlQuery = "page=4&other=preserved";
  let effectQueue: (() => void)[] = [];
  const timers = new Map<number, () => void>();
  let nextTimer = 1;
  const urls: string[] = [];
  const react = {
    useCallback: (callback: unknown) => callback,
    useRef(value: unknown) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = { current: value };
      return slots[index];
    },
    useState(value: unknown) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = value;
      return [slots[index], (next: unknown) => { slots[index] = next; }];
    },
    useEffect(callback: () => void, deps: unknown[]) {
      const index = cursor++;
      const previous = slots[index] as unknown[] | undefined;
      if (!previous || deps.some((dep, i) => !Object.is(dep, previous[i]))) {
        slots[index] = deps;
        effectQueue.push(callback);
      }
    },
  };
  const dependencies: Record<string, unknown> = {
    react,
    "../lib/project-list-labels": projectListLabels,
    "next/navigation": { useRouter: () => ({ replace: (href: string) => urls.push(href), push: (href: string) => urls.push(href) }), usePathname: () => pathname, useSearchParams: () => new URLSearchParams(urlQuery) },
    "@/components/ui/input": { Input: "input" },
    "@/components/ui/button": { Button: "button" },
    "@/components/ui/list-view-toggle": { ListViewToggle: "view-toggle" },
    "@/components/ui/pagination": { Pagination: "pagination" },
    "@/components/ui/select": { Select: "select", SelectTrigger: "trigger", SelectContent: "content", SelectValue: "value", SelectItem: "option" },
  };
  const context = {
    URLSearchParams,
    setTimeout: (callback: () => void) => { const id = nextTimer++; timers.set(id, callback); return id; },
    clearTimeout: (id: number) => timers.delete(id),
    require: (dependency: string) => {
      if (dependency === "react/jsx-runtime") return { jsx, jsxs: jsx };
      assert.ok(Object.hasOwn(dependencies, dependency), `Unmocked filter dependency: ${dependency}`);
      return dependencies[dependency];
    },
  };
  function load(filename: string) {
    const exports = {} as Record<string, (props: Record<string, unknown>) => unknown>;
    const compiled = ts.transpileModule(readFileSync(new URL(filename, import.meta.url), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    runInNewContext(compiled, { ...context, exports });
    return exports;
  }
  dependencies["@/hooks/use-list-filters"] = load("../../../hooks/use-list-filters.ts");
  const { Pagination } = load("../../../components/ui/pagination.tsx");
  const exports = load(filename);
  let tree: unknown;
  function render() {
    cursor = 0;
    const page = Number(new URLSearchParams(urlQuery).get("page") ?? "1");
    tree = exports[name]!({ page, pageSize: 20, total: 120 });
    const effects = effectQueue;
    effectQueue = [];
    effects.forEach((effect) => effect());
  }
  render();
  return {
    urls,
    nextPage() {
      const { props } = elements(tree, "pagination")[0]!;
      const next = elements(Pagination!(props), "button").find((node) => node.props.children === "Siguiente");
      assert.ok(next);
      (next.props.onClick as () => void)();
      render();
    },
    view(value: string | null) {
      (elements(tree, "view-toggle")[0]!.props.onViewParamChange as (value: string | null) => void)(value);
      render();
    },
    status(value: string) {
      const selects = elements(tree, "select");
      (selects[kind === "directory" ? 1 : 0]!.props.onValueChange as (value: string) => void)(value);
      render();
    },
    role(value: string) {
      (elements(tree, "select")[0]!.props.onValueChange as (value: string) => void)(value);
      render();
    },
    search(value: string) {
      (elements(tree, "input")[0]!.props.onChange as (event: unknown) => void)({ target: { value } });
      render();
    },
    missing(field: "missingEmail" | "missingPhone", checked: boolean) {
      const checkbox = elements(tree, "input").find(node => node.props.name === field);
      assert.ok(checkbox);
      (checkbox.props.onChange as (event: unknown) => void)({ target: { checked } });
      render();
    },
    acknowledge(href: string) { urlQuery = new URL(href, "https://example.test").searchParams.toString(); render(); render(); },
    flushSearch() { const pending = [...timers.values()]; timers.clear(); pending.forEach((callback) => callback()); },
    searchValue: () => elements(tree, "input")[0]!.props.value as string,
    searchLabel: () => elements(tree, "input")[0]!.props["aria-label"],
    statusOptions: () => elements(tree, "option").map(({ props }) => ({ value: props.value, label: props.children })),
    statusValue: () => elements(tree, "select")[kind === "directory" ? 1 : 0]!.props.value,
    missingValue: (field: "missingEmail" | "missingPhone") => elements(tree, "input").find(node => node.props.name === field)?.props.checked,
  };
}

test("project filter and table sort use the same visible Spanish labels", () => {
  const component = filters("projects");
  assert.equal(component.searchLabel(), "Buscar proyectos por nombre, código o ciudad");
  const options = component.statusOptions().filter(({ value }) => value !== "all");
  const projects: ProjectListItem[] = options.map(({ value }, index) => ({
    id: String(index), code: String(index), name: "Obra", status: value as ProjectListItem["status"], type: "PRIVATE",
    client: { id: "client", legalName: "Cliente", fantasyName: null },
  }));
  const sorted = sortRowsByAccessor(projects, projectListLabels.PROJECT_LIST_SORT_ACCESSORS.status, "asc");
  const labels = new Map(options.map(({ value, label }) => [value, label]));
  assert.deepEqual(sorted.map(({ status }) => labels.get(status)), ["Activo", "Borrador", "Cancelado", "Completado", "En pausa"]);
});

for (const kind of ["directory", "projects"] as const) {
  test(`${kind}: pagination commits pending criteria on the first page, then advances within those results`, () => {
    const component = filters(kind);
    component.search("Torre");
    component.nextPage();
    component.flushSearch();
    assert.equal(component.urls.length, 1);
    const first = new URL(component.urls[0]!, "https://example.test");
    assert.equal(first.searchParams.get("search"), "Torre");
    assert.equal(first.searchParams.get("other"), "preserved");
    assert.equal(first.searchParams.has("page"), false);
    component.acknowledge(first.href);
    assert.equal(component.searchValue(), "Torre");
    component.nextPage();
    const second = new URL(component.urls[1]!, "https://example.test");
    assert.equal(second.searchParams.get("page"), "2");
    assert.equal(second.searchParams.get("search"), "Torre");
  });
  test(`${kind}: switching presentation and immediately advancing preserves the target page and view`, () => {
    const component = filters(kind);
    component.view("table");
    component.nextPage();
    const next = new URL(component.urls[1]!, "https://example.test");
    assert.equal(next.searchParams.get("page"), "5");
    assert.equal(next.searchParams.get("view"), "table");
    assert.equal(next.searchParams.get("other"), "preserved");
  });
  test(`${kind}: a view change commits the pending search and preserves unrelated parameters`, () => {
    const component = filters(kind);
    component.search("  Centro  ");
    component.view("table");
    component.flushSearch();
    assert.equal(component.urls.length, 1);
    const params = new URL(component.urls[0]!, "https://example.test").searchParams;
    assert.equal(params.get("search"), "Centro");
    assert.equal(params.get("view"), "table");
    assert.equal(params.get("other"), "preserved");
    assert.equal(params.has("page"), false);
    component.acknowledge(component.urls[0]!);
    assert.equal(component.searchValue().trim(), "Centro");
  });
  test(`${kind}: changing only the presentation keeps the current page`, () => {
    const component = filters(kind);
    component.view("cards");
    assert.equal(new URL(component.urls[0]!, "https://example.test").searchParams.get("page"), "4");
  });
  const all = kind === "directory" ? "ALL" : "all";
  const active = kind === "directory" ? "ARCHIVED" : "ON_HOLD";
  test(`${kind}: status followed by typing before URL acknowledgment preserves both edits`, () => {
    const component = filters(kind);
    component.status(active);
    component.search(" 20876543210 ");
    // The slower response for the status alone must not discard the newer draft.
    component.acknowledge(component.urls[0]!);
    component.flushSearch();
    const final = new URL(component.urls.at(-1)!, "https://example.test");
    assert.equal(final.searchParams.get("status"), active);
    assert.equal(final.searchParams.get("search"), "20876543210");
    assert.equal(final.searchParams.get("other"), "preserved");
    assert.equal(final.searchParams.has("page"), false);
    assert.equal(component.searchValue(), " 20876543210 ");
  });

  test(`${kind}: typing then selecting status flushes the accumulated search without a stale timer`, () => {
    const component = filters(kind);
    component.search("Torre norte");
    component.status(active);
    component.flushSearch();
    assert.equal(component.urls.length, 1);
    const final = new URL(component.urls[0]!, "https://example.test");
    assert.equal(final.searchParams.get("search"), "Torre norte");
    assert.equal(final.searchParams.get("status"), active);
  });

  test(`${kind}: two statuses and search before URL updates keep the last choice including ALL`, () => {
    const component = filters(kind);
    component.status(active);
    component.status(all);
    component.search("Contacto");
    component.acknowledge(component.urls[0]!);
    component.flushSearch();
    const final = new URL(component.urls.at(-1)!, "https://example.test");
    assert.equal(final.searchParams.get("status"), kind === "directory" ? "ALL" : null);
    assert.equal(final.searchParams.get("search"), "Contacto");
    assert.equal(component.statusValue(), all);
  });

  test(`${kind}: external URL changes replace draft filters and cancel an unfinished search`, () => {
    const component = filters(kind);
    component.search("Unsent");
    component.acknowledge(`/${kind}?status=${active}&search=External`);
    component.flushSearch();
    assert.equal(component.urls.length, 0);
    assert.equal(component.searchValue(), "External");
    assert.equal(component.statusValue(), active);
  });
}

test("directory: role, ALL status and search compose before any route response", () => {
  const component = filters("directory");
  component.role("SUPPLIER");
  component.status("ALL");
  component.search("20876543210");
  component.flushSearch();
  const final = new URL(component.urls.at(-1)!, "https://example.test");
  assert.equal(final.searchParams.get("role"), "SUPPLIER");
  assert.equal(final.searchParams.get("status"), "ALL");
  assert.equal(final.searchParams.get("search"), "20876543210");
});

test("directory: missing-field changes flush pending search and survive older URL responses without losing back navigation", () => {
  const component = filters("directory");
  component.status("ALL");
  component.search("  Materiales  ");
  component.missing("missingEmail", true);
  component.missing("missingPhone", true);
  component.acknowledge(component.urls[0]!);
  component.flushSearch();
  assert.equal(component.urls.length, 3, "checkbox navigation must cancel the older search timer");
  const final = new URL(component.urls.at(-1)!, "https://example.test");
  assert.equal(final.searchParams.get("status"), "ALL");
  assert.equal(final.searchParams.get("search"), "Materiales");
  assert.equal(final.searchParams.get("missingEmail"), "1");
  assert.equal(final.searchParams.get("missingPhone"), "1");
  assert.equal(final.searchParams.has("page"), false);
  assert.equal(component.missingValue("missingEmail"), true);
  assert.equal(component.missingValue("missingPhone"), true);
  component.acknowledge(component.urls.at(-1)!);
  component.acknowledge("/directorio?status=ARCHIVED&missingPhone=1");
  assert.equal(component.statusValue(), "ARCHIVED");
  assert.equal(component.searchValue(), "");
  assert.equal(component.missingValue("missingEmail"), false);
  assert.equal(component.missingValue("missingPhone"), true);
});
