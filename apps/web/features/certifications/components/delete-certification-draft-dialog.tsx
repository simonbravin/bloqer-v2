"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

type Props = {
  code: string;
  notes: string | null;
  internalNotes: string | null;
  hasNotes: boolean;
  onDelete: (acknowledgeNotes: boolean) => Promise<{ ok: true } | { error: string }>;
};

export function DeleteCertificationDraftDialog({
  code,
  notes,
  internalNotes,
  hasNotes,
  onDelete,
}: Props) {
  const [open, setOpen] = useState(false);
  const [error, submit, pending] = useActionState(async (_prev: string | null, data: FormData) => {
    const result = await onDelete(data.get("acknowledge") === "on");
    return "error" in result ? result.error : null;
  }, null);

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!pending) setOpen(value);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" className="text-destructive">
          Eliminar borrador
        </Button>
      </DialogTrigger>
      <DialogContent closeButtonDisabled={pending} className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>¿Eliminar el borrador {code}?</DialogTitle>
          <DialogDescription>
            Esta acción es definitiva. El borrador no tiene partidas ni importe. Se conservará el
            registro de la eliminación en Auditoría.
          </DialogDescription>
        </DialogHeader>
        <form action={submit} className="min-w-0 space-y-4">
          {hasNotes && (
            <div className="space-y-3 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
              <p className="font-medium">También se eliminarán estas notas</p>
              {notes?.trim() && (
                <p className="whitespace-pre-wrap break-words">
                  <strong>Para el cliente</strong>
                  <br />
                  {notes}
                </p>
              )}
              {internalNotes?.trim() && (
                <p className="whitespace-pre-wrap break-words">
                  <strong>Internas</strong>
                  <br />
                  {internalNotes}
                </p>
              )}
              <label className="flex cursor-pointer items-start gap-2">
                <input
                  type="checkbox"
                  name="acknowledge"
                  required
                  disabled={pending}
                  className="mt-0.5 size-4 shrink-0"
                />
                Revisé las notas y acepto eliminarlas
              </label>
            </div>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => setOpen(false)}
            >
              Volver
            </Button>
            <Button type="submit" variant="destructive" disabled={pending}>
              {pending ? "Eliminando…" : "Eliminar borrador"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
