"use client";

import { useRouter } from "next/navigation";
import type { FieldHomeProject } from "@bloqer/services";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { writeLastProjectIdCookie } from "@/lib/last-project-cookie";
import { fieldQuickActionHref, type FieldQuickActionId } from "@/lib/field-quick-actions";

type Props = {
  action: FieldQuickActionId | null;
  onClose: () => void;
  projects: FieldHomeProject[];
  onCloseAutoFocus?: (event: Event) => void;
};

export function FieldProjectPickerSheet({
  action,
  onClose,
  projects,
  onCloseAutoFocus,
}: Props) {
  const router = useRouter();

  function select(id: string) {
    if (!action) return;
    writeLastProjectIdCookie(id);
    onClose();
    router.push(fieldQuickActionHref(id, action));
  }

  return (
    <Sheet open={action != null} onOpenChange={(open) => { if (!open) onClose(); }}>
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
                onClick={() => select(project.id)}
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
