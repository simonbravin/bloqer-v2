"use client";

import { createContext, useContext, type ReactNode } from "react";
import Link from "next/link";
import type { ProjectProgressRow } from "@bloqer/services";
import { formatDate } from "@/lib/format";
import { formatRatePctDisplay, formatRatePctWithSymbol } from "@/lib/format-money";

type CutItem = Pick<
  ProjectProgressRow,
  "wbsNodeId" | "wbsCode" | "wbsName" | "planPct" | "physicalPct" | "variancePp"
> & { taskId: string };
type Cut = { dateTo: string; reportHref: string; items: CutItem[]; jobsiteAvailable: boolean };
const ProgressCut = createContext<Cut | null>(null);

export function ScheduleProgressCutProvider({ cut, children }: { cut: Cut; children: ReactNode }) {
  return <ProgressCut.Provider value={cut}>{children}</ProgressCut.Provider>;
}

export function ScheduleTaskProgressCut({ taskId }: { taskId: string }) {
  const cut = useContext(ProgressCut);
  if (!cut) return null;
  const items = cut.items.filter((item) => item.taskId === taskId);
  return (
    <section
      aria-label="Avance de la tarea al corte"
      className="space-y-2 rounded-lg border bg-muted/20 p-3 text-sm"
    >
      <h3 className="font-medium">Avance al {formatDate(`${cut.dateTo}T12:00:00Z`)}</h3>
      {items.length === 0 && <p>Sin partida vinculada de forma inequívoca en este alcance.</p>}
      {items.map((item) => (
        <div key={item.wbsNodeId}>
          <p className="text-xs text-muted-foreground">
            {item.wbsCode} · {item.wbsName}
          </p>
          <dl className="mt-1 grid grid-cols-3 gap-2 tabular-nums">
            <div>
              <dt className="text-xs">Plan vigente</dt>
              <dd>{formatRatePctWithSymbol(item.planPct)}</dd>
            </div>
            {cut.jobsiteAvailable && (
              <>
                <div>
                  <dt className="text-xs">Libro aprobado</dt>
                  <dd>{formatRatePctWithSymbol(item.physicalPct)}</dd>
                </div>
                <div>
                  <dt className="text-xs">Desvío</dt>
                  <dd>
                    {item.variancePp === null ? "—" : `${formatRatePctDisplay(item.variancePp)} pp`}
                  </dd>
                </div>
              </>
            )}
          </dl>
        </div>
      ))}
      {!cut.jobsiteAvailable && <p className="text-xs text-muted-foreground">Libro de obra no disponible.</p>}
      <Link href={cut.reportHref} className="inline-block py-1 text-primary underline">
        Volver al reporte del corte
      </Link>
    </section>
  );
}
