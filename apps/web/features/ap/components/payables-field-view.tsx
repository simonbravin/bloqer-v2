"use client";

import type { PayablesFieldBoardResult, PayablesFieldFilterId } from "@bloqer/services/payables-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { PayableFieldCard } from "./payable-field-card";

const CHIPS: { id: PayablesFieldFilterId; label: string }[] = [
  { id: "pending", label: "Pendientes" },
  { id: "overdue", label: "Vencidas" },
  { id: "upcoming", label: "Próximas" },
  { id: "paid", label: "Saldadas" },
];

const EMPTY: Record<PayablesFieldFilterId, string> = {
  pending: "No hay cuentas con saldo pendiente.",
  overdue: "No hay cuentas vencidas.",
  upcoming: "No hay cuentas próximas a vencer.",
  paid: "No hay cuentas saldadas.",
};

export function PayablesFieldView({
  board,
  hrefPrefix,
  busy,
  onPageChange,
  searchQuery,
  onSearchQueryChange,
  onFilterChange,
  queryMs,
}: {
  board: PayablesFieldBoardResult;
  hrefPrefix: string;
  busy: boolean;
  onPageChange: (page: number) => void;
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  onFilterChange: (filter: PayablesFieldFilterId) => void;
  queryMs?: number;
}) {
  const { filter, kpis, rows: visible, matchedCount, page, pageCount } = board;
  const emptyAll = board.total === 0;

  return (
    <div
      className="space-y-4"
      data-testid="payables-field-view"
      data-query-ms={queryMs}
      data-payables-source="field"
    >
      <div role="group" aria-label="Filtrar cuentas" className="grid grid-cols-2 gap-1.5 min-[360px]:grid-cols-4" data-testid="payables-field-kpis">
        {CHIPS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            data-testid={`payables-field-chip-${id}`}
            aria-pressed={filter === id}
            onClick={() => onFilterChange(id)}
            className={cn(
              "min-h-11 rounded-lg border bg-card px-1 py-2 text-center",
              filter === id && "border-primary bg-primary/5 ring-1 ring-primary",
            )}
          >
            <span className={cn("block text-lg font-semibold tabular-nums", id === "overdue" && kpis.overdue > 0 && "text-destructive")}>
              {kpis[id]}
            </span>
            <span className="block text-[11px] font-medium sm:text-xs">{label}</span>
          </button>
        ))}
      </div>

      <Input
        value={searchQuery}
        onChange={(e) => onSearchQueryChange(e.target.value)}
        placeholder={board.consolidated ? "Proveedor, factura o empresa" : "Buscar proveedor o factura"}
        aria-label={board.consolidated ? "Buscar proveedor, factura o empresa" : "Buscar proveedor o factura"}
        className="min-h-11"
        data-testid="payables-field-search"
      />

      {busy ? (
        <p role="status" className="text-sm text-muted-foreground">Buscando cuentas…</p>
      ) : visible.length === 0 ? (
        <div
          className="rounded-lg border bg-card px-4 py-6 text-center"
          data-testid="payables-field-empty"
        >
          <p className="text-sm text-muted-foreground">
            {searchQuery.trim()
              ? "No hay cuentas que coincidan con la búsqueda."
              : emptyAll
                ? "Todavía no hay cuentas por pagar."
                : EMPTY[filter]}
          </p>
          {filter !== "pending" && !searchQuery.trim() ? (
            <Button
              type="button"
              variant="outline"
              className="mt-4 min-h-11"
              data-testid="payables-field-ver-pendientes"
              onClick={() => onFilterChange("pending")}
            >
              Ver pendientes
            </Button>
          ) : null}
        </div>
      ) : (
        <ul className="space-y-3">
          {visible.map((item) => (
            <li key={item.id}>
              <PayableFieldCard row={item} hrefPrefix={hrefPrefix} />
            </li>
          ))}
        </ul>
      )}

      {!busy && pageCount > 1 ? (
        <nav aria-label="Páginas de cuentas" className="flex items-center justify-between gap-2">
          <Button variant="outline" className="min-h-11" size="sm" disabled={page === 1}
            onClick={() => onPageChange(page - 1)}>Anterior</Button>
          <p className="text-center text-xs text-muted-foreground">
            {page} de {pageCount} · {matchedCount} cuentas
          </p>
          <Button variant="outline" className="min-h-11" size="sm" disabled={page === pageCount}
            onClick={() => onPageChange(page + 1)}>Siguiente</Button>
        </nav>
      ) : null}
    </div>
  );
}
