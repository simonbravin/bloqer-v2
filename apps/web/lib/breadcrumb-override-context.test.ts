import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

type Overrides = {
  tailLabel: string | null;
  segmentLabels: Record<string, string>;
  setTailLabel(owner: symbol, label: string | null): void;
  setSegmentLabels(owner: symbol, labels: Record<string, string> | null): void;
};

/** Keep the provider mounted and control when the old page's registration is cleaned up. */
function mountedProvider() {
  let pathname = "";
  let cursor = 0;
  const hooks: { deps: readonly unknown[]; value: unknown }[] = [];
  function memo<T>(read: () => T, deps: readonly unknown[]): T {
    const index = cursor++;
    const last = hooks[index];
    if (!last || last.deps.length !== deps.length || deps.some((dep, i) => !Object.is(dep, last.deps[i]))) {
      hooks[index] = { deps, value: read() };
    }
    return hooks[index]!.value as T;
  }
  const react = {
    createContext: () => ({ Provider: "provider" }),
    useRef: (initial: unknown) => memo(() => ({ current: initial }), []),
    useCallback: (fn: unknown, deps: unknown[]) => memo(() => fn, deps),
    useMemo: memo,
    useState(initial: number) {
      const slot = memo(() => ({ value: initial }), []);
      return [slot.value, (update: (value: number) => number) => { slot.value = update(slot.value); }];
    },
  };
  const imports: Record<string, unknown> = {
    react,
    "next/navigation": { usePathname: () => pathname },
    "react/jsx-runtime": { jsx: (_element: unknown, props: unknown) => props },
  };
  const exports = {} as { BreadcrumbOverrideProvider(props: { children: null }): { value: Overrides } };
  const source = readFileSync(new URL("./breadcrumb-override-context.tsx", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  runInNewContext(compiled.outputText, { exports, require: (name: string) => imports[name] });
  return (path: string) => {
    pathname = path;
    cursor = 0;
    return exports.BreadcrumbOverrideProvider({ children: null }).value;
  };
}

test("changing project or detail never borrows a breadcrumb and history restores the current page's labels", () => {
  const render = mountedProvider();
  const a = "/proyectos/A/ordenes-cambio/primera";
  const b = "/proyectos/B/ordenes-cambio/segunda";
  const third = "/proyectos/B/ordenes-cambio/tercera";
  const firstOwner = Symbol("A");
  const secondOwner = Symbol("B");
  const first = render(a);
  first.setTailLabel(firstOwner, "Orden A");
  first.setSegmentLabels(firstOwner, { contrato: "Contrato A" });
  assert.equal(render(a).tailLabel, "Orden A");

  const second = render(b);
  assert.equal(second.tailLabel, null);
  assert.equal(second.segmentLabels.contrato, undefined);
  second.setTailLabel(secondOwner, "Orden B");
  second.setSegmentLabels(secondOwner, { contrato: "Contrato B" });
  first.setTailLabel(firstOwner, null);
  first.setSegmentLabels(firstOwner, null);
  assert.equal(render(b).tailLabel, "Orden B");
  assert.equal(render(b).segmentLabels.contrato, "Contrato B");

  assert.equal(render(third).tailLabel, null);
  assert.equal(render(third).segmentLabels.contrato, undefined);
  second.setTailLabel(secondOwner, null);
  second.setSegmentLabels(secondOwner, null);
  const back = render(b);
  back.setTailLabel(secondOwner, "Orden B actualizada");
  assert.equal(render(b).tailLabel, "Orden B actualizada");
  const forward = render(third);
  assert.equal(forward.tailLabel, null);
  forward.setTailLabel(Symbol("third"), "Orden C");
  assert.equal(render(third).tailLabel, "Orden C");
});

test("a delayed cleanup for a reused component cannot clear its newer route registration", () => {
  const render = mountedProvider();
  const owner = Symbol("reused detail");
  const first = render("/proyectos/A/contratos/primero");
  first.setTailLabel(owner, "Ficha A");
  first.setSegmentLabels(owner, { contrato: "Contrato A" });

  const secondPath = "/proyectos/B/contratos/segundo";
  const second = render(secondPath);
  second.setTailLabel(owner, "Ficha B");
  second.setSegmentLabels(owner, { contrato: "Contrato B" });
  first.setTailLabel(owner, null);
  first.setSegmentLabels(owner, null);
  assert.equal(render(secondPath).tailLabel, "Ficha B");
  assert.equal(render(secondPath).segmentLabels.contrato, "Contrato B");
});
