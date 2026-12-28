"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import type { listContractSheetOptions, publishContractSheet } from "@bloqer/services";
import { formatDbDate } from "@bloqer/utils";
import { DOCUMENT_INTAKE_MAX_BYTES, type PublishContractSheetInput } from "@bloqer/validators";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ListEmptyState } from "@/components/ui/list-empty-state";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useOperationalAction } from "@/hooks/use-operational-action";
import { formatMoneyAmount } from "@/lib/format-money";
import { foldSearchText } from "@/lib/searchable-options";
import type { BudgetOption } from "./certification-form";
import {
  ContractSheetPreview,
  renderSheetItems,
  type PublishedSheets,
  type SheetPreview,
} from "./contract-sheet-preview";

export type ContractSheetDialogProps = {
  projectId: string;
  budgets: BudgetOption[];
  defaultBudgetId?: string;
  forCertification?: boolean;
  options: Awaited<ReturnType<typeof listContractSheetOptions>>;
  onRead: (budgetId: string) => Promise<{ sheets: PublishedSheets } | { error: string }>;
  onPreview?: (
    contractId: string,
    addendumId: string | undefined,
    form: FormData,
  ) => Promise<{ preview: SheetPreview } | { error: string }>;
  onPublish?: (
    input: PublishContractSheetInput,
  ) => Promise<Awaited<ReturnType<typeof publishContractSheet>> | { error: string }>;
};

