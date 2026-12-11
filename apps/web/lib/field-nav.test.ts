import assert from "node:assert/strict";
import { test } from "node:test";
import { isFieldImmersivePath } from "./field-immersive-routes";
import { isPendingInboxPath } from "./field-pending-path";
import { fieldQuickActionHref, listFieldQuickActions } from "./field-quick-actions";

test("immersive paths hide bottom nav", () => {
  assert.equal(isFieldImmersivePath("/proyectos/abc/libro-obra/nuevo"), true);
  assert.equal(isFieldImmersivePath("/proyectos/abc/solicitudes-compra/nueva"), true);
  assert.equal(isFieldImmersivePath("/proyectos/abc/cuentas-por-pagar/pay1/pagar"), true);
  assert.equal(isFieldImmersivePath("/finanzas/cuentas-por-pagar/pay1/pagar"), true);
  assert.equal(isFieldImmersivePath("/proyectos/abc/cuentas-por-cobrar/rec1/cobrar"), true);
  assert.equal(isFieldImmersivePath("/finanzas/cuentas-por-cobrar/rec1/cobrar"), true);
  assert.equal(isFieldImmersivePath("/proyectos/abc/cuentas-por-pagar"), false);
  assert.equal(isFieldImmersivePath("/proyectos/abc/cuentas-por-cobrar"), false);
  assert.equal(isFieldImmersivePath("/proyectos/abc/ordenes-compra/po1/recepciones/nueva"), true);
  assert.equal(isFieldImmersivePath("/proyectos/abc/libro-obra"), false);
  assert.equal(isFieldImmersivePath("/dashboard"), false);
});

test("VIEWER has no field create actions", () => {
  const actions = listFieldQuickActions(["VIEWER"], () => true, true);
  assert.equal(actions.length, 0);
});

test("PROJECT_MANAGER can create parte and SC but not consumption", () => {
  const ids = listFieldQuickActions(["PROJECT_MANAGER"], () => true, true).map((a) => a.id);
  assert.equal(ids.includes("jobsiteLog"), true);
  assert.equal(ids.includes("purchaseRequest"), true);
  assert.equal(ids.includes("document"), true);
  assert.equal(ids.includes("consumption"), false);
});

test("OWNER can register consumption and field + does not include Pagar or Cobrar", () => {
  const ids = listFieldQuickActions(["OWNER"], () => true).map((a) => a.id);
  assert.equal(ids.includes("consumption"), true);
  assert.equal(ids.includes("jobsiteLog"), true);
  assert.equal(
    ids.some((id) => id.toLowerCase().includes("pay") || id.toLowerCase().includes("pago")),
    false,
  );
  assert.equal(
    ids.some((id) => id.toLowerCase().includes("cobr") || id.toLowerCase().includes("collect")),
    false,
  );
});

test("Registrar consumo opens the existing project consumption form", () => {
  assert.equal(fieldQuickActionHref("abc", "consumption"), "/proyectos/abc/consumos?create=1");
});

test("a disabled PROJECTS module removes document uploads while retaining other enabled Field actions", () => {
  const ids = listFieldQuickActions(["OWNER"], (module) => module !== "PROJECTS", true).map((action) => action.id);
  assert.equal(ids.includes("document"), false);
  assert.equal(ids.includes("jobsiteLog"), true);
  assert.equal(ids.includes("purchaseRequest"), true);
  assert.equal(ids.includes("consumption"), true);
});

test("pending inbox paths include company and project routes", () => {
  assert.equal(isPendingInboxPath("/pendientes"), true);
  assert.equal(isPendingInboxPath("/proyectos/abc/pendientes"), true);
  assert.equal(isPendingInboxPath("/proyectos/abc"), false);
  assert.equal(isPendingInboxPath("/proyectos/abc/pendientes/extra"), false);
  assert.equal(isPendingInboxPath("/foo/pendientes"), false);
  assert.equal(isPendingInboxPath("/notificaciones"), false);
});
