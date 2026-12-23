import { Prisma, type PurchaseOrderStatus } from "@bloqer/database";
import { computeDocumentFxAmounts } from "../finance/fx-amount.service";
import { ServiceError, type ServiceContext } from "../types";
import type { CompanyProcurementSettingsView } from "./company-procurement-settings.service";
import { canApprovePurchaseOrders } from "./procurement-access";
import { assertHighLevelApprover, assertStandardApprover, isSelfApprovalAllowed } from "./procurement-policy.service";
import { poRequiresHighLevelApproval } from "./purchase-variance.service";

export type PurchaseOrderApprovalPolicyInput = {
  status: PurchaseOrderStatus | string;
  /** Live document totals take precedence over the stored ARS snapshot. */
  totalAmount?: Prisma.Decimal | string | null;
  currency?: string | null;
  fxRate?: Prisma.Decimal | string | null;
  totalAmountArs?: Prisma.Decimal | string | null;
  originRequestedByUserId?: string | null;
  purchaseRequestRequestedByUserId?: string | null;
  lines?: Array<{ varianceTier?: string | null; approvalVarianceTier?: string; storedVarianceTier?: string }>;
};

/** Approve/authorize use the live projection. Returns and D-155 use the saved decision. */
export function needsExtraApproval(lines: PurchaseOrderApprovalPolicyInput["lines"], useStored = false): boolean {
  return (lines ?? []).some(line => {
    const stored = line.storedVarianceTier ?? line.varianceTier;
    return (useStored ? stored : line.approvalVarianceTier ?? stored) === "EXTRA_APPROVAL";
  });
}

/** UI eligibility derived in services from the same policy as approve/return. */
export function getPurchaseOrderApprovalAvailability(
  settings: Pick<CompanyProcurementSettingsView, "allowSelfApproval" | "poApprovalThresholdArs">,
  po: PurchaseOrderApprovalPolicyInput,
  ctx: Pick<ServiceContext, "roles" | "actorUserId">,
): { canApprove: boolean; canReturn: boolean; approvalBlockedReason: string | null } {
  if (po.status !== "SUBMITTED") return { canApprove: false, canReturn: false, approvalBlockedReason: null };
  if (!canApprovePurchaseOrders(ctx.roles)) return { canApprove: false, canReturn: false, approvalBlockedReason: "Tu rol no permite aprobar ni devolver esta orden" };
  const totalArs = resolveAuthorizeAndCommitTotalArs(po);
  if (totalArs == null) return { canApprove: false, canReturn: false, approvalBlockedReason: "Falta un tipo de cambio válido para evaluar la aprobación" };
  const extra = needsExtraApproval(po.lines);
  const highAmount = poRequiresHighLevelApproval(totalArs, settings);
  function roleBlock(extraApproval: boolean): string | null {
    try {
      if (highAmount || extraApproval) assertHighLevelApprover(ctx.roles, highAmount, extraApproval);
      else assertStandardApprover(ctx.roles);
      return null;
    } catch (error) {
      if (!(error instanceof ServiceError)) throw error;
      return error.message;
    }
  }
  const approvalBlockedReason = roleBlock(extra);
  const canReturn = roleBlock(needsExtraApproval(po.lines, true)) === null;
  if (approvalBlockedReason) return { canApprove: false, canReturn, approvalBlockedReason };
  const originId = po.originRequestedByUserId ?? po.purchaseRequestRequestedByUserId ?? null;
  const canApprove = isSelfApprovalAllowed(settings, originId, ctx.actorUserId, extra, highAmount);
  return { canApprove, canReturn, approvalBlockedReason: canApprove ? null : "Quien solicitó esta compra no puede aprobarla con la política actual. Debe hacerlo otro aprobador autorizado." };
}

export function resolveAuthorizeAndCommitTotalArs(po: {
  totalAmount?: Prisma.Decimal | string | null;
  currency?: string | null;
  fxRate?: Prisma.Decimal | string | null;
  totalAmountArs?: Prisma.Decimal | string | null;
}): Prisma.Decimal | null {
  if (po.totalAmount != null && po.currency) {
    try {
      const amount =
        po.totalAmount instanceof Prisma.Decimal
          ? po.totalAmount
          : new Prisma.Decimal(po.totalAmount);
      const rate =
        po.fxRate == null
          ? null
          : po.fxRate instanceof Prisma.Decimal
            ? po.fxRate
            : new Prisma.Decimal(po.fxRate);
      return computeDocumentFxAmounts(po.currency, amount, rate).amountArs;
    } catch {
      // Missing FX for foreign currency → not eligible for the shortcut in UI.
      return null;
    }
  }
  if (po.totalAmountArs == null) return null;
  return po.totalAmountArs instanceof Prisma.Decimal
    ? po.totalAmountArs
    : new Prisma.Decimal(po.totalAmountArs);
}
