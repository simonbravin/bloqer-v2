import { notFound, redirect } from "next/navigation";
import { getWhatsAppAdministration, getWhatsAppCompanySelection, ServiceError } from "@bloqer/services";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";
import { PageShell } from "@/components/layout/page-shell";
import { PageListHeader } from "@/components/ui/page-list-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { WhatsAppLinkSection } from "@/features/communications/whatsapp-link-section";
import { WhatsAppAttemptStatus } from "@/features/communications/whatsapp-attempt-status";
import { WhatsAppForm, WhatsAppSubmit } from "@/features/communications/whatsapp-submit";
import { whatsappAdminAction } from "./actions";

export default async function WhatsAppSettingsPage({ searchParams }: { searchParams: Promise<{ empresa?: string; evidencia?: string; page?: string; recipientPage?: string; reconcileAfter?: string; notice?: string; actionError?: string }> }) {
  const ctx = await buildTenantServiceContext(); if (!ctx) redirect("/login");
  if (!ctx.roles.some(role => role === "OWNER" || role === "ADMIN")) notFound();
  const query = await searchParams;
  const selection = await getWhatsAppCompanySelection(ctx, query.empresa).catch(error => { if (error instanceof ServiceError && ["FORBIDDEN", "NOT_FOUND"].includes(error.code)) notFound(); throw error; });
  const companyFilter = <form method="get" action="/configuracion/whatsapp" className="flex flex-wrap items-end gap-3">
    <div className="min-w-0 space-y-1"><Label htmlFor="whatsapp-company">Empresa</Label><select id="whatsapp-company" name="empresa" required defaultValue={selection.company?.id ?? ""} className="flex h-10 w-full max-w-full rounded-md border bg-background px-3 text-sm"><option value="">Elegí una empresa</option>{selection.companies.map(company => <option key={company.id} value={company.id}>{company.name}</option>)}</select></div>
    <Button type="submit" variant="outline" disabled={selection.companies.length === 0}>Ver empresa</Button>
  </form>;
  if (!selection.company) return <PageShell variant="default" className="space-y-6"><PageListHeader title="WhatsApp" />{companyFilter}<p className="text-sm">{selection.companies.length ? "Elegí una empresa para administrar su conexión, consentimientos e historial." : "No hay empresas activas disponibles."}</p>{query.actionError && <p role="alert" className="text-sm text-destructive">{query.actionError}</p>}</PageShell>;
  const companyId = selection.company.id;
  const data = await getWhatsAppAdministration({ ...ctx, companyId }, Number(query.page ?? "1"), Number(query.recipientPage ?? "1"), query.evidencia).catch(error => { if (error instanceof ServiceError && error.code === "FORBIDDEN") notFound(); throw error; });
  const active = data.connections.find(c => c.status === "ACTIVE");
  const href = (changes: Record<string, string> = {}) => `?${new URLSearchParams({ empresa: companyId, page: String(data.page), recipientPage: String(data.recipientPage), ...(data.receiptFilter ? { evidencia: data.receiptFilter } : {}), ...(query.reconcileAfter ? { reconcileAfter: query.reconcileAfter } : {}), ...changes })}`;
  const formScope = <><input type="hidden" name="empresa" value={companyId} /><input type="hidden" name="page" value={data.page} /><input type="hidden" name="recipientPage" value={data.recipientPage} /><input type="hidden" name="reconcileAfter" value={query.reconcileAfter ?? ""} /><input type="hidden" name="evidencia" value={data.receiptFilter ?? ""} /></>;
  return <PageShell variant="default" className="space-y-6">
    <PageListHeader title="WhatsApp" actions={<Button asChild variant="outline"><a href={`/configuracion/whatsapp/respuestas?${new URLSearchParams({ empresa: companyId })}`}>Respuestas recibidas</a></Button>} />
    {companyFilter}
    <WhatsAppLinkSection companyId={companyId} />
    {query.notice && <p role="status" className="text-sm text-green-700 dark:text-green-400">{query.notice}</p>}
    {query.actionError && <p role="alert" className="text-sm text-destructive">{query.actionError}</p>}
    <section className="rounded-lg border bg-card p-4 space-y-2">
      <div className="flex flex-wrap items-center gap-2"><h2 className="font-semibold">Conexión de la empresa</h2><Badge variant="secondary">{active ? "Número conectado" : "Sin número conectado"}</Badge><Badge variant="outline">{data.enabled ? "Canal habilitado" : "Envíos deshabilitados"}</Badge></div>
      <p className="text-sm text-muted-foreground">Registrá el número propio de esta empresa cuando esté disponible. Verificar la conexión y registrar consentimiento no envía mensajes.</p>
      <p className="text-sm text-muted-foreground">En cada OC, WhatsApp y seguimiento permite revisar y confirmar el envío al proveedor. Para una OC pendiente, Avisar aprobación por WhatsApp permite avisar a un aprobador interno con consentimiento y acceso vigente. Ambos envíos requieren confirmación; no se envían automáticamente al cambiar el estado de la compra. El PDF manual sigue disponible.</p>
      {!data.configured && <p className="text-sm">Pendiente de preparación del canal por el administrador de la plataforma. Podés volver cuando estén disponibles el número y las credenciales de Meta.</p>}
      {active && <div className="space-y-3"><p>{active.displayPhoneNumber}</p><p className="text-sm text-muted-foreground">Al desconectar se elimina la credencial guardada y se bloquean nuevos envíos. El historial y los estados tardíos se conservan.</p><WhatsAppForm action={whatsappAdminAction}>{formScope}<input type="hidden" name="action" value="disconnect" /><input type="hidden" name="id" value={active.id} /><WhatsAppSubmit destructive>Desconectar número</WhatsAppSubmit></WhatsAppForm></div>}
      <details className="pt-2"><summary className="cursor-pointer text-sm font-medium">{active ? "Rotar credencial" : "Configurar conexión administrada"}</summary>
        <WhatsAppForm action={whatsappAdminAction} className="mt-4 grid gap-4 sm:grid-cols-2" autoComplete="off">
          {formScope}
          <input type="hidden" name="action" value="connect" />
          <div className="space-y-1"><Label htmlFor="waba">ID de cuenta WhatsApp Business</Label><Input id="waba" name="wabaId" required maxLength={40} pattern="[0-9]+" inputMode="numeric" defaultValue={active?.wabaId} readOnly={Boolean(active)} /></div>
          <div className="space-y-1"><Label htmlFor="phone-id">ID del número en Meta</Label><Input id="phone-id" name="phoneNumberId" required maxLength={40} pattern="[0-9]+" inputMode="numeric" defaultValue={active?.phoneNumberId} readOnly={Boolean(active)} /></div>
          <div className="space-y-1 sm:col-span-2"><Label htmlFor="access-token">Credencial de acceso</Label><Input id="access-token" name="accessToken" type="password" autoComplete="new-password" required maxLength={8192} /><p className="text-xs text-muted-foreground">Solo se escribe. No se muestra ni se puede recuperar desde esta pantalla.</p></div>
          <div className="sm:col-span-2"><WhatsAppSubmit disabled={!data.configured}>{active ? "Verificar y rotar" : "Verificar y conectar"}</WhatsAppSubmit></div>
        </WhatsAppForm>
      </details>
    </section>
    <section className="rounded-lg border bg-card p-4 space-y-4">
      <h2 className="font-semibold">Consentimiento y bajas</h2>
      <p className="text-sm text-muted-foreground">Un teléfono cargado en el Directorio no autoriza WhatsApp. Registrá la autorización del destinatario para esta empresa. Si cambia el teléfono, registrá un consentimiento nuevo; se conserva el anterior con su baja.</p>
      {active ? <WhatsAppForm action={whatsappAdminAction} className="grid gap-4 sm:grid-cols-2">
        {formScope}
        <input type="hidden" name="action" value="consent" /><input type="hidden" name="connectionId" value={active.id} />
        <div className="space-y-1"><Label htmlFor="recipient">Destinatario</Label><select id="recipient" name="recipient" required className="flex h-10 w-full rounded-md border bg-background px-3 text-sm"><option value="">Elegí un proveedor o miembro</option><optgroup label="Proveedores">{data.choices.contacts.map(c => <option key={c.id} value={`contact:${c.id}`}>{c.legalName}</option>)}</optgroup><optgroup label="Miembros">{data.choices.members.map(m => <option key={m.id} value={`user:${m.id}`}>{m.name}</option>)}</optgroup></select></div>
        <div className="space-y-1"><Label htmlFor="phone">Teléfono internacional</Label><Input id="phone" name="phoneNumber" required inputMode="numeric" pattern="[1-9][0-9]{6,14}" maxLength={15} /><p className="text-xs text-muted-foreground">Código de país y número completo, solo dígitos. Confirmalo con el destinatario.</p></div>
        <div className="space-y-1 sm:col-span-2"><Label htmlFor="evidence">Evidencia del consentimiento</Label><Textarea id="evidence" name="consentEvidence" required minLength={10} maxLength={1000} placeholder="Cuándo, cómo y para qué comunicaciones autorizó este canal." /></div>
        <div className="sm:col-span-2"><WhatsAppSubmit>Registrar consentimiento</WhatsAppSubmit></div>
      </WhatsAppForm> : <p className="text-sm">Primero conectá el número de la empresa.</p>}
      <ul className="divide-y">{data.recipients.map(r => <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><p className="font-medium">{r.name}</p><p className="text-sm text-muted-foreground">+{r.phoneNumber} · {r.optedOut ? "Dado de baja" : "Consentimiento registrado"}</p></div>{!r.optedOut && <WhatsAppForm action={whatsappAdminAction}>{formScope}<input type="hidden" name="action" value="optout" /><input type="hidden" name="id" value={r.id} /><WhatsAppSubmit>Registrar baja</WhatsAppSubmit></WhatsAppForm>}</li>)}</ul>
      <nav aria-label="Páginas de consentimientos de WhatsApp" className="flex flex-wrap items-center gap-4 text-sm">{data.recipientPage > 1 && <a href={href({ recipientPage: String(data.recipientPage - 1) })}>Consentimientos anteriores</a>}<span>Página {data.recipientPage} · {data.recipientTotal} consentimientos</span>{data.recipientHasMore && <a href={href({ recipientPage: String(data.recipientPage + 1) })}>Más consentimientos</a>}</nav>
    </section>
    <section aria-labelledby="historial-entregas" className="rounded-lg border bg-card p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 id="historial-entregas" className="font-semibold">Historial de entregas</h2><WhatsAppForm action={whatsappAdminAction}>{formScope}<input type="hidden" name="action" value="recover" /><WhatsAppSubmit>{query.reconcileAfter ? "Continuar revisión de estados" : "Revisar estados pendientes"}</WhatsAppSubmit></WhatsAppForm></div>
      {query.reconcileAfter && <p className="text-sm">La revisión sigue en el próximo lote. <a className="underline" href={href({ reconcileAfter: "" })}>Reiniciar revisión</a></p>}
      <p className="text-sm text-muted-foreground">Las fechas se muestran en hora argentina. La revisión recupera intentos vencidos y asocia los estados recibidos sin reenviar mensajes. La aprobación y la confirmación se registran desde la OC.</p>
      {data.unassignedEvents > 0 && <p role="alert" className="text-sm">Hay {data.unassignedEvents} estados recibidos sin asociar a un intento. Usá Revisar estados pendientes; si persisten, requieren revisión de la conexión y su evidencia.</p>}
      <form method="get" action="/configuracion/whatsapp#historial-entregas" className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="empresa" value={companyId} />
        <input type="hidden" name="recipientPage" value={data.recipientPage} />
        {query.reconcileAfter && <input type="hidden" name="reconcileAfter" value={query.reconcileAfter} />}
        <div className="min-w-0 space-y-1">
          <Label htmlFor="whatsapp-receipt-filter">Evidencia de recepción</Label>
          <select id="whatsapp-receipt-filter" name="evidencia" defaultValue={data.receiptFilter ?? ""} className="flex h-10 w-full max-w-full rounded-md border bg-background px-3 text-sm">
            <option value="">Todos los envíos</option>
            <option value="accepted-only">Aceptados sin entrega ni lectura</option>
            <option value="received">Con entrega o lectura</option>
          </select>
        </div>
        <Button type="submit" variant="outline">Filtrar historial</Button>
      </form>
      {data.history.length === 0 ? <p className="text-sm">{data.receiptFilter ? "No hay envíos para esta evidencia en la página consultada." : "Todavía no hay entregas registradas."}</p> :
        <ul className="divide-y">{data.history.map(d => <li key={d.id} className="space-y-2 py-3">
          <p className="break-words font-medium">+{d.phoneNumber} · {d.templateName}{d.cancelled ? " · Cancelado" : ""}</p>
          <p className="break-all text-xs text-muted-foreground">Referencia del envío <code>{d.id}</code></p>
          <p className="text-xs text-muted-foreground">Creado el <time dateTime={d.createdAt}>{new Date(d.createdAt).toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires" })}</time></p>
          {d.attempts.map(attempt => <WhatsAppAttemptStatus key={attempt.id} attempt={attempt} />)}
        </li>)}</ul>}
      <nav aria-label="Páginas del historial de WhatsApp" className="flex items-center gap-4 text-sm">{data.page > 1 && <a href={href({ page: String(data.page - 1) }) + "#historial-entregas"}>Anterior</a>}<span>Página {data.page}</span>{data.hasMore && <a href={href({ page: String(data.page + 1) }) + "#historial-entregas"}>Siguiente</a>}</nav>
    </section>
  </PageShell>;
}
