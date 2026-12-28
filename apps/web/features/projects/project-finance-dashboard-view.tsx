"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import type { ProjectFinanceDashboard } from "@bloqer/services";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableScroll } from "@/components/ui/table-scroll";
import { ProjectPageHeader } from "@/components/layout/project-page-header";
import { KpiStatGrid } from "@/components/ui/kpi-stat-grid";
import { DashboardKpiCard } from "@/features/dashboard/dashboard-kpi-card";
import { IncomeExpenseChart } from "@/features/reports/income-expense-chart";
import {
  MonthlyTrendRangeToggle,
  readTrendMonthsParam,
} from "@/features/finance/components/monthly-trend-range-toggle";
import { CostCompositionChart } from "@/features/projects/cost-composition-chart";
import { ProjectFinanceSnapshotPanel } from "@/features/project-cash-flow/project-finance-snapshot-panel";
import { UnbilledCertifications } from "@/features/finance/components/unbilled-certifications";
import { ProjectCashFlowChart } from "@/features/project-cash-flow/components/project-cash-flow-chart";
import {
  FinanceLayerBadge,
} from "@/features/finance/components/project-finance-layers-guide";
import { KpiStatCard } from "@/components/ui/kpi-stat-card";
import { formatMoneyAmount, formatMoneyDisplay, isPositiveMoneyAmount, isZeroMoneyAmount } from "@/lib/format-money";

function warningText(w: { module: string; section: string; reason: string }): string {
  if (w.reason === "TENANT_MODULE_DISABLED") return `Módulo ${w.module} deshabilitado (${w.section}).`;
  if (w.reason === "MISSING_PERMISSION") return `Sin permiso para ${w.module} (${w.section}).`;
  return `No se pudieron cargar datos de ${w.module} (${w.section}).`;
}

function MoneyList({ rows, emptyLabel }: { rows: { currency: string; amount: string }[]; emptyLabel: string }) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">{emptyLabel}</p>;
  return (
    <ul className="space-y-1 text-sm">
      {rows.map((r) => (
        <li key={r.currency} className="flex justify-between gap-2 tabular-nums">
          <span className="text-muted-foreground">{r.currency}</span>
          <span className="font-medium">{formatMoneyAmount(r.amount, r.currency)}</span>
        </li>
      ))}
    </ul>
  );
}

