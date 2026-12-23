import { isEmailPlatformSuperadminAllowlisted } from "@bloqer/config";
import type { Prisma } from "@bloqer/database";

export const accessProfileSelect = {
  email: true,
  emailVerified: true,
  platformAdmin: { select: { active: true } },
  accounts: { where: { provider: { not: "credentials" } }, select: { provider: true }, take: 1 },
} satisfies Prisma.UserSelect;

/** Tenant, membership and account must already be active. Expose options only, not provider records. */
export function getAccountAccessOptions(user: Prisma.UserGetPayload<{ select: typeof accessProfileSelect }>) {
  let unavailable: string | null = null;
  if (user.platformAdmin?.active || isEmailPlatformSuperadminAllowlisted(user.email)) {
    unavailable = "Cuenta de superadministración";
  } else if (!user.emailVerified) {
    unavailable = "Correo sin verificar";
  }
  return { unavailable, canChangeEmail: !unavailable && user.accounts.length === 0 };
}
