import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as utils from "@bloqer/utils";
import * as validators from "@bloqer/validators";
import { previewCertificationMeasurement } from "@bloqer/services/certification-measurement-pure";
import * as formatMoney from "../../../lib/format-money";
import { foldSearchText } from "../../../lib/searchable-options";
import * as attachmentLimits from "../../subcontracts/lib/create-attachment-limits";
import * as domain from "@bloqer/domain";

test("measurement rates preserve meaningful digits in the snapshot, including a zero-money period", () => {
  assert.equal(formatMoney.formatMeasurementPct("0.0010"), "0,001%");
  assert.equal(formatMoney.formatMeasurementPct("0.0001"), "0,0001%");
  assert.equal(formatMoney.formatMeasurementPct("0.0500"), "0,05%");
  assert.equal(formatMoney.formatMeasurementPct("99.9999"), "99,9999%");
  assert.equal(formatMoney.formatMeasurementPct("100.0000"), "100%");
  assert.equal(formatMoney.formatMeasurementPct("0.0000"), "0%");
  assert.equal(formatMoney.formatMeasurementPct(null), "—");
  assert.equal(formatMoney.formatRatePctWithSymbol("12.3456"), "12,35%");
});

type Element = { type: unknown; props: Record<string, unknown>; key?: string | number };
const jsx = (type: unknown, props: Record<string, unknown>, key?: string | number): Element => ({
  type,
  props,
  key,
});
function nodes(tree: unknown): Element[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!tree || typeof tree !== "object" || !("props" in tree)) return [];
  const node = tree as Element;
  return [node, ...Object.values(node.props).flatMap(nodes)];
}
const elements = (tree: unknown, type: string) => nodes(tree).filter((node) => node.type === type);
function text(tree: unknown): string {
  if (typeof tree === "string" || typeof tree === "number") return String(tree);
  if (Array.isArray(tree)) return tree.map(text).join("");
  return tree && typeof tree === "object" && "props" in tree
    ? text((tree as Element).props.children)
    : "";
}
function load<T>(file: string, dependencies: Record<string, unknown>): T {
  const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  runInNewContext(code, {
    exports,
    URLSearchParams,
    FormData: FormDataStub,
    require(name: string) {
      if (name === "react/jsx-runtime") return { jsx, jsxs: jsx, Fragment: "fragment" };
      if (Object.hasOwn(dependencies, name)) return dependencies[name];
      if (name.startsWith("@/components/ui/"))
        return new Proxy({}, { get: (_, key) => String(key) });
      assert.fail(`Unexpected dependency: ${name} in ${file}`);
    },
  });
  return exports as T;
}
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
class FormDataStub {
  private fields: Record<string, unknown>;
  constructor(form: { fields: Record<string, unknown> } = { fields: {} }) {
    this.fields = { ...form.fields };
  }
  get(key: string) {
    return this.fields[key] ?? null;
  }
  getAll(key: string) {
    const value = this.fields[key];
    return value == null ? [] : Array.isArray(value) ? value : [value];
  }
  set(key: string, value: unknown) {
    this.fields[key] = value;
  }
  append(key: string, value: unknown) {
    this.fields[key] = [...this.getAll(key), value];
  }
}
type ActionHook = {
  pending: boolean;
  run(action: () => void | Promise<unknown>): Promise<void>;
  isBusy(): boolean;
};
function environment(formErrors: Record<string, { message: string }> = {}) {
  const slots: unknown[] = [],
    transitions: Promise<unknown>[] = [],
    navigation: string[] = [],
    notifications: string[] = [];
  let index = 0,
    formValues: Record<string, unknown> | null = null;
  const react = {
    Fragment: "fragment",
    useState(initial: unknown) {
      const position = index++;
      if (!(position in slots))
        slots[position] = typeof initial === "function" ? initial() : initial;
      return [
        slots[position],
        (value: unknown) => {
          slots[position] = typeof value === "function" ? value(slots[position]) : value;
        },
      ];
    },
    useRef(initial: unknown) {
      const position = index++;
      if (!(position in slots)) slots[position] = { current: initial };
      return slots[position];
    },
    useMemo: (fn: () => unknown) => fn(),
    useCallback: (fn: unknown) => fn,
    useEffect() {},
    useTransition() {
      const [pending, setPending] = react.useState(false);
      return [
        pending,
        (action: () => Promise<unknown>) => {
          (setPending as (value: boolean) => void)(true);
          transitions.push(
            Promise.resolve(action()).finally(() =>
              (setPending as (value: boolean) => void)(false),
            ),
          );
        },
      ];
    },
  };
  const dependencies: Record<string, unknown> = {
    react,
    "next/navigation": {
      useRouter: () => ({
        push: (s: string) => navigation.push(s),
        replace: (s: string) => navigation.push(s),
        refresh: () => navigation.push("refresh"),
        back: () => navigation.push("back"),
      }),
      usePathname: () => "/certificados",
      useSearchParams: () => new URLSearchParams("create=1"),
    },
    "next/link": { default: "Link" },
    sonner: {
      toast: {
        error: (s: string) => notifications.push(s),
        success: (s: string) => notifications.push(s),
        warning: (s: string) => notifications.push(s),
      },
    },
    "lucide-react": new Proxy({}, { get: (_, key) => String(key) }),
    "@bloqer/utils": utils,
    "@bloqer/validators": validators,
    "@bloqer/domain": domain,
    "@bloqer/services/certification-measurement-pure": { previewCertificationMeasurement },
    "@/lib/format-money": formatMoney,
    "./certificate-ai-review": { CertificateAiReview: "CertificateAiReview" },
    "../certificate-ai-actions": {
      previewCertificateAiAction: () => assert.fail("No AI call on render"),
    },
    "@/lib/utils": { cn: (...parts: unknown[]) => parts.filter(Boolean).join(" ") },
    "@/features/budgets/components/budget-status-badge": {
      budgetStatusLabel: (value: string) => value,
    },
    "@/features/budgets/components/unit-select": { UnitSelect: "UnitSelect" },
    "@/features/documents": { DocumentUploadZone: "DocumentUploadZone" },
    "./subcontract-budget-hints": { SubcontractBudgetHints: "SubcontractBudgetHints" },
    "@/components/feedback/reason-action-button": { ReasonActionButton: "ReasonActionButton" },
    "@/components/ui/process-stepper": { ProcessStepper: "ProcessStepper" },
    "../lib/create-attachment-limits": attachmentLimits,
    "@/lib/searchable-options": {
      foldSearchText,
      contactsToSearchableOptions: () => [],
      wbsToSearchableOptions: () => [],
      withNoneOption: (v: unknown) => v,
    },
    "react-hook-form": {
      useForm: (options: { defaultValues: Record<string, unknown> }) => {
        formValues ??= { ...options.defaultValues };
        return {
          register: (name: string) => ({ name, defaultValue: formValues![name] }),
          watch: (name: string) => formValues![name],
          setValue: (name: string, value: unknown) => {
            formValues![name] = value;
          },
          formState: { errors: formErrors },
          handleSubmit:
            (callback: (data: unknown) => unknown) =>
            (event: { preventDefault(): void; values?: Record<string, unknown> }) => {
              event.preventDefault();
              Object.assign(formValues!, event.values);
              return callback({ ...formValues });
            },
        };
      },
    },
    "@hookform/resolvers/zod": { zodResolver: () => ({}) },
  };
  const hook = load<{
    useOperationalAction(options?: {
      onPendingChange?: (p: boolean) => void;
      onError?: (e: string) => void;
    }): ActionHook;
  }>("../../../hooks/use-operational-action.ts", dependencies);
  dependencies["@/hooks/use-operational-action"] = hook;
  return {
    dependencies,
    hook,
    navigation,
    notifications,
    render<T>(component: () => T) {
      index = 0;
      return component();
    },
    async settle() {
      await Promise.all(transitions.splice(0));
    },
  };
}

const ids = {
  project: "11111111-1111-4111-8111-111111111111",
  otherProject: "22222222-2222-4222-8222-222222222222",
  cert: "33333333-3333-4333-8333-333333333333",
  line: "44444444-4444-4444-8444-444444444444",
  otherLine: "55555555-5555-4555-8555-555555555555",
  contract: "66666666-6666-4666-8666-666666666666",
  otherContract: "77777777-7777-4777-8777-777777777777",
};
class TestServiceError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
function actionEnvironment() {
  const env = environment(),
    writes: Array<{ name: string; args: unknown[] }> = [],
    invalidated: string[] = [];
  const services: Record<string, unknown> = { ServiceError: TestServiceError };
  const cert = {
    id: ids.cert,
    projectId: ids.project,
    subcontractId: ids.contract,
    lines: [{ id: ids.line }],
  };
  const mutations = [
    "setProjectCertificationMode",
    "deleteCertificationDraft",
    "createCertification",
    "updateCertification",
    "issueCertification",
    "approveCertification",
    "rejectCertification",
    "cancelCertification",
    "addCertificationLine",
    "updateCertificationLine",
    "removeCertificationLine",
    "refreshPreviousQty",
    "saveCertificationMeasurement",
    "createSubcontract",
    "updateSubcontract",
    "updateSubcontractMeta",
    "activateSubcontract",
    "completeSubcontract",
    "cancelSubcontract",
    "createSubcontractCertification",
    "updateSubcontractCertification",
    "issueSubcontractCertification",
    "approveSubcontractCertification",
    "rejectSubcontractCertification",
    "cancelSubcontractCertification",
  ];
  for (const name of mutations)
    services[name] = async (...args: unknown[]) => {
      writes.push({ name, args });
      return { ...cert };
    };
  services.getProjectCertificationMode = async () => ({ mode: "BLOQER", canManage: false });
  services.getCertificationById = async () => cert;
  services.getSubcontractById = async () => ({ id: ids.contract, projectId: ids.project });
  services.getSubcontractCertificationById = async () => cert;
  services.uploadDocument = async () => assert.fail("no uploads expected");
  const current = {
    session: { user: { id: "actor" } },
    tenantCtx: { tenantId: "tenant", companyId: "company", roles: ["OWNER"] },
  };
  Object.assign(env.dependencies, {
    "@bloqer/services": services,
    "@/lib/auth": { getCurrentUser: async () => current },
    "next/cache": { revalidatePath: (p: string) => invalidated.push(p) },
    "@/lib/revalidate-project-paths": {
      revalidateProjectCostAndFinancePaths: (p: string) => invalidated.push(`finance:${p}`),
    },
    "next/navigation": {
      redirect: (p: string) => {
        throw new Error(`REDIRECT:${p}`);
      },
    },
    crypto: { randomUUID: () => ids.line },
    "@/features/subcontracts/lib/create-attachment-limits": attachmentLimits,
  });
  return { ...env, services, current, cert, writes, invalidated };
}

test("the certificate list only suggests actions available to the current role and project", async () => {
  const env = actionEnvironment();
  let budgetEnabled = false;
  let budgetReads = 0;
  Object.assign(env.services, {
    getProjectShellInfo: async () => ({ id: ids.project, status: "ACTIVE" }),
    listCertificationsByProject: async () => [],
    getTenantModuleGate: async () => ({
      isEnabled: (module: string) => module !== "BUDGETS" || budgetEnabled,
    }),
    canViewBudgetsArea: () => true,
    listBudgetsByProject: async () => {
      budgetReads++;
      assert.ok(budgetEnabled, "the disabled budget source must not be read");
      return [];
    },
    pickPrincipalContractualBudget: () => null,
  });
  Object.assign(env.dependencies, {
    "@bloqer/domain": domain,
    "next/navigation": {
      notFound: () => {
        throw new Error("NOT_FOUND");
      },
    },
    "@/components/layout/page-shell": { PageShell: "PageShell" },
    "@/components/layout/project-page-header": { ProjectPageHeader: "ProjectPageHeader" },
    "@/features/certifications": {
      CertificationListSection: "List",
      NewCertificationDialog: "Create",
    },
    "./actions": { createCertificationAction: () => {} },
  });
  const { default: Page } = load<{ default(p: unknown): Promise<Element> }>(
    "../../../app/(app)/proyectos/[id]/certificaciones/page.tsx",
    env.dependencies,
  );
  for (const [role, enabled, canCreate] of [
    ["OWNER", false, false],
    ["PROJECT_VIEWER", true, false],
    ["OWNER", true, true],
  ] as const) {
    budgetEnabled = enabled;
    env.current.tenantCtx.roles = [role];
    const tree = await Page({
      params: Promise.resolve({ id: ids.project }),
      searchParams: Promise.resolve({ create: "1" }),
    });
    assert.equal(elements(tree, "List").length, 1);
    assert.equal(elements(tree, "Create").length, Number(canCreate));
    assert.equal(elements(tree, "ListViewToggle").length, 0);
    assert.equal(
      elements(tree, "List")[0]!.props.emptyDescription,
      canCreate ? "Para certificar necesitás un presupuesto aprobado o cerrado." : undefined,
    );
  }
  assert.equal(budgetReads, 1);
  env.current.tenantCtx.roles = ["WAREHOUSE"];
  await assert.rejects(
    () =>
      Page({
        params: Promise.resolve({ id: ids.project }),
        searchParams: Promise.resolve({}),
      }),
    /NOT_FOUND/,
  );
});

