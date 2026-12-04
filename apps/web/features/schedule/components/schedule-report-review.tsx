import type { ReactNode } from "react";
import Link from "next/link";
import {
  getProjectProgressReport,
  ServiceError,
  type ProjectProgressFilters,
  type ServiceContext,
} from "@bloqer/services";
import { formatDate } from "@/lib/format";
import { formatRatePctWithSymbol } from "@/lib/format-money";
import { ScheduleProgressCutProvider } from "./schedule-progress-cut";

export async function ScheduleReportReview({
  projectId,
  filters,
  ctx,
  reportHref,
  children,
}: {
  projectId: string;
  filters: ProjectProgressFilters;
  ctx: ServiceContext;
  reportHref: string;
  children: ReactNode;
}) {
  let report;
  try {
    report = await getProjectProgressReport(projectId, filters, ctx);
  } catch (error) {
    if (!(error instanceof ServiceError)) throw error;
    if (error.code === "FORBIDDEN") return children;
    if (!["VALIDATION", "CONFLICT", "NOT_FOUND"].includes(error.code)) throw error;
    return (
      <>
        <p role="alert" className="text-sm">
          El corte solicitado no está disponible.{" "}
          <Link
            href={`/proyectos/${projectId}/reportes/avances`}
            className="text-primary underline"
          >
            Revisar el alcance
          </Link>
        </p>
        {children}
      </>
    );
  }
  if (report.type !== "REPORT" || !report.sourceAccess.schedule) return children;
  const items = report.rows.flatMap((row) =>
    row.scheduleTask
      ? [
          {
            taskId: row.scheduleTask.id,
            wbsNodeId: row.wbsNodeId,
            wbsCode: row.wbsCode,
            wbsName: row.wbsName,
            planPct: row.planPct,
            physicalPct: row.physicalPct,
            variancePp: row.variancePp,
          },
        ]
      : [],
  );
  return (
    <ScheduleProgressCutProvider
      cut={{ dateTo: report.dateTo, reportHref, items, jobsiteAvailable: report.sourceAccess.jobsite }}
    >
      <section
        aria-label="Corte del reporte"
        className="space-y-1 rounded-lg border bg-card px-4 py-3 text-sm"
      >
        <h2 className="font-semibold">Corte del {formatDate(`${report.dateTo}T12:00:00Z`)}</h2>
        <p>
          {report.budgetName} · {report.currency} · Cobertura del plan{" "}
          {formatRatePctWithSymbol(report.plan.coveragePct)} ·{" "}
          {report.sourceAccess.jobsite
            ? `Cobertura física ${formatRatePctWithSymbol(report.physical.coveragePct)}`
            : "Libro de obra no disponible"}
        </p>
        <p className="text-xs text-muted-foreground">
          {report.sourceAccess.jobsite
            ? "Abrí una tarea para comparar su plan con el libro aprobado al corte."
            : "Abrí una tarea para consultar su plan al corte."}{" "}
          Las barras y los estados muestran el cronograma actual.
        </p>
      </section>
      {children}
    </ScheduleProgressCutProvider>
  );
}
