export { prisma } from "./client";
export { rankDocumentSearchPages } from "./repositories/document-search.repository";
export * from "./repositories/supplier-quote-invitation.repository";
export * from "./repositories/project-progress.repository";
export * from "./repositories/purchase-order-document.repository";
// Prisma exported as value+type so services can use new Prisma.Decimal()
export { Prisma } from "@prisma/client";
export type { PrismaClient } from "@prisma/client";
export type {
  User, Account, Session, VerificationToken,
  Tenant, Company, UserMembership, AuditLog,
  Contact, ContactRole, ClientProfile, SupplierProfile, SubcontractorProfile,
  Project,
  ProjectTeamMember,
  ProjectMembership,
  Schedule, ScheduleItem, ScheduleItemDependency, ScheduleItemWbsLink,
  Budget, BudgetSettings, WbsNode, CostItem, CostAnalysisLine,
  Certification, CertificationLine,
  SalesInvoice, SalesInvoiceLine, Receivable, ReceivableCreditApplication,
  TreasuryAccount, AccountMovement, Collection, InternalTransfer,
  SupplierInvoice, SupplierAdvance, SupplierAdvanceApplication,
  DocumentIntakeItem, SupplierInvoiceLine, Payable, PayableCreditApplication, Payment,
  PurchaseOrder, PurchaseOrderLine, PurchaseReceipt, PurchaseReceiptLine,
  PurchaseRequest, PurchaseRequestLine, ProcurementQuote, ProcurementQuoteLine,
  CompanyProcurementSettings,
  Product, Warehouse, StockMovement, WarehouseTransfer,
  Subcontract, SubcontractLine, SubcontractCertification, SubcontractCertificationLine,
  JobsiteLog, JobsiteLogProgress, JobsiteLogLabor, JobsiteLogMaterialUsage, JobsiteLogIssue,
  DocumentAttachment,
  DocumentFolder,
  Notification,
  EmailDeliveryLog,
  TenantNotificationEmailPolicy,
  UserNotificationEmailPreference,
  PlatformAdmin,
  PlatformAuditLog,
  TenantInvitation,
  AccountingAccount,
  JournalEntry,
  JournalEntryLine,
  AccountingMappingRule,
  TenantModuleSetting,
  ScheduledReport,
  ScheduledReportItem,
  ScheduledReportRecipient,
} from "@prisma/client";
export {
  UserStatus, TenantStatus, CompanyStatus, MembershipStatus, UserRole,
  ContactStatus, ContactRoleType, ContactRoleStatus, TaxIdType, IvaCondition, InvoiceLetter,
  FiscalDocumentKind, CreditApplicationStatus,
  ProjectStatus, ProjectType, ProjectTeamMemberKind, ProjectAccessMode,
  ScheduleType, ScheduleItemType, ScheduleItemStatus, ScheduleDependencyType,
  BudgetStatus, WbsNodeType, CostCategory,
  CertificationMode, CertificationStatus,
  SalesInvoiceStatus, ReceivableStatus,
  TreasuryAccountType, TreasuryAccountStatus,
  AccountMovementType, AccountMovementStatus, AccountMovementSourceType,
  CollectionStatus, InternalTransferStatus,
  SupplierInvoiceStatus, PayableStatus, PaymentStatus,
  PurchaseOrderStatus, PurchaseOrderVarianceTier, PurchaseReceiptStatus,
  PurchaseRequestStatus, PurchaseRequestLineType, ProcurementQuoteStatus,
  ProductStatus, WarehouseStatus, WarehouseType,
  StockMovementType, StockMovementSourceType, StockMovementStatus, WarehouseTransferStatus,
  SubcontractStatus, SubcontractCertificationStatus,
  JobsiteLogStatus, JobsiteLogIssueType, JobsiteLogIssueSeverity, JobsiteLogIssueStatus,
  DocumentCategory, DocumentStatus, LinkedEntityType, StorageProvider,
  DocumentFolderKind, DocumentFolderSystemKey,
  NotificationType, NotificationSeverity, NotificationStatus,
  EmailDeliveryType, EmailDeliveryStatus, EmailProvider,
  NotificationEmailCategory,
  ApPaymentNotificationChannel,
  SubscriptionStatus,
  TenantInvitationStatus,
  AccountType,
  JournalEntryStatus,
  JournalEntrySourceType,
  AccountingMappingEventType,
  OverheadAllocationMode,
  ScheduledReportScope,
  ScheduledReportStatus,
  ScheduledReportFrequency,
  ScheduledReportFormat,
  ScheduledReportRunStatus,
} from "@prisma/client";
export { whatsappRepository, type WhatsAppDb, type WhatsAppScope } from "./repositories/whatsapp.repository";
export type { WhatsAppInvoiceReceipt, WhatsAppLinkRequest, WhatsAppUserLink, WhatsAppLinkStatus, WhatsAppConnection, WhatsAppRecipient, WhatsAppDelivery, WhatsAppDeliveryAttempt, WhatsAppDeliveryEvent } from "@prisma/client";
export { whatsappInboundRepository, type WhatsAppInboundRow, type WhatsAppInboundDelivery, type WhatsAppInboundReview, type WhatsAppInboundOrder } from "./repositories/whatsapp-inbound.repository";
export type { WhatsAppInboundMessage } from "@prisma/client";

export { lockAiQuotaBuckets, writeAiQuotaBuckets } from "./repositories/ai-quota.repository";