test("sheet publishing follows the contract gate and live permission, preserving historical budget sources", async () => {
  const env = actionEnvironment();
  let enabled = false;
  let canPublish = false;
  let reads = 0;
  const approved = { id: "budget", currency: "ARS", status: "APPROVED" };
  Object.assign(env.services, {
    getProjectShellInfo: async () => ({ id: ids.project, status: "ACTIVE" }),
    getProjectCertificationMode: async () => ({ mode: "OFFICIAL", canManage: true, locked: true }),
    listCertificationsByProject: async () => [],
    getTenantModuleGate: async () => ({
      isEnabled: (module: string) => module !== "CONTRACTS" || enabled,
    }),
    canViewBudgetsArea: () => true,
    listBudgetsByProject: async () => [approved, { ...approved, id: "operational" }],
    pickPrincipalContractualBudget: () => approved,
    listContractSheetOptions: async () => {
      reads++;
      return {
        canPublish,
        contracts: [
          {
            id: ids.contract,
            addenda: [{ id: "pending", effectiveDate: "2026-11-01", afterAmount: "110" }],
          },
        ],
        sheets: [
          {
            id: "first",
            contractId: ids.contract,
            budgetId: "budget",
            addendumId: null,
            effectiveDate: "2026-06-01",
            amount: "100",
          },
        ],
      };
    },
  });
  Object.assign(env.dependencies, {
    "@/components/layout/page-shell": { PageShell: "PageShell" },
    "@/components/layout/project-page-header": { ProjectPageHeader: "ProjectPageHeader" },
    "@/features/certifications": {
      CertificationListSection: "List",
      NewCertificationDialog: "Create",
      ContractSheetDialog: "Publish",
    },
    "./actions": {
      setCertificationModeAction() {},
      createCertificationAction() {},
      listPublishedContractSheetsAction() {},
      previewContractSheetAction() {},
      publishContractSheetAction() {},
    },
  });
  const { default: Page } = load<{ default(p: unknown): Promise<Element> }>(
    "../../../app/(app)/proyectos/[id]/certificaciones/page.tsx",
    env.dependencies,
  );
  const render = () =>
    Page({ params: Promise.resolve({ id: ids.project }), searchParams: Promise.resolve({}) });
  assert.equal(elements(await render(), "Publish").length, 0);
  assert.equal(reads, 0);
  enabled = true;
  const editor = await render();
  const consultation = elements(editor, "Publish")[0]!.props;
  assert.equal(typeof consultation.onRead, "function");
  assert.equal(consultation.onPreview, undefined);
  assert.equal(consultation.onPublish, undefined);
  const budgets = elements(editor, "Create")[0]!.props.budgets as {
    versions: { sheetId?: string }[];
  }[];
  assert.equal(budgets.length, 1);
  assert.deepEqual(
    Array.from(budgets[0]!.versions, (v) => v.sheetId),
    [undefined, "first"],
  );
  canPublish = true;
  const publisher = elements(await render(), "Publish")[0]!.props;
  assert.equal(typeof publisher.onPublish, "function");
  assert.ok(Array.isArray(publisher.budgets));
  assert.equal(publisher.budgets.length, 2);
  const empty = () => render().then((tree) => elements(tree, "List")[0]!.props.emptyDescription);
  assert.match(String(await empty()), /presupuesto oficial ya está publicado/);
  enabled = false;
  assert.equal(elements(await render(), "Create").length, 0);
  assert.match(String(await empty()), /acceso a Contratos/);
  env.services.getProjectCertificationMode = async () => ({
    mode: null,
    mixed: true,
    locked: true,
  });
  assert.equal(elements(await render(), "Create").length, 0);
  env.services.getProjectCertificationMode = async () => ({ mode: null, canManage: false });
  assert.equal(elements(await render(), "Create").length, 0);
  env.services.getProjectCertificationMode = async () => ({ mode: "BLOQER", canManage: false });
  assert.equal(elements(await render(), "Create").length, 1);
  assert.equal(elements(await render(), "Publish").length, 0);
  assert.match(String(await empty()), /período más antiguo/);
  env.services.getProjectShellInfo = async () => ({ id: ids.project, status: "ON_HOLD" });
  assert.equal(await empty(), undefined);
  assert.equal(elements(await render(), "Create").length, 0);
});

test("certificate cards and table distinguish the measured period, issue date and actual basis", async () => {
  const env = pageEnvironment();
  env.current.tenantCtx.roles = ["PROJECT_VIEWER"];
  const common = {
    ...env.cert,
    currency: "ARS",
    totalAmount: "110.00",
    periodStart: new Date("2026-10-01"),
    periodEnd: new Date("2026-10-31"),
  };
  Object.assign(env.services, {
    getTenantModuleGate: async () => ({
      isEnabled: (module: string) => module === "CERTIFICATIONS",
    }),
    listCertificationsByProject: async () => [
      {
        ...common,
        code: "CERT-002",
        contractSheetId: ids.contract,
        issueDate: new Date("2026-11-05"),
        status: "ISSUED",
      },
      {
        ...common,
        code: "CERT-001",
        id: ids.line,
        contractSheetId: null,
        issueDate: null,
        status: "DRAFT",
      },
    ],
    pickPrincipalContractualBudget: () => null,
  });
  Object.assign(env.dependencies, {
    "@/lib/format": utils,
    "@/features/certifications": { CertificationListSection: "List" },
    "./actions": {},
    "./certification-status-badge": { CertificationStatusBadge: "StatusBadge" },
  });
  const { default: Page } = load<{ default(p: unknown): Promise<Element> }>(
    "../../../app/(app)/proyectos/[id]/certificaciones/page.tsx",
    env.dependencies,
  );
  const page = await Page({
    params: Promise.resolve({ id: ids.project }),
    searchParams: Promise.resolve({}),
  });
  const props = elements(page, "List")[0]!.props;
  const { CertificationCards } = load<{ CertificationCards(p: unknown): Element }>(
    "../components/certification-cards.tsx",
    env.dependencies,
  );
  const { CertificationTable } = load<{ CertificationTable(p: unknown): Element }>(
    "../components/certification-table.tsx",
    env.dependencies,
  );
  for (const tree of [CertificationCards(props), CertificationTable(props)]) {
    const content = text(tree);
    assert.match(content, /Período medido/);
    assert.match(content, /Emisión/);
    assert.match(content, /Planilla contractual.*01\/10\/2026.*31\/10\/2026.*05\/11\/2026/);
    assert.match(content, /Presupuesto del proyecto.*01\/10\/2026.*31\/10\/2026.*—/);
    assert.equal(
      elements(tree, "Link")[0]!.props.href,
      `/proyectos/${ids.project}/certificaciones/${ids.cert}`,
    );
  }
});

test("mode and draft actions keep the project, revision and acknowledgement and refresh only after success", async () => {
  const env = actionEnvironment();
  const actions = load<Record<string, (...args: unknown[]) => Promise<Record<string, unknown>>>>(
    "../../../app/(app)/proyectos/[id]/certificaciones/actions.ts",
    env.dependencies,
  );
  const path = `/proyectos/${ids.project}`;
  const expectedRevision = "2026-11-06T12:34:56.789Z";
  await actions.setCertificationModeAction!(ids.project, null, "OFFICIAL");
  assert.equal(env.writes[0]?.name, "setProjectCertificationMode");
  assert.deepEqual(
    { ...(env.writes[0]?.args[0] as object) },
    {
      projectId: ids.project,
      expectedMode: null,
      mode: "OFFICIAL",
    },
  );
  assert.ok(env.invalidated.includes(path));
  env.invalidated.length = 0;
  const remove = () =>
    actions.deleteCertificationDraftAction!(ids.project, ids.cert, expectedRevision, true);
  await assert.rejects(remove, new RegExp(`REDIRECT:${path}/certificaciones$`));
  assert.equal(env.writes[1]?.name, "deleteCertificationDraft");
  assert.deepEqual(
    { ...(env.writes[1]?.args[0] as object) },
    {
      projectId: ids.project,
      certificationId: ids.cert,
      expectedRevision,
      acknowledgeNotes: true,
    },
  );
  assert.ok(env.invalidated.includes(`${path}/certificaciones`));
  assert.ok(env.invalidated.includes(`${path}/certificaciones/${ids.cert}`));
  env.invalidated.length = 0;
  env.services.deleteCertificationDraft = async () => {
    throw new TestServiceError("CONFLICT", "Cambió el borrador");
  };
  assert.equal((await remove()).error, "Cambió el borrador");
  assert.equal(env.invalidated.length, 0);
});

test("certificate creation rejects a route/payload project mismatch before a write", async () => {
  const env = actionEnvironment();
  const actions = load<Record<string, (...args: unknown[]) => Promise<Record<string, unknown>>>>(
    "../../../app/(app)/proyectos/[id]/certificaciones/actions.ts",
    env.dependencies,
  );
  const result = await actions.createCertificationAction!(ids.otherProject, {
    projectId: ids.project,
    budgetId: ids.cert,
    periodStart: "2026-11-01",
    periodEnd: "2026-11-05",
  });
  assert.ok(result.error);
  assert.equal(env.writes.length, 0);
  assert.equal(env.invalidated.length, 0);
});

for (const name of [
  "issueCertificationAction",
  "approveCertificationAction",
  "rejectCertificationAction",
  "cancelCertificationAction",
  "refreshPreviousQtyAction",
]) {
  test(`${name} verifies the real document parent and invalidates its derived views`, async () => {
    const env = actionEnvironment(),
      actions = load<Record<string, (...args: unknown[]) => Promise<Record<string, unknown>>>>(
        "../../../app/(app)/proyectos/[id]/certificaciones/actions.ts",
        env.dependencies,
      );
    const invoke = (projectId: string) =>
      name === "refreshPreviousQtyAction"
        ? actions[name]!(projectId, ids.cert)
        : actions[name]!(
            ids.cert,
            projectId,
            name === "issueCertificationAction" ? "2026-11-03" : "Audited reason",
            name === "issueCertificationAction" ? "2026-11-06T12:34:56.789Z" : undefined,
          );
    if (name === "issueCertificationAction") {
      assert.ok((await actions[name]!(ids.cert, ids.project, "2026-11-03")).error);
      assert.ok((await actions[name]!(ids.cert, ids.project, "2026-02-30")).error);
      assert.ok((await actions[name]!(ids.cert, ids.project, "2026-11-03", "stale")).error);
    }
    const denied = await invoke(ids.otherProject);
    assert.ok(denied.error);
    assert.equal(env.writes.length, 0);
    assert.equal(env.invalidated.length, 0);
    const result = await invoke(ids.project);
    assert.equal(result.ok, true);
    assert.equal(env.writes.length, 1);
    assert.ok(env.invalidated.includes(`/proyectos/${ids.project}/certificaciones/${ids.cert}`));
    assert.ok(env.invalidated.includes(`/proyectos/${ids.project}/reportes/certificaciones`));
    assert.ok(env.invalidated.includes(`/proyectos/${ids.project}/reportes/avances`));
    assert.ok(env.invalidated.includes("/finanzas"));
    if (name === "cancelCertificationAction")
      assert.equal(env.writes[0]!.args[2], "Audited reason");
    if (name === "issueCertificationAction") {
      assert.equal(env.writes[0]!.args[2], "2026-11-03");
      assert.equal(env.writes[0]!.args[3], "2026-11-06T12:34:56.789Z");
    }
  });
}

test("certificate header and measurement edits reject mismatched project without stale invalidation", async () => {
  const revision = "2026-11-06T12:34:56.789Z";
  const env = actionEnvironment(),
    actions = load<Record<string, (...args: unknown[]) => Promise<Record<string, unknown>>>>(
      "../../../app/(app)/proyectos/[id]/certificaciones/actions.ts",
      env.dependencies,
    );
  assert.ok(
    (await actions.updateCertificationAction!(ids.cert, ids.otherProject, revision, { notes: "keep" })).error,
  );
  assert.ok((await actions.updateCertificationAction!(ids.cert, ids.project, "", { notes: "" })).error);
  assert.ok(
    (
      await actions.saveCertificationMeasurementAction!(ids.otherProject, {
        certificationId: ids.cert,
        rows: [{ wbsNodeId: ids.line, included: true, currentQty: "1.2345", physicalPct: "0" }],
      })
    ).error,
  );
  assert.equal(env.writes.length, 0);
  assert.equal(env.invalidated.length, 0);
  assert.equal(
    (await actions.updateCertificationAction!(ids.cert, ids.project, revision, { notes: "" })).ok,
    true,
  );
  assert.equal(env.writes[0]!.args[3], revision);
  assert.ok(
    env.invalidated.includes(`/proyectos/${ids.project}/certificaciones/${ids.cert}/editar`),
  );
});

for (const method of ["updateCertificationLineAction", "removeCertificationLineAction"]) {
  test(`${method} rejects a line from another certificate before mutation`, async () => {
    const env = actionEnvironment(),
      actions = load<Record<string, (...args: unknown[]) => Promise<Record<string, unknown>>>>(
        "../../../app/(app)/proyectos/[id]/certificaciones/actions.ts",
        env.dependencies,
      );
    const result = await actions[method]!(ids.project, ids.cert, ids.otherLine, { currentQty: 1 });
    assert.ok(result.error);
    assert.equal(env.writes.length, 0);
    assert.equal(env.invalidated.length, 0);
    assert.equal(
      (await actions[method]!(ids.project, ids.cert, ids.line, { currentQty: 1 })).ok,
      true,
    );
    assert.equal(env.writes.length, 1);
  });
}

for (const name of [
  "activateSubcontractAction",
  "completeSubcontractAction",
  "cancelSubcontractAction",
]) {
  test(`${name} checks its route parent and refreshes list, detail and reports`, async () => {
    const env = actionEnvironment(),
      actions = load<Record<string, (...args: unknown[]) => Promise<Record<string, unknown>>>>(
        "../../../app/(app)/proyectos/[id]/subcontratos/actions.ts",
        env.dependencies,
      );
    assert.ok((await actions[name]!(ids.contract, ids.otherProject)).error);
    assert.equal(env.writes.length, 0);
    assert.equal((await actions[name]!(ids.contract, ids.project)).ok, true);
    assert.equal(env.writes.length, 1);
    assert.ok(env.invalidated.includes(`/proyectos/${ids.project}/subcontratos`));
    assert.ok(env.invalidated.includes(`/proyectos/${ids.project}/subcontratos/${ids.contract}`));
    assert.ok(env.invalidated.includes(`/proyectos/${ids.project}/reportes/subcontratos`));
  });
}

