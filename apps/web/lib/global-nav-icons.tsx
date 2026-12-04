import {
  Building2,
  Calculator,
  ClipboardList,
  FolderKanban,
  Landmark,
  LayoutDashboard,
  Package,
  PieChart,
  Settings,
  Wallet,
  type LucideIcon,
} from "lucide-react";

const GLOBAL_NAV_ICON_BY_HREF: Record<string, LucideIcon> = {
  "/dashboard": LayoutDashboard,
  "/pendientes": ClipboardList,
  "/proyectos": FolderKanban,
  "/directorio": Building2,
  "/inventario": Package,
  "/reportes": PieChart,
  "/finanzas": Wallet,
  "/tesoreria": Landmark,
  "/contabilidad": Calculator,
  "/configuracion": Settings,
};

export function GlobalNavIcon({ href }: { href: string }) {
  const Icon = GLOBAL_NAV_ICON_BY_HREF[href];
  return Icon ? <Icon className="h-4 w-4 shrink-0" aria-hidden /> : null;
}
