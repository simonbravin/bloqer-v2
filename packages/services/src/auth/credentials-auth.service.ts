import "server-only";

import { compare, hash } from "bcryptjs";
import { prisma, type UserStatus } from "@bloqer/database";
import {
  loginWithEmailPasswordSchema,
  registerWithEmailPasswordSchema,
  requestPasswordResetSchema,
  resendVerificationEmailSchema,
  resetPasswordWithTokenSchema,
  verifyEmailTokenSchema,
  type LoginWithEmailPasswordInput,
  type RegisterWithEmailPasswordInput,
  type RequestPasswordResetInput,
  type ResendVerificationEmailInput,
  type ResetPasswordWithTokenInput,
  type VerifyEmailTokenInput,
} from "@bloqer/validators";
import { normalizeInvitationEmail } from "../tenant-settings/tenant-invitation-shared";
import { dispatchAuthEmail, dispatchPasswordReset, notifyCredentialChange, type CredentialsEmailDispatch } from "./auth-delivery";
import { changePrefix, issueLockedAuthToken, lockAuthIdentity } from "./auth-token-store";
import {
  AUTH_TOKEN_PURPOSE,
  EMAIL_VERIFY_TTL_MS,
  PASSWORD_RESET_TTL_MS,
  authTokenIdentifier,
  hashAuthToken,
} from "./credentials-token";
import { notifyNewRegistration, type NewRegistration } from "./registration.service";

const BCRYPT_COST = 12;

/** Precomputed bcrypt of a fixed dummy string — keeps compare timing similar when user/hash missing. */
const DUMMY_PASSWORD_HASH =
  "$2b$12$fO0w/DPEueq0qtxYELSrzumszzvPtu6RYLCR1f117dpgOLgoS4I6W";

const GENERIC_REGISTER_OK =
  "Si el email es válido, te enviamos un enlace para confirmar tu cuenta.";
const GENERIC_RESET_OK =
  "Si el email es válido, te enviamos un enlace para restablecer la contraseña.";
const GENERIC_VERIFY_FAIL = "El enlace no es válido o expiró.";

export type { CredentialsEmailDispatch } from "./auth-delivery";

export type RegisterWithEmailPasswordResult =
  | {
      ok: true;
      message: string;
      dispatch: CredentialsEmailDispatch;
      /** Echo email for resend UI after success (never reveals whether account existed). */
      email: string;
    }
  | { ok: false; error: string };

export type AuthenticateWithPasswordResult =
  | {
      ok: true;
      user: {
        id: string;
        email: string;
        name: string | null;
        image: string | null;
        passwordUpdatedAt: Date | null;
      };
    }
  | { ok: false; reason: "invalid_credentials" | "unverified" | "inactive" };

async function hashPassword(password: string): Promise<string> {
  return hash(password, BCRYPT_COST);
}

async function sendEmailVerifyDispatch(emailNorm: string): Promise<CredentialsEmailDispatch> {
  const issued = await prisma.$transaction(async tx => {
    await lockAuthIdentity(tx, emailNorm);
    return issueLockedAuthToken(tx, authTokenIdentifier(AUTH_TOKEN_PURPOSE.EMAIL_VERIFY, emailNorm), EMAIL_VERIFY_TTL_MS);
  });
  if (!issued) return { dispatched: false, flashLink: null };

  return dispatchAuthEmail({
    toEmail: emailNorm,
    subject: "Confirmá tu cuenta en Bloqer",
    title: "Confirmá tu email",
    body: "Para activar tu cuenta en Bloqer, abrí el enlace y tocá el botón «Confirmar mi email» en la página.",
    actionLabel: "Abrir confirmación",
    linkPath: "/verificar-email",
    rawToken: issued.rawToken,
  });
}

