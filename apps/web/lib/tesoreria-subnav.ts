import type { PermissionModule, UserRole } from "@bloqer/domain";
import type { ModuleSubnavLink } from "@/components/layout/module-subnav";
import { buildGlobalNavSections } from "./global-workspace-nav";

export function buildTreasurySubnavLinks(
  roles: UserRole[],
  isTenantModuleEnabled: (module: PermissionModule) => boolean,
): ModuleSubnavLink[] {
  const treasury = buildGlobalNavSections(roles, isTenantModuleEnabled).find(({ id }) => id === "treasury");
  return treasury?.items.map(({ href, label, matchExact }) => ({
    href,
    label,
    match: matchExact ? "exact" : "prefix",
  })) ?? [];
}
