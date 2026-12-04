import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Layout canónico para módulos con subnav horizontal (Finanzas, Configuración, etc.).
 * La subnav vive en `shell-page`; el contenido de cada página usa `PageShell` aparte.
 */
export function SectionSubnavLayout({
  subnav,
  subnavClassName,
  children,
}: {
  subnav: ReactNode;
  subnavClassName?: string;
  children: ReactNode;
}) {
  return (
    <div className="min-h-0 min-w-0 w-full">
      <div className={cn("shell-page space-y-0 pb-2 pt-5", subnavClassName)}>{subnav}</div>
      {children}
    </div>
  );
}
