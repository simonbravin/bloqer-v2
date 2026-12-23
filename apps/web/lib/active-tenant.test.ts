import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { ArrowRight } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import * as React from "react";
import type { ReactNode } from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { isUuid } from "@bloqer/utils";
import { Button } from "@/components/ui/button";
import * as card from "@/components/ui/card";
import * as callbackUrls from "./auth-callback-url";
import * as emailChangeCookie from "./email-change-cookie";
import * as invitationAuth from "./invitation-auth";
import { LAST_PROJECT_COOKIE } from "./last-project-cookie";
import { cn } from "./utils";

type TenantCookieModule = {
  ACTIVE_TENANT_COOKIE: string;
  setActiveTenantCookie: (id: string) => Promise<void>;
  clearActiveTenantCookie: () => Promise<void>;
};

function loadModule<T>(filename: string, dependencies: Record<string, unknown>, globals: Record<string, unknown> = {}): T {
  const compiled = ts.transpileModule(readFileSync(new URL(filename, import.meta.url), "utf8"), {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  runInNewContext(compiled, {
    ...globals,
    exports,
    process: { env: { NODE_ENV: "test" } },
    require: (name: string) => {
      assert.ok(Object.hasOwn(dependencies, name), `Unmocked dependency: ${name}`);
      return dependencies[name];
    },
  });
  return exports as T;
}

function sessionPreferences(activeTenantId?: string) {
  const values = new Map<string, string>([[LAST_PROJECT_COOKIE, "project-from-previous-tenant"]]);
  if (activeTenantId) values.set("bloqer_active_tenant_id", activeTenantId);
  const cookieStore = {
    get: (name: string) => values.has(name) ? { value: values.get(name) } : undefined,
    set: (name: string, value: string) => { values.set(name, value); },
    delete: ({ name }: { name: string }) => { values.delete(name); },
  };
  const tenantCookies = loadModule<TenantCookieModule>("./active-tenant.ts", {
    "next/headers": { cookies: async () => cookieStore },
    "@bloqer/utils": { isUuid },
    "./last-project-cookie": { LAST_PROJECT_COOKIE },
  });
  return { tenantCookies, values };
}

const tenantA = "11111111-1111-4111-8111-111111111111";
const tenantB = "22222222-2222-4222-8222-222222222222";

test("tenant changes and newly accepted organizations discard the prior project preference", async () => {
  for (const previous of [tenantA, undefined]) {
    const { tenantCookies, values } = sessionPreferences(previous);
    await tenantCookies.setActiveTenantCookie(tenantB);
    assert.equal(values.get(tenantCookies.ACTIVE_TENANT_COOKIE), tenantB);
    assert.equal(values.has(LAST_PROJECT_COOKIE), false);
  }
});

test("refreshing the active organization preserves the project, and invalid tenant input changes nothing", async () => {
  const { tenantCookies, values } = sessionPreferences(tenantA);
  await tenantCookies.setActiveTenantCookie(tenantA);
  assert.equal(values.has(LAST_PROJECT_COOKIE), true);
  await tenantCookies.setActiveTenantCookie("invalid");
  assert.equal(values.get(tenantCookies.ACTIVE_TENANT_COOKIE), tenantA);
  assert.equal(values.has(LAST_PROJECT_COOKIE), true);
});

test("the sign-out action clears both organization and project preferences plus invitation state", async () => {
  const { tenantCookies, values } = sessionPreferences(tenantA);
  let clearedInvite = false;
  const actions = loadModule<{ clearActiveTenantCookieAction: () => Promise<void> }>("./auth-session-actions.ts", {
    "@/lib/active-tenant": tenantCookies,
    "@/lib/invitation-accept-token": { clearInviteAcceptToken: async () => { clearedInvite = true; } },
  });
  await actions.clearActiveTenantCookieAction();
  assert.equal(values.has(tenantCookies.ACTIVE_TENANT_COOKIE), false);
  assert.equal(values.has(LAST_PROJECT_COOKIE), false);
  assert.equal(clearedInvite, true);
});

test("T38 signs out before opening the same-origin login even if clearing preferences fails", async () => {
  for (const fail of [false, true]) {
    const calls: string[] = [];
    const { signOutOfWorkspace } = loadModule<{ signOutOfWorkspace: (callbackUrl?: string) => Promise<void> }>("./sign-out-of-workspace.ts", {
      sonner: { toast: { error: () => assert.fail("Unexpected sign-out failure") } },
      "./jobsite-draft-session": { endJobsiteDraftSession: () => calls.push("close") },
      "./auth-session-actions": { clearActiveTenantCookieAction: async () => {
        calls.push("clear");
        if (fail) throw new Error("unavailable");
      } },
      "next-auth/react": { signOut: async (options: { redirect: boolean }) => {
        assert.equal(options.redirect, false);
        calls.push("signOut");
        return { url: "http://localhost:3187/login" };
      } },
    }, { window: { location: { replace: (target: string) => calls.push(target) } } });
    await signOutOfWorkspace();
    assert.deepEqual(calls, ["close", "clear", "signOut", "/login?signOut=1"]);
    calls.length = 0;
    await signOutOfWorkspace(emailChangeCookie.EMAIL_CHANGE_PATH);
    assert.deepEqual(calls, ["close", "clear", "signOut", "/login?signOut=1&callbackUrl=%2Fconfirmar-cambio-email"]);
  }
});

test("a sign-out request failure notifies the user without claiming success", async () => {
  const errors: string[] = [];
  const { signOutOfWorkspace } = loadModule<{ signOutOfWorkspace: () => Promise<void> }>("./sign-out-of-workspace.ts", {
    sonner: { toast: { error: (message: string) => errors.push(message) } },
    "./jobsite-draft-session": { endJobsiteDraftSession() {} },
    "./auth-session-actions": { clearActiveTenantCookieAction: async () => {} },
    "next-auth/react": { signOut: async () => { throw new Error("offline"); } },
  });
  await signOutOfWorkspace();
  assert.match(errors[0] ?? "", /cierre de sesión/);
});

function jsx(type: string, props: unknown) { return { type, props }; }

test("dashboard goes straight to the platform console only for superadmins without a workspace", async () => {
  let userId: string | null = "platform";
  let tenantCtx: { tenantId: string } | null = null;
  let viewportReads = 0;
  const { default: dashboard } = loadModule<{ default: () => Promise<unknown> }>("../app/(app)/dashboard/page.tsx", {
    "react/jsx-runtime": { jsx, jsxs: jsx },
    react: { Suspense: "suspense" },
    "next/navigation": { redirect: (path: string) => { throw new Error(path); } },
    "next/headers": { cookies: async () => { viewportReads++; return { get: () => undefined }; } },
    "@bloqer/services": { isPlatformSuperadmin: async (id: string) => id === "platform" },
    "@/lib/auth": { getCurrentUser: async () => userId ? { session: { user: { id: userId } }, tenantCtx } : null },
    "@/lib/viewport-hint-cookie": { parseViewportHint: () => null },
    "@/features/field/components/field-home-loader": { FieldHomeLoader: "field-home" },
    "@/features/dashboard": {}, "@/lib/tenant-service-context": {}, "@/lib/format": {}, "@/components/layout/page-shell": {},
  });
  await assert.rejects(dashboard(), { message: "/platform" });
  userId = "customer";
  await assert.rejects(dashboard(), { message: "/onboarding" });
  userId = null;
  await assert.rejects(dashboard(), { message: "/login" });
  assert.equal(viewportReads, 0);
  tenantCtx = { tenantId: "workspace" };
  for (userId of ["platform", "customer"]) {
    assert.match(JSON.stringify(await dashboard()), /field-home/);
  }
});

test("platform only offers the dashboard when the operator can return to a workspace", async () => {
  let isAdmin = true;
  let workspace: "available" | "absent" | "unavailable" = "absent";
  const { default: layout } = loadModule<{
    default: (props: { children: null }) => Promise<{ props: { showAppLink: boolean } }>;
  }>("../app/(platform)/layout.tsx", {
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "next/navigation": { redirect: (path: string) => { throw new Error(path); } },
    "@bloqer/services": { isPlatformSuperadmin: async () => isAdmin },
    "@/lib/auth": { getSession: async () => ({ user: { id: "operator" } }) },
    "@/lib/tenant": { resolveTenantContext: async () => {
      if (workspace === "unavailable") throw new Error("Unavailable");
      return workspace === "available" ? { tenantId: "workspace" } : null;
    } },
    "@/components/layout/platform-shell": { PlatformShell: "shell" },
  });
  const render = () => layout({ children: null });
  assert.equal((await render()).props.showAppLink, false);
  workspace = "available";
  assert.equal((await render()).props.showAppLink, true);
  workspace = "unavailable";
  assert.equal((await render()).props.showAppLink, false);
  isAdmin = false;
  await assert.rejects(render(), { message: "/dashboard" });
});

test("login never sends an account switch error or incomplete logout back to the previous dashboard", async () => {
  let signedIn = true;
  const { default: page } = loadModule<{
    default: (props: { searchParams: Promise<Record<string, string>> }) => Promise<unknown>;
  }>("../app/(auth)/login/page.tsx", {
    "react/jsx-runtime": { jsx, jsxs: jsx },
    react: { Suspense: "suspense" },
    "next/navigation": { redirect: (target: string) => { throw new Error(target); } },
    "@/features/auth/components/login-form": { LoginForm: "login", PreviousSession: "previous" },
    "@/features/auth/components/auth-card": { AuthCard: "card" },
    "@/features/auth/components/auth-alert": { AuthAlert: "alert" },
    "@/lib/auth": { getSession: async () => signedIn ? { user: { id: "a", email: "a@example.com" } } : null },
    "@/lib/auth-callback-url": callbackUrls,
    "@/lib/email-change-cookie": emailChangeCookie,
  });
  const render = (params: Record<string, string>) => page({ searchParams: Promise.resolve(params) });
  for (const error of ["PreviousSession", "GoogleAccountMismatch", "OAuthAccountNotLinked", "OAuthCallbackError"]) {
    const result = JSON.stringify(await render({ error, callbackUrl: "/dashboard" }));
    assert.match(result, /"type":"previous"/);
    assert.match(result, /a@example.com/);
  }
  assert.match(JSON.stringify(await render({ signOut: "1" })), /"type":"previous"/);
  const callbackUrl = emailChangeCookie.EMAIL_CHANGE_PATH;
  assert.match(JSON.stringify(await render({ signOut: "1", callbackUrl })), /"callbackUrl":"\/confirmar-cambio-email"/);
  await assert.rejects(render({ callbackUrl: "/proyectos" }), /proyectos/);
  signedIn = false;
  assert.match(JSON.stringify(await render({ error: "PreviousSession" })), /"type":"previous"/);
  assert.match(JSON.stringify(await render({ signOut: "1" })), /"type":"login"/);
  const change = JSON.stringify(await render({ callbackUrl }));
  assert.match(change, /"confirmingEmail":true/);
  assert.doesNotMatch(change, /Google/);
  assert.match(JSON.stringify(await render({})), /"confirmingEmail":false/);
});

test("email correction offers credentials only, while regular login keeps Google and registration", () => {
  const { LoginForm } = loadModule<typeof import("../features/auth/components/login-form")>(
    "../features/auth/components/login-form.tsx", {
      react: React, "react/jsx-runtime": jsxRuntime, "@uidotdev/usehooks": { useIsClient: () => true },
      "next-auth/react": {}, "next/navigation": { useSearchParams: () => new URLSearchParams() },
      "next/link": { default: "a" }, "@/lib/jobsite-draft-session": {}, "@/lib/sign-out-of-workspace": {},
      "@/lib/invitation-auth": invitationAuth, "@/lib/auth-callback-url": callbackUrls,
      "@/features/auth/components/auth-alert": { AuthAlert: "p" },
      "@/features/auth/components/google-icon": { GoogleIcon: "i" },
      "@/features/auth/components/password-field": { PasswordField: "input" },
      "@/components/ui/input": { Input: "input" }, "@/components/ui/label": { Label: "label" },
      "@/components/ui/button": { Button: "button" },
    },
  );
  const render = (confirmingEmail: boolean) => renderToStaticMarkup(React.createElement(LoginForm, { confirmingEmail }));
  assert.match(render(true), /name="password"/);
  assert.doesNotMatch(render(true), /Google|Registrate/);
  assert.match(render(false), /Continuar con Google.*Registrate/);
});

test("platform requests use the current operator and reject expired or switched sessions", async () => {
  let operator: string | null = "admin";
  const calls: string[] = [];
  const { requestAccountAccessAction } = loadModule<typeof import("../app/(platform)/platform-account-actions")>(
    "../app/(platform)/platform-account-actions.ts", {
      "@/lib/auth": { getSession: async () => operator ? { user: { id: operator } } : null },
      "@bloqer/services": {
        ServiceError: Error,
        requestPlatformAccountAccess: async (input: { operation: string }, ctx: { actorUserId: string }) => {
          calls.push(ctx.actorUserId + "/" + input.operation);
          return { message: "ok" };
        },
      },
    },
  );
  const target = { tenantId: "tenant", membershipId: "member", userId: "holder", email: "old@example.org", operatorId: "admin" };
  const form = new FormData();
  form.set("operation", "change");
  form.set("newEmail", "new@example.org");
  assert.equal((await requestAccountAccessAction(target, {}, form)).message, "ok");
  for (const nextOperator of [null, "other"]) {
    operator = nextOperator;
    assert.ok((await requestAccountAccessAction(target, {}, form)).error);
  }
  assert.deepEqual(calls, ["admin/change"]);
});

test("confirmation asks for a fresh login without reporting an expired link or clearing its cookie", async () => {
  class ServiceError extends Error { constructor(readonly code: string) { super(code); } }
  let code = "UNAUTHORIZED";
  let submitted!: (data: FormData) => Promise<void>;
  function capture(type: string, props: { action?: typeof submitted }) {
    if (type === "form" && props.action) submitted = props.action;
    return jsx(type, props);
  }
  const { default: page } = loadModule<typeof import("../app/(auth)/confirmar-cambio-email/page")>(
    "../app/(auth)/confirmar-cambio-email/page.tsx", {
      "react/jsx-runtime": { jsx: capture, jsxs: capture },
      "next/headers": { cookies: async () => ({
        has: () => true, get: () => ({ value: "test-only" }), set: () => assert.fail("cookie cleared"),
      }) },
      "next/navigation": { redirect: (target: string) => { throw new Error(target); } },
      "@bloqer/services": {
        ServiceError, freshLogin: () => true, confirmAccountEmailChange: async () => { throw new ServiceError(code); },
      },
      "@/lib/auth": { getSession: async () => ({ user: { id: "holder" } }) },
      "@/lib/email-change-cookie": emailChangeCookie,
      "@/components/ui/button": {}, "@/components/ui/input": {}, "@/components/ui/label": {},
      "@/features/auth/components/auth-card": {}, "@/features/auth/components/auth-alert": {},
      "@/features/auth/components/login-form": {}, "@/features/auth/components/reauthenticate": {},
    },
  );
  await page({ searchParams: Promise.resolve({}) });
  await assert.rejects(submitted(new FormData()), { message: emailChangeCookie.EMAIL_CHANGE_PATH });
  code = "CONFLICT";
  await assert.rejects(submitted(new FormData()), { message: emailChangeCookie.EMAIL_CHANGE_PATH + "?error=invalid" });
});

test("the private shell closes for a different actor or explicit logout, not a transient offline reading", () => {
  let closed = false;
  let actor: string | null = "a";
  let notify!: (event: { data: string }) => void;
  let cleanup!: () => void;
  let released = false;
  class Channel {
    set onmessage(handler: typeof notify) { notify = handler; }
    close() { released = true; }
  }
  const brand = loadModule("../components/brand/bloqer-logo.tsx", {
    "react/jsx-runtime": jsxRuntime,
    "next/image": { default: Image },
    "@/lib/utils": { cn },
  });
  const authCard = loadModule("../features/auth/components/auth-card.tsx", {
    "react/jsx-runtime": jsxRuntime,
    "next/link": { default: Link },
    "@/components/brand/bloqer-logo": brand,
    "@/components/ui/card": card,
    "@/lib/utils": { cn },
  });
  const { WorkspaceSession } = loadModule<{
    WorkspaceSession: (props: { userId: string; children: string }) => ReactNode;
  }>("../components/layout/workspace-session.tsx", {
    "react/jsx-runtime": jsxRuntime,
    "lucide-react": { ArrowRight },
    "@/components/ui/button": { Button },
    "@/features/auth/components/auth-card": authCard,
    react: {
      useState: () => [closed, (value: boolean) => { closed = value; }],
      useEffect: (setup: () => () => void) => { cleanup = setup(); },
    },
    "next-auth/react": { useSession: () => ({ data: actor ? { user: { id: actor } } : null }) },
    "@/lib/jobsite-draft-session": { jobsiteLogoutChannel: "test" },
  }, { BroadcastChannel: Channel });
  const render = () => WorkspaceSession({ userId: "a", children: "private" });
  function assertSessionNotice() {
    const notice = renderToStaticMarkup(render());
    assert.doesNotMatch(notice, /private/);
    assert.match(notice, /alt="Bloqer"/);
    assert.match(notice, /role="alert".*Cambió la sesión/);
    assert.equal(notice.match(/<a\b/g)?.length, 1);
    assert.match(notice, /<a [^>]*href="\/login\?signOut=1"[^>]*>Revisar la sesión/);
  }
  assert.equal(render(), "private");
  actor = null;
  assert.equal(render(), "private");
  actor = "b";
  assertSessionNotice();
  actor = null;
  assertSessionNotice();
  closed = false;
  actor = "a";
  assert.equal(render(), "private");
  notify({ data: "logout" });
  assertSessionNotice();
  cleanup();
  assert.equal(released, true);
});

test("an authenticated page uses the current profile without rewriting a browser session", async () => {
  let status = "ACTIVE";
  let emailVerified: Date | null = new Date();
  const { getSession } = loadModule<{
    getSession: () => Promise<{ user: { id: string; name: string; email: string } } | null>;
  }>("./auth.ts", {
    "@bloqer/auth": {
      auth: async () => ({ user: { id: "a", name: "Old", email: "old@example.com" } }),
      signOut: async () => { throw new Error("read-only render"); },
    },
    "@bloqer/services": {
      getUserAuthGate: async (id: string) => {
        assert.equal(id, "a");
        return { status, emailVerified, passwordUpdatedAt: null, name: "Current", email: "a@example.com" };
      },
      isLoginEligibleStatus: (value: string) => value === "ACTIVE",
    },
    "./tenant": {},
  });
  const session = await getSession();
  assert.equal(session?.user.name, "Current");
  assert.equal(session?.user.email, "a@example.com");
  emailVerified = null;
  assert.equal(await getSession(), null);
  emailVerified = new Date();
  status = "SUSPENDED";
  assert.equal(await getSession(), null);
});

test("an old profile form cannot rename a newly signed-in user", async () => {
  const saved: string[] = [];
  const { updateMyUserProfileAction } = loadModule<{
    updateMyUserProfileAction: (fd: FormData) => Promise<{ ok?: boolean; error?: string }>;
  }>("../app/(app)/configuracion/profile-actions.ts", {
    "next/cache": { revalidatePath: (path: string) => saved.push(path) },
    "@bloqer/services": {
      updateMyUserProfile: async ({ name }: { name: string }, ctx: { actorUserId: string }) =>
        saved.push(ctx.actorUserId, name),
    },
    "@/lib/tenant-service-context": { buildTenantServiceContext: async () => ({ actorUserId: "b" }) },
  });
  const fd = new FormData();
  fd.set("name", "  Name  ");
  assert.ok((await updateMyUserProfileAction(fd)).error);
  fd.set("expectedUserId", "a");
  assert.ok((await updateMyUserProfileAction(fd)).error);
  assert.deepEqual(saved, []);
  fd.set("expectedUserId", "b");
  assert.ok((await updateMyUserProfileAction(fd)).ok);
  assert.deepEqual(saved, ["b", "Name", "/configuracion/perfil"]);
});