export async function registerWithEmailPassword(
  input: RegisterWithEmailPasswordInput,
): Promise<RegisterWithEmailPasswordResult> {
  const parsed = registerWithEmailPasswordSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Datos inválidos.",
    };
  }

  const emailNorm = normalizeInvitationEmail(parsed.data.email);
  const existing = await prisma.user.findUnique({
    where: { email: emailNorm },
    select: { id: true, emailVerified: true, passwordHash: true },
  });

  if (existing) {
    // Unverified credentials stub: re-send verify (same generic message). Do not overwrite password.
    let dispatch: CredentialsEmailDispatch = { dispatched: false, flashLink: null };
    if (!existing.emailVerified && existing.passwordHash) {
      dispatch = await sendEmailVerifyDispatch(emailNorm);
    }
    return {
      ok: true,
      message: GENERIC_REGISTER_OK,
      dispatch,
      email: emailNorm,
    };
  }

  const passwordHash = await hashPassword(parsed.data.password);
  let registration: NewRegistration;
  try {
    registration = await prisma.user.create({
      data: {
        email: emailNorm,
        name: parsed.data.name ?? null,
        passwordHash,
        status: "INVITED",
        emailVerified: null,
      },
      select: { id: true, email: true, name: true, createdAt: true },
    });
  } catch (e) {
    const code = typeof e === "object" && e && "code" in e ? String((e as { code: unknown }).code) : "";
    if (code === "P2002") {
      return {
        ok: true,
        message: GENERIC_REGISTER_OK,
        dispatch: { dispatched: false, flashLink: null },
        email: emailNorm,
      };
    }
    throw e;
  }

  // Give the customer's confirmation priority over the admin notices at the provider.
  try {
    const dispatch = await sendEmailVerifyDispatch(emailNorm);
    return { ok: true, message: GENERIC_REGISTER_OK, dispatch, email: emailNorm };
  } finally {
    await notifyNewRegistration(registration, "credentials");
  }
}

export async function resendVerificationEmail(
  input: ResendVerificationEmailInput,
): Promise<{ ok: true; message: string; dispatch: CredentialsEmailDispatch; email: string }> {
  const parsed = resendVerificationEmailSchema.safeParse(input);
  const message = GENERIC_REGISTER_OK;
  if (!parsed.success) {
    return {
      ok: true,
      message,
      dispatch: { dispatched: false, flashLink: null },
      email: "",
    };
  }

  const emailNorm = normalizeInvitationEmail(parsed.data.email);
  const user = await prisma.user.findUnique({
    where: { email: emailNorm },
    select: { id: true, emailVerified: true, passwordHash: true },
  });

  if (!user || user.emailVerified || !user.passwordHash) {
    return {
      ok: true,
      message,
      dispatch: { dispatched: false, flashLink: null },
      email: emailNorm,
    };
  }

  const dispatch = await sendEmailVerifyDispatch(emailNorm);
  return { ok: true, message, dispatch, email: emailNorm };
}

export async function verifyEmailWithToken(
  input: VerifyEmailTokenInput,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = verifyEmailTokenSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: GENERIC_VERIFY_FAIL };

  const tokenHash = hashAuthToken(parsed.data.token);
  const prefix = `${AUTH_TOKEN_PURPOSE.EMAIL_VERIFY}:`;

  return prisma.$transaction(async (tx) => {
    const row = await tx.verificationToken.findFirst({
      where: {
        token: tokenHash,
        expires: { gt: new Date() },
        identifier: { startsWith: prefix },
      },
    });
    if (!row) return { ok: false as const, error: GENERIC_VERIFY_FAIL };

    const emailNorm = row.identifier.slice(prefix.length);
    if (!emailNorm.includes("@")) return { ok: false as const, error: GENERIC_VERIFY_FAIL };

    await lockAuthIdentity(tx, emailNorm);
    const user = await tx.user.findUnique({
      where: { email: emailNorm },
      select: { id: true, emailVerified: true, status: true },
    });
    if (!user || user.status === "SUSPENDED" || user.status === "INACTIVE") {
      await tx.verificationToken.deleteMany({
        where: { identifier: row.identifier, token: tokenHash },
      });
      return { ok: false as const, error: GENERIC_VERIFY_FAIL };
    }

    const deleted = await tx.verificationToken.deleteMany({
      where: { identifier: row.identifier, token: tokenHash, expires: { gt: new Date() } },
    });
    if (deleted.count === 0) return { ok: false as const, error: GENERIC_VERIFY_FAIL };

    const updated = await tx.user.updateMany({
      where: { id: user.id, status: { in: ["ACTIVE", "INVITED"] } },
      data: {
        emailVerified: user.emailVerified ?? new Date(),
        status: "ACTIVE",
      },
    });
    // The status predicate is rechecked by PostgreSQL after a concurrent update.
    // A token must never reactivate an account suspended after the initial read.
    return updated.count === 1
      ? { ok: true as const }
      : { ok: false as const, error: GENERIC_VERIFY_FAIL };
  });
}

