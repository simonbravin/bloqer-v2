export {
  coreEnv,
  supplierQuoteLinksEnabled,
  getDatabaseEnv,
  getAuthEnv,
  getEmailEnv,
  getPublicAppBaseUrl,
  getStorageEnv,
  isEmailConfigured,
  isStorageConfigured,
  getOperationalAlertsCronSecret,
  getPlatformSuperadminEmails,
  isEmailPlatformSuperadminAllowlisted,
} from "./env";
export type { ResendEmailEnv } from "./env";
export { getWhatsAppEnv } from "./whatsapp";
export { getInboundEmailEnv, normalizeInboundEmailMailbox, resolveInboundEmailRoute } from "./inbound-email";
export type { InboundEmailEnv, InboundEmailRecipients, InboundEmailRoute } from "./inbound-email";
