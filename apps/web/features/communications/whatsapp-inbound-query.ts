export type WhatsAppInboundReviewStatus = "PENDING_REVIEW" | "REVIEWED" | "DISMISSED";

export type WhatsAppInboundQuery = {
  empresa?: string;
  page?: string;
  revision?: string;
  linkFor?: string;
  linkPage?: string;
  reconcileAfter?: string;
  notice?: string;
  actionError?: string;
};

export const whatsappInboundReviewLabels: Record<WhatsAppInboundReviewStatus, string> = {
  PENDING_REVIEW: "Por revisar",
  REVIEWED: "Revisada",
  DISMISSED: "Descartada",
};

export function whatsappInboundReviewFilter(value: unknown): WhatsAppInboundReviewStatus | undefined {
  return value === "PENDING_REVIEW" || value === "REVIEWED" || value === "DISMISSED" ? value : undefined;
}

export function whatsappInboundPage(value: unknown): number {
  const parsed = typeof value === "string" && /^\d{1,6}$/.test(value) ? Number(value) : 1;
  return parsed > 0 && parsed <= 10_000 ? parsed : 1;
}

export function whatsappInboundHref(path: string, values: Record<string, string | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value) query.set(key, value);
  return query.size ? `${path}?${query}` : path;
}
