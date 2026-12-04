import { createRequire } from "node:module";
import { apiKey, mailbox, signingSecret } from "./intake-email.mjs";
import "./intake-storage-transport.cjs";

const app = new URL(process.env.AUTH_URL);
const database = new URL(process.env.DATABASE_URL);
if (process.env.CI !== "true" || app.hostname !== "127.0.0.1" || database.hostname !== "127.0.0.1" ||
    database.pathname !== "/bloqer_ci_pilot" || database.username !== "bloqer_ci") {
  throw new Error("La casilla sintética requiere la base descartable del piloto.");
}

// Resolve the generated client from its own workspace. Never use the app's dotenv file.
const requireDb = createRequire(new URL("../../../../packages/database/package.json", import.meta.url));
const { PrismaClient } = requireDb("@prisma/client");
const db = new PrismaClient({ datasourceUrl: database.href });
try {
  const company = await db.company.findFirstOrThrow({
    where: { id: "00000000-0000-4000-8000-000000000001", status: "ACTIVE", tenant: { slug: "demo" } }, select: { id: true, tenantId: true },
  });
  const actorEmail = "ingreso-por-correo-ci@example.invalid";
  const actor = await db.user.upsert({ where: { email: actorEmail }, update: {},
    create: { email: actorEmail, name: "Recepción documental de prueba", status: "ACTIVE" }, select: { id: true, status: true, passwordHash: true } });
  const membership = await db.userMembership.upsert({
    where: { userId_tenantId: { userId: actor.id, tenantId: company.tenantId } }, update: {},
    create: { userId: actor.id, companyId: company.id, tenantId: company.tenantId, roles: ["FINANCE"], status: "ACTIVE" },
    select: { companyId: true, status: true, roles: true },
  });
  if (actor.status !== "ACTIVE" || actor.passwordHash !== null || membership.status !== "ACTIVE" || membership.companyId !== company.id ||
      membership.roles.length !== 1 || membership.roles[0] !== "FINANCE") {
    throw new Error("La identidad técnica de la demo debe ser exclusiva de Finanzas en la empresa sintética.");
  }
  process.env.BLOQER_INBOUND_EMAIL_ENABLED = "true";
  process.env.BLOQER_INBOUND_EMAIL_API_KEY = apiKey;
  process.env.BLOQER_INBOUND_EMAIL_SIGNING_SECRET = signingSecret;
  process.env.BLOQER_INBOUND_EMAIL_ROUTES = JSON.stringify([{ address: mailbox, companyId: company.id, tenantId: company.tenantId, actorUserId: actor.id }]);
} finally {
  await db.$disconnect();
}
