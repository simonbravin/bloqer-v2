export function cuit(value?: string | null) {
  const id = value?.replace(/[.\s-]/g, "");
  return id && /^\d{11}$/.test(id) && !/^(\d)\1+$/.test(id) ? id : null;
}

export function invoiceBuyerCheck(buyer: string | null | undefined, company: string | null) {
  const detected = cuit(buyer), expected = cuit(company);
  return !detected || !expected ? "review" : detected === expected ? "match" : "mismatch";
}
