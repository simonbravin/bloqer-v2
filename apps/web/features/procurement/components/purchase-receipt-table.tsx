import Link from "next/link";
import { formatDbDate } from "@/lib/format";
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
import { ListEmptyState } from "@/components/ui/list-empty-state";
import { TableScroll } from "@/components/ui/table-scroll";
import { PurchaseReceiptStatusBadge } from "./purchase-receipt-status-badge";
import type { PurchaseReceiptListItem } from "./purchase-receipt-list";

export function PurchaseReceiptTable({
  receipts,
  projectId,
}: {
  receipts: PurchaseReceiptListItem[];
  projectId: string;
}) {
  if (receipts.length === 0) {
    return <ListEmptyState message="No hay recepciones registradas." />;
  }

  return (
    <TableScroll>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Recepción</TableHead>
            <TableHead>OC de origen</TableHead>
            <TableHead>Proveedor</TableHead>
            <TableHead>Fecha</TableHead>
            <TableHead>Recibido por</TableHead>
            <TableHead>Estado</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {receipts.map((r) => (
            <TableRow key={r.id}>
              <TableCell className="max-w-64 break-words font-mono text-sm [overflow-wrap:anywhere]">
                <Link
                  href={`/proyectos/${projectId}/recepciones/${r.id}`}
                  className="text-primary hover:underline"
                  title={r.code}
                >
                  {r.code}
                  {r.companyName && <span className="block max-w-48 whitespace-normal break-words font-sans text-xs text-muted-foreground">{r.companyName}</span>}
                </Link>
              </TableCell>
              <TableCell className="font-mono text-sm">
                {r.purchaseOrderId ? (
                  <Link href={`/proyectos/${projectId}/ordenes-compra/${r.purchaseOrderId}`} className="text-primary hover:underline">
                    {r.purchaseOrderCode}
                  </Link>
                ) : r.purchaseOrderCode}
              </TableCell>
              <TableCell className={cn(tableNameCellClass, "font-medium")} title={r.supplierName}>
                {r.supplierName}
                {r.quantitySummary && <span className="block max-w-80 truncate text-xs font-normal text-muted-foreground" title={r.quantitySummary}>{r.quantitySummary}</span>}
              </TableCell>
              <TableCell className="text-sm text-muted-foreground">
                {formatDbDate(r.receiptDate)}
              </TableCell>
              <TableCell
                className="max-w-[8rem] truncate text-sm text-muted-foreground"
                title={r.receivedByName ?? undefined}
              >
                {r.receivedByName ?? "—"}
              </TableCell>
              <TableCell>
                <PurchaseReceiptStatusBadge status={r.status} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableScroll>
  );
}
