import assert from "node:assert/strict";
import { test } from "node:test";
import { jobsiteLogProposalDefaults } from "./jobsite-log-proposal";

test("a reviewed narrative initializes existing fields with no implicit date or operative rows", () => {
  const defaults = jobsiteLogProposalDefaults({ logDate: null, title: null, workFront: "Norte", shift: null, weather: null, generalNotes: "Se recibieron dos bolsas." });
  assert.equal(defaults.logDate, ""); assert.equal(defaults.workFront, "Norte"); assert.equal(defaults.title, "");
  assert.deepEqual(defaults.progress, []); assert.deepEqual(defaults.labor, []); assert.deepEqual(defaults.materials, []); assert.deepEqual(defaults.issues, []);
  assert.equal(defaults.generalNotes, "<p>Se recibieron dos bolsas.</p>");
});
test("explicit dates remain reviewable and plain source HTML cannot become active markup", () => {
  const defaults = jobsiteLogProposalDefaults({ logDate: "2026-11-29", title: "<script>data</script>", workFront: null, shift: null, weather: null, generalNotes: '<img src=x onerror="alert(1)">\nTexto & dato' });
  assert.equal(defaults.logDate, "2026-11-29");
  assert.doesNotMatch(defaults.generalNotes, /<img/);
  assert.match(defaults.generalNotes, /&lt;img/);
  assert.match(defaults.generalNotes, /Texto &amp; dato/);
});
