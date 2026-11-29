import { handleWhatsAppWebhook } from "@bloqer/services";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const GET = handleWhatsAppWebhook;
export const POST = handleWhatsAppWebhook;
