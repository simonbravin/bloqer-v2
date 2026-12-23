"use client";

import Link from "next/link";
import type { PayablesFieldRow } from "@bloqer/services/payables-field";
import {
  PAYABLES_FIELD_URGENCY_LABELS,
  payablesFieldTodayIso,
  payablesFieldUrgency,
} from "@bloqer/services/payables-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PayableStatusBadge } from "./payable-status-badge";
import { formatDate } from "@/lib/format";
import { formatMoneyAmount, isPositiveMoneyAmount } from "@/lib/format-money";
import { cn } from "@/lib/utils";

function urgencyBadgeVariant(
  urgency: ReturnType<typeof payablesFieldUrgency>,
): "destructive" | "default" | "secondary" | "outline" {
  if (urgency === "overdue") return "destructive";
  if (urgency === "due_today") return "default";
  if (urgency === "paid") return "outline";
  return "secondary";
}

export function PayableFieldCard({
  row,
  hrefPrefix,
}: {
  row: PayablesFieldRow;
  hrefPrefix: string;
}) {
  const todayIso = payablesFieldTodayIso();
  const urgency = payablesFieldUrgency(row, todayIso);
  const detailHref = `${hrefPrefix}/${row.id}`;

  return (
    <article
      className={cn(
        "rounded-lg border bg-card p-4",
        urgency === "overdue" && "border-destructive/40",
      )}
      data-testid="payables-field-card"
      data-payable-id={row.id}
    >
      {row.companyName ? (
        <p className="mb-1 text-xs font-medium text-muted-foreground [overflow-wrap:anywhere]">{row.companyName}</p>
      ) : null}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="text-base font-semibold leading-snug [overflow-wrap:anywhere]">{row.supplierName}</h3>
        <div className="flex shrink-0 flex-wrap justify-end gap-1">
          <Badge variant={urgencyBadgeVariant(urgency)} data-testid="payables-field-urgency">
            {PAYABLES_FIELD_URGENCY_LABELS[urgency]}
          </Badge>
          {row.status === "PARTIAL" && <PayableStatusBadge status={row.status} />}
        </div>
      </div>
      <p className="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
        {[row.supplierInvoiceCode, row.projectName].filter(Boolean).join(" · ")}
      </p>
      <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1 text-sm [overflow-wrap:anywhere]">
        <dt className="font-medium">Saldo · {row.currency}</dt>
        <dd className="text-right text-base font-semibold tabular-nums">
          {formatMoneyAmount(row.balanceDue, row.currency)}
        </dd>
        <dt className="text-muted-foreground">Vencimiento</dt>
        <dd className="text-right tabular-nums">{formatDate(row.dueDateIso)}</dd>
        <dt className="text-muted-foreground">Total</dt>
        <dd className="text-right tabular-nums">{formatMoneyAmount(row.originalAmount, row.currency)}</dd>
        <dt className="text-muted-foreground">Pagado</dt>
        <dd className="text-right tabular-nums">{formatMoneyAmount(row.paidAmount, row.currency)}</dd>
        {isPositiveMoneyAmount(row.creditedAmount) && (
          <>
            <dt className="text-muted-foreground">Créditos NC (sin caja)</dt>
            <dd className="text-right tabular-nums">{formatMoneyAmount(row.creditedAmount, row.currency)}</dd>
          </>
        )}
        {row.advanceAppliedAmount && isPositiveMoneyAmount(row.advanceAppliedAmount) && (
          <>
            <dt className="text-muted-foreground">Anticipo aplicado</dt>
            <dd className="text-right tabular-nums">{formatMoneyAmount(row.advanceAppliedAmount, row.currency)}</dd>
          </>
        )}
      </dl>
      <Button asChild variant="outline" className="mt-4 min-h-11 w-full" data-testid="payables-field-card-open">
        <Link href={detailHref}>Ver cuenta</Link>
      </Button>
    </article>
  );
}
