import { prisma, type Prisma } from "@bloqer/database";
import { formatDbDate, formatGroupedDecimal } from "@bloqer/utils";
import { serializeMoneyDecimal, serializeQtyDecimal } from "../finance/money-decimal";
import { canOpenPaymentInvoice, canReceivePaymentNotice, type ApNoticeType } from "../notifications/payment-notice";
import { createSystemNotification } from "../notifications/notification.service";
import { sendNotificationEmailAsSystem } from "../notifications/notification-email.service";
import {
  filterNotificationAudienceForScope,
  resolveNotificationAudience,
  type NotificationPermissionTarget,
} from "../notifications/notification-audience.service";
import { getCompanyProcurementSettings } from "../procurement/company-procurement-settings.service";
import { getTenantModuleGate } from "../tenant-modules/tenant-module.service";
import {
  formatNotificationIdentityBody,
  loadNotificationIdentityFacts,
} from "../notifications/notification-email-context";
import { formatNotificationTitle, formatSupplierInvoiceCode } from "../notifications/notification-copy";
import { ServiceError, type ServiceContext } from "../types";
import { canRegisterApPayment } from "./ap-access";
import { apInvoiceLineParents, apInvoiceParents, apPaymentParents, assertApInvoiceLineParents, assertApPaymentReadParents } from "./ap-integrity";

/** Active members who can debit treasury for AP payments ([D-069]). */
export async function findActiveApPaymentAudience(tenantId: string): Promise<string[]> {
  const memberships = await prisma.userMembership.findMany({
    where: { tenantId, status: "ACTIVE" },
    select: { userId: true, roles: true },
  });
  return [
    ...new Set(
      memberships.filter((m) => canRegisterApPayment(m.roles)).map((m) => m.userId),
    ),
  ];
}

async function resolveApPaymentEmailEnabled(
  companyId: string,
  ctx: ServiceContext,
): Promise<boolean> {
  try {
    const settings = await getCompanyProcurementSettings(companyId, ctx);
    return settings.apPaymentNotificationChannel === "IN_APP_AND_EMAIL";
  } catch {
    // A missing settings row has a defined default. A failed read cannot authorize email.
    return false;
  }
}

async function notifyApPaymentWorkflow(params: {
  ctx: ServiceContext;
  recipients?: string[];
  permissionTargets?: NotificationPermissionTarget[];
  type: ApNoticeType;
  title: string;
  body: string;
  severity: "INFO" | "WARNING" | "SUCCESS";
  linkedEntityType: "SUPPLIER_INVOICE" | "PURCHASE_ORDER";
  linkedEntityId: string;
  projectId: string | null;
  companyId: string;
  actionUrl: string;
  excludeUserId?: string;
  alwaysCcOwnerAdmin?: boolean;
}): Promise<void> {
  const unique = await resolveNotificationAudience({
    tenantId: params.ctx.tenantId,
    primaryUserIds: params.recipients,
    permissionTargets: params.permissionTargets,
    excludeUserId: params.excludeUserId,
    alwaysCcOwnerAdmin: params.alwaysCcOwnerAdmin ?? true,
  });
  const scope = { tenantId: params.ctx.tenantId, companyId: params.companyId, projectId: params.projectId };
  const audience = async (tx: Prisma.TransactionClient, candidateUserIds: string[]) => {
    const gate = await getTenantModuleGate(params.ctx, tx);
    return filterNotificationAudienceForScope({
      ...scope, candidateUserIds, canView: roles => canReceivePaymentNotice(params.type, roles, gate),
    }, tx);
  };
  const recipients = await prisma.$transaction(tx => audience(tx, unique));
  if (!recipients.length) return;
  const invoiceReaders = params.type === "PAYMENT_CONFIRMED" ? new Set(
    await filterNotificationAudienceForScope({
      ...scope, candidateUserIds: recipients, canView: roles => canOpenPaymentInvoice(roles, scope.projectId),
    }),
  ) : null;
  const sendEmail = await resolveApPaymentEmailEnabled(params.companyId, params.ctx);

  for (const recipientUserId of recipients) {
    try {
      // Another delivery or the insert itself may have waited for a lock.
      // Keep this notice private until the recipient's scope is confirmed again.
      const notice = await prisma.$transaction(async tx => {
        const created = await createSystemNotification({
          ...scope, recipientUserId, type: params.type, title: params.title, body: params.body,
          severity: params.severity, linkedEntityType: params.linkedEntityType,
          linkedEntityId: params.linkedEntityId,
          actionUrl: !invoiceReaders || invoiceReaders.has(recipientUserId) ? params.actionUrl : null,
        }, tx);
        const allowed = await audience(tx, [recipientUserId]);
        if (!allowed.length) throw new ServiceError("FORBIDDEN", "Cambió el acceso del destinatario.");
        return created;
      });
      // [D-070] Email only when company channel is IN_APP_AND_EMAIL; best-effort.
      if (sendEmail) {
        await sendNotificationEmailAsSystem(notice.id, params.ctx).catch(() => undefined);
      }
    } catch {
      /* best-effort — never abort payment / issue flows */
    }
  }
}

