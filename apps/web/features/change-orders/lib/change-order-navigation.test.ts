import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { isUuid } from "@bloqer/utils";
import * as validators from "@bloqer/validators";
import { loadPageModule, nodes } from "../../../lib/testing/page-module";
import * as orderView from "./change-order-view";

const id = randomUUID(), contractId = randomUUID(), source = randomUUID(), other = randomUUID(), orderId = randomUUID();
const params = { id, contractId, changeOrderId: orderId, rfiId: source };
const base = "/proyectos/" + id;
const context = async () => ({ actorUserId: "user" });
const noop = () => {};
const contract = { id: contractId, currency: "ARS", canCreateAddendum: true };
const order = { id: orderId, status: "SUBMITTED", contract, canCreateAddendum: true, lines: [], history: [],
  description: "Cambio", currency: "ARS", estimatedCostDelta: "10.00" };
const options = { rfis: [{ id: source, subject: "Plano" }, { id: other, subject: "Plano" }], canCreate: true,
  items: [{ id: "item", currency: "ARS" }], currencies: ["ARS"], contracts: [], canViewContracts: true };
const rfi = { id: source, raisedToUserId: "user", raisedByUserId: "user", subject: "Plano", history: [],
  status: "SUBMITTED", dueDate: "2026-12-11", changeOrders: [] };

function load(file: string, services: Record<string, unknown> = {}) {
  return loadPageModule(new URL("../../../app/(app)/proyectos/[id]/" + file, import.meta.url), {
    "@bloqer/utils": { isUuid }, "@bloqer/validators": validators,
    "@bloqer/services": {
      getProjectChangeOrders: async () => ({ rows: [order, { ...order, id: other, status: "APPLIED" }] }),
      getProjectChangeOrder: async () => order, getChangeOrderOptions: async () => options,
      getProjectContract: async () => contract, getProjectRfi: async () => rfi,
      getProjectRfiWorkspace: async () => ({ rows: [rfi] }), ...services,
    },
    "next/cache": { revalidatePath: noop },
    "next/navigation": { notFound: () => { throw new Error("not found"); } },
    "@/lib/project-operation-context": { projectOperationContext: context },
    "@/lib/project-route": { isProjectIdSegment: isUuid },
    "@/lib/format": { formatDateTime: String, formatDbDate: String },
    "@/lib/format-money": { formatMoneyAmount: String },
    "@/features/change-orders/lib/change-order-view": orderView,
    "@/features/contracts/lib/contract-view": { contractContext: context, contractReference: String, addendumStatusLabels: {} },
    "@/features/rfis/lib/rfi-view": { rfiContext: context, rfiStatusLabels: {}, rfiViews: [
      { key: "todas" }, { key: "entrada" }, { key: "salida" }, { key: "agenda" },
    ] },
    "../actions": { createChangeOrderAction: noop, transitionChangeOrderAction: noop, changeRfiStateAction: noop },
    "../../../actions": { createAddendumAction: noop },
  });
}

function draft() {
  const data = new FormData();
  for (const [key, value] of Object.entries({ id: orderId, version: "a".repeat(64), impact: "contractual", contractId,
    sourceRfiId: source, description: "Ampliación", currency: "ARS", costItemId: randomUUID(),
    estimatedUnitCost: "2.4321", quantityDelta: "-1.2345" })) data.set(key, value);
  return data;
}

test("create and edit reject ambiguous impact, source and line columns before writing", async () => {
  const writes: { requiresAddendum: boolean; lines: { quantityDelta: string }[] }[] = [];
  function save(input: typeof writes[number]) { writes.push(input); return { id: orderId }; }
  const actions = load("ordenes-cambio/actions.ts", {
    createProjectChangeOrder: save,
    updateProjectChangeOrder: (_project: string, _order: string, input: typeof writes[number]) => save(input),
  });
  for (const submit of [(data: FormData) => actions.createChangeOrderAction!(id, data),
    (data: FormData) => actions.updateChangeOrderAction!(id, orderId, data)]) {
    for (const mutate of [
      (data: FormData) => { data.delete("impact"); data.delete("contractId"); },
      (data: FormData) => data.set("impact", "unknown"),
      (data: FormData) => data.append("impact", "internal"),
      (data: FormData) => data.append("sourceRfiId", other),
      (data: FormData) => data.append("quantityDelta", "500"),
      (data: FormData) => data.append("estimatedUnitCost", "300"),
      (data: FormData) => data.set("description", new Blob(["archivo"])),
    ]) {
      const data = draft();
      mutate(data);
      const before = writes.length;
      assert.ok((await submit(data) as { error?: string }).error);
      assert.equal(writes.length, before);
    }
    await submit(draft());
    assert.equal(writes.at(-1)?.requiresAddendum, true);
    assert.equal(writes.at(-1)?.lines[0]?.quantityDelta, "-1.2345");
  }
  assert.equal(writes.length, 2);
});

