import assert from "node:assert/strict";
import { test } from "node:test";
import { matchInvoiceSupplier, type InvoiceSupplierIdentity } from "./invoice-supplier-match";

const primary = { id: "one", legalName: "Áridos del Sur S.R.L.", fantasyName: "Cantera Azul",
  country: "AR", taxIdType: "CUIT", taxId: "30-12345678-9" };
const other = { id: "two", legalName: "Materiales Norte SA", fantasyName: "El Faro", taxId: "30987654321" };
const compare = (supplierName: string | null, supplierTaxId: string | null = null, contacts: InvoiceSupplierIdentity[] = [primary, other]) =>
  matchInvoiceSupplier({ supplierName, supplierTaxId }, contacts);

test("a unique legal name or trade name ignores casing, accents, extra spaces and legal punctuation", () => {
  for (const [issuer, basis] of [["  ARIDOS  DEL sur, SRL ", "legal"], ["CANTERA AZUL", "fantasy"]]) {
    const result = compare(issuer!);
    assert.equal(result.decision, "select");
    assert.deepEqual(result.candidates, [{ id: "one", basis, taxEnding: "6789" }]);
  }
});

test("an unambiguous formatted CUIT wins even with repeated names, without returning an entire tax ID", () => {
  for (const value of ["30123456789", "30.12345678.9", "30 12345678 9"]) {
    const result = compare("Cantera Azul", value, [primary, { ...other, legalName: "CANTERA AZUL" }]);
    assert.deepEqual(result, { decision: "select", candidates: [{ id: "one", basis: "tax", taxEnding: "6789" }] });
  }
  assert.equal(compare(null, "30123456789").decision, "select");
});

test("conflicting printed identifiers never silently override the name or a different registered CUIT", () => {
  const result = compare("El Faro", primary.taxId);
  assert.equal(result.decision, "conflict");
  assert.deepEqual(result.candidates.map(x => x.id), ["one"]);
  assert.deepEqual(compare("Cantera Azul", "30123456780"), { decision: "conflict", candidates: [] });
  assert.equal(compare("Otro nombre", primary.taxId).decision, "confirm");
  assert.equal(compare("Cantera Azul", "30-123?").decision, "confirm");
  assert.equal(compare("Cantera Azul", primary.taxId, [{ ...primary, taxId: null }]).decision, "confirm");
  assert.equal(compare(null, primary.taxId, [{ ...primary, taxIdType: "FOREIGN" }]).decision, "none");
  assert.equal(compare(null, primary.taxId, [{ ...primary, country: "UY" }]).decision, "none");
});

test("slight deviations and dropped legal suffixes are suggestions only", () => {
  for (const value of ["Cantera azulz", "CANTERA AUZL", "Aridos del Sur", "Áridos Del Sur SA", "CANTRA AZUL"]) {
    const result = compare(value);
    assert.equal(result.decision, "confirm", value);
    assert.equal(result.candidates[0]?.id, "one");
    assert.equal(result.candidates[0]?.basis, "similar");
  }
  const close = compare("Cantera Azul", null, [{ ...other, fantasyName: "Cantera Azull" }, primary]);
  assert.equal(close.decision, "confirm");
  assert.deepEqual(close.candidates.map(hit => hit.id), ["one", "two"]);
});

test("collisions between names and aliases or duplicated tax data cannot auto-select", () => {
  const sameName = { ...other, legalName: "Cantera Azul" };
  for (const list of [[primary, sameName], [sameName, primary]]) {
    const match = compare("Cantera azul", null, list);
    assert.equal(match.decision, "confirm");
    assert.equal(match.candidates.length, 2);
  }
  assert.equal(compare("Cantera Azul", primary.taxId, [primary, { ...sameName, taxId: primary.taxId }]).decision, "confirm");
  assert.equal(compare("Cantera Azul", null, [primary, primary]).decision, "select");
});

test("no forced choice on empty input, weak names, distant strings or differing branch numbers", () => {
  for (const name of [null, "", "     ", "Fábrica de ladrillos de San Juan", "S.R.L."]) assert.deepEqual(compare(name), { decision: "none", candidates: [] });
  assert.equal(compare("ABC", null, [{ ...primary, fantasyName: "ABC" }]).decision, "confirm");
  assert.equal(compare("Cantera 12", null, [{ ...primary, fantasyName: "Cantera 13" }]).decision, "none");
  assert.equal(compare("Pena Norte", null, [{ ...primary, fantasyName: "Peña Norte" }]).decision, "confirm");
});
