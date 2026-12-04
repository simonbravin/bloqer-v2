"use client";

import Link from "next/link";
import { signOut } from "next-auth/react";
import { useMemo } from "react";
import type { PermissionModule, UserRole } from "@bloqer/domain";
import { buildProjectWorkspaceNavSections } from "@bloqer/services/project-workspace-nav";
import { buildGlobalNavSections } from "@/lib/global-workspace-nav";
import { tenantGateFromSnapshot } from "@/features/projects/tenant-gate-from-snapshot";
import { clearActiveTenantCookieAction } from "@/lib/auth-session-actions";
import { endJobsiteDraftSession } from "@/lib/jobsite-draft-session";
import { pendingCountAriaLabel } from "@/lib/pending-count-badge";
import { isPendingInboxPath } from "@/lib/field-pending-path";
import { usePendingInboxCount } from "@/lib/pending-inbox-count-context";
import { PendingCountBadge } from "@/components/ui/pending-count-badge";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

const PROJECT_HREF_SUFFIXES = [
  "", "/pendientes", "/libro-obra", "/materiales", "/mano-obra", "/equipos", "/compras",
  "/documentos", "/cronograma", "/cuentas-por-pagar", "/cuentas-por-cobrar",
];

const GENERAL_HREFS = new Set([
  "/proyectos",
  "/directorio",
  "/finanzas/cuentas-por-pagar",
  "/finanzas/cuentas-por-cobrar",
]);

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  roles: UserRole[];
  moduleGateSnapshot: Partial<Record<PermissionModule, boolean>>;
  projectId: string | null;
  onCloseAutoFocus?: (event: Event) => void;
};

export function FieldMoreSheet({ open, onOpenChange, roles, moduleGateSnapshot, projectId, onCloseAutoFocus }: Props) {
  const gate = useMemo(() => tenantGateFromSnapshot(moduleGateSnapshot), [moduleGateSnapshot]);
  const projectLinks = useMemo(() => {
    if (!projectId) return [];
    const destinations = buildProjectWorkspaceNavSections(projectId, gate, roles).flatMap((section) => section.items);
    const byHref = new Map(destinations.map((link) => [link.href, link]));
    return PROJECT_HREF_SUFFIXES.flatMap((suffix) => {
      const link = byHref.get(`/proyectos/${projectId}${suffix}`);
      return link ? [link] : [];
    });
  }, [projectId, gate, roles]);
  const globalSections = useMemo(
    () => buildGlobalNavSections(roles, (m) => gate.isEnabled(m)),
    [roles, gate],
  );
  const { tenantCount, projectCount } = usePendingInboxCount();

  const fromGlobal = globalSections
    .flatMap((s) => s.items)
    .filter((item) => GENERAL_HREFS.has(item.href) || item.href === "/pendientes")
    .map((item) =>
      item.href === "/pendientes" && projectId
        ? { ...item, label: "Pendientes · todas las obras" }
        : item,
    );
  const generalLinks = [
    ...fromGlobal,
    { href: "/notificaciones", label: "Notificaciones" },
    { href: "/ayuda", label: "Ayuda" },
  ];

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        onCloseAutoFocus={onCloseAutoFocus}
        side="bottom"
        className="max-h-[80vh] overflow-y-auto rounded-t-xl pb-[max(1.25rem,env(safe-area-inset-bottom))]"
        data-testid="field-more-sheet"
      >
        <SheetHeader>
          <SheetTitle>Más</SheetTitle>
          <SheetDescription>Accesos a las secciones disponibles para tu usuario.</SheetDescription>
        </SheetHeader>
        <div className="mt-4 space-y-5">
          {projectLinks.length > 0 ? (
            <section>
              <h3 className="mb-2 text-xs font-medium uppercase text-muted-foreground">Proyecto</h3>
              <ul className="space-y-1">
                {projectLinks.map((link) => (
                  <li key={link.href}>
                    <Link
                      href={link.href}
                      className="flex min-h-11 items-center rounded-md px-3 text-sm hover:bg-muted"
                      onClick={() => onOpenChange(false)}
                      aria-label={
                        isPendingInboxPath(link.href) && (projectCount ?? 0) > 0
                          ? pendingCountAriaLabel(projectCount ?? 0, link.label)
                          : undefined
                      }
                    >
                      <span className="min-w-0 flex-1 truncate">{link.label}</span>
                      {isPendingInboxPath(link.href) ? (
                        <PendingCountBadge count={projectCount ?? 0} />
                      ) : null}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <section>
            <h3 className="mb-2 text-xs font-medium uppercase text-muted-foreground">General</h3>
            <ul className="space-y-1">
              {generalLinks.map((link) => (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    className="flex min-h-11 items-center rounded-md px-3 text-sm hover:bg-muted"
                    onClick={() => onOpenChange(false)}
                    aria-label={
                      link.href === "/pendientes" && tenantCount > 0
                        ? pendingCountAriaLabel(tenantCount, link.label)
                        : undefined
                    }
                  >
                    <span className="min-w-0 flex-1 truncate">{link.label}</span>
                    {link.href === "/pendientes" ? <PendingCountBadge count={tenantCount} /> : null}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
          <section>
            <h3 className="mb-2 text-xs font-medium uppercase text-muted-foreground">Cuenta</h3>
            <ul className="space-y-1">
              <li>
                <Link
                  href="/configuracion/perfil"
                  className="flex min-h-11 items-center rounded-md px-3 text-sm hover:bg-muted"
                  onClick={() => onOpenChange(false)}
                >
                  Perfil
                </Link>
              </li>
              <li>
                <button
                  type="button"
                  className="flex min-h-11 w-full items-center rounded-md px-3 text-left text-sm text-destructive hover:bg-muted"
                  onClick={() => {
                    onOpenChange(false);
                    endJobsiteDraftSession();
                    void clearActiveTenantCookieAction().finally(() => {
                      void signOut({ callbackUrl: "/login" });
                    });
                  }}
                >
                  Cerrar sesión
                </button>
              </li>
            </ul>
          </section>
        </div>
      </SheetContent>
    </Sheet>
  );
}
