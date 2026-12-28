import { useState, type ReactNode } from "react";
import type {
  ContractImportIssue,
  listContractSheets,
  previewContractSheetXlsx,
} from "@bloqer/services";
import { compareDecimal, formatGroupedDecimal } from "@bloqer/utils";
import { Button } from "@/components/ui/button";
import { SearchableCombobox } from "@/components/ui/searchable-combobox";
import { formatMoneyDisplay } from "@/lib/format-money";
import { wbsToSearchableOptions } from "@/lib/searchable-options";

export type SheetPreview = ReturnType<typeof previewContractSheetXlsx> & {
  nodes: { id: string; code: string; name: string; unit: string; quantity: string }[];
};

function Issues({ issues, blocking }: { issues: ContractImportIssue[]; blocking?: boolean }) {
  if (!issues.length) return null;
  const grouped = new Map<string, string[]>();
  for (const { message, cell } of issues) {
    const cells = grouped.get(message) ?? [];
    if (cell) cells.push(cell);
    grouped.set(message, cells);
  }
  return (
    <div className={blocking ? "text-destructive" : "text-foreground"}>
      <p className="font-medium">
        {blocking ? "Corregí el archivo antes de publicar" : "Advertencias"} ({issues.length})
      </p>
      <ul className="list-disc space-y-1 pl-5">
        {Array.from(grouped, ([message, cells]) => (
          <li key={message}>
            {message}
            {cells.length > 5 ? (
              <details>
                <summary className="cursor-pointer underline">Ver {cells.length} celdas</summary>
                {cells.join(", ")}
              </details>
            ) : cells.length ? (
              " " + cells.join(", ")
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ContractSheetPreview({
  preview,
  currency,
  links,
  onLink,
  disabled,
}: {
  preview: SheetPreview;
  currency: string;
  links: ReadonlyMap<number, string>;
  onLink: (sourceRow: number, nodeId: string) => void;
  disabled: boolean;
}) {
  const [editing, setEditing] = useState<number | null>(null);
  const byId = new Map(preview.nodes.map((node) => [node.id, node]));
  const used = new Set(links.values());
  const allowLinks = byId.size > 0 && !preview.errors.length;
  function renderLink(item: SheetPreview["items"][number]) {
    const node = byId.get(links.get(item.sourceRow) ?? "");
    if (editing !== item.sourceRow) {
      return (
        <Button
          type="button"
          variant="link"
          className="h-auto min-h-11 w-full justify-start whitespace-normal p-0 text-left [overflow-wrap:anywhere] md:min-h-0 md:text-xs"
          aria-label={
            "Vincular EDT para " +
            item.code +
            (node ? ". Actual: " + node.code + " · " + node.name : "")
          }
          disabled={disabled}
          onClick={() => setEditing(item.sourceRow)}
        >
          {node ? "EDT · " + node.code + " · " + node.name : "Vincular EDT"}
        </Button>
      );
    }
    const compatible = preview.nodes.filter(
      (candidate) =>
        candidate.unit === item.unit &&
        (!used.has(candidate.id) || candidate.id === node?.id) &&
        compareDecimal(candidate.quantity, item.quantity) === 0,
    );
    return (
      <div className="mt-1 min-w-0 md:max-w-60">
        {compatible.length ? (
          <SearchableCombobox
            className="min-h-11 md:min-h-10"
            disabled={disabled}
            aria-label={"Partida de EDT para " + item.code}
            options={[
              { value: "none", label: "Sin vínculo" },
              ...wbsToSearchableOptions(compatible),
            ]}
            value={node?.id ?? "none"}
            popoverWidth="wide"
            searchPlaceholder="Buscar código o partida"
            onValueChange={(id) => {
              onLink(item.sourceRow, id === "none" ? "" : id);
              setEditing(null);
            }}
          />
        ) : (
          <span className="text-xs">Sin partidas disponibles con igual unidad y cantidad.</span>
        )}
        <Button
          type="button"
          variant="link"
          disabled={disabled}
          className="h-auto min-h-11 p-0 md:min-h-0 md:text-xs"
          onClick={() => setEditing(null)}
        >
          Cerrar
        </Button>
      </div>
    );
  }
  const money = (value: string | null) => formatMoneyDisplay(value, currency);
  return (
    <section className="min-w-0 space-y-3 text-sm" aria-labelledby="sheet-review-heading">
      <h3 id="sheet-review-heading" className="font-semibold" role="status">
        Hoja «{preview.sheetName}» · {preview.items.length} partidas · {currency}
      </h3>
      <dl className="grid gap-3 rounded-lg bg-muted/40 p-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ["Total de referencia", money(preview.contractAmount)],
          ["Suma de partidas", money(preview.itemAmountTotal)],
          ["Diferencia sin distribuir", money(preview.difference)],
          ["Incidencia total", formatGroupedDecimal(preview.incidenceTotalPct, 4) + " %"],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="font-medium tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <Issues issues={preview.errors} blocking />
      <Issues issues={preview.warnings} />
      {allowLinks && (
        <p className="text-muted-foreground">
          Podés vincular cada partida con una de la EDT. El Libro de obra solo sugiere avance con un
          vínculo uno a uno, la misma unidad y la misma cantidad.
        </p>
      )}
      {renderSheetItems(preview.items, currency, allowLinks ? renderLink : undefined)}
    </section>
  );
}

export type PublishedSheets = Awaited<ReturnType<typeof listContractSheets>>;

export function renderSheetItems<
  T extends PublishedSheets[number]["items"][number] | SheetPreview["items"][number],
>(items: T[], currency: string, renderLink?: (item: T) => ReactNode) {
  if (!items.length) return null;
  const metricClass =
    "col-span-2 flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 text-right tabular-nums md:table-cell md:whitespace-nowrap md:p-2";
  return (
    <div
      className="max-h-[48dvh] min-w-0 overflow-auto rounded-lg border md:max-h-[38dvh]"
      role="region"
      aria-label="Partidas de la planilla"
      tabIndex={0}
    >
      {/* Preserve the table semantics for assistive technology when mobile rows use grid. */}
      <table role="table" className="block w-full text-left text-sm md:table">
        <thead className="sticky top-0 bg-muted max-md:sr-only">
          <tr>
            <th scope="col" className="p-2">
              Fila
            </th>
            <th scope="col" className="p-2">
              Código
            </th>
            <th scope="col" className="min-w-52 p-2">
              Rubro y partida
            </th>
            <th scope="col" className="p-2 text-right">
              Cantidad
            </th>
            <th scope="col" className="p-2 text-right">
              Incidencia
            </th>
            <th scope="col" className="p-2 text-right">
              Importe
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup" className="block divide-y md:table-row-group">
          {items.map((row) => (
            <tr
              key={"id" in row ? row.id : row.sourceRow}
              role="row"
              className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1 p-3 [overflow-wrap:anywhere] md:table-row md:p-0"
            >
              <td role="cell" className="text-xs text-muted-foreground md:p-2 md:text-sm">
                <span aria-hidden="true" className="md:hidden">
                  Fila{" "}
                </span>
                {row.sourceRow ?? "—"}
              </td>
              <th role="rowheader" scope="row" className="font-medium md:p-2">
                <span aria-hidden="true" className="md:hidden">
                  Código{" "}
                </span>
                {row.code}
              </th>
              <td role="cell" className="col-span-2 min-w-0 pb-1 md:p-2">
                {row.groupName && (
                  <div className="text-xs text-muted-foreground">
                    {row.groupCode} · {row.groupName}
                  </div>
                )}
                {row.name}
                {renderLink?.(row)}
              </td>
              <td role="cell" className={metricClass}>
                <span aria-hidden="true" className="text-xs text-muted-foreground md:hidden">
                  Cantidad
                </span>
                <span className="ml-auto">
                  {formatGroupedDecimal(row.quantity, 4)} {row.unit}
                </span>
              </td>
              <td role="cell" className={metricClass}>
                <span aria-hidden="true" className="text-xs text-muted-foreground md:hidden">
                  Incidencia
                </span>
                <span className="ml-auto">{formatGroupedDecimal(row.incidencePct, 4)} %</span>
              </td>
              <td role="cell" className={metricClass}>
                <span aria-hidden="true" className="text-xs text-muted-foreground md:hidden">
                  Importe
                </span>
                <span className="ml-auto max-md:font-semibold">
                  {formatMoneyDisplay(row.amount, currency)}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
