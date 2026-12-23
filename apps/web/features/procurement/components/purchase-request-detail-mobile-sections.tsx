import type { PurchaseRequestView } from "@bloqer/services";
import { formatQtyWithUnit } from "@/lib/format-money";
import { purchaseRequestWbsLabel } from "../lib/purchase-request-wbs-label";
import { PoLineBudgetRef } from "./po-line-budget-ref";

export function PurchaseRequestDetailMobileSections({ pr, canViewPrices }: { pr: PurchaseRequestView; canViewPrices: boolean }) {
  return (
    <div className="space-y-3 md:hidden">
      {pr.lines.map((item) => (
        <article key={item.id} aria-label={item.description} className="space-y-1 rounded-md border p-3">
          <p className="font-medium">{item.description}</p>
          <p className="text-sm tabular-nums text-muted-foreground">{formatQtyWithUnit(item.quantity, item.unit)}</p>
          {canViewPrices && (
            <div className="text-xs text-muted-foreground">
              Ref. presup.:
              <PoLineBudgetRef
                unitCost={
                  pr.status === "DRAFT" ? (item.apuUnitCost ?? item.budgetUnitCostSnapshot) : item.budgetUnitCostSnapshot
                }
                currency={item.budgetCurrency}
                compact
              />
            </div>
          )}
          {item.awardedPurchaseOrderId ? <p className="text-xs text-muted-foreground">Adjudicado</p> : null}
          <p className="text-sm text-muted-foreground">{purchaseRequestWbsLabel(item) ?? "Sin partida registrada"}</p>
        </article>
      ))}
    </div>
  );
}
