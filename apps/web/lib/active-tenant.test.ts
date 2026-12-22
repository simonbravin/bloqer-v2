import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { ArrowRight } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { isUuid } from "@bloqer/utils";
import { Button } from "@/components/ui/button";
import * as card from "@/components/ui/card";
import * as callbackUrls from "./auth-callback-url";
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
    const { signOutOfWorkspace } = loadModule<{ signOutOfWorkspace: () => Promise<void> }>("./sign-out-of-workspace.ts", {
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
  });
  const render = (params: Record<string, string>) => page({ searchParams: Promise.resolve(params) });
  for (const error of ["PreviousSession", "GoogleAccountMismatch", "OAuthAccountNotLinked", "OAuthCallbackError"]) {
    const result = JSON.stringify(await render({ error, callbackUrl: "/dashboard" }));
    assert.match(result, /"type":"previous"/);
    assert.match(result, /a@example.com/);
  }
  assert.match(JSON.stringify(await render({ signOut: "1" })), /"type":"previous"/);
  await assert.rejects(render({ callbackUrl: "/proyectos" }), /proyectos/);
  signedIn = false;
  assert.match(JSON.stringify(await render({ error: "PreviousSession" })), /"type":"previous"/);
  assert.match(JSON.stringify(await render({ signOut: "1" })), /"type":"login"/);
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
        return { status, passwordUpdatedAt: null, name: "Current", email: "a@example.com" };
      },
      isLoginEligibleStatus: (value: string) => value === "ACTIVE",
    },
    "./tenant": {},
  });
  const session = await getSession();
  assert.equal(session?.user.name, "Current");
  assert.equal(session?.user.email, "a@example.com");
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