for (const name of [
  "issueSubcontractCertificationAction",
  "approveSubcontractCertificationAction",
  "rejectSubcontractCertificationAction",
  "cancelSubcontractCertificationAction",
]) {
  test(`${name} checks both real parents and invalidates the AP boundary`, async () => {
    const env = actionEnvironment(),
      actions = load<Record<string, (...args: unknown[]) => Promise<Record<string, unknown>>>>(
        "../../../app/(app)/proyectos/[id]/subcontratos/actions.ts",
        env.dependencies,
      );
    assert.ok((await actions[name]!(ids.cert, ids.otherContract, ids.project)).error);
    assert.ok((await actions[name]!(ids.cert, ids.contract, ids.otherProject)).error);
    assert.equal(env.writes.length, 0);
    assert.equal(
      (await actions[name]!(ids.cert, ids.contract, ids.project, "Motivo auditado")).ok,
      true,
    );
    assert.equal(env.writes.length, 1);
    assert.ok(env.invalidated.includes(`/proyectos/${ids.project}/facturas-proveedor`));
    assert.ok(
      env.invalidated.includes(
        `/proyectos/${ids.project}/subcontratos/${ids.contract}/certificaciones/${ids.cert}`,
      ),
    );
    if (name === "cancelSubcontractCertificationAction")
      assert.equal(env.writes[0]!.args[2], "Motivo auditado");
  });
}

function pageEnvironment() {
  const env = actionEnvironment();
  env.current.tenantCtx.roles = ["VIEWER"];
  env.dependencies["@/components/layout/page-shell"] = { PageShell: "PageShell" };
  env.dependencies["@/components/layout/project-page-header"] = {
    ProjectPageHeader: "ProjectPageHeader",
  };
  env.dependencies["@/features/subcontracts/components/subcontract-list-section"] = {
    SubcontractListSection: "SubcontractListSection",
  };
  Object.assign(env.services, {
    getProjectShellInfo: async () => ({ id: ids.project, status: "ACTIVE" }),
    listSubcontractsByProject: async () => [],
    getTenantModuleGate: async () => ({ isEnabled: () => false }),
  });
  env.dependencies["next/navigation"] = {
    redirect: (p: string) => {
      throw new Error(`REDIRECT:${p}`);
    },
    notFound: () => {
      throw new Error("NOT_FOUND");
    },
  };
  return env;
}
test("a read-only subcontract list does not advertise creation", async () => {
  const env = pageEnvironment(),
    { default: Page } = load<{ default(p: unknown): Promise<Element> }>(
      "../../../app/(app)/proyectos/[id]/subcontratos/page.tsx",
      env.dependencies,
    );
  const tree = await Page({ params: Promise.resolve({ id: ids.project }) });
  assert.ok(
    !nodes(tree).some((node) => node.props.href === `/proyectos/${ids.project}/subcontratos/nuevo`),
  );
});
for (const path of [
  "subcontratos/nuevo/page.tsx",
  "subcontratos/[subcontractId]/editar/page.tsx",
]) {
  test(`read-only direct ${path} returns to the document before loading edit options`, async () => {
    const env = pageEnvironment();
    env.dependencies["@/features/subcontracts"] = { SubcontractForm: "SubcontractForm" };
    env.dependencies["@bloqer/config"] = { isStorageConfigured: () => false };
    const prefix = path.includes("nuevo") ? "../actions" : "../../actions";
    env.dependencies[prefix] = {};
    const { default: Page } = load<{ default(p: unknown): Promise<Element> }>(
      `../../../app/(app)/proyectos/[id]/${path}`,
      env.dependencies,
    );
    await assert.rejects(
      () =>
        Page({
          params: Promise.resolve({ id: ids.project, subcontractId: ids.contract }),
          searchParams: Promise.resolve({}),
        }),
      /REDIRECT:/,
    );
    assert.equal(env.writes.length, 0);
  });
}

for (const scenario of [
  {
    name: "global context on a company project",
    currentCompanyId: null,
    resolvedCompanyId: "company-a",
  },
  {
    name: "global context on a shared project",
    currentCompanyId: null,
    resolvedCompanyId: "company-shared-default",
  },
  {
    name: "company context on a shared project",
    currentCompanyId: "company-b",
    resolvedCompanyId: "company-b",
  },
]) {
  test(`subcontract creation scopes hints and active-coverage exclusion to its resolved company: ${scenario.name}`, async () => {
    const env = pageEnvironment();
    Object.assign(env.current.tenantCtx, {
      roles: ["OWNER"],
      companyId: scenario.currentCompanyId,
    });
    env.dependencies["@/features/subcontracts"] = { SubcontractForm: "SubcontractForm" };
    env.dependencies["@bloqer/config"] = { isStorageConfigured: () => false };
    env.dependencies["../actions"] = {};
    let resolved = false;
    const calls: Array<{ name: string; args: unknown[] }> = [];
    const hints = [{ wbsNodeId: "own-or-shared-wbs", currency: "ARS" }];
    const wbsOptions = [{ id: "own-or-shared-wbs" }];
    env.services.getSubcontractFormWbsPickList = async (...args: unknown[]) => {
      calls.push({ name: "pick", args });
      await Promise.resolve();
      resolved = true;
      return { companyId: scenario.resolvedCompanyId, wbsOptions };
    };
    env.services.listSubcontractorContacts = async () => [];
    env.services.getWbsSubcontractBudgetHints = async (...args: unknown[]) => {
      assert.equal(resolved, true, "Resolve the form company before querying hints");
      calls.push({ name: "hints", args });
      return hints;
    };
    const { default: Page } = load<{ default(p: unknown): Promise<Element> }>(
      "../../../app/(app)/proyectos/[id]/subcontratos/nuevo/page.tsx",
      env.dependencies,
    );
    const tree = await Page({
      params: Promise.resolve({ id: ids.project }),
      searchParams: Promise.resolve({}),
    });
    const pickerContext = calls.find((call) => call.name === "pick")!.args[1] as {
      companyId: string | null;
    };
    const hintCall = calls.find((call) => call.name === "hints")!;
    const hintContext = hintCall.args[1] as {
      companyId: string;
      tenantId: string;
      actorUserId: string;
      roles: string[];
    };
    assert.equal(pickerContext.companyId, scenario.currentCompanyId);
    assert.equal(hintCall.args[0], ids.project);
    assert.equal(hintContext.companyId, scenario.resolvedCompanyId);
    assert.equal(hintContext.tenantId, env.current.tenantCtx.tenantId);
    assert.equal(hintContext.actorUserId, env.current.session.user.id);
    assert.deepEqual([...hintContext.roles], ["OWNER"]);
    assert.equal(
      (hintCall.args[2] as { excludeWithActiveContract: boolean }).excludeWithActiveContract,
      true,
    );
    const form = elements(tree, "SubcontractForm")[0]!;
    assert.equal(form.props.companyId, scenario.resolvedCompanyId);
    assert.equal(form.props.wbsOptions, wbsOptions);
    assert.equal(form.props.budgetHints, hints);
  });
}

test("subcontract creation without a resolved company never queries global hints", async () => {
  const env = pageEnvironment();
  env.current.tenantCtx.roles = ["OWNER"];
  env.dependencies["@/features/subcontracts"] = { SubcontractForm: "SubcontractForm" };
  env.dependencies["@bloqer/config"] = { isStorageConfigured: () => false };
  env.dependencies["../actions"] = {};
  env.services.getSubcontractFormWbsPickList = async () => {
    throw new TestServiceError("VALIDATION", "Elegí una empresa activa");
  };
  env.services.listSubcontractorContacts = async () => [];
  env.services.getWbsSubcontractBudgetHints = async () =>
    assert.fail("No form company means no company-scoped hints");
  const { default: Page } = load<{ default(p: unknown): Promise<Element> }>(
    "../../../app/(app)/proyectos/[id]/subcontratos/nuevo/page.tsx",
    env.dependencies,
  );
  const tree = await Page({
    params: Promise.resolve({ id: ids.project }),
    searchParams: Promise.resolve({}),
  });
  assert.equal(elements(tree, "SubcontractForm").length, 0);
  assert.ok(text(tree).includes("Elegí una empresa activa"));
});

function subcontractCertificatePageEnvironment() {
  const env = pageEnvironment();
  env.current.tenantCtx.roles = ["OWNER"];
  Object.assign(env.dependencies, {
    "@/lib/format": { formatDate: (value: unknown) => String(value) },
    "@bloqer/config": { isStorageConfigured: () => false },
    "@/features/documents": { EntityDocumentsPanel: "EntityDocumentsPanel" },
    "@/features/ap": { SupplierInvoiceStatusBadge: "SupplierInvoiceStatusBadge" },
    "@/features/subcontracts": {
      SubcontractCertificationForm: "SubcontractCertificationForm",
      SubcontractCertificationStatusBadge: "SubcontractCertificationStatusBadge",
    },
    "@/features/subcontracts/components/subcontract-action-button": {
      SubcontractActionButton: "SubcontractActionButton",
    },
    "@/components/feedback/action-error-banner": { ActionErrorBanner: "ActionErrorBanner" },
    "@/components/feedback/confirm-action-button": { ConfirmActionButton: "ConfirmActionButton" },
    "../../../actions": {},
  });
  env.services.listEntityDocuments = async () => [];
  env.services.getSubcontractById = async () => ({
    id: ids.contract,
    projectId: ids.project,
    status: "ACTIVE",
    currency: "USD",
    lines: [],
  });
  return env;
}

for (const successorCertificationId of [null, ids.line]) {
  test(`rejected subcontract certificate points to ${successorCertificationId ? "its existing replacement" : "a new replacement"}`, async () => {
    const env = subcontractCertificatePageEnvironment();
    env.services.getSubcontractCertificationById = async () => ({
      ...env.cert,
      status: "REJECTED",
      currency: "USD",
      totalAmount: "0",
      lines: [],
      successorCertificationId,
    });
    const { default: Page } = load<{ default(p: unknown): Promise<Element> }>(
      "../../../app/(app)/proyectos/[id]/subcontratos/[subcontractId]/certificaciones/[certId]/page.tsx",
      env.dependencies,
    );
    const tree = await Page({
      params: Promise.resolve({ id: ids.project, subcontractId: ids.contract, certId: ids.cert }),
      searchParams: Promise.resolve({}),
    });
    const link = elements(tree, "Link").find((node) => text(node).includes("versión"))!;
    assert.equal(text(link), successorCertificationId ? "Ver nueva versión" : "Nueva versión");
    assert.equal(
      link.props.href,
      successorCertificationId
        ? `/proyectos/${ids.project}/subcontratos/${ids.contract}/certificaciones/${successorCertificationId}`
        : `/proyectos/${ids.project}/subcontratos/${ids.contract}/certificaciones/nueva?replaces=${ids.cert}`,
    );
  });
}

for (const scenario of ["wrong parent", "existing successor"] as const) {
  test(`direct replacement route rejects stale or mismatched input: ${scenario}`, async () => {
    const env = subcontractCertificatePageEnvironment();
    env.services.getSubcontractCertificationById = async () => ({
      ...env.cert,
      status: "REJECTED",
      projectId: scenario === "wrong parent" ? ids.otherProject : ids.project,
      successorCertificationId: scenario === "existing successor" ? ids.line : null,
    });
    const { default: Page } = load<{ default(p: unknown): Promise<Element> }>(
      "../../../app/(app)/proyectos/[id]/subcontratos/[subcontractId]/certificaciones/nueva/page.tsx",
      env.dependencies,
    );
    await assert.rejects(
      () =>
        Page({
          params: Promise.resolve({ id: ids.project, subcontractId: ids.contract }),
          searchParams: Promise.resolve({ replaces: ids.cert }),
        }),
      scenario === "wrong parent"
        ? /NOT_FOUND/
        : new RegExp(
            `REDIRECT:/proyectos/${ids.project}/subcontratos/${ids.contract}/certificaciones/${ids.line}`,
          ),
    );
    assert.equal(env.writes.length, 0);
  });
}

test("unavailable AP source displays its reason instead of a false missing-invoice warning", async () => {
  const env = subcontractCertificatePageEnvironment();
  env.current.tenantCtx.roles = ["VIEWER"];
  env.services.getSubcontractCertificationById = async () => ({
    ...env.cert,
    status: "APPROVED",
    currency: "USD",
    totalAmount: "1.23",
    lines: [],
    settlementStatus: null,
    settlementUnavailableReason: "Cuentas por pagar restringidas",
    supplierInvoiceId: null,
  });
  const { default: Page } = load<{ default(p: unknown): Promise<Element> }>(
    "../../../app/(app)/proyectos/[id]/subcontratos/[subcontractId]/certificaciones/[certId]/page.tsx",
    env.dependencies,
  );
  const tree = await Page({
    params: Promise.resolve({ id: ids.project, subcontractId: ids.contract, certId: ids.cert }),
    searchParams: Promise.resolve({}),
  });
  assert.ok(text(tree).includes("Liquidación: No disponible"));
  assert.ok(text(tree).includes("Cuentas por pagar restringidas"));
  assert.ok(!text(tree).includes("sin factura proveedor vinculada"));
  assert.ok(text(tree).includes(formatMoney.formatMoneyAmount("1.23", "USD")));
});

const submit = (
  tree: Element,
  fields: Record<string, unknown> = {},
  values?: Record<string, unknown>,
) =>
  (elements(tree, "form")[0]!.props.onSubmit as (event: unknown) => void)({
    preventDefault() {},
    currentTarget: { fields },
    values,
  });
