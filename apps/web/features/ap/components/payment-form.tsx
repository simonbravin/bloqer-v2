"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { compareDecimal, roundMoney, serializeMoney, toIsoDateLocal } from "@bloqer/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { FillableAmount } from "@/components/ui/fillable-amount";
import { cn } from "@/lib/utils";
import { formatMoneyAmount } from "@/lib/format-money";
import { formatDate } from "@/lib/format";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { SettlementFields } from "@/features/treasury/components/settlement-fields";
import type { SettlementMethodValue } from "@/features/treasury/lib/settlement-method-label";
import { createPaymentAction } from "@/app/(app)/proyectos/[id]/cuentas-por-pagar/actions";
import { createCompanyPaymentAction, verifyPaymentAttemptAction } from "@/app/(app)/finanzas/cuentas-por-pagar/actions";
import { useManualDraftAttempt } from "@/lib/use-manual-draft-attempt";
import { useOperationalAction } from "@/hooks/use-operational-action";
import { ManualFxField } from "@/features/finance/components/manual-fx-field";
import type { PaymentAttemptScope } from "../lib/payment-attempt";

interface AccountOption {
  id: string;
  name: string;
  currency: string;
}

interface Props {
  paymentContext: Omit<PaymentAttemptScope, "projectId" | "payableId">;
  payableId: string;
  payableBalance: string;
  payableCurrency: string;
  accounts: AccountOption[];
  /** Project workspace */
  projectId?: string;
  companyFinanzas?: boolean;
  variant?: "card" | "plain";
  onCancel?: () => void;
  onSuccess?: () => void;
  onPendingChange?: (pending: boolean) => void;
  /** Field: confirmation step + return to the obligation. Desktop default unchanged. */
  fieldMode?: boolean;
  supplierName: string;
  successHref?: string;
}

