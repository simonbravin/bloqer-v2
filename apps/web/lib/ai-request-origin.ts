import { getPublicAppBaseUrl } from "@bloqer/config";

/** Next may reconstruct a loopback/internal URL behind the origin used by the browser. */
export function isSameOriginAiRequest(request: Request) {
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return false;
  if (!origin || origin === new URL(request.url).origin) return true;
  return site === "same-origin" && origin === getPublicAppBaseUrl();
}