const click = (node: Element) => (node.props.onClick as () => unknown)();
const eventButton = (tree: Element, label: string) =>
  elements(tree, "Button").find((node) => text(node) === label)!;

test("full month shortcut sets editable measurement dates including leap years without adding submission fields", async () => {
  const env = environment();
  const { CertificationForm } = load<{ CertificationForm(p: unknown): Element }>(
    "../components/certification-form.tsx",
    env.dependencies,
  );
  const sent: Record<string, unknown>[] = [];
  const render = () =>
    env.render(() =>
      CertificationForm({
        projectId: ids.project,
        budgets: [{ id: "budget", currency: "ARS", versions: [] }],
        onSubmit: async (values: Record<string, unknown>) => {
          sent.push(values);
          return { id: ids.cert };
        },
      }),
    );
  for (const [month, end] of [
    ["2024-02", "29"],
    ["2026-02", "28"],
    ["2026-09", "30"],
    ["2026-12", "31"],
  ]) {
    const field = elements(render(), "Input").find((node) => node.props.id === "cert-month")!;
    (field.props.onChange as (event: unknown) => void)({ target: { value: month } });
    submit(render());
    await env.settle();
    assert.deepEqual(sent.at(-1), {
      projectId: ids.project,
      budgetId: "budget",
      periodStart: month + "-01",
      periodEnd: month + "-" + end,
    });
  }
  submit(render(), {}, { periodEnd: "2026-12-15" });
  await env.settle();
  assert.equal(sent.at(-1)?.periodEnd, "2026-12-15");
});

test("project source requires explicit confirmation, blocks duplicates and hides changes after publication", async () => {
  const env = environment();
  const { CertificationModePanel } = load<{ CertificationModePanel(p: unknown): Element }>(
    "../components/certification-mode-panel.tsx",
    env.dependencies,
  );
  const sent: string[] = [];
  const render = (changes = {}) =>
    env.render(() =>
      CertificationModePanel({
        active: true,
        contractsEnabled: true,
        state: { canManage: true, mode: null, ...changes },
        onSave: async (value: string) => {
          sent.push(value);
          return { ok: true };
        },
      }),
    );
  assert.match(text(render()), /Cotización de Bloqer.*Presupuesto oficial/);
  assert.equal(eventButton(render(), "Confirmar modalidad").props.disabled, true);
  assert.equal(elements(render({ canManage: false }), "input").length, 0);
  assert.equal(elements(render({ hasDrafts: true }), "input").length, 0);
  const choose = elements(render(), "input").find((n) => n.props.value === "OFFICIAL")!;
  (choose.props.onChange as () => void)();
  const confirm = eventButton(render(), "Confirmar modalidad");
  click(confirm);
  click(confirm);
  await env.settle();
  assert.deepEqual(sent, ["OFFICIAL"]);
  const locked = render({ mode: "OFFICIAL", locked: true });
  assert.equal(elements(locked, "Button").length, 0);
  assert.match(text(locked), /Presupuesto oficial.*fija/);
  assert.match(text(render({ mode: "BLOQER" })), /Cambiar modalidad/);
});

test("draft creation resolves the sheet at period end and never skips an unpublished amendment", async () => {
  const env = environment();
  const { CertificationForm } = load<{ CertificationForm(p: unknown): Element }>(
    "../components/certification-form.tsx",
    env.dependencies,
  );
  const versions = [
    { effectiveDate: "2026-11-01", amount: "120.00", amended: true },
    { effectiveDate: "2026-08-01", amount: "110.00", amended: true, sheetId: "amended" },
    { effectiveDate: "2026-06-01", amount: "100.00", amended: false, sheetId: "original" },
  ];
  const sent: string[] = [];
  const render = () =>
    env.render(() =>
      CertificationForm({
        projectId: ids.project,
        budgets: [{ id: "budget", currency: "ARS", versions }],
        onSubmit: async (p: { contractSheetId: string }) => {
          sent.push(p.contractSheetId);
          return { id: ids.cert };
        },
      }),
    );
  for (const periodEnd of ["2026-05-31", "2026-07-31", "2026-08-01", "2026-11-01"]) {
    submit(render(), {}, { periodEnd });
    await env.settle();
  }
  assert.deepEqual(sent, ["original", "amended"]);
  assert.match(text(render()), /Falta publicar la planilla de la adenda/);
  assert.equal(eventButton(render(), "Crear certificación").props.disabled, true);
});

test("published contract sheets load only on request and support read-only version changes and local searches", async () => {
  const env = environment();
  env.dependencies["./contract-sheet-preview"] = load(
    "../components/contract-sheet-preview.tsx",
    env.dependencies,
  );
  const { ContractSheetDialog } = load<{ ContractSheetDialog(p: unknown): Element }>(
    "../components/contract-sheet-dialog.tsx",
    env.dependencies,
  );
  const item = {
    name: "Hormigón",
    unit: "m3",
    quantity: "1",
    incidencePct: "100",
    amount: "100",
    sourceRow: 4,
    code: "1.10",
  };
  const original = {
    id: "original",
    contractId: ids.contract,
    budgetId: "budget",
    currency: "ARS",
    amount: "100.00",
    difference: "-0.01",
    effectiveDate: "2026-06-01",
    sourceName: "base.xlsx",
    items: [item],
  };
  const next = {
    ...original,
    id: "second",
    addendumId: "amendment",
    effectiveDate: "2026-11-01",
    sourceName: "revisada.xlsx",
    amount: "120.00",
    items: [{ ...item, name: "Mampostería", amount: "120" }],
  };
  const reads: string[] = [];
  const render = () =>
    env.render(() =>
      ContractSheetDialog({
        projectId: ids.project,
        budgets: [{ id: "budget", currency: "ARS" }],
        options: {
          contracts: [{ id: ids.contract, currency: "ARS", startDate: "2026-06-01", addenda: [] }],
          sheets: [original, next],
          canPublish: false,
        },
        onRead: async (id: string) => {
          reads.push(id);
          return { sheets: [next, original] };
        },
      }),
    );
  const view = eventButton(render(), "Ver planilla publicada");
  assert.equal(reads.length, 0);
  click(view);
  click(view);
  await env.settle();
  assert.deepEqual(reads, ["budget"]);
  assert.match(text(render()), /revisada.xlsx/);
  assert.match(text(render()), /Mampostería/);
  const search = (value: string) =>
    (elements(render(), "Input")[0]!.props.onChange as (event: unknown) => void)({
      target: { value },
    });
  search("hormigon");
  assert.match(text(render()), /No hay partidas/);
  const selector = nodes(render()).find((node) => node.props.id === "published-sheet-version")!;
  (selector.props.onChange as (id: string) => void)("original");
  assert.equal(elements(render(), "Input")[0]!.props.value, "");
  search("hormigon");
  assert.match(text(render()), /Hormigón/);
  assert.match(text(render()), /base.xlsx/);
  assert.match(text(render()), /0,01/);
  assert.equal(reads.length, 1);
  assert.equal(eventButton(render(), "Publicar planilla"), undefined);
  assert.equal(eventButton(render(), "Revisar planilla"), undefined);
  click(eventButton(render(), "Cerrar consulta"));
  assert.doesNotMatch(text(render()), /base.xlsx/);
});

for (const amendment of [false, true]) {
  test(`sheet ${amendment ? "amendment" : "original"} requires valid preview, current file and explicit confirmation`, async () => {
    const env = environment();
    env.dependencies["./contract-sheet-preview"] = { ContractSheetPreview: "SheetPreview" };
    const { ContractSheetDialog } = load<{ ContractSheetDialog(p: unknown): Element }>(
      "../components/contract-sheet-dialog.tsx",
      env.dependencies,
    );
    const sent: Array<Record<string, unknown>> = [];
    const items = [{ code: "1.10", amount: "100.01", sourceRow: 3 }];
    const file = { name: "contract.xlsx", size: 200 };
    const addendumId = amendment ? "amendment" : undefined;
    let errors = [{ message: "Revisar" }];
    const render = () =>
      env.render(() =>
        ContractSheetDialog({
          projectId: ids.project,
          budgets: [{ id: "budget", currency: "ARS" }],
          options: {
            canPublish: true,
            contracts: [
              {
                id: ids.contract,
                currency: "ARS",
                clientName: "Client",
                startDate: "2026-01-01",
                baseAmount: "100.00",
                addenda: [
                  { id: "amendment", afterAmount: "120.00", effectiveDate: "2026-02-01" },
                  { id: "later", afterAmount: "120.00", effectiveDate: "2026-04-01" },
                ],
              },
              {
                id: ids.otherContract,
                currency: "ARS",
                clientName: "Other client",
                startDate: "2026-01-01",
                baseAmount: "100.00",
                addenda: [],
              },
            ],
            sheets: amendment
              ? [{ id: "original", budgetId: "budget", contractId: ids.contract }]
              : [],
          },
          onPreview: async (contract: string, id: string | undefined, form: FormData) => {
            assert.equal(form.get("budgetId"), "budget");
            assert.equal(contract, ids.contract);
            assert.equal(id, addendumId);
            return { preview: { errors, items } };
          },
          onPublish: async (payload: Record<string, unknown>) => {
            sent.push(payload);
            return { id: "published", warnings: [] };
          },
        }),
      );
    const select = nodes(render()).find(
      (node) => node.props.id === (amendment ? "sheet-version" : "sheet-contract"),
    )!;
    const choose = select.props.onChange as (value: string) => void;
    const uploadKey = () =>
      elements(render(), "fragment").find((section) =>
        elements(section, "Input").some((input) => input.props.id === "sheet-file"),
      )?.key;
    choose(amendment ? "later" : ids.otherContract);
    const otherKey = uploadKey();
    assert.ok(otherKey);
    choose(addendumId ?? ids.contract);
    assert.notEqual(uploadKey(), otherKey, "remount XLSX and sheet name even for the same amount");
    submit(render(), { file });
    await env.settle();
    assert.equal(elements(render(), "Checkbox").length, 0);
    assert.equal(eventButton(render(), "Publicar planilla"), undefined);
    errors = [];
    submit(render(), { file });
    await env.settle();
    const confirm = () =>
      (elements(render(), "Checkbox")[0]!.props.onCheckedChange as (v: boolean) => void)(true);
    click(eventButton(render(), "Publicar planilla"));
    assert.equal(sent.length, 0);
    confirm();
    (elements(render(), "Input")[0]!.props.onChange as () => void)();
    assert.equal(eventButton(render(), "Publicar planilla"), undefined);
    submit(render(), { file });
    await env.settle();
    assert.equal(eventButton(render(), "Publicar planilla").props.disabled, true);
    confirm();
    if (amendment) {
      (elements(render(), "SheetPreview")[0]!.props.onLink as (row: number, id: string) => void)(
        3,
        ids.line,
      );
      assert.equal(eventButton(render(), "Publicar planilla").props.disabled, true);
      confirm();
    }
    const publish = eventButton(render(), "Publicar planilla");
    click(publish);
    click(publish);
    await env.settle();
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.addendumId, addendumId);
    assert.equal(sent[0]!.contractId, ids.contract);
    assert.equal(sent[0]!.sourceName, file.name);
    assert.deepEqual(
      JSON.parse(JSON.stringify(sent[0]!.items)),
      amendment ? [{ ...items[0], wbsNodeIds: [ids.line] }] : items,
    );
    assert.ok(env.navigation.includes("refresh"));
  });
}

test("contract preview links are opt-in and only offer unused WBS rows with matching quantity and unit", () => {
  const env = environment();
  env.dependencies["@/lib/searchable-options"] = {
    wbsToSearchableOptions: (rows: { id: string }[]) => rows.map((row) => ({ value: row.id })),
  };
  const { ContractSheetPreview } = load<{ ContractSheetPreview(p: unknown): Element }>(
    "../components/contract-sheet-preview.tsx",
    env.dependencies,
  );
  const links = new Map([[1, "used"]]);
  const render = () =>
    env.render(() =>
      ContractSheetPreview({
        currency: "ARS",
        links,
        onLink: (row: number, id: string) => links.set(row, id),
        preview: {
          errors: [],
          warnings: [],
          contractAmount: "100",
          itemAmountTotal: "100",
          difference: "0",
          incidenceTotalPct: "100",
          items: [
            {
              sourceRow: 2,
              code: "1.10",
              name: "Partida",
              unit: "u",
              quantity: "1.0000",
              amount: "100",
              incidencePct: "100",
            },
          ],
          nodes: [
            { id: "wrong-unit", quantity: "1", unit: "m" },
            { id: "used", quantity: "1", unit: "u" },
            { id: "wrong-qty", quantity: "1.0001", unit: "u" },
            { id: "match", quantity: "1", unit: "u" },
          ],
        },
      }),
    );
  assert.equal(elements(render(), "SearchableCombobox").length, 0);
  click(eventButton(render(), "Vincular EDT"));
  const picker = elements(render(), "SearchableCombobox")[0]!;
  assert.equal(links.has(2), false);
  const options = picker.props.options as { value: string }[];
  assert.deepEqual(
    Array.from(options, (option) => option.value),
    ["none", "match"],
  );
  (picker.props.onValueChange as (value: string) => void)("match");
  assert.equal(links.get(2), "match");
});

