import assert from "node:assert/strict";
import { test } from "node:test";

import { ensureBundledKnowledgeLoaded } from "./ensure-bundled";
import { searchKnowledge } from "./search";

test("the knowledge tool's default excerpts contain the operator's navigation route", () => {
  assert.equal(ensureBundledKnowledgeLoaded(), true);
  const cases = [
    ["¿Cómo cambio de obra?", "Cambiar de obra"],
    ["¿Dónde respondo una consulta?", "Seguimiento técnico → Consultas técnicas"],
    ["¿Dónde registro el consumo?", "Inventario y consumos → Consumos"],
  ] as const;

  for (const [question, route] of cases) {
    // search_bloqer_knowledge exposes six document fragments of up to 500 characters.
    const excerpts = searchKnowledge(question, { k: 6 }).map((hit) => hit.text.slice(0, 500));
    assert.ok(excerpts.some((excerpt) => excerpt.includes(route)), question);
  }
});