export function PaymentForm({
  paymentContext,
  projectId,
  companyFinanzas = false,
  payableId,
  payableBalance,
  payableCurrency,
  accounts,
  variant = "card",
  onCancel,
  onSuccess,
  onPendingChange,
  fieldMode = false,
  supplierName,
  successHref,
}: Props) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const { pending: isPending, run, isBusy } = useOperationalAction({ onError: (message) => { setError(message); setStep("form"); }, onPendingChange });
  const [accountId, setAccountId] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<SettlementMethodValue | "">("");
  const [step, setStep] = useState<"form" | "confirm">("form");
  const expected = { ...paymentContext, projectId: projectId ?? null, payableId };
  const attempt = useManualDraftAttempt("payment", [expected.tenantId, expected.actorUserId, expected.companyId, expected.projectId, payableId]);
  const [uncertainId, setUncertainId] = useState<string | null>(null);
  const confirmed = useRef(false);
  const [paymentHref, setPaymentHref] = useState<string | null>(null);
  const [listed, setListed] = useState(false);
  const pendingId = uncertainId ?? attempt.pendingId;
  const payableHref = companyFinanzas ? `/finanzas/cuentas-por-pagar/${payableId}` : `/proyectos/${projectId}/cuentas-por-pagar/${payableId}`;

  const matchingAccounts = accounts.filter((a) => a.currency === payableCurrency);
  // Keep the balance used to prepare the form. A refresh must never silently
  // replace the operator's review while the confirmation is open.
  const [balance, setBalance] = useState(() => ({
    reviewed: serializeMoney(payableBalance), previous: null as string | null,
  }));
  const balanceSerialized = balance.reviewed;
  const changedBalance = balance.previous !== null;
  const needsReview = fieldMode || changedBalance;
  const [amount, setAmount] = useState(balanceSerialized);
  const [amountRevision, setAmountRevision] = useState(0);
  const [fxRate, setFxRate] = useState("");
  const [paymentDate, setPaymentDate] = useState(() => (fieldMode ? toIsoDateLocal() : ""));
  const [flash, setFlash] = useState(false);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (flashTimer.current) clearTimeout(flashTimer.current);
  }, []);

  function fillAmount(next: string) {
    setAmount(serializeMoney(next));
    setAmountRevision((revision) => revision + 1);
    setFlash(true);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(false), 900);
  }

  function selectedAccountName(): string {
    return matchingAccounts.find((a) => a.id === accountId)?.name ?? "";
  }

  function finishPayment(id: string) {
    const href = successHref ?? (companyFinanzas ? `/finanzas/pagos-proveedor/${id}` : `/proyectos/${projectId}/pagos/${id}`);
    // A routing failure cannot turn a committed partial payment into a fresh debit.
    confirmed.current = true;
    setPaymentHref(href);
    attempt.complete();
    setUncertainId(null);
    onSuccess?.();
    router.push(href);
    if (successHref) router.refresh();
  }

  function verifyPayment() {
    if (!pendingId || isBusy() || confirmed.current) return;
    setError(null);
    void run(async () => {
      const id = await verifyPaymentAttemptAction(pendingId, expected);
      if (id) finishPayment(id);
      else setError("No encontramos un pago confirmado con tu acceso actual. Revisá los pagos antes de volver a intentar.");
    });
  }

  function goConfirm(rawAmount: string, date: string) {
    if (isBusy()) return;
    if (!accountId) {
      setError("Seleccioná una cuenta de tesorería");
      return;
    }
    if (!date) {
      setError("Ingresá la fecha de pago");
      return;
    }
    try {
      if (payableCurrency !== "ARS" && (!fxRate || compareDecimal(fxRate, "0") <= 0)) {
        setError("Ingresá un tipo de cambio mayor a 0.");
        return;
      }
      const rounded = roundMoney(rawAmount);
      if (compareDecimal(rounded, "0") <= 0) {
        setError("Ingresá un monto mayor a cero");
        return;
      }
      if (compareDecimal(rounded, balanceSerialized) > 0) {
        setError("El monto supera el saldo pendiente");
        return;
      }
    } catch {
      setError("Monto inválido");
      return;
    }
    setPaymentDate(date);
    setAmount(rawAmount);
    setError(null);
    setStep("confirm");
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isBusy() || confirmed.current) return;
    setError(null);
    if (!accountId) { setError("Seleccioná una cuenta de tesorería"); return; }
    const fd = new FormData(e.currentTarget);
    const rawAmount = step === "confirm" ? amount : String(fd.get("amount") ?? "").trim() || amount.trim();
    const date = step === "confirm" ? paymentDate : String(fd.get("paymentDate") || paymentDate).trim();
    if (needsReview && step === "form") {
      goConfirm(rawAmount, date);
      return;
    }
    let rounded: string;
    try {
      rounded = roundMoney(rawAmount);
    } catch {
      setError("Monto inválido");
      return;
    }
    if (compareDecimal(rounded, balanceSerialized) > 0) {
      setError("El monto supera el saldo pendiente");
      return;
    }
    // D-053: full balance uses stored balanceDue server-side (avoid round-then-reapply).
    const payFullBalance = rounded === balanceSerialized;
    const rawRef = String(fd.get("reference") ?? "").trim();
    const payload = {
      payableId,
      fxRate: payableCurrency === "ARS" ? undefined : fxRate,
      accountId,
      paymentDate: date,
      reviewedBalance: balanceSerialized,
      amount: payFullBalance ? undefined : rounded,
      payFullBalance: payFullBalance || undefined,
      paymentMethod: paymentMethod || null,
      reference: rawRef || null,
      notes: (fd.get("notes") as string) || null,
    };
    void run(async () => {
      if (!companyFinanzas && !projectId) {
        setError("Configuración inválida del formulario");
        return;
      }
      const idempotencyKey = await attempt.claim();
      setListed(false);
      let result;
      try {
        result = companyFinanzas
          ? await createCompanyPaymentAction({ ...payload, idempotencyKey }, expected)
          : await createPaymentAction(projectId!, { ...payload, idempotencyKey }, expected);
      } catch (error) {
        setUncertainId(idempotencyKey);
        throw error;
      }
      if ("error" in result) {
        if (result.currentBalance !== undefined) {
          // No debit was made. Preserve the entered amount even when it used to
          // equal the full balance. The user chooses whether to change it.
          attempt.reset();
          setBalance({ previous: balanceSerialized, reviewed: result.currentBalance });
          setAmount(rounded);
          setAmountRevision(value => value + 1);
          setUncertainId(null);
          setStep("form");
          return;
        }
        if (result.verify) setUncertainId(idempotencyKey);
        setError(result.error);
        setStep("form");
      } else {
        finishPayment(result.id);
      }
    });
  }

  if (paymentHref) return (
    <div role="status" className="space-y-2 rounded-lg border p-3 text-sm">
      <p>El pago ya se registró.</p>
      <Link className="inline-flex min-h-11 items-center underline" href={paymentHref}>
        {successHref ? "Volver a la cuenta" : "Abrir pago"}
      </Link>
    </div>
  );

  const recovery = pendingId && (
    <div className="space-y-2 rounded-lg border bg-muted/40 p-3 text-sm">
      <p role="status">Quedó un intento de pago sin confirmar. Verificá si se registró antes de iniciar otro pago.</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" className="min-h-11" disabled={isPending} onClick={verifyPayment}>
          Verificar pago
        </Button>
        <Link href={payableHref} target="_blank" rel="noopener noreferrer" onClick={() => setListed(true)}
          className="inline-flex min-h-11 items-center px-2 underline">Revisar pagos</Link>
        {listed && matchingAccounts.length > 0 && (
          <Button type="button" variant="outline" className="min-h-11" disabled={isPending} onClick={() => {
            if (isBusy()) return;
            attempt.reset();
            setUncertainId(null);
            setListed(false);
            setError(null);
            setStep("form");
            setAmount("");
            setAmountRevision(value => value + 1);
            router.refresh();
          }}>
            Empezar otro pago
          </Button>
        )}
      </div>
    </div>
  );

  const balanceNotice = balance.previous !== null && (
    <div role="alert" className="space-y-1 rounded-lg border bg-muted/40 p-3 text-sm">
      <p className="font-medium">Cambió el saldo pendiente</p>
      <p className="tabular-nums">Antes {formatMoneyAmount(balance.previous, payableCurrency)} · Ahora {formatMoneyAmount(balanceSerialized, payableCurrency)}</p>
      <p>{balanceSerialized === "0.00" ? "La deuda ya está saldada. No se registró otro pago."
        : "No se registró este pago. Conservamos el monto que ingresaste. Revisalo antes de confirmar."}</p>
    </div>
  );

  if (balanceSerialized === "0.00") {
    return <div className="space-y-3">
      {recovery}
      {balanceNotice || <p role="status">La deuda ya está saldada.</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Link href={payableHref} className="inline-flex min-h-11 items-center underline">Ver cuenta por pagar</Link>
    </div>;
  }

  if (matchingAccounts.length === 0) {
    return (
      <div className={variant === "card" ? "rounded-lg border bg-card p-6" : undefined}>
        {recovery}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <p className="text-sm text-muted-foreground">
          No hay cuentas de tesorería activas en {payableCurrency}. Creá una cuenta con esa moneda primero.
        </p>
        {onCancel ? (
          <div className="mt-4 flex justify-end">
            <Button type="button" variant="outline" onClick={onCancel}>
              Cerrar
            </Button>
          </div>
        ) : null}
      </div>
    );
  }

  const confirmAmountLabel = (() => {
    try {
      return formatMoneyAmount(roundMoney(amount), payableCurrency);
    } catch {
      return amount;
    }
  })();

  return (
    <div
      className={variant === "card" ? "rounded-lg border bg-card p-6" : undefined}
      data-testid={fieldMode ? "payables-field-payment-form" : undefined}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <fieldset disabled={isPending} aria-busy={isPending} className="min-w-0 space-y-4">
        {recovery}
        {balanceNotice}
        {error && (
          <p role="alert" className="rounded bg-destructive/10 p-3 text-sm text-destructive">{error}</p>
        )}

        {fieldMode && !changedBalance ? (
          <p className="text-sm font-medium" data-testid="payables-field-pending-balance">
            Saldo pendiente: {formatMoneyAmount(balanceSerialized, payableCurrency)}
          </p>
        ) : null}

        <div className={step === "confirm" ? "hidden" : undefined}>
          <div className={fieldMode ? "space-y-4" : "grid grid-cols-1 gap-4 sm:grid-cols-2"}>
            <div className={fieldMode ? "space-y-1" : "sm:col-span-2 space-y-1"}>
              <Label htmlFor="payment-account">Cuenta de tesorería ({payableCurrency})</Label>
              <Select onValueChange={setAccountId} value={accountId}>
                <SelectTrigger id="payment-account">
                  <SelectValue placeholder="Seleccionar cuenta…" />
                </SelectTrigger>
                <SelectContent>
                  {matchingAccounts.map((a) => (
                    <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="paymentDate">Fecha de pago</Label>
              {fieldMode ? (
                <Input
                  id="paymentDate"
                  name="paymentDate"
                  type="date"
                  required
                  value={paymentDate}
                  onChange={(e) => setPaymentDate(e.target.value)}
                />
              ) : (
                <Input id="paymentDate" name="paymentDate" type="date" required />
              )}
            </div>

            <div className="space-y-1">
              <Label htmlFor="amount">Monto ({payableCurrency})</Label>
              <DecimalInput
                key={amountRevision}
                id="amount"
                name="amount"
                required
                value={amount}
                onValueChange={setAmount}
                placeholder="0,00"
                className={cn(flash && "ring-2 ring-primary transition-shadow")}
              />
              {fieldMode ? (
                <Button
                  type="button"
                  variant="outline"
                  className="mt-2 min-h-11 w-full"
                  data-testid="payables-field-pay-full"
                  onClick={() => fillAmount(balanceSerialized)}
                >
                  Pagar saldo total
                </Button>
              ) : null}
              <FillableAmount
                className="pt-1"
                onPick={(v) => fillAmount(v)}
                toastOnPick={() => "Monto completado con el saldo pendiente."}
                suggestions={[
                  {
                    label: "Saldo pendiente",
                    amount: balanceSerialized,
                    currency: payableCurrency,
                  },
                ]}
              />
            </div>
          </div>

          <ManualFxField currency={payableCurrency} value={fxRate} onValueChange={setFxRate} disabled={isPending} />
          <SettlementFields
            idPrefix="payment"
            paymentMethod={paymentMethod}
            onPaymentMethodChange={setPaymentMethod}
          />

          <div className="space-y-1">
            <Label htmlFor="notes">Notas (opcional)</Label>
            <Textarea id="notes" name="notes" rows={3} />
          </div>
        </div>

        {step === "confirm" ? (
          <div
            className="space-y-3 rounded-lg border bg-muted/30 p-4 text-sm"
            data-testid="payables-field-payment-confirm"
          >
            <p className="font-medium">Confirmá el pago</p>
            <dl className="space-y-2">
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">Proveedor</dt>
                <dd className="min-w-0 text-right font-medium [overflow-wrap:anywhere]">{supplierName}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">{changedBalance && compareDecimal(roundMoney(amount), balanceSerialized) < 0 ? "Pago parcial" : "Monto"}</dt>
                <dd className="font-medium tabular-nums">{confirmAmountLabel}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">Cuenta</dt>
                <dd className="font-medium">{selectedAccountName()}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">Fecha</dt>
                <dd className="font-medium">{formatDate(paymentDate)}</dd>
              </div>
              {payableCurrency !== "ARS" ? <div className="flex justify-between gap-2"><dt className="text-muted-foreground">Tipo de cambio</dt><dd>{fxRate} ARS por 1 {payableCurrency}</dd></div> : null}
            </dl>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setStep("form")} disabled={isPending}>
                Volver
              </Button>
              <Button type="submit" disabled={isPending} data-testid="payables-field-confirm-pay">
                {isPending ? "Guardando…" : "Confirmar pago"}
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={isPending} onClick={() => { if (!isBusy()) (onCancel ?? (() => router.back()))(); }}>
              Cancelar
            </Button>
            {needsReview ? (
              <Button
                type="submit"
                disabled={isPending}
                data-testid="payables-field-review-pay"
              >
                {changedBalance ? "Revisar pago" : "Registrar pago"}
              </Button>
            ) : (
              <Button type="submit" disabled={isPending}>
                {isPending ? "Guardando…" : "Registrar pago"}
              </Button>
            )}
          </div>
        )}
        </fieldset>
      </form>
    </div>
  );
}
