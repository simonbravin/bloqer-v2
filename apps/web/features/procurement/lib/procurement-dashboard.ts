import type { ProcurementHubSelection } from "@bloqer/services";

export const dashboardViews = {
  borradores: { kind: "requests", metric: "openDraft", label: "Borradores", title: "Solicitudes en borrador" },
  enviadas: { kind: "requests", metric: "submitted", label: "Enviadas", title: "Solicitudes enviadas" },
  "sin-cotizaciones": { kind: "requests", metric: "awaitingQuotes", label: "Sin cotización", title: "Enviadas sin cotizaciones recibidas" },
  adjudicadas: { kind: "requests", metric: "quoteSelected", label: "Adjudicadas", title: "Solicitudes adjudicadas" },
  "por-enviar": { kind: "orders", metric: "draft", label: "Por enviar", title: "Órdenes por enviar" },
  "por-aprobar": { kind: "orders", metric: "submitted", label: "Por aprobar", title: "Órdenes por aprobar" },
  "por-confirmar": { kind: "orders", metric: "approved", label: "Por confirmar", title: "Órdenes por confirmar" },
  "por-recibir": { kind: "receipts", label: "Por recibir", title: "Órdenes por recibir" },
} as const;

export type DashboardView = keyof typeof dashboardViews;

export function dashboardQuery(query: { vista?: string; ocPage?: string } = {}) {
  const requested = Number(query.ocPage ?? 1);
  const page = Number.isSafeInteger(requested) && requested > 0 && requested <= 100_000 ? requested : 1;
  const view = typeof query.vista === "string" && Object.hasOwn(dashboardViews, query.vista)
    ? query.vista as DashboardView : undefined;
  const current = view && dashboardViews[view];
  const selection: ProcurementHubSelection | undefined = current && current.kind !== "receipts"
    ? { ...current, page } : undefined;
  return { view, page, selection };
}

export function dashboardHref(base: string, view?: DashboardView, page?: number) {
  const params = [view && `vista=${view}`, page && `ocPage=${page}`].filter(Boolean).join("&");
  return `${base}${params ? `?${params}` : ""}${page ? "#seguimiento-oc" : ""}`;
}
