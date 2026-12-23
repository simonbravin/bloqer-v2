import Link from "next/link";
import { formatDbDate } from "@/lib/format";
import { ListEmptyState } from "@/components/ui/list-empty-state";
import { PurchaseReceiptStatusBadge } from "./purchase-receipt-status-badge";
import type { PurchaseReceiptListItem } from "./purchase-receipt-list";

export function PurchaseReceiptCards({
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
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {receipts.map((r) => (
        <article
          key={r.id}
          className="relative flex min-w-0 flex-col rounded-lg border bg-card p-4 shadow-sm transition-shadow hover:shadow-md"
        >
          <div className="flex items-start justify-between gap-2">
            <Link href={`/proyectos/${projectId}/recepciones/${r.id}`} className="min-w-0 break-words font-mono text-sm font-medium text-primary after:absolute after:inset-0 after:rounded-lg [overflow-wrap:anywhere] hover:underline" title={r.code}>
              {r.code}
            </Link>
            <span className="shrink-0">
              <PurchaseReceiptStatusBadge status={r.status} />
            </span>
          </div>
          {r.companyName && <p className="mt-1 break-words text-xs text-muted-foreground">{r.companyName}</p>}
          <p className="mt-1 text-sm text-muted-foreground">OC de origen{" "}
            {r.purchaseOrderId ? <Link className="relative z-10 inline-flex min-h-10 items-center font-medium text-primary hover:underline" href={`/proyectos/${projectId}/ordenes-compra/${r.purchaseOrderId}`}>{r.purchaseOrderCode}</Link> : r.purchaseOrderCode}
          </p>
          <p className="break-words font-semibold" title={r.supplierName}>
            {r.supplierName}
          </p>
          {r.lineCount != null ? (
            <p title={r.quantitySummary} className="mt-1 line-clamp-3 text-sm text-muted-foreground [overflow-wrap:anywhere]">
              {r.lineCount === 1 ? "1 línea" : `${r.lineCount} líneas`}
              {r.quantitySummary ? ` · ${r.quantitySummary}` : ""}
            </p>
          ) : null}
          <p className="mt-3 text-sm text-muted-foreground">
            {formatDbDate(r.receiptDate)}
          </p>
          {r.receivedByName ? (
            <p className="mt-1 truncate text-sm text-muted-foreground" title={r.receivedByName}>
              Recibido por {r.receivedByName}
            </p>
          ) : null}
        </article>
      ))}
    </div>
  );
}
