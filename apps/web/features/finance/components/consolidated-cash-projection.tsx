import type { ConsolidatedCashProjectionReport, ConsolidatedCashProjectionRow } from "@bloqer/services";

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TableScroll } from "@/components/ui/table-scroll";
import { formatDbDate } from "@/lib/format";
import { formatMoneyDisplay } from "@/lib/format-money";
import { cn } from "@/lib/utils";
import { UnbilledCertifications } from "./unbilled-certifications";

function ProjectedBalance({ amount, currency }: { amount: string | null; currency: string }) {
  return (
    <TableCell className={cn("text-right font-semibold tabular-nums", amount?.startsWith("-") && "text-destructive")}>
      {formatMoneyDisplay(amount, currency)}
    </TableCell>
  );
}

function CurrencyBreakdown({ row }: { row: ConsolidatedCashProjectionRow }) {
  const { currency } = row;
  return (
    <details className="rounded-lg border px-3">
      <summary className="cursor-pointer py-3 text-sm font-medium">
        Detalle por origen y mes · {currency}
      </summary>
      <div className="grid gap-3 pb-3 sm:grid-cols-2">
        {([["Oficina", row.office], ["Obras", row.projects]] as const).map(([title, flows]) => (
          <div key={title} className="space-y-1 rounded-md bg-muted/30 p-3 text-sm">
            <h4 className="font-medium">{title}</h4>
            <dl className="space-y-1">
              {([
                ["Cobros", flows?.receivableOpenCount, flows?.expectedInflows],
                ["Pagos", flows?.payableOpenCount, flows?.expectedOutflows],
              ] as const).map(([label, count, amount]) => (
                <div key={label} className="flex flex-wrap justify-between gap-1">
                  <dt className="text-muted-foreground">{label}{count != null ? ` (${count})` : ""}</dt>
                  <dd className="tabular-nums">{formatMoneyDisplay(amount, currency)}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
      {row.buckets.length ? (
        <TableScroll className="mb-3" stickyFirstColumn>
          <Table aria-label={`Vencimientos por mes en ${currency}`}>
            <TableHeader>
              <TableRow>
                <TableHead>Mes</TableHead>
                <TableHead className="text-right">Cobros</TableHead>
                <TableHead className="text-right">Pagos</TableHead>
                <TableHead className="text-right">Saldo proyectado</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {row.buckets.map((bucket) => (
                <TableRow key={bucket.periodKey}>
                  <TableHead scope="row">{bucket.periodLabel}</TableHead>
                  <TableCell className="text-right tabular-nums">{formatMoneyDisplay(bucket.expectedInflows, currency)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatMoneyDisplay(bucket.expectedOutflows, currency)}</TableCell>
                  <ProjectedBalance amount={bucket.projectedBalance} currency={currency} />
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableScroll>
      ) : (
        <p className="pb-3 text-sm text-muted-foreground">Sin vencimientos visibles en este período.</p>
      )}
    </details>
  );
}

export function ConsolidatedCashProjection({ report }: { report: ConsolidatedCashProjectionReport | null }) {
  if (!report) return (
    <p role="alert" className="text-sm text-destructive">
      No se pudo cargar la proyección de Oficina y obras. Volvé a intentarlo o revisá tus permisos.
    </p>
  );
  return (
    <div className="min-w-0 space-y-3">
      <div className="space-y-1 text-sm">
        <p className="font-medium">Del {formatDbDate(report.dateFrom)} al {formatDbDate(report.dateTo)}</p>
        <p className="text-muted-foreground">
          Se incluyen saldos pendientes de cobro y pago. Los vencidos se agrupan en el primer mes.
          Los certificados por facturar se muestran por separado.
        </p>
        {report.scope.cashIncludesFutureMovements ? (
          <p role="note" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
            {report.warnings.join(" ")}
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">{report.warnings.join(" ")}</p>
        )}
        {report.sectionsExcluded.length > 0 ? (
          <p role="note" className="text-sm text-amber-800 dark:text-amber-200">
            El guion indica que falta información. Solo se muestran los importes disponibles.
          </p>
        ) : null}
      </div>
      {report.rows.length ? (
        <TableScroll stickyFirstColumn>
          <Table aria-label="Proyección de Oficina y obras por moneda">
            <TableHeader>
              <TableRow>
                <TableHead>Moneda</TableHead>
                <TableHead className="text-right">
                  {report.scope.cashIncludesFutureMovements ? "Saldo registrado" : "Caja hoy"}
                </TableHead>
                <TableHead className="text-right">Cobros pendientes</TableHead>
                <TableHead className="text-right">Pagos pendientes</TableHead>
                <TableHead className="text-right">Saldo proyectado</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {report.rows.map((row) => (
                <TableRow key={row.currency}>
                  <TableHead scope="row" className="text-foreground">{row.currency}</TableHead>
                  <TableCell className="text-right tabular-nums">{formatMoneyDisplay(row.cashBalance, row.currency)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatMoneyDisplay(row.expectedInflows, row.currency)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatMoneyDisplay(row.expectedOutflows, row.currency)}</TableCell>
                  <ProjectedBalance amount={row.projectedBalance} currency={row.currency} />
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableScroll>
      ) : (
        <p className="text-sm text-muted-foreground">Sin saldos ni vencimientos visibles en este período.</p>
      )}
      {report.rows.map((row) => <CurrencyBreakdown key={row.currency} row={row} />)}
      <UnbilledCertifications projection={report.unbilled} showProject />
    </div>
  );
}
