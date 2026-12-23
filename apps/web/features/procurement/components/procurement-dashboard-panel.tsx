import { X } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { dashboardHref, dashboardViews, type DashboardView } from "../lib/procurement-dashboard";
import { procurementActionBtnClass } from "../lib/procurement-ui";

type Props = {
  base: string;
  view?: DashboardView;
  data: { page: number; pageSize: number; total: number };
  children: ReactNode;
  empty: string;
  description?: string;
  canViewOrders?: boolean;
};

export function ProcurementDashboardPanel({ base, view, data, children, empty, description, canViewOrders = true }: Props) {
  const { page, pageSize, total } = data;
  const pageCount = Math.ceil(total / pageSize);
  const title = view ? dashboardViews[view].title : "Recepción y facturación por OC";
  const paginationLink = (target: number, label: string) => (
    <Button asChild variant="outline" size="sm" className={procurementActionBtnClass}>
      <Link href={dashboardHref(base, view, target)}>{label}</Link>
    </Button>
  );
  return (
    <Card id="seguimiento-oc" role="region" aria-labelledby="seguimiento-oc-title" className="min-w-0 scroll-mt-24">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 sm:px-5">
        <div className="min-w-0">
          <h2 id="seguimiento-oc-title" className="inline text-base font-semibold tracking-tight">{title}</h2>
          <span className="ml-2 inline-flex rounded-full bg-muted px-2 py-0.5 text-xs font-semibold tabular-nums">{total}</span>
          {description && <p className="mt-1 text-xs text-muted-foreground">{description}</p>}
        </div>
        {view && (
          <Button asChild size="sm" variant="outline" className="min-h-11 md:min-h-9">
            <Link href={canViewOrders ? dashboardHref(base) : base}><X aria-hidden />Quitar filtro</Link>
          </Button>
        )}
      </div>
      {total === 0 || page > pageCount ? (
        <p className="border-t p-5 text-sm text-muted-foreground">
          {total === 0 ? empty : "No hay documentos en esta página. Volvé a la primera página."}
        </p>
      ) : children}
      {pageCount > 1 || page > 1 ? (
        <nav aria-label={view && dashboardViews[view].kind === "requests" ? "Páginas de solicitudes" : "Páginas de seguimiento de órdenes"}
          className="flex flex-wrap items-center justify-end gap-2 border-t px-4 py-3 sm:px-5">
          {page > 1 && paginationLink(1, "Primera página")}
          {page > 2 && paginationLink(page - 1, "Anterior")}
          <span className="px-2 text-sm text-muted-foreground">Página {page}{page <= pageCount ? ` de ${pageCount}` : ""}</span>
          {page < pageCount && paginationLink(page + 1, "Siguiente")}
        </nav>
      ) : null}
    </Card>
  );
}
