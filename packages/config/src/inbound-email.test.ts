import assert from "node:assert/strict";
import { test } from "node:test";
import { getInboundEmailEnv, normalizeInboundEmailMailbox, resolveInboundEmailRoute, type InboundEmailRoute } from "./inbound-email";

const route: InboundEmailRoute = {
  address: "obra+compras@example.test",
  tenantId: "10000000-0000-4000-8000-000000000001",
  companyId: "20000000-0000-4000-8000-000000000002",
  actorUserId: "30000000-0000-4000-8000-000000000003",
};
const other = { ...route, address: "otra@example.test", companyId: "40000000-0000-4000-8000-000000000004" };
const local = {
  BLOQER_INBOUND_EMAIL_ENABLED: "true",
  BLOQER_INBOUND_EMAIL_API_KEY: "receiver-test",
  BLOQER_INBOUND_EMAIL_SIGNING_SECRET: "whsec_" + Buffer.from("synthetic fixture secret").toString("base64"),
  BLOQER_INBOUND_EMAIL_ROUTES: JSON.stringify([{ ...route, address: " Obra+Compras@Example.TEST " }, other]),
  APP_ENV: "test",
};

test("parses one canonical mailbox per company only after explicit configuration", () => {
  assert.deepEqual(getInboundEmailEnv(local)?.routes, [route, other]);
  assert.ok(getInboundEmailEnv({ ...local, BLOQER_INBOUND_EMAIL_SIGNING_SECRET: local.BLOQER_INBOUND_EMAIL_SIGNING_SECRET.replace(/=+$/, "") }));
  for (const override of [
    { BLOQER_INBOUND_EMAIL_ENABLED: undefined }, { BLOQER_INBOUND_EMAIL_ENABLED: "false" }, { BLOQER_INBOUND_EMAIL_ENABLED: "1" },
    { BLOQER_INBOUND_EMAIL_API_KEY: "" }, { BLOQER_INBOUND_EMAIL_API_KEY: "two tokens" },
    { BLOQER_INBOUND_EMAIL_SIGNING_SECRET: "fixture" }, { BLOQER_INBOUND_EMAIL_SIGNING_SECRET: "whsec_%%%" },
    { BLOQER_INBOUND_EMAIL_ROUTES: "{" },
  ]) assert.equal(getInboundEmailEnv({ ...local, ...override }), null);
  for (const routes of [
    [], {}, [route, { ...other, address: route.address.toUpperCase() }], [route, { ...route, address: "alias@example.test" }],
    [route, { ...other, address: "Nombre <otra@example.test>" }], [route, { ...other, tenantId: "tenant" }],
    [route, { ...other, companyId: "" }], [route, { ...other, actorUserId: "invalid" }],
    [route, { ...other, address: other.address + "\n" }], [route, { ...other, tenantId: "\t" + other.tenantId }],
  ]) assert.equal(getInboundEmailEnv({ ...local, BLOQER_INBOUND_EMAIL_ROUTES: JSON.stringify(routes) }), null);
});

test("normalizes the same recipient boundaries for the demo router and provider", () => {
  const maxLocal = "x".repeat(64);
  assert.equal(normalizeInboundEmailMailbox(`\"Compras, Demo\" <${maxLocal}@Example.TEST>`), `${maxLocal}@example.test`);
  assert.equal(normalizeInboundEmailMailbox("O'Connor+Demo@Example.Test"), "o'connor+demo@example.test");
  for (const invalid of [undefined, {}, `${maxLocal}x@example.test`, route.address + "\n", "a..b@example.test"]) {
    assert.equal(normalizeInboundEmailMailbox(invalid), null);
  }
});

test("blocks the production portal and its database including when used from a local or preview build", () => {
  for (const override of [
    { VERCEL_ENV: "production" }, { VERCEL_TARGET_ENV: "production" }, { APP_ENV: "production" },
    { VERCEL: "1" }, { APP_ENV: undefined, NODE_ENV: "production" },
    { AUTH_URL: "https://portal.bloqer.app/" }, { APP_URL: "https://PORTAL.BLOQER.APP./" },
    { DATABASE_URL: "postgresql://demo@ep-cold-mouse-appkpn84-pooler.c-7.us-east-1.aws.neon.tech/neondb" },
    { DIRECT_URL: "postgresql://demo@ep-cold-mouse-appkpn84.c-7.us-east-1.aws.neon.tech/neondb" },
    { DIRECT_URL: "invalid" },
  ]) assert.equal(getInboundEmailEnv({ ...local, ...override }), null);
  assert.ok(getInboundEmailEnv({ ...local, VERCEL: "1", VERCEL_ENV: "preview", NODE_ENV: "production" }));
});

test("a single configured To selects the company and copies can never add or replace a destination", () => {
  const routes = [route, other];
  const named = '"Demo Compras, Obra" <Obra+Compras@EXAMPLE.TEST>';
  assert.equal(resolveInboundEmailRoute(routes, { to: [named, "otra-persona@example.test"], cc: [route.address] }), route);
  assert.equal(resolveInboundEmailRoute(routes, { to: [named, route.address] }), route);
  for (const recipients of [
    { to: [route.address, other.address] }, { to: [named], cc: [other.address] },
    { to: [named], bcc: ["Empresa <otra@example.test>"] }, { to: [], bcc: [route.address] },
    { to: ["otro@example.test"], cc: [named] }, { to: ["obra@example.test"] },
    { to: [named], cc: [other.address + ", " + route.address] }, { to: [named + "\r\nTo: " + other.address] },
  ]) assert.equal(resolveInboundEmailRoute(routes, recipients), null);
});
