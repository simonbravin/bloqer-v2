"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import {
  findProjectNavigationSelection,
  getProjectLocalNavRows,
  type ProjectNavigationGroup,
} from "@bloqer/services/project-workspace-nav";
import { isFieldImmersivePath } from "@/lib/field-immersive-routes";
import { ModuleSubnav } from "./module-subnav";
import { SectionSubnavLayout } from "./section-subnav-layout";

const purchaseTabs: Record<string, string> = {
  compras: "Tablero",
  "solicitudes-compra": "Solicitudes",
  "ordenes-compra": "Órdenes",
  recepciones: "Recepciones",
};

export function ProjectWorkspaceSubnav({
  groups, children,
}: {
  groups: ProjectNavigationGroup[];
  children: ReactNode;
}) {
  const pathname = usePathname();
  const rows = getProjectLocalNavRows(findProjectNavigationSelection(groups, pathname));
  // Standalone pages (including the Gantt workspace) keep their original layout.
  if (rows.length === 0) return children;

  return (
    <SectionSubnavLayout
      subnavClassName={isFieldImmersivePath(pathname) ? "hidden md:block" : undefined}
      subnav={
        <div className="space-y-2">
          {rows.map((row) => <ModuleSubnav key={row.label} ariaLabel={row.label} links={row.links.map(link => ({
            ...link, mobileLabel: purchaseTabs[link.href.split("/").at(-1) ?? ""],
          }))} />)}
        </div>
      }
    >
      {children}
    </SectionSubnavLayout>
  );
}
