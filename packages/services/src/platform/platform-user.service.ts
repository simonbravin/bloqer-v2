import type { UserRole } from "@bloqer/domain";
import { prisma, type UserStatus } from "@bloqer/database";
import { ServiceError } from "../types";
import { accessProfileSelect, getAccountAccessOptions } from "./platform-account-options";
import { assertPlatformAccess, type PlatformServiceContext } from "./platform-auth.service";

export type PlatformTenantUserRow = {
  membershipId: string;
  userId: string;
  email: string;
  name: string | null;
  roles: UserRole[];
  membershipStatus: string;
  userStatus: UserStatus;
  access: ReturnType<typeof getAccountAccessOptions>;
};

export async function listPlatformTenantUsers(
  tenantId: string,
  ctx: PlatformServiceContext,
): Promise<PlatformTenantUserRow[]> {
  await assertPlatformAccess(ctx);
  const tenant = await prisma.tenant.findFirst({ where: { id: tenantId }, select: { status: true } });
  if (!tenant) {
    throw new ServiceError("NOT_FOUND", "Tenant no encontrado");
  }
  const rows = await prisma.userMembership.findMany({
    where: { tenantId },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      status: true,
      roles: true,
      user: { select: { ...accessProfileSelect, id: true, name: true, status: true } },
    },
  });
  return rows.map((m) => ({
    membershipId: m.id,
    userId:       m.user.id,
    email:        m.user.email,
    name:         m.user.name,
    roles:        m.roles as UserRole[],
    membershipStatus: m.status,
    userStatus: m.user.status,
    access: tenant.status !== "ACTIVE"
      ? { unavailable: "Organización inactiva", canChangeEmail: false }
      : m.status !== "ACTIVE" || m.user.status !== "ACTIVE"
        ? { unavailable: "Acceso inactivo", canChangeEmail: false }
        : getAccountAccessOptions(m.user),
  }));
}
