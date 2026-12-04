import assert from "node:assert/strict";
import { test } from "node:test";
import { fieldPendingEmptyObraCta } from "./field-pending-empty-cta";

const a = { id: "a", code: "DEMO-001" };
const b = { id: "b", code: "DEMO-002" };

test("empty CTA uses the filtered or locked project", () => {
  const cta = fieldPendingEmptyObraCta({
    canViewProjects: true,
    projectId: "b",
    projects: [a, b],
    lastProjectId: "a",
  });
  assert.ok(cta);
  assert.equal(cta.href, "/proyectos/b");
  assert.equal(cta.label, "Volver a DEMO-002");
});

test("empty CTA uses the only project", () => {
  const cta = fieldPendingEmptyObraCta({
    canViewProjects: true,
    projectId: undefined,
    projects: [a],
    lastProjectId: null,
  });
  assert.ok(cta);
  assert.equal(cta.href, "/proyectos/a");
  assert.equal(cta.label, "Volver a DEMO-001");
});

test("empty CTA uses last visited obra without calling it mi obra", () => {
  const cta = fieldPendingEmptyObraCta({
    canViewProjects: true,
    projectId: undefined,
    projects: [a, b],
    lastProjectId: "a",
  });
  assert.ok(cta);
  assert.equal(cta.href, "/proyectos/a");
  assert.equal(cta.label, "Ir a DEMO-001");
});

test("empty CTA falls back to the project list", () => {
  const cta = fieldPendingEmptyObraCta({
    canViewProjects: true,
    projectId: undefined,
    projects: [a, b],
    lastProjectId: null,
  });
  assert.ok(cta);
  assert.equal(cta.href, "/proyectos");
  assert.equal(cta.label, "Ver proyectos");
});

test("empty inboxes never send users to an inaccessible project overview or list", () => {
  for (const projectId of [undefined, "b"]) {
    assert.equal(fieldPendingEmptyObraCta({
      canViewProjects: false, projectId, projects: [a, b], lastProjectId: "a",
    }), null);
  }
});
