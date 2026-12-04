import type { getWhatsAppAdministration } from "@bloqer/services";
import { Badge } from "@/components/ui/badge";

type Attempt = Awaited<ReturnType<typeof getWhatsAppAdministration>>["history"][number]["attempts"][number];
const labels: Record<Attempt["status"], string> = {
  PREPARED: "Preparado · sin enviar",
  DISPATCHING: "En proceso · verificar resultado",
  ACCEPTED: "Aceptado por Meta",
  REJECTED: "Rechazado por Meta",
  UNKNOWN: "Resultado incierto · requiere revisión",
};
const argentinaTime = new Intl.DateTimeFormat("es-AR", {
  dateStyle: "short",
  timeStyle: "medium",
  timeZone: "America/Argentina/Buenos_Aires",
});

export function WhatsAppAttemptStatus({ attempt }: { attempt: Attempt }) {
  const milestones = [
    ["Aceptación registrada", attempt.acceptanceRecordedAt],
    ["Enviado", attempt.sentAt],
    ["Entregado", attempt.deliveredAt],
    ["Leído", attempt.readAt],
    ["Fallo informado", attempt.failedAt],
  ] as const;
  return <div className="space-y-1 text-sm">
    <Badge variant="outline">Intento {attempt.number} · {labels[attempt.status]}</Badge>
    <dl>
      {milestones.map(([label, at]) => at && <div key={label} className="flex flex-wrap gap-x-2">
        <dt>{label}</dt>
        <dd className="text-muted-foreground"><time dateTime={at}>{argentinaTime.format(new Date(at))}</time></dd>
      </div>)}
    </dl>
    {attempt.status === "ACCEPTED" && !attempt.deliveredAt && !attempt.readAt && <p>Sin constancia de entrega o lectura.</p>}
    {attempt.failedAt && <p className="text-destructive">{attempt.requiresReview ? "Meta informó avance y fallo para el mismo intento. Requiere revisión." : "Revisá el fallo con el administrador."}</p>}
    {attempt.errorCode && <p className="break-all text-muted-foreground">Referencia del resultado: {attempt.errorCode}</p>}
  </div>;
}
