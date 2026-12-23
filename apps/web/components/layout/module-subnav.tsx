"use client";

import Link from "next/link";
import {
  ArrowLeftRight,
  BarChart3,
  LayoutDashboard,
  Package,
  ScrollText,
  Warehouse,
  type LucideIcon,
} from "lucide-react";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { isNavLinkActive } from "@/lib/nav-link-active";

/** Serializable icon keys — do not pass Lucide components from server layouts. */
export type ModuleSubnavIconName =
  | "dashboard"
  | "package"
  | "warehouse"
  | "scroll"
  | "transfer"
  | "reports";

const SUBNAV_ICONS: Record<ModuleSubnavIconName, LucideIcon> = {
  dashboard: LayoutDashboard,
  package: Package,
  warehouse: Warehouse,
  scroll: ScrollText,
  transfer: ArrowLeftRight,
  reports: BarChart3,
};

export type ModuleSubnavLink = {
  href: string;
  label: string;
  title?: string;
  icon?: ModuleSubnavIconName;
  /** `exact`: solo activo en pathname === href (p. ej. resumen de sección). */
  match?: "exact" | "prefix";
  active?: boolean;
  mobileLabel?: string;
};

export function ModuleSubnav({
  links,
  ariaLabel,
  sectionLabel,
  wrap = false,
}: {
  links: ModuleSubnavLink[];
  ariaLabel: string;
  sectionLabel?: string;
  wrap?: boolean;
}) {
  const pathname = usePathname();

  if (links.length === 0) return null;
  const compact = links.length <= 4 && links.every(link => !!link.mobileLabel);

  return (
    <nav className="space-y-2" aria-label={ariaLabel}>
      {sectionLabel ? (
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {sectionLabel}
        </p>
      ) : null}
      <div className={cn("flex w-full min-w-0 flex-wrap gap-1.5 rounded-xl border border-border/80 bg-card/80 p-1.5 shadow-sm ring-1 ring-border/40 backdrop-blur-sm dark:bg-card/50", compact && "max-lg:gap-0.5 max-lg:p-1")}>
        {links.map((l) => {
          const on = l.active ?? isNavLinkActive(pathname, l.href, { matchExact: l.match === "exact" });
          const Icon = l.icon ? SUBNAV_ICONS[l.icon] : undefined;
          return (
            <Link
              key={`${l.href}::${l.label}`}
              href={l.href}
              title={l.title}
              aria-label={compact ? l.label : undefined}
              aria-current={on ? "page" : undefined}
              className={cn(
                "inline-flex min-h-11 min-w-0 max-w-full flex-1 basis-[calc(50%-0.375rem)] items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-center text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 sm:px-3 lg:min-h-9 [@media(pointer:coarse)]:min-h-11",
                wrap ? "sm:basis-28" : "sm:basis-[max-content]",
                compact && "max-lg:min-w-11 max-lg:px-1 max-lg:text-xs min-[350px]:max-lg:basis-auto",
                on
                  ? "bg-background text-foreground shadow-sm ring-1 ring-border"
                  : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
              )}
            >
              {Icon ? <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden /> : null}
              {compact && <span className="lg:hidden">{l.mobileLabel}</span>}
              <span className={cn("min-w-0 break-words leading-snug", compact && "max-lg:hidden")}>{l.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
