import { isEmailPlatformSuperadminAllowlisted } from "@bloqer/config";
import { prisma, type Prisma } from "@bloqer/database";
import { ServiceError } from "../types";

/** Context for platform-only operations (no tenant RBAC). */
export type PlatformServiceContext = {
  actorUserId: string;
  ipAddress?: string | null;
};

/**
 * Platform superadmin: OR of (1) email in PLATFORM_SUPERADMIN_EMAILS env, (2) active PlatformAdmin row.
 * Never uses tenant membership roles.
 */
export async function isPlatformSuperadmin(actorUserId: string, db: Prisma.TransactionClient = prisma): Promise<boolean> {
  const user = await db.user.findUnique({
    where: { id: actorUserId, status: "ACTIVE" },
    select: { email: true },
  });
  if (!user?.email?.trim()) return false;
  if (isEmailPlatformSuperadminAllowlisted(user.email)) return true;
  const row = await db.platformAdmin.findFirst({
    where: { userId: actorUserId, active: true },
    select: { id: true },
  });
  return Boolean(row);
}

export async function assertPlatformAccess(ctx: PlatformServiceContext, db?: Prisma.TransactionClient): Promise<void> {
  const ok = await isPlatformSuperadmin(ctx.actorUserId, db);
  if (!ok) {
    throw new ServiceError("FORBIDDEN", "Sin acceso a la consola de plataforma");
  }
}
