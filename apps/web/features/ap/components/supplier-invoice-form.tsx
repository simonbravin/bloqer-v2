"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ChevronDown, Download, NotebookPen, ScanLine } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { PurchaseOrderInvoiceDraftPreview, SupplierInvoiceCaptureScope } from "@bloqer/services";
import type { InvoiceReadPreview as SupplierInvoiceDocumentPreview } from "@bloqer/services";
import { requiresArInvoiceLetter, suggestInvoiceLetter, defaultTaxRateForInvoiceLetter, isZeroIvaRate, type InvoiceLetterCode, type IvaConditionCode, invoiceLetterHint, DEFAULT_IIBB_PERCEPTION_RATE_PCT } from "@bloqer/domain";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { reportInvalidDecimalInputs } from "@/components/ui/decimal-input";
import { SearchableCombobox } from "@/components/ui/searchable-combobox";
import { CONTACT_PICKER_SEARCH_PLACEHOLDER, toSearchableOptions } from "@/lib/searchable-options";
import { formatMoneyAmount } from "@/lib/format-money";
import { InvoiceLinesEditor } from "./invoice-lines-editor";
import { InvoiceOrderPicker, ReceivedOrderLinePicker } from "./received-order-line-picker";
import { InvoiceOrderShareFields } from "./invoice-order-share-fields";
import { orderCombinationIssue, receivedOrderLines, remainingOrderIssue, reviewOrderShares, reviewReceivedLines, selectedOrderLines, type SelectedInvoiceOrder, type SelectedQuantities } from "../lib/project-order-invoice";
import { DocumentTaxTotalsFooter } from "@/features/finance/components/iibb-perception-fields";
import type { InvoiceLine, InvoiceWbsOption } from "./invoice-lines-editor";
import { DocumentUploadZone } from "@/features/documents/components/document-upload-zone";
import { clientUploadDocument } from "@/features/documents/lib/client-upload-document";
import { InvoiceLetterSelect, PricesIncludeTaxCheckbox } from "@/features/finance/components/invoice-letter-fields";
import { ExpandableNotesField } from "@/features/finance/components/expandable-notes-field";
import { SettlementFields } from "@/features/treasury/components/settlement-fields";
import type { SettlementMethodValue } from "@/features/treasury/lib/settlement-method-label";
import {
  createSupplierInvoiceAction,
  createProjectOrderInvoiceAction,
  getPurchaseOrderInvoiceDraftPreviewAction,
  registerProjectApExpenseAction,
} from "@/app/(app)/proyectos/[id]/facturas-proveedor/actions";
import { createCompanySupplierInvoiceAction, recoverSupplierInvoiceAttemptAction } from "@/app/(app)/finanzas/facturas-proveedor/actions";
import { useManualDraftAttempt, type InvoiceAttempt, type InvoiceAttemptKind } from "@/lib/use-manual-draft-attempt";
import { classifySupplierInvoice } from "@bloqer/domain";
import { DocumentClassCreateHint } from "@/features/finance/components/document-class-badge";
import { cn } from "@/lib/utils";
import { useOperationalAction } from "@/hooks/use-operational-action";
import { SupplierInvoiceDocumentAssistant } from "./supplier-invoice-document-assistant";
import { InvoiceSupplierChoice } from "./invoice-supplier-choice";
import { invoiceSupplierChoice, mapSupplierInvoiceDocumentPrefill } from "../lib/supplier-invoice-document-prefill";
import { invoiceSourceSha256, submitSupplierInvoiceDraft } from "../lib/supplier-invoice-draft-submission";
import { makeInvoiceExample } from "../lib/invoice-example";
import { useInvoiceDeviceCopies, type DeviceSession } from "../lib/use-invoice-device";
import { InvoiceDeviceList } from "./invoice-device-list";
import { InvoiceOfflineCopy } from "./invoice-offline-copy";
import { invoiceOffline, useInvoiceConnection } from "../lib/use-invoice-connection";
import { getSupplierInvoiceDocumentReview, invoiceOriginal, supplierInvoiceDocumentFileError } from "../lib/supplier-invoice-document-review";

export type SupplierOption = {
  supplierNames?: { legalName: string; fantasyName: string | null };
  id: string;
  label: string;
  country?: string;
  ivaCondition?: string | null;
  searchValue?: string;
};
export type POOption = { firstConcept?: string; totalAmount?: string; balanceClosed?: boolean; id: string; code: string; supplierContactId: string; currency: string };
export type TreasuryAccountOption = { id: string; label: string; currency: string };
type DraftWrite = Parameters<typeof submitSupplierInvoiceDraft>[0]["create"];
type DraftRetry = { create: DraftWrite; intent: InvoiceAttempt };
const invoiceModes = {
  MANUAL: "Guardar borrador", ORDERS: "Guardar borrador con varias OC",
  PAID: "Emitir y pagar", ORDERS_PAID: "Emitir y pagar con varias OC",
};
const includesPayment = (intent?: InvoiceAttempt | null) => intent?.kind === "PAID" || intent?.kind === "ORDERS_PAID";

interface Props {
  captureScope: SupplierInvoiceCaptureScope;
  allowExample?: boolean;
  deviceSession?: DeviceSession;
  onFileChange?: (selected: boolean, protectedCopy?: boolean) => void;
  confirmLeave?: () => boolean;
  /** Required when `companyFinanzas` is false */
  projectId?: string;
  companyFinanzas?: boolean;
  suppliers: SupplierOption[];
  companyCountry?: string | null;
  companyIvaCondition?: string | null;
  poOptions?: POOption[];
  /** Project WBS items for line imputation ([D-055]). */
  wbsOptions?: InvoiceWbsOption[];
  /** Active treasury accounts for “pay now” (project only). */
  treasuryAccounts?: TreasuryAccountOption[];
  /** Show pay-now when user can register AP payments ([D-069]). */
  canPayNow?: boolean;
  /** Storage ready for optional attachment on create. */
  storageConfigured?: boolean;
  variant?: "card" | "plain";
  onCancel?: () => void;
  onSuccess?: () => void;
  onPendingChange?: (pending: boolean) => void;
  /** Prefill from Mano de obra / Equipos boards ([D-099] / [D-110]). */
  initialLine?: {
    wbsNodeId?: string;
    description?: string;
    quantity?: string;
    unit?: string;
    costType?: string;
    costAnalysisLineId?: string;
  };
}

function editableOrderLine(line: PurchaseOrderInvoiceDraftPreview["lines"][number], zeroTax: boolean): InvoiceLine {
  return {
    description: line.description,
    quantity: line.quantity,
    unitPrice: line.unitPrice,
    taxRate: zeroTax ? "0" : line.taxRate,
    discountPct: line.discountPct ?? "0",
    wbsNodeId: line.wbsNodeId ?? null,
    purchaseOrderLineId: line.purchaseOrderLineId ?? null,
    costAnalysisLineId: line.costAnalysisLineId ?? null,
    costType: line.costType ?? "MATERIAL",
  };
}

const DEFAULT_LINE: InvoiceLine = {
  description: "",
  quantity: "1",
  unitPrice: "",
  taxRate: "21",
  discountPct: "0",
  wbsNodeId: null,
  purchaseOrderLineId: null,
  costAnalysisLineId: null,
  costType: "MATERIAL",
};
const INVOICE_CURRENCY = "ARS";

function buildInitialLines(
  initialLine?: Props["initialLine"],
): InvoiceLine[] {
  if (
    !initialLine?.wbsNodeId &&
    !initialLine?.description &&
    !initialLine?.costType &&
    !initialLine?.costAnalysisLineId
  ) {
    return [{ ...DEFAULT_LINE }];
  }
  const costType =
    initialLine.costType === "LABOR" ||
    initialLine.costType === "EQUIPMENT" ||
    initialLine.costType === "MATERIAL" ||
    initialLine.costType === "SUBCONTRACT" ||
    initialLine.costType === "OTHER"
      ? initialLine.costType
      : "MATERIAL";
  return [
    {
      ...DEFAULT_LINE,
      description: initialLine.description ?? "",
      quantity: initialLine.quantity ?? "1",
      wbsNodeId: initialLine.wbsNodeId ?? null,
      costAnalysisLineId: initialLine.costAnalysisLineId ?? null,
      costType,
    },
  ];
}

