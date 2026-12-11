"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useMemo } from "react";
import { can, type PermissionModule, type UserRole } from "@bloqer/domain";
import {
  buildProjectWorkspaceNavigation,
  findProjectNavigationSelection,
  type ProjectNavigationGroup,
} from "@bloqer/services/project-workspace-nav";
import { TenantBrandLogo } from "@/components/brand/tenant-brand-logo";
import { ProjectStatusBadge } from "@/features/projects/components/project-status-badge";
import { tenantGateFromSnapshot } from "@/features/projects/tenant-gate-from-snapshot";
import { NavItem } from "@/features/shell/components/nav-item";
import { WorkspaceNavSection } from "@/features/shell/components/workspace-nav-section";
import { usePendingInboxCount } from "@/lib/pending-inbox-count-context";
import { ProjectNavIcon } from "@/lib/project-nav-icons";
import { useProjectShell } from "@/lib/project-shell-context";
import { HelpSidebarFooter } from "./help-sidebar-footer";

interface ProjectWorkspaceSidebarProps {
  projectId: string;
  roles: UserRole[];
  moduleGateSnapshot: Partial<Record<PermissionModule, boolean>>;
  hasTenantLogo?: boolean;
  tenantLogoVersion?: string | null;
}

export function ProjectWorkspaceSidebar({
  projectId,
  roles,
  moduleGateSnapshot,
  hasTenantLogo = false,
  tenantLogoVersion = null,
}: ProjectWorkspaceSidebarProps) {
  const pathname = usePathname();
  const { state: shellState } = useProjectShell();
  const { projectCount } = usePendingInboxCount();
  const gate = useMemo(() => tenantGateFromSnapshot(moduleGateSnapshot), [moduleGateSnapshot]);
  const shellForProject =
    shellState.status !== "idle" && shellState.projectId === projectId ? shellState : null;
  const projectStatus = shellForProject?.status === "ok" ? shellForProject.shell.status : undefined;
  const sections = useMemo(
    () => buildProjectWorkspaceNavigation(projectId, gate, roles, projectStatus),
    [projectId, gate, roles, projectStatus],
  );
  const activeArea = findProjectNavigationSelection(sections, pathname)?.area.id;
  const footer = projectStatus && sections.find((section) => section.id === "footer");
  const canChangeProject = gate.isEnabled("PROJECTS") && can(roles, "VIEW", "PROJECTS");

  function renderGroup(section: ProjectNavigationGroup) {
    return (
      <WorkspaceNavSection key={section.id} title={section.title}>
        {section.areas.map((area) => (
          <NavItem
            key={area.id}
            href={area.href}
            label={area.label}
            active={activeArea === area.id}
            icon={<ProjectNavIcon areaId={area.id} />}
            badgeCount={area.id === "pending" ? projectCount ?? 0 : undefined}
          />
        ))}
      </WorkspaceNavSection>
    );
  }

  return (
    <aside className="flex h-full min-h-0 w-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex h-14 shrink-0 items-center border-b border-sidebar-border/80 px-3 py-1">
        <Link
          href="/dashboard"
          aria-label="Inicio de empresa"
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

      <div className="mx-2 mb-3 mt-3 rounded-xl border border-border/80 bg-card px-3 py-3 text-card-foreground shadow-sm">
        {(!shellForProject || shellForProject.status === "loading") && (
          <div className="space-y-2 animate-pulse">
            <div className="h-5 w-[85%] rounded bg-muted" />
            <div className="h-4 w-[45%] rounded bg-muted" />
            <div className="h-5 w-16 rounded bg-muted" />
          </div>
        )}
        {shellForProject?.status === "error" && (
          <p className="text-xs text-destructive">{shellForProject.message}</p>
        )}
        {shellForProject?.status === "ok" && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="min-w-0 flex-1 break-words text-base font-semibold leading-tight tracking-tight">
                {shellForProject.shell.name}
              </h2>
              <ProjectStatusBadge status={shellForProject.shell.status} />
            </div>
            <p className="mt-1 font-mono text-xs text-muted-foreground">{shellForProject.shell.code}</p>
          </>
        )}
        {canChangeProject ? (
          <Link
            href="/proyectos"
            className="inline-flex min-h-11 items-center rounded text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-8 [@media(pointer:coarse)]:min-h-11"
          >
            Cambiar de obra
          </Link>
        ) : null}
      </div>

      <nav aria-label="Navegación del proyecto" className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-y-contain px-2 pb-3">
          {sections.filter((section) => section.id !== "footer").map(renderGroup)}
        </div>
        {footer ? (
          <div className="shrink-0 border-t border-sidebar-border/80 px-2 py-1">{renderGroup(footer)}</div>
        ) : null}
      </nav>
      <HelpSidebarFooter />
    </aside>
  );
}
