export type { UserRole } from "./permissions/roles";
export { COMPANY_FINANCE_ROLES, hasCompanyFinanceRole, USER_ROLE_LABEL_ES } from "./permissions/roles";
export {
  NOTIFICATION_EMAIL_CATEGORIES,
  NOTIFICATION_EMAIL_CATEGORY_LABEL_ES,
  NOTIFICATION_EMAIL_CATEGORY_DESCRIPTION_ES,
  NOTIFICATION_TYPES_WITHOUT_EMAIL,
  LEADERSHIP_DAILY_FLOW_CATEGORIES,
  notificationTypeToEmailCategory,
  defaultEmailEnabledForCategory,
  visibleEmailCategoriesForRoles,
  resolveNotificationEmailPreference,
} from "./notifications/email-categories";
export type {
  NotificationEmailCategory,
  NotificationTypeKey,
  ResolveNotificationEmailPreferenceInput,
} from "./notifications/email-categories";
export type { PermissionAction, PermissionModule } from "./permissions/matrix";
export { can, canManageProjectLifecycleAdmin } from "./permissions/matrix";
export {
  TENANT_MODULE_LABEL_ES,
  listSupportedTenantModules,
} from "./tenant-modules/supported-modules";
export {
  OVERVIEW_MODULES,
  OVERVIEW_ROLES,
  OVERVIEW_MODULE_KEYS_FOR_ZOD,
  MODULES_UNAVAILABLE_IN_THIS_VERSION,
  isPermissionModuleUnavailableInThisVersion,
  getOperableOverviewModules,
  buildPermissionMatrixGrid,
  effectivePermissionCeiling,
  getPermissionModuleGroupSections,
  getUnavailablePermissionModulesForUi,
  PERMISSION_MODULE_GROUP,
  type OverviewPermissionModule,
  type PermissionModuleGroupId,
  type PermissionModuleGroupSection,
  type PermissionMatrixGrid,
} from "./permissions/matrix-overview";
export {
  AUDIT_UI_MODULES,
  AUDIT_UI_MODULE_LABEL_ES,
  AUDIT_MODULE_ENTITY_TYPES,
  ALL_PROJECT_SCOPED_ENTITY_TYPES,
  AUDIT_MODULES_WITHOUT_PROJECT_SCOPE,
  AUDIT_ACTION_LABELS_ES,
  resolveAuditModuleForEntityType,
  entityTypesForAuditModule,
  resolveAuditActionLabel,
  type AuditUiModule,
} from "./audit/audit-catalog";
export {
  APU_DECIMAL_PLACES,
  APU_GLOBAL_UNIT,
  canUseTotalPartidaMode,
  convertApuEntryMode,
  isGlobalUnit,
  lineUnitTotal,
  physicalNeedQty,
  previewApuEntry,
  normalizeStoredApuLineForItemQuantity,
  recomputeLumpForItemQuantity,
  recomputeResourceForItemQuantity,
  roundApuDecimal,
  roundApuMoney,
  migrateLegacyLumpToGlobalResource,
  toEntryApuLine,
  toStoredApuLine,
  type ApuEntryMode,
  type ApuEntryInput,
  type ApuEntryPreview,
  type ApuEntryReverseInput,
  type ApuLineAmounts,
  type ApuStoredLine,
  type ApuTotalKind,
  type PhysicalNeedOpts,
} from "./budget/apu-entry";

export {
  isLumpApuDisplay,
  linePartidaMoney,
  lineUnitContribution,
  resourceQtyDisplay,
  type ApuDisplayLine,
  type ResourceQtyDisplay,
} from "./budget/apu-display";

export {
  WBS_ACTIONS_COLUMN_COUNT,
  WBS_FIXED_COLUMN_COUNT,
  wbsIncidenceColumnCount,
  wbsMoneyColumnCount,
  wbsShowUnit,
  wbsTableColumnCount,
  type WbsTableViewMode,
} from "./budget/wbs-table-columns";

export {
  formatWbsIncidencePercent,
  formatWbsIncidencePercentExport,
  wbsIncidencePercent,
} from "./budget/wbs-incidence";

