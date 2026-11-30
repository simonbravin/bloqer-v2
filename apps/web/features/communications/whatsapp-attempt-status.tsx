import { Badge } from "@/components/ui/badge";
type Attempt = { number: number; status: string; progress: string | null; sentAt: string | null; deliveredAt: string | null; readAt: string | null; failedAt: string | null; requiresReview: boolean; errorCode: string | null };
const labels: Record<string, string> = { PREPARED: "Preparado · sin enviar", DISPATCHING: "En proceso · verificar resultado", ACCEPTED: "Aceptado por Meta", REJECTED: "Rechazado por Meta", UNKNOWN: "Resultado incierto · requiere revisión", sent: "Enviado", delivered: "Entregado", read: "Leído" };
export function WhatsAppAttemptStatus({ attempt }: { attempt: Attempt }) {
  return <div className="space-y-1 text-sm"><Badge variant="outline">Intento {attempt.number} · {labels[attempt.status]}</Badge>
    {attempt.progress && <p>{labels[attempt.progress]}</p>}
    {attempt.sentAt && <p>Enviado: {new Date(attempt.sentAt).toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires" })}</p>}
    {attempt.deliveredAt && <p>Entregado: {new Date(attempt.deliveredAt).toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires" })}</p>}
    {attempt.readAt && <p>Leído: {new Date(attempt.readAt).toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires" })}</p>}
    {attempt.failedAt && <p className="text-destructive">Meta informó un fallo. {attempt.requiresReview ? "También hay evidencia de avance; requiere revisión." : "Revisá el resultado con el administrador."}</p>}
    {attempt.errorCode && <p className="break-all text-muted-foreground">Referencia del resultado: {attempt.errorCode}</p>}
  </div>;
}
