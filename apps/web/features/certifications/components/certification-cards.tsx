import Link from "next/link";
import { formatDbDate } from "@/lib/format";
import { formatMoneyAmount } from "@/lib/format-money";
import { CertificationStatusBadge } from "./certification-status-badge";
import type { CertificationListItem } from "./certification-list";

export function CertificationCards({
  certifications,
  projectId,
}: {
  certifications: CertificationListItem[];
  projectId: string;
}) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {certifications.map((c) => (
        <Link
          key={c.id}
          href={`/proyectos/${projectId}/certificaciones/${c.id}`}
          className="flex min-w-0 flex-col gap-3 rounded-lg border bg-card p-4 shadow-sm transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="font-mono text-sm font-medium">{c.code}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{c.basisLabel}</p>
            </div>
            <CertificationStatusBadge status={c.status} />
          </div>
          <dl className="space-y-2 text-sm tabular-nums">
            <div>
              <dt className="text-xs text-muted-foreground">Período medido</dt>
              <dd>
                {formatDbDate(c.periodStart)} — {formatDbDate(c.periodEnd)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Emisión</dt>
              <dd>{formatDbDate(c.issueDate)}</dd>
            </div>
          </dl>
          <p className="mt-auto break-words border-t pt-3 text-lg font-semibold tabular-nums">
            {formatMoneyAmount(c.totalAmount, c.currency)}
          </p>
        </Link>
      ))}
    </div>
  );
}