test("shared operational action returns an awaitable outcome, locks before rerender and hides transport details", async () => {
  const env = environment(),
    request = deferred<void>(),
    errors: string[] = [],
    pending: boolean[] = [];
  const render = () =>
    env.render(() =>
      env.hook.useOperationalAction({
        onError: (e) => errors.push(e),
        onPendingChange: (p) => pending.push(p),
      }),
    );
  const action = render();
  let writes = 0,
    finished = false;
  const result = action
    .run(() => {
      writes++;
      return request.promise;
    })
    .then(() => {
      finished = true;
    });
  void action.run(async () => {
    writes++;
  });
  assert.equal(writes, 1);
  assert.equal(finished, false);
  assert.equal(action.isBusy(), true);
  request.reject(new Error("private secret database failure"));
  await result;
  await env.settle();
  assert.equal(finished, true);
  assert.equal(render().pending, false);
  assert.equal(errors.length, 1);
  assert.ok(!errors[0]!.includes("private"));
  assert.deepEqual(pending, [true, false]);
  await render().run(async () => {
    writes++;
  });
  await env.settle();
  assert.equal(writes, 2);
});

for (const kind of ["confirm", "reason"] as const) {
  test(`${kind} shared action keeps its confirmation open and guarded until server outcome, then allows a retry`, async () => {
    const env = environment(),
      request = deferred<{ ok: true }>(),
      name = kind === "confirm" ? "ConfirmActionButton" : "ReasonActionButton";
    const loaded = load<Record<string, (p: unknown) => Element>>(
      `../../../components/feedback/${kind}-action-button.tsx`,
      env.dependencies,
    );
    let writes = 0,
      succeeding = false;
    const reasons: string[] = [];
    const render = () =>
      env.render(() =>
        loaded[name]!({
          label: "Anular",
          title: "Anular documento",
          description: "Revisá el documento",
          requiresReason: true,
          action: (reason: string) => {
            writes++;
            reasons.push(reason);
            return succeeding ? Promise.resolve({ ok: true }) : request.promise;
          },
        }),
      );
    click(eventButton(render(), "Anular"));
    const dialogType = kind === "confirm" ? "ConfirmAlertDialog" : "ReasonAlertDialog",
      dialog = elements(render(), dialogType)[0]!;
    if (kind === "reason") assert.equal(dialog.props.minChars, 1);
    const invoke = () => (dialog.props.onConfirm as (reason: string) => Promise<void>)("motivo");
    const operation = invoke();
    void invoke();
    (dialog.props.onOpenChange as (open: boolean) => void)(false);
    assert.equal(writes, 1);
    assert.equal(elements(render(), dialogType)[0]!.props.open, true);
    assert.equal(elements(render(), dialogType)[0]!.props.pending, true);
    request.reject(new Error("private transport failure"));
    await operation;
    await env.settle();
    assert.equal(elements(render(), dialogType)[0]!.props.open, true);
    assert.ok(
      text(elements(render(), dialogType)[0]!.props.description).includes("No se pudo comprobar"),
    );
    succeeding = true;
    await (elements(render(), dialogType)[0]!.props.onConfirm as (reason: string) => Promise<void>)(
      "motivo",
    );
    await env.settle();
    assert.equal(elements(render(), dialogType)[0]!.props.open, false);
    assert.equal(writes, 2);
    assert.ok(env.navigation.includes("refresh"));
    if (kind === "reason") assert.deepEqual(reasons, ["motivo", "motivo"]);
  });
}

test("draft cancellation uses confirmation without imposing a reason field", async () => {
  const env = environment(),
    sent: string[] = [];
  const { ReasonActionButton } = load<{ ReasonActionButton(p: unknown): Element }>(
    "../../../components/feedback/reason-action-button.tsx",
    env.dependencies,
  );
  const tree = env.render(() =>
    ReasonActionButton({
      label: "Cancelar",
      title: "Cancelar",
      description: "Borrador",
      requiresReason: false,
      action: async (r: string) => {
        sent.push(r);
        return { ok: true };
      },
    }),
  );
  assert.equal(elements(tree, "ReasonAlertDialog").length, 0);
  await (elements(tree, "ConfirmAlertDialog")[0]!.props.onConfirm as () => Promise<void>)();
  await env.settle();
  assert.deepEqual(sent, [""]);
});

for (const editing of [false, true]) {
  test(`client certificate ${editing ? "edit" : "create"} shows accessible errors for both notes`, () => {
    const errors = {
      notes: { message: "Revisá la nota para el cliente." },
      internalNotes: { message: "Revisá la nota interna." },
    };
    const env = environment(errors);
    const name = editing ? "CertificationEditForm" : "CertificationForm";
    const loaded = load<Record<string, (p: unknown) => Element>>(
      `../components/certification-${editing ? "edit-form" : "form"}.tsx`,
      env.dependencies,
    );
    const tree = env.render(() =>
      loaded[name]!({
        defaults: {},
        budgets: [{ id: "budget", name: "Main", versionNumber: 1, status: "APPROVED" }],
      }),
    );
    for (const [field, error] of Object.entries(errors)) {
      const input = elements(tree, "Textarea").find((item) => item.props.name === field)!;
      assert.equal(input.props["aria-invalid"], true);
      const alert = elements(tree, "p").find((p) => p.props.id === input.props["aria-describedby"]);
      assert.equal(alert?.props.role, "alert");
      assert.equal(text(alert), error.message);
    }
  });

  test(`client certificate ${editing ? "editing" : "creation"} preserves data and pending state on transport failure`, async () => {
    const env = environment(),
      request = deferred<{ id: string }>(),
      payloads: unknown[] = [],
      pending: boolean[] = [];
    const name = editing ? "CertificationEditForm" : "CertificationForm";
    const loaded = load<Record<string, (p: unknown) => Element>>(
      `../components/certification-${editing ? "edit-form" : "form"}.tsx`,
      env.dependencies,
    );
    const data = {
      periodStart: "2026-11-01",
      periodEnd: "2026-11-05",
      notes: "Preserve",
      internalNotes: "Internal",
    };
    const props = {
      certId: "cert",
      projectId: "project",
      defaults: data,
      budgets: [{ id: "budget", name: "Main", versionNumber: 1, status: "APPROVED" }],
      onPendingChange: (p: boolean) => pending.push(p),
      onSubmit: (p: unknown) => {
        payloads.push(p);
        return request.promise;
      },
    };
    const render = () => env.render(() => loaded[name]!(props));
    const tree = render();
    submit(tree, {}, data);
    submit(tree, {}, data);
    assert.equal(payloads.length, 1);
    assert.equal(elements(render(), "fieldset")[0]!.props.disabled, true);
    request.reject(new Error("private transport"));
    await env.settle();
    assert.ok(text(render()).includes("No se pudo comprobar"));
    assert.equal(env.navigation.length, 0);
    assert.equal(elements(render(), "Textarea")[0]!.props.defaultValue, "Preserve");
    assert.deepEqual(pending, [true, false]);
  });
}

for (const editing of [false, true]) {
  test(`client certificate ${editing ? "edit" : "create"} success uses the canonical document route`, async () => {
    const env = environment(),
      name = editing ? "CertificationEditForm" : "CertificationForm";
    const loaded = load<Record<string, (p: unknown) => Element>>(
      `../components/certification-${editing ? "edit-form" : "form"}.tsx`,
      env.dependencies,
    );
    const tree = env.render(() =>
      loaded[name]!({
        certId: "saved",
        projectId: "project",
        defaults: {},
        budgets: [
          {
            id: "budget",
            name: "Main",
            versionNumber: 1,
            status: "APPROVED",
            currency: "ARS",
            versions: [],
          },
        ],
        onSubmit: async () => (editing ? { ok: true } : { id: "saved" }),
      }),
    );
    submit(tree);
    await env.settle();
    assert.ok(env.navigation.includes("/proyectos/project/certificaciones/saved"));
  });
}

function invoiceFromCertificateEnvironment(action: (...args: unknown[]) => unknown) {
  const env = environment();
  Object.assign(env.dependencies, {
    "@/features/finance/components/invoice-letter-fields": {
      InvoiceLetterSelect: "InvoiceLetterSelect",
      TaxRateSelect: "TaxRateSelect",
    },
    "@/features/finance/components/expandable-notes-field": {
      ExpandableNotesField: "ExpandableNotesField",
    },
    "@/features/finance/components/iibb-perception-fields": {
      IibbPerceptionFields: "IibbPerceptionFields",
    },
    "@/features/finance/components/document-class-badge": {
      DocumentClassCreateHint: "DocumentClassCreateHint",
    },
    "@/features/finance/components/manual-fx-field": { ManualFxField: "ManualFxField" },
    "@/app/(app)/proyectos/[id]/facturas/actions": { createInvoiceFromCertificationAction: action },
  });
  const { CertificationInvoiceForm } = load<{ CertificationInvoiceForm(p: unknown): Element }>(
    "../../sales-invoices/components/certification-invoice-form.tsx",
    env.dependencies,
  );
  return { ...env, CertificationInvoiceForm };
}

for (const failure of ["transport", "server"] as const) {
  test(`invoice from certificate preserves native FX/rates after ${failure} failure and locks submission/cancel before rerender`, async () => {
    const request = deferred<{ error: string }>(),
      sent: Array<{ projectId: string; input: Record<string, unknown> }> = [];
    let succeed = false;
    const env = invoiceFromCertificateEnvironment((projectId: unknown, input: unknown) => {
      sent.push({ projectId: String(projectId), input: input as Record<string, unknown> });
      return succeed ? Promise.resolve({ id: "saved-invoice" }) : request.promise;
    });
    const render = () =>
      env.render(() =>
        env.CertificationInvoiceForm({
          projectId: "project",
          cert: {
            id: "cert",
            code: "CERT-1",
            currency: "USD",
            totalAmount: "100.25",
            periodStart: "2026-11-01",
            periodEnd: "2026-11-05",
          },
          companyCountry: "AR",
          clientCountry: "AR",
          companyIvaCondition: "RESPONSIBLE_INSCRIPTO",
          clientIvaCondition: "RESPONSIBLE_INSCRIPTO",
        }),
      );
    const setValue = (type: string, key: string, value: string) =>
      (elements(render(), type)[0]!.props[key] as (value: string) => void)(value);
    setValue("ManualFxField", "onValueChange", "1234.567890");
    setValue("TaxRateSelect", "onValueChange", "10.5000");
    setValue("IibbPerceptionFields", "onRateChange", "4.1234");
    const tree = render();
    const fields = {
      issueDate: "2026-11-07",
      dueDate: "2026-12-08",
      notes: "Preserve document notes",
    };
    submit(tree, fields);
    submit(tree, fields);
    assert.equal(sent.length, 1);
    click(eventButton(tree, "Cancelar"));
    assert.equal(env.navigation.length, 0);
    (elements(tree, "ManualFxField")[0]!.props.onValueChange as (value: string) => void)("999");
    (elements(tree, "InvoiceLetterSelect")[0]!.props.onValueChange as (value: string) => void)("C");
    (elements(tree, "IibbPerceptionFields")[0]!.props.onRateChange as (value: string) => void)(
      "99",
    );
    assert.equal(elements(render(), "fieldset")[0]!.props.disabled, true);
    assert.equal(eventButton(render(), "Cancelar").props.disabled, true);
    assert.equal(elements(render(), "ExpandableNotesField")[0]!.props.disabled, true);
    assert.equal(elements(render(), "ManualFxField")[0]!.props.disabled, true);
    if (failure === "transport") request.reject(new Error("private transport failure"));
    else request.resolve({ error: "Revisá el documento antes de guardar" });
    await env.settle();
    assert.equal(env.navigation.length, 0);
    assert.ok(nodes(render()).some((node) => node.props.role === "alert"));
    assert.ok(
      text(render()).includes(
        failure === "transport" ? "No se pudo comprobar" : "Revisá el documento",
      ),
    );
    assert.ok(!text(render()).includes("private transport"));
    assert.equal(elements(render(), "ManualFxField")[0]!.props.value, "1234.567890");
    assert.equal(elements(render(), "IibbPerceptionFields")[0]!.props.rate, "4.1234");
    assert.equal(elements(render(), "TaxRateSelect")[0]!.props.value, "10.5000");
    assert.equal(elements(render(), "InvoiceLetterSelect")[0]!.props.value, "A");
    assert.equal(sent[0]!.projectId, "project");
    for (const [key, expected] of Object.entries({
      ...fields,
      certificationId: "cert",
      fxRate: "1234.567890",
      taxRate: "10.5000",
      iibbPerceptionRate: "4.1234",
      invoiceLetter: "A",
    }))
      assert.equal(sent[0]!.input[key], expected);
    succeed = true;
    submit(render(), fields);
    await env.settle();
    assert.equal(sent.length, 2);
    assert.deepEqual(env.navigation, ["/proyectos/project/facturas/saved-invoice"]);
  });
}

test("invoice from certificate keeps ARS FX omitted and the existing C-letter zero-IVA rule", async () => {
  let sent: Record<string, unknown> | undefined;
  const env = invoiceFromCertificateEnvironment((_projectId: unknown, input: unknown) => {
    sent = input as Record<string, unknown>;
    return Promise.resolve({ id: "ars-invoice" });
  });
  const render = () =>
    env.render(() =>
      env.CertificationInvoiceForm({
        projectId: "project",
        cert: { id: "cert", currency: "ARS", totalAmount: "100.00" },
        companyCountry: "AR",
        clientCountry: "AR",
        companyIvaCondition: "MONOTAX",
        clientIvaCondition: "RESPONSIBLE_INSCRIPTO",
      }),
    );
  (elements(render(), "TaxRateSelect")[0]!.props.onValueChange as (value: string) => void)(
    "21.0000",
  );
  submit(render(), { issueDate: "2026-11-05", dueDate: "2026-11-30" });
  await env.settle();
  assert.ok(sent);
  assert.equal(sent.fxRate, undefined);
  assert.equal(sent.invoiceLetter, "C");
  assert.equal(sent.taxRate, "0");
  assert.deepEqual(env.navigation, ["/proyectos/project/facturas/ars-invoice"]);
});

