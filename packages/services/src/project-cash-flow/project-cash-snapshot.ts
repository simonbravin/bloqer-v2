import { Prisma, prisma } from "@bloqer/database";
import { canViewProjectCashFlowReport } from "../project/project-nav-guards";
import { readUnbilledCertifications, type UnbilledCertificationProjection } from "../reports/unbilled-certifications";
import { currentProjectAccessWhere, requireProjectAccess } from "../security/access";
import {
  assertTenantModuleEnabledWithGate,
  getTenantModuleGate,
  type TenantModuleGate,
} from "../tenant-modules/tenant-module.service";
import { ServiceError, type ServiceContext } from "../types";

export type ProjectCashSnapshot = {
  tx: Prisma.TransactionClient;
  ctx: ServiceContext;
  project: { id: string; name: string; code: string; status: string };
  timezone: string;
  gate: TenantModuleGate;
  unbilled(currency?: string): Promise<UnbilledCertificationProjection | null>;
};

/** Cash, open balances and approved work must agree even if another user issues
 * or collects an invoice while the page is loading. Keep the memo local to a
 * single authorized snapshot and reuse it across the two projection panels. */
export async function withProjectCashSnapshot<T>(
  projectId: string,
  ctx: ServiceContext,
  read: (snapshot: ProjectCashSnapshot) => Promise<T>,
): Promise<T> {
  if (!canViewProjectCashFlowReport(ctx.roles))
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver flujo de caja del proyecto");
  await requireProjectAccess(projectId, ctx);

  return prisma.$transaction(async (tx) => {
    const gate = await getTenantModuleGate(ctx, tx);
    assertTenantModuleEnabledWithGate(gate, "PROJECTS");
    const project = await tx.project.findFirst({
      where: { id: projectId, ...currentProjectAccessWhere(ctx) },
      select: { id: true, name: true, code: true, status: true, tenant: { select: { timezone: true } } },
    });
    if (!project) throw new ServiceError("FORBIDDEN", "No tenés acceso a esta obra.");

    const pending = new Map<string, ReturnType<typeof readUnbilledCertifications>>();
    return read({
      tx, ctx, project, gate, timezone: project.tenant.timezone,
      unbilled(currency) {
        const key = currency || "";
        let result = pending.get(key);
        if (!result) {
          result = readUnbilledCertifications(tx, ctx, gate, { projectId, currency });
          pending.set(key, result);
        }
        return result;
      },
    });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}