test("changing the source on the same route starts an independent order or addendum", async () => {
  for (const [file, field, component] of [
    ["ordenes-cambio/nueva/page.tsx", "consulta", "ChangeOrderForm"],
    ["contratos/[contractId]/adendas/nueva/page.tsx", "ordenCambio", "ContractDraftForm"],
  ] as const) {
    const page = load(file, { getProjectChangeOrder: async (_id: string, ref: string) => ({ ...order, id: ref }) });
    async function formKey(ref: string) {
      const tree = nodes(await page.default!({ params, searchParams: { [field]: ref } }));
      return tree.find(node => node.type === component)!.key;
    }
    assert.notEqual(await formKey(source), await formKey(other));
    assert.equal(await formKey(source), await formKey(source));
  }
});

test("order and inquiry detail pages keep the selected tray and only accept known return views", async () => {
  for (const [area, detail, record, views, label] of [
    ["ordenes-cambio", "[changeOrderId]", orderId, ["pendientes"], "Volver a órdenes de cambio"],
    ["consultas-tecnicas", "[rfiId]", source, ["entrada", "salida", "agenda"], "Volver a consultas"],
  ] as const) {
    const list = load(area + "/page.tsx");
    const page = load(area + "/" + detail + "/page.tsx");
    for (const vista of [...views, "https://outside.example", undefined]) {
      const props = { params, searchParams: { vista } };
      const suffix = vista && !vista.startsWith("https") ? "?vista=" + vista : "";
      const path = base + "/" + area;
      const rows = nodes(await list.default!(props)).flatMap(node =>
        typeof node.type === "function" ? nodes(node.type(node.props)) : [node]);
      assert.ok(rows.some(node => node.props.href === path + "/" + record + suffix));
      if (vista === "pendientes") assert.ok(!rows.some(node => String(node.props.href).includes(other)));
      const tree = nodes(await page.default!(props));
      assert.equal(tree.find(node => node.props.children === label)?.props.href, path + suffix);
    }
  }
});

test("the order form distinguishes equal subjects, unavailable contracts and missing contract permissions", () => {
  const { ChangeOrderForm } = loadPageModule(new URL("../components/change-order-form.tsx", import.meta.url), {
    "next/navigation": { useRouter: () => ({}) },
    "@/lib/media-query": { useHasMounted: () => true },
    "react": {
      useState: (value: unknown) => [typeof value === "function" ? value() : value, noop],
      useId: () => "draft", useTransition: () => [false, noop],
    },
  });
  const existing = { ...order, requiresAddendum: true, sourceRfi: null };
  const tree = nodes(ChangeOrderForm!({ projectId: id, existing, options }));
  const sources = tree.filter(node => node.type === "option" && (node.props.value === source || node.props.value === other));
  assert.equal(sources.length, 2);
  assert.notDeepEqual(sources[0]!.props.children, sources[1]!.props.children);
  assert.equal(tree.find(node => node.type === "option" && node.props.value === contractId)?.props.disabled, true);
  assert.equal(tree.find(node => node.props.type === "submit")?.props.disabled, true);
  assert.ok(tree.some(node => node.props.role === "alert"));
  const linked = nodes(ChangeOrderForm!({ projectId: id, existing: { ...existing, contract: null, requiresAddendum: false },
    initialSource: source, options: { ...options, canViewContracts: false } }));
  assert.equal(linked.find(node => node.props.value === "contractual")?.props.disabled, true);
  assert.ok(linked.some(node => node.props.href === base + "/consultas-tecnicas/" + source));
  assert.equal(linked.find(node => node.props.type === "submit")?.props.disabled, false);
});

test("a disappeared optional contract can still be explicitly removed after a refresh", () => {
  const state: unknown[] = [];
  let cursor = 0;
  const { ChangeOrderForm } = loadPageModule(new URL("../components/change-order-form.tsx", import.meta.url), {
    "next/navigation": { useRouter: () => ({}) },
    "@/lib/media-query": { useHasMounted: () => true },
    "react": {
      useState: (initial: unknown) => {
        const index = cursor++;
        if (index >= state.length) state.push(typeof initial === "function" ? initial() : initial);
        return [state[index], (value: unknown) => { state[index] = value; }];
      },
      useId: () => "draft", useTransition: () => [false, noop],
    },
  });
  function render(contracts: (typeof contract)[]) {
    cursor = 0;
    const tree = nodes(ChangeOrderForm!({ projectId: id, options: { ...options, contracts }, initialSource: source }));
    const select = tree.find(node => node.props.name === "contractId");
    return {
      disabled: tree.find(node => node.props.type === "submit")?.props.disabled,
      change: (value: string) => (select!.props.onChange as (event: unknown) => void)({ target: { value } }),
    };
  }
  render([contract]).change(contractId);
  const refreshed = render([]);
  assert.equal(refreshed.disabled, true);
  refreshed.change("");
  assert.equal(render([]).disabled, false);
});

test("the detail explains cancelled addenda without offering preparation to a reader", async () => {
  for (const canCreateAddendum of [true, false]) {
    const page = load("ordenes-cambio/[changeOrderId]/page.tsx", {
      getProjectChangeOrder: async () => ({ ...order, requiresAddendum: true, status: "APPROVED", canCreateAddendum,
        addenda: [{ id: other, status: "CANCELLED" }] }),
    });
    const tree = nodes(await page.default!({ params, searchParams: {} }));
    assert.equal(tree.some(node => node.props.children === "Preparar adenda"), canCreateAddendum);
    assert.ok(tree.some(node => String(node.props.children).includes(canCreateAddendum ? "prepará una adenda" : "no esté cancelada")));
  }
});
