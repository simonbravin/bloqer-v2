"use client";

import { useState } from "react";
import type { ContractCertificateAiPreview } from "@bloqer/services";
import { formatDbDate, formatGroupedDecimal } from "@bloqer/utils";
import { DOCUMENT_INTAKE_MAX_BYTES } from "@bloqer/validators";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { formatMoneyDisplay } from "@/lib/format-money";
import { useAiQuotaCooldown } from "@/lib/use-ai-quota-cooldown";

export type CertificateAiAction = (
  form: FormData,
) => Promise<{ preview: ContractCertificateAiPreview } | { error: string; retryAfterSec?: number }>;

type Props = {
  file: File;
  revision: string;
  action: CertificateAiAction;
  pending: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
  setError: (message: string | null) => void;
};

function percentage(value: string | null) {
  return value === null ? "Sin dato" : formatGroupedDecimal(value, 4) + " %";
}

export function CertificateAiReview({ file, revision, action, pending, run, setError }: Props) {
  const [authorized, setAuthorized] = useState<File | null>(null);
  const [result, setResult] = useState<{
    file: File;
    revision: string;
    preview: ContractCertificateAiPreview;
  } | null>(null);
  const { blocked, isBlocked, onResponse } = useAiQuotaCooldown();
  const preview = result?.file === file && result.revision === revision ? result.preview : null;
  const eligible =
    file.type === "application/pdf" && file.size > 0 && file.size <= DOCUMENT_INTAKE_MAX_BYTES;

  function review() {
    if (pending || !eligible || authorized !== file || isBlocked()) return;
    void run(async () => {
      setError(null);
      setAuthorized(null);
      setResult(null);
      const form = new FormData();
      form.set("file", file);
      form.set("revision", revision);
      form.set("consent", "yes");
      const response = await action(form);
      if ("error" in response) {
        if (response.retryAfterSec) {
          const headers = new Headers({ "Retry-After": String(response.retryAfterSec) });
          return setError(onResponse({ status: 429, headers }, response.error));
        }
        return setError(response.error);
      }
      setResult({ file, revision, preview: response.preview });
    });
  }

  return (
    <section
      className="min-w-0 space-y-3 rounded-lg border p-3 text-sm"
      aria-labelledby="certificate-ai-title"
    >
      <h3 className="font-medium" id="certificate-ai-title">
        Lectura opcional con Bloqer AI
      </h3>
      <p className="text-muted-foreground">
        Para escaneos o formatos difíciles. «Leer certificado» usa la lectura local. La IA recibe el
        PDF completo, incluidas firmas y datos personales si los contiene. Bloqer compara los
        códigos en la obra y no guarda esta consulta.
      </p>
      {eligible ? (
        <>
          <div className="flex items-start gap-2">
            <Checkbox
              id="certificate-ai-consent"
              disabled={pending || blocked}
              checked={authorized === file}
              onCheckedChange={(checked) => setAuthorized(checked === true ? file : null)}
            />
            <Label htmlFor="certificate-ai-consent" className="leading-5">
              Autorizo enviar este PDF al proveedor de IA para una consulta.
            </Label>
          </div>
          <Button
            type="button"
            variant="outline"
            disabled={pending || blocked || authorized !== file}
            onClick={review}
          >
            Revisar PDF con IA
          </Button>
        </>
      ) : (
        <p>Para usar IA elegí un PDF de hasta 3 MB y 100 páginas.</p>
      )}
      {preview && (
        <>
          <p role="status" className="font-medium">
            Lectura de IA para verificar ·{" "}
            {preview.hasStockpiling ? "Posible acopio" : "Avance de obra"}
          </p>
          <p>
            Contrastá las sugerencias con el original. La consulta no carga avances ni genera
            cobros.
          </p>
          <dl className="grid gap-3 sm:grid-cols-3">
            <div>
              <dt className="text-muted-foreground">Período leído</dt>
              <dd>
                {formatDbDate(preview.periodStart)} – {formatDbDate(preview.periodEnd)}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Monto adjudicado</dt>
              <dd>
                {formatMoneyDisplay(preview.contractAmount, preview.currency ?? undefined)}{" "}
                {preview.currency}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Bruto del certificado</dt>
              <dd>
                {formatMoneyDisplay(preview.certificateAmount, preview.currency ?? undefined)}{" "}
                {preview.currency}
              </dd>
            </div>
          </dl>
          {!!preview.warnings.length && (
            <ul className="list-disc pl-5">
              {preview.warnings.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          )}
          {!!preview.lines.length && (
            <ul
              className="max-h-[35dvh] divide-y overflow-y-auto rounded-md border"
              aria-label="Partidas leídas por IA"
            >
              {preview.lines.map((row, index) => (
                <li key={index} className="space-y-1 break-words p-3">
                  <p className="font-medium">
                    {row.code} · {row.name ?? "Sin coincidencia contractual"}
                  </p>
                  <p>
                    Página {row.page} ·{" "}
                    {preview.hasStockpiling
                      ? "Acopio " + percentage(row.stockpilingPct)
                      : "Período " +
                        percentage(row.periodPct) +
                        " · Acumulado " +
                        percentage(row.cumulativePct)}
                  </p>
                  {row.issues.map((issue) => (
                    <p key={issue} className="text-destructive">
                      {issue}
                    </p>
                  ))}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
