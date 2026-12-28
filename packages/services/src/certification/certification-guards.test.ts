import assert from "node:assert/strict";
import { test } from "node:test";
import { Prisma } from "@bloqer/database";
import { ServiceError } from "../types";
import {
  assertCertificationLineWithinBudget,
  assertCertificationStatusEditable,
  resolveCertificationIssueDate,
} from "./certification-guards";

test("issue date uses the tenant's calendar day even when UTC is already next year", () => {
  const instant = new Date("2027-01-01T01:30:00Z");
  const zone = "America/Argentina/Mendoza";
  assert.equal(resolveCertificationIssueDate(undefined, zone, instant), "2026-12-31");
  assert.equal(resolveCertificationIssueDate(undefined, "UTC", instant), "2027-01-01");
  assert.equal(resolveCertificationIssueDate("2026-12-31", zone, instant), "2026-12-31");
  assert.equal(resolveCertificationIssueDate("2024-02-29", zone, instant), "2024-02-29");
  assert.throws(
    () => resolveCertificationIssueDate("2027-01-01", zone, instant),
    (e) => e instanceof ServiceError && e.code === "VALIDATION" && /futura/.test(e.message),
  );
});

test("issue date never replaces cleared, invalid or time-bearing input with today's date", () => {
  for (const invalid of ["", "2026-02-29", "2025-11-31", "0000-01-01", "2026-09-01T00:00:00Z"]) {
    assert.throws(
      () => resolveCertificationIssueDate(invalid, "UTC", new Date("2027-01-01T12:00:00Z")),
      (e) => e instanceof ServiceError && e.code === "VALIDATION",
    );
  }
});

test("assertCertificationStatusEditable allows DRAFT", () => {
  assert.doesNotThrow(() => assertCertificationStatusEditable("DRAFT"));
});

test("assertCertificationStatusEditable rejects ISSUED", () => {
  assert.throws(
    () => assertCertificationStatusEditable("ISSUED"),
    (err) => err instanceof ServiceError && err.code === "CONFLICT",
  );
});

test("assertCertificationLineWithinBudget rejects quantity above the contractual ceiling", () => {
  assert.throws(
    () =>
      assertCertificationLineWithinBudget({
        itemCode: "1.1",
        cumulative: new Prisma.Decimal("110"),
        budgetQty: new Prisma.Decimal("100"),
      }),
    (err) =>
      err instanceof ServiceError && err.code === "CONFLICT" && err.message.includes("BR-CERT-002"),
  );
});

test("assertCertificationLineWithinBudget rejects physical progress independently of quantity", () => {
  assert.throws(
    () =>
      assertCertificationLineWithinBudget({
        itemCode: "1.1",
        cumulative: new Prisma.Decimal("50"),
        budgetQty: new Prisma.Decimal("100"),
        cumulativePhysicalPct: new Prisma.Decimal("100.0001"),
      }),
    (err) =>
      err instanceof ServiceError &&
      err.code === "CONFLICT" &&
      err.message.includes("BR-CERT-002b"),
  );
});

test("assertCertificationLineWithinBudget rejects a four-decimal excess", () => {
  assert.throws(() =>
    assertCertificationLineWithinBudget({
      itemCode: "1.1",
      cumulative: new Prisma.Decimal("100.0001"),
      budgetQty: new Prisma.Decimal("100"),
    }),
  );
});

test("assertCertificationLineWithinBudget allows under ceiling", () => {
  assert.doesNotThrow(() =>
    assertCertificationLineWithinBudget({
      itemCode: "1.1",
      cumulative: new Prisma.Decimal("100"),
      budgetQty: new Prisma.Decimal("100"),
      cumulativePhysicalPct: new Prisma.Decimal("100"),
    }),
  );
});
