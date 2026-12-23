"use client";

import Link from "next/link";
import { formatDate } from "@/lib/format";
import type { WbsItemCostDetail } from "@bloqer/services";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableScroll } from "@/components/ui/table-scroll";
import { budgetUnitLabel } from "@/lib/budget-units";
import { formatMoneyAmount, formatQtyFromString, formatRatePctFromString } from "@/lib/format-money";

function documentStatusLabel(status: string, feminine = false): string {
  const labels: Record<string, string> = {
    DRAFT: "Borrador",
    SUBMITTED: feminine ? "Enviada" : "Enviado",
    ISSUED: feminine ? "Emitida" : "Emitido",
    APPROVED: feminine ? "Aprobada" : "Aprobado",
    CONFIRMED: feminine ? "Confirmada" : "Confirmado",
    ACTIVE: "Activo",
    COMPLETED: "Completado",
    PARTIALLY_RECEIVED: "Recepción parcial",
    RECEIVED: "Recibida",
    CANCELLED: feminine ? "Anulada" : "Anulado",
    REJECTED: feminine ? "Rechazada" : "Rechazado",
  };
  return labels[status] ?? status;
}

function fmtQty(v: string | null) {
  if (v == null) return "Sin verificar";
  return formatQtyFromString(v);
}
function fmtPct(v: string | null | undefined): string {
  if (v == null || v === "") return "—";
  return `${formatRatePctFromString(v)} %`;
}
function fmtDate(d: Date) {
  return formatDate(d);
}

type Props = { detail: WbsItemCostDetail; projectId: string };