/**
 * After a project supplier invoice is ISSUED → payable OPEN: alert finance/treasury + OWNER/ADMIN.
 * Channel: company `apPaymentNotificationChannel` ([D-070]).
 */
export async function notifyPayableReadyToPay(params: {
  ctx: ServiceContext;
  supplierInvoiceId: string;
  payableId: string;
  projectId: string;
  companyId: string;
  invoiceNumber: number;
  purchaseOrderId?: string | null;
  purchaseOrderCode?: string | null;
  amountLabel: string;
}): Promise<void> {
  const recipients = await findActiveApPaymentAudience(params.ctx.tenantId);
  const invCode = formatSupplierInvoiceCode(params.invoiceNumber);
  const ocPart = params.purchaseOrderCode
    ? ` vinculada a ${params.purchaseOrderCode}`
    : params.purchaseOrderId
      ? " vinculada a una OC"
      : "";
  // Deep-link to pay form ([D-069]): finance should act, not land on OC detail.
  const actionUrl = `/proyectos/${params.projectId}/cuentas-por-pagar/${params.payableId}/pagar`;
  const facts = await loadNotificationIdentityFacts({
    tenantId: params.ctx.tenantId,
    companyId: params.companyId,
    projectId: params.projectId,
    actorUserId: params.ctx.actorUserId,
  });

  await notifyApPaymentWorkflow({
    ctx: params.ctx,
    recipients,
    type: "PAYABLE_READY_TO_PAY",
    title: formatNotificationTitle("Listo para pagar", invCode),
    body: formatNotificationIdentityBody(
      `La factura ${invCode}${ocPart} (${params.amountLabel}) tiene CxP abierta. Elegí la cuenta de tesorería y registrá el pago.`,
      facts,
    ),
    severity: "INFO",
    linkedEntityType: "SUPPLIER_INVOICE",
    linkedEntityId: params.supplierInvoiceId,
    projectId: params.projectId,
    companyId: params.companyId,
    actionUrl,
    excludeUserId: params.ctx.actorUserId,
    alwaysCcOwnerAdmin: true,
  });
}

/** Immediate and standalone payments use the same committed source. Lines
 * describe the invoice, never an allocation of a partial payment. */
export async function notifySavedApPayment(paymentId: string, ctx: ServiceContext): Promise<void> {
  const payment = await prisma.payment.findFirst({
    where: {
      id: paymentId, tenantId: ctx.tenantId, status: "CONFIRMED",
      ...(ctx.companyId ? { companyId: ctx.companyId } : {}),
    },
    include: {
      ...apPaymentParents,
      account: { select: { id: true, tenantId: true, companyId: true, currency: true } },
      supplierInvoice: { include: {
        ...apInvoiceParents,
        lines: {
          orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
          include: { ...apInvoiceLineParents, purchaseOrderLine: { select: {
            ...apInvoiceLineParents.purchaseOrderLine.select, unit: true,
          } } },
        },
      } },
    },
  });
  if (!payment) return;
  assertApPaymentReadParents(payment, ctx);
  const { projectId, companyId, supplierInvoice: invoice, supplierContact: supplier } = payment;
  assertApInvoiceLineParents(invoice, invoice.lines);
  const code = invoice.documentKind === "DEBIT_NOTE"
    ? `ND-${String(invoice.number).padStart(5, "0")}` : formatSupplierInvoiceCode(invoice.number);
  const facts = await loadNotificationIdentityFacts({ tenantId: ctx.tenantId, companyId, projectId });
  const asMoney = (amount: typeof payment.amount) =>
    `${formatGroupedDecimal(serializeMoneyDecimal(amount), 2)} ${payment.currency}`;
  const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
  const lines = invoice.lines.map(line => {
    const qty = formatGroupedDecimal(serializeQtyDecimal(line.quantity), 4).replace(/0+$/, "").replace(/,$/, "");
    const unit = oneLine(line.purchaseOrderLine?.unit ?? "");
    return `• ${oneLine(line.description)} · Cant. ${qty}${unit ? " " + unit : ""} · ${asMoney(line.lineTotal)}`;
  });
  const body = [
    `Pago de ${asMoney(payment.amount)} a ${oneLine(supplier.fantasyName?.trim() || supplier.legalName)} · ${formatDbDate(payment.paymentDate)}`,
    `${code} · Total del comprobante ${asMoney(invoice.totalAmount)}${projectId ? "" : " · Sin obra"}`,
    ...(lines.length ? ["Ítems facturados", ...lines] : []),
  ].join("\n");
  await notifyApPaymentWorkflow({
    ctx, projectId, companyId,
    permissionTargets: [{ action: "EDIT", module: "PROCUREMENT" }],
    type: "PAYMENT_CONFIRMED",
    title: formatNotificationTitle("Pago confirmado", code),
    body: formatNotificationIdentityBody(body, facts),
    severity: "SUCCESS",
    linkedEntityType: "SUPPLIER_INVOICE",
    linkedEntityId: invoice.id,
    actionUrl: projectId
      ? `/proyectos/${projectId}/facturas-proveedor/${invoice.id}`
      : `/finanzas/facturas-proveedor/${invoice.id}`,
    excludeUserId: ctx.actorUserId,
  });
}
