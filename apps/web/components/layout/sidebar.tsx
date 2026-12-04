"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useMemo } from "react";
import type { PermissionModule, UserRole } from "@bloqer/domain";
import { TenantBrandLogo } from "@/components/brand/tenant-brand-logo";
import { tenantGateFromSnapshot } from "@/features/projects/tenant-gate-from-snapshot";
import { NavItem } from "@/features/shell/components/nav-item";
import { WorkspaceNavSection } from "@/features/shell/components/workspace-nav-section";
import { GlobalNavIcon } from "@/lib/global-nav-icons";
import {
  buildCompanySidebarSections,
  buildGlobalNavSections,
  isCompanySidebarItemActive,
  type CompanySidebarItem,
} from "@/lib/global-workspace-nav";
import { usePendingInboxCount } from "@/lib/pending-inbox-count-context";
import { HelpSidebarFooter } from "./help-sidebar-footer";

interface SidebarProps {
  /** Membership roles; empty = only items without `require` (e.g. Inicio) */
  roles: UserRole[];
  /** Phase 12B / 15A: serialized tenant module flags (default-on when key missing). */
  moduleGateSnapshot?: Partial<Record<PermissionModule, boolean>>;
  isTenantUser: boolean;
  /** When true, show tenant brand logo instead of Bloqer ([D-071]). */
  hasTenantLogo?: boolean;
  tenantLogoVersion?: string | null;
}

export function Sidebar({
  roles,
  moduleGateSnapshot,
  isTenantUser,
  hasTenantLogo = false,
  tenantLogoVersion = null,
}: SidebarProps) {
  const pathname = usePathname();
  const { tenantCount } = usePendingInboxCount();
  const sections = useMemo(() => {
    if (!isTenantUser) {
      return buildCompanySidebarSections([{ id: "general", title: "General", items: [{ href: "/dashboard", label: "Inicio" }] }]);
    }
    const gate = tenantGateFromSnapshot(moduleGateSnapshot ?? {});
    return buildCompanySidebarSections(buildGlobalNavSections(roles, gate.isEnabled));
  }, [roles, moduleGateSnapshot, isTenantUser]);
  const settings = sections.find(({ id }) => id === "settings");

  function renderItem(item: CompanySidebarItem) {
    return (
      <NavItem
        key={item.areaHref}
        href={item.href}
        label={item.label}
        active={isCompanySidebarItemActive(pathname, item)}
        icon={<GlobalNavIcon href={item.areaHref} />}
        badgeCount={item.areaHref === "/pendientes" ? tenantCount : undefined}
      />
    );
  }

  return (
    <aside className="flex h-full min-h-0 w-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex h-14 shrink-0 items-center border-b border-sidebar-border/80 px-3 py-1">
        <Link
          href="/dashboard"
          aria-label={isTenantUser ? "Inicio de empresa" : "Inicio"}
          className="flex h-full items-center rounded-md outline-none ring-offset-sidebar focus-visible:ring-2 focus-visible:ring-ring"
        >
          <TenantBrandLogo
            hasTenantLogo={hasTenantLogo}
            logoVersion={tenantLogoVersion}
            priority
            className="h-full max-w-[10rem]"
          />
        </Link>
      </div>
      <nav aria-label="Navegación de empresa" className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-y-contain px-2 py-3">
          {sections.filter(({ id }) => id !== "settings").map((section) => (
            <WorkspaceNavSection key={section.id} title={section.title}>
              {section.items.map(renderItem)}
            </WorkspaceNavSection>
          ))}
        </div>
        {settings ? <div className="shrink-0 px-2 py-1">{settings.items.map(renderItem)}</div> : null}
      </nav>
      {isTenantUser ? <HelpSidebarFooter /> : null}
    </aside>
  );
}
