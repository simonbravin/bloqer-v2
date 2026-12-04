import { createHash } from "node:crypto";
import { addDecimal, compareDecimal, resolveDisplayTimeZone, serializeMoney, toIsoDateInTimeZone } from "@bloqer/utils";
import type { AddendumRow, ContractRow } from "./contract-access";

export const legalDate = (value: Date) => value.toISOString().slice(0, 10);
export const legalToday = (timezone: string, now = new Date()) => toIsoDateInTimeZone(now, resolveDisplayTimeZone(timezone));
export const legalMoney = (value: { toFixed(): string }) => serializeMoney(value.toFixed());
export const hashRequest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

export type LegalTerms = { amount: string; endDate: string };
export type LegalSnapshot = { beforeAmount: string; afterAmount: string; beforeEndDate: string; afterEndDate: string };
type Signed = Pick<AddendumRow, "id" | "status" | "signedSequence" | "effectiveDate" | "beforeAmount" | "afterAmount" | "beforeEndDate" | "afterEndDate">;
type Proposed = { amountDelta: string; newEndDate: string | null; effectiveDate: string };

export function savedSnapshot(row: Signed): LegalSnapshot | null {
  if (row.beforeAmount === null || row.afterAmount === null || !row.beforeEndDate || !row.afterEndDate) return null;
  return { beforeAmount: legalMoney(row.beforeAmount), afterAmount: legalMoney(row.afterAmount),
    beforeEndDate: legalDate(row.beforeEndDate), afterEndDate: legalDate(row.afterEndDate) };
}

export const signedOrder = [{ effectiveDate: "asc" }, { signedSequence: "asc" }] as const;
export function effectiveTerms(contract: ContractRow, signed: readonly Signed[], asOf: string): LegalTerms {
  // Ordered full chain or the one latest effective snapshot selected by the workspace. Same-day signatures are cumulative.
  for (let i = signed.length - 1; i >= 0; i--) {
    const row = signed[i]!;
    if (legalDate(row.effectiveDate) <= asOf) return { amount: legalMoney(row.afterAmount!), endDate: legalDate(row.afterEndDate!) };
  }
  return { amount: legalMoney(contract.baseAmount), endDate: legalDate(contract.endDate) };
}

export function contractStatusAt(contract: ContractRow, terms: LegalTerms, today: string) {
  return contract.status === "ACTIVE" && terms.endDate < today ? "EXPIRED" as const : contract.status;
}

export function evaluateProposal(contract: ContractRow, signed: readonly Signed[], proposal: Proposed) {
  const base = effectiveTerms(contract, signed, proposal.effectiveDate);
  const snapshot: LegalSnapshot = {
    beforeAmount: base.amount, beforeEndDate: base.endDate,
    afterAmount: serializeMoney(addDecimal(base.amount, proposal.amountDelta)), afterEndDate: proposal.newEndDate ?? base.endDate,
  };
  let conflict: string | null = null;
  if (proposal.effectiveDate < legalDate(contract.startDate)) conflict = "La vigencia es anterior al inicio del contrato.";
  else if (compareDecimal(snapshot.afterAmount, "0") < 0) conflict = "La variación dejaría un monto contractual negativo.";
  else if (compareDecimal(snapshot.afterAmount, "100000000000000") >= 0) conflict = "El importe excede la capacidad del contrato.";
  else if (snapshot.afterEndDate < proposal.effectiveDate) conflict = "La fecha de vigencia queda después del fin pactado. Revisá el nuevo plazo.";
  else if (snapshot.afterAmount === base.amount && snapshot.afterEndDate === base.endDate) conflict = "La propuesta debe modificar el monto o la fecha de fin.";
  else {
    const next = signed.find(row => legalDate(row.effectiveDate) > proposal.effectiveDate);
    if (next && (legalMoney(next.beforeAmount!) !== snapshot.afterAmount || legalDate(next.beforeEndDate!) !== snapshot.afterEndDate)) {
      conflict = "Una adenda ya firmada con vigencia posterior tiene otras condiciones de partida. Revisá la fecha y la propuesta.";
    }
  }
  return { snapshot, conflict };
}

export function proposedFields(row: AddendumRow) {
  return { amountDelta: legalMoney(row.amountDelta), effectiveDate: legalDate(row.effectiveDate), newEndDate: row.newEndDate ? legalDate(row.newEndDate) : null };
}

export function reviewProposal(contract: ContractRow, signed: readonly Signed[], row: AddendumRow) {
  const saved = savedSnapshot(row);
  if (row.status === "SIGNED" || row.status === "CANCELLED") return { snapshot: saved, conflict: null };
  const evaluated = evaluateProposal(contract, signed, proposedFields(row));
  if (row.status === "APPROVED" && saved) {
    const stale = saved.beforeAmount !== evaluated.snapshot.beforeAmount || saved.beforeEndDate !== evaluated.snapshot.beforeEndDate;
    const conflict = stale ? "Otra firma cambió las condiciones aprobadas. Cancelá esta propuesta con motivo y presentala nuevamente para revisión." : evaluated.conflict;
    return { snapshot: saved, conflict };
  }
  return evaluated;
}

export function contractVersion(row: ContractRow) {
  return hashRequest([row.id, row.status, row.baseAmount.toFixed(), row.currency, legalDate(row.startDate), legalDate(row.endDate), row.originalDocumentId]);
}
export function addendumVersion(row: AddendumRow, review: ReturnType<typeof reviewProposal>) {
  return hashRequest([row.id, row.status, row.updatedAt.toISOString(), row.reason, proposedFields(row), row.originalDocumentId, review]);
}
