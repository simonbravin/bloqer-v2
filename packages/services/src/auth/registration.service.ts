import "server-only";

import { getPlatformSuperadminEmails } from "@bloqer/config";
import { prisma } from "@bloqer/database";
import { renderRegistrationNotice, sendEmail } from "@bloqer/email";

export type NewRegistration = {
  id: string;
  name: string | null;
  email: string;
  createdAt: Date;
};

/** Only called after a successful insert. Delivery failures must not prevent account verification. */
export async function notifyNewRegistration(user: NewRegistration, method: "google" | "credentials") {
  try {
    const allowedEmails = [...getPlatformSuperadminEmails()];
    const admins = await prisma.user.findMany({
      where: {
        status: "ACTIVE",
        emailVerified: { not: null },
        OR: [
          { platformAdmin: { is: { active: true } } },
          { email: { in: allowedEmails, mode: "insensitive" } },
        ],
      },
      select: { id: true, email: true },
    });
    if (!admins.length) {
      console.warn("No verified platform superadmin available for registration notice");
      return;
    }
    const notice = renderRegistrationNotice({
      email: user.email,
      name: user.name,
      createdAt: user.createdAt,
      method,
    });
    const recipients = new Map(admins.map(admin => [admin.email.trim().toLowerCase(), admin.id]));
    await Promise.all([...recipients].map(async ([to, adminId]) => {
      const result = await sendEmail({
        ...notice,
        to,
        idempotencyKey: `registration/${user.id}/${adminId}`,
      });
      if (!result.ok || result.provider === "disabled") {
        console.warn("Registration notice not confirmed", result.failureKind ?? result.provider);
      }
    }));
  } catch {
    console.warn("Could not deliver registration notice");
  }
}

/** The request-scoped Auth.js adapter has checked Google's claim for this exact email. */
export async function registerVerifiedGoogleUser(input: {
  email: string;
  emailVerified: Date;
  name: string | null;
  image: string | null;
}) {
  const user = await prisma.user.create({
    data: {
      email: input.email,
      emailVerified: input.emailVerified,
      name: input.name,
      image: input.image,
      status: "ACTIVE",
    },
    select: { id: true, email: true, emailVerified: true, name: true, image: true, createdAt: true },
  });
  await notifyNewRegistration(user, "google");
  return user;
}
