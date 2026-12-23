import Link from "next/link";
import { Suspense } from "react";
import { formatDate } from "@/lib/format";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  tableNameCellClass,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { ListEmptyState } from "@/components/ui/list-empty-state";
import { TableScroll } from "@/components/ui/table-scroll";
import { UrlSortableTableHead } from "@/components/ui/url-sortable-table-head";
import { SupplierInvoiceStatusBadge } from "./supplier-invoice-status-badge";
import { PayableStatusBadge } from "./payable-status-badge";
import type { SupplierInvoiceListItem } from "./supplier-invoice-list";
import { formatInvoiceLetterBadge } from "@bloqer/domain";
import { formatMoneyAmount } from "@/lib/format-money";
import { DocumentClassBadge } from "@/features/finance/components/document-class-badge";
import { FiscalDocumentKindBadge } from "@/features/finance/components/fiscal-document-kind-badge";

const PAYABLE_OPEN = new Set(["OPEN", "PARTIAL", "OVERDUE"]);

export function SupplierInvoiceTable({
  invoices,
  hrefPrefix,
  payableHrefPrefix,
  canRegisterPayment = false,
}: {
  invoices: SupplierInvoiceListItem[];
  /** Procurement-only readers can see the reference without entering AP. */
  hrefPrefix: string | null;
  /** Base path for CxP detail/pay, e.g. `/finanzas/cuentas-por-pagar` or `/proyectos/:id/cuentas-por-pagar`. */
  payableHrefPrefix?: string;
  /** [D-069] Only show /pagar deep-link when the viewer may register AP payments. */
  canRegisterPayment?: boolean;
}) {
  if (invoices.length === 0) {
    return (
      <ListEmptyState
        title="No hay facturas de proveedor"
        description="Registrá un gasto o factura (con o sin OC). Para sueldos y reintegros, el payee es un Empleado del Directorio."
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <Button asChild size="sm" variant="outline">
              <Link href="/ayuda/gasto-corporativo">Cómo cargar un gasto</Link>
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link href="/ayuda/pagar-un-sueldo">Cómo pagar un sueldo</Link>
            </Button>
          </div>
        }
      />
    );
  }

  return (
    <TableScroll>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Código</TableHead>
            <TableHead>Tipo</TableHead>
            <TableHead>Letra</TableHead>
            <TableHead>Clase</TableHead>
            <TableHead>Proveedor</TableHead>
            <Suspense fallback={<TableHead>Emisión</TableHead>}>
              <UrlSortableTableHead label="Emisión" defaultDir="desc" />
            </Suspense>
            <TableHead>Vencimiento</TableHead>
            <TableHead className="text-right">Total</TableHead>
            <TableHead>Estado</TableHead>
            <TableHead>Pago</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {invoices.map((inv) => {
            const canPay =
              Boolean(canRegisterPayment) &&
              Boolean(payableHrefPrefix) &&
              inv.payableId &&
              inv.payableStatus &&
              PAYABLE_OPEN.has(inv.payableStatus) &&
              inv.documentKind !== "CREDIT_NOTE";
            const letter = formatInvoiceLetterBadge(inv.invoiceLetter);
            return (
              <TableRow key={inv.id}>
                <TableCell className="font-mono text-sm">
                  {hrefPrefix ? (
                    <Link href={`${hrefPrefix}/${inv.id}`} className="text-primary hover:underline">
                      {inv.code}
                    </Link>
                  ) : inv.code}
                  {inv.companyName && (
                    <span className="mt-1 block max-w-56 whitespace-normal break-words font-sans text-xs font-medium text-muted-foreground">{inv.companyName}</span>
                  )}
                </TableCell>
                <TableCell>
                  <FiscalDocumentKindBadge documentKind={inv.documentKind} />
                </TableCell>
                <TableCell className="text-sm text-muted-foreground">
                  {letter ?? "—"}
                </TableCell>
                <TableCell>
                  {inv.classLabel ? (
                    <DocumentClassBadge
                      classLabel={inv.classLabel}
                      classFamily={inv.classFamily}
                    />
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </TableCell>
                <TableCell
                  className={cn(tableNameCellClass, "font-medium")}
                  title={inv.supplierName}
                >
                  {inv.supplierName}
                </TableCell>
                <TableCell className="text-sm text-muted-foreground">
                  {formatDate(inv.issueDate)}
                </TableCell>
                <TableCell className="text-sm text-muted-foreground">
                  {formatDate(inv.dueDate)}
                </TableCell>
                <TableCell className="text-right tabular-nums font-medium">
                  {formatMoneyAmount(inv.totalAmount, inv.currency)}
                </TableCell>
                <TableCell>
                  <SupplierInvoiceStatusBadge status={inv.status} />
                </TableCell>
                <TableCell>
                  {inv.payableId && inv.payableStatus ? (
                    canPay ? (
                      <Link
                        href={`${payableHrefPrefix}/${inv.payableId}/pagar`}
                        className="inline-flex hover:opacity-90"
                        title="Registrar pago (total o parcial)"
                      >
                        <PayableStatusBadge status={inv.payableStatus} />
                      </Link>
                    ) : (
                      <PayableStatusBadge status={inv.payableStatus} />
                    )
                  ) : (
                    <span className="text-muted-foreground text-sm">—</span>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </TableScroll>
  );
}
