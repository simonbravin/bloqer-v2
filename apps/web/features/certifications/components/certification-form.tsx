"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { useOperationalAction } from "@/hooks/use-operational-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { createCertificationSchema, type CreateCertificationInput } from "@bloqer/validators";
import { formatDbDate } from "@bloqer/utils";
import { formatMoneyAmount } from "@/lib/format-money";
import { budgetStatusLabel } from "@/features/budgets/components/budget-status-badge";

export type BudgetOption = {
  id: string;
  name: string;
  versionNumber: number;
  status: string;
  isAddendum?: boolean;
  operationalInUse?: boolean;
  currency: string;
  versions: {
    sheetId?: string;
    effectiveDate: string;
    amount: string;
    amended: boolean;
  }[];
};

function certificationBasis(budget: BudgetOption | undefined, end: string) {
  if (!budget?.versions?.length) return { label: "Presupuesto del proyecto" };
  if (!end)
    return { label: "Planilla contractual · Indicá el fin del período para ver la versión." };
  const version = budget.versions.find((v) => v.effectiveDate <= end);
  if (!version) return { error: "El período termina antes del inicio del contrato." };
  if (!version.sheetId) {
    return {
      error:
        "Falta publicar la planilla de la adenda vigente desde el " +
        formatDbDate(version.effectiveDate) +
        ".",
    };
  }
  return {
    sheetId: version.sheetId,
    label: [
      "Planilla contractual",
      version.amended ? "Adenda" : "Original",
      "Desde el " + formatDbDate(version.effectiveDate),
      formatMoneyAmount(version.amount, budget.currency) + " " + budget.currency,
    ].join(" · "),
  };
}

interface CertificationFormProps {
  projectId: string;
  budgets: BudgetOption[];
  defaultBudgetId?: string;
  renderSheetSetup?: (budget: BudgetOption) => ReactNode;
  onSubmit: (data: CreateCertificationInput) => Promise<{ id: string } | { error: string }>;
  variant?: "card" | "plain";
  onCancel?: () => void;
  onSuccess?: () => void;
  onPendingChange?: (pending: boolean) => void;
}

