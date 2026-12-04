import { z } from "zod";
import { prisma, type Prisma } from "@bloqer/database";
import { getSoleActiveCompanyIdForTenant } from "../company/company.service";
import { ServiceError, type ServiceContext } from "../types";
import { canEditCompanyAp } from "./ap-access";
import { assertApTransactionModules } from "./ap-integrity";

export type DocumentIntakeEmailRoute = Readonly<{ tenantId: string; companyId: string; actorUserId: string }>;

export async function documentIntakeEmailContext(route: DocumentIntakeEmailRoute, tx?: Prisma.TransactionClient): Promise<ServiceContext> {
  const { tenantId, companyId, actorUserId } = route;
  const db = tx ?? prisma;
  const denied = () => new ServiceError("FORBIDDEN", "La cuenta técnica no está habilitada para este ingreso.");
  if (![tenantId, companyId, actorUserId].every(id => z.guid().safeParse(id).success)) throw denied();
  if (tx) {
    // Callers that write take the company lock first. A concurrent revocation must
    // finish before the decision or wait for the transaction that used the grant.
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT m.id FROM user_memberships m
      JOIN users u ON u.id = m."userId" JOIN tenants t ON t.id = m."tenantId"
      JOIN companies c ON c."tenantId" = t.id AND c.id = ${companyId}
      WHERE m."userId" = ${actorUserId} AND m."tenantId" = ${tenantId}
        AND c.status = 'ACTIVE' AND m.status = 'ACTIVE' AND u.status = 'ACTIVE' AND t.status = 'ACTIVE'
      FOR SHARE OF m, u, t, c`;
    if (!rows.length) throw denied();
  }
  const membership = await db.userMembership.findFirst({
    where: { userId: actorUserId, tenantId, status: "ACTIVE", user: { status: "ACTIVE" },
      tenant: { status: "ACTIVE", companies: { some: { id: companyId, status: "ACTIVE" } } } },
    select: { roles: true, companyId: true },
  });
  if (!membership || !canEditCompanyAp(membership.roles)) throw denied();
  const effectiveCompany = membership.companyId ?? await getSoleActiveCompanyIdForTenant(tenantId, db);
  if (effectiveCompany !== companyId) throw denied();
  const ctx = { tenantId, companyId, actorUserId, roles: membership.roles };
  await assertApTransactionModules(db, ctx);
  return ctx;
}

export async function assertDocumentIntakeEmailRoute(route: DocumentIntakeEmailRoute): Promise<void> {
  await documentIntakeEmailContext(route);
}
