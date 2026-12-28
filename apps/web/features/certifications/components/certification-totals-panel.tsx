"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { CertificationStatus } from "@bloqer/database";
import { ReasonActionButton } from "@/components/feedback/reason-action-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useOperationalAction } from "@/hooks/use-operational-action";
import { formatMoneyAmount } from "@/lib/format-money";

interface CertificationTotalsPanelProps {
  status: CertificationStatus;
  defaultIssueDate: string;
  expectedRevision?: string;
  currency: string;
  totalAmount: string;
  /** EDIT CERTIFICATIONS — emitir / cancelar */
  canEdit?: boolean;
  canIssue?: boolean;
  /** APPROVE CERTIFICATIONS — aprobar / rechazar */
  canApprove?: boolean;
  onIssue: (
    issueDate: string,
    expectedRevision?: string,
  ) => Promise<{ ok: true } | { error: string }>;
  onApprove: () => Promise<{ ok: true } | { error: string }>;
  onReject: () => Promise<{ ok: true } | { error: string }>;
  onCancel: (reason?: string) => Promise<{ ok: true } | { error: string }>;
}

export function CertificationTotalsPanel({
  status,
  defaultIssueDate,
  expectedRevision,
  currency,
  totalAmount,
  canEdit = false,
  canIssue = true,
  canApprove = false,
  onIssue,
  onApprove,
  onReject,
  onCancel,
}: CertificationTotalsPanelProps) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const issueDate = selectedDate ?? defaultIssueDate;
  const dateError = !issueDate
    ? "Indicá la fecha de emisión."
    : issueDate > defaultIssueDate
      ? "La fecha de emisión no puede ser futura."
      : null;
  const { pending: isPending, run: execute } = useOperationalAction({ onError: setError });

  function run(action: () => Promise<{ ok: true } | { error: string }>, successMsg: string) {
    void execute(async () => {
      setError(null);
      const result = await action();
      if ("error" in result) {
        setError(result.error);
        toast.error(result.error);
        return;
      }
      toast.success(successMsg);
      router.refresh();
    });
  }

  const isTerminal = status === "REJECTED" || status === "CANCELLED";
  const showIssue = canEdit && canIssue && status === "DRAFT";
  const showReview = canApprove && status === "ISSUED";
  const showCancel =
    canEdit && (status === "DRAFT" || status === "ISSUED" || status === "APPROVED");
  const showActions = showIssue || showReview || showCancel;

  return (
    <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border bg-card px-4 py-3">
      <div>
        <h2 className="text-xs font-medium text-muted-foreground">Totales del período</h2>

        <dl className="space-y-2 text-sm">
          <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <dt className="text-sm">Monto certificado</dt>
            <dd className="font-mono text-xl font-semibold tracking-tight">
              {formatMoneyAmount(totalAmount, currency)}{" "}
              <span className="text-xs font-normal text-muted-foreground">{currency}</span>
            </dd>
          </div>
        </dl>
      </div>

      {!isTerminal && showActions && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-end gap-2">
            {showIssue && (
              <>
                <div className="w-full space-y-1.5 sm:w-auto">
                  <Label htmlFor="cert-issue-date">Fecha de emisión del certificado</Label>
                  <Input
                    id="cert-issue-date"
                    type="date"
                    required
                    className="min-h-11 md:h-9 md:min-h-9"
                    value={issueDate}
                    max={defaultIssueDate}
                    disabled={isPending}
                    aria-invalid={!!dateError}
                    aria-describedby="cert-issue-date-hint"
                    onChange={(event) => {
                      setSelectedDate(event.target.value);
                      setError(null);
                    }}
                  />
                </div>
                <Button
                  size="sm"
                  className="min-h-11 md:min-h-9"
                  disabled={isPending || !!dateError}
                  onClick={() =>
                    run(() => onIssue(issueDate, expectedRevision), "Certificación emitida")
                  }
                >
                  Emitir certificación
                </Button>
              </>
            )}
            {showReview && (
              <>
                <Button
                  size="sm"
                  className="min-h-11 md:min-h-9"
                  disabled={isPending}
                  onClick={() => run(onApprove, "Certificación aprobada")}
                >
                  Aprobar
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={isPending}
                  onClick={() => run(onReject, "Certificación rechazada")}
                >
                  Rechazar
                </Button>
              </>
            )}
            {showCancel && (
              <ReasonActionButton
                label="Cancelar certificación"
                title="Cancelar certificación"
                description="La certificación quedará cancelada. Revisá sus documentos vinculados antes de continuar."
                confirmLabel="Cancelar certificación"
                requiresReason={status !== "DRAFT"}
                disabled={isPending}
                variant="ghost"
                className="text-muted-foreground hover:text-destructive"
                successMessage="Certificación cancelada"
                action={(reason) => onCancel(reason)}
              />
            )}
          </div>
          {showIssue && (
            <p
              id="cert-issue-date-hint"
              role={dateError ? "alert" : undefined}
              className={dateError ? "text-xs text-destructive" : "text-xs text-muted-foreground"}
            >
              {dateError ??
                "Para cargar un certificado anterior, usá la fecha del documento original."}
            </p>
          )}
          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