export function CertificationForm({
  projectId,
  budgets,
  defaultBudgetId,
  renderSheetSetup,
  onSubmit,
  variant = "card",
  onCancel,
  onSuccess,
  onPendingChange,
}: CertificationFormProps) {
  const router = useRouter();
  const [serverError, setServerError] = useState<string | null>(null);
  const { pending: isPending, run } = useOperationalAction({
    onPendingChange,
    onError: setServerError,
  });

  const form = useForm<CreateCertificationInput>({
    resolver: zodResolver(createCertificationSchema),
    defaultValues: {
      projectId,
      budgetId: defaultBudgetId ?? budgets[0]?.id ?? "",
    },
  });

  const selectedId = form.watch("budgetId");
  const selected = budgets.find((b) => b.id === selectedId);
  const periodStart = form.watch("periodStart");
  const periodEnd = form.watch("periodEnd");
  const basis = certificationBasis(selected, periodEnd);
  const [choice, setChoice] = useState<"quote" | "official" | null>(null);
  const official = Boolean(selected?.versions?.length);
  const canChoose = Boolean(
    selected && !official && !selected.operationalInUse && renderSheetSetup,
  );
  const ready = Boolean(selected && (!canChoose || choice === "quote"));
  const [month, setMonth] = useState("");
  function completeMonth(value: string) {
    setMonth(value);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return;
    const end = new Date(value + "-01T00:00:00.000Z");
    end.setUTCMonth(end.getUTCMonth() + 1, 0);
    setServerError(null);
    form.setValue("periodStart", value + "-01", { shouldDirty: true, shouldValidate: true });
    form.setValue("periodEnd", end.toISOString().slice(0, 10), {
      shouldDirty: true,
      shouldValidate: true,
    });
  }
  function customPeriod() {
    setMonth("");
    setServerError(null);
  }
  const handleSubmit = form.handleSubmit((data) => {
    if (!ready || data.budgetId !== selectedId) return;
    const current = certificationBasis(
      budgets.find((b) => b.id === data.budgetId),
      data.periodEnd,
    );
    if (current.error) return;
    run(async () => {
      setServerError(null);
      const result = await onSubmit(
        current.sheetId ? { ...data, contractSheetId: current.sheetId } : data,
      );
      if ("error" in result) {
        setServerError(result.error);
      } else {
        onSuccess?.();
        // replace avoids Back landing on ?create=1 and reopening the dialog
        router.replace(`/proyectos/${projectId}/certificaciones/${result.id}`);
      }
    });
  });

  return (
    <div className={variant === "card" ? "rounded-lg border bg-card p-6" : undefined}>
      <fieldset disabled={isPending} className="min-w-0 space-y-4">
        {budgets.length > 1 && (
          <div className="space-y-1.5">
            <Label htmlFor="cert-budget">Presupuesto de la obra *</Label>
            <Select
              disabled={isPending}
              value={selectedId}
              onValueChange={(v) => {
                setServerError(null);
                setChoice(null);
                form.setValue("budgetId", v);
              }}
            >
              <SelectTrigger
                id="cert-budget"
                aria-invalid={Boolean(form.formState.errors.budgetId)}
                aria-describedby={form.formState.errors.budgetId ? "cert-budget-error" : undefined}
              >
                <SelectValue placeholder="Seleccionar presupuesto..." />
              </SelectTrigger>
              <SelectContent>
                {budgets.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    v{b.versionNumber} — {b.name}
                    {b.isAddendum ? " · Adenda" : " · Principal"} ({budgetStatusLabel(b.status)})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {form.formState.errors.budgetId && (
              <p id="cert-budget-error" role="alert" className="text-xs text-destructive">
                {form.formState.errors.budgetId.message}
              </p>
            )}
          </div>
        )}

        {selected && budgets.length === 1 && (
          <p className="break-words text-sm text-muted-foreground">
            Presupuesto de la obra · v{selected.versionNumber} · {selected.name} ·{" "}
            {selected.currency}
          </p>
        )}
        {canChoose ? (
          <fieldset className="min-w-0 space-y-2">
            <legend className="text-sm font-medium">¿Qué presupuesto usás para certificar?</legend>
            {(
              [
                [
                  "quote",
                  "Cotización de Bloqer",
                  "El cliente aprobó las mismas partidas y precios de venta que figuran en Bloqer.",
                ],
                [
                  "official",
                  "Presupuesto oficial",
                  "La oferta adjudicada tiene otros importes o partidas. Cargá el Excel del cliente sin modificar el presupuesto de la obra.",
                ],
              ] as const
            ).map(([value, title, detail]) => (
              <label
                key={value}
                className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5 focus-within:ring-2 focus-within:ring-ring"
              >
                <input
                  className="mt-1 size-4 shrink-0 accent-primary"
                  type="radio"
                  name="cert-source"
                  value={value}
                  checked={choice === value}
                  onChange={() => {
                    setChoice(value);
                    setServerError(null);
                  }}
                />
                <span className="space-y-1">
                  <span className="block font-medium">{title}</span>
                  <span className="block text-muted-foreground">{detail}</span>
                </span>
              </label>
            ))}
            <p aria-live="polite" className="text-xs text-muted-foreground">
              {choice === "official"
                ? "Revisá y publicá la planilla antes de elegir el período. La publicación por sí sola no crea una certificación."
                : "Elegí la base antes del primer borrador. Mientras haya certificaciones en borrador, emitidas o aprobadas, no podrás cambiarla."}
            </p>
          </fieldset>
        ) : selected ? (
          <div aria-live="polite" className="space-y-1 rounded-lg border bg-muted/30 p-3 text-sm">
            <p className="font-medium">
              {official ? "Presupuesto oficial" : "Cotización de Bloqer"}
            </p>
            <p className="text-muted-foreground">
              {official
                ? "La planilla contractual ya está publicada. El fin del período determina qué versión se usa."
                : selected.operationalInUse
                  ? "Ya hay certificaciones sobre esta cotización. Revisá los antecedentes antes de cambiar de base."
                  : "Si el cliente usa otras partidas o importes, pedí a administración que revise el presupuesto oficial antes de crear un borrador."}
            </p>
          </div>
        ) : null}
      </fieldset>
      {!ready && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {canChoose && choice === "official" && selected && renderSheetSetup?.(selected)}
          <Button
            type="button"
            variant="outline"
            onClick={() => (onCancel ? onCancel() : router.back())}
          >
            Cancelar
          </Button>
        </div>
      )}
      {ready && (
        <form onSubmit={handleSubmit} className="mt-4 space-y-5">
          <fieldset disabled={isPending} className="min-w-0 space-y-5">
            <div className="space-y-3 rounded-lg border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor="cert-month">Completar mes</Label>
                <Input
                  className="w-full min-w-0 sm:w-52"
                  id="cert-month"
                  type="month"
                  placeholder="AAAA-MM"
                  value={month}
                  onChange={(event) => completeMonth(event.target.value)}
                  aria-describedby="cert-month-hint"
                />
              </div>
              <p className="text-xs text-muted-foreground" id="cert-month-hint">
                Elegí un mes o ingresá las fechas de medición a mano. Si tenés varios certificados,
                empezá por el más antiguo. La fecha de emisión se indica al emitir.
              </p>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="cert-period-start">Inicio del período *</Label>
                  <Input
                    id="cert-period-start"
                    type="date"
                    aria-invalid={Boolean(form.formState.errors.periodStart)}
                    aria-describedby={
                      form.formState.errors.periodStart ? "cert-period-start-error" : undefined
                    }
                    {...form.register("periodStart", { onChange: customPeriod })}
                  />
                  {form.formState.errors.periodStart && (
                    <p
                      id="cert-period-start-error"
                      role="alert"
                      className="text-xs text-destructive"
                    >
                      {form.formState.errors.periodStart.message}
                    </p>
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="cert-period-end">Fin del período *</Label>
                  <Input
                    id="cert-period-end"
                    type="date"
                    aria-invalid={Boolean(form.formState.errors.periodEnd)}
                    aria-describedby={
                      form.formState.errors.periodEnd ? "cert-period-end-error" : undefined
                    }
                    {...form.register("periodEnd", { onChange: customPeriod })}
                  />
                  {form.formState.errors.periodEnd && (
                    <p id="cert-period-end-error" role="alert" className="text-xs text-destructive">
                      {form.formState.errors.periodEnd.message}
                    </p>
                  )}
                </div>
              </div>
            </div>
            <div aria-live="polite" className="rounded-md border bg-muted/30 p-3 text-sm">
              <p className="font-medium">Base de certificación</p>
              {periodStart && periodEnd && (
                <p className="text-xs tabular-nums">
                  Período medido · {formatDbDate(periodStart)} — {formatDbDate(periodEnd)}
                </p>
              )}
              {basis.error ? (
                <p role="alert" className="text-destructive">
                  {basis.error}
                </p>
              ) : (
                <p className="text-muted-foreground">{basis.label}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cert-notes">Notas para el cliente</Label>
              <Textarea
                id="cert-notes"
                rows={3}
                placeholder="Observaciones o aclaraciones para el cliente..."
                {...form.register("notes")}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cert-internal-notes">Notas internas</Label>
              <Textarea
                id="cert-internal-notes"
                rows={2}
                placeholder="Notas internas (no visibles al cliente)..."
                {...form.register("internalNotes")}
              />
            </div>

            {serverError && (
              <div
                role="alert"
                className="rounded-md bg-destructive/10 px-4 py-2 text-sm text-destructive"
              >
                {serverError}
              </div>
            )}

            <div className="flex flex-wrap gap-3">
              <Button type="submit" disabled={isPending || Boolean(basis.error)}>
                {isPending ? "Creando..." : "Crear certificación"}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => (onCancel ? onCancel() : router.back())}
                disabled={isPending}
              >
                Cancelar
              </Button>
            </div>
          </fieldset>
        </form>
      )}
    </div>
  );
}
