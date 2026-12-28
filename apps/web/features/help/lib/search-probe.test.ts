/**
 * Probe suite: hit-count budgets + Argentine colloquialisms.
 * Run: node --import tsx --test search-probe.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { HELP_ARTICLES } from "./catalog";
import { searchHelpArticles } from "./search";

const MAX_HITS = 8;

/** Queries that should stay tight (few results, sensible top hit). */
const TIGHT_QUERIES: { q: string; max: number; topSlugIncludes?: string }[] = [
  { q: "aprobar orden de compra", max: 5, topSlugIncludes: "orden-de-compra" },
  { q: "cargar proveedor", max: 4, topSlugIncludes: "proveedor" },
  { q: "pagar sueldo", max: 4, topSlugIncludes: "sueldo" },
  { q: "comprar material", max: 6, topSlugIncludes: "circuito-comprar" },
  { q: "cobrar factura", max: 5, topSlugIncludes: "cobrar" },
  { q: "conciliar banco", max: 4, topSlugIncludes: "conciliar" },
  { q: "cerrar el mes", max: 3, topSlugIncludes: "cerrar" },
  { q: "parte diario", max: 3, topSlugIncludes: "libro" },
  { q: "transferir plata", max: 4, topSlugIncludes: "transferir" },
  { q: "dar de alta un proveedor", max: 4, topSlugIncludes: "proveedor" },
  { q: "ingresar mercaderia", max: 4, topSlugIncludes: "recibir" },
  { q: "remito", max: 4, topSlugIncludes: "recibir" },
  { q: "boleta", max: 5 },
  { q: "caja chica", max: 5 },
  { q: "liquidacion de sueldos", max: 4, topSlugIncludes: "sueldo" },
  { q: "haberes", max: 4, topSlugIncludes: "sueldo" },
  { q: "comitente", max: 3, topSlugIncludes: "cliente" },
  { q: "mandante", max: 3, topSlugIncludes: "cliente" },
  { q: "no me deja pagar", max: 4, topSlugIncludes: "bloquea" },
  { q: "mover plata", max: 4, topSlugIncludes: "transferir" },
  { q: "pedido de compra", max: 5, topSlugIncludes: "solicitud" },
  { q: "certificado de avance", max: 5, topSlugIncludes: "certificacion" },
  { q: "cargar certificaciones anteriores", max: 4, topSlugIncludes: "cargar-certificaciones-anteriores" },
  { q: "revisar certificado con IA", max: 4, topSlugIncludes: "revisar-certificado-pdf" },
  { q: "certificado escaneado", max: 3, topSlugIncludes: "revisar-certificado-pdf" },
  { q: "cambiar modalidad de certificación", max: 3, topSlugIncludes: "definir-modalidad-certificacion" },
  { q: "borrar borrador de certificación", max: 3, topSlugIncludes: "eliminar-borrador-certificacion" },
  { q: "cuenta corriente", max: 6 },
  { q: "gastos generales de obra", max: 5, topSlugIncludes: "gastos-generales" },
  { q: "gg obra", max: 5, topSlugIncludes: "gastos-generales" },
  { q: "cinco caminos", max: 4, topSlugIncludes: "elegir-camino" },
  { q: "factura proveedor", max: 8 },
  { q: "gasto ferreteria", max: 5 },
  { q: "¿cómo cambio de obra?", max: MAX_HITS, topSlugIncludes: "navegar-entre-empresa-y-obra" },
  { q: "¿dónde respondo una consulta?", max: MAX_HITS, topSlugIncludes: "gestionar-consulta-tecnica" },
  { q: "¿dónde registro el consumo?", max: MAX_HITS, topSlugIncludes: "registrar-consumo-materiales" },
];

/** Single broad tokens — must not dump half the catalog. */
const BROAD_TOKENS: { q: string; max: number }[] = [
  { q: "compra", max: MAX_HITS },
  { q: "pagar", max: MAX_HITS },
  { q: "factura", max: MAX_HITS },
  { q: "aprobar", max: MAX_HITS },
  { q: "caja", max: MAX_HITS },
  { q: "obra", max: MAX_HITS },
  { q: "stock", max: MAX_HITS },
  { q: "roles", max: MAX_HITS },
  { q: "pago", max: MAX_HITS },
];