export function SupplierInvoiceForm({
  projectId,
  companyFinanzas = false,
  suppliers,
  companyCountry = null,
  companyIvaCondition = null,
  poOptions = [],
  wbsOptions = [],
  treasuryAccounts = [],
  canPayNow = false,
  storageConfigured = false,
  captureScope,
  allowExample = false,
  deviceSession,
  onFileChange,
  confirmLeave,
  variant = "card",
  onCancel,
  onSuccess,
  onPendingChange,
  initialLine,
}: Props) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const { pending: isPending, run, isBusy } = useOperationalAction({ onError: setError, onPendingChange });
  const [previewPending, setPreviewPending] = useState(false);
  const [entryMode, setEntryMode] = useState<"manual" | "document">("manual");
  const [appliedPreview, setAppliedPreview] = useState<SupplierInvoiceDocumentPreview | null>(null);
  const [priceBasisKnown, setPriceBasisKnown] = useState(true);
  const [reviewedSnapshot, setReviewedSnapshot] = useState<string | null>(null);
  const [originalUrl, setOriginalUrl] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const completionRef = useRef<HTMLDivElement>(null);
  const orderSharesRef = useRef<HTMLDivElement>(null);
  const remainingIssueRef = useRef<HTMLParagraphElement>(null);
  const outcomeRef = useRef<HTMLDivElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const [assistedDocument, setAssistedDocument] = useState<File | null>(null);
  const [savedDraftId, setSavedDraftId] = useState<string | null>(null);
  const committedInvoice = useRef<string | null>(null);
  const [draftAttachmentError, setDraftAttachmentError] = useState<string | null>(null);
  const [draftResultUncertain, setDraftResultUncertain] = useState(false);
  const [retryDraft, setRetryDraft] = useState<DraftRetry | null>(null);
  const attempt = useManualDraftAttempt("invoice", [captureScope.tenantId, captureScope.actorUserId, captureScope.companyId, captureScope.projectId]);
  const [checkedAttempt, setCheckedAttempt] = useState<string | null>(null);
  const [unresolved, setUnresolved] = useState<InvoiceAttempt | null>(null);
  const [savedAttempt, setSavedAttempt] = useState<InvoiceAttempt | null>(null);
  const [differentMode, setDifferentMode] = useState<InvoiceAttempt | null>(null);
  const claimedId = useRef<string | null>(null);
  const [issueDate, setIssueDate] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [supplierContactId, setSupplierContactId] = useState("");
  const [invoiceLetter, setInvoiceLetter] = useState<InvoiceLetterCode | null>(null);
  const [letterTouched, setLetterTouched] = useState(false);
  const [pricesIncludeTax, setPricesIncludeTax] = useState(false);
  const [pricesIncludeTaxTouched, setPricesIncludeTaxTouched] = useState(false);
  const [selectedOrders, setSelectedOrders] = useState<SelectedInvoiceOrder[]>([]);
  const [quantities, setQuantities] = useState<SelectedQuantities>({});
  const [combinedRate, setCombinedRate] = useState(DEFAULT_IIBB_PERCEPTION_RATE_PCT);
  /** Project AP: explicit commitment vs direct cost ([D-102] / Phase 1). */
  const [apSpendMode, setApSpendMode] = useState<"AGAINST_PO" | "DIRECT">("DIRECT");
  const [orderAmounts, setOrderAmounts] = useState<Record<string, string>>({});
  const [confirmedOrderReview, setConfirmedOrderReview] = useState<string | null>(null);
  const [lines, setLines] = useState<InvoiceLine[]>(() => buildInitialLines(initialLine));
  const [iibbPerceptionRate, setIibbPerceptionRate] = useState(DEFAULT_IIBB_PERCEPTION_RATE_PCT);
  const [payNow, setPayNow] = useState(false);
  const [payAccountId, setPayAccountId] = useState("");
  const [payMethod, setPayMethod] = useState<SettlementMethodValue | "">("");
  const [attachment, setAttachment] = useState<File | null>(null);
  // Keep the underlying direct draft separate from the editable single-order lines,
  // including manual lines which have no purchaseOrderLineId to identify their source.
  const [orderEdit, setOrderEdit] = useState<{
    orderId: string; imported: boolean; lines: InvoiceLine[]; iibb: string; pricesIncludeTax: boolean; priceBasisTouched: boolean;
  } | null>(null);
  const [note, setNote] = useState("");

  const connection = useInvoiceConnection(captureScope, storageConfigured);
  const accessDenied = connection.reading === "session";
  const [example, setExample] = useState<ReturnType<typeof makeInvoiceExample> | null>(null);
  const [simulateOffline, setSimulateOffline] = useState(false);
  const offline = connection.offline || (allowExample && simulateOffline);
  const documentAvailable = allowExample || (storageConfigured && (offline || connection.reading !== "unavailable"));
  const exampleSelected = Boolean(example && example.file === attachment);
  // A disconnection can occur after the invoice was committed but before
  // receiving its ID. Protect the original before that first write on any path.
  const protectOriginal = Boolean(!accessDenied && deviceSession && attachment);
  const device = useInvoiceDeviceCopies(captureScope, accessDenied ? undefined : deviceSession,
    accessDenied ? null : attachment, protectOriginal, exampleSelected);
  const delivery = device.active?.delivery;
  const lockedCopy = Boolean(delivery && delivery.kind !== "pending");
  const pendingCheck = !savedDraftId && !draftResultUncertain && !lockedCopy
    ? differentMode ?? (checkedAttempt !== attempt.pendingId ? attempt.pendingInvoice : null) : null;
  const interrupted = unresolved ?? (delivery?.kind === "uncertain" ? delivery.attempt : null);
  const paused = offline || accessDenied ||
    (entryMode === "document" && storageConfigured && (connection.reading === "unreachable" || connection.reading === "checking"));
  const showCapture = entryMode === "document" || Boolean(attachment);
  const needsLocalCopy = offline || (device.fallback && connection.reading === "unreachable");

  useEffect(() => {
    if (device.active) onFileChange?.(true, true);
    if (isPending || !delivery || delivery.kind === "pending") return;
    if (delivery.kind === "uncertain" && !savedDraftId) setDraftResultUncertain(true);
    if (delivery.kind === "attachment" && !savedDraftId) {
      committedInvoice.current = delivery.invoiceId;
      setSavedDraftId(delivery.invoiceId);
      setSavedAttempt(delivery.attempt ?? null);
      setDraftAttachmentError("Retomaste una factura existente. Verificá si se adjuntó el original.");
    }
  }, [device.active, delivery, isPending, onFileChange, savedDraftId]);

  function chooseFile(file: File | null) {
    if (previewPending || isBusy() || savedDraftId || draftResultUncertain || assistedDocument) return;
    const incoming = file ? invoiceOriginal(file) : null;
    if (attachment && incoming && entryMode === "document") {
      const issue = supplierInvoiceDocumentFileError(incoming);
      if (issue) {
        setError("No se reemplazó el original. Elegí un PDF, JPEG, PNG o WebP de hasta 3 MiB.");
        return;
      }
    }
    setExample(null);
    setAttachment(incoming);
    onFileChange?.(Boolean(incoming));
    setError(null);
  }

  function startExample() {
    if (!allowExample || attachment || isBusy() || previewPending) return;
    try {
      const sample = makeInvoiceExample(suppliers);
      setExample(sample);
      setAttachment(sample.file);
      onFileChange?.(true);
      setError(null);
    } catch { setError("No se pudo abrir el ejemplo local."); }
  }

  function startReading() {
    if (apSpendMode !== "DIRECT" || isBusy() || previewPending) return;
    setPayNow(false);
    setPayAccountId("");
    setPayMethod("");
    setEntryMode("document");
    setError(null);
  }

  function returnToManual() {
    if (previewPending || isBusy()) return;
    if (exampleSelected) chooseFile(null);
    if (attachment && !exampleSelected && !storageConfigured) {
      setError("Descargá una copia y quitá el archivo antes de continuar. En esta demo el almacenamiento está desactivado.");
      return;
    }
    setSimulateOffline(false);
    setEntryMode("manual");
    setError(null);
  }

  useEffect(() => {
    // Release the in-memory original and any reading, keeping encrypted
    // recovery and outstanding submission keys intact for the rightful owner.
    if (!accessDenied) return;
    setAttachment(null);
    setAssistedDocument(null);
    setAppliedPreview(null);
    setReviewedSnapshot(null);
    setRetryDraft(null);
    setExample(null);
    onFileChange?.(false);
  }, [accessDenied, onFileChange]);

  useEffect(() => {
    if (!attachment || accessDenied) {
      setOriginalUrl(null);
      return;
    }
    const supported = ["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(attachment.type);
    const url = URL.createObjectURL(supported ? attachment : attachment.slice(0, attachment.size, "application/octet-stream"));
    setOriginalUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [attachment, accessDenied]);

  useEffect(() => { if (assistedDocument) completionRef.current?.focus(); }, [assistedDocument]);
  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);
  useEffect(() => {
    if (draftAttachmentError || draftResultUncertain) outcomeRef.current?.focus();
  }, [draftAttachmentError, draftResultUncertain]);

  function handlePreviewBusyChange(pending: boolean) {
    setPreviewPending(pending);
    // Same synchronous dialog guard as mutations; the two operations cannot overlap.
    onPendingChange?.(pending);
  }

  const selectedSupplier = useMemo(
    () => suppliers.find((s) => s.id === supplierContactId),
    [suppliers, supplierContactId],
  );
  const showLetter = Boolean(assistedDocument) || requiresArInvoiceLetter(companyCountry, selectedSupplier?.country ?? null);

  useEffect(() => {
    if (!supplierContactId || letterTouched) return;
    // Compra: emisor = proveedor, receptor = empresa
    const suggested = suggestInvoiceLetter({
      issuerIvaCondition: (selectedSupplier?.ivaCondition as IvaConditionCode | null | undefined) ?? null,
      receiverIvaCondition: (companyIvaCondition as IvaConditionCode | null) ?? null,
      receiverCountry: companyCountry,
    });
    setInvoiceLetter(suggested);
    if (!suggested) return;
    const nextRate = defaultTaxRateForInvoiceLetter(suggested);
    setLines((prev) =>
      prev.map((l) => ({
        ...l,
        taxRate:
          suggested === "C" || suggested === "E"
            ? "0"
            : isZeroIvaRate(l.taxRate)
              ? nextRate
              : l.taxRate,
      })),
    );
  }, [supplierContactId, selectedSupplier, companyIvaCondition, companyCountry, letterTouched]);

  useEffect(() => {
    if (pricesIncludeTaxTouched) return;
    setPricesIncludeTax(invoiceLetter === "B");
  }, [invoiceLetter, pricesIncludeTaxTouched]);

  const zeroTax = !assistedDocument && showLetter && (invoiceLetter === "C" || invoiceLetter === "E");
  const supportsPoPreview = Boolean(projectId) && !companyFinanzas;

  const availableOrders = useMemo(() => {
    const ids = new Set(suppliers.map(supplier => supplier.id));
    return poOptions.filter(order => ids.has(order.supplierContactId) && order.currency === INVOICE_CURRENCY);
  }, [poOptions, suppliers]);
  const filteredPOs = useMemo(() => availableOrders.filter(po => po.supplierContactId === supplierContactId),
    [availableOrders, supplierContactId]);
  const payeeOptions = useMemo(() => {
    if (apSpendMode === "DIRECT") return toSearchableOptions(suppliers);
    const eligible = new Set(availableOrders.map(order => order.supplierContactId));
    return toSearchableOptions(suppliers.filter(supplier => eligible.has(supplier.id)));
  }, [apSpendMode, availableOrders, suppliers]);

  const withOrders = supportsPoPreview && apSpendMode === "AGAINST_PO";
  const multipleOrders = withOrders && selectedOrders.length > 1;
  const manualOrigin = multipleOrders && orderEdit && lines.some(line => !line.purchaseOrderLineId)
    ? selectedOrders.find(order => order.id === orderEdit.orderId)
    : undefined;
  const singleOrder = withOrders && selectedOrders.length === 1 ? selectedOrders[0] : undefined;
  const purchaseOrderId = singleOrder?.id ?? null;
  const ordersReady = selectedOrders.length > 0 && selectedOrders.every(order =>
    filteredPOs.some(po => po.id === order.id) && order.supplierContactId === supplierContactId &&
    order.preview && (!multipleOrders || !orderCombinationIssue(order.preview)));
  const remainingIssue = ordersReady ? remainingOrderIssue(singleOrder?.preview, lines) : null;
  const candidates = useMemo(() => multipleOrders && ordersReady ? receivedOrderLines(selectedOrders) : [],
    [multipleOrders, ordersReady, selectedOrders]);
  const receivedLines = selectedOrderLines(candidates, quantities);
  const allOriginsIncluded = multipleOrders && ordersReady &&
    selectedOrders.every(order => receivedLines.some(line => line.purchaseOrderId === order.id));
  const orderReview = receivedLines.length ? reviewReceivedLines(receivedLines, combinedRate, invoiceLetter === "C" || invoiceLetter === "E") : null;
  const orderSplit = allOriginsIncluded && orderReview ? reviewOrderShares(orderReview.origins, orderAmounts, orderReview.iibbPerceptionAmount) : null;
  const orderSnapshot = orderSplit?.matches ? JSON.stringify([supplierContactId, invoiceLetter, receivedLines, combinedRate, orderSplit.allocations]) : null;
  const orderReviewConfirmed = orderSnapshot !== null && orderSnapshot === confirmedOrderReview;

  function rememberOrderEdit(order: SelectedInvoiceOrder, imported: boolean) {
    setOrderEdit({
      ...(orderEdit ?? { lines, iibb: iibbPerceptionRate, pricesIncludeTax, priceBasisTouched: pricesIncludeTaxTouched }),
      orderId: order.id, imported,
    });
  }

  function startManualEdit() {
    if (singleOrder && !orderEdit) rememberOrderEdit(singleOrder, false);
  }

  function importOrder(order: SelectedInvoiceOrder, source: PurchaseOrderInvoiceDraftPreview["lines"]) {
    if (!order.preview || !source.length) return;
    rememberOrderEdit(order, true);
    // Single-order drafts copy net prices and retain editable project/APU links.
    setPricesIncludeTaxTouched(true);
    setPricesIncludeTax(false);
    setIibbPerceptionRate(order.preview.iibbPerceptionRate?.trim() || DEFAULT_IIBB_PERCEPTION_RATE_PCT);
    setLines(source.map(line => editableOrderLine(line, zeroTax)));
  }

  function restoreManualLines() {
    if (!orderEdit) return;
    setLines(zeroTax ? orderEdit.lines.map(line => ({ ...line, taxRate: "0" })) : orderEdit.lines);
    setIibbPerceptionRate(orderEdit.iibb);
    setPricesIncludeTax(!zeroTax && orderEdit.pricesIncludeTax);
    setPricesIncludeTaxTouched(orderEdit.priceBasisTouched);
    setOrderEdit(null);
  }

  function clearOrderReview() {
    setOrderAmounts({});
    setConfirmedOrderReview(null);
    setPayNow(false);
    setError(null);
  }

  function resetOrderSelection() {
    restoreManualLines();
    setSelectedOrders([]);
    setQuantities({});
    clearOrderReview();
  }

  function changePayee(id: string) {
    if (id === supplierContactId) return;
    resetOrderSelection();
    setSupplierContactId(id);
    if (!id && !assistedDocument) setInvoiceLetter(null);
    setLetterTouched(Boolean(assistedDocument));
  }

  function selectApSpendMode(mode: typeof apSpendMode) {
    if (mode === apSpendMode || assistedDocument || previewPending || isBusy()) return;
    if (mode !== "DIRECT" && !availableOrders.some(po => po.supplierContactId === supplierContactId)) {
      changePayee("");
    }
    resetOrderSelection();
    setApSpendMode(mode);
  }

  function loadOrder(id: string) {
    if (!withOrders || !projectId || !supplierContactId || isBusy()) return;
    const option = filteredPOs.find(po => po.id === id);
    if (!option) return;
    const pending: SelectedInvoiceOrder = { id, code: option.code, supplierContactId };
    clearOrderReview();
    if (singleOrder && singleOrder.id !== id) {
      setCombinedRate(iibbPerceptionRate);
      // A manual draft may already exist when switching from Sin OC or a prefilled board.
      if (lines.some(line => line.description || line.wbsNodeId || line.unitPrice)) startManualEdit();
    }
    if (singleOrder && orderEdit?.imported && singleOrder.id !== id) {
      // A removed invoice line must not come back when adding a second order.
      const included = new Map(lines.map(line => [line.purchaseOrderLineId, line.quantity]));
      setQuantities(Object.fromEntries(receivedOrderLines([singleOrder]).map(line =>
        [line.purchaseOrderLineId, included.get(line.purchaseOrderLineId) ?? null])));
    }
    setSelectedOrders(current => [...current.filter(item => item.id !== id), pending]);
    // Object identity ties the response to this exact selection, even on remove/reselect.
    function finish(result: Pick<SelectedInvoiceOrder, "preview" | "error">) {
      setSelectedOrders(current => current.map(item => item === pending ? { ...item, ...result } : item));
    }
    void getPurchaseOrderInvoiceDraftPreviewAction(projectId, id).then(result => {
      if ("error" in result) return finish({ error: result.error });
      if (result.supplierContactId !== supplierContactId || result.currency !== INVOICE_CURRENCY) {
        return finish({ error: "La orden cambió de proveedor o moneda. Volvé a elegirla." });
      }
      finish({ preview: result });
    }).catch(() => finish({ error: "No se pudo consultar la orden de compra." }));
  }

  function toggleOrder(id: string) {
    if (isBusy() || !withOrders) return;
    const removed = selectedOrders.find(order => order.id === id);
    if (!removed) return loadOrder(id);
    const remaining = selectedOrders.filter(order => order.id !== id);
    if (!remaining.length) return resetOrderSelection();
    clearOrderReview();
    setSelectedOrders(remaining);
    if (remaining.length === 1) {
      const order = remaining[0]!;
      // Going back to one OC must also work when a second preview failed or is
      // still outstanding. Preserve edited single-order fields and partial quantities.
      const available = receivedOrderLines(remaining);
      const kept = selectedOrderLines(available, quantities);
      const hasSelection = available.some(line => quantities[line.purchaseOrderLineId] !== undefined);
      setQuantities({});
      if (orderEdit?.orderId === order.id) {
        if (!orderEdit.imported) return;
        const edited = lines.flatMap(line => {
          const quantity = line.purchaseOrderLineId ? quantities[line.purchaseOrderLineId] : undefined;
          return quantity === null ? [] : [{ ...line, quantity: quantity ?? line.quantity }];
        });
        const known = new Set(edited.map(line => line.purchaseOrderLineId));
        // An EDT change detaches the original item. Never append it a second
        // time by guessing its identity, but keep edits to still linked rows.
        const restored = edited.some(line => !line.purchaseOrderLineId)
          ? []
          : kept.filter(line => !known.has(line.purchaseOrderLineId));
        if (edited.length || restored.length) {
          setLines([...edited, ...restored.map(line => editableOrderLine(line, zeroTax))]);
        } else restoreManualLines();
      } else if (kept.length && (ordersReady || hasSelection)) importOrder(order, kept);
      else restoreManualLines();
    } else {
      if (orderEdit?.orderId === id) restoreManualLines();
      const next = { ...quantities };
      for (const line of receivedOrderLines([removed])) delete next[line.purchaseOrderLineId];
      setQuantities(next);
    }
  }

  const derivedClass = useMemo(() => {
    if (companyFinanzas || !projectId) {
      return classifySupplierInvoice({ projectId: null });
    }
    if (apSpendMode !== "DIRECT") {
      // Chip anticipa Compra comprometida aunque aún no haya OC elegida.
      return classifySupplierInvoice({
        projectId,
        purchaseOrderId,
        hasPoLineLink: true,
      });
    }
    return classifySupplierInvoice({
      projectId,
      purchaseOrderId: null,
      hasPoLineLink: false,
    });
  }, [companyFinanzas, projectId, apSpendMode, purchaseOrderId]);

  const compatibleAccounts = useMemo(
    () => treasuryAccounts.filter((a) => a.currency === INVOICE_CURRENCY),
    [treasuryAccounts],
  );
  const treasuryOptions = useMemo(
    () => toSearchableOptions(compatibleAccounts.map((a) => ({ id: a.id, label: a.label }))),
    [compatibleAccounts],
  );

  const showPayNow = Boolean(projectId) && !companyFinanzas && canPayNow && !assistedDocument && (!withOrders || ordersReady);
  const invoiceListHref = companyFinanzas ? "/finanzas/facturas-proveedor" : `/proyectos/${projectId}/facturas-proveedor`;
  const showForm = entryMode === "manual" || Boolean(assistedDocument);
  const documentReview = getSupplierInvoiceDocumentReview({
    supplierContactId, invoiceLetter, requireLetter: showLetter, issueDate, dueDate,
    pricesIncludeTax: priceBasisKnown ? pricesIncludeTax : null,
    iibbPerceptionRate, lines, requireWbs: supportsPoPreview,
  });
  const currentReviewSnapshot = JSON.stringify({ supplierContactId, invoiceLetter, issueDate, dueDate, pricesIncludeTax, priceBasisKnown, iibbPerceptionRate, lines, note });
  const documentReviewed = reviewedSnapshot === currentReviewSnapshot;

  useEffect(() => {
    // An edit consumes the confirmation, even if a later edit restores the old value.
    if (reviewedSnapshot !== null && reviewedSnapshot !== currentReviewSnapshot) {
      setReviewedSnapshot(null);
    }
  }, [currentReviewSnapshot, reviewedSnapshot]);

  function focusCompletionTarget(target: string) {
    const element = formRef.current?.querySelector<HTMLElement>(`[id="${target}"]`);
    const control = element?.matches("input,button") ? element : element?.querySelector<HTMLElement>("input,button,[tabindex]");
    (control ?? element)?.focus();
  }

  function applyDocumentPreview(preview: SupplierInvoiceDocumentPreview, file: File) {
    if (isBusy() || savedDraftId || draftResultUncertain || purchaseOrderId || apSpendMode !== "DIRECT" ||
        entryMode !== "document" || !file || attachment !== file || paused || invoiceOffline()) return;
    const values = mapSupplierInvoiceDocumentPrefill(preview);
    if (!values) { setError("La propuesta requiere carga manual. Revisá los campos no identificados."); return; }
    const { automatic } = invoiceSupplierChoice(preview, suppliers, supplierContactId);
    setSupplierContactId(automatic?.id ?? "");
    setLetterTouched(true);
    setPricesIncludeTaxTouched(true);
    setInvoiceLetter(values.invoiceLetter);
    setIssueDate(values.issueDate);
    setDueDate(values.dueDate);
    setPriceBasisKnown(values.pricesIncludeTax !== null);
    setPricesIncludeTax(values.pricesIncludeTax ?? false);
    setIibbPerceptionRate(values.iibbPerceptionRate);
    setLines(values.lines);
    setNote("");
    setPayNow(false);
    setAttachment(file);
    setAssistedDocument(file);
    setAppliedPreview(preview);
    setReviewedSnapshot(null);
    setError(null);
  }

  function openDraft(invoiceId: string) {
    try {
      onSuccess?.();
      router.push(`${invoiceListHref}/${invoiceId}`);
    } catch {
      setError("La factura quedó guardada. No se pudo abrir el detalle.");
    }
  }

  async function clearLocalOriginal() {
    await device.clearAfterUpload().catch(() => toast.warning("La factura quedó guardada. Revisá la copia que quedó en este dispositivo."));
  }

  function completeAttempt(intent?: InvoiceAttempt | null) {
    if (intent && (claimedId.current === intent.id || attempt.pendingId === intent.id)) {
      attempt.complete();
      claimedId.current = null;
    }
  }

  async function claimAttempt(kind: InvoiceAttemptKind) {
    const restored = delivery?.kind === "pending" ? delivery.attempt : null;
    const current = restored ?? await attempt.claimInvoice(kind);
    if (!restored) claimedId.current = current.id;
    if (current.kind !== kind) {
      setDifferentMode(current);
      setError("El intento anterior era «" + invoiceModes[current.kind] + "». Comprobá el resultado antes de cambiar de operación.");
      return null;
    }
    return current;
  }

  async function checkInvoice(intent: InvoiceAttempt, resumeOriginal: boolean) {
    if (paused || invoiceOffline()) return;
    setError(null);
    const result = await recoverSupplierInvoiceAttemptAction(companyFinanzas ? null : projectId ?? null, {
      kind: intent.kind, idempotencyKey: intent.id, sourceSha256: resumeOriginal ? await invoiceSourceSha256(attachment) : null,
      ...(includesPayment(intent) ? { paymentKey: intent.paymentKey } : {}),
    }, captureScope);
    if ("error" in result) { setError(result.error); return; }
    if (!result.id) {
      // The first request could still arrive later. Keep the exact same keys.
      if (resumeOriginal && attachment && delivery?.kind === "uncertain") {
        await device.transition({ kind: "pending", attempt: intent });
      }
      setUnresolved(null);
      setDraftResultUncertain(false);
      setCheckedAttempt(intent.id);
      setDifferentMode(null);
      setError("Todavía no figura la factura. Revisá los datos y usá «" + invoiceModes[intent.kind] + "» para reintentar el mismo guardado.");
      return;
    }
    if (resumeOriginal && attachment) {
      if (delivery?.kind === "pending") await device.transition({ kind: "uncertain", attempt: intent });
      await device.transition({ kind: "attachment", invoiceId: result.id, uploadKey: intent.uploadKey, attempt: intent });
      committedInvoice.current = result.id;
      setSavedDraftId(result.id);
      setSavedAttempt(intent);
      setDraftAttachmentError("Falta confirmar la subida del original.");
      setUnresolved(null);
      setDraftResultUncertain(false);
      return;
    }
    if (confirmLeave && !confirmLeave()) return;
    committedInvoice.current = result.id;
    setSavedDraftId(result.id);
    setSavedAttempt(intent);
    setUnresolved(null);
    setDraftResultUncertain(false);
    completeAttempt(intent);
    openDraft(result.id);
  }

  async function saveInvoice(create: DraftWrite, intent?: InvoiceAttempt) {
    if (committedInvoice.current && !savedDraftId) return;
    if (attachment && !await connection.canSubmitFile()) return;
    if (attachment && !storageConfigured) { setError("El almacenamiento no está disponible. Conservá el original."); return; }
    const current = intent ?? savedAttempt;
    const uploadKey = delivery?.kind === "attachment" ? delivery.uploadKey : current?.uploadKey;
    if ((!savedDraftId && !current) || (attachment && !uploadKey)) {
      setError("No se recuperó el intento de guardado. Revisá las facturas antes de continuar.");
      return;
    }
    setError(null);
    if (!savedDraftId && current && delivery?.kind !== "uncertain") await device.transition({ kind: "uncertain", attempt: current });
    const result = await submitSupplierInvoiceDraft({
      knownInvoiceId: savedDraftId, create,
      onCreated: invoiceId => {
        committedInvoice.current = invoiceId;
        setSavedAttempt(current);
        setSavedDraftId(invoiceId);
      },
      upload: async invoiceId => {
        if (!attachment || !uploadKey) return null;
        if ((!savedDraftId || delivery?.kind === "uncertain") && current) {
          await device.transition({ kind: "attachment", invoiceId, uploadKey, attempt: current });
        }
        if (invoiceOffline()) return { error: "Sin conexión. Volvé a intentar el adjunto cuando tengas señal." };
        return clientUploadDocument({
          file: attachment, projectId: companyFinanzas ? null : projectId ?? null,
          category: "INVOICE", linkedEntityType: "SUPPLIER_INVOICE", linkedEntityId: invoiceId,
          idempotencyKey: uploadKey, invoiceScope: JSON.stringify(captureScope),
        }).catch(() => ({ error: "Se perdió la conexión durante la subida" }));
      },
    });
    if (result.kind === "uncertain") {
      // Only a draft may be replayed directly from the frozen in-memory
      // request. A payment always requires a read-only check first.
      setRetryDraft(current && !includesPayment(current) ? { create, intent: current } : null);
      setUnresolved(current);
      setDraftResultUncertain(true);
      return;
    }
    setRetryDraft(null);
    setUnresolved(null);
    setDraftResultUncertain(false);
    if (result.kind === "saved") {
      await clearLocalOriginal();
      completeAttempt(current);
      setDraftAttachmentError(null);
      const label = includesPayment(current) ? "Factura registrada" : "Borrador guardado";
      toast.success(attachment ? label + " con el comprobante adjunto." : label + ".");
      openDraft(result.invoiceId);
    } else if (result.kind === "attachment_failed") {
      setDraftAttachmentError(result.error);
    } else {
      await device.transition({ kind: "pending" });
      setError(result.error);
    }
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (committedInvoice.current || isBusy() || previewPending || savedDraftId || draftResultUncertain || pendingCheck || !showForm || exampleSelected || device.busy || lockedCopy) return;
    if (paused || invoiceOffline()) {
      setError("Esperá a tener conexión y acceso a esta empresa para guardar.");
      return;
    }
    setError(null);
    if (!reportInvalidDecimalInputs(e.currentTarget)) return;
    if (assistedDocument && (documentReview.pending.length || !documentReviewed)) {
      setError("Completá los datos pendientes y confirmá la revisión contra el original antes de guardar.");
      return;
    }
    if (assistedDocument && (!attachment || attachment !== assistedDocument || !storageConfigured)) {
      setError("Conservá el comprobante original para adjuntarlo al borrador.");
      return;
    }
    if (!payeeOptions.some(option => option.value === supplierContactId)) {
      setError(apSpendMode === "DIRECT" ? "Elegí un proveedor o empleado." : "Elegí un proveedor con órdenes disponibles.");
      return;
    }
    if (withOrders && !ordersReady) {
      setError("Elegí las órdenes del proveedor y revisá que estén disponibles.");
      return;
    }
    if (remainingIssue) {
      remainingIssueRef.current?.focus();
      return;
    }
    if (showLetter && !invoiceLetter) {
      setError("Seleccioná el comprobante (A, B, C o E)");
      return;
    }
    const fd = new FormData(e.currentTarget);
    const payment = payNow && showPayNow ? {
      accountId: payAccountId, paymentDate: String(fd.get("paymentDate") || issueDate),
      payFullBalance: true as const, notes: null, paymentMethod: payMethod || null,
      reference: String(fd.get("reference") ?? "").trim() || null,
    } : undefined;
    if (payment && !payment.accountId) { setError("Seleccioná la cuenta de pago"); return; }
    if (payment && !/^\d{4}-\d{2}-\d{2}$/.test(payment.paymentDate)) { setError("Fecha de pago inválida"); return; }
    if (multipleOrders && projectId) {
      if (!orderReview || !orderSplit || !orderReviewConfirmed) {
        setError("Elegí renglones de al menos dos OC y confirmá el reparto antes de guardar.");
        return;
      }
      void run(async () => {
        const sourceSha256 = await invoiceSourceSha256(attachment);
        const intent = await claimAttempt(payment ? "ORDERS_PAID" : "ORDERS");
        if (!intent) return;
        await saveInvoice(() => createProjectOrderInvoiceAction(projectId, {
          idempotencyKey: intent.id, supplierContactId, issueDate, dueDate, invoiceLetter,
          notes: String(fd.get("notes") ?? "").trim() || null, iibbPerceptionRate: combinedRate,
          lines: receivedLines.map(({ purchaseOrderId, purchaseOrderLineId, quantity }) => ({ purchaseOrderId, purchaseOrderLineId, quantity })),
          allocations: orderSplit.allocations, reviewedTotal: orderReview.totalAmount,
          payNow: payment ? { ...payment, idempotencyKey: intent.paymentKey } : undefined,
        }, captureScope, sourceSha256), intent);
      });
      return;
    }
    if (lines.some((l) => !l.description.trim() || !l.quantity || !l.unitPrice)) {
      setError("Completar descripción, cantidad y precio en todas las líneas");
      return;
    }
    if (projectId && !companyFinanzas && lines.some((l) => !l.wbsNodeId)) {
      setError("Cada línea debe imputar a una partida EDT");
      return;
    }
    const letterPayload = showLetter ? invoiceLetter : null;
    const forceZeroTax = letterPayload === "C" || letterPayload === "E";
    const pricesIncludeTaxPayload = forceZeroTax ? false : pricesIncludeTax;
    void run(async () => {
      const sourceSha256 = await invoiceSourceSha256(attachment);
      if (!companyFinanzas && !projectId) {
        setError("Configuración inválida del formulario");
        return;
      }
      const intent = await claimAttempt(payment ? "PAID" : "MANUAL");
      if (!intent) return;
      if (payment && projectId) {
        await saveInvoice(() => registerProjectApExpenseAction(projectId, {
          idempotencyKey: intent.id,
          supplierContactId,
          issueDate,
          dueDate: fd.get("dueDate") as string,
          currency: INVOICE_CURRENCY,
          invoiceLetter: letterPayload,
          pricesIncludeTax: pricesIncludeTaxPayload,
          notes: (fd.get("notes") as string) || null,
          purchaseOrderId: apSpendMode === "AGAINST_PO" ? purchaseOrderId : null,
          iibbPerceptionRate,
          lines: lines.map((l, i) => ({
            ...l,
            taxRate: forceZeroTax ? "0" : l.taxRate,
            sortOrder: i,
            purchaseOrderLineId: apSpendMode === "DIRECT" ? null : l.purchaseOrderLineId,
          })),
          payNow: { ...payment, idempotencyKey: intent.paymentKey },
        }, captureScope, sourceSha256), intent);
        return;
      }

      const draft = {
        manualAttempt: { idempotencyKey: intent.id, sourceSha256 },
        supplierContactId,
        issueDate: fd.get("issueDate") as string,
        dueDate: fd.get("dueDate") as string,
        currency: INVOICE_CURRENCY,
        invoiceLetter: letterPayload,
        pricesIncludeTax: pricesIncludeTaxPayload,
        notes: (fd.get("notes") as string) || null,
        internalNotes: null,
        purchaseOrderId: apSpendMode === "AGAINST_PO" ? purchaseOrderId : null,
        iibbPerceptionRate,
        lines: lines.map((l, i) => ({
          ...l,
          taxRate: forceZeroTax ? "0" : l.taxRate,
          sortOrder: i,
          purchaseOrderLineId: apSpendMode === "DIRECT" ? null : l.purchaseOrderLineId,
        })),
      };
      await saveInvoice(() => !companyFinanzas && projectId
        ? createSupplierInvoiceAction(projectId, { projectId, ...draft }, captureScope)
        : createCompanySupplierInvoiceAction(draft, captureScope), intent);
    });
  }

  if (accessDenied) return (
    <div className="space-y-3 px-4 py-3 sm:px-6">
      <p role="alert" className="rounded-lg border border-destructive/40 px-3 py-2 text-sm">
        No pudimos validar tu sesión o tu acceso a esta empresa y obra. Volvé a abrir Nueva factura con la cuenta y el destino originales.
      </p>
      <Button type="button" className="min-h-11" variant="outline" disabled={isPending}
        onClick={() => (onCancel ?? (() => router.back()))()}>Cerrar</Button>
    </div>
  );

  return (
    <div className={variant === "card" ? "rounded-lg border bg-card p-5 sm:p-6" : undefined}>
      <form ref={formRef} onSubmit={handleSubmit} className={cn("min-w-0", variant === "plain" && "px-4 pt-4 sm:px-6")}>
        {error && (
          <p ref={errorRef} tabIndex={-1} role="alert" className="mb-3 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>
        )}
        {pendingCheck && (
          <div role="status" className="mb-3 space-y-2 rounded-md border p-3 text-sm">
            <p>Quedó sin confirmar «{invoiceModes[pendingCheck.kind]}». Comprobá si la factura ya se creó o retomá el original guardado.</p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" disabled={isPending || paused || device.busy} onClick={() => void run(() => checkInvoice(pendingCheck, Boolean(attachment)))}>Comprobar guardado</Button>
              {!delivery?.attempt && <Button type="button" variant="outline" disabled={isPending || offline} onClick={() => {
                if (!isBusy() && window.confirm("¿Ya revisaste el listado y querés cargar otra factura? El intento anterior puede haberse guardado.")) {
                  attempt.reset();
                  setDifferentMode(null);
                  setError(null);
                }
              }}>Es otra factura</Button>}
            </div>
          </div>
        )}

        {!offline && (storageConfigured || allowExample) && deviceSession && apSpendMode === "DIRECT" && !deviceSession.access && (
          deviceSession.loading ? !attachment && entryMode === "document" && (
            <p role="status" className="mb-2 text-sm text-muted-foreground">Preparando este dispositivo para trabajar sin señal…</p>
          ) : (
            <div role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
              <span>No pudimos acceder a las copias de este dispositivo.</span>
              <Button type="button" variant="outline" disabled={isPending} onClick={deviceSession.retry}>Reintentar acceso</Button>
            </div>
          )
        )}
        {!attachment && !offline && apSpendMode === "DIRECT" && <>
          {device.damaged && <p role="alert" className="mb-3 text-sm text-destructive">No se pudieron recuperar todas las copias de este dispositivo. Conservá los originales.</p>}
          <InvoiceDeviceList copies={device.copies} busy={isPending} onRestore={copy => {
            if (isBusy() || invoiceOffline()) return;
            void run(async () => {
              const result = await device.restore(copy).catch(() => null);
              if (!result) { setError("No pudimos recuperar el archivo. Revisá el acceso y volvé a abrir Nueva factura."); return; }
              const { file, copy: restored } = result;
              if (restored.example && !allowExample) throw new Error("El ejemplo sólo está disponible en la demo local.");
              setPayNow(false);
              setPayAccountId("");
              setPayMethod("");
              setEntryMode("document");
              setExample(restored.example ? { file, preview: makeInvoiceExample(suppliers).preview } : null);
              setAttachment(file);
              onFileChange?.(true, true);
              setError(null);
            });
          }} onDiscard={copy => { if (!isBusy()) void run(() => device.discard(copy)); }} />
        </>}
        {(showCapture || offline) && (
          <div className="mb-3 min-w-0 space-y-2 empty:hidden">
            {allowExample && entryMode === "document" && <div className="flex flex-wrap items-center justify-between gap-x-3 rounded-lg border border-dashed px-3 py-1 text-xs text-muted-foreground">
              <span>Demo local · Lectura simulada con el ejemplo. No crea facturas.</span>
              {!connection.offline && <button type="button" disabled={isPending || previewPending} className="min-h-10 shrink-0 font-medium text-foreground underline underline-offset-4" onClick={() => {
                  if (simulateOffline && !deviceSession?.access) deviceSession?.retry();
                  setSimulateOffline(!simulateOffline);
                }}>
                {simulateOffline ? "Volver a conectar" : "Probar sin señal"}
              </button>}
            </div>}
            {device.busy ? (
              <p role="status" className="rounded-md bg-muted px-3 py-2 text-sm">Protegiendo el original en este dispositivo… Esperá antes de cerrar.</p>
            ) : device.active && !lockedCopy ? (
              <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-100">
                <p className="font-medium">{offline ? "Sin conexión · " : ""}Original guardado en este dispositivo</p>
                <p className="text-xs leading-5">Podés cerrar. Con señal, volvé a Nueva factura {companyFinanzas ? "en esta empresa" : "en esta obra"} y elegí Retomar. Solo se conserva el archivo cifrado.</p>
                {offline && attachment && originalUrl && <a className="inline-flex min-h-11 items-center gap-2 font-medium underline" href={originalUrl} download={attachment.name}>
                  <Download aria-hidden className="size-4" />Descargar copia
                </a>}
              </div>
            ) : needsLocalCopy ? (
              <InvoiceOfflineCopy file={attachment} originalUrl={originalUrl} disconnected={offline} />
            ) : device.fallback ? (
              <p role="alert" className="text-sm text-amber-900 dark:text-amber-200">No se pudo guardar una copia en este dispositivo. Conservá el original antes de cerrar.</p>
            ) : null}
            {!offline && (connection.reading === "unreachable" ? (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
                <span>No pudimos conectar con Bloqer.{!device.active && !needsLocalCopy && " Mantené esta ventana abierta."}</span>
                <Button type="button" variant="outline" disabled={isPending} onClick={connection.retry}>Revisar conexión</Button>
              </div>
            ) : connection.resumed && attachment && connection.reading === "ready" ? (
              <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">Volvió la conexión. Podés continuar con esta factura. No se envió el archivo al reconectar.</p>
            ) : null)}
            {attachment && originalUrl && !needsLocalCopy && (paused || draftAttachmentError || draftResultUncertain || assistedDocument || (entryMode === "document" && connection.reading === "unavailable" && !exampleSelected)) && (
              <a className="inline-flex min-h-11 items-center gap-1.5 text-sm underline" href={originalUrl} download={attachment.name}>
                <Download className="size-4" aria-hidden/>Descargar copia
              </a>
            )}
          </div>
        )}

        <fieldset disabled={isPending || Boolean(savedDraftId) || draftResultUncertain || Boolean(pendingCheck && !offline)} aria-busy={isPending || previewPending} className="min-w-0 space-y-4">
        {!assistedDocument && (
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            {entryMode === "document" ? (
              <>
              <button type="button" className="inline-flex min-h-10 items-center gap-2 rounded-md text-sm font-medium hover:underline"
                disabled={previewPending || isPending} onClick={returnToManual}>
                <ArrowLeft className="size-4" aria-hidden />Carga manual
              </button>
              {attachment && <div className="min-w-0 max-w-full sm:max-w-sm">
                <DocumentUploadZone compact preserveOnInvalid selectedFile={attachment} onFileSelect={chooseFile} onValidationError={setError}
                  fileInputAccept=".pdf,.jpg,.jpeg,.png,.webp" formatsHint="PDF, JPEG, PNG o WebP · hasta 3 MiB"
                  disabled={isPending || previewPending || Boolean(savedDraftId) || draftResultUncertain} />
              </div>}
              </>
            ) : supportsPoPreview ? (
              <div role="group" aria-label="Origen de la factura" className="grid w-full grid-cols-2 gap-1 rounded-lg bg-muted p-1 sm:w-auto">
                {([
                  ["DIRECT", "Sin OC"],
                  ["AGAINST_PO", "Con OC"],
                ] as const).map(([value, label]) => (
                  <button key={value} type="button" aria-pressed={apSpendMode === value}
                    disabled={isPending || previewPending} onClick={() => selectApSpendMode(value)}
                    className={cn("min-h-10 rounded-md px-2 text-sm transition-colors focus-visible:outline focus-visible:outline-2 sm:min-h-8 sm:px-2.5 lg:px-4",
                      apSpendMode === value ? "bg-background font-semibold text-foreground shadow-sm ring-1 ring-border" : "font-medium text-muted-foreground hover:text-foreground")}>
                    {label}
                  </button>
                ))}
              </div>
            ) : (
              <DocumentClassCreateHint variant="inline" showPrefix={false} classLabel={derivedClass.classLabel} classFamily={derivedClass.family} />
            )}
            {entryMode === "manual" && (storageConfigured || allowExample) && (
              <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5 sm:ml-auto">
                {documentAvailable && apSpendMode === "DIRECT" && (
                  <button type="button" disabled={isPending || previewPending} onClick={startReading}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-sky-200 bg-sky-50 px-2 text-sm sm:px-3 font-medium text-sky-900 hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-200 dark:hover:bg-sky-950 sm:min-h-9">
                    <ScanLine className="size-4" aria-hidden /><span>Desde un comprobante</span><span className="sr-only"> PDF o foto</span>
                  </button>
                )}
                {storageConfigured && <div className="min-w-0 max-w-full sm:max-w-xs">
                  <DocumentUploadZone compact preserveOnInvalid selectedFile={attachment} onFileSelect={chooseFile} onValidationError={setError}
                    disabled={isPending || previewPending || Boolean(savedDraftId) || draftResultUncertain} />
                </div>}
              </div>
            )}
          </div>
        )}

        {!assistedDocument && entryMode === "document" && (
          <section aria-label="Carga desde PDF o imagen" className="min-w-0 space-y-4">
            {!attachment && <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-lg font-semibold tracking-tight">Factura desde PDF o foto</h3>
                <p className="mt-1 text-sm text-muted-foreground">Sin OC · ARS · Revisá los datos antes de guardar el borrador.</p>
              </div>
              {allowExample && <Button type="button" variant="outline" className="min-h-11" onClick={startExample}>Probar con un ejemplo</Button>}
            </div>
            <DocumentUploadZone preserveOnInvalid selectedFile={attachment} onFileSelect={chooseFile} onValidationError={setError}
              fileInputAccept=".pdf,.jpg,.jpeg,.png,.webp" formatsHint="PDF, JPEG, PNG o WebP · hasta 3 MiB"
              disabled={isPending || previewPending || Boolean(savedDraftId) || draftResultUncertain} />
            </>}
            {attachment && !offline && connection.reading === "unavailable" && !exampleSelected &&
              <p role="status" className="text-sm text-muted-foreground">{allowExample ? "La demo no procesa archivos propios. Quitá el archivo para probar con el ejemplo." : "La lectura está deshabilitada. Podés adjuntar el original y seguir con la carga manual."}</p>}
            {attachment && <SupplierInvoiceDocumentAssistant
              file={attachment} originalUrl={originalUrl} projectId={companyFinanzas ? undefined : projectId}
              captureScope={captureScope} suppliers={suppliers} selectedPayee={supplierContactId}
              example={exampleSelected ? example : null}
              offline={offline}
              disabled={paused || lockedCopy || (!exampleSelected && connection.reading !== "ready") || isPending || Boolean(savedDraftId) || draftResultUncertain || apSpendMode !== "DIRECT"}
              onApply={applyDocumentPreview} onBusyChange={handlePreviewBusyChange} onAccessDenied={connection.denyAccess} onManual={returnToManual}
            />}
          </section>
        )}

        <fieldset hidden={!showForm} disabled={!showForm || previewPending} className="min-w-0 space-y-3">
        {assistedDocument ? <div ref={completionRef} tabIndex={-1} className="space-y-3 rounded-lg border bg-muted/20 p-3 sm:p-4 focus:outline-none" aria-label="Completar factura desde comprobante">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0"><h3 className="font-semibold">Completá y revisá la factura</h3><p className="mt-1 break-all text-xs text-muted-foreground">Original: {assistedDocument.name}</p></div>
            {originalUrl ? <a href={originalUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 shrink-0 items-center text-sm text-primary underline underline-offset-4">Ver original (otra pestaña)</a> : null}
          </div>
          {appliedPreview && <InvoiceSupplierChoice preview={appliedPreview} suppliers={suppliers} selected={supplierContactId} onSelect={changePayee} />}
          <p className="text-xs text-muted-foreground">{exampleSelected ? "Esta práctica no genera una factura." : "Todavía no está guardada. Revisá si ya existe en el listado antes de continuar."}</p>
          {documentReview.pending.length ? <div className="space-y-1"><p className="text-sm font-medium">Pendientes para guardar</p><ul className="space-y-1">{documentReview.pending.map(({ label, target }) => <li key={label}><button type="button" onClick={() => focusCompletionTarget(target)} className="min-h-11 text-left text-sm text-primary underline underline-offset-4">{label}</button></li>)}</ul></div> : <p className="text-sm">Datos completos. Compará los importes con el original y confirmá la revisión al pie.</p>}
        </div> : null}
        <div className={cn("grid min-w-0 grid-cols-2 gap-3 max-[360px]:grid-cols-1 [&_label]:flex [&_label]:min-h-5 [&_label]:items-center",
          showLetter ? "min-[820px]:grid-cols-[minmax(0,1fr)_7.5rem_9rem_10.5rem] lg:grid-cols-[minmax(0,1fr)_9rem_10rem_11.5rem]"
            : "min-[680px]:grid-cols-[minmax(0,1fr)_9rem_10.5rem]")}>
          <div className={cn("min-w-0 space-y-1.5", showLetter ? "max-[820px]:col-span-full" : "max-[680px]:col-span-full")}>
            <Label htmlFor="invoice-payee" className="max-sm:text-xs">{apSpendMode === "DIRECT" ? "Proveedor o empleado" : "Proveedor"}</Label>
            {payeeOptions.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {apSpendMode === "DIRECT" ? "No hay proveedores ni empleados activos en el Directorio." : "No hay proveedores con órdenes disponibles en ARS."}
              </p>
            ) : (
              <SearchableCombobox id="invoice-payee" options={payeeOptions}
                value={supplierContactId} onValueChange={changePayee} allowClear={apSpendMode !== "DIRECT"}
                className={selectedSupplier ? "h-auto min-h-10 text-left [&>span]:whitespace-normal [&>span]:break-words" : undefined}
                placeholder="Buscar…"
                searchPlaceholder={CONTACT_PICKER_SEARCH_PLACEHOLDER}
                emptyText="No hay coincidencias." popoverWidth="wide" />
            )}
          </div>

          {showLetter ? (
            <InvoiceLetterSelect
              id="invoiceLetter"
              label="Letra"
              className="min-w-0 max-[820px]:col-span-full"
              placeholder="Elegir…"
              value={invoiceLetter}
              required
              onValueChange={(v) => {
                setConfirmedOrderReview(null);
                setLetterTouched(true);
                setInvoiceLetter(v);
                if (assistedDocument) return;
                if (v === "C" || v === "E") {
                  setPricesIncludeTax(false);
                } else if (!pricesIncludeTaxTouched) {
                  setPricesIncludeTax(v === "B");
                }
                if (!v) return;
                const nextRate = defaultTaxRateForInvoiceLetter(v);
                setLines((prev) =>
                  prev.map((l) => ({
                    ...l,
                    taxRate:
                      v === "C" || v === "E"
                        ? "0"
                        : isZeroIvaRate(l.taxRate)
                          ? nextRate
                          : l.taxRate,
                  })),
                );
              }}
            />
          ) : null}

          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="issueDate">Emisión</Label>
            <Input id="issueDate" name="issueDate" className="min-w-0 px-2 text-sm" type="date" required value={issueDate} onChange={(event) => setIssueDate(event.target.value)} />
          </div>
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="dueDate">Vencimiento</Label>
            <Input id="dueDate" name="dueDate" className="min-w-0 px-2 text-sm" type="date" required value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
            {issueDate && dueDate !== issueDate && (
              <button type="button" className="min-h-7 text-xs font-medium text-sky-700 hover:underline dark:text-sky-300"
                title="Usar la fecha de emisión como vencimiento" onClick={() => setDueDate(issueDate)}>Mismo día</button>
            )}
          </div>
        </div>
        {withOrders && projectId && (supplierContactId ? (
          <InvoiceOrderPicker key={supplierContactId} projectId={projectId} orders={filteredPOs} selected={selectedOrders}
            onToggle={toggleOrder} onRetry={loadOrder} imported={Boolean(orderEdit?.imported)}
            onImport={() => {
              if (ordersReady && singleOrder?.preview) importOrder(singleOrder, singleOrder.preview.lines);
            }} />
        ) : <p className="text-sm text-muted-foreground">
          {payeeOptions.length > 0 && "Elegí el proveedor para ver sus órdenes en ARS. "}Para otra moneda, abrí la orden y usá su panel de facturación.
        </p>)}
        {remainingIssue && <p ref={remainingIssueRef} tabIndex={-1} role="status"
          className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
          {remainingIssue}
        </p>}
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
          {assistedDocument ? (
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="document-price-basis">¿Los precios unitarios incluyen IVA?</Label>
              <Select value={priceBasisKnown ? pricesIncludeTax ? "gross" : "net" : ""} onValueChange={(value) => { setPricesIncludeTaxTouched(true); setPriceBasisKnown(true); setPricesIncludeTax(value === "gross"); }}>
                <SelectTrigger id="document-price-basis" className="min-h-11"><SelectValue placeholder="Seleccioná según el original" /></SelectTrigger>
                <SelectContent><SelectItem value="net">No, son precios sin IVA</SelectItem><SelectItem value="gross">Sí, son precios con IVA</SelectItem></SelectContent>
              </Select>
            </div>
          ) : withOrders && !ordersReady ? null : zeroTax ? <p className="text-sm text-muted-foreground">Factura {invoiceLetter} · Sin IVA</p>
            : multipleOrders ? null
            : <PricesIncludeTaxCheckbox checked={pricesIncludeTax} onCheckedChange={(v) => { startManualEdit(); setPricesIncludeTaxTouched(true); setPricesIncludeTax(v); }} />}
          {showLetter && invoiceLetter && !zeroTax && (
            <details className="text-xs text-muted-foreground open:basis-full">
              <summary className="cursor-pointer hover:text-foreground">IVA en factura {invoiceLetter}</summary>
              <p className="pt-1">{invoiceLetterHint(invoiceLetter)}</p>
            </details>
          )}
          {supportsPoPreview && <DocumentClassCreateHint variant="inline" className="sm:ml-auto" showPrefix={false} classLabel={derivedClass.classLabel} classFamily={derivedClass.family} />}
        </div>
        {(!withOrders || ordersReady) && <div id="invoice-lines" tabIndex={-1} className="min-w-0 border-t pt-3">
          {multipleOrders ? <div className="space-y-3">
            {manualOrigin && <p role="status" className="text-sm text-muted-foreground">
              Al combinar órdenes se usan los renglones recibidos. Si volvés a dejar solo {manualOrigin.code}, recuperás tu carga manual.
            </p>}
            <ReceivedOrderLinePicker candidates={candidates} quantities={quantities}
              onChange={next => { setQuantities(next); setConfirmedOrderReview(null); }} />
            {!allOriginsIncluded && <p role="status" className="text-sm text-muted-foreground">
              Incluí al menos un renglón de cada orden o desmarcá la orden que no corresponda.
            </p>}
            {receivedLines.length > 0 && <>
              <DocumentTaxTotalsFooter compactCurrency={INVOICE_CURRENCY} subtotal={orderReview?.subtotal ?? "0"} taxAmount={orderReview?.taxAmount ?? "0"}
                iibbPerceptionRate={combinedRate} incomplete={!orderReview}
                onIibbPerceptionRateChange={value => { setCombinedRate(value); setConfirmedOrderReview(null); }} />
              {!orderReview && <p role="status" className="text-sm text-destructive">Revisá las cantidades y la alícuota. Cada cantidad debe estar dentro de lo recibido disponible.</p>}
              {orderReview && allOriginsIncluded && <div ref={orderSharesRef} className="space-y-3" tabIndex={-1}>
                <InvoiceOrderShareFields origins={orderReview.origins} header={orderReview.iibbPerceptionAmount} currency={INVOICE_CURRENCY}
                  values={orderAmounts} onChange={next => { setOrderAmounts(next); setConfirmedOrderReview(null); }} />
                <Button type="button" variant="outline" disabled={!orderSnapshot || orderReviewConfirmed}
                  onClick={() => { if (reportInvalidDecimalInputs(formRef.current)) setConfirmedOrderReview(orderSnapshot); }}>
                  {orderReviewConfirmed ? "Reparto confirmado" : "Confirmar reparto"}
                </Button>
              </div>}
            </>}
          </div> : <InvoiceLinesEditor
            key={assistedDocument ? "document" : orderEdit?.imported ? "order" : "manual"}
            compact
            zeroTax={zeroTax}
            documentReview={Boolean(assistedDocument)}
            amountsPending={Boolean(assistedDocument) && documentReview.amountsPending}
            lines={lines}
            onChange={next => { startManualEdit(); setLines(next); }}
            requireWbs={Boolean(projectId) && !companyFinanzas}
            wbsOptions={wbsOptions}
            pricesIncludeTax={!zeroTax && pricesIncludeTax}
            iibbPerceptionRate={iibbPerceptionRate}
            onIibbPerceptionRateChange={value => { startManualEdit(); setIibbPerceptionRate(value); }}
            seedFirstLineCostTypeAsManual={Boolean(
              initialLine?.costType === "LABOR" ||
                initialLine?.costType === "EQUIPMENT" ||
                initialLine?.costType === "MATERIAL" ||
                initialLine?.costType === "SUBCONTRACT" ||
                initialLine?.costType === "OTHER",
            )}
          />}
        </div>}

        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <details className="group min-w-0 open:basis-full">
          <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 text-sm text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
            <NotebookPen className="size-4" aria-hidden />
            {note.trim() ? "Editar nota" : "Agregar nota"}
            <ChevronDown className="size-4 group-open:rotate-180" aria-hidden />
          </summary>
          <ExpandableNotesField label="" aria-label="Notas" value={note} onChange={event => setNote(event.target.value)} />
        </details>

        {assistedDocument ? <div className="space-y-3 rounded-lg border bg-muted/20 p-3 sm:p-4">
          <p className="text-sm font-semibold">Antes de guardar el borrador</p>
          <p className="text-sm">Total leído del original: <strong>{appliedPreview?.total ? formatMoneyAmount(appliedPreview.total, "ARS") : "No identificado: consultá el comprobante"}</strong>.</p>
          {originalUrl ? <a href={originalUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-sm text-primary underline underline-offset-4">Volver a ver el original</a> : null}
          {documentReview.pending.length ? <p className="text-sm text-muted-foreground">Completá los pendientes indicados arriba para confirmar la revisión.</p> : null}
          <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm">
            <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-primary" checked={documentReviewed} disabled={documentReview.pending.length > 0}
              onChange={(event) => setReviewedSnapshot(event.target.checked ? currentReviewSnapshot : null)} />
            <span>Verifiqué proveedor, fechas, renglones, impuestos y total contra el original. No hay cargos fuera de los registrados. Si cambio algún dato, debo volver a confirmar.</span>
          </label>
          <p className="text-xs text-muted-foreground">{exampleSelected ? "Ejemplo local. El botón de guardado queda desactivado." : "Se guarda el borrador con el original. La emisión y el pago se hacen después."}</p>
        </div> : null}

        {showPayNow && (
          <div className={cn("min-w-0 space-y-3", payNow && "basis-full")}>
            <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 text-sm font-medium">
              <input
                type="checkbox"
                className="size-4 cursor-pointer accent-primary"
                checked={payNow}
                onChange={(e) => setPayNow(e.target.checked)}
                disabled={isPending}
              />
              Emitir y pagar ahora
            </label>
            {payNow && <p role="status" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              Al confirmar vas a emitir la factura. Se aplican los anticipos disponibles y se debita de la cuenta elegida solo lo que quede por pagar.
            </p>}
            {payNow && (
              compatibleAccounts.length === 0 ? (
                <p className="text-sm text-amber-800 dark:text-amber-200 rounded border border-amber-300 bg-amber-50 dark:bg-amber-950/20 p-2">
                  No hay cuentas de tesorería activas en {INVOICE_CURRENCY}. Creá una caja o banco
                  en esa moneda para poder pagar ahora.
                </p>
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1 sm:col-span-2">
                    <Label htmlFor="invoice-payment-account">Cuenta de pago</Label>
                    <SearchableCombobox
                      id="invoice-payment-account"
                      options={treasuryOptions}
                      value={payAccountId}
                      onValueChange={setPayAccountId}
                      placeholder="Cuenta…"
                      searchPlaceholder="Buscar cuenta…"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="paymentDate">Fecha de pago</Label>
                    <Input id="paymentDate" name="paymentDate" type="date" required />
                  </div>
                  <div className="sm:col-span-2">
                    <SettlementFields
                      idPrefix="supplier-pay-now"
                      paymentMethod={payMethod}
                      onPaymentMethodChange={setPayMethod}
                    />
                  </div>
                </div>
              )
            )}
          </div>
        )}

        </div>
        <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-end gap-2 border-t bg-background py-3">
          {orderReview && allOriginsIncluded && !orderReviewConfirmed ? (
            <button type="button" className="mr-auto min-h-10 text-sm font-medium text-sky-700 underline-offset-4 hover:underline dark:text-sky-300"
              onClick={() => {
                orderSharesRef.current?.focus({ preventScroll: true });
                orderSharesRef.current?.scrollIntoView({ block: "center" });
              }}>
              Revisar reparto
            </button>
          ) : (
            <p className="mr-auto hidden text-xs text-muted-foreground sm:block">
              {payNow && showPayNow ? "Se registra un egreso por el saldo." : "El borrador no genera deuda ni mueve caja."}
            </p>
          )}
          <Button type="button" className="min-h-11" variant="outline" disabled={isPending || previewPending} onClick={() => { if (!isBusy()) (onCancel ?? (() => router.back()))(); }}>
            Cancelar
          </Button>
          <Button
            type="submit"
            className="min-h-11"
            disabled={
              isPending || paused || exampleSelected || device.busy || lockedCopy
              || previewPending
              || payeeOptions.length === 0
              || (withOrders && !ordersReady)
              || Boolean(remainingIssue)
              || (multipleOrders && !orderReviewConfirmed)
              || (Boolean(assistedDocument) && (documentReview.pending.length > 0 || !documentReviewed))
              || (payNow && showPayNow && compatibleAccounts.length === 0)
            }
          >
            {isPending
              ? "Guardando…"
              : payNow && showPayNow
                ? "Emitir y pagar"
                : "Guardar borrador"}
          </Button>
        </div>
        </fieldset>
        {!showForm ? <Button type="button" variant="outline" className="mb-4 w-full sm:w-auto" disabled={isPending || previewPending} onClick={() => { if (!isBusy()) (onCancel ?? (() => router.back()))(); }}>Cancelar</Button> : null}
        </fieldset>
        <div ref={outcomeRef} tabIndex={-1} className="py-4 focus:outline-none empty:hidden">
        {savedDraftId && !draftAttachmentError && !isPending && (
          <Button type="button" variant="outline" disabled={offline} onClick={() => openDraft(savedDraftId)}>Abrir factura guardada</Button>
        )}
        {savedDraftId && draftAttachmentError ? (
          <div role="alert" className="space-y-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/20 dark:text-amber-100">
            <p>{includesPayment(savedAttempt) ? "La factura ya está guardada." : "El borrador ya está guardado."} {draftAttachmentError}</p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" disabled={isPending || paused} onClick={() => { if (!isBusy() && !paused && !invoiceOffline()) void run(() => saveInvoice(async () => ({ error: "La factura ya existe." }))); }}>{isPending ? "Adjuntando…" : "Reintentar adjunto"}</Button>
              <Button type="button" variant="outline" disabled={isPending || offline} onClick={() => { if (!confirmLeave || confirmLeave()) openDraft(savedDraftId); }}>{includesPayment(savedAttempt) ? "Abrir factura" : "Abrir borrador"}</Button>
            </div>
            <p className="text-xs">Reintentar usa el mismo comprobante. {device.active ? "El archivo queda en este dispositivo hasta confirmar la subida." : "Antes de salir, descargá una copia si necesitás conservar el archivo."}</p>
          </div>
        ) : null}
        {draftResultUncertain ? (
          <div role="alert" className="space-y-2 rounded-md border p-3 text-sm">
            {retryDraft ? (
              <>
                <p>Se perdió la respuesta del guardado. Podés reintentar con los mismos datos. Si la factura ya existe, se recuperará sin duplicarla.</p>
                <Button type="button" className="mr-2" disabled={isPending || paused} onClick={() => void run(() => saveInvoice(retryDraft.create, retryDraft.intent))}>Reintentar guardado</Button>
              </>
            ) : interrupted ? (
              <>
                <p>Se perdió la respuesta de «{invoiceModes[interrupted.kind]}». Comprobar el resultado solo consulta lo guardado.</p>
                <Button type="button" className="mr-2" disabled={isPending || paused}
                  onClick={() => void run(() => checkInvoice(interrupted, true))}>Comprobar guardado</Button>
              </>
            ) : delivery?.kind === "uncertain" && !delivery.attempt ? (
              <p>Para comprobar el resultado, abrí Cargar factura en el chat de Bloqer, elegí la misma empresa y obra y tocá Revisar en el original guardado.</p>
            ) : <p>Revisá si la factura y el pago aparecen registrados antes de volver a cargarlos.</p>}
            <Button type="button" variant="outline" disabled={isPending || offline} onClick={() => { if (confirmLeave && !confirmLeave()) return; onSuccess?.(); router.push(invoiceListHref); }}>Revisar listado</Button>
          </div>
        ) : null}
        </div>
      </form>
    </div>
  );
}
