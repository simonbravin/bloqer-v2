import type { NextRequest } from "next/server";
import { handlers } from "@bloqer/auth";
import { omitSessionCookies } from "@/lib/session-response";

export const { POST } = handlers;

export async function GET(request: NextRequest) {
  const response = await handlers.GET(request);
  // SessionProvider reads bypass middleware. Only the OAuth callback should set a login here.
  if (/^\/api\/auth\/session\/?$/.test(request.nextUrl.pathname)) {
    omitSessionCookies(response.headers);
  }
  return response;
}