for (const mode of ["create", "edit"] as const) {
  test(`subcontract certificate ${mode} preserves four decimals, currency and absolute navigation`, async () => {
    const env = environment(),
      payloads: FormDataStub[] = [];
    const { SubcontractCertificationForm } = load<{
      SubcontractCertificationForm(p: unknown): Element;
    }>("../../subcontracts/components/subcontract-certification-form.tsx", env.dependencies);
    const props = {
      mode,
      projectId: "project",
      subcontractId: "contract",
      certificationId: "saved",
      currency: "USD",
      subcontractLines: [
        {
          id: "line",
          description: "Work",
          unit: "m2",
          quantity: "10",
          certifiedQuantity: "0",
          remainingQty: "10",
          unitPrice: "1.2550",
        },
      ],
      initialQuantities: { line: "1.2345" },
      action: async (fd: FormDataStub) => {
        payloads.push(fd);
        return mode === "edit" ? { ok: true } : { id: "saved" };
      },
    };
    const render = () => env.render(() => SubcontractCertificationForm(props));
    assert.equal(elements(render(), "DecimalInput")[0]!.props.precision, 4);
    assert.ok(text(render()).includes(formatMoney.formatMoneyAmount("1.55", "USD")));
    submit(render(), { periodStart: "2026-11-01", periodEnd: "2026-11-05", notes: "Keep" });
    await env.settle();
    assert.equal(JSON.parse(String(payloads[0]!.get("lines")))[0].currentQty, "1.2345");
    assert.ok(
      env.navigation.includes("/proyectos/project/subcontratos/contract/certificaciones/saved"),
    );
  });
}

test("subcontract certificate rejection preserves header/quantities and locks all controls before rerender", async () => {
  const env = environment(),
    request = deferred<{ error: string }>();
  let writes = 0;
  const { SubcontractCertificationForm } = load<{
    SubcontractCertificationForm(p: unknown): Element;
  }>("../../subcontracts/components/subcontract-certification-form.tsx", env.dependencies);
  const render = () =>
    env.render(() =>
      SubcontractCertificationForm({
        projectId: "p",
        subcontractId: "s",
        currency: "ARS",
        subcontractLines: [
          {
            id: "line",
            description: "Work",
            remainingQty: "5",
            quantity: "5",
            unitPrice: "10",
            certifiedQuantity: "0",
          },
        ],
        initialQuantities: { line: "1.2345" },
        action: () => {
          writes++;
          return request.promise;
        },
      }),
    );
  const tree = render();
  submit(tree, { notes: "Keep" });
  submit(tree, { notes: "Keep" });
  assert.equal(writes, 1);
  assert.equal(elements(render(), "fieldset")[0]!.props.disabled, true);
  assert.equal(eventButton(render(), "Cancelar").props.disabled, true);
  request.resolve({ error: "Saldo cambió" });
  await env.settle();
  assert.ok(text(render()).includes("Saldo cambió"));
  assert.equal(elements(render(), "DecimalInput")[0]!.props.value, "1.2345");
  assert.equal(env.navigation.length, 0);
});

test("subcontract editor preserves identity fields and computes native money only after multiplying precise quantities", async () => {
  const env = environment(),
    payloads: FormDataStub[] = [],
    request = deferred<{ error: string }>();
  const { SubcontractForm } = load<{ SubcontractForm(p: unknown): Element }>(
    "../../subcontracts/components/subcontract-form.tsx",
    env.dependencies,
  );
  const render = () =>
    env.render(() =>
      SubcontractForm({
        projectId: "p",
        companyId: "c",
        subcontractorOptions: [],
        wbsOptions: [],
        defaultValues: {
          subcontractorContactId: "supplier",
          currency: "USD",
          lines: [
            {
              wbsNodeId: "wbs",
              unit: "m2",
              description: "Work",
              quantity: "1.2345",
              unitPrice: "3.3333",
              notes: "",
            },
          ],
        },
        action: (fd: FormDataStub) => {
          payloads.push(fd);
          return request.promise;
        },
      }),
    );
  const tree = render();
  assert.equal(elements(tree, "CurrencySelect")[0]!.props.disabled, true);
  assert.equal(elements(tree, "SearchableCombobox")[0]!.props.disabled, true);
  assert.ok(text(tree).includes(formatMoney.formatMoneyAmount("4.11", "USD")));
  assert.ok(elements(tree, "DecimalInput").every((node) => node.props.precision === 4));
  submit(tree, { title: "Keep" });
  submit(tree, { title: "Keep" });
  assert.equal(payloads.length, 1);
  assert.equal(JSON.parse(String(payloads[0]!.get("lines")))[0].unitPrice, "3.3333");
  assert.equal(JSON.parse(String(payloads[0]!.get("lines")))[0].quantity, "1.2345");
  request.resolve({ error: "Revisá el subcontrato" });
  await env.settle();
  assert.ok(text(render()).includes("Revisá el subcontrato"));
  assert.equal(elements(render(), "DecimalInput")[0]!.props.value, "1.2345");
});

test("subcontract rows keep each decimal draft with its own line when removing or prefilling", () => {
  const env = environment();
  const { SubcontractForm } = load<{ SubcontractForm(p: unknown): Element }>(
    "../../subcontracts/components/subcontract-form.tsx",
    env.dependencies,
  );
  const hint = {
    wbsNodeId: "wbs",
    name: "Partida",
    code: "1",
    unit: "m2",
    quantity: "2",
    budgetSubcontractTotal: "10",
    currency: "ARS",
  };
  const render = () =>
    env.render(() =>
      SubcontractForm({
        projectId: "p",
        companyId: "c",
        subcontractorOptions: [],
        wbsOptions: [],
        budgetHints: [hint],
        action: () => assert.fail("does not submit"),
      }),
    );
  const rowKeys = (tree: Element) =>
    elements(tree, "TableRow")
      .filter((node) => elements(node, "DecimalInput").length > 0)
      .map((node) => node.key);

  click(eventButton(render(), "+ Agregar línea"));
  const twoRows = render();
  const [first, second] = rowKeys(twoRows);
  assert.notEqual(first, second);
  click(eventButton(twoRows, "×"));
  const oneRow = render();
  assert.deepEqual(rowKeys(oneRow), [second]);

  const onPick = elements(oneRow, "SubcontractBudgetHints")[0]!.props.onPick as (
    value: typeof hint,
  ) => void;
  onPick(hint);
  const filled = render();
  assert.equal(rowKeys(filled).length, 1);
  assert.notEqual(rowKeys(filled)[0], second);
  assert.equal(elements(filled, "DecimalInput")[0]!.props.value, "2");
});

test("subcontract hint displays its source currency and permits only comparable picks", () => {
  const env = environment();
  const picked: string[] = [];
  const { SubcontractBudgetHints } = load<{ SubcontractBudgetHints(p: unknown): Element }>(
    "../../subcontracts/components/subcontract-budget-hints.tsx",
    env.dependencies,
  );
  const hints = ["USD", "ARS"].map((currency) => ({
    wbsNodeId: currency,
    name: currency,
    code: "1",
    unit: "m2",
    quantity: "2",
    budgetSubcontractTotal: "10",
    currency,
  }));
  const tree = env.render(() =>
    SubcontractBudgetHints({
      hints,
      currency: "ARS",
      onPick: (h: { currency: string }) => picked.push(h.currency),
    }),
  );
  const buttons = elements(tree, "Button");
  assert.equal(buttons[0]!.props.disabled, true);
  assert.equal(buttons[1]!.props.disabled, false);
  click(buttons[1]!);
  assert.deepEqual(picked, ["ARS"]);
  assert.ok(text(tree).includes("Moneda no comparable"));
  assert.ok(text(tree).includes(formatMoney.formatMoneyAmount("10", "USD")));
});

const row = {
  wbsNodeId: "wbs",
  code: "1",
  name: "Work",
  unit: "m2",
  budgetQty: "10",
  previousQty: "0",
  previousPhysicalPct: "0",
  remainingQty: "10",
  unitSalePrice: "1.2550",
  currentQty: "1.2345",
  physicalPct: "7.8912",
  lineId: "line",
  logQtyAcum: null,
  logPctAcum: null,
  logQtyPeriod: null,
  logPctPeriod: null,
  suggestions: [],
};
test("measurement keeps canonical strings and its revision, with no false zero for unavailable physical source", async () => {
  const env = environment(),
    request = deferred<{ error: string }>(),
    sent: Record<string, unknown>[] = [];
  let validDecimal = false;
  env.dependencies["@/components/ui/decimal-input"] = {
    DecimalInput: "DecimalInput",
    reportInvalidDecimalInputs: () => validDecimal,
  };
  const { CertificationMeasureForm } = load<{ CertificationMeasureForm(p: unknown): Element }>(
    "../components/certification-measure-form.tsx",
    env.dependencies,
  );
  const render = () =>
    env.render(() =>
      CertificationMeasureForm({
        sheet: {
          certificationId: "cert",
          revision: "revision",
          periodEnd: "2026-11-05",
          currency: "USD",
          costAvailable: false,
        },
        row,
        onSave: (data: Record<string, unknown>) => {
          sent.push(data);
          return request.promise;
        },
        onSaved() {
          assert.fail("must preserve rejected measurement");
        },
        onClose() {},
      }),
    );
  const tree = render();
  assert.ok(elements(tree, "DecimalInput").every((node) => node.props.precision === 4));
  assert.equal(
    nodes(tree).find((node) => node.props.label === "Libro acumulado al corte")!.props.value,
    "—",
  );
  click(eventButton(tree, "Guardar medición"));
  assert.equal(sent.length, 0, "an invalid edit cannot save the previous quantities");
  validDecimal = true;
  click(eventButton(tree, "Guardar medición"));
  click(eventButton(tree, "Guardar medición"));
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.expectedRevision, "revision");
  const saved = (sent[0]!.rows as Array<Record<string, unknown>>)[0]!;
  assert.equal(saved.currentQty, "1.2345");
  assert.equal(saved.physicalPct, "7.8912");
  request.resolve({ error: "La medición cambió" });
  await env.settle();
  assert.ok(text(render()).includes("La medición cambió"));
  assert.equal(elements(render(), "DecimalInput")[0]!.props.value, "1.2345");
});

for (const kind of ["new", "header", "measurement"] as const) {
  test(`${kind} dialog cannot discard an in-flight operation, including before its pending rerender`, () => {
    const env = environment();
    let render: () => Element, childType: string;
    let measurementFocused = false;
    if (kind === "new") {
      env.dependencies["./certification-form"] = { CertificationForm: "CertificationForm" };
      env.dependencies["./contract-sheet-dialog"] = { ContractSheetDialog: "ContractSheetDialog" };
      const { NewCertificationDialog } = load<{ NewCertificationDialog(p: unknown): Element }>(
        "../components/new-certification-dialog.tsx",
        env.dependencies,
      );
      render = () =>
        env.render(() =>
          NewCertificationDialog({
            projectId: "p",
            defaultOpen: true,
            budgets: [{ id: "budget" }],
          }),
        );
      childType = "CertificationForm";
    } else if (kind === "header") {
      const loaded = load<{
        CertificationHeaderDialog(p: unknown): Element;
        CertificationEditForm: unknown;
      }>("../components/certification-edit-form.tsx", env.dependencies);
      render = () =>
        env.render(() =>
          loaded.CertificationHeaderDialog({
            projectId: "p",
            certId: "c",
            defaultOpen: true,
            defaults: {},
          }),
        );
      childType = "";
    } else {
      env.dependencies["../lib/measurement-tree"] = {
        buildMeasurementTree: () => [{ id: "wbs", isGroup: false, depth: 0 }],
      };
      env.dependencies["./certification-measure-form"] = {
        CertificationMeasureForm: "CertificationMeasureForm",
      };
      const { CertificationMeasurementWorksheet } = load<{
        CertificationMeasurementWorksheet(p: unknown): Element;
      }>("../components/certification-measurement-sheet.tsx", env.dependencies);
      render = () =>
        env.render(() =>
          CertificationMeasurementWorksheet({
            sheet: {
              rows: [{ ...row, lineId: null }],
              groups: [],
              revision: "revision",
              sourceWarnings: ["Libro restringido"],
            },
            editable: true,
          }),
        );
      const slotEntry = nodes(render()).find((node) => node.props.onMeasure)!;
      const renderedRow = (slotEntry.type as (props: unknown) => Element)(slotEntry.props);
      const firstCell = elements(renderedRow, "TableCell")[0];
      const measure = elements(firstCell, "Button")[0];
      assert.equal(measure?.props["aria-label"], `Medir ${row.code}`);
      const trigger = {
        isConnected: true,
        disabled: false,
        focus() {
          measurementFocused = true;
        },
      };
      (measure.props.onClick as (event: unknown) => void)({ currentTarget: trigger });
      childType = "CertificationMeasureForm";
      assert.ok(text(render()).includes("Libro restringido"));
    }
    const tree = render(),
      child = childType
        ? elements(tree, childType)[0]!
        : nodes(tree).find(
            (node) =>
              typeof node.type === "function" && Object.hasOwn(node.props, "onPendingChange"),
          )!;
    assert.ok(child);
    (child.props.onPendingChange as (pending: boolean) => void)(true);
    (elements(tree, "Dialog")[0]!.props.onOpenChange as (open: boolean) => void)(false);
    assert.equal(elements(render(), "Dialog")[0]!.props.open, true);
    assert.equal(elements(render(), "DialogContent")[0]!.props.closeButtonDisabled, true);
    (child.props.onPendingChange as (pending: boolean) => void)(false);
    (elements(render(), "Dialog")[0]!.props.onOpenChange as (open: boolean) => void)(false);
    assert.equal(elements(render(), "Dialog")[0]!.props.open, false);
    if (kind === "measurement") {
      let preventedDefault = false;
      const onCloseAutoFocus = elements(render(), "DialogContent")[0]!.props.onCloseAutoFocus;
      (onCloseAutoFocus as (event: unknown) => void)({
        preventDefault() {
          preventedDefault = true;
        },
      });
      assert.equal(preventedDefault, true);
      assert.equal(measurementFocused, true);
    }
  });
}

