"use server";

import { revalidatePath } from "next/cache";
import { isBloqerAiEnabled, isSupplierInvoicePreviewEnabled } from "@bloqer/ai/env";
import { isStorageConfigured } from "@bloqer/config";
import { confirmChatInvoice, findInvoiceChatAttempt, invoiceChatDestinations, invoiceChatContext, listAllContacts, listProcurementWbsOptions,
  reviewChatInvoice, ServiceError, startInvoiceChatUpload, supplierInvoiceDocumentPreviewAvailable,
  type InvoiceChatConfirmation, type InvoiceChatIdentity, type InvoiceChatReading, type InvoiceChatReviewInput,
  type ServiceContext, type SupplierInvoiceCaptureScope } from "@bloqer/services";
import type { DocumentIntakeSource } from "@bloqer/validators";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";
import { revalidateOperationalFinancePaths } from "@/lib/revalidate-project-paths";
import { LIST_AP_DIRECT_PAYEES, toApPayeeOption } from "@/features/ap/lib/ap-payee-options";
import { invoiceExampleAvailable } from "@/features/ap/lib/invoice-example-available";

async function execute<T>(work: (ctx: ServiceContext) => Promise<T>, writing = false) {
  try {
    const ctx = await buildTenantServiceContext();
    if (!ctx || !isBloqerAiEnabled()) throw new ServiceError("FORBIDDEN", "Volvé a abrir Bloqer desde tu cuenta.");
    if (writing && (!isSupplierInvoicePreviewEnabled() || !isStorageConfigured())) {
      throw new ServiceError("FORBIDDEN", "La carga asistida no está disponible.");
    }
    return { data: await work(ctx) };
  } catch (error) {
    if (error instanceof ServiceError) {
      const denied = ["FORBIDDEN", "NOT_FOUND", "UNAUTHORIZED"].includes(error.code);
      return { error: denied ? "No tenés acceso para cargar facturas en este espacio." : error.message, denied };
    }
    return { error: "No se pudo confirmar la respuesta. Reintentá sobre el mismo ingreso.", uncertain: true };
  }
}

export async function invoiceDestinationsAction(identity: InvoiceChatIdentity) {
  return execute(async ctx => ({
    choices: await invoiceChatDestinations(identity, ctx),
    example: invoiceExampleAvailable(), enabled: isStorageConfigured() && supplierInvoiceDocumentPreviewAvailable(),
  }));
}

export async function recoverInvoiceChatAction(scope: SupplierInvoiceCaptureScope, lookup: { key: string } | { sha256: string }) {
  return execute(ctx => findInvoiceChatAttempt(scope, lookup, ctx));
}

export async function invoiceOptionsAction(scope: SupplierInvoiceCaptureScope) {
  return execute(async session => {
    const ctx = await invoiceChatContext(scope, session);
    const [contacts, nodes] = await Promise.all([
      listAllContacts(LIST_AP_DIRECT_PAYEES, ctx),
      scope.projectId ? listProcurementWbsOptions(scope.projectId, ctx) : [],
    ]);
    return { suppliers: contacts.map(toApPayeeOption), wbsOptions: nodes.map(node => ({
      id: node.id, code: node.code, name: node.name, budgetName: node.budgetName, dominantCostType: node.dominantCostType,
    })) };
  });
}

export async function startInvoiceUploadAction(scope: SupplierInvoiceCaptureScope, read: InvoiceChatReading, source: DocumentIntakeSource, buyerReviewed: boolean) {
  return execute(ctx => startInvoiceChatUpload(scope, read, source, ctx, buyerReviewed), true);
}

export async function reviewInvoiceAction(scope: SupplierInvoiceCaptureScope, read: InvoiceChatReading, input: InvoiceChatReviewInput) {
  return execute(async ctx => {
    const result = await reviewChatInvoice(scope, read, input, ctx);
    revalidatePath("/ingreso-documental");
    revalidatePath("/ingreso-documental/" + input.id);
    return result;
  }, true);
}

export async function confirmInvoiceAction(scope: SupplierInvoiceCaptureScope, read: InvoiceChatReading, input: InvoiceChatConfirmation) {
  return execute(async ctx => {
    const saved = await confirmChatInvoice(scope, read, input, ctx);
    try {
      revalidateOperationalFinancePaths(saved.projectId);
      revalidatePath("/ingreso-documental");
      revalidatePath("/ingreso-documental/" + input.id);
    } catch { /* The transaction already committed. */ }
    return saved;
  }, true);
}
