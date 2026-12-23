import "server-only";

import { isEmailPlatformSuperadminAllowlisted } from "@bloqer/config";
import { prisma, type Prisma } from "@bloqer/database";
import {
  accountEmailChangeSchema, confirmAccountEmailSchema, platformAccountRequestSchema,
} from "@bloqer/validators";
import { dispatchAuthEmail, dispatchPasswordReset, notifyCredentialChange } from "../auth/auth-delivery";
import { changePrefix, issueLockedAuthToken, lockAuthIdentity } from "../auth/auth-token-store";
import {
  AUTH_TOKEN_PURPOSE, PASSWORD_RESET_TTL_MS, authTokenIdentifier, hashAuthToken,
} from "../auth/credentials-token";
import { requireFreshLogin, type LoginProof } from "../auth/recent-login";
import { ServiceError } from "../types";
import { accessProfileSelect, getAccountAccessOptions } from "./platform-account-options";
import { createPlatformAuditLog } from "./platform-audit.service";
import { assertPlatformAccess, type PlatformServiceContext } from "./platform-auth.service";

type AccessContext = PlatformServiceContext & LoginProof;
type Target = ReturnType<typeof platformAccountRequestSchema.parse>;
const invalidLink = () => new ServiceError("CONFLICT",
  "Revisá la cuenta y el correo nuevo. El enlace puede haber vencido o haberse usado.");
const unavailable = () => new ServiceError("CONFLICT", "La dirección nueva no está disponible.");

async function checkTarget(tx: Prisma.TransactionClient, target: Target, actorUserId: string) {
  await assertPlatformAccess({ actorUserId }, tx);
  const member = await tx.userMembership.findFirst({
    where: {
      id: target.membershipId, tenantId: target.tenantId, userId: target.userId,
      status: "ACTIVE", tenant: { status: "ACTIVE" },
      user: { status: "ACTIVE", email: target.email, emailVerified: { not: null } },
    },
    select: { user: { select: { ...accessProfileSelect, passwordUpdatedAt: true } } },
  });
  if (!member) {
    throw new ServiceError("FORBIDDEN", "No se puede gestionar esta cuenta. Actualizá la lista y revisá su estado.");
  }
  const options = getAccountAccessOptions(member.user);
  if (options.unavailable) throw new ServiceError("FORBIDDEN", options.unavailable);
  if (target.operation === "change") {
    if (!options.canChangeEmail) {
      throw new ServiceError("CONFLICT", "La cuenta está vinculada a un proveedor externo. No se puede cambiar su correo desde acá.");
    }
    if (target.email === target.newEmail || isEmailPlatformSuperadminAllowlisted(target.newEmail) ||
        await tx.user.findFirst({ where: { email: { equals: target.newEmail, mode: "insensitive" } }, select: { id: true } })) {
      throw unavailable();
    }
  }
  return member.user.passwordUpdatedAt?.toISOString() ?? null;
}

export async function requestPlatformAccountAccess(input: unknown, ctx: AccessContext) {
  requireFreshLogin(ctx);
  const parsed = platformAccountRequestSchema.safeParse(input);
  if (!parsed.success) throw new ServiceError("VALIDATION", "Revisá los datos de la cuenta y el correo.");
  const target = parsed.data;
  const { actorUserId } = ctx;
  const issued = await prisma.$transaction(async tx => {
    await lockAuthIdentity(tx, target.email);
    const pwdAt = await checkTarget(tx, target, actorUserId);
    const prefix = changePrefix(target.userId);
    const isChange = target.operation === "change";
    const identifier = isChange
      ? prefix + JSON.stringify(accountEmailChangeSchema.parse({ ...target, actorUserId, pwdAt }))
      : authTokenIdentifier(AUTH_TOKEN_PURPOSE.PASSWORD_RESET, target.email);
    const link = await issueLockedAuthToken(tx, identifier, PASSWORD_RESET_TTL_MS, isChange ? prefix : undefined);
    if (!link) throw new ServiceError("CONFLICT", "Esperá 90 segundos entre envíos.");
    await createPlatformAuditLog({
      actorUserId, targetTenantId: target.tenantId, metadata: { userId: target.userId },
      action: isChange ? "platform.user.email_change_requested" : "platform.user.password_reset_requested",
    }, tx);
    return link;
  });

  // Dispatch only after commit. Neither the operator nor the audit log receives the link.
  const dispatch = target.operation === "change" ? await dispatchAuthEmail({
    toEmail: target.newEmail,
    subject: "Confirmá tu nuevo correo en Bloqer",
    title: "Cambio de correo de acceso",
    body: "Si pediste este cambio, ingresá con tu cuenta actual de Bloqer y confirmá esta dirección. El enlace vence en una hora. Si no lo pediste, ignoralo.",
    actionLabel: "Revisar cambio de correo",
    linkPath: "/confirmar-cambio-email",
    rawToken: issued.rawToken,
  }) : await dispatchPasswordReset(target.email, issued.rawToken);

  if (!dispatch.dispatched) {
    if (dispatch.failureKind === "unconfirmed") {
      throw new ServiceError("CONFLICT", "No se confirmó el envío. Pedile a la persona que revise el buzón antes de solicitar otro enlace.");
    }
    // Delete just this issuance, never a newer request sent during a slow response.
    await prisma.verificationToken.deleteMany({
      where: { identifier: issued.identifier, token: issued.token },
    });
    throw new ServiceError("CONFLICT", dispatch.skipReason
      ? "No se pudo enviar el enlace. Revisá la configuración de correo y la URL de la aplicación."
      : "El proveedor rechazó el envío. Revisá la dirección e intentá de nuevo.");
  }
  return { message: target.operation === "change"
    ? "Enviamos la verificación al correo nuevo. La dirección actual sigue vigente hasta que la persona confirme."
    : "Enviamos el enlace de restablecimiento al correo actual. Vence en una hora." };
}