test("tight queries stay within hit budget", () => {
  const failures: string[] = [];
  for (const c of TIGHT_QUERIES) {
    const hits = searchHelpArticles(HELP_ARTICLES, { query: c.q });
    if (hits.length === 0) {
      failures.push(`${c.q}: EMPTY`);
      continue;
    }
    if (hits.length > c.max) {
      failures.push(
        `${c.q}: ${hits.length} hits > max ${c.max} → ${hits.map((h) => h.slug).join(", ")}`,
      );
    }
    if (c.topSlugIncludes && !hits[0]!.slug.includes(c.topSlugIncludes)) {
      failures.push(`${c.q}: top=${hits[0]!.slug} (want *${c.topSlugIncludes}*)`);
    }
  }
  assert.equal(failures.length, 0, failures.join("\n"));
});

test("broad single tokens do not dump the catalog", () => {
  const failures: string[] = [];
  for (const c of BROAD_TOKENS) {
    const hits = searchHelpArticles(HELP_ARTICLES, { query: c.q });
    if (hits.length > c.max) {
      failures.push(`${c.q}: ${hits.length} > ${c.max} → ${hits.map((h) => h.slug).join(", ")}`);
    }
    if (hits.length === 0) {
      failures.push(`${c.q}: EMPTY (too strict)`);
    }
  }
  assert.equal(failures.length, 0, failures.join("\n"));
});

test("new concept/report articles are findable", () => {
  const cases: { q: string; expectSlugIncludes: string }[] = [
    { q: "comprometido", expectSlugIncludes: "afectaciones" },
    { q: "presupuesto vs real", expectSlugIncludes: "presupuesto-vs-real" },
    { q: "rentabilidad", expectSlugIncludes: "rentabilidad" },
    { q: "exportar pdf", expectSlugIncludes: "exportar-reportes" },
    { q: "adenda", expectSlugIncludes: "adenda" },
    { q: "anular oc", expectSlugIncludes: "anular" },
    { q: "dimensiones de avance", expectSlugIncludes: "dimensiones" },
    { q: "registro de actividad", expectSlugIncludes: "registro" },
    { q: "limitaciones", expectSlugIncludes: "limitaciones" },
    { q: "2 decimales", expectSlugIncludes: "montos" },
    { q: "checklist", expectSlugIncludes: "checklist" },
    { q: "puesta en marcha contable", expectSlugIncludes: "puesta-en-marcha" },
    { q: "tablero materiales", expectSlugIncludes: "tablero-materiales" },
    { q: "tablero mano de obra", expectSlugIncludes: "tablero-mano-obra" },
    { q: "tablero equipos", expectSlugIncludes: "tablero-equipos" },
    { q: "pedir mano de obra", expectSlugIncludes: "pedir-material" },
    { q: "varianza equipos", expectSlugIncludes: "tablero-equipos" },
    { q: "cinco caminos", expectSlugIncludes: "elegir-camino" },
    { q: "materiales vs mano de obra", expectSlugIncludes: "elegir-camino" },
    { q: "justificacion desvio", expectSlugIncludes: "orden-de-compra" },
    { q: "borrar plano", expectSlugIncludes: "eliminar-documento" },
    { q: "carpetas planos", expectSlugIncludes: "organizar-carpetas" },
  ];
  for (const c of cases) {
    const hits = searchHelpArticles(HELP_ARTICLES, { query: c.q });
    assert.ok(hits.length > 0 && hits.length <= 8, `${c.q}: ${hits.length}`);
    assert.ok(
      hits.some((a) => a.slug.includes(c.expectSlugIncludes)),
      `${c.q} -> ${hits.map((h) => h.slug).join(", ")}`,
    );
  }
});

test("articles remain reachable through their module and objective filters as the catalog grows", () => {
  assert.ok(HELP_ARTICLES.length > 0);
  for (const article of HELP_ARTICLES) {
    for (const helpModule of article.modules) {
      for (const intent of article.intents) {
        const hits = searchHelpArticles(HELP_ARTICLES, { module: helpModule, intent, query: "" });
        assert.ok(
          hits.some((hit) => hit.slug === article.slug),
          `${article.slug}: ${helpModule} + ${intent}`,
        );
        assert.ok(
          hits.every((hit) => hit.modules.includes(helpModule) && hit.intents.includes(intent)),
          `${helpModule} + ${intent}: returned an article outside the combined filters`,
        );
      }
    }
  }
});
