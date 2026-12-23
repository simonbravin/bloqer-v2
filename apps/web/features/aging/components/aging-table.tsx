"use client";

import Link from "next/link";
import { useState } from "react";
import type { AgingReport, AgingRow, AgingItem } from "@bloqer/services";
import { formatCurrencyDisplay, formatDate } from "@/lib/format";
import { formatMoneyAmount, isPositiveMoneyAmount } from "@/lib/format-money";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
  tableStickyNameCellClass,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { TableScroll } from "@/components/ui/table-scroll";
import { AgingBucketBadge } from "./aging-bucket-badge";

interface Props {
  report: AgingReport;
  payableBase?: string;
}

function formatAmount(value: string) {
  return formatMoneyAmount(value);
}

const STATUS_LABELS: Record<string, string> = {
  OPEN: "Abierta",
  PARTIAL: "Parcial",
  OVERDUE: "Vencida",
  PAID: "Saldada",
  CANCELLED: "Cancelada",
};

function ItemRows({ items, payableBase }: { items: AgingItem[]; payableBase?: string }) {
  const showAdvances = items.some(item => item.advanceAppliedAmount && isPositiveMoneyAmount(item.advanceAppliedAmount));
  return (
    <TableRow>
      <TableCell colSpan={8} className="whitespace-normal p-0">
        <TableScroll>
          <Table className="text-xs">
            <TableHeader>
              <TableRow className="bg-muted/40 hover:bg-muted/40">
                <TableHead className="font-normal">Factura</TableHead>
                <TableHead className="font-normal">Proyecto</TableHead>
                <TableHead className="font-normal">Emisión</TableHead>
                <TableHead className="font-normal">Vencimiento</TableHead>
                <TableHead className="text-right font-normal">Original</TableHead>
                <TableHead className="text-right font-normal">Pagado</TableHead>
                <TableHead className="text-right font-normal">Créditos NC</TableHead>
                {showAdvances && <TableHead className="text-right font-normal">Anticipo aplicado</TableHead>}
                <TableHead className="text-right font-normal">Saldo</TableHead>
                <TableHead className="font-normal">Estado</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => (
                <TableRow key={item.id} className="hover:bg-muted/20">
                  <TableCell className="font-mono">{payableBase ? (
                    <Link className="inline-flex min-h-9 items-center underline" href={`${payableBase}/facturas-proveedor/${item.invoiceId}`} prefetch={false}>#{item.invoiceNumber}</Link>
                  ) : `#${item.invoiceNumber}`}
                    {payableBase && item.companyName && (
                      <span className="block font-sans text-xs text-muted-foreground">{item.companyName}</span>
                    )}
                  </TableCell>
                  <TableCell className="max-w-[160px] truncate">
                    {item.projectName || "Empresa"}
                  </TableCell>
                  <TableCell>{formatDate(item.issueDate)}</TableCell>
                  <TableCell>
                    <span>{formatDate(item.dueDate)}</span>
                    {item.daysOverdue > 0 && (
                      <span className="ml-1 text-red-500">({item.daysOverdue}d)</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatAmount(item.originalAmount)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-muted-foreground">
                    {formatAmount(item.paidAmount)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-muted-foreground">
                    {formatAmount(item.creditedAmount)}
                  </TableCell>
                  {showAdvances && <TableCell className="text-right tabular-nums text-muted-foreground">{formatAmount(item.advanceAppliedAmount ?? "0.00")}</TableCell>}
                  <TableCell className="text-right tabular-nums font-medium">
                    {formatAmount(item.balanceDue)}
                  </TableCell>
                  <TableCell>
                    <AgingBucketBadge bucket={item.bucket} />
                    <span className="ml-1 text-muted-foreground">
                      {STATUS_LABELS[item.status] ?? item.status}
                    </span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableScroll>
      </TableCell>
    </TableRow>
  );
}

function GroupRow({
  row,
  expanded,
  onToggle,
  payableBase,
}: {
  payableBase?: string;
  row: AgingRow;
  expanded: boolean;
  onToggle: () => void;
}) {
  const hasItems = row.items.length > 0;
  return (
    <>
      <TableRow>
        <TableCell
          className={cn(tableStickyNameCellClass, "font-medium")}
          title={row.contactName}
        >
          <button
            type="button"
            onClick={onToggle}
            disabled={!hasItems}
            aria-expanded={hasItems ? expanded : undefined}
            className="flex w-full min-w-0 items-center truncate text-left font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
          >
            <span className="mr-2 shrink-0 text-muted-foreground" aria-hidden>
              {hasItems ? (expanded ? "▾" : "▸") : "•"}
            </span>
            <span className="truncate">{row.contactName}</span>
          </button>
        </TableCell>
        <TableCell className="text-xs text-muted-foreground">
          {formatCurrencyDisplay(row.currency)}
        </TableCell>
        <TableCell className="text-right tabular-nums text-emerald-600 dark:text-emerald-400">
          {isPositiveMoneyAmount(row.current) ? formatAmount(row.current) : "—"}
        </TableCell>
        <TableCell className="text-right tabular-nums text-yellow-700 dark:text-yellow-400">
          {isPositiveMoneyAmount(row.bucket1_30) ? formatAmount(row.bucket1_30) : "—"}
        </TableCell>
        <TableCell className="text-right tabular-nums text-orange-700 dark:text-orange-400">
          {isPositiveMoneyAmount(row.bucket31_60) ? formatAmount(row.bucket31_60) : "—"}
        </TableCell>
        <TableCell className="text-right tabular-nums text-red-600 dark:text-red-400">
          {isPositiveMoneyAmount(row.bucket61_90) ? formatAmount(row.bucket61_90) : "—"}
        </TableCell>
        <TableCell className="text-right tabular-nums text-red-700 dark:text-red-300 font-medium">
          {isPositiveMoneyAmount(row.bucket90Plus) ? formatAmount(row.bucket90Plus) : "—"}
        </TableCell>
        <TableCell className="text-right tabular-nums font-semibold">
          {formatAmount(row.totalBalance)}
        </TableCell>
      </TableRow>
      {expanded && hasItems && <ItemRows items={row.items} payableBase={payableBase} />}
    </>
  );
}

export function AgingTable({ report, payableBase }: Props) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  function toggle(key: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  if (report.rows.length === 0) {
    return null;
  }

  return (
    <div className="space-y-0">
      <TableScroll stickyFirstColumn>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Cliente / Proveedor</TableHead>
              <TableHead>Moneda</TableHead>
              <TableHead className="text-right text-emerald-600 dark:text-emerald-400">
                Al día
              </TableHead>
              <TableHead className="text-right text-yellow-700 dark:text-yellow-400">
                1–30d
              </TableHead>
              <TableHead className="text-right text-orange-700 dark:text-orange-400">
                31–60d
              </TableHead>
              <TableHead className="text-right text-red-600 dark:text-red-400">61–90d</TableHead>
              <TableHead className="text-right text-red-700 dark:text-red-300">+90d</TableHead>
              <TableHead className="text-right">Total</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {report.rows.map((row) => {
              const key = `${row.contactId}::${row.currency}`;
              return (
                <GroupRow
                  key={key}
                  row={row}
                  payableBase={payableBase}
                  expanded={expanded.has(key)}
                  onToggle={() => toggle(key)}
                />
              );
            })}
          </TableBody>
          <TableFooter className="bg-muted/50 font-semibold">
            {Object.entries(report.byCurrency).map(([currency, t]) => <TableRow key={currency}>
              <TableCell colSpan={2}>Total {currency}</TableCell>
              <TableCell className="text-right tabular-nums">{formatAmount(t.current)}</TableCell>
              <TableCell className="text-right tabular-nums">
                {formatAmount(t.bucket1_30)}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {formatAmount(t.bucket31_60)}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {formatAmount(t.bucket61_90)}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {formatAmount(t.bucket90Plus)}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {formatAmount(t.totalBalance)}
              </TableCell>
            </TableRow>)}
          </TableFooter>
        </Table>
      </TableScroll>

      {Object.keys(report.byCurrency).length > 1 && (
        <div className="border-t px-4 py-3 flex flex-wrap gap-4 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">Desglose por moneda:</span>
          {Object.entries(report.byCurrency).map(([cur, totals]) => (
            <span key={cur}>
              <span className="font-mono font-medium text-foreground">
                {formatCurrencyDisplay(cur)}
              </span>{" "}
              {formatAmount(totals.totalBalance)}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
