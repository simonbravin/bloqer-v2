import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

type Element = { type: string | ((props: Record<string, unknown>) => unknown); props: Record<string, unknown>; key?: string };
const jsx = (type: Element["type"], props: Element["props"], key?: string): Element => ({ type, props, key });
const components = new Proxy({}, { get: (_, name) => String(name) });

export function nodes(tree: unknown): Element[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!tree || typeof tree !== "object" || !("props" in tree)) return [];
  const node = tree as Element;
  return [node, ...Object.values(node.props).flatMap(nodes)];
}

/** Exercise server components and actions with explicit request, service and component doubles. */
export function loadPageModule(path: URL, extra: Record<string, unknown>) {
  const code = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const dependencies: Record<string, unknown> = {
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "next/link": { default: "link" },
    ...extra,
  };
  const exports: Record<string, (...args: unknown[]) => unknown> = {};
  runInNewContext(code, { exports, crypto, require: (name: string) => dependencies[name] ?? components });
  return exports;
}