export {
  INVOICE_LETTER_CODES,
  INVOICE_LETTER_LABEL_ES,
  IVA_CONDITION_CODES,
  IVA_CONDITION_LABEL_ES,
  formatInvoiceLetterBadge,
  formatIvaConditionLabel,
  invoiceLetterHint,
  requiresArInvoiceLetter,
  suggestInvoiceLetter,
  type InvoiceLetterCode,
  type IvaConditionCode,
  type SuggestInvoiceLetterInput,
} from "./finance/suggest-invoice-letter";

export {
  IVA_RATE_PRESETS,
  IVA_RATE_LABEL_ES,
  IVA_RATE_CONSTRUCTION_HINT_ES,
  defaultTaxRateForInvoiceLetter,
  evaluateInvoiceLetterTaxConsistency,
  isZeroIvaRate,
  normalizeIvaRatePreset,
  type IvaRatePreset,
  type InvoiceLetterTaxIssue,
} from "./finance/iva-rates";

export {
  DEFAULT_IIBB_PERCEPTION_RATE_PCT,
  IIBB_PERCEPTION_LABEL_ES,
} from "./finance/iibb-perception";

export {
  FINANCIAL_DOCUMENT_CLASS_CODES,
  FINANCIAL_DOCUMENT_CLASS_FAMILY,
  FINANCIAL_DOCUMENT_CLASS_LABEL_ES,
  MOVEMENT_CLASS_FILTER_CODES,
  SALES_INVOICE_CLASS_FILTER_CODES,
  SUPPLIER_INVOICE_CLASS_FILTER_CODES,
  classifyAccountMovement,
  classifySalesInvoice,
  classifySupplierInvoice,
  formatFinancialDocumentClassLabel,
  isFinancialDocumentClassCode,
  type ClassifyAccountMovementInput,
  type ClassifySalesInvoiceInput,
  type ClassifySupplierInvoiceInput,
  type FinancialDocumentClass,
  type FinancialDocumentClassCode,
  type FinancialDocumentClassFamily,
} from "./finance/document-classification";

export {
  FISCAL_DOCUMENT_KIND_LABELS,
  fiscalDocumentKindLabel,
  isFiscalDocumentKind,
  type FiscalDocumentKindCode,
} from "./finance/fiscal-document-kind";

export {
  PURCHASE_ORDER_PROCESS_STEP_DEFS,
  PURCHASE_REQUEST_PROCESS_STEP_DEFS,
  SUPPLIER_INVOICE_PROCESS_STEP_DEFS,
  buildPurchaseOrderProcessSteps,
  buildPurchaseRequestProcessSteps,
  buildSupplierInvoiceProcessSteps,
  resolvePurchaseOrderCancelledIndex,
  resolvePurchaseRequestCancelledIndex,
  resolveSupplierInvoiceCancelledIndex,
  type ProcessStep,
  type ProcessStepState,
  type PurchaseOrderProcessInput,
  type PurchaseOrderProcessStatus,
  type PurchaseRequestProcessInput,
  type PurchaseRequestProcessStatus,
  type SupplierInvoiceProcessInput,
  type SupplierInvoiceProcessStatus,
  type SupplierInvoicePayableProcessStatus,
} from "./procurement/process-steps";

export {
  DOCUMENT_FOLDER_KINDS,
  DOCUMENT_FOLDER_SYSTEM_KEYS,
  DOCUMENT_FOLDER_SYSTEM_SEED,
  DOCUMENT_FOLDER_MAX_DEPTH,
  LIBRARY_DESTINATION_SYSTEM_KEYS,
  canCreateUserFolderUnder,
  findSystemRootAncestor,
  folderDepth,
  isDocumentFolderSystemKey,
  isLibraryDestinationSystemKey,
  isLibraryFolderDestination,
  isOperationalLinkedEntity,
  resolveSystemKeyForLinkedEntity,
  wouldCreateFolderCycle,
  type DocumentFolderKind,
  type DocumentFolderSystemKey,
  type FolderTreeNode,
  type LibraryDestinationSystemKey,
} from "./documents/folder-rules";
export * from "./procurement/quote-line-offer";
export * from "./ap/invoice-supplier-match";
