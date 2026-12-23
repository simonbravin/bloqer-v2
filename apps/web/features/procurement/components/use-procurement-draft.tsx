"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useManualDraftAttempt } from "@/lib/use-manual-draft-attempt";
import { verifyProcurementDraftAction, type ProcurementDraftActor } from "../procurement-draft-actions";
import { procurementAmberCalloutClass } from "../lib/procurement-ui";
import type { useProcurementAction } from "../lib/use-procurement-action";

type Result = { id: string } | { error: string; verify?: boolean };

/** Keep the attempt through a lost response, including a return from another tab or a reload.
 * Checking a result is read-only and must not submit the current form or its files. */
export function useProcurementDraft(
  kind: "order" | "request",
  actor: ProcurementDraftActor,
  companyId: string,
  projectId: string,
  action: Pick<ReturnType<typeof useProcurementAction>, "run" | "pending">,
  onSuccess?: () => void,
  hasPendingEvidence = false,
) {
  const router = useRouter();
  const attempt = useManualDraftAttempt(kind, [actor.tenantId, actor.actorUserId, companyId, projectId]);
  const [uncertainId, setUncertainId] = useState<string | null>(null);
  const [verification, setVerification] = useState<"missing" | "saved" | null>(null);
  const [listed, setListed] = useState(false);
  // Navigation (or a subsequent file upload) can fail after the successful response.
  // Never let the same mounted form submit a fresh UUID as a result.
  const confirmedId = useRef<string | null>(null);
  const pendingId = uncertainId ?? attempt.pendingId;
  const noun = kind === "order" ? "orden" : "solicitud";
  const list = `/proyectos/${projectId}/${kind === "order" ? "ordenes-compra" : "solicitudes-compra"}`;

  async function save(create: (key: string) => Promise<Result>) {
    const key = confirmedId.current ?? await attempt.claim();
    setVerification(null);
    setListed(false);
    try {
      const result = await create(key);
      if ("id" in result) {
        confirmedId.current = key;
        attempt.complete();
        setUncertainId(null);
      } else if (result.verify) {
        setUncertainId(key);
      }
      return result;
    } catch (error) {
      setUncertainId(key);
      throw error;
    }
  }

  function verify() {
    if (!pendingId) return;
    action.run(async () => {
      const found = await verifyProcurementDraftAction(kind, pendingId, { ...actor, projectId, companyId });
      if (!found) {
        setVerification("missing");
        return;
      }
      if (hasPendingEvidence) {
        // Only a matching retry of the original submission may attach the selected files.
        setVerification("saved");
        return;
      }
      confirmedId.current = pendingId;
      attempt.complete();
      setUncertainId(null);
      onSuccess?.();
      router.replace(`${list}/${pendingId}`);
      router.refresh();
    });
  }

  function startAnother() {
    confirmedId.current = null;
    attempt.reset();
    setUncertainId(null);
    setVerification(null);
    setListed(false);
  }

  const keepFiles = verification === "saved" && hasPendingEvidence;
  const notice = pendingId && (
    <div className={procurementAmberCalloutClass}>
      <p role="status">
        {keepFiles ? "La solicitud se guardó. Volvé a guardar con los mismos datos para subir los archivos pendientes." : (
          <>
            {verification === "missing" ? "No pudimos encontrar el documento con tu acceso actual." : `Hay un intento de guardado de ${noun} sin confirmar.`}
            {" "}Podés volver a guardar con los mismos datos. Revisá el listado antes de empezar otra {noun}.
          </>
        )}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {keepFiles ? (
          <Link href={`${list}/${pendingId}`} target="_blank" rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center px-2 underline">Ver solicitud</Link>
        ) : (
          <Button type="button" variant="outline" className="min-h-11" onClick={verify} disabled={action.pending}>
            Verificar guardado
          </Button>
        )}
        <Link href={list} target="_blank" rel="noopener noreferrer" onClick={() => setListed(true)}
          className="inline-flex min-h-11 items-center px-2 underline">Revisar listado</Link>
        {listed && (
          <Button type="button" variant="outline" className="min-h-11" disabled={action.pending} onClick={startAnother}>
            Empezar otra {noun}
          </Button>
        )}
      </div>
    </div>
  );
  return { save, notice };
}
