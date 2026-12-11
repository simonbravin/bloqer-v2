import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { can, type UserRole } from "@bloqer/domain";

const general = "11111111-1111-4111-8111-111111111111";
const automatic = "22222222-2222-4222-8222-222222222222";
const page = ts.transpileModule(
  readFileSync(new URL("../../../app/(app)/proyectos/[id]/documentos/page.tsx", import.meta.url), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } },
).outputText;

type Element = { type: string; props: Record<string, unknown> };
function find(tree: unknown, type: string): Element[] {
  if (Array.isArray(tree)) return tree.flatMap((child) => find(child, type));
  if (!tree || typeof tree !== "object" || !("props" in tree)) return [];
  const node = tree as Element;
  return [...(node.type === type ? [node] : []), ...find(node.props.children, type), ...find(node.props.actions, type)];
}

async function library({
  role = "PROJECT_MANAGER", projectStatus = "ACTIVE", enabled = true, storage = true, query = {},
}: {
  role?: UserRole; projectStatus?: string; enabled?: boolean; storage?: boolean;
  query?: Record<string, string | string[]>;
} = {}) {
  const jsx = (type: string, props: Element["props"]) => ({ type, props });
  const dependencies: Record<string, unknown> = {
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    react: { Suspense: "suspense" },
    "next/navigation": { notFound: () => { throw new Error("not found"); } },
    "@/lib/auth": { getCurrentUser: async () => ({
      session: { user: { id: "actor" } }, tenantCtx: { roles: [role], tenantId: "tenant", companyId: "company" },
    }) },
    "@bloqer/config": { isStorageConfigured: () => storage },
    "@bloqer/domain": { can },
    "@bloqer/services": {
      getProjectShellInfo: async () => ({ status: projectStatus }),
      isTenantModuleEnabled: async (_ctx: unknown, key: string) => key === "PROJECTS" && enabled,
      listProjectDocumentFolders: async () => [
        { id: general, name: "General", allowsLibraryWrites: true },
        { id: automatic, name: "Compras", allowsLibraryWrites: false },
      ],
      listProjectDocuments: async (_id: string, filters: unknown) => [filters],
    },
  };
  const components = new Proxy({}, { get: (_, key) => String(key) });
  const exports = {} as { default: (props: unknown) => Promise<unknown> };
  runInNewContext(page, {
    exports,
    require(name: string) {
      if (name.startsWith("@/components/") || name === "@/features/documents") return components;
      assert.ok(Object.hasOwn(dependencies, name), name);
      return dependencies[name];
    },
  });
  const tree = await exports.default({ params: Promise.resolve({ id: "project" }), searchParams: Promise.resolve(query) });
  return {
    upload: find(tree, "DocumentUploadDialog")[0]?.props,
    editFolders: find(tree, "DocumentFolderTree")[0]!.props.canEdit,
    filters: (find(tree, "DocumentListSection")[0]!.props.docs as unknown[])[0],
    text: JSON.stringify(tree),
  };
}

test("document readers and disabled Projects keep the library without mutation controls", async () => {
  for (const options of [{ role: "VIEWER" }, { role: "PROJECT_VIEWER" }, { role: "FINANCE" }, { enabled: false }] as const) {
    const view = await library(options);
    assert.equal(view.upload, undefined);
    assert.equal(view.editFolders, false);
    assert.match(view.text, /ListViewToggle/);
  }
});

test("library uploads require a writable folder, a planning or active work and available storage", async () => {
  const root = await library();
  assert.equal(root.upload?.projectId, "project");
  assert.equal(root.upload?.folderId, undefined);
  assert.equal(root.editFolders, true);
  const draft = await library({ projectStatus: "DRAFT", query: { folderId: general } });
  assert.equal(draft.upload?.folderId, general);
  assert.equal((await library({ query: { folderId: automatic } })).upload, undefined);
  for (const projectStatus of ["ON_HOLD", "COMPLETED", "CANCELLED"]) {
    assert.equal((await library({ projectStatus })).upload, undefined);
  }
  const unavailable = await library({ storage: false });
  assert.equal(unavailable.upload, undefined);
  assert.match(unavailable.text, /No se pueden subir archivos/);
  assert.doesNotMatch(unavailable.text, /guardarán metadata/);
});

test("repeated library filters follow the first visible value without widening the selected folder", async () => {
  const view = await library({ query: {
    status: ["ARCHIVED", "ACTIVE"], category: ["PHOTO", "OTHER"], search: ["norte", "sur"], folderId: [automatic, general],
  } });
  assert.deepEqual(JSON.parse(JSON.stringify(view.filters)), {
    status: "ARCHIVED", category: "PHOTO", search: "norte", folderId: automatic,
  });
  assert.equal(view.upload, undefined);
  await assert.rejects(library({ query: { folderId: ["33333333-3333-4333-8333-333333333333", general] } }), /not found/);
});
