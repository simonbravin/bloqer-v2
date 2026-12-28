"use client";

import { useState } from "react";
import { toast } from "sonner";
import type { getProjectCertificationMode } from "@bloqer/services";
import type { SetCertificationModeInput } from "@bloqer/validators";
import { Button } from "@/components/ui/button";
import { useOperationalAction } from "@/hooks/use-operational-action";

type Mode = SetCertificationModeInput["mode"];
type ModeState = Awaited<ReturnType<typeof getProjectCertificationMode>>;
type Props = {
  state: ModeState;
  active: boolean;
  contractsEnabled: boolean;
  onSave?: (mode: Mode) => Promise<{ ok: true } | { error: string }>;
};

const options = [
  [
    "BLOQER",
    "Cotización de Bloqer",
    "Usá las partidas y los precios de venta de los presupuestos aprobados o cerrados de la obra, incluidos sus adicionales.",
  ],
  [
    "OFFICIAL",
    "Presupuesto oficial",
    "Usá la planilla adjudicada por el cliente y sus adendas firmadas. Los costos siguen en el presupuesto de Bloqer.",
  ],
] as const;

function help(state: ModeState, active: boolean, canSet: boolean) {
  if (state.mixed)
    return "Hay antecedentes de ambas modalidades. Administración debe revisar el historial antes de continuar.";
  if (state.conflictingDrafts)
    return "Revisá los borradores anteriores antes de continuar. Podés cancelarlos o, si están vacíos, pedir a Administración que los elimine.";
  if (!active) return "Para operar, la obra debe estar activa.";
  if (state.locked)
    return "La modalidad quedó fija por una publicación o una emisión. También rige para los adicionales.";
  if (state.hasDrafts)
    return "Para cambiar la modalidad, primero resolvé los borradores de la obra.";
  if (state.canManage && !canSet)
    return "Para definir o cambiar la modalidad necesitás acceso a Presupuestos.";
  if (!state.mode && !canSet)
    return "Un administrador o propietario debe definir la modalidad antes de crear la primera certificación.";
  return "Esta elección rige para todas las certificaciones de cliente de la obra.";
}

export function CertificationModePanel({ state, active, contractsEnabled, onSave }: Props) {
  const [editing, setEditing] = useState(false);
  const [choice, setChoice] = useState<Mode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { pending, run } = useOperationalAction({ onError: setError });
  const canSet = active && state.canManage && !state.locked && !state.hasDrafts && !!onSave;
  const showOptions = canSet && (!state.mode || editing);
  const current = options.find(([mode]) => mode === state.mode);

  function save() {
    if (!canSet || !onSave || !choice || pending || choice === state.mode) return;
    setError(null);
    void run(async () => {
      const result = await onSave(choice);
      if ("error" in result) return setError(result.error);
      setEditing(false);
      setChoice(null);
      toast.success("Modalidad de certificación guardada");
    });
  }

  return (
    <section
      className="min-w-0 space-y-4 rounded-xl border bg-card p-4 sm:p-5"
      aria-labelledby="mode-heading"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 id="mode-heading" className="font-semibold">
            {showOptions
              ? "¿Con qué presupuesto vas a certificar esta obra?"
              : current
                ? current[1]
                : state.mixed
                  ? "Revisar antecedentes"
                  : "Modalidad de certificación pendiente"}
          </h2>
          <p className="text-sm text-muted-foreground" role="status">
            {help(state, active, canSet)}
          </p>
        </div>
        {canSet && !showOptions && (
          <Button
            variant="outline"
            onClick={() => {
              setChoice(state.mode);
              setEditing(true);
            }}
          >
            Cambiar modalidad
          </Button>
        )}
      </div>
      {showOptions && (
        <fieldset className="min-w-0 space-y-3" disabled={pending}>
          <legend className="sr-only">Modalidad de certificación</legend>
          <div className="grid gap-3 md:grid-cols-2">
            {options.map(([value, name, details]) => {
              const disabled = value === "OFFICIAL" && !contractsEnabled;
              return (
                <label
                  key={value}
                  className="flex min-w-0 cursor-pointer items-start gap-3 rounded-lg border p-4 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5 focus-within:ring-2 focus-within:ring-ring has-[:disabled]:cursor-not-allowed"
                >
                  <input
                    type="radio"
                    className="mt-1 size-4 shrink-0 accent-primary"
                    name="certificationMode"
                    value={value}
                    checked={choice === value}
                    disabled={disabled}
                    onChange={() => {
                      setChoice(value);
                      setError(null);
                    }}
                  />
                  <span className="space-y-1">
                    <span className="block font-medium">{name}</span>
                    <span className="block text-muted-foreground">
                      {disabled ? "Requiere el módulo Contratos habilitado." : details}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
          <p className="text-sm text-muted-foreground">
            La modalidad queda fija al publicar una planilla oficial o emitir el primer certificado.
          </p>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            {editing && (
              <Button
                variant="outline"
                onClick={() => {
                  setError(null);
                  setEditing(false);
                }}
              >
                Cancelar
              </Button>
            )}
            <Button disabled={pending || !choice || choice === state.mode} onClick={save}>
              {pending ? "Guardando…" : "Confirmar modalidad"}
            </Button>
          </div>
        </fieldset>
      )}
    </section>
  );
}