export function ProjectFinanceDashboardView({ dashboard }: { dashboard: ProjectFinanceDashboard }) {
  const { project, sections, warnings } = dashboard.overview;
  const router = useRouter();
  const searchParams = useSearchParams();
  const projectId = project.id;
  const moneyCurrency = dashboard.incomeExpense?.displayCurrency ?? "ARS";
  const selectedMonths = readTrendMonthsParam(searchParams.get("months"), dashboard.months);

  function setMonths(months: number) {
    const p = new URLSearchParams(searchParams.toString());
    p.set("months", String(months));
    router.replace(`/proyectos/${projectId}/finanzas?${p.toString()}`, { scroll: false });
  }

  const wbs =
    dashboard.wbsAlerts && "nearCompletion" in dashboard.wbsAlerts ? dashboard.wbsAlerts : null;
  const composition =
    dashboard.costComposition && dashboard.costComposition.type === "COMPOSITION"
      ? dashboard.costComposition
      : null;

  const cashCur =
    dashboard.cashFlow?.currencies.find((c) => c.currency === moneyCurrency) ??
    dashboard.cashFlow?.currencies[0];
  const exclusions = dashboard.cashFlow?.warnings.sectionsExcluded ?? [];
  const inflowsAvailable = !exclusions.some(({ module }) => module === "AR");
  const outflowsAvailable = !exclusions.some(({ module }) => module === "AP");
  const completeCash = inflowsAvailable && outflowsAvailable;
  const projectedInflowsAvailable = !dashboard.cashProjection?.sectionsExcluded.some(({ module }) => module === "AR");
  const projectedOutflowsAvailable = !dashboard.cashProjection?.sectionsExcluded.some(({ module }) => module === "AP");

  return (
    <div className="space-y-6">
      <ProjectPageHeader
        title="Tablero de finanzas"
        subtitle={
          <span className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {project.code ? <span className="font-mono">{project.code}</span> : null}
            <Link href={`/proyectos/${projectId}`} className="underline underline-offset-2">
              Ver resumen de obra
            </Link>
          </span>
        }
      />

      {warnings.length > 0 ? (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-950 dark:text-amber-100">
          <ul className="list-inside list-disc space-y-1">
            {warnings.map((w, i) => (
              <li key={`${w.module}-${i}`}>{warningText(w)}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <ProjectFinanceSnapshotPanel snapshot={dashboard.financeSnapshot} />

      {(dashboard.monthBalance || dashboard.monthCashFlow) && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              Visión rápida del mes
            </h2>
            <FinanceLayerBadge layer="accrued" />
          </div>
          <KpiStatGrid title={null} columns={4}>
            {dashboard.monthBalance ? (
              <>
                <KpiStatCard
                  label={`Balance (${dashboard.monthBalance.periodLabel})`}
                  value={formatMoneyDisplay(
                    dashboard.monthBalance.grossMarginAccrued,
                    dashboard.monthBalance.currency,
                  )}
                  helper={dashboard.monthBalance.grossMarginAccrued === null
                    ? "Margen no calculable con las fuentes disponibles"
                    : "MB devengado de este mes"}
                  tone={
                    isZeroMoneyAmount(dashboard.monthBalance.grossMarginAccrued)
                      ? "muted"
                      : isPositiveMoneyAmount(dashboard.monthBalance.grossMarginAccrued)
                        ? "success"
                        : "danger"
                  }
                />
                {dashboard.incomeExpense?.sourcesAvailable.certifications ? <KpiStatCard
                  label="Certificado"
                  value={formatMoneyAmount(
                    dashboard.monthBalance.certifiedAmount,
                    dashboard.monthBalance.currency,
                  )}
                /> : null}
                {dashboard.incomeExpense?.sourcesAvailable.ap ? <KpiStatCard
                  label="Costo devengado"
                  value={formatMoneyAmount(
                    dashboard.monthBalance.costAccrued,
                    dashboard.monthBalance.currency,
                  )}
                /> : null}
              </>
            ) : null}
            {dashboard.monthCashFlow ? (
              <KpiStatCard
                label={`${completeCash ? "Flujo de caja" : "Saldo visible"} (${dashboard.monthCashFlow.periodLabel})`}
                value={formatMoneyAmount(
                  dashboard.monthCashFlow.netCashFlow,
                  dashboard.monthCashFlow.currency,
                )}
                helper={completeCash
                  ? `Entradas ${formatMoneyAmount(dashboard.monthCashFlow.inflows, dashboard.monthCashFlow.currency)} · Salidas ${formatMoneyAmount(dashboard.monthCashFlow.outflows, dashboard.monthCashFlow.currency)}`
                  : inflowsAvailable ? "Solo incluye cobros confirmados." : "Solo incluye pagos confirmados."}
                tone={!completeCash ? "default" :
                  isZeroMoneyAmount(dashboard.monthCashFlow.netCashFlow)
                    ? "muted"
                    : isPositiveMoneyAmount(dashboard.monthCashFlow.netCashFlow)
                      ? "success"
                      : "danger"
                }
              />
            ) : null}
          </KpiStatGrid>
        </section>
      )}

      <Card className="rounded-xl border bg-card shadow-sm">
        <CardHeader className="border-b border-border/60 pb-4">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div className="min-w-0 space-y-1">
              <CardTitle className="text-base">Tendencia mensual</CardTitle>
              <CardDescription>Ingresos vs gastos por mes · capa devengada</CardDescription>
            </div>
            <MonthlyTrendRangeToggle months={selectedMonths} onChange={setMonths} />
          </div>
        </CardHeader>
        <CardContent className="min-w-0 pt-4">
          {dashboard.incomeExpense && dashboard.incomeExpense.byCurrency.some((slice) => slice.series.length > 0) ? (
            <div className="space-y-4">
              {dashboard.incomeExpense.byCurrency.filter((slice) => slice.series.length > 0).map((slice) => (
                <section key={slice.currency} aria-label={`Tendencia mensual en ${slice.currency}`}>
                  <p className="text-sm font-medium">{slice.currency}</p>
                  <IncomeExpenseChart series={slice.series} currency={slice.currency} sourcesAvailable={dashboard.incomeExpense?.sourcesAvailable} embedded />
                </section>
              ))}
            </div>
          ) : (
            <p className="py-8 text-center text-sm text-muted-foreground">
              Sin tendencia de ingresos vs gastos.{" "}
              <Link
                href={`/proyectos/${projectId}/reportes/ingresos-gastos`}
                className="underline underline-offset-2"
              >
                Ver reporte
              </Link>
            </p>
          )}
        </CardContent>
      </Card>

      {composition ? (
        <CostCompositionChart composition={composition} />
      ) : sections.budget?.canViewCostControl ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Composición de gastos</CardTitle>
          </CardHeader>
          <CardContent className="py-8 text-center text-sm text-muted-foreground">
            Sin datos de composición.{" "}
            <Link
              href={sections.budget.costControlLink}
              className="underline underline-offset-2"
            >
              Control de costos
            </Link>
          </CardContent>
        </Card>
      ) : null}

      {cashCur && cashCur.periods.length > 0 ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base flex flex-wrap items-center gap-2">
                {completeCash ? "Flujo de caja mensual" : "Saldo visible mensual"}
              <FinanceLayerBadge layer="cash" />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="mb-3 text-xs">
              <Link href={`/proyectos/${projectId}/flujo-caja`} className="text-primary underline underline-offset-2">
                Ver detalle
              </Link>
            </p>
            <ProjectCashFlowChart
              periods={cashCur.periods}
              currency={cashCur.currency}
              variant="trend"
              inflowsAvailable={inflowsAvailable}
              outflowsAvailable={outflowsAvailable}
            />
          </CardContent>
        </Card>
      ) : null}

      {dashboard.kpis.length > 0 ? (
        <KpiStatGrid title="Indicadores" columns={3}>
          {dashboard.kpis.map((k) => (
            <DashboardKpiCard key={k.key} kpi={k} />
          ))}
        </KpiStatGrid>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        {sections.ar?.canView ? (
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex flex-wrap items-center gap-2">
                Cuentas por cobrar
                <FinanceLayerBadge layer="obligations" />
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <MoneyList rows={sections.ar.totalReceivableByCurrency} emptyLabel="Sin saldo abierto." />
              <div className="flex flex-wrap gap-2">
                <Button asChild variant="outline" size="sm">
                  <Link href={sections.ar.links.receivables}>Ver C×C</Link>
                </Button>
                {dashboard.overview.canViewCertifications ? (
                  <Button asChild variant="outline" size="sm">
                    <Link href={`/proyectos/${projectId}/certificaciones`}>Ver certificaciones</Link>
                  </Button>
                ) : null}
              </div>
            </CardContent>
          </Card>
        ) : null}

        {sections.ap?.canView ? (
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex flex-wrap items-center gap-2">
                Cuentas por pagar
                <FinanceLayerBadge layer="obligations" />
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <MoneyList rows={sections.ap.totalPayableByCurrency} emptyLabel="Sin saldo abierto." />
              <Button asChild variant="outline" size="sm">
                <Link href={sections.ap.links.payables}>Ver C×P</Link>
              </Button>
            </CardContent>
          </Card>
        ) : null}
      </div>

      {dashboard.cashProjection && dashboard.cashProjection.currencies.length > 0 ? (
        <Card>
          <CardHeader className="border-b border-border/60">
            <CardTitle className="text-base">Proyección de caja (90 días)</CardTitle>
          </CardHeader>
          <CardContent className="pt-4">
            <p className="mb-3 text-xs">
              <Link href={`/proyectos/${projectId}/reportes/caja`} className="text-primary underline underline-offset-2">
                Reporte completo
              </Link>
            </p>
            <TableScroll>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Moneda</TableHead>
                    <TableHead className="text-right">Cobros esp.</TableHead>
                    <TableHead className="text-right">Pagos esp.</TableHead>
                    <TableHead className="text-right">
                      {projectedInflowsAvailable && projectedOutflowsAvailable ? "Neto esp." : "Saldo visible"}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {dashboard.cashProjection.currencies.map((c) => (
                    <TableRow key={c.currency}>
                      <TableCell>{c.currency}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {projectedInflowsAvailable ? formatMoneyAmount(c.totalExpectedInflows, c.currency) : "—"}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {projectedOutflowsAvailable ? formatMoneyAmount(c.totalExpectedOutflows, c.currency) : "—"}
                      </TableCell>
                      <TableCell className="text-right tabular-nums font-medium">
                        {formatMoneyAmount(c.netExpected, c.currency)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableScroll>
          </CardContent>
        </Card>
      ) : null}

      {dashboard.cashProjection && (
        <UnbilledCertifications projection={dashboard.cashProjection.unbilled} />
      )}

      {dashboard.topSuppliers.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Top proveedores</CardTitle>
          </CardHeader>
          <CardContent>
            <TableScroll>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Proveedor</TableHead>
                    <TableHead className="text-right">Devengado</TableHead>
                    <TableHead className="text-right">Pagado</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {dashboard.topSuppliers.map((s) => (
                    <TableRow key={s.supplierContactId}>
                      <TableCell className="font-medium">{s.supplierName}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatMoneyAmount(s.accruedCost, s.currency)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-muted-foreground">
                        {formatMoneyAmount(s.paidCost, s.currency)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableScroll>
            <Button asChild variant="link" size="sm" className="mt-3 px-0">
              <Link href={`/proyectos/${projectId}/reportes/proveedores`}>
                Ver reporte de proveedores
              </Link>
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {wbs &&
      (wbs.nearCompletion.length > 0 ||
        wbs.favorableAtCompletion.length > 0 ||
        wbs.unfavorableAtCompletion.length > 0) ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {wbs.nearCompletion.length > 0 ? (
            <WbsTable
              title="EDT cerca de completarse"
              rows={wbs.nearCompletion}
              valueColumn="progressPct"
              valueSuffix="%"
            />
          ) : null}
          {wbs.unfavorableAtCompletion.length > 0 ? (
            <WbsTable
              title="Sobre presupuesto al 100%"
              rows={wbs.unfavorableAtCompletion}
              valueColumn="varianceAmount"
              moneyCurrency={wbs.currency}
              tone="destructive"
            />
          ) : null}
          {wbs.favorableAtCompletion.length > 0 ? (
            <WbsTable
              title="Bajo presupuesto al 100%"
              rows={wbs.favorableAtCompletion}
              valueColumn="varianceAmount"
              moneyCurrency={wbs.currency}
            />
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {sections.budget?.canViewCostControl ? (
          <Button asChild variant="outline" size="sm">
            <Link href={sections.budget.costControlLink}>Control de costos</Link>
          </Button>
        ) : null}
        {sections.treasury?.canView ? (
          <Button asChild variant="outline" size="sm">
            <Link href={sections.treasury.cashFlowLink}>Flujo de caja</Link>
          </Button>
        ) : null}
        <Button asChild variant="outline" size="sm">
          <Link href={`/proyectos/${projectId}/reportes`}>Hub de reportes</Link>
        </Button>
      </div>
    </div>
  );
}

function WbsTable({
  title,
  rows,
  valueColumn,
  valueSuffix = "",
  moneyCurrency = "ARS",
  tone,
}: {
  title: string;
  rows: {
    wbsCode: string;
    wbsName: string;
    href: string;
    progressPct?: string;
    varianceAmount?: string;
  }[];
  valueColumn: "progressPct" | "varianceAmount";
  valueSuffix?: string;
  moneyCurrency?: string;
  tone?: "destructive";
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        <TableScroll>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Partida</TableHead>
                <TableHead className="text-right">{valueColumn === "progressPct" ? "Avance" : "Varianza"}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.href}>
                  <TableCell>
                    <Link href={r.href} className="font-medium hover:underline">
                      <span className="font-mono text-xs text-muted-foreground">{r.wbsCode}</span>
                      <span className="ml-2">{r.wbsName}</span>
                    </Link>
                  </TableCell>
                  <TableCell
                    className={
                      tone === "destructive"
                        ? "text-right tabular-nums font-medium text-destructive"
                        : "text-right tabular-nums font-medium"
                    }
                  >
                    {valueColumn === "progressPct"
                      ? `${r.progressPct}${valueSuffix}`
                      : formatMoneyAmount(r.varianceAmount ?? "0", moneyCurrency)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableScroll>
      </CardContent>
    </Card>
  );
}