export async function authenticateWithPassword(
  input: LoginWithEmailPasswordInput,
): Promise<AuthenticateWithPasswordResult> {
  const parsed = loginWithEmailPasswordSchema.safeParse(input);
  if (!parsed.success) return { ok: false, reason: "invalid_credentials" };

  const emailNorm = normalizeInvitationEmail(parsed.data.email);
  const user = await prisma.user.findUnique({
    where: { email: emailNorm },
    select: {
      id: true,
      email: true,
      name: true,
      image: true,
      passwordHash: true,
      emailVerified: true,
      status: true,
      passwordUpdatedAt: true,
    },
  });

  const hashToCompare = user?.passwordHash ?? DUMMY_PASSWORD_HASH;
  const passwordOk = await compare(parsed.data.password, hashToCompare);

  if (!user || !user.passwordHash || !passwordOk) {
    return { ok: false, reason: "invalid_credentials" };
  }
  if (!user.emailVerified) {
    return { ok: false, reason: "unverified" };
  }
  if (user.status !== "ACTIVE") {
    return { ok: false, reason: "inactive" };
  }

  return {
    ok: true,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      image: user.image,
      passwordUpdatedAt: user.passwordUpdatedAt,
    },
  };
}

export async function requestPasswordReset(
  input: RequestPasswordResetInput,
): Promise<{ ok: true; message: string; dispatch: CredentialsEmailDispatch }> {
  const parsed = requestPasswordResetSchema.safeParse(input);
  const message = GENERIC_RESET_OK;
  if (!parsed.success) {
    return { ok: true, message, dispatch: { dispatched: false, flashLink: null } };
  }

  const emailNorm = normalizeInvitationEmail(parsed.data.email);
  const issued = await prisma.$transaction(async tx => {
    await lockAuthIdentity(tx, emailNorm);
    const user = await tx.user.findUnique({ where: { email: emailNorm }, select: { status: true } });
    if (!user || user.status === "SUSPENDED" || user.status === "INACTIVE") return null;
    return issueLockedAuthToken(tx, authTokenIdentifier(AUTH_TOKEN_PURPOSE.PASSWORD_RESET, emailNorm), PASSWORD_RESET_TTL_MS);
  });
  // Keep the same public response for unknown, disabled and rate-limited accounts.
  const dispatch = issued ? await dispatchPasswordReset(emailNorm, issued.rawToken)
    : { dispatched: false, flashLink: null };
  return { ok: true, message, dispatch };
}

export async function resetPasswordWithToken(
  input: ResetPasswordWithTokenInput,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = resetPasswordWithTokenSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  const tokenHash = hashAuthToken(parsed.data.token);
  const prefix = `${AUTH_TOKEN_PURPOSE.PASSWORD_RESET}:`;
  const passwordHash = await hashPassword(parsed.data.password);
  const now = new Date();

  const result = await prisma.$transaction(async (tx) => {
    const row = await tx.verificationToken.findFirst({
      where: {
        token: tokenHash,
        expires: { gt: new Date() },
        identifier: { startsWith: prefix },
      },
    });
    if (!row) return { ok: false as const, error: GENERIC_VERIFY_FAIL };

    const emailNorm = row.identifier.slice(prefix.length);
    if (!emailNorm.includes("@")) return { ok: false as const, error: GENERIC_VERIFY_FAIL };

    await lockAuthIdentity(tx, emailNorm);
    const user = await tx.user.findUnique({
      where: { email: emailNorm },
      select: { id: true, status: true },
    });
    // Never reactivate disabled accounts via password reset.
    if (!user || user.status === "SUSPENDED" || user.status === "INACTIVE") {
      await tx.verificationToken.deleteMany({
        where: { identifier: row.identifier, token: tokenHash },
      });
      return { ok: false as const, error: GENERIC_VERIFY_FAIL };
    }

    const deleted = await tx.verificationToken.deleteMany({
      where: { identifier: row.identifier, token: tokenHash, expires: { gt: new Date() } },
    });
    if (deleted.count === 0) return { ok: false as const, error: GENERIC_VERIFY_FAIL };

    const updated = await tx.user.updateMany({
      where: { id: user.id, status: { in: ["ACTIVE", "INVITED"] } },
      data: {
        passwordHash,
        passwordUpdatedAt: now,
        emailVerified: now,
        status: "ACTIVE",
      },
    });
    if (updated.count !== 1) return { ok: false as const, error: GENERIC_VERIFY_FAIL };

    await tx.verificationToken.deleteMany({
      where: {
        identifier: {
          in: [
            authTokenIdentifier(AUTH_TOKEN_PURPOSE.EMAIL_VERIFY, emailNorm),
            authTokenIdentifier(AUTH_TOKEN_PURPOSE.PASSWORD_RESET, emailNorm),
          ],
        },
      },
    });

    await tx.verificationToken.deleteMany({
      where: { identifier: { startsWith: changePrefix(user.id) } },
    });
    return { ok: true as const, emailNorm };
  });

  if (!result.ok) return result;
  await notifyCredentialChange(result.emailNorm, "Se cambió tu contraseña de Bloqer");
  return { ok: true };
}

