import { useMemo, useRef, useState } from "react";
import type {
  ContractMeasurementImportOptions,
  getContractMeasurementSheet,
  previewContractCertificatePdf,
  reviewContractMeasurementImport,
} from "@bloqer/services";
import { DOCUMENT_INTAKE_MAX_BYTES, type SaveContractMeasurementInput } from "@bloqer/validators";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DecimalInput, reportInvalidDecimalInputs } from "@/components/ui/decimal-input";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { compareQty, formatMoneyDisplay, formatMeasurementPct as pct } from "@/lib/format-money";
import { CertificateAiReview, type CertificateAiAction } from "./certificate-ai-review";

export type ContractSheetView = Awaited<ReturnType<typeof getContractMeasurementSheet>>;
type Evidence = Awaited<ReturnType<typeof previewContractCertificatePdf>>;
type Review = Awaited<ReturnType<typeof reviewContractMeasurementImport>>;
type Block = { startColumn: string; label: string };
type Failure = { error: string };

export type ImportActions = {
  blocksAction: (form: FormData) => Promise<{ blocks: Block[] } | Failure>;
  reviewAction: (
    form: FormData,
    options: ContractMeasurementImportOptions,
  ) => Promise<{ preview: Review } | Failure>;
  certificateAction: (form: FormData) => Promise<{ preview: Evidence } | Failure>;
  certificateAiAction?: CertificateAiAction;
};

type Props = ImportActions & {
  sheet: ContractSheetView;
  mode: "xlsx" | "pdf";
  pending: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
  setError: (error: string | null) => void;
  save: (input: SaveContractMeasurementInput) => void;
  close: () => void;
};