for (const status of ["DRAFT", "ISSUED", "APPROVED"] as const) {
  test(`client ${status} cancellation follows its existing reason requirement`, () => {
    const env = environment();
    const { CertificationTotalsPanel } = load<{ CertificationTotalsPanel(p: unknown): Element }>(
      "../components/certification-totals-panel.tsx",
      env.dependencies,
    );
    const tree = env.render(() =>
      CertificationTotalsPanel({
        status,
        currency: "ARS",
        totalAmount: "10",
        canEdit: true,
        canApprove: true,
      }),
    );
    assert.equal(elements(tree, "ReasonActionButton")[0]!.props.requiresReason, status !== "DRAFT");
  });
}

test("contract header keeps notes editable but locks the dates while measurements exist", () => {
  const env = environment();
  const { CertificationHeaderDialog, CertificationEditForm } = load<{
    CertificationHeaderDialog(props: unknown): Element;
    CertificationEditForm(props: unknown): Element;
  }>("../components/certification-edit-form.tsx", env.dependencies);
  for (const periodLocked of [true, false]) {
    const tree = env.render(() =>
      CertificationHeaderDialog({
        certId: ids.cert,
        projectId: ids.project,
        defaultOpen: true,
        periodLocked,
        defaults: {
          periodStart: "2026-11-01",
          periodEnd: "2026-11-30",
          notes: "",
          internalNotes: "",
        },
      }),
    );
    const form = nodes(tree).find((element) => element.type === CertificationEditForm)!;
    assert.equal(form.props.periodLocked, periodLocked);
    assert.equal(text(tree).includes("quitá las mediciones"), periodLocked);
    const fields = CertificationEditForm(form.props);
    assert.deepEqual(
      elements(fields, "Input").map((node) => node.props.readOnly),
      [periodLocked, periodLocked],
    );
    assert.equal(elements(fields, "Textarea").length, 2);
    assert.ok(
      elements(fields, "Textarea").every((node) => !node.props.readOnly && !node.props.disabled),
    );
  }
});

test("certificate lifecycle checks the reviewed revision, catches a transport failure and rejects duplicate dispatch", async () => {
  const env = environment(),
    request = deferred<{ ok: true }>();
  let writes = 0;
  const { CertificationTotalsPanel } = load<{ CertificationTotalsPanel(p: unknown): Element }>(
    "../components/certification-totals-panel.tsx",
    env.dependencies,
  );
  const render = () =>
    env.render(() =>
      CertificationTotalsPanel({
        status: "DRAFT",
        defaultIssueDate: "2026-12-28",
        expectedRevision: "2026-12-28T14:51:00.132Z",
        currency: "ARS",
        totalAmount: "10",
        canEdit: true,
        onIssue: (date: string, revision: string) => {
          assert.equal(date, "2026-11-02");
          assert.equal(revision, "2026-12-28T14:51:00.132Z");
          writes++;
          return request.promise;
        },
      }),
    );
  const dateField = () =>
    elements(render(), "Input").find((node) => node.props.id === "cert-issue-date")!;
  assert.equal(dateField().props.value, "2026-12-28");
  assert.equal(dateField().props.max, "2026-12-28");
  const setDate = (value: string) =>
    (dateField().props.onChange as (e: unknown) => void)({ target: { value } });
  for (const invalid of ["", "2026-12-29"]) {
    setDate(invalid);
    assert.equal(eventButton(render(), "Emitir certificación").props.disabled, true);
  }
  setDate("2026-11-02");
  const tree = render();
  click(eventButton(tree, "Emitir certificación"));
  click(eventButton(tree, "Emitir certificación"));
  assert.equal(writes, 1);
  assert.equal(elements(render(), "ReasonActionButton")[0]!.props.disabled, true);
  request.reject(new Error("private lifecycle error"));
  await env.settle();
  assert.equal(dateField().props.value, "2026-11-02");
  assert.ok(text(render()).includes("No se pudo comprobar"));
  assert.equal(env.navigation.length, 0);
});

test("subcontract lifecycle preserves server and transport errors, blocks duplicate dispatch and refreshes only on success", async () => {
  const env = environment(),
    request = deferred<{ ok: true }>();
  let writes = 0,
    outcome = "transport";
  const { SubcontractActionButton } = load<{ SubcontractActionButton(p: unknown): Element }>(
    "../../subcontracts/components/subcontract-action-button.tsx",
    env.dependencies,
  );
  const render = () =>
    env.render(() =>
      SubcontractActionButton({
        label: "Activar",
        action: () => {
          writes++;
          return outcome === "transport"
            ? request.promise
            : outcome === "server"
              ? Promise.resolve({ error: "Revisá las líneas" })
              : Promise.resolve({ ok: true });
        },
      }),
    );
  const tree = render();
  click(eventButton(tree, "Activar"));
  click(eventButton(tree, "Activar"));
  assert.equal(writes, 1);
  assert.equal(elements(render(), "Button")[0]!.props.disabled, true);
  request.reject(new Error("private transport data"));
  await env.settle();
  assert.ok(text(render()).includes("No se pudo comprobar"));
  assert.equal(env.navigation.length, 0);
  outcome = "server";
  click(eventButton(render(), "Activar"));
  await env.settle();
  assert.ok(text(render()).includes("Revisá las líneas"));
  assert.equal(env.navigation.length, 0);
  outcome = "success";
  click(eventButton(render(), "Activar"));
  await env.settle();
  assert.deepEqual(env.navigation, ["refresh"]);
});

for (const scenario of [
  {
    name: "unavailable even after a partial collection",
    moneyVisible: true,
    invoice: { canCollect: false, isSettled: false, collectionStatusAvailable: false },
    collections: [
      {
        id: "collection",
        accountName: "Synthetic account",
        amount: "1",
        collectionDate: "2026-09-14",
      },
    ],
    state: "upcoming",
    label: "Saldo no disponible",
  },
  {
    name: "settled without a cash collection",
    moneyVisible: true,
    invoice: { canCollect: false, isSettled: true, collectionStatusAvailable: true },
    collections: [],
    state: "done",
    label: "Sin saldo pendiente",
  },
  {
    name: "still collectible",
    moneyVisible: true,
    invoice: { canCollect: true, isSettled: false, collectionStatusAvailable: true },
    collections: [],
    state: "current",
    label: "Cobrar",
  },
  {
    name: "related document remains outstanding",
    moneyVisible: true,
    invoice: { canCollect: false, isSettled: false, collectionStatusAvailable: true },
    collections: [],
    state: "current",
    label: "Saldo pendiente",
  },
  {
    name: "restricted AR source",
    moneyVisible: false,
    invoice: null,
    collections: [],
    state: "upcoming",
    label: "Cobranza restringida",
  },
]) {
  test(`financial trail uses service settlement evidence: ${scenario.name}`, () => {
    const env = environment();
    const { CertificationFlowTrail } = load<{ CertificationFlowTrail(p: unknown): Element }>(
      "../components/certification-flow-trail.tsx",
      env.dependencies,
    );
    const invoice = scenario.invoice
      ? { id: "invoice", code: "FAC-1", status: "ISSUED", receivableId: null, ...scenario.invoice }
      : null;
    const tree = CertificationFlowTrail({
      projectId: "project",
      status: "APPROVED",
      hasLines: true,
      currency: "ARS",
      moneyVisible: scenario.moneyVisible,
      invoice,
      collections: scenario.collections,
    });
    const steps = elements(tree, "ProcessStepper")[0]!.props.steps as Array<{
      id: string;
      state: string;
      label: string;
    }>;
    const collection = steps.find((step) => step.id === "cobrar")!;
    assert.equal(collection.state, scenario.state);
    assert.equal(collection.label, scenario.label);
    if (scenario.collections.length) assert.ok(text(tree).includes("14/09/2026"));
    assert.ok(!text(tree).includes("Cobro registrado"));
    if (scenario.invoice?.isSettled) assert.ok(text(tree).includes("Sin saldo pendiente"));
    if (
      scenario.invoice?.collectionStatusAvailable &&
      !scenario.invoice.canCollect &&
      !scenario.invoice.isSettled
    )
      assert.ok(text(tree).includes("Saldo pendiente en documentos vinculados"));
    if (!scenario.moneyVisible)
      assert.ok(text(tree).includes("El estado financiero no se puede comprobar"));
  });
}

const contractMeasurementFixture = {
  certificationId: ids.cert,
  revision: "2026-11-19T02:00:00.000Z",
  progressAvailable: true,
  currency: "ARS",
  amount: "200.00",
  totalAmount: "0.00",
  warnings: [],
  rows: [
    {
      contractItemId: ids.line,
      code: "13.10",
      name: "Cableado",
      unit: "ml",
      quantity: "999",
      amount: "160.00",
      incidencePct: "80",
      previousPct: "15.0000",
      previousAmount: "24.00",
      previousPhysicalPct: "3.0000",
      remainingAmount: "136.00",
      remainingPct: "85.0000",
      suggestedPeriodPct: "62.5000",
      suggestedPhysicalPct: "74.5000",
      periodPct: null,
      periodAmount: null,
      physicalPct: null,
    },
  ],
};

test("contract detail uses the authorized sheet only in draft and stored line amounts after issue", async () => {
  const env = pageEnvironment();
  env.current.tenantCtx.roles = ["OWNER"];
  const components = new Proxy({}, { get: (_, name) => String(name) });
  Object.assign(env.dependencies, {
    "@/lib/format": { formatDate: (date: string) => date },
    "@bloqer/config": { isStorageConfigured: () => false },
    "@/features/certifications": components,
    "@/features/certifications/components/contract-measurement-sheet": components,
    "@/features/certifications/components/contract-measurement-snapshot": components,
    "../actions": new Proxy({}, { get: () => () => assert.fail("read only") }),
  });
  const { ContractMeasurementSnapshot } = load<{
    ContractMeasurementSnapshot(p: unknown): Element;
  }>("../components/contract-measurement-snapshot.tsx", env.dependencies);
  const cert = {
    ...env.cert,
    status: "DRAFT",
    currency: "ARS",
    totalAmount: "100.00",
    contractSheetId: "sheet",
    updatedAt: new Date("2026-11-19T01:59:59.000Z"),
    periodStart: "2026-11-01",
    periodEnd: "2026-11-30",
    lines: [
      {
        id: ids.line,
        wbsNode: { code: "13.10", name: "Cableado", unit: "ml" },
        contractPeriodPct: "62.5000",
        physicalPct: "10.0000",
        previousQty: "0",
        currentQty: "624.3750",
        unitSalePriceSnapshot: "0.1602",
        periodAmount: "100.00",
      },
    ],
  };
  let reads = 0;
  Object.assign(env.services, {
    getTenantModuleGate: async () => ({ isEnabled: () => true }),
    getCertificationById: async () => cert,
    getActiveInvoiceForCertification: async () => null,
    listCertificationCollectionAccounts: async () => [],
    listEntityDocuments: async () => [],
    getCertificationMeasurementSheet: async () =>
      assert.fail("operational editor must stay hidden"),
    contractCertificateAiAvailable: () => true,
    getContractMeasurementSheet: async () => {
      reads++;
      return contractMeasurementFixture;
    },
  });
  const { default: Page } = load<{ default(p: unknown): Promise<Element> }>(
    "../../../app/(app)/proyectos/[id]/certificaciones/[certId]/page.tsx",
    env.dependencies,
  );
  const page = () =>
    Page({
      params: Promise.resolve({ id: ids.project, certId: ids.cert }),
      searchParams: Promise.resolve({}),
    });
  const draft = await page();
  assert.equal(elements(draft, "CertificationHeaderDialog")[0]!.props.periodLocked, true);
  assert.equal(
    elements(draft, "CertificationTotalsPanel")[0]!.props.expectedRevision,
    cert.updatedAt.toISOString(),
  );
  assert.equal(elements(draft, "ContractMeasurementSheet")[0]!.props.editable, true);
  assert.equal(
    typeof elements(draft, "ContractMeasurementSheet")[0]!.props.certificateAiAction,
    "function",
  );
  assert.equal(elements(draft, "CertificationMeasurementWorksheet").length, 0);
  cert.status = "ISSUED";
  const issued = await page();
  assert.equal(reads, 1);
  assert.equal(elements(issued, "ContractMeasurementSheet").length, 0);
  const snapshot = ContractMeasurementSnapshot(
    elements(issued, "ContractMeasurementSnapshot")[0]!.props,
  );
  assert.match(text(snapshot), /13\.10.*Cableado.*62,5%.*10%.*100,00/);
  assert.equal(elements(snapshot, "Button").length, 0);
  cert.status = "APPROVED";
  cert.totalAmount = "0.00";
  const zero = await page();
  assert.match(text(zero), /sin importe para facturar/);
  assert.doesNotMatch(text(zero), /Crear borrador de factura|pendiente de facturación/);
  cert.totalAmount = "0.01";
  assert.match(text(await page()), /Crear borrador de factura/);
});

