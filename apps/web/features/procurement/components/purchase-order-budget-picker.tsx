"use client";

import { useMemo, useState } from "react";
import { ListPlus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { budgetUnitLabel } from "@/lib/budget-units";
import { formatQtyDisplay, formatUnitPriceFromString } from "@/lib/format-money";
import type { PurchaseOrderLine, WbsApuOption, WbsOption } from "./purchase-order-lines-editor";

export type BudgetSelection = { wbs: WbsOption; apu: WbsApuOption };

interface Props {
  wbsOptions: WbsOption[];
  lines: PurchaseOrderLine[];
  currency: string;
  onAdd: (items: BudgetSelection[]) => void;
}

function searchKey(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

const PAGE_SIZE = 40;

export function PurchaseOrderBudgetPicker({ wbsOptions, lines, currency, onAdd }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const options = useMemo(() => {
    if (!open) return [];
    const used = new Set(lines.map((line) => line.costAnalysisLineId));
    return wbsOptions.flatMap((wbs) => (wbs.apuLines ?? []).map((apu) => ({
      wbs,
      apu,
      used: used.has(apu.id),
      search: searchKey([wbs.code, wbs.name, wbs.budgetName, apu.description, apu.unit].join(" ")),
    })));
  }, [wbsOptions, lines, open]);
  const words = searchKey(query).trim().split(/\s+/);
  const matches = options.filter((option) => words.every((word) => option.search.includes(word)));
  // Selection is independent of the search, but only current, still available options can be added.
  const picked = options.filter(({ apu, used }) => !used && selected.has(apu.id));

  function handleOpen(next: boolean) {
    setOpen(next);
    if (!next) {
      setQuery("");
      setLimit(PAGE_SIZE);
      setSelected(new Set());
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="min-h-11 gap-1.5 border-sky-200 bg-sky-50 px-2 text-xs text-sky-800 hover:bg-sky-100 hover:text-sky-900 dark:border-sky-400/30 dark:bg-sky-400/10 dark:text-sky-300 dark:hover:bg-sky-400/20 sm:px-3 sm:text-sm md:min-h-9">
          <ListPlus className="size-4" aria-hidden />
          Desde presupuesto
        </Button>
      </DialogTrigger>
      <DialogContent className="flex max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-2xl flex-col gap-3 p-4 sm:p-5">
        <DialogHeader className="pr-6 text-left">
          <DialogTitle>Insumos del presupuesto</DialogTitle>
          <DialogDescription>
            Elegí uno o varios insumos. Podés ajustar el faltante y el precio en la orden.
          </DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            type="search"
            aria-label="Buscar insumo o partida"
            placeholder="Buscar insumo o partida…"
            value={query}
            className="min-h-11 pl-9"
            onChange={(event) => {
              setQuery(event.target.value);
              setLimit(PAGE_SIZE);
            }}
            onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }}
          />
        </div>
        <div className="min-h-0 divide-y overflow-y-auto overscroll-contain rounded-lg border">
          {matches.slice(0, limit).map(({ apu, wbs, used }) => {
            const checked = selected.has(apu.id) && !used;
            const qty = apu.shortfallQty ?? apu.quantity;
            return (
              <label key={apu.id} className={`flex items-start gap-3 px-3 py-3 text-sm ${used ? "opacity-60" : "cursor-pointer hover:bg-muted/50"} ${checked ? "bg-sky-50 dark:bg-sky-400/10" : ""}`}>
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 shrink-0 accent-sky-600"
                  checked={checked}
                  disabled={used}
                  onChange={() => setSelected((current) => {
                    const next = new Set(current);
                    if (next.has(apu.id)) next.delete(apu.id);
                    else next.add(apu.id);
                    return next;
                  })}
                />
                <span className="grid min-w-0 flex-1 gap-x-3 gap-y-1 sm:grid-cols-[minmax(0,1fr)_auto]">
                  <span className="min-w-0 break-words font-medium">
                    {apu.description}
                    <span className="mt-0.5 block text-xs font-normal text-muted-foreground">{wbs.code} · {wbs.name} · {wbs.budgetName}</span>
                  </span>
                  <span className="text-xs tabular-nums sm:text-right">
                    {used ? "Ya en la orden" : qty == null ? "Cantidad a definir" : `Faltante ${formatQtyDisplay(qty)} ${budgetUnitLabel(apu.unit)}`}
                    <span className="mt-0.5 block text-muted-foreground">
                      {wbs.budgetCurrency} {formatUnitPriceFromString(apu.unitCost)} / {budgetUnitLabel(apu.unit)}
                      {wbs.budgetCurrency !== currency ? ` · Ingresá el precio en ${currency}` : null}
                    </span>
                  </span>
                </span>
              </label>
            );
          })}
          {!matches.length && <p role="status" className="p-4 text-sm text-muted-foreground">No hay insumos que coincidan con la búsqueda.</p>}
          {matches.length > limit && (
            <Button type="button" variant="ghost" className="w-full" onClick={() => setLimit(limit + PAGE_SIZE)}>
              Ver más insumos
            </Button>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" className="min-h-11" onClick={() => handleOpen(false)}>Cancelar</Button>
          <Button
            type="button"
            disabled={!picked.length}
            className="min-h-11"
            onClick={() => {
              onAdd(picked);
              handleOpen(false);
            }}
          >
            {picked.length ? `Agregar ${picked.length} ${picked.length === 1 ? "ítem" : "ítems"}` : "Agregar a la orden"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
