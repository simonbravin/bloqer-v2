"use client";

import { usePathname } from "next/navigation";
import type { ModuleSubnavLink } from "@/components/layout/module-subnav";
import { ModuleSubnav } from "@/components/layout/module-subnav";
import { isPersonalSettingsPath } from "@/lib/configuracion-subnav";

export function ConfiguracionSubnav({ links }: { links: ModuleSubnavLink[] }) {
  const personal = isPersonalSettingsPath(usePathname());
  const visibleLinks = links.filter(({ href }) => isPersonalSettingsPath(href) === personal);
  if (visibleLinks.length < 2) return null;

  return (
    <ModuleSubnav
      links={visibleLinks}
      ariaLabel={personal ? "Navegación de mi cuenta" : "Navegación de configuración"}
      sectionLabel={personal ? "Mi cuenta" : "Configuración"}
    />
  );
}
