"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FileSpreadsheet, FileText, Search } from "lucide-react";
import { toast } from "sonner";
import { contractMeasurementAmount } from "@bloqer/utils";
import type { SaveContractMeasurementInput } from "@bloqer/validators";
import { Button } from "@/components/ui/button";
import { DecimalInput, reportInvalidDecimalInputs } from "@/components/ui/decimal-input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ListEmptyState } from "@/components/ui/list-empty-state";
import { useOperationalAction } from "@/hooks/use-operational-action";
import {
  compareQty,
  formatMoneyAmount,
  formatMoneyDisplay,
  formatQtyWithUnit,
  formatMeasurementPct as pct,
} from "@/lib/format-money";
import {
  ContractMeasurementImport,
  type ContractSheetView,
  type ImportActions,
} from "./contract-measurement-import";

type Row = ContractSheetView["rows"][number];
type Props = ImportActions & {
  sheet: ContractSheetView;
  editable: boolean;
  saveAction: (
    input: SaveContractMeasurementInput,
  ) => Promise<
    { ok: true; totalAmount: string; warnings: string[]; revision: string } | { error: string }
  >;
};

const normalize = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function ContractMeasurementSheet({ sheet, editable, saveAction, ...actions }: Props) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [dialog, setDialog] = useState<{ mode: Row | "xlsx" | "pdf"; revision: string } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const { pending, run, isBusy } = useOperationalAction({ onError: setError });
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const filter = normalize(query.trim());
  const visible = filter
    ? sheet.rows.filter((row) =>
        normalize([row.groupCode, row.groupName, row.code, row.name].join(" ")).includes(filter),
      )
    : sheet.rows;

  function open(mode: NonNullable<typeof dialog>["mode"], button: HTMLButtonElement) {
    trigger.current = button;
    setError(null);
    setDialog({ mode, revision: sheet.revision });
  }

  function save(input: SaveContractMeasurementInput) {
    if (dialog?.revision !== sheet.revision || input.expectedRevision !== sheet.revision) {
      setError("El borrador cambió. Cerrá esta ventana y revisá la medición actual.");
      return;
    }
    setError(null);
    void run(async () => {
      const result = await saveAction(input);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setWarnings(result.warnings);
      setDialog(null);
      toast.success(
        input.rows.some((row) => row.included)
          ? "Medición guardada"
          : "Partida quitada del certificado",
        {
          description:
            "Total del borrador · " + formatMoneyAmount(result.totalAmount, sheet.currency),
        },
      );
      router.refresh();
    });
  }

  return (
    <section className="space-y-3" aria-label="Medición contractual">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Medición contractual</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Planilla de {formatMoneyAmount(sheet.amount, sheet.currency)} ·{" "}
            {sheet.rows.filter((r) => r.periodPct != null).length} de {sheet.rows.length} partidas
            medidas
          </p>
        </div>
        {editable && (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={pending}
              aria-haspopup="dialog"
              onClick={(e) => open("pdf", e.currentTarget)}
            >
              <FileText aria-hidden /> Consultar PDF
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={pending}
              aria-haspopup="dialog"
              onClick={(e) => open("xlsx", e.currentTarget)}
            >
              <FileSpreadsheet aria-hidden /> Importar acta XLSX
            </Button>
          </div>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        El porcentaje económico del período se aplica al importe adjudicado de cada partida. El
        avance físico se registra por separado.
      </p>
      {(sheet.warnings.length > 0 || warnings.length > 0) && (
        <ul
          role="status"
          className="max-h-36 list-disc space-y-1 overflow-auto rounded-md border border-amber-500/30 bg-amber-500/5 p-3 pl-7 text-sm"
        >
          {[...sheet.warnings, ...warnings].map((warning, index) => (
            <li key={index}>{warning}</li>
          ))}
        </ul>
      )}
      <div className="relative">
        <Search
          aria-hidden
          className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          ref={search}
          type="search"
          aria-label="Buscar partidas contractuales"
          placeholder="Buscar por código, partida o rubro…"
          className="bg-card pl-9"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {visible.length === 0 ? (
        <ListEmptyState
          title="Sin coincidencias"
          description="Probá con otro código, partida o rubro."
        />
      ) : (
        <ul className="divide-y overflow-hidden rounded-lg border bg-card">
          {visible.map((row) => (
            <li
              key={row.contractItemId}
              className="flex flex-wrap items-center gap-3 p-3 text-sm hover:bg-muted/30 xl:flex-nowrap"
            >
              <div className="min-w-0 flex-1 basis-60 break-words">
                {row.groupName && (
                  <p className="text-xs text-muted-foreground">
                    {row.groupCode} · {row.groupName}
                  </p>
                )}
                <p className="font-medium">
                  <span className="mr-2 font-mono text-xs">{row.code}</span>
                  {row.name}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {formatQtyWithUnit(row.quantity, row.unit)} ·{" "}
                  {formatMoneyAmount(row.amount, sheet.currency)} · Incidencia{" "}
                  {pct(row.incidencePct)}
                </p>
              </div>
              <dl className="order-last grid w-full grid-cols-2 gap-3 tabular-nums sm:grid-cols-4 sm:text-right xl:order-none xl:w-auto xl:gap-5">
                <Value label="Económico anterior" text={pct(row.previousPct)} />
                <Value label="Económico período" text={pct(row.periodPct)} />
                <Value label="Físico período" text={pct(row.physicalPct)} />
                <Value
                  label={"Importe · " + sheet.currency}
                  text={formatMoneyDisplay(row.periodAmount)}
                />
              </dl>
              {editable && (
                <Button
                  type="button"
                  variant={row.periodPct == null ? "outline" : "secondary"}
                  size="sm"
                  disabled={pending}
                  aria-haspopup="dialog"
                  aria-label={(row.periodPct == null ? "Medir " : "Editar ") + row.code}
                  onClick={(e) => open(row, e.currentTarget)}
                >
                  {row.periodPct == null ? "Medir" : "Editar"}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <Dialog
        open={editable && dialog != null}
        onOpenChange={(value) => {
          if (!value && !isBusy()) setDialog(null);
        }}
      >
        <DialogContent
          closeButtonDisabled={pending}
          className={typeof dialog?.mode === "string" ? "sm:max-w-4xl" : "sm:max-w-xl"}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (trigger.current?.isConnected && !trigger.current.disabled) trigger.current.focus();
            else search.current?.focus();
          }}
        >
          {typeof dialog?.mode === "string" ? (
            <ContractMeasurementImport
              {...actions}
              mode={dialog.mode}
              sheet={sheet}
              pending={pending}
              run={run}
              setError={setError}
              save={save}
              close={() => setDialog(null)}
            />
          ) : (
            dialog && (
              <ManualMeasurement
                sheet={sheet}
                row={dialog.mode}
                pending={pending}
                save={save}
                close={() => setDialog(null)}
              />
            )
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}

function Value({ label, text }: { label: string; text: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 break-words font-medium">{text}</dd>
    </div>
  );
}

function ManualMeasurement({
  sheet,
  row,
  pending,
  save,
  close,
}: {
  sheet: ContractSheetView;
  row: Row;
  pending: boolean;
  save: (input: SaveContractMeasurementInput) => void;
  close: () => void;
}) {
  const [period, setPeriod] = useState(row.periodPct ?? "");
  const [physical, setPhysical] = useState(row.physicalPct ?? "");
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const fields = useRef<HTMLDivElement>(null);
  const canSuggest = row.suggestedPeriodPct != null && compareQty(row.suggestedPeriodPct, "0") > 0;
  const validPeriod = !!period && compareQty(period, "0") > 0 && compareQty(period, "100") <= 0;

  function submit(include: boolean) {
    setError(null);
    if (include) {
      if (!reportInvalidDecimalInputs(fields.current)) return;
      if (!validPeriod)
        return setError("El porcentaje económico debe ser mayor que 0 y hasta 100.");
      if (!physical || compareQty(physical, "0") < 0 || compareQty(physical, "100") > 0)
        return setError("Ingresá el porcentaje físico del período entre 0 y 100.");
    }
    save({
      certificationId: sheet.certificationId,
      expectedRevision: sheet.revision,
      rows: [
        include
          ? {
              contractItemId: row.contractItemId,
              included: true,
              previousPct: row.previousPct,
              periodPct: period,
              physicalPct: physical,
            }
          : { contractItemId: row.contractItemId, included: false },
      ],
    });
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Medir {row.code}</DialogTitle>
        <DialogDescription className="break-words">
          {row.name} · {formatQtyWithUnit(row.quantity, row.unit)}
        </DialogDescription>
      </DialogHeader>
      <dl className="grid grid-cols-2 gap-3 rounded-lg border bg-muted/30 p-3 text-sm tabular-nums">
        <Value label="Importe adjudicado" text={formatMoneyAmount(row.amount, sheet.currency)} />
        <Value
          label="Certificado anterior"
          text={formatMoneyAmount(row.previousAmount, sheet.currency)}
        />
        <Value label="Económico anterior" text={pct(row.previousPct)} />
        <Value label="Físico anterior" text={pct(row.previousPhysicalPct)} />
        <Value
          label="Saldo con el borrador guardado"
          text={formatMoneyAmount(row.remainingAmount, sheet.currency)}
        />
        <Value label="Porcentaje restante" text={pct(row.remainingPct)} />
      </dl>
      {sheet.progressAvailable &&
        (row.suggestedPeriodPct != null ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm">
            <div>
              <p className="font-medium">Sugerencia del libro de obra</p>
              <p className="text-xs text-muted-foreground">
                Económico {pct(row.suggestedPeriodPct)} · Físico {pct(row.suggestedPhysicalPct)}
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={pending || !canSuggest}
              onClick={() => {
                setPeriod(row.suggestedPeriodPct ?? "");
                setPhysical(row.suggestedPhysicalPct ?? "");
                setRevision((v) => v + 1);
                setError(null);
              }}
            >
              Usar sugerencia
            </Button>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            Sin avance comparable en el libro de obra aprobado.
          </p>
        ))}
      <div key={revision} ref={fields} className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="contract-economic">% económico del período</Label>
          <DecimalInput
            id="contract-economic"
            percentage
            precision={4}
            value={period}
            disabled={pending}
            onValueChange={setPeriod}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="contract-physical">% físico del período</Label>
          <DecimalInput
            id="contract-physical"
            percentage
            precision={4}
            value={physical}
            disabled={pending}
            onValueChange={setPhysical}
          />
        </div>
      </div>
      <div
        aria-live="polite"
        className="flex flex-wrap justify-between gap-2 rounded-lg bg-muted/50 p-3 text-sm"
      >
        Monto a certificar
        <span className="font-semibold tabular-nums">
          {validPeriod
            ? formatMoneyAmount(contractMeasurementAmount(row.amount, period), sheet.currency)
            : "—"}
        </span>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3">
        {row.periodPct != null && (
          <Button
            variant="ghost"
            size="sm"
            className="mr-auto text-destructive"
            disabled={pending}
            onClick={() => submit(false)}
          >
            Quitar partida
          </Button>
        )}
        <Button variant="outline" size="sm" disabled={pending} onClick={close}>
          Cancelar
        </Button>
        <Button size="sm" disabled={pending} onClick={() => submit(true)}>
          {pending ? "Guardando…" : "Guardar medición"}
        </Button>
      </div>
    </>
  );
}
