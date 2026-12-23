import {
  ArrowUpRight, BadgeCheck, CheckCheck, ChevronRight, ClipboardCheck, FilePenLine,
  MessageSquareQuote, PackageCheck, ReceiptText, ChevronDown, ClipboardList, FilePlus2, Send, SendHorizontal, type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import type { ProjectProcurementHub } from "@bloqer/services";
import { PageShell } from "@/components/layout/page-shell";
import { ProjectPageHeader } from "@/components/layout/project-page-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatDbDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { dashboardHref, dashboardViews, type DashboardView } from "../lib/procurement-dashboard";
import { ProcurementDashboardPanel } from "./procurement-dashboard-panel";

type Props = {
  hub: ProjectProcurementHub;
  view?: DashboardView;
  canCreateSc: boolean;
  canCreateOc: boolean;
  canReceive: boolean;
  showInvoices: boolean;
  canCreateInvoice: boolean;
  entryBlock: string | null;
  showMateriales: boolean;
  showProcurementAnalysis: boolean;
  showSubcontracts: boolean;
  children?: ReactNode;
};

const accents = {
  slate: "bg-slate-500/10 text-slate-600 dark:text-slate-300",
  blue: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
  amber: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  green: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  violet: "bg-violet-500/10 text-violet-700 dark:text-violet-300",
};

const indicators: Record<DashboardView, [LucideIcon, keyof typeof accents]> = {
  borradores: [FilePenLine, "slate"], enviadas: [Send, "blue"],
  "sin-cotizaciones": [MessageSquareQuote, "amber"], adjudicadas: [BadgeCheck, "green"],
  "por-enviar": [SendHorizontal, "slate"], "por-aprobar": [ClipboardCheck, "amber"],
  "por-confirmar": [CheckCheck, "violet"], "por-recibir": [PackageCheck, "blue"],
};

function IndicatorGroup({ hub, view, requests }: Pick<Props, "hub" | "view"> & { requests: boolean }) {
  const title = requests ? "Solicitudes" : "Órdenes de compra";
  const link = requests ? hub.links.solicitudes : hub.links.ordenes;
  const keys = (Object.keys(dashboardViews) as DashboardView[]).filter((key) =>
    (dashboardViews[key].kind === "requests") === requests);
  return (
    <Card role="group" aria-label={title} className="min-w-0">
      <div className="flex items-center justify-between px-3 sm:px-4">
        <h2 className="text-sm font-semibold">{title}</h2>
        <Link href={link} aria-label={requests ? "Todas las solicitudes" : "Todas las órdenes"}
          className="inline-flex min-h-11 items-center gap-1 rounded text-xs font-medium text-muted-foreground hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring">
          Ver todas <ArrowUpRight aria-hidden className="size-3.5" />
        </Link>
      </div>
      <div className="grid grid-cols-2 gap-1 px-1.5 pb-1.5 min-[400px]:grid-cols-4 sm:px-2 sm:pb-2">
        {keys.map((key) => {
          const item = dashboardViews[key];
          const count = item.kind === "requests" ? hub.purchaseRequests[item.metric]
            : item.kind === "orders" ? hub.purchaseOrders[item.metric]
            : hub.purchaseOrders.confirmedOpen + hub.purchaseOrders.partiallyReceived;
          const [Icon, accent] = indicators[key];
          const active = view === key;
          return (
            <Link key={key} href={dashboardHref(hub.links.hub, key)} scroll={false}
              title={item.title} aria-current={active ? "true" : undefined}
              className={cn(
                "flex min-h-11 min-w-0 items-center gap-1.5 rounded-lg border border-transparent px-2 py-2 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring min-[400px]:flex-col min-[400px]:px-0.5 min-[400px]:text-center min-[540px]:items-start min-[540px]:gap-2 min-[540px]:px-2 min-[540px]:text-left",
                active ? "border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/15" : "bg-muted/40",
              )}>
              <span className="flex min-w-0 items-center gap-1.5 sm:gap-2">
                <span className={cn("inline-flex size-5 shrink-0 items-center justify-center rounded-md min-[540px]:size-7", count > 99 && "max-[540px]:hidden", accents[accent])}>
                  <Icon aria-hidden className="size-3.5 min-[540px]:size-4" />
                </span>
                <span className="text-lg font-semibold leading-none tracking-tight tabular-nums min-[540px]:text-2xl">{count}</span>
              </span>
              <span className={cn("text-xs font-medium leading-4 [overflow-wrap:anywhere]", !active && "text-muted-foreground")}>{item.label}</span>
            </Link>
          );
        })}
      </div>
    </Card>
  );
}

function IndicatorDocuments({ hub, view }: { hub: ProjectProcurementHub; view: DashboardView }) {
  const data = hub.documents;
  if (!data) return null;
  const requests = dashboardViews[view].kind === "requests";
  const href = requests ? hub.links.solicitudes : hub.links.ordenes;
  return (
    <ProcurementDashboardPanel base={hub.links.hub} view={view} data={data} canViewOrders={hub.canViewOrders}
      empty={requests ? "No hay solicitudes con este filtro." : "No hay órdenes con este filtro."}>
      {data.rows.map((row) => (
        <Link key={row.id} href={`${href}/${row.id}`}
          className="flex min-h-14 items-center gap-3 border-t px-4 py-3 text-sm hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-5">
          <span className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:gap-4">
            <span className="min-w-20 font-semibold tabular-nums [overflow-wrap:anywhere] sm:max-w-56">
              {row.code}
              {row.companyName && <span className="block text-xs font-medium text-muted-foreground">{row.companyName}</span>}
            </span>
            <span className="break-words [overflow-wrap:anywhere]">{row.description}</span>
          </span>
          <span className="flex shrink-0 flex-col items-end gap-1 text-xs text-muted-foreground sm:flex-row sm:items-center sm:gap-5">
            <span>{row.lineCount} {row.lineCount === 1 ? "ítem" : "ítems"}</span>
            <span className="sm:min-w-40 sm:text-right">{row.date ? `${requests ? "Necesaria" : "Entrega"} · ${formatDbDate(row.date)}` : "Sin fecha prevista"}</span>
          </span>
          <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        </Link>
      ))}
    </ProcurementDashboardPanel>
  );
}

export function ProcurementDashboard({
  hub, view, canCreateSc, canCreateOc, canReceive, canCreateInvoice, showInvoices, entryBlock,
  showMateriales, showProcurementAnalysis, showSubcontracts, children,
}: Props) {
  const { links, canViewOrders, projectId } = hub;
  const base = `/proyectos/${projectId}`;
  const invoiceList = `${base}/facturas-proveedor`;
  const actions = [
    { show: canCreateSc && !hub.consolidated, label: "Nueva solicitud", short: "Solicitud", icon: ClipboardList, href: `${links.solicitudes}?create=1` },
    { show: canCreateOc && !hub.consolidated, label: "Nueva OC", short: "Nueva OC", icon: FilePlus2, href: `${links.ordenes}?create=1` },
    { show: canReceive && (hub.purchaseOrders.confirmedOpen + hub.purchaseOrders.partiallyReceived > 0), label: "Recibir", short: "Recibir", icon: PackageCheck, href: `${links.recepciones}?create=1` },
    { show: canCreateInvoice && !hub.consolidated, label: "Nueva factura", short: "Factura", icon: ReceiptText, href: `${invoiceList}?create=1` },
  ].filter(action => action.show);
  const quickLink = "inline-flex min-h-11 items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring";
  const queries = [
    { show: showMateriales, href: `${base}/materiales`, label: "Materiales" },
    { show: showMateriales, href: `${base}/control-costos`, label: "EDT y costos" },
    { show: showInvoices, href: invoiceList, label: "Facturas de proveedor" },
    { show: canViewOrders, href: links.recepciones, label: `Historial de recepciones · ${hub.receipts.recentConfirmed} en 14 días` },
    { show: canViewOrders, href: links.reporteProveedores, label: "Reporte de proveedores" },
    { show: showProcurementAnalysis, href: links.reporteCompras, label: "Análisis de compras" },
    { show: showSubcontracts, href: `${base}/subcontratos`, label: "Paquetes de obra → Subcontratos" },
  ].filter(item => item.show);
  return (
    <PageShell className="space-y-3 sm:space-y-4">
      <div className="flex min-w-0 flex-col gap-3 min-[1120px]:flex-row min-[1120px]:items-center min-[1120px]:justify-between">
        <ProjectPageHeader title="Tablero de compras" />
        {actions.length > 0 && (
          <nav aria-label="Acciones de compras" className="flex w-full min-w-0 gap-1.5 sm:gap-2 min-[1120px]:w-auto">
            {actions.map(({ label, href, short, icon: Icon }, index) => (
              <Button key={href} asChild size="sm" variant={index === 0 ? "default" : "outline"}
                className="h-auto min-h-11 min-w-0 flex-1 flex-col gap-1 px-0.5 py-2 text-xs md:py-2.5 lg:flex-row lg:gap-2 lg:px-3 lg:text-sm min-[1120px]:flex-initial">
                <Link href={href} aria-label={label} prefetch={false}>
                  <Icon aria-hidden className="size-4" />
                  <span className="lg:hidden">{short}</span><span className="hidden lg:inline">{label}</span>
                </Link>
              </Button>
            ))}
          </nav>
        )}
      </div>
      {hub.consolidated && (
        <p className="rounded-lg border bg-muted/40 px-4 py-3 text-sm">
          <strong>Consolidado de empresas</strong> · Esta obra incluye documentos de todas las empresas a las que tenés acceso.
          {(canCreateSc || canCreateOc) && " Para crear documentos, ingresá con un acceso asociado a una empresa."}
        </p>
      )}
      {entryBlock && <p role="status" className="rounded-lg border bg-muted/40 px-3 py-2 text-sm">{entryBlock}</p>}
      <div className={cn("grid min-w-0 gap-3", canViewOrders && "xl:grid-cols-2")}>
        <IndicatorGroup hub={hub} view={view} requests />
        {canViewOrders && <IndicatorGroup hub={hub} view={view} requests={false} />}
      </div>
      {queries.length > 0 && (
        <details className="group rounded-xl border bg-card">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-xl px-4 py-2 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
            Consultas y reportes
            <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground group-open:rotate-180" />
          </summary>
          <nav aria-label="Accesos rápidos" className="grid gap-1 border-t p-1 sm:grid-cols-2 xl:grid-cols-3">
            {queries.map(({ href, label }) => <Link key={href} className={quickLink} href={href} prefetch={false}>
              {label}<ArrowUpRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            </Link>)}
          </nav>
        </details>
      )}
      {view && hub.documents ? <IndicatorDocuments hub={hub} view={view} /> : children}
    </PageShell>
  );
}