export function ContractMeasurementImport({
  sheet,
  mode,
  blocksAction,
  reviewAction,
  certificateAction,
  certificateAiAction,
  pending,
  run,
  setError,
  save,
  close,
}: Props) {
  const [file, setFile] = useState<File | null>(null);
  const [sheetName, setSheetName] = useState("");
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [column, setColumn] = useState("");
  const [review, setReview] = useState<Review | null>(null);
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  const [selection, setSelection] = useState<Map<string, string>>(new Map());
  const [physicalResets, setPhysicalResets] = useState(new Map<string, number>());
  const fields = useRef<HTMLUListElement>(null);
  const byId = useMemo(
    () => new Map(sheet.rows.map((row) => [row.contractItemId, row])),
    [sheet.rows],
  );
  const pdf = mode === "pdf";
  const confirmed = review?.proposedInput;
  const eligible =
    review?.review.filter(({ source }) => source && compareQty(source.periodPct, "0") > 0) ?? [];
  const displayed = confirmed
    ? eligible.filter((row) => selection.has(row.contractItemId))
    : eligible;

  function resetPreview() {
    setColumn("");
    setBlocks([]);
    setReview(null);
    setEvidence(null);
    setSelection(new Map());
    setPhysicalResets(new Map());
    setError(null);
  }

  function data() {
    const form = new FormData();
    if (file) form.set("file", file);
    if (sheetName.trim()) form.set("sheetName", sheetName.trim());
    return form;
  }

  function read() {
    resetPreview();
    if (!file?.size || file.size > DOCUMENT_INTAKE_MAX_BYTES)
      return setError("Elegí un archivo con contenido de hasta 3 MB.");
    void run(async () => {
      if (pdf) {
        const result = await certificateAction(data());
        if ("error" in result) return setError(result.error);
        setEvidence(result.preview);
      } else {
        const result = await blocksAction(data());
        if ("error" in result) return setError(result.error);
        setBlocks(result.blocks);
      }
    });
  }

  function compare(confirmSelection: boolean) {
    setError(null);
    if (confirmSelection && !reportInvalidDecimalInputs(fields.current)) return;
    const reviewed: NonNullable<ContractMeasurementImportOptions["reviewed"]>[number][] = [];
    if (confirmSelection) {
      for (const row of eligible) {
        const physicalPct = selection.get(row.contractItemId);
        if (physicalPct == null) continue;
        if (!physicalPct || compareQty(physicalPct, "0") < 0 || compareQty(physicalPct, "100") > 0)
          return setError("Ingresá un porcentaje físico entre 0 y 100 para " + row.code + ".");
        reviewed.push({
          contractItemId: row.contractItemId,
          periodPct: row.source!.periodPct,
          physicalPct,
        });
      }
      if (!reviewed.length) return setError("Seleccioná una partida para revisar.");
    }
    void run(async () => {
      const result = await reviewAction(data(), {
        sheetName: sheetName.trim() || undefined,
        blockStartColumn: column,
        expectedRevision: review?.revision ?? sheet.revision,
        reviewed,
      });
      if ("error" in result) return setError(result.error);
      setReview(result.preview);
    });
  }

  function select(id: string, physical: string | null) {
    setError(null);
    setSelection((previous) => {
      const next = new Map(previous);
      if (physical == null) next.delete(id);
      else next.set(id, physical);
      return next;
    });
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{pdf ? "Consultar PDF" : "Importar acta XLSX"}</DialogTitle>
        <DialogDescription>
          {pdf
            ? "Revisá los datos reconocidos en el certificado. Esta consulta no adjunta el documento ni modifica el borrador."
            : "Compará el acta con la planilla contractual. Solo las partidas que confirmes se actualizarán en el borrador."}
        </DialogDescription>
      </DialogHeader>
      <div className="flex min-w-0 flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 basis-60 space-y-1.5">
          <Label htmlFor="measurement-file">
            {pdf ? "Certificado PDF" : "Acta XLSX"} · hasta 3 MB
          </Label>
          <Input
            id="measurement-file"
            type="file"
            accept={pdf ? ".pdf" : ".xlsx"}
            disabled={pending || !!confirmed}
            onChange={(event) => {
              resetPreview();
              setFile(event.target.files?.[0] ?? null);
            }}
          />
        </div>
        {!pdf && (
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="acta-sheet">Hoja del libro</Label>
            <Input
              id="acta-sheet"
              placeholder="Si hay varias hojas"
              value={sheetName}
              disabled={pending || !!confirmed}
              onChange={(event) => {
                resetPreview();
                setSheetName(event.target.value);
              }}
            />
          </div>
        )}
        {!confirmed && (
          <Button variant="outline" disabled={pending || !file} onClick={read}>
            {pdf ? "Leer certificado" : "Leer períodos"}
          </Button>
        )}
      </div>
      {pdf && file && certificateAiAction && (
        <CertificateAiReview
          file={file}
          revision={sheet.revision}
          action={certificateAiAction}
          pending={pending}
          run={run}
          setError={setError}
        />
      )}
      {evidence && <CertificateEvidence data={evidence} sheet={sheet} />}
      {blocks.length > 0 && (
        <div className="flex min-w-0 flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1 basis-60 space-y-1.5">
            <Label htmlFor="measurement-month">Período del acta</Label>
            <Select
              disabled={pending || !!confirmed}
              value={column}
              onValueChange={(value) => {
                setColumn(value);
                setReview(null);
                setSelection(new Map());
                setError(null);
              }}
            >
              <SelectTrigger id="measurement-month">
                <SelectValue placeholder="Elegí el mes y la columna" />
              </SelectTrigger>
              <SelectContent>
                {blocks.map((block) => (
                  <SelectItem key={block.startColumn} value={block.startColumn}>
                    {block.label || "Sin rótulo"} · Columna {block.startColumn}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {!confirmed && (
            <Button variant="outline" disabled={pending || !column} onClick={() => compare(false)}>
              Comparar acta
            </Button>
          )}
        </div>
      )}
      {review && (
        <>
          {!!review.errors.length && <Messages errors messages={review.errors} />}
          {!!review.warnings.length && <Messages messages={review.warnings} />}
          {!review.errors.length && (
            <>
              <div role="status" className="space-y-1 rounded-md border bg-muted/30 p-3 text-sm">
                <p className="font-medium">
                  Total del acta completa ·{" "}
                  {formatMoneyDisplay(review.periodAmount, sheet.currency)}
                </p>
                {confirmed && (
                  <p className="font-semibold">
                    Total seleccionado ({confirmed.rows.length}) ·{" "}
                    {formatMoneyDisplay(review.selectedAmount, sheet.currency)}
                  </p>
                )}
                <p className="text-xs text-muted-foreground">
                  {confirmed
                    ? "Revisá los valores que reemplazarán a los guardados. Las demás partidas se conservarán."
                    : eligible.length
                      ? "Marcá cada partida e indicá su porcentaje físico del período. El avance económico se toma del acta."
                      : "No hay partidas con avance económico positivo en el período elegido."}
                </p>
              </div>
              {displayed.length > 0 && (
                <ul
                  ref={fields}
                  className="max-h-[40dvh] min-w-0 divide-y overflow-y-auto rounded-lg border"
                >
                  {displayed.map(
                    ({ contractItemId: id, code, source, previousPhysicalPct, issues }) => {
                      const row = byId.get(id);
                      const chosen = selection.has(id);
                      if (!source || !row) return null;
                      // Use only the manual editor's physical suggestion, for the same history.
                      const suggestion =
                        sheet.progressAvailable &&
                        sheet.revision === review.revision &&
                        row.previousPhysicalPct === previousPhysicalPct
                          ? row.suggestedPhysicalPct
                          : null;
                      return (
                        <li
                          key={id}
                          className="flex min-w-0 flex-wrap items-center gap-3 p-3 text-sm"
                        >
                          {!confirmed && (
                            <Checkbox
                              aria-label={"Importar partida " + code}
                              disabled={pending}
                              checked={chosen}
                              onCheckedChange={(checked) =>
                                select(id, checked === true ? "" : null)
                              }
                            />
                          )}
                          <div className="min-w-0 flex-1 basis-[calc(100%-2rem)] space-y-1 break-words sm:basis-56">
                            <p className="font-medium">
                              {code} · {source.name}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              Fila {source.sourceRow} · Anterior {pct(source.previousPct)} · Período{" "}
                              {pct(source.periodPct)} · Acumulado {pct(source.cumulativePct)}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              Físico anterior {pct(previousPhysicalPct)}
                              {row.periodPct != null && (
                                <>
                                  {" "}
                                  · En el borrador {pct(row.periodPct)} económico y{" "}
                                  {pct(row.physicalPct)} físico
                                </>
                              )}
                            </p>
                            {!confirmed && suggestion != null && (
                              <p id={"acta-suggestion-" + id} className="text-xs font-medium">
                                Libro de obra · Físico sugerido {pct(suggestion)}
                              </p>
                            )}
                            {issues.map((issue, index) => (
                              <p key={index} className="text-xs">
                                {issue}
                              </p>
                            ))}
                          </div>
                          <p className="font-medium tabular-nums">
                            {formatMoneyDisplay(source.periodAmount, sheet.currency)}
                          </p>
                          {confirmed ? (
                            <span className="text-sm">Físico {pct(selection.get(id))}</span>
                          ) : (
                            chosen && (
                              <div className="flex w-full min-w-0 flex-wrap items-end gap-2 sm:w-auto">
                                <div className="min-w-0 flex-1 basis-24 space-y-1 sm:max-w-32">
                                  <Label htmlFor={"acta-" + id}>% físico</Label>
                                  <DecimalInput
                                    key={physicalResets.get(id) ?? 0}
                                    id={"acta-" + id}
                                    aria-label={"Porcentaje físico " + code}
                                    percentage
                                    disabled={pending}
                                    precision={4}
                                    value={selection.get(id) ?? ""}
                                    onValueChange={(value) => select(id, value)}
                                  />
                                </div>
                                {suggestion != null && (
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    className="h-auto min-h-11 max-w-full whitespace-normal sm:min-h-10"
                                    aria-describedby={"acta-suggestion-" + id}
                                    aria-label={"Usar sugerencia física para " + code}
                                    disabled={pending}
                                    onClick={() => {
                                      select(id, suggestion);
                                      setPhysicalResets((previous) =>
                                        new Map(previous).set(id, (previous.get(id) ?? 0) + 1),
                                      );
                                    }}
                                  >
                                    Usar sugerencia física
                                  </Button>
                                )}
                              </div>
                            )
                          )}
                        </li>
                      );
                    },
                  )}
                </ul>
              )}
            </>
          )}
        </>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3">
        {pending && (
          <span role="status" className="mr-auto text-xs text-muted-foreground">
            Procesando…
          </span>
        )}
        <Button variant="outline" size="sm" disabled={pending} onClick={close}>
          {pdf ? "Cerrar" : "Cancelar"}
        </Button>
        {confirmed && review ? (
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() => {
                setReview({ ...review, proposedInput: null });
                setError(null);
              }}
            >
              Editar selección
            </Button>
            <Button size="sm" disabled={pending} onClick={() => save(confirmed)}>
              Guardar partidas confirmadas
            </Button>
          </>
        ) : review && !review.errors.length && eligible.length > 0 ? (
          <Button size="sm" disabled={pending || !selection.size} onClick={() => compare(true)}>
            Revisar selección ({selection.size})
          </Button>
        ) : null}
      </div>
    </>
  );
}

function Messages({ messages, errors = false }: { messages: Review["errors"]; errors?: boolean }) {
  return (
    <div
      role={errors ? "alert" : "status"}
      className={errors ? "text-sm text-destructive" : "text-sm text-muted-foreground"}
    >
      <p className="font-medium">
        {errors ? "Corregí el acta antes de continuar" : "Advertencias del acta"} ({messages.length}
        )
      </p>
      <ul className="max-h-32 list-disc overflow-y-auto pl-5 text-xs">
        {messages.map(({ cell, message }, index) => (
          <li key={index}>
            {cell && cell + " · "}
            {message}
          </li>
        ))}
      </ul>
    </div>
  );
}

function CertificateEvidence({ data, sheet }: { data: Evidence; sheet: ContractSheetView }) {
  return (
    <div className="min-w-0 space-y-3 text-sm">
      <div className="grid gap-2 rounded-lg border bg-muted/30 p-3 sm:grid-cols-2">
        <p>Contrato en PDF · {formatMoneyDisplay(data.contractAmount)}</p>
        <p>Planilla · {formatMoneyDisplay(sheet.amount, sheet.currency)}</p>
        <p>Certificado en PDF · {formatMoneyDisplay(data.certificateAmount)}</p>
        <p>Borrador guardado · {formatMoneyDisplay(sheet.totalAmount, sheet.currency)}</p>
      </div>
      <p className="text-xs text-muted-foreground">
        Los porcentajes leídos son acumulados. Verificá importes y moneda en el documento original.
      </p>
      {!!data.warnings.length && (
        <ul
          role="status"
          className="max-h-32 list-disc overflow-auto rounded-md border border-amber-500/30 bg-amber-500/5 p-3 pl-7 text-xs"
        >
          {data.warnings.map((warning, index) => (
            <li key={index}>{warning}</li>
          ))}
        </ul>
      )}
      {!!data.items.length && (
        <ul className="max-h-[40dvh] divide-y overflow-auto rounded-lg border">
          {data.items.map((item) => (
            <li key={item.code} className="space-y-1 break-words p-3">
              <p className="font-medium">
                {item.code} · {item.name}
              </p>
              <p className="text-xs text-muted-foreground">
                Página {item.sourcePage} · Importe {formatMoneyDisplay(item.amount)} · Incidencia{" "}
                {pct(item.incidencePct)} · Acumulado {pct(item.cumulativePct)}
              </p>
              {data.isStockpiling && (
                <p className="text-xs">
                  Acopio {pct(item.stockpilingPct)} · Descuento {pct(item.stockpilingDiscountPct)}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