export function WbsItemDrilldown({ detail, projectId }: Props) {
  const fmt = (value: string) => formatMoneyAmount(value, detail.currency);
  const ps = detail.progressSummary;
  const unit = detail.budgetItem?.unit;
  const periodFiltered = detail.periodFiltered === true;

  return (
    <div className="space-y-6">
      <p className="text-xs text-muted-foreground">Moneda del presupuesto: {detail.currency}</p>
      {detail.warnings?.map((warning, index) => (
        <p key={index} role="status" className="text-xs text-amber-700 dark:text-amber-400">{warning}</p>
      ))}
      <Section
        title="Avance de la partida"
        action={
          <div className="flex flex-wrap gap-3 text-xs">
            <Link href={`/proyectos/${projectId}/libro-obra`} className="text-primary hover:underline">
              Libro de obra
            </Link>
            <Link href={`/proyectos/${projectId}/certificaciones`} className="text-primary hover:underline">
              Certificaciones
            </Link>
            <Link
              href={`/proyectos/${projectId}/materiales?wbsNodeId=${encodeURIComponent(detail.wbsNodeId)}`}
              className="text-primary hover:underline"
            >
              Materiales
            </Link>
            <Link
              href={`/proyectos/${projectId}/mano-obra?wbsNodeId=${encodeURIComponent(detail.wbsNodeId)}`}
              className="text-primary hover:underline"
            >
              Mano de obra
            </Link>
            <Link
              href={`/proyectos/${projectId}/equipos?wbsNodeId=${encodeURIComponent(detail.wbsNodeId)}`}
              className="text-primary hover:underline"
            >
              Equipos
            </Link>
          </div>
        }
      >
        <div className="grid gap-4 sm:grid-cols-3 text-sm">
          <ProgressCol
            title={periodFiltered ? "Físico del período (libro)" : "Físico (libro)"}
            rows={[
              { label: periodFiltered ? "% período" : "% acum.", value: fmtPct(ps.physicalPctAcum) },
              {
                label: periodFiltered ? "Qty período" : "Qty acum.",
                value: unit
                  ? `${fmtQty(ps.physicalQtyAcum)} ${budgetUnitLabel(unit) || unit}`
                  : fmtQty(ps.physicalQtyAcum),
              },
              ...(periodFiltered ? [] : [{ label: "Restante", value: fmtPct(ps.physicalRemainingPct) }]),
            ]}
          />
          <ProgressCol
            title={periodFiltered ? "Económico del período (certificación)" : "Económico (certificación)"}
            rows={[
              {
                label: "Certificado",
                value: unit
                  ? `${fmtQty(ps.certifiedQty)} ${budgetUnitLabel(unit) || unit}`
                  : fmtQty(ps.certifiedQty),
              },
              { label: "Importe", value: fmt(ps.certifiedAmount) },
              {
                label: "% venta",
                value: fmtPct(ps.economicPctOfSale),
              },
              ...(periodFiltered ? [] : [{
                label: "Saldo qty",
                value: unit
                  ? `${fmtQty(ps.remainingCertQty)} ${budgetUnitLabel(unit) || unit}`
                  : fmtQty(ps.remainingCertQty),
              }]),
            ]}
          />
          <ProgressCol
            title={periodFiltered ? "Costo del período (capas)" : "Costo (capas)"}
            rows={[
              {
                label: "% comprometido",
                value: fmtPct(ps.committedPctOfCost),
              },
              {
                label: "% devengado",
                value: fmtPct(ps.accruedPctOfCost),
              },
              {
                label: "% exposición",
                value: fmtPct(ps.expectedExposurePctOfCost),
              },
            ]}
          />
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          El avance físico del libro y el económico de certificación son independientes.
        </p>
      </Section>

      {detail.budgetItem ? (
        <Section title="Análisis de presupuesto">
          <div className="grid grid-cols-3 gap-4 text-sm">
            <Kv label="Unidad"     value={budgetUnitLabel(detail.budgetItem.unit) || detail.budgetItem.unit} />
            <Kv label="Cantidad"   value={fmtQty(detail.budgetItem.quantity)} />
            <Kv label="PU costo"   value={fmt(detail.budgetItem.unitCostDirect)} />
            <Kv label="Total costo" value={fmt(detail.budgetItem.totalCostDirect)} />
            <Kv label="PU venta"   value={fmt(detail.budgetItem.unitSalePrice)} />
            <Kv label="Total venta" value={fmt(detail.budgetItem.totalSalePrice)} />
          </div>
        </Section>
      ) : (
        <div className="rounded-lg border border-yellow-300 bg-yellow-50 dark:bg-yellow-950/20 p-3 text-sm text-yellow-700 dark:text-yellow-400">
          Este ítem EDT no tiene análisis de costo en el presupuesto.
        </div>
      )}

      {detail.byCostType && detail.byCostType.length > 0 ? (
        <Section title="Por tipo de costo">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-muted-foreground border-b">
                  <th className="py-1.5 pr-2 font-medium">Tipo</th>
                  <th className="py-1.5 pr-2 font-medium text-right">Presup.</th>
                  <th className="py-1.5 pr-2 font-medium text-right">Comprom.</th>
                  <th className="py-1.5 pr-2 font-medium text-right">Devengado</th>
                  <th className="py-1.5 font-medium text-right">Exposición</th>
                </tr>
              </thead>
              <tbody>
                {detail.byCostType.map((b) => (
                  <tr key={b.costType} className="border-b border-border/50">
                    <td className="py-1.5 pr-2">{b.label}</td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">{fmt(b.budgetTotalCost)}</td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">{fmt(b.committedCost)}</td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">{fmt(b.accruedCost)}</td>
                    <td className="py-1.5 text-right tabular-nums">{fmt(b.expectedCostExposure)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            Desglose por materiales, mano de obra, equipos, subcontratos u otros según el tipo de cada
            documento. La mano de obra y los equipos se tipan en la orden de compra o en la factura.
          </p>
        </Section>
      ) : null}

      <Section
        title="Materiales APU"
        action={
          <Link
            href={`/proyectos/${projectId}/materiales?wbsNodeId=${encodeURIComponent(detail.wbsNodeId)}`}
            className="text-xs text-primary hover:underline"
          >
            Ver en Materiales
          </Link>
        }
      >
        {detail.materialCommitments.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Sin insumos de material comprables en el APU de esta partida.
          </p>
        ) : (
          <SimpleTable
            headers={["Insumo", "Un.", "Necesidad", "Pedido", "Recibido", "Faltante"]}
            rows={detail.materialCommitments.map((m) => [
              m.description,
              budgetUnitLabel(m.unit) || m.unit,
              fmtQty(m.needQty),
              fmtQty(m.orderedQty),
              fmtQty(m.receivedQty),
              <span
                key={m.costAnalysisLineId}
                className={
                  m.shortfallQty != null && !/^-?0+(\.0+)?$/.test(m.shortfallQty.trim())
                    ? "font-medium text-amber-700 dark:text-amber-400"
                    : undefined
                }
              >
                {fmtQty(m.shortfallQty)}
                {m.overCommitted ? " (sobre)" : ""}
              </span>,
            ])}
          />
        )}
      </Section>

      <Section
        title="Mano de obra APU"
        action={
          <Link
            href={`/proyectos/${projectId}/mano-obra?wbsNodeId=${encodeURIComponent(detail.wbsNodeId)}`}
            className="text-xs text-primary hover:underline"
          >
            Ver en Mano de obra
          </Link>
        }
      >
        {detail.laborCommitments.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Sin líneas de mano de obra comprables en el APU de esta partida.
          </p>
        ) : (
          <SimpleTable
            headers={["Insumo", "Un.", "Necesidad", "Pedido", "Facturado neto", "Faltante"]}
            rows={detail.laborCommitments.map((m) => [
              m.description,
              budgetUnitLabel(m.unit) || m.unit,
              fmtQty(m.needQty),
              fmtQty(m.orderedQty),
              fmtQty(m.invoicedQty),
              <span
                key={m.costAnalysisLineId}
                className={
                  m.shortfallQty != null && !/^-?0+(\.0+)?$/.test(m.shortfallQty.trim())
                    ? "font-medium text-amber-700 dark:text-amber-400"
                    : undefined
                }
              >
                {fmtQty(m.shortfallQty)}
                {m.overCommitted ? " (sobre)" : ""}
              </span>,
            ])}
          />
        )}
      </Section>

      <Section
        title="Equipos APU"
        action={
          <Link
            href={`/proyectos/${projectId}/equipos?wbsNodeId=${encodeURIComponent(detail.wbsNodeId)}`}
            className="text-xs text-primary hover:underline"
          >
            Ver en Equipos
          </Link>
        }
      >
        {detail.equipmentCommitments.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Sin líneas de equipos comprables en el APU de esta partida.
          </p>
        ) : (
          <SimpleTable
            headers={["Insumo", "Un.", "Necesidad", "Pedido", "Facturado neto", "Faltante"]}
            rows={detail.equipmentCommitments.map((m) => [
              m.description,
              budgetUnitLabel(m.unit) || m.unit,
              fmtQty(m.needQty),
              fmtQty(m.orderedQty),
              fmtQty(m.invoicedQty),
              <span
                key={m.costAnalysisLineId}
                className={
                  m.shortfallQty != null && !/^-?0+(\.0+)?$/.test(m.shortfallQty.trim())
                    ? "font-medium text-amber-700 dark:text-amber-400"
                    : undefined
                }
              >
                {fmtQty(m.shortfallQty)}
                {m.overCommitted ? " (sobre)" : ""}
              </span>,
            ])}
          />
        )}
      </Section>

      {detail.certificationLines.length > 0 && (
        <Section title="Certificaciones de cliente">
          <SimpleTable
            headers={["N°", "Estado", "Período", "Importe"]}
            rows={detail.certificationLines.map((cl) => [
              String(cl.certNumber),
              documentStatusLabel(cl.certStatus, true),
              `${fmtDate(cl.periodStart)} – ${fmtDate(cl.periodEnd)}`,
              fmt(cl.periodAmount),
            ])}
          />
        </Section>
      )}

      {detail.purchaseOrderLines.length > 0 && (
        <Section title="Órdenes de compra">
          <SimpleTable
            headers={["OC N°", "Estado", "Tipo", "Descripción", "Cant.", "PU", "Total", "Recibido"]}
            rows={detail.purchaseOrderLines.map((pol, idx) => [
              <Link
                key={`${pol.poId}-${idx}`}
                href={`/proyectos/${projectId}/ordenes-compra/${pol.poId}`}
                className="text-primary hover:underline font-medium"
              >
                {String(pol.poNumber)}
              </Link>,
              pol.poStatus === "SUBMITTED" ? "Pend. aprobación" : documentStatusLabel(pol.poStatus, true),
              pol.costType
                ? ({
                    MATERIAL: "Materiales",
                    LABOR: "Mano de obra",
                    EQUIPMENT: "Equipos",
                    SUBCONTRACT: "Subcontratos",
                    OTHER: "Otros",
                  }[pol.costType] ?? pol.costType)
                : "—",
              pol.description,
              fmtQty(pol.quantity),
              fmt(pol.unitPrice),
              fmt(pol.lineTotal),
              fmtQty(pol.receivedQty),
            ])}
          />
        </Section>
      )}

      {detail.subcontractLines.length > 0 && (
        <Section title="Subcontratos">
          <SimpleTable
            headers={["Código", "Estado", "Descripción", "Cant.", "PU", "Total", "Certif."]}
            rows={detail.subcontractLines.map((sl) => [
              <Link
                key={sl.subcontractId}
                href={`/proyectos/${projectId}/subcontratos/${sl.subcontractId}`}
                className="text-primary hover:underline font-medium"
              >
                {`SC-${String(sl.subcontractNumber).padStart(3, "0")}`}
              </Link>,
              documentStatusLabel(sl.subcontractStatus),
              sl.description,
              fmtQty(sl.quantity),
              fmt(sl.unitPrice),
              fmt(sl.lineTotal),
              fmtQty(sl.certifiedQuantity),
            ])}
          />
        </Section>
      )}

      {detail.subcontractCertLines.length > 0 && (
        <Section title="Certificaciones de subcontratos">
          <SimpleTable
            headers={["N°", "Estado", "Fecha", "Cantidad período", "Importe"]}
            rows={detail.subcontractCertLines.map((scl) => [
              <Link
                key={scl.certId}
                href={`/proyectos/${projectId}/subcontratos/${scl.subcontractId}/certificaciones/${scl.certId}`}
                className="text-primary hover:underline font-medium"
              >
                {String(scl.certNumber)}
              </Link>,
              documentStatusLabel(scl.certStatus, true),
              fmtDate(scl.certificationDate),
              fmtQty(scl.currentQty),
              fmt(scl.lineTotal),
            ])}
          />
        </Section>
      )}

      {detail.supplierInvoices.length > 0 && (
        <Section title="Facturas de proveedor">
          <SimpleTable
            headers={["Factura", "Estado", "Tipo", "Fecha", "Total", "OC"]}
            rows={detail.supplierInvoices.map((inv) => [
              <Link
                key={inv.invoiceId}
                href={`/proyectos/${projectId}/facturas-proveedor/${inv.invoiceId}`}
                className="text-primary hover:underline font-medium"
              >
                {`FP-${String(inv.invoiceNumber).padStart(5, "0")}`}
              </Link>,
              documentStatusLabel(inv.status, true),
              inv.costTypeLabel ?? "—",
              fmtDate(inv.issueDate),
              fmt(inv.totalAmount),
              inv.purchaseOrderId ? (
                <Link
                  key={`po-${inv.invoiceId}`}
                  href={`/proyectos/${projectId}/ordenes-compra/${inv.purchaseOrderId}`}
                  className="text-primary hover:underline"
                >
                  Ver OC
                </Link>
              ) : (
                "—"
              ),
            ])}
          />
        </Section>
      )}

      {detail.payments.length > 0 && (
        <Section title="Pagos">
          <SimpleTable
            headers={["Pago", "Fecha", "Monto", "Estado", "Factura"]}
            rows={detail.payments.map((p) => [
              <Link
                key={p.paymentId}
                href={`/proyectos/${projectId}/pagos/${p.paymentId}`}
                className="text-primary hover:underline font-medium"
              >
                Ver pago
              </Link>,
              fmtDate(p.paymentDate),
              fmt(p.amount),
              documentStatusLabel(p.status),
              <Link
                key={`inv-${p.paymentId}`}
                href={`/proyectos/${projectId}/facturas-proveedor/${p.invoiceId}`}
                className="text-primary hover:underline"
              >
                {`FP-${String(p.invoiceNumber).padStart(5, "0")}`}
              </Link>,
            ])}
          />
        </Section>
      )}

      {detail.stockMovements.length > 0 && (
        <Section title="Consumos de inventario">
          <SimpleTable
            headers={["Fecha", "Cantidad", "Costo unit.", "Costo total"]}
            rows={detail.stockMovements.map((sm) => [
              fmtDate(sm.movementDate),
              fmtQty(sm.quantity),
              sm.unitCost != null ? fmt(sm.unitCost) : "Sin valuación",
              sm.totalCost != null ? fmt(sm.totalCost) : "Sin valuación",
            ])}
          />
        </Section>
      )}

      {detail.jobsiteProgress.length > 0 && (
        <Section title="Avance de libro de obra">
          <SimpleTable
            headers={["Fecha", "Estado", "Cant. completada", "% físico"]}
            rows={detail.jobsiteProgress.map((jp) => [
              fmtDate(jp.logDate),
              documentStatusLabel(jp.logStatus),
              fmtQty(jp.quantityCompleted),
              jp.physicalPct != null ? `${formatRatePctFromString(jp.physicalPct)}%` : "—",
            ])}
          />
        </Section>
      )}
    </div>
  );
}

function Section({
  title,
  children,
  action,
}: {
  title: string;
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {action}
      </div>
      {children}
    </div>
  );
}

function Kv({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="font-medium">{value}</p>
    </div>
  );
}

function ProgressCol({
  title,
  rows,
}: {
  title: string;
  rows: Array<{ label: string; value: string }>;
}) {
  return (
    <div className="rounded-lg border p-3 space-y-2">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</p>
      <div className="space-y-1.5">
        {rows.map((r) => (
          <div key={r.label} className="flex items-baseline justify-between gap-2">
            <span className="text-xs text-muted-foreground">{r.label}</span>
            <span className="font-mono text-sm font-medium tabular-nums">{r.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function SimpleTable({
  headers,
  rows,
}: {
  headers: string[];
  rows: Array<Array<React.ReactNode>>;
}) {
  return (
    <TableScroll>
      <Table className="text-xs">
        <TableHeader>
          <TableRow>
            {headers.map((h) => (
              <TableHead key={h}>{h}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, i) => (
            <TableRow key={i}>
              {row.map((cell, j) => (
                <TableCell key={j}>{cell}</TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableScroll>
  );
}
