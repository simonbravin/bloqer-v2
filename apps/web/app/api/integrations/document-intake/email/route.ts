import { handleDocumentIntakeEmailWebhook } from "@bloqer/services";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export function POST(request: Request): Promise<Response> {
  return handleDocumentIntakeEmailWebhook(request);
}
