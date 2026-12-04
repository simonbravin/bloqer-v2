import type { ServiceContext } from "@bloqer/services";
import { getTenantModuleGate } from "@bloqer/services";
import { buildGlobalNavSections } from "@/lib/global-workspace-nav";

export type FinanceSubnavLinkDTO = {
  href: string;
  label: string;
  title?: string;
};

export async function getFinanceSubnavLinks(ctx: ServiceContext): Promise<FinanceSubnavLinkDTO[]> {
  const gate = await getTenantModuleGate(ctx);
  const sections = buildGlobalNavSections(ctx.roles, gate.isEnabled);
  return sections.find(({ id }) => id === "finance")?.items ?? [];
}
