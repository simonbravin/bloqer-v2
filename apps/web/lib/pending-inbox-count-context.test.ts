import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const projectA = "11111111-1111-4111-8111-111111111111";
const projectB = "22222222-2222-4222-8222-222222222222";
const countUrl = "/api/pendientes/count";
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

test("switching projects hides the previous total before effects run, rejects its late response and keeps the company total", async () => {
  let projectId: string | null = null;
  const requests: { url: string; respond(total: number): void }[] = [];
  const window = new EventTarget();
  const document = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const slots: unknown[] = [];
  let cursor = 0;
  let effects: (() => void)[] = [];
  let poll: (() => void) | undefined;
  type Effect = { deps: unknown[]; cleanup?: () => void };
  const react = {
    createContext: () => ({ Provider: "provider" }),
    useMemo: (fn: () => unknown) => fn(),
    useCallback(fn: unknown, deps: unknown[]) {
      const index = cursor++;
      const previous = slots[index] as { deps: unknown[]; fn: unknown } | undefined;
      if (previous && deps.every((dep, i) => Object.is(dep, previous.deps[i]))) return previous.fn;
      slots[index] = { deps, fn };
      return fn;
    },
    useRef(initial: unknown) {
      const index = cursor++;
      return slots[index] ??= { current: initial };
    },
    useState(initial: unknown) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [slots[index], (value: unknown) => { slots[index] = value; }];
    },
    useEffect(body: () => (() => void) | void, deps: unknown[]) {
      const index = cursor++;
      const previous = slots[index] as Effect | undefined;
      if (previous && deps.every((dep, i) => Object.is(dep, previous.deps[i]))) return;
      effects.push(() => {
        previous?.cleanup?.();
        slots[index] = { deps, cleanup: body() };
      });
    },
  };
  const dependencies: Record<string, unknown> = {
    react,
    "react/jsx-runtime": { jsx: (_: unknown, props: unknown) => props },
    "next/navigation": { usePathname: () => projectId ? `/proyectos/${projectId}` : "/pendientes" },
    "@/lib/field-project-context": {
      useFieldProjectContext: () => ({ pathProjectId: projectId, convenienceProjectId: projectId ?? projectB }),
    },
  };
  type Value = { tenantCount: number; projectCount: number | null };
  const exports = {} as { PendingInboxCountProvider: (props: { tenantInitial: number; children: null }) => { value: Value } };
  const source = readFileSync(new URL("./pending-inbox-count-context.tsx", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } });
  runInNewContext(compiled.outputText, {
    exports, window, document,
    require(name: string) { assert.ok(Object.hasOwn(dependencies, name), name); return dependencies[name]; },
    setInterval(fn: () => void, ms: number) { assert.equal(ms, 30_000); poll = fn; return 1; },
    clearInterval() { poll = undefined; },
    fetch: (url: string) => new Promise((resolve) => requests.push({
      url, respond: (total) => resolve({ ok: true, json: async () => ({ total }) }),
    })),
  });

  // Keep the render separate from committing effects so a single stale paint is observable.
  function render(id: string | null) {
    projectId = id;
    cursor = 0;
    effects = [];
    return { ...exports.PendingInboxCountProvider({ tenantInitial: 2, children: null }).value };
  }
  function commit() { for (const effect of effects) effect(); }
  function nextRequest(id?: string) {
    const request = requests.shift();
    assert.ok(request);
    assert.equal(request.url, id ? `${countUrl}?projectId=${id}` : countUrl);
    return request;
  }

  assert.deepEqual(render(projectA), { tenantCount: 2, projectCount: null });
  commit();
  nextRequest().respond(12);
  nextRequest(projectA).respond(7);
  await flush();
  assert.deepEqual(render(projectA), { tenantCount: 12, projectCount: 7 });
  commit();
  assert.ok(poll);
  poll();
  const lateTenant = nextRequest();
  const lateProjectA = nextRequest(projectA);
  assert.deepEqual(render(projectB), { tenantCount: 12, projectCount: null });
  commit();
  nextRequest().respond(13);
  nextRequest(projectB).respond(0);
  await flush();
  lateTenant.respond(11);
  lateProjectA.respond(8);
  await flush();
  assert.deepEqual(render(projectB), { tenantCount: 13, projectCount: 0 });

  assert.deepEqual(render(null), { tenantCount: 13, projectCount: null });
  commit();
  nextRequest().respond(19);
  assert.equal(requests.length, 0);
  await flush();
  assert.deepEqual(render(null), { tenantCount: 19, projectCount: null });
});
