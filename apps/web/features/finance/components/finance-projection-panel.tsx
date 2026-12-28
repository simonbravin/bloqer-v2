import Link from "next/link";
import type { ConsolidatedCashProjectionReport, FinanceProjectionSummary } from "@bloqer/services";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableScroll } from "@/components/ui/table-scroll";
import { cn } from "@/lib/utils";
import { formatMoneyAmount } from "@/lib/format-money";
import { ConsolidatedCashProjection } from "./consolidated-cash-projection";

export type FinanceProjectionView = {
  months?: string;
  trend?: "economico" | "caja";
  /** Undefined keeps the default office view. Null means a requested report is unavailable. */
  consolidated?: ConsolidatedCashProjectionReport | null;
};

function ProjectionScope({ view }: { view: FinanceProjectionView }) {
  const consolidated = view.consolidated !== undefined;
  const params = new URLSearchParams();
  if (view.months) params.set("months", view.months);
  if (view.trend) params.set("trend", view.trend);
  const office = params.size ? "/finanzas?" + params : "/finanzas";
  params.set("proyeccion", "consolidada");
  return (
    <nav aria-label="Alcance de la proyección" className="flex flex-wrap rounded-lg border bg-muted/30 p-0.5">
      {[
        { label: "Pagos de Oficina", href: office, active: !consolidated },
        { label: "Oficina y obras", href: "/finanzas?" + params, active: consolidated },
      ].map(({ label, href, active }) => (
        <Button
          key={label}
          asChild
          variant="ghost"
          size="sm"
          className={cn("min-h-11 grow px-2 text-xs sm:px-3", active && "bg-background text-foreground shadow-sm")}
        >
          <Link href={href + "#proyeccion-liquidez"} aria-current={active ? "page" : undefined}
            replace scroll={false} prefetch={false}>
            {label}
          </Link>
        </Button>
      ))}
    </nav>
  );
}

export function FinanceProjectionPanel({
  projection,
  view,
}: {
  projection: FinanceProjectionSummary;
  view?: FinanceProjectionView;
}) {
  const hasProjectionRows = projection.rows.length > 0;
  const consolidated = view?.consolidated;

  return (
    <Card id="proyeccion-liquidez" className="min-w-0 scroll-mt-20 rounded-xl border bg-card shadow-sm">
      <CardHeader className="border-b border-border/60 pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">Proyección de liquidez (90 días)</CardTitle>
          {view ? <ProjectionScope view={view} /> : null}
        </div>
        {consolidated === undefined ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
            <p>Caja de la organización menos pagos pendientes de Oficina.</p>
            <Link href={projection.href} className="inline-flex min-h-11 items-center underline underline-offset-2">
              Ver obligaciones
            </Link>
          </div>
        ) : null}
        {consolidated === undefined && projection.moduleWarnings.length > 0 ? (
          <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
            {projection.moduleWarnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        ) : null}
      </CardHeader>
      <CardContent className="pt-4">
        {consolidated !== undefined ? (
          <ConsolidatedCashProjection report={consolidated} />
        ) : hasProjectionRows ? (
          <TableScroll>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Moneda</TableHead>
                  <TableHead className="text-right">Caja hoy</TableHead>
                  <TableHead className="text-right">Egresos esperados</TableHead>
                  <TableHead className="text-right">Líneas C×P</TableHead>
                  <TableHead className="text-right">Saldo proyectado</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {projection.rows.map((row) => (
                  <TableRow key={row.currency}>
                    <TableCell className="font-medium">{row.currency}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatMoneyAmount(row.cashBalance, row.currency)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">
                      {formatMoneyAmount(row.expectedOutflows90d, row.currency)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">
                      {row.openPayableCount}
                    </TableCell>
                    <TableCell
                      className={
                        row.isNegative
                          ? "text-right tabular-nums font-medium text-destructive"
                          : "text-right tabular-nums font-medium"
                      }
                    >
                      {formatMoneyAmount(row.projectedBalance, row.currency)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableScroll>
        ) : (
          <p className="text-sm text-muted-foreground">Sin egresos esperados en 90 días.</p>
        )}
      </CardContent>
    </Card>
  );
}