export async function confirmAccountEmailChange(input: unknown, ctx: LoginProof & {
  userId: string; pwdAt: string | null;
}) {
  requireFreshLogin(ctx);
  const parsed = confirmAccountEmailSchema.safeParse(input);
  if (!parsed.success) throw invalidLink();
  const token = hashAuthToken(parsed.data.token);
  const prefix = changePrefix(ctx.userId);
  const change = await prisma.$transaction(async tx => {
    const row = await tx.verificationToken.findFirst({
      where: { token, identifier: { startsWith: prefix }, expires: { gt: new Date() } },
    });
    if (!row || !row.identifier.startsWith(prefix)) throw invalidLink();
    const data = accountEmailChangeSchema.safeParse(JSON.parse(row.identifier.slice(prefix.length)));
    if (!data.success || data.data.userId !== ctx.userId || data.data.pwdAt !== ctx.pwdAt ||
        data.data.newEmail !== parsed.data.newEmail) throw invalidLink();
    const request = data.data;
    const { email, newEmail, actorUserId, tenantId, userId } = request;
    // Serialize both identities in a stable order with password reset and verification.
    const addresses = [email, newEmail].sort();
    for (const address of addresses) await lockAuthIdentity(tx, address);
    const pwdAt = await checkTarget(tx, { ...request, operation: "change" }, actorUserId);
    if (request.pwdAt !== pwdAt) throw invalidLink();
    const used = await tx.verificationToken.deleteMany({
      where: { identifier: row.identifier, token, expires: { gt: new Date() } },
    });
    if (used.count !== 1) throw invalidLink();

    const now = new Date();
    const changed = await tx.user.updateMany({
      where: {
        id: userId, email, status: "ACTIVE", passwordUpdatedAt: pwdAt ? new Date(pwdAt) : null,
        accounts: { none: { provider: { not: "credentials" } } },
        platformAdmin: { isNot: { active: true } },
        memberships: { some: { id: request.membershipId, tenantId, status: "ACTIVE", tenant: { status: "ACTIVE" } } },
      },
      data: { email: newEmail, emailVerified: now, passwordUpdatedAt: now },
    });
    if (changed.count !== 1) throw invalidLink();
    await tx.verificationToken.deleteMany({ where: { identifier: { in: addresses.flatMap(address => [
      authTokenIdentifier(AUTH_TOKEN_PURPOSE.EMAIL_VERIFY, address),
      authTokenIdentifier(AUTH_TOKEN_PURPOSE.PASSWORD_RESET, address),
    ]) } } });
    await createPlatformAuditLog({
      actorUserId, action: "platform.user.email_changed", targetTenantId: tenantId,
      metadata: { userId, confirmedBy: ctx.userId, previousEmail: email, newEmail },
    }, tx);
    return { email, newEmail };
  }).catch((error: unknown) => {
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") throw unavailable();
    throw error;
  });
  await Promise.all([change.email, change.newEmail].map(to =>
    notifyCredentialChange(to, "Se cambió el correo de tu cuenta de Bloqer")));
}
