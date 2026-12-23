import { auth } from "@bloqer/auth/middleware";
import { safeCallbackUrl, stripLegacyEsLocalePrefix } from "@/lib/auth-callback-url";
import { omitSessionCookies } from "@/lib/session-response";
import { EMAIL_CHANGE_COOKIE, EMAIL_CHANGE_PATH, emailChangeCookieOptions } from "@/lib/email-change-cookie";
import {
  INVITE_ACCEPT_TOKEN_COOKIE,
  inviteAcceptTokenCookieOptions,
} from "@/lib/invitation-accept-token-cookie";
import { NextResponse, type NextFetchEvent, type NextMiddleware, type NextRequest } from "next/server";

const REQUEST_ID_HEADER = "x-request-id";
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const PUBLIC_EXACT = new Set([
  "/parte-sin-conexion-sw.js",
  "/parte-sin-conexion.html",
  "/login",
  "/registro",
  "/verificar-email",
  "/recuperar-contrasena",
  "/restablecer-contrasena",
  "/invitaciones/aceptar",
]);

function isPublicPath(pathname: string): boolean {
  if (pathname === "/api/integrations/whatsapp/webhook") return true;
  if (/^\/cotizar\/[0-9a-f-]{36}(?:\/(?:access|response))?$/.test(pathname)) return true;
  if (PUBLIC_EXACT.has(pathname)) return true;
  if (pathname.startsWith("/invitaciones/aceptar/")) return true;
  // Cron routes authenticate via CRON_SECRET inside the handler (not session cookies).
  if (pathname.startsWith("/api/cron/")) return true;
  return false;
}

function resolveRequestId(incoming: string | null): string {
  const trimmed = incoming?.trim() ?? "";
  if (trimmed && UUID_RE.test(trimmed)) return trimmed;
  return crypto.randomUUID();
}

const authorize: NextMiddleware = auth((req, event: NextFetchEvent) => {
  // Declaring the event selects the middleware overload of Auth.js.
  void event;
  const pathname = req.nextUrl.pathname;

  // Strip abandoned `/es` locale prefix before auth/public checks (avoids
  // `/es/login` → `/login?callbackUrl=/es/login` → post-login 404 loop).
  const withoutLocale = stripLegacyEsLocalePrefix(pathname);
  if (withoutLocale !== null) {
    const url = req.nextUrl.clone();
    url.pathname = withoutLocale;
    return NextResponse.redirect(url);
  }

  // Keep the email-change bearer out of login callbacks, HTML and client actions.
  if (pathname === EMAIL_CHANGE_PATH && req.nextUrl.searchParams.has("token")) {
    const token = req.nextUrl.searchParams.get("token") ?? "";
    const redirectRes = NextResponse.redirect(new URL(EMAIL_CHANGE_PATH, req.nextUrl));
    redirectRes.headers.set("Cache-Control", "private, no-store");
    redirectRes.headers.set("Referrer-Policy", "no-referrer");
    if (/^[A-Za-z0-9_-]{43}$/.test(token)) {
      redirectRes.cookies.set(EMAIL_CHANGE_COOKIE, token, emailChangeCookieOptions);
    } else {
      redirectRes.cookies.set(EMAIL_CHANGE_COOKIE, "", { ...emailChangeCookieOptions, maxAge: 0 });
    }
    return redirectRes;
  }

  // Stash invite bearer token in httpOnly cookie and strip it from the URL
  // (RSC cannot cookies().set — must happen here or in a route handler).
  if (pathname === "/invitaciones/aceptar") {
    const token = req.nextUrl.searchParams.get("token")?.trim();
    if (token) {
      const url = req.nextUrl.clone();
      url.searchParams.delete("token");
      const redirectRes = NextResponse.redirect(url);
      // Only stash well-formed invite tokens (64 hex); strip junk from the URL either way.
      if (/^[a-f0-9]{64}$/i.test(token)) {
        redirectRes.cookies.set(
          INVITE_ACCEPT_TOKEN_COOKIE,
          token.toLowerCase(),
          inviteAcceptTokenCookieOptions(),
        );
      }
      return redirectRes;
    }
  }

  const userId = req.auth?.user?.id;
  const isAuthenticated = typeof userId === "string" && userId.length > 0;
  const publicPath = isPublicPath(pathname);

  if (!isAuthenticated && !publicPath) {
    const loginUrl = new URL("/login", req.nextUrl);
    loginUrl.searchParams.set(
      "callbackUrl",
      safeCallbackUrl(`${pathname}${req.nextUrl.search}`),
    );
    return NextResponse.redirect(loginUrl);
  }

  // Do NOT bounce JWT holders away from /login|/registro here.
  // Edge auth cannot check User.status / pwdAt; RSC pages call getSession() and
  // redirect only when the session is still valid (avoids suspend → login loops).

  const requestId = resolveRequestId(req.headers.get(REQUEST_ID_HEADER));

  const requestHeaders = new Headers(req.headers);
  requestHeaders.set(REQUEST_ID_HEADER, requestId);

  const res = NextResponse.next({
    request: { headers: requestHeaders },
  });
  res.headers.set(REQUEST_ID_HEADER, requestId);
  if (pathname.startsWith("/cotizar/") || pathname === EMAIL_CHANGE_PATH) {
    res.headers.set("Cache-Control", "private, no-store, max-age=0");
    res.headers.set("Referrer-Policy", "no-referrer");
    res.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    res.headers.set("Content-Security-Policy", "frame-ancestors 'none'; form-action 'self'; base-uri 'self'");
  }

  // Access log only for API / mutations — avoid RSC prefetch noise.
  if (pathname.startsWith("/api/") || req.method !== "GET") {
    console.info(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "info",
        message: "http_request",
        requestId,
        method: req.method,
        path: pathname,
        authenticated: isAuthenticated,
      }),
    );
  }

  return res;
});

// Auth.js normally rolls the session on every middleware response. Background
// requests from the old workspace can finish after logout or a new login. They
// still require full authorization, but must never change the browser session.
export default async function middleware(req: NextRequest, event: NextFetchEvent) {
  const response = await authorize(req, event);
  // Next can remove the RSC headers before invoking middleware. Only renew on
  // an identifiable document navigation, never on an ambiguous request.
  const destination = req.headers.get("sec-fetch-dest");
  const navigation = req.method === "GET" &&
    (destination === "document" || (!destination && req.headers.get("sec-fetch-mode") === "navigate")) &&
    !req.headers.has("next-action") && !req.headers.has("rsc") && !req.headers.has("next-router-prefetch") &&
    !req.headers.get("purpose")?.includes("prefetch") && !req.headers.get("sec-purpose")?.includes("prefetch");
  if (!navigation && response) omitSessionCookies(response.headers);
  return response;
}

export const config = {
  matcher: [
    "/((?!api/auth|_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|gif|svg|webp|ico)$).*)",
  ],
};
