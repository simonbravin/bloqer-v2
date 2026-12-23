/** Deterministic directory comparison, after authorization. No model-supplied contact IDs. */
export type InvoiceSupplierIdentity = {
  id: string;
  legalName: string;
  fantasyName: string | null;
  taxId?: string | null;
  taxIdType?: string | null;
  country?: string | null;
};

type Basis = "tax" | "legal" | "fantasy" | "similar";
export type InvoiceSupplierCandidate = { id: string; basis: Basis; taxEnding?: string };
export type InvoiceSupplierMatch = {
  decision: "select" | "confirm" | "conflict" | "none";
  candidates: InvoiceSupplierCandidate[];
};

function nameKey(value: string | null) {
  return (value ?? "").toLocaleUpperCase("es-AR").normalize("NFD")
    .replace(/N\u0303/g, "Ñ").replace(/\p{M}+/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim()
    .replace(/\bS R L$/, "SRL").replace(/\bS A S$/, "SAS").replace(/\bS A$/, "SA");
}
const stem = (value: string) => value.replace(/(?:^| )(?:SRL|SAS|SA)$/, "").trim();

// A nearby spelling can only produce a suggestion, never a selection. Bound work for long OCR input.
function closeSpelling(left: string, right: string) {
  const a = stem(left), b = stem(right);
  if (Math.min(a.length, b.length) < 5 || Math.max(a.length, b.length) > 120) return false;
  if (a === b) return true;
  if (a.replace(/\D/g, "") !== b.replace(/\D/g, "")) return false;
  const limit = Math.min(a.length, b.length) >= 12 ? 2 : 1;
  if (Math.abs(a.length - b.length) > limit) return false;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  let earlier = previous;
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    let min = i;
    for (let j = 1; j <= b.length; j++) {
      let cost = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + Number(a[i - 1] !== b[j - 1]));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cost = Math.min(cost, earlier[j - 2]! + 1);
      current.push(cost);
      min = Math.min(min, cost);
    }
    if (min > limit) return false;
    earlier = previous;
    previous = current;
  }
  return previous[b.length]! <= limit;
}

// Same eleven-digit format as the directory. A malformed or foreign ID never proves identity.
function taxKey(value?: string | null) {
  if (!value || !/^[0-9.\s-]+$/.test(value)) return "";
  const digits = value.replace(/\D/g, "");
  return /^\d{11}$/.test(digits) && !/^(\d)\1+$/.test(digits) ? digits : "";
}

export function matchInvoiceSupplier(
  issuer: { supplierName: string | null; supplierTaxId: string | null },
  suppliers: readonly InvoiceSupplierIdentity[],
): InvoiceSupplierMatch {
  const printed = nameKey(issuer.supplierName);
  const tax = taxKey(issuer.supplierTaxId);
  const hasTax = Boolean(issuer.supplierTaxId?.trim());
  const exact: InvoiceSupplierCandidate[] = [], similar: InvoiceSupplierCandidate[] = [], fiscal: InvoiceSupplierCandidate[] = [];
  let conflictingName = false;
  const seen = new Set<string>();
  for (const supplier of suppliers) {
    if (seen.has(supplier.id)) continue;
    seen.add(supplier.id);
    const legal = nameKey(supplier.legalName), fantasy = nameKey(supplier.fantasyName);
    const exactBasis = printed && printed === legal ? "legal" : printed && printed === fantasy ? "fantasy" : null;
    const local = (!supplier.country || supplier.country === "AR") &&
      (supplier.taxIdType == null || supplier.taxIdType === "CUIT" || supplier.taxIdType === "CUIL");
    const registered = local ? taxKey(supplier.taxId) : "";
    const candidate = { id: supplier.id, ...(registered ? { taxEnding: registered.slice(-4) } : {}) };
    if (tax && registered === tax) fiscal.push({ ...candidate, basis: "tax" });
    if (tax && supplier.taxId?.trim() && tax !== registered) {
      if (exactBasis) conflictingName = true;
      continue;
    }
    if (exactBasis) exact.push({ ...candidate, basis: exactBasis });
    else if (printed && (closeSpelling(printed, legal) || closeSpelling(printed, fantasy))) {
      similar.push({ ...candidate, basis: "similar" });
    }
  }

  if (fiscal.length) {
    const one = fiscal.length === 1 ? fiscal[0] : undefined;
    const nameAgrees = one && (!printed || exact.some(hit => hit.id === one.id));
    const conflict = printed && (conflictingName || exact.length) &&
      !fiscal.some(candidate => exact.some(hit => hit.id === candidate.id));
    return { decision: conflict ? "conflict" : nameAgrees ? "select" : "confirm", candidates: fiscal.slice(0, 3) };
  }
  if (conflictingName) return { decision: "conflict", candidates: [] };
  const candidates = [...exact, ...similar].slice(0, 3);
  if (!candidates.length) return { decision: "none", candidates };
  // A missing CUIT is different from a supplied but unreadable or unrecognized CUIT.
  const distinct = stem(printed).replace(/\s/g, "").length >= 5 && /\p{L}/u.test(printed);
  const unambiguous = !hasTax && exact.length === 1 && similar.length === 0 && distinct;
  return { decision: unambiguous ? "select" : "confirm", candidates };
}
