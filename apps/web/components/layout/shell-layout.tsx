"use client";

import { cloneElement, isValidElement, useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { BreadcrumbOverrideProvider } from "@/lib/breadcrumb-override-context";
import { ProjectShellProvider } from "@/lib/project-shell-context";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  SHELL_SIDEBAR_ID,
  SHELL_SIDEBAR_WIDTH_CLASS,
  SidebarRail,
  SidebarShellProvider,
  focusShellSidebarToggle,
  useSidebarShell,
} from "./sidebar-shell-context";
import { FieldProjectProvider } from "@/lib/field-project-context";
import { isFieldImmersivePath } from "@/lib/field-immersive-routes";
import { FieldBottomNav } from "@/features/field/components/field-bottom-nav";
import { can, type PermissionModule, type UserRole } from "@bloqer/domain";
import { usePathname } from "next/navigation";
import { PendingInboxCountProvider } from "@/lib/pending-inbox-count-context";
import { WorkspaceSession } from "./workspace-session";

interface ShellLayoutProps {
  userId: string;
  sidebar: ReactNode;
  header: ReactNode;
  children: ReactNode;
  pendingCount?: number;
  roles?: UserRole[];
  moduleGateSnapshot?: Partial<Record<PermissionModule, boolean>>;
  storageConfigured?: boolean;
  /** The SaaS platform console does not use tenant Field navigation. */
  showFieldNavigation?: boolean;
}

function ShellSidebarPanel({ children, forOverlay }: { children: ReactNode; forOverlay?: boolean }) {
  const { open, overlayOpen } = useSidebarShell();
  const visible = forOverlay ? overlayOpen : open;
  return (
    <div
      className={cn("h-full min-h-0", SHELL_SIDEBAR_WIDTH_CLASS)}
      id={forOverlay ? `${SHELL_SIDEBAR_ID}-overlay` : SHELL_SIDEBAR_ID}
      {...(!visible ? { inert: true as const } : {})}
    >
      {children}
    </div>
  );
}

function MobileNavSheet({ children }: { children: ReactNode }) {
  const { overlayOpen, setOverlayOpen } = useSidebarShell();
  if (!overlayOpen) return null;
  return (
    <Sheet open={overlayOpen} onOpenChange={setOverlayOpen}>
      <SheetContent
        side="left"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          focusShellSidebarToggle();
        }}
        onClickCapture={(event) => {
          if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
          if (event.target instanceof Element && event.target.closest("a[href]")) setOverlayOpen(false);
        }}
        className="flex h-full w-64 max-w-[min(16rem,85vw)] flex-col gap-0 p-0 [&>button]:right-2 [&>button]:top-2 [&>button]:flex [&>button]:h-11 [&>button]:w-11 [&>button]:items-center [&>button]:justify-center"
      >
        <SheetHeader className="sr-only">
          <SheetTitle>Menú de navegación</SheetTitle>
          <SheetDescription>Accesos a las secciones disponibles para tu usuario.</SheetDescription>
        </SheetHeader>
        <ShellSidebarPanel forOverlay>{children}</ShellSidebarPanel>
      </SheetContent>
    </Sheet>
  );
}

export function ShellLayout({ userId, ...props }: ShellLayoutProps) {
  return (
    <WorkspaceSession userId={userId}>
      <WorkspaceLayout {...props} />
    </WorkspaceSession>
  );
}

function WorkspaceLayout({
  sidebar,
  header,
  children,
  pendingCount = 0,
  roles = [],
  moduleGateSnapshot = {},
  storageConfigured = false,
  showFieldNavigation = true,
}: Omit<ShellLayoutProps, "userId">) {
  const [motionReady, setMotionReady] = useState(false);
  const pathname = usePathname();
  const immersive = isFieldImmersivePath(pathname);

  useEffect(() => {
    setMotionReady(true);
  }, []);

  // App shell scrolls inside <main>; lock document so we don't get a second scrollbar.
  useLayoutEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const prevHtmlOverflow = html.style.overflow;
    const prevBodyOverflow = body.style.overflow;
    html.style.overflow = "hidden";
    body.style.overflow = "hidden";
    return () => {
      html.style.overflow = prevHtmlOverflow;
      body.style.overflow = prevBodyOverflow;
    };
  }, []);

  const overlaySidebar = isValidElement(sidebar) ? cloneElement(sidebar) : sidebar;

  return (
    <SidebarShellProvider motionReady={motionReady}>
      <BreadcrumbOverrideProvider>
        <ProjectShellProvider>
          <FieldProjectProvider canViewProjects={moduleGateSnapshot.PROJECTS !== false && can(roles, "VIEW", "PROJECTS")}>
            <PendingInboxCountProvider tenantInitial={pendingCount}>
              <div className="flex h-dvh overflow-hidden bg-background">
                <a
                  href="#main-content"
                  className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-md focus:bg-background focus:px-4 focus:py-3 focus:text-foreground focus:ring-2 focus:ring-ring"
                  onClick={(event) => {
                    event.preventDefault();
                    document.getElementById("main-content")?.focus();
                  }}
                >
                  Ir al contenido principal
                </a>
                <SidebarRail>
                  <ShellSidebarPanel>{sidebar}</ShellSidebarPanel>
                </SidebarRail>
                <MobileNavSheet>{overlaySidebar}</MobileNavSheet>
                <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-workspace">
                  {header}
                  <main
                    id="main-content"
                    tabIndex={-1}
                    className={cn(
                      "min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-y-contain p-4 outline-none sm:p-6 lg:p-8",
                      showFieldNavigation && !immersive &&
                        "pb-[calc(4.25rem+env(safe-area-inset-bottom))] md:pb-6 lg:pb-8",
                    )}
                  >
                    {children}
                  </main>
                  {showFieldNavigation ? (
                    <FieldBottomNav roles={roles} moduleGateSnapshot={moduleGateSnapshot} storageConfigured={storageConfigured} />
                  ) : null}
                </div>
              </div>
            </PendingInboxCountProvider>
          </FieldProjectProvider>
        </ProjectShellProvider>
      </BreadcrumbOverrideProvider>
    </SidebarShellProvider>
  );
}
