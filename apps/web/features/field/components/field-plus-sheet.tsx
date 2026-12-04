"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { PermissionModule, UserRole } from "@bloqer/domain";
import type { FieldHomeProject } from "@bloqer/services";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { tenantGateFromSnapshot } from "@/features/projects/tenant-gate-from-snapshot";
import { useFieldProjectContext } from "@/lib/field-project-context";
import {
  fieldQuickActionHref,
  listFieldQuickActions,
  type FieldQuickActionId,
} from "@/lib/field-quick-actions";
import { FieldProjectPickerSheet } from "./field-project-picker";

type RegistrationProjects =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; projects: FieldHomeProject[] };

const loadingProjects: RegistrationProjects = { status: "loading" };

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  roles: UserRole[];
  moduleGateSnapshot: Partial<Record<PermissionModule, boolean>>;
  convenienceProjectId: string | null;
  onCloseAutoFocus?: (event: Event) => void;
};

export function FieldPlusSheet({
  open,
  onOpenChange,
  roles,
  moduleGateSnapshot,
  convenienceProjectId,
  onCloseAutoFocus,
}: Props) {
  const router = useRouter();
  const { pathProjectId } = useFieldProjectContext();
  const gate = tenantGateFromSnapshot(moduleGateSnapshot);
  const actions = listFieldQuickActions(roles, (m) => gate.isEnabled(m));
  const [pendingAction, setPendingAction] = useState<FieldQuickActionId | null>(null);
  const [result, setResult] = useState<RegistrationProjects>(loadingProjects);
  const [retryVersion, setRetryVersion] = useState(0);
  const preferredProjectId = pathProjectId ?? convenienceProjectId;
  const projects = result.status === "ready" ? result.projects : [];
  const actionProject = projects.find((project) => project.id === preferredProjectId);
  const pickerOpen = pendingAction != null;
  const selectingProject = open || pickerOpen;
  const hasActions = actions.length > 0;

  useEffect(() => {
    setResult(loadingProjects);
    if (!selectingProject || !hasActions) return;
    const controller = new AbortController();
    void fetch("/api/field/projects", {
      credentials: "same-origin", cache: "no-store", signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("projects"))))
      .then((data: { projects?: FieldHomeProject[] }) => {
        if (!Array.isArray(data.projects)) throw new Error("projects");
        if (!controller.signal.aborted) setResult({ status: "ready", projects: data.projects });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ status: "error" });
      });
    return () => controller.abort();
  }, [selectingProject, pathProjectId, retryVersion, hasActions]);

  function changeOpen(next: boolean) {
    if (!next) setResult(loadingProjects);
    onOpenChange(next);
  }

  function run(id: FieldQuickActionId) {
    if (actionProject) {
      changeOpen(false);
      router.push(fieldQuickActionHref(actionProject.id, id));
      return;
    }
    setPendingAction(id);
    onOpenChange(false);
  }

  const operacion = actions.filter((a) => a.group === "operacion");
  const compras = actions.filter((a) => a.group === "compras");
  let description = "Elegí la acción y luego seleccioná una obra.";
  if (!hasActions) description = "No tenés acciones de campo habilitadas.";
  else if (result.status === "loading") description = "Cargando obras…";
  else if (result.status === "error") description = "No pudimos cargar las obras.";
  else if (projects.length === 0) description = "No hay obras disponibles.";
  else if (actionProject) description = `${actionProject.code} · ${actionProject.name}`;

  return (
    <>
      <Sheet open={open} onOpenChange={changeOpen}>
        <SheetContent
          side="bottom"
          onCloseAutoFocus={pickerOpen ? (event) => event.preventDefault() : onCloseAutoFocus}
          className="rounded-t-xl pb-[max(1.25rem,env(safe-area-inset-bottom))]"
          data-testid="field-plus-sheet"
        >
          <SheetHeader>
            <SheetTitle>Registrar</SheetTitle>
            <SheetDescription
              role={result.status === "error" ? "alert" : "status"}
              className={result.status === "error" ? "text-destructive" : undefined}
            >
              {description}
            </SheetDescription>
          </SheetHeader>
          {hasActions && result.status === "error" && (
            <div className="mt-4 flex justify-center sm:justify-start">
              <Button type="button" variant="outline" className="min-h-11" onClick={() => setRetryVersion((version) => version + 1)}>
                Reintentar
              </Button>
            </div>
          )}
          {hasActions && projects.length > 0 && (
            <div className="mt-4 space-y-4">
              {operacion.length > 0 ? (
                <div className="space-y-2">
                  <p className="text-xs font-medium uppercase text-muted-foreground">Operación</p>
                  {operacion.map((action) => (
                    <Button
                      key={action.id}
                      type="button"
                      variant="outline"
                      className="min-h-11 w-full justify-start"
                      onClick={() => run(action.id)}
                    >
                      {action.label}
                    </Button>
                  ))}
                </div>
              ) : null}
              {compras.length > 0 ? (
                <div className="space-y-2">
                  <p className="text-xs font-medium uppercase text-muted-foreground">Compras</p>
                  {compras.map((action) => (
                    <Button
                      key={action.id}
                      type="button"
                      variant="outline"
                      className="min-h-11 w-full justify-start"
                      onClick={() => run(action.id)}
                    >
                      {action.label}
                    </Button>
                  ))}
                </div>
              ) : null}
            </div>
          )}
        </SheetContent>
      </Sheet>
      <FieldProjectPickerSheet
        action={pendingAction}
        onClose={() => {
          setPendingAction(null);
          setResult(loadingProjects);
        }}
        projects={projects}
        onCloseAutoFocus={onCloseAutoFocus}
      />
    </>
  );
}
