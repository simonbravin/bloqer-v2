type AccountSelection = {
  supplierContactId: string;
  companyId?: string | null;
  currency?: string;
};

export function apBase(projectId?: string | null) {
  return projectId ? `/proyectos/${projectId}` : "/finanzas";
}

export function supplierAccountHref(projectId?: string | null, selection?: AccountSelection) {
  const path = `${apBase(projectId)}/cuentas-por-pagar/proveedores`;
  if (!selection) return path;
  const query = new URLSearchParams({ proveedor: selection.supplierContactId });
  if (selection.companyId) query.set("empresa", selection.companyId);
  if (selection.currency) query.set("moneda", selection.currency);
  return path + "?" + query.toString();
}

export function advanceDetailHref(projectId: string, advanceId: string) {
  return `${apBase(projectId)}/anticipos-proveedor?anticipo=${encodeURIComponent(advanceId)}#${encodeURIComponent(advanceId)}`;
}
