"use client";

import type { CertificationVsBudgetRow } from "@bloqer/services";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableScroll } from "@/components/ui/table-scroll";
import { formatMoneyAmount, formatRatePctWithSymbol, isPositiveMoneyAmount } from "@/lib/format-money";

type Props = {
  rows: CertificationVsBudgetRow[];
  currency: string;
};

export function CertificationVsBudgetTable({ rows, currency }: Props) {
  const pending = rows.filter((r) => isPositiveMoneyAmount(r.pendingCertify));

  return (
    <div className="space-y-3">
      {pending.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          {pending.length} partida(s) con venta presupuestada pendiente de certificar.
        </p>
      ) : null}
      <TableScroll>
        <Table className="text-xs">
          <TableHeader className="sticky top-0 z-10 bg-muted/50">
            <TableRow>
              <TableHead className="w-24">Partida</TableHead>
              <TableHead>Ítem</TableHead>
              <TableHead className="text-right">Venta presup.</TableHead>
              <TableHead className="text-right">Certificado acum.</TableHead>
              <TableHead className="text-right">%</TableHead>
              <TableHead className="text-right">Pendiente</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.wbsNodeId ?? row.contractItemId}>
                <TableCell className="font-mono">{row.wbsCode}</TableCell>
                <TableCell className="max-w-[min(18rem,35vw)] truncate" title={row.wbsName}>
                  {row.wbsName}
                </TableCell>
                <TableCell className="text-right font-mono">{formatMoneyAmount(row.budgetSale, currency)}</TableCell>
                <TableCell className="text-right font-mono">{formatMoneyAmount(row.certifiedCumulative, currency)}</TableCell>
                <TableCell className="text-right text-muted-foreground">
                  {formatRatePctWithSymbol(row.certifiedPct)}
                </TableCell>
                <TableCell className="text-right font-mono">
                  {isPositiveMoneyAmount(row.pendingCertify) ? formatMoneyAmount(row.pendingCertify, currency) : "—"}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableScroll>
    </div>
  );
}
