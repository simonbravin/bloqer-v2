import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { extractProjectIdFromPath } from "./shell-breadcrumb";

const projectA = "11111111-1111-4111-8111-111111111111";
const projectB = "22222222-2222-4222-8222-222222222222";
type Shell = { name: string; code: string; status: "ACTIVE" | "ON_HOLD" };
type State = { status: string; projectId?: string; shell?: Shell; message?: string };

/** Execute the provider's real effects with controlled network completion order. */
function providerHarness() {
  let pathname = "/dashboard";
  let state: State = { status: "idle" };
  let effect: (() => void | (() => void)) | undefined;
  let previousDeps: unknown[] | undefined;
  let cleanup: void | (() => void);
  const requests: {
    url: string;
    respond: (shell: Shell) => void;
    reply: (response: Response) => void;
  }[] = [];
  const exports = {} as {
    ProjectShellProvider: (props: { children: null }) => unknown;
    invalidateProjectShellCache: (projectId: string) => void;
  };
  const dependencies: Record<string, unknown> = {
    react: {
      createContext: () => ({ Provider: "provider" }),
      useEffect: (callback: () => void | (() => void), deps: unknown[]) => {
        if (!previousDeps || deps.some((dep, index) => dep !== previousDeps?.[index])) effect = callback;
        previousDeps = deps;
      },
      useMemo: (callback: () => unknown) => callback(),
      useState: () => [state, (next: State) => { state = next; }],
      useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
    },
    "react/jsx-runtime": { jsx: (type: unknown, props: unknown) => ({ type, props }) },
    "next/navigation": { usePathname: () => pathname },
    "@/lib/shell-breadcrumb": { extractProjectIdFromPath },
  };
  const compiled = ts.transpileModule(
    readFileSync(new URL("./project-shell-context.tsx", import.meta.url), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } },
  ).outputText;
  runInNewContext(compiled, {
    exports,
    URL,
    require: (name: string) => {
      assert.ok(Object.hasOwn(dependencies, name), `Unmocked project shell dependency: ${name}`);
      return dependencies[name];
    },
    fetch: (url: string) => new Promise<Response>((resolve) => {
      const id = url.split("/")[3];
      requests.push({ url, respond: (shell) => resolve(Response.json({ id, ...shell })), reply: resolve });
    }),
  });
  return {
    requests,
    getState: () => state,
    invalidate: exports.invalidateProjectShellCache,
    render(path: string) {
      pathname = path;
      exports.ProjectShellProvider({ children: null });
      if (effect) {
        cleanup?.();
        cleanup = effect();
        effect = undefined;
      }
    },
  };
}

const flushRequests = () => new Promise<void>((resolve) => setImmediate(resolve));
const shell = (name: string): Shell => ({ name, code: name, status: "ACTIVE" });

test("returning to a project refreshes the name and status, but opening its subpages does not refetch", async () => {
  const provider = providerHarness();
  const path = `/proyectos/${projectA}`;
  provider.render(path);
  provider.requests[0]!.respond(shell("A"));
  await flushRequests();
  provider.render(`${path}/documentos`);
  assert.equal(provider.requests.length, 1);
  provider.render(`/proyectos/${projectB}`);
  provider.render(path);
  assert.equal(provider.getState().status, "loading");
  assert.equal(provider.requests[2]!.url, `/api/projects/${projectA}/shell`);
  provider.requests[2]!.respond({ ...shell("A renovada"), status: "ON_HOLD" });
  await flushRequests();
  provider.requests[1]!.respond(shell("B"));
  await flushRequests();
  assert.equal(provider.getState().projectId, projectA);
  assert.equal(provider.getState().shell?.name, "A renovada");
  assert.equal(provider.getState().shell?.status, "ON_HOLD");
});

test("a pending request for the same project is shared across quick switches", async () => {
  const provider = providerHarness();
  provider.render(`/proyectos/${projectA}`);
  provider.render(`/proyectos/${projectB}`);
  provider.render(`/proyectos/${projectA}`);
  assert.equal(provider.requests.length, 2);
  provider.requests[1]!.respond(shell("B"));
  provider.requests[0]!.respond(shell("A"));
  await flushRequests();
  assert.equal(provider.getState().projectId, projectA);
  assert.equal(provider.getState().shell?.name, "A");
});

test("leaving the project workspace ignores a pending response instead of restoring its state", async () => {
  const provider = providerHarness();
  provider.render(`/proyectos/${projectA}`);
  provider.render("/dashboard");
  provider.requests[0]!.respond(shell("A"));
  await flushRequests();
  assert.equal(provider.getState().status, "idle");
});

test("an invalidated in-flight response cannot overwrite refreshed project details", async () => {
  const provider = providerHarness();
  const path = `/proyectos/${projectA}`;
  provider.render(path);
  provider.invalidate(projectA);
  provider.render(path);
  provider.requests[1]!.respond(shell("Updated"));
  await flushRequests();
  provider.requests[0]!.respond(shell("Stale"));
  await flushRequests();
  assert.equal(provider.requests.length, 2);
  assert.equal(provider.getState().shell?.name, "Updated");
});

test("an expired session returns a sign-in prompt for both 401 JSON and login HTML", async () => {
  const login = Object.defineProperties(new Response("<html>Login</html>"), {
    redirected: { value: true }, url: { value: "https://example.test/login?callbackUrl=/proyectos" },
  });
  for (const response of [Response.json({ error: "No autenticado" }, { status: 401 }), login]) {
    const provider = providerHarness();
    provider.render(`/proyectos/${projectA}`);
    provider.requests[0]!.reply(response);
    await flushRequests();
    assert.equal(provider.getState().status, "error");
    assert.match(provider.getState().message ?? "", /iniciar sesión/);
    assert.equal(provider.getState().shell, undefined);
  }
});

test("unusable responses cannot label this project or show raw parsing errors", async () => {
  for (const response of [
    new Response("<html>Error</html>", { status: 502 }),
    new Response("<html>Error</html>"),
    Response.json({ id: projectB, ...shell("B") }),
  ]) {
    const provider = providerHarness();
    provider.render(`/proyectos/${projectA}`);
    provider.requests[0]!.reply(response);
    await flushRequests();
    assert.equal(provider.getState().status, "error");
    assert.match(provider.getState().message ?? "", /No se pudo cargar la obra/);
    assert.equal(provider.getState().shell, undefined);
  }
});