test("contract measurement keeps the suggestion optional, respects revision and saves both percentages once", async () => {
  const env = environment();
  env.dependencies["./contract-measurement-import"] = { ContractMeasurementImport: "Import" };
  env.dependencies["@/components/ui/decimal-input"] = {
    DecimalInput: "DecimalInput",
    reportInvalidDecimalInputs: () => true,
  };
  const { ContractMeasurementSheet } = load<{ ContractMeasurementSheet(p: unknown): Element }>(
    "../components/contract-measurement-sheet.tsx",
    env.dependencies,
  );
  const writes: validators.SaveContractMeasurementInput[] = [];
  const sheet = { ...contractMeasurementFixture };
  const render = () =>
    env.render(() => {
      const root = ContractMeasurementSheet({
        sheet,
        editable: true,
        saveAction: async (input: validators.SaveContractMeasurementInput) => {
          writes.push(input);
          return { ok: true, revision: "new", warnings: [], totalAmount: "100.00" };
        },
      });
      const modal = nodes(root).find((node) => typeof node.type === "function" && node.props.row);
      return { root, form: modal ? (modal.type as (p: unknown) => Element)(modal.props) : null };
    });
  const open = () =>
    (eventButton(render().root, "Medir").props.onClick as (e: unknown) => void)({
      currentTarget: {},
    });
  open();
  assert.equal(elements(render().form, "DecimalInput")[0]!.props.value, "");
  click(eventButton(render().form!, "Usar sugerencia"));
  assert.ok(text(render().form).includes(formatMoney.formatMoneyAmount("100.00", "ARS")));
  assert.equal(writes.length, 0);
  sheet.revision = "2026-11-19T03:00:00.000Z";
  click(eventButton(render().form!, "Guardar medición"));
  assert.match(text(render().root), /borrador cambió/);
  assert.equal(writes.length, 0);
  click(eventButton(render().form!, "Cancelar"));
  open();
  click(eventButton(render().form!, "Usar sugerencia"));
  const physical = elements(render().form, "DecimalInput")[1]!;
  (physical.props.onValueChange as (value: string) => void)("10.1234");
  const save = eventButton(render().form!, "Guardar medición");
  click(save);
  click(save);
  await env.settle();
  assert.equal(writes.length, 1);
  assert.deepEqual(validators.saveContractMeasurementSchema.parse(writes[0]), {
    certificationId: ids.cert,
    expectedRevision: sheet.revision,
    rows: [
      {
        contractItemId: ids.line,
        included: true,
        previousPct: "15.0000",
        periodPct: "62.5000",
        physicalPct: "10.1234",
      },
    ],
  });
  assert.deepEqual(env.navigation, ["refresh"]);
});

test("XLSX measurement review needs individual selection, physical percentage and separate confirmation", async () => {
  const env = environment();
  env.dependencies["@/components/ui/decimal-input"] = {
    DecimalInput: "DecimalInput",
    reportInvalidDecimalInputs: () => true,
  };
  const { ContractMeasurementImport } = load<{ ContractMeasurementImport(p: unknown): Element }>(
    "../components/contract-measurement-import.tsx",
    env.dependencies,
  );
  const file = { name: "acta.xlsx", size: 300 };
  const writes: unknown[] = [];
  const reviewed: unknown[] = [];
  const errors: (string | null)[] = [];
  const sheet = contractMeasurementFixture;
  const row = sheet.rows[0]!;
  const source = {
    code: row.code,
    name: row.name,
    sourceRow: 6,
    previousPct: row.previousPct,
    periodPct: "25.0000",
    cumulativePct: "40.0000",
    periodAmount: "40.00",
  };
  const proposedInput = {
    certificationId: ids.cert,
    expectedRevision: sheet.revision,
    rows: [
      {
        contractItemId: ids.line,
        included: true,
        previousPct: row.previousPct,
        periodPct: source.periodPct,
        physicalPct: "7.1234",
      },
    ],
  };
  const render = () =>
    env.render(() => {
      const { pending, run } = env.hook.useOperationalAction();
      return ContractMeasurementImport({
        sheet,
        mode: "xlsx",
        pending,
        run,
        setError: (message: string | null) => errors.push(message),
        blocksAction: async (form: FormDataStub) => {
          assert.equal(form.get("file"), file);
          return { blocks: [{ startColumn: "G", label: "Noviembre 2026" }] };
        },
        reviewAction: async (
          form: FormDataStub,
          options: { reviewed: unknown[]; expectedRevision: string; blockStartColumn: string },
        ) => {
          assert.equal(form.get("file"), file);
          assert.equal(options.blockStartColumn, "G");
          assert.equal(options.expectedRevision, sheet.revision);
          reviewed.push(...options.reviewed);
          return {
            preview: {
              warnings: [],
              errors: [],
              revision: sheet.revision,
              periodAmount: "50.00",
              review: [{ ...row, source, issues: [] }],
              proposedInput: options.reviewed.length ? proposedInput : null,
              selectedAmount: options.reviewed.length ? "40.00" : null,
            },
          };
        },
        save: (input: unknown) => writes.push(input),
      });
    });
  (elements(render(), "Input")[0]!.props.onChange as (e: unknown) => void)({
    target: { files: [file] },
  });
  click(eventButton(render(), "Leer períodos"));
  await env.settle();
  (elements(render(), "Select")[0]!.props.onValueChange as (value: string) => void)("G");
  click(eventButton(render(), "Comparar acta"));
  await env.settle();
  assert.equal(elements(render(), "Checkbox")[0]!.props.checked, false);
  assert.equal(eventButton(render(), "Revisar selección (0)").props.disabled, true);
  (elements(render(), "Checkbox")[0]!.props.onCheckedChange as (checked: boolean) => void)(true);
  click(eventButton(render(), "Revisar selección (1)"));
  assert.match(errors.at(-1) ?? "", /porcentaje físico/);
  assert.equal(reviewed.length, 0);
  (elements(render(), "DecimalInput")[0]!.props.onValueChange as (value: string) => void)("7.1234");
  assert.equal(errors.at(-1), null, "editing a percentage clears the stale validation error");
  click(eventButton(render(), "Revisar selección (1)"));
  await env.settle();
  assert.deepEqual(JSON.parse(JSON.stringify(reviewed)), [
    { contractItemId: ids.line, periodPct: "25.0000", physicalPct: "7.1234" },
  ]);
  assert.match(text(render()), /Total del acta completa.*50,00.*Total seleccionado.*40,00/);
  assert.equal(writes.length, 0);
  click(eventButton(render(), "Guardar partidas confirmadas"));
  assert.deepEqual(writes, [proposedInput]);
});

test("XLSX only applies an authorized physical suggestion on request and preserves the acta's economic rate", async () => {
  const env = environment();
  env.dependencies["@/components/ui/decimal-input"] = {
    DecimalInput: "DecimalInput",
    reportInvalidDecimalInputs: () => true,
  };
  const { ContractMeasurementImport } = load<{ ContractMeasurementImport(p: unknown): Element }>(
    "../components/contract-measurement-import.tsx",
    env.dependencies,
  );
  const row = {
    ...contractMeasurementFixture.rows[0]!,
    suggestedPhysicalPct: "74.5123" as string | null,
  };
  const sheet = { ...contractMeasurementFixture, rows: [row], progressAvailable: false };
  const source = {
    code: row.code,
    name: row.name,
    previousPct: "15",
    periodPct: "25.0000",
    cumulativePct: "40",
    periodAmount: "40.00",
  };
  const reviewed: unknown[] = [];
  const writes: unknown[] = [];
  const render = () =>
    env.render(() => {
      const { pending, run } = env.hook.useOperationalAction();
      return ContractMeasurementImport({
        sheet,
        mode: "xlsx",
        pending,
        run,
        setError: (value: unknown) => assert.equal(value, null),
        blocksAction: async () => ({ blocks: [{ startColumn: "G", label: "Noviembre" }] }),
        reviewAction: async (_form: FormDataStub, options: { reviewed: unknown[] }) => {
          reviewed.push(...options.reviewed);
          return {
            preview: {
              warnings: [],
              errors: [],
              revision: sheet.revision,
              periodAmount: "40.00",
              review: [{ ...row, source, issues: [] }],
              proposedInput: options.reviewed.length ? { rows: options.reviewed } : null,
              selectedAmount: options.reviewed.length ? "40.00" : null,
            },
          };
        },
        save: (input: unknown) => writes.push(input),
      });
    });
  (elements(render(), "Input")[0]!.props.onChange as (e: unknown) => void)({
    target: { files: [{ name: "acta.xlsx", size: 300 }] },
  });
  click(eventButton(render(), "Leer períodos"));
  await env.settle();
  (elements(render(), "Select")[0]!.props.onValueChange as (value: string) => void)("G");
  click(eventButton(render(), "Comparar acta"));
  await env.settle();
  const apply = () => eventButton(render(), "Usar sugerencia física");
  assert.doesNotMatch(text(render()), /Físico sugerido/);
  sheet.progressAvailable = true;
  assert.match(text(render()), /Libro de obra · Físico sugerido 74,5123%/);
  assert.equal(apply(), undefined);
  (elements(render(), "Checkbox")[0]!.props.onCheckedChange as (checked: boolean) => void)(true);
  assert.equal(elements(render(), "DecimalInput")[0]!.props.value, "");
  row.suggestedPhysicalPct = null;
  assert.equal(apply(), undefined);
  row.suggestedPhysicalPct = "74.5123";
  row.previousPhysicalPct = "4.0000";
  assert.equal(apply(), undefined);
  row.previousPhysicalPct = "3.0000";
  sheet.revision = "changed";
  assert.equal(apply(), undefined);
  sheet.revision = contractMeasurementFixture.revision;
  const button = apply();
  assert.equal(button.props.type, "button");
  assert.match(String(button.props.className), /min-h-11.*whitespace-normal/);
  click(button);
  assert.equal(elements(render(), "DecimalInput")[0]!.props.value, "74.5123");
  assert.equal(reviewed.length, 0);
  click(eventButton(render(), "Revisar selección (1)"));
  await env.settle();
  assert.deepEqual(JSON.parse(JSON.stringify(reviewed)), [
    { contractItemId: ids.line, periodPct: "25.0000", physicalPct: "74.5123" },
  ]);
  assert.equal(apply(), undefined);
  assert.equal(writes.length, 0);
  click(eventButton(render(), "Guardar partidas confirmadas"));
  assert.equal(writes.length, 1);
});

test("certificate PDF presents cumulative evidence and never offers a write", async () => {
  const env = environment();
  const { ContractMeasurementImport } = load<{ ContractMeasurementImport(p: unknown): Element }>(
    "../components/contract-measurement-import.tsx",
    env.dependencies,
  );
  const render = () =>
    env.render(() => {
      const { pending, run } = env.hook.useOperationalAction();
      return ContractMeasurementImport({
        sheet: contractMeasurementFixture,
        mode: "pdf",
        pending,
        run,
        setError: (message: string | null) => assert.equal(message, null),
        certificateAction: async () => ({
          preview: {
            warnings: ["Revisar acopio"],
            isStockpiling: true,
            certificateAmount: "31.00",
            items: [{ code: "13.10", name: "Cableado", sourcePage: 2, cumulativePct: "42.00" }],
          },
        }),
        save: () => assert.fail("PDF must not update the draft"),
      });
    });
  (elements(render(), "Input")[0]!.props.onChange as (e: unknown) => void)({
    target: { files: [{ name: "cert.pdf", size: 500 }] },
  });
  click(eventButton(render(), "Leer certificado"));
  await env.settle();
  const tree = render();
  const detail = nodes(tree).find((node) => typeof node.type === "function" && node.props.data)!;
  const evidence = (detail.type as (p: unknown) => Element)(detail.props);
  assert.match(text(evidence), /31,00.*Revisar acopio.*13\.10.*Acumulado 42%/);
  assert.equal(elements(evidence, "Button").length, 0);
  assert.deepEqual(elements(tree, "Button").map(text), ["Leer certificado", "Cerrar"]);
});

test("optional certificate AI requires consent for each PDF and has no mutation or automatic retry", async () => {
  const env = environment();
  env.dependencies["@/lib/use-ai-quota-cooldown"] = {
    useAiQuotaCooldown: () => ({ blocked: false, isBlocked: () => false }),
  };
  const { CertificateAiReview } = load<{ CertificateAiReview(p: unknown): Element }>(
    "../components/certificate-ai-review.tsx",
    env.dependencies,
  );
  let file = { name: "test.pdf", type: "application/pdf", size: 110 };
  const calls: FormDataStub[] = [];
  const render = () =>
    env.render(() => {
      const { pending, run } = env.hook.useOperationalAction();
      return CertificateAiReview({
        file,
        revision: "test-revision",
        pending,
        run,
        setError: (message: string | null) => assert.equal(message, null),
        action: async (form: FormDataStub) => {
          calls.push(form);
          return {
            preview: {
              periodStart: null,
              periodEnd: null,
              currency: "ARS",
              contractAmount: "110.00",
              certificateAmount: "85.00",
              hasStockpiling: true,
              warnings: ["Verificar acopio"],
              lines: [
                { code: "01.10", name: "Cableado", page: 1, stockpilingPct: "40", issues: [] },
              ],
            },
          };
        },
      });
    });
  const read = () => eventButton(render(), "Revisar PDF con IA");
  const consent = () =>
    (elements(render(), "Checkbox")[0]!.props.onCheckedChange as (v: boolean) => void)(true);
  click(read());
  assert.equal(calls.length, 0);
  consent();
  file = { ...file };
  assert.equal(read().props.disabled, true);
  consent();
  const button = read();
  click(button);
  click(button);
  await env.settle();
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.get("file"), file);
  assert.equal(calls[0]!.get("consent"), "yes");
  assert.equal(calls[0]!.get("revision"), "test-revision");
  assert.match(text(render()), /Verificar acopio.*01\.10.*Página 1.*Acopio 40,0000/);
  assert.deepEqual(elements(render(), "Button").map(text), ["Revisar PDF con IA"]);
  assert.equal(read().props.disabled, true);
  file = { ...file };
  assert.doesNotMatch(text(render()), /Verificar acopio/);
});
