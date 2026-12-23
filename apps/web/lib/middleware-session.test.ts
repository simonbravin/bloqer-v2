import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { NextRequest, NextResponse } from "next/server";
import ts from "typescript";
import * as callbackUrls from "./auth-callback-url";
import * as emailChangeCookie from "./email-change-cookie";
import * as invitationCookie from "./invitation-accept-token-cookie";
import * as sessionResponse from "./session-response";

const source = readFileSync(new URL("../middleware.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
type Middleware = (request: NextRequest & { auth: unknown }) => NextResponse;
const loaded: { default?: (request: NextRequest & { auth: unknown }) => Promise<NextResponse> } = {};
const modules: Record<string, unknown> = {
  "@bloqer/auth/middleware": { auth: (handler: Middleware): Middleware => req => {
    const response = handler(req);
    response.headers.append("set-cookie", "authjs.session-token=synthetic; HttpOnly");
    response.headers.append("set-cookie", "__Secure-authjs.session-token.0=synthetic; HttpOnly; Secure");
    response.headers.append("set-cookie", "preference=example; Path=/");
    return response;
  } },
  "@/lib/auth-callback-url": callbackUrls,
  "@/lib/email-change-cookie": emailChangeCookie,
  "@/lib/invitation-accept-token-cookie": invitationCookie,
  "@/lib/session-response": sessionResponse,
  "next/server": { NextResponse },
};

test("a late session read cannot restore a previous login or clear the new one", async () => {
  const route = readFileSync(new URL("../app/api/auth/[...nextauth]/route.ts", import.meta.url), "utf8");
  const compiledRoute = ts.transpileModule(route, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const handler = async () => {
    const response = Response.json({ user: { id: "previous" } });
    response.headers.append("set-cookie", "__Secure-authjs.session-token=previous; HttpOnly; Secure");
    response.headers.append("set-cookie", "authjs.session-token.0=; Max-Age=0; HttpOnly");
    response.headers.append("set-cookie", "authjs.csrf-token=example; HttpOnly");
    return response;
  };
  const handlers = { GET: handler, POST: handler };
  const exports = {} as Record<"GET" | "POST", (request: NextRequest) => Promise<Response>>;
  runInNewContext(compiledRoute, {
    exports,
    require: (id: string) => id === "@bloqer/auth" ? { handlers } : modules[id],
  });

  for (const path of ["/api/auth/session", "/api/auth/session/?refresh=1"]) {
    const res = await exports.GET(new NextRequest("https://example.invalid" + path));
    assert.deepEqual(res.headers.getSetCookie(), ["authjs.csrf-token=example; HttpOnly"]);
    assert.deepEqual(await res.json(), { user: { id: "previous" } });
  }
  const callback = await exports.GET(new NextRequest("https://example.invalid/api/auth/callback/google"));
  assert.equal(callback.headers.getSetCookie().length, 3);
  assert.equal(exports.POST, handlers.POST);
});
runInNewContext(compiled, { exports: loaded, require: (id: string) => modules[id], URL, Headers, crypto, console });

function request(auth: unknown, path = "/proyectos", headers: Record<string, string> = {}, method = "GET") {
  const req = new NextRequest(`https://portal.example.invalid${path}`, { headers, method });
  return loaded.default!(Object.assign(req, { auth }));
}

test("late middleware responses to server actions and fetch POSTs cannot roll an old login", async () => {
  const actor = { user: { id: "previous" } };
  for (const header of ["next-action", "sec-fetch-dest"]) {
    const res = await request(actor, "/dashboard", { [header]: "empty" }, "POST");
    assert.equal(res.status, 200);
    assert.deepEqual(res.headers.getSetCookie(), ["preference=example; Path=/"]);
  }
});

test("a configuration error and an incomplete session cannot pass the private route guard", async () => {
  for (const auth of [null, { message: "configuration error" }, { user: {} }, { user: { id: "" } }]) {
    const res = await request(auth);
    assert.equal(res.status, 307);
    const redirect = new URL(res.headers.get("location")!);
    assert.equal(redirect.pathname, "/login");
    assert.equal(redirect.searchParams.get("callbackUrl"), "/proyectos");
  }
});

test("a user session and public login reach their destinations", async () => {
  assert.equal((await request({ user: { id: "synthetic-user" } })).headers.get("x-middleware-next"), "1");
  assert.equal((await request(null, "/login")).headers.get("x-middleware-next"), "1");
});

test("T38 old background reads cannot replace a login while normal navigation keeps its renewal", async () => {
  const user = { user: { id: "synthetic-user" } };
  const navigation = await request(user, "/dashboard", { "sec-fetch-dest": "document" });
  assert.equal(navigation.headers.getSetCookie().length, 3);
  const fallback = await request(user, "/dashboard", { "sec-fetch-mode": "navigate" });
  assert.equal(fallback.headers.getSetCookie().length, 3);
  const reads: Record<string, string>[] = [
    {}, { "sec-fetch-dest": "script" }, { "sec-fetch-dest": "document", "sec-purpose": "prefetch;prerender" },
  ];
  for (const headers of reads) {
    const res = await request(user, "/dashboard", headers);
    assert.deepEqual(res.headers.getSetCookie(), ["preference=example; Path=/"]);
  }
  for (const [header, value] of [["sec-fetch-dest", "empty"], ["rsc", "1"], ["next-router-prefetch", "1"], ["purpose", "prefetch"]] as const) {
    for (const actor of [null, user]) {
      const res = await request(actor, "/ingreso-documental", { [header]: value });
      assert.equal(res.status, actor ? 200 : 307);
      assert.deepEqual(res.headers.getSetCookie(), ["preference=example; Path=/"]);
    }
  }
});
test("email change keeps the bearer out of callbacks and requires the current login", async () => {
  const path = emailChangeCookie.EMAIL_CHANGE_PATH;
  const token = "a".repeat(43);
  const landing = await request(null, path + "?token=" + token);
  assert.equal(landing.status, 307);
  assert.equal(landing.headers.get("location"), "https://portal.example.invalid" + path);
  assert.equal(landing.headers.get("referrer-policy"), "no-referrer");
  const cookie = landing.cookies.get(emailChangeCookie.EMAIL_CHANGE_COOKIE);
  assert.equal(cookie?.value, token);
  assert.equal(cookie?.httpOnly, true);
  assert.equal(cookie?.path, path);
  const login = await request(null, path);
  assert.equal(new URL(login.headers.get("location")!).searchParams.get("callbackUrl"), path);
  const invalid = await request(null, path + "?token=bad");
  assert.equal(invalid.cookies.get(emailChangeCookie.EMAIL_CHANGE_COOKIE)?.maxAge, 0);
  const authorized = await request({ user: { id: "member" } }, path);
  assert.equal(authorized.status, 200);
  assert.match(authorized.headers.get("cache-control")!, /no-store/);
});