/**
 * Google sign-in path: if an unverified credentials stub exists for the same email,
 * activate it so Prisma unique email does not block OAuth account linking.
 * Clears any attacker-chosen passwordHash on takeover.
 */
export async function takeoverUnverifiedCredentialsStub(params: {
  email: string;
  name?: string | null;
  image?: string | null;
}): Promise<{ userId: string; tookOver: boolean } | null> {
  const emailNorm = normalizeInvitationEmail(params.email);
  if (!emailNorm) return null;

  const user =
    (await prisma.user.findUnique({
      where: { email: emailNorm },
      select: {
        id: true,
        email: true,
        emailVerified: true,
        status: true,
        accounts: { select: { provider: true } },
      },
    })) ??
    (await prisma.user.findFirst({
      where: { email: { equals: emailNorm, mode: "insensitive" } },
      select: {
        id: true,
        email: true,
        emailVerified: true,
        status: true,
        accounts: { select: { provider: true } },
      },
    }));

  if (!user) return null;

  // Never revive a disabled account via Google linking / takeover.
  if (user.status === "SUSPENDED" || user.status === "INACTIVE") {
    return { userId: user.id, tookOver: false };
  }

  const hasOAuth = user.accounts.some((a) => a.provider !== "credentials");
  if (user.emailVerified || hasOAuth) {
    if (user.email !== emailNorm) {
      try {
        await prisma.user.update({
          where: { id: user.id },
          data: { email: emailNorm },
        });
      } catch {
        // Unique conflict on heal — leave as-is; login still works via account link.
      }
    }
    return { userId: user.id, tookOver: false };
  }

  return prisma.$transaction(async (tx) => {
    await lockAuthIdentity(tx, emailNorm);
    const now = new Date();
    const updated = await tx.user.updateMany({
      where: {
        id: user.id,
        email: user.email,
        emailVerified: null,
        status: { in: ["ACTIVE", "INVITED"] },
        accounts: { none: { provider: { not: "credentials" } } },
      },
      data: {
        email: emailNorm,
        emailVerified: now,
        status: "ACTIVE",
        // Prevent attacker who created the stub from keeping a known password after Google proves ownership.
        passwordHash: null,
        passwordUpdatedAt: now,
        name: params.name ?? undefined,
        image: params.image ?? undefined,
      },
    });
    if (updated.count !== 1) return { userId: user.id, tookOver: false };

    await tx.verificationToken.deleteMany({
      where: { identifier: authTokenIdentifier(AUTH_TOKEN_PURPOSE.EMAIL_VERIFY, emailNorm) },
    });
    return { userId: user.id, tookOver: true };
  });
}

export type UserAuthGate = {
  passwordUpdatedAt: Date | null;
  emailVerified: Date | null;
  status: UserStatus;
  email: string;
  name: string | null;
};

/** Read the password epoch, verification and status together for every private session. */
export async function getUserAuthGate(userId: string): Promise<UserAuthGate | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { passwordUpdatedAt: true, emailVerified: true, status: true, email: true, name: true },
  });
  return user ?? null;
}

export function isLoginEligibleStatus(status: UserAuthGate["status"]): boolean {
  return status === "ACTIVE";
}

export async function getUserPasswordUpdatedAt(userId: string): Promise<Date | null> {
  const gate = await getUserAuthGate(userId);
  return gate?.passwordUpdatedAt ?? null;
}

export { GENERIC_REGISTER_OK, GENERIC_RESET_OK, GENERIC_VERIFY_FAIL };
