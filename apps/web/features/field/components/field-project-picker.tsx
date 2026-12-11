"use client";

import type { FieldHomeProject } from "@bloqer/services";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

type Props = {
  open: boolean;
  onSelect: (id: string) => void;
  onClose: () => void;
  projects: FieldHomeProject[];
  onCloseAutoFocus?: (event: Event) => void;
};

export function FieldProjectPickerSheet({
  open,
  onSelect,
  onClose,
  projects,
  onCloseAutoFocus,
}: Props) {
  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <SheetContent
        side="bottom"
        onCloseAutoFocus={onCloseAutoFocus}
        className="max-h-[80vh] rounded-t-xl pb-[max(1.25rem,env(safe-area-inset-bottom))]"
        data-testid="field-project-picker-sheet"
      >
        <SheetHeader>
          <SheetTitle>Seleccionar obra</SheetTitle>
          <SheetDescription>Elegí la obra en la que querés continuar.</SheetDescription>
        </SheetHeader>
        <ul className="mt-4 space-y-2" data-testid="field-project-picker">
          {projects.map((project) => (
            <li key={project.id}>
              <Button
                type="button"
                variant="outline"
                className="h-auto min-h-11 w-full justify-start whitespace-normal py-3 text-left"
                onClick={() => onSelect(project.id)}
              >
                <span className="min-w-0 break-words font-medium">
                  {project.code} · {project.name}
                </span>
              </Button>
            </li>
          ))}
        </ul>
      </SheetContent>
    </Sheet>
  );
}
