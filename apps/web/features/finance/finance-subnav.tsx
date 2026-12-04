"use client";

import { usePathname } from "next/navigation";
import { ModuleSubnav } from "@/components/layout/module-subnav";
import type { FinanceSubnavLinkDTO } from "./finance-subnav-links";

export function FinanceSubnav({ links }: { links: FinanceSubnavLinkDTO[] }) {
  const pathname = usePathname();
  const viewingPayment = pathname.startsWith("/finanzas/pagos-proveedor/");
  return (
    <ModuleSubnav
      links={links.map((l) => ({
        href: l.href,
        label: l.label,
        title: l.title,
        active: viewingPayment ? l.href === "/finanzas/cuentas-por-pagar" : undefined,
        match: l.href === "/finanzas" ? "exact" : "prefix",
      }))}
      ariaLabel="Navegación de finanzas"
      sectionLabel="Finanzas empresa"
    />
  );
}
