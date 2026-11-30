import type { IntakeFiscalReference } from "@bloqer/validators";
import { ServiceError } from "../types";

export function normalizeIntakeCuit(value: string): string | null {
  const normalized = value.replace(/[ -]/g, "");
  return /^\d{11}$/.test(normalized) ? normalized : null;
}

export function normalizeFiscalDigits(value: string): string {
  return value.replace(/^0+(?=\d)/, "");
}

export function reviewedFiscalReference(reference: IntakeFiscalReference, letter: string | null) {
  const issuerCuit = normalizeIntakeCuit(reference.issuerCuit);
  const complete = Boolean(issuerCuit && letter && reference.pointOfSale && reference.voucherNumber);
  if (reference.confirmed && !complete) {
    throw new ServiceError("VALIDATION", "Completá CUIT, letra, punto de venta y número para confirmar la referencia.");
  }
  return {
    fiscalReferenceText: reference.text || null,
    fiscalIssuerCuit: issuerCuit,
    fiscalPointOfSale: reference.pointOfSale || null,
    fiscalVoucherNumber: reference.voucherNumber || null,
    reviewed: complete && reference.confirmed,
  };
}