function Choice({
  id,
  label,
  value,
  onChange,
  items,
  disabled,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (id: string) => void;
  items: { id: string; label: string }[];
  disabled: boolean;
}) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger id={id}>
          <SelectValue placeholder="Seleccioná una opción" />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => (
            <SelectItem key={item.id} value={item.id}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function ContractSheetDialog({
  projectId,
  budgets,
  options,
  defaultBudgetId,
  forCertification = false,
  onRead,
  onPreview,
  onPublish,
}: ContractSheetDialogProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [budgetId, setBudgetId] = useState(
    budgets.find((b) => b.id === defaultBudgetId)?.id ?? budgets[0]?.id ?? "",
  );
  const [chosenContract, setChosenContract] = useState("");
  const [chosenAmendment, setChosenAmendment] = useState("");
  const [published, setPublished] = useState<PublishedSheets>([]);
  const [versionId, setVersionId] = useState("");
  const [search, setSearch] = useState("");
  const [review, setReview] = useState<{
    preview: SheetPreview;
    name: string;
    target: string;
  } | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [links, setLinks] = useState(new Map<number, string>());
  const [error, setError] = useState<string | null>(null);
  const { pending, isBusy, run } = useOperationalAction({ onError: setError });

  const budget = budgets.find((b) => b.id === budgetId);
  const original = options.sheets.find((s) => s.budgetId === budgetId && !s.addendumId);
  const version = published.find(
    (s) => s.id === versionId && s.contractId === original?.contractId,
  );
  const query = foldSearchText(search);
  const matches = version?.items.filter(
    (item) =>
      !query ||
      foldSearchText([item.code, item.groupCode, item.groupName, item.name].join(" ")).includes(
        query,
      ),
  );
  const contracts = options.contracts.filter(
    (c) =>
      c.currency === budget?.currency &&
      (original
        ? c.id === original.contractId
        : !options.sheets.some((s) => s.contractId === c.id)),
  );
  const contract = contracts.find((c) => c.id === (original?.contractId ?? chosenContract));
  const amendments =
    contract?.addenda.filter((a) => !options.sheets.some((s) => s.addendumId === a.id)) ?? [];
  const amendment = original ? amendments.find((a) => a.id === chosenAmendment) : undefined;
  const amount = original ? amendment?.afterAmount : contract?.baseAmount;
  const target = [budgetId, contract?.id, amendment?.id, amount].join("/");
  const preview = review?.target === target ? review.preview : null;
  const canPublish =
    options.canPublish &&
    !version &&
    preview &&
    !preview.errors.length &&
    preview.items.length > 0 &&
    confirmed;

  function resetReview() {
    setError(null);
    setPublished([]);
    setSearch("");
    setVersionId("");
    setReview(null);
    setLinks(new Map());
    setConfirmed(false);
  }

  function readPublished() {
    if (!original || isBusy()) return;
    resetReview();
    run(async () => {
      const result = await onRead(budgetId);
      if ("error" in result) return setError(result.error);
      const first = result.sheets[0];
      if (!first || result.sheets.some((s) => s.contractId !== original.contractId)) {
        return setError("No se encontraron planillas publicadas para este contrato y presupuesto.");
      }
      setPublished(result.sheets);
      setVersionId(first.id);
    });
  }

  function requestPreview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!options.canPublish || !onPreview || version || !budget || !contract || !amount || isBusy())
      return;
    resetReview();
    const form = new FormData(event.currentTarget);
    form.set("budgetId", budgetId);
    const file = form.get("file");
    if (
      !file ||
      typeof file === "string" ||
      !file.size ||
      file.size > DOCUMENT_INTAKE_MAX_BYTES ||
      !/\.xlsx$/i.test(file.name)
    ) {
      setError("Elegí una planilla XLSX de hasta 3 MB.");
      return;
    }
    run(async () => {
      const result = await onPreview(contract.id, amendment?.id, form);
      if ("error" in result) setError(result.error);
      else setReview({ preview: result.preview, name: file.name, target });
    });
  }

  function publish() {
    if (!onPublish || !budget || !contract || !amount || !review || !preview || !canPublish) return;
    run(async () => {
      setError(null);
      setConfirmed(false);
      const result = await onPublish({
        projectId,
        budgetId,
        contractId: contract.id,
        addendumId: amendment?.id,
        sourceName: review.name,
        items: preview.items.map((item) => {
          const nodeId = links.get(item.sourceRow);
          return nodeId ? { ...item, wbsNodeIds: [nodeId] } : item;
        }),
      });
      if ("error" in result) return setError(result.error);
      resetReview();
      setOpen(false);
      setChosenAmendment("");
      toast.success("Planilla contractual publicada.");
      for (const warning of result.warnings) toast.warning(warning);
      router.refresh();
    });
  }

  const base = "/proyectos/" + projectId;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (isBusy()) return;
        resetReview();
        setChosenAmendment("");
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" variant={forCertification ? "default" : "outline"}>
          {forCertification ? "Cargar presupuesto oficial" : "Presupuesto oficial"}
        </Button>
      </DialogTrigger>
      <DialogContent
        className="grid-cols-[minmax(0,1fr)] p-4 sm:max-w-4xl sm:p-6"
        closeButtonDisabled={pending}
      >
        <DialogHeader>
          <DialogTitle>Presupuesto oficial</DialogTitle>
          <DialogDescription>
            {options.canPublish && !version
              ? "Cargá la oferta adjudicada que aceptó el cliente. Esta planilla contractual define las partidas y los importes para certificar. El presupuesto de la obra conserva sus costos y cantidades."
              : "Consultá las versiones publicadas del presupuesto y las partidas de cada una."}
          </DialogDescription>
        </DialogHeader>
        {!budgets.length ? (
          <ListEmptyState
            title="No hay presupuestos disponibles"
            description="Los presupuestos con certificaciones operativas en borrador, emitidas o aprobadas requieren conciliar los antecedentes antes de cambiar de base."
          />
        ) : !options.contracts.length ? (
          <ListEmptyState
            title="Falta un contrato activo con el cliente de la obra"
            action={
              <Button asChild variant="outline">
                <Link href={base + "/contratos"}>Ir a contratos</Link>
              </Button>
            }
          />
        ) : (
          <form className="space-y-4" onSubmit={requestPreview}>
            <fieldset className="grid min-w-0 gap-4 sm:grid-cols-2" disabled={pending}>
              <Choice
                id="sheet-budget"
                label="Presupuesto de la obra"
                value={budgetId}
                disabled={pending || forCertification}
                onChange={(id) => {
                  resetReview();
                  setBudgetId(id);
                  setChosenContract("");
                  setChosenAmendment("");
                }}
                items={budgets.map((b) => ({
                  id: b.id,
                  label: "v" + b.versionNumber + " · " + b.name + " · " + b.currency,
                }))}
              />
              <Choice
                id="sheet-contract"
                label="Contrato de cliente"
                value={contract?.id ?? ""}
                disabled={pending || !!original || !contracts.length}
                onChange={(id) => {
                  resetReview();
                  setChosenContract(id);
                  setChosenAmendment("");
                }}
                items={contracts.map((c) => ({
                  id: c.id,
                  label:
                    c.id.slice(-8).toUpperCase() +
                    " · " +
                    c.clientName +
                    " · " +
                    formatDbDate(c.startDate),
                }))}
              />
              {options.canPublish &&
                !version &&
                contract &&
                (!original || amendments.length > 0) && (
                  <Choice
                    id="sheet-version"
                    label="Versión contractual"
                    value={original ? (amendment?.id ?? "") : "original"}
                    disabled={pending || !original}
                    onChange={(id) => {
                      resetReview();
                      setChosenAmendment(id);
                    }}
                    items={
                      original
                        ? amendments.map((a) => ({
                            id: a.id,
                            label:
                              "Adenda firmada · " +
                              formatDbDate(a.effectiveDate) +
                              " · " +
                              a.id.slice(-8).toUpperCase(),
                          }))
                        : [{ id: "original", label: "Original" }]
                    }
                  />
                )}
              {options.canPublish && !version && contract && amount && (
                <>
                  <div className="self-center text-sm">
                    <p className="text-muted-foreground">
                      Monto contractual desde el{" "}
                      {formatDbDate(amendment?.effectiveDate ?? contract.startDate)}
                    </p>
                    <p className="font-semibold tabular-nums">
                      {formatMoneyAmount(amount, contract.currency)} {contract.currency}
                    </p>
                  </div>
                  <div className="min-w-0 space-y-1.5">
                    <Label htmlFor="sheet-file">Archivo XLSX</Label>
                    <Input
                      id="sheet-file"
                      name="file"
                      type="file"
                      accept=".xlsx"
                      required
                      onChange={resetReview}
                      aria-describedby="sheet-file-hint"
                    />
                    <p id="sheet-file-hint" className="text-xs text-muted-foreground">
                      Hasta 3 MB.{" "}
                      {original
                        ? "Incluí todas las partidas vigentes, también las que no cambiaron."
                        : "Usá códigos como texto y fórmulas con resultados guardados."}
                    </p>
                  </div>
                  <div className="min-w-0 space-y-1.5">
                    <Label htmlFor="sheet-name">Nombre de la hoja</Label>
                    <Input
                      id="sheet-name"
                      name="sheetName"
                      placeholder="Solo si el libro tiene varias hojas"
                      maxLength={31}
                      onChange={resetReview}
                    />
                  </div>
                  <Button
                    type="submit"
                    variant="outline"
                    className="justify-self-start"
                    disabled={pending}
                  >
                    Revisar planilla
                  </Button>
                </>
              )}
            </fieldset>
            {!contracts.length && (
              <p role="status" className="text-sm">
                Elegí otro presupuesto o revisá los{" "}
                <Link className="underline" href={base + "/contratos"}>
                  contratos
                </Link>
                . Hace falta uno de la misma moneda y sin planilla vinculada a otro presupuesto.
              </p>
            )}
            {original && !amendment && !version && (
              <Button type="button" variant="outline" disabled={pending} onClick={readPublished}>
                Ver planilla publicada
              </Button>
            )}
            {version && matches && (
              <section aria-label="Planilla publicada" className="space-y-3 text-sm">
                <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                  <Choice
                    id="published-sheet-version"
                    label="Versión publicada"
                    value={version.id}
                    disabled={pending}
                    onChange={(id) => {
                      setVersionId(id);
                      setSearch("");
                    }}
                    items={published.map((sheet) => ({
                      id: sheet.id,
                      label:
                        (sheet.addendumId
                          ? "Adenda " + sheet.addendumId.slice(-8).toUpperCase()
                          : "Original") +
                        " · Desde el " +
                        formatDbDate(sheet.effectiveDate),
                    }))}
                  />
                  <div className="min-w-0 space-y-1.5">
                    <Label htmlFor="published-sheet-search">
                      Buscar por código, rubro o partida
                    </Label>
                    <Input
                      id="published-sheet-search"
                      type="search"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                  </div>
                </div>
                <dl className="grid gap-3 rounded-lg bg-muted/40 p-3 sm:grid-cols-3">
                  <div>
                    <dt className="text-muted-foreground">Archivo de origen</dt>
                    <dd className="break-words">{version.sourceName ?? "Sin archivo informado"}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Monto contractual</dt>
                    <dd className="font-medium tabular-nums">
                      {formatMoneyAmount(version.amount, version.currency)} {version.currency}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Diferencia sin distribuir</dt>
                    <dd className="tabular-nums">
                      {formatMoneyAmount(version.difference, version.currency)}
                    </dd>
                  </div>
                </dl>
                <p role="status">
                  {matches.length
                    ? matches.length + " de " + version.items.length + " partidas"
                    : "No hay partidas que coincidan con la búsqueda."}
                </p>
                {renderSheetItems(matches, version.currency)}
                <Button type="button" variant="outline" onClick={resetReview}>
                  Cerrar consulta
                </Button>
              </section>
            )}
            {options.canPublish && !version && original && contract && !amendments.length && (
              <p role="status" className="text-sm">
                Planilla original publicada. Para incorporar otra versión se necesita una{" "}
                <Link href={base + "/contratos/" + contract.id} className="underline">
                  adenda firmada
                </Link>{" "}
                que modifique el monto y aún no tenga planilla.
              </p>
            )}
            {preview && contract && (
              <ContractSheetPreview
                preview={preview}
                currency={contract.currency}
                links={links}
                disabled={pending}
                onLink={(sourceRow, nodeId) => {
                  if (isBusy()) return;
                  setConfirmed(false);
                  setLinks((previous) => {
                    const next = new Map(previous);
                    next.delete(sourceRow);
                    if (nodeId && !Array.from(next.values()).includes(nodeId))
                      next.set(sourceRow, nodeId);
                    return next;
                  });
                }}
              />
            )}
            {preview && !preview.errors.length && (
              <>
                <div className="space-y-2 rounded-lg border p-3">
                  <p className="text-sm">
                    La versión publicada será la base para las certificaciones de este presupuesto
                    según el fin del período. Para modificarla se requiere otra adenda.
                  </p>
                  <div className="flex items-start gap-2">
                    <Checkbox
                      id="sheet-confirm"
                      checked={confirmed}
                      disabled={pending}
                      onCheckedChange={(value) => setConfirmed(value === true)}
                    />
                    <Label htmlFor="sheet-confirm">
                      Confirmo que revisé las partidas, los importes y las advertencias.
                    </Label>
                  </div>
                </div>
                <Button type="button" disabled={pending || !canPublish} onClick={publish}>
                  Publicar planilla
                </Button>
              </>
            )}
            {pending && (
              <p role="status" className="text-sm">
                Procesando…
              </p>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
