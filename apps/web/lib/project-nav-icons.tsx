import {
  BarChart3, Boxes, CalendarRange, ClipboardList, FileSignature, FileText, FolderKanban,
  HardHat, Inbox, LayoutDashboard, Package, Settings, ShoppingCart, Users, Wallet,
  type LucideIcon,
} from "lucide-react";
import type { ProjectNavigationAreaId } from "@bloqer/services/project-workspace-nav";

const PROJECT_NAV_ICONS: Record<ProjectNavigationAreaId, LucideIcon> = {
  overview: LayoutDashboard,
  pending: Inbox,
  "budget-costs": FolderKanban,
  schedule: CalendarRange,
  "jobsite-log": HardHat,
  technical: ClipboardList,
  resources: Boxes,
  purchasing: ShoppingCart,
  subcontracts: Users,
  inventory: Package,
  contracts: FileSignature,
  finance: Wallet,
  documents: FileText,
  reports: BarChart3,
  settings: Settings,
};

export function ProjectNavIcon({ areaId }: { areaId: ProjectNavigationAreaId }) {
  const Icon = PROJECT_NAV_ICONS[areaId];
  return <Icon className="h-4 w-4 shrink-0" aria-hidden />;
}
