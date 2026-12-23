import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DocumentIntakeMatches } from "./document-intake-matches";

type Result = ComponentProps<typeof DocumentIntakeMatches>["result"];
const scopeNotice = "Comprobación limitada a documentos que podés consultar";

function render(overrides: Partial<Result>) {
  return renderToStaticMarkup(createElement(DocumentIntakeMatches, {
    result: { referenceChecked: true, sameFile: false, issuerMismatch: false, matches: [], scopeNotice, ...overrides },
    hrefFor: (id, projectId) => `/${projectId ?? "empresa"}/${id}`,
  }));
}

test("a cancelled invoice remains an accessible antecedent, without a duplicate warning", () => {
  const html = render({ matches: [
    { id: "previous", number: 8, documentKind: "INVOICE", status: "CANCELLED", projectId: null },
  ] });
  assert.ok(html.includes(scopeNotice));
  assert.match(html, /Antecedente anulado/);
  assert.match(html, /href="\/empresa\/previous"/);
  assert.match(html, /FP-00008/);
  assert.doesNotMatch(html, /Posible duplicado/);
});

test("current matches link to their own projects and keep file and issuer warnings separate", () => {
  const html = render({ sameFile: true, issuerMismatch: true, matches: [
    { id: "draft", number: 25, documentKind: "CREDIT_NOTE", status: "DRAFT", projectId: "first" },
    { id: "issued", number: 26, documentKind: "CREDIT_NOTE", status: "ISSUED", projectId: "second" },
  ] });
  assert.equal(html.match(/Posible duplicado/g)?.length, 2);
  assert.match(html, /href="\/first\/draft"[^>]*>NC-00025/);
  assert.match(html, /href="\/second\/issued"[^>]*>NC-00026/);
  assert.match(html, /Ya se cargó este mismo archivo/);
  assert.match(html, /CUIT del original difiere/);
});

test("an unchecked reference is distinct from an empty search within the authorized scope", () => {
  const unchecked = render({ referenceChecked: false });
  const checked = render({});
  for (const html of [unchecked, checked]) {
    assert.ok(html.includes(scopeNotice));
    assert.doesNotMatch(html, /href=|Posible duplicado/);
  }
  assert.match(unchecked, /incompleta o sin confirmar/);
  assert.doesNotMatch(unchecked, /No se encontraron coincidencias/);
  assert.match(checked, /No se encontraron coincidencias en las referencias disponibles/);
});
