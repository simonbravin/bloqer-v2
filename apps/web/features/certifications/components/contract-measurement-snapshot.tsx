import type { CertificationLineView } from "@bloqer/services";
import { ListEmptyState } from "@/components/ui/list-empty-state";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableScroll } from "@/components/ui/table-scroll";
import { formatMoneyAmount, formatQtyWithUnit, formatRatePctWithSymbol } from "@/lib/format-money";

/** Historical certificates show the stored values, unaffected by later measurements or amendments. */
export function ContractMeasurementSnapshot({
  lines,
  currency,
  restricted,
}: {
  lines: CertificationLineView[];
  currency: string;
  restricted: boolean;
}) {
  return (
    <section aria-label="Medición contractual" className="space-y-3">
      <div>
        <h2 className="text-base font-semibold">Medición contractual</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          {restricted
            ? "Para consultar la planilla completa del borrador necesitás acceso a Contratos."
            : "Partidas e importes guardados en este certificado."}
        </p>
      </div>
      {!lines.length ? (
        <ListEmptyState
          title="Sin partidas"
          description="Este certificado no contiene mediciones."
        />
      ) : (
        <TableScroll>
          <Table aria-label="Mediciones guardadas" className="min-w-[760px] [&_th]:text-xs">
            <TableHeader>
              <TableRow className="bg-muted/40">
                <TableHead>Partida</TableHead>
                <TableHead className="text-right">Cant. anterior</TableHead>
                <TableHead className="text-right">Cant. período</TableHead>
                <TableHead className="text-right">Económico período</TableHead>
                <TableHead className="text-right">Físico período</TableHead>
                <TableHead className="text-right">Importe · {currency}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.map((line) => (
                <TableRow key={line.id} className="text-right tabular-nums">
                  <TableCell className="min-w-52 whitespace-normal break-words text-left">
                    <span className="mr-2 font-mono text-xs text-muted-foreground">
                      {line.wbsNode.code}
                    </span>
                    {line.wbsNode.name}
                  </TableCell>
                  <TableCell>{formatQtyWithUnit(line.previousQty, line.wbsNode.unit)}</TableCell>
                  <TableCell>{formatQtyWithUnit(line.currentQty, line.wbsNode.unit)}</TableCell>
                  <TableCell>{formatRatePctWithSymbol(line.contractPeriodPct)}</TableCell>
                  <TableCell>{formatRatePctWithSymbol(line.physicalPct)}</TableCell>
                  <TableCell className="font-medium">
                    {formatMoneyAmount(line.periodAmount)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableScroll>
      )}
    </section>
  );
}
