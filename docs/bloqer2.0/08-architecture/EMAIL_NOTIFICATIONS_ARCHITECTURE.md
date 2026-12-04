# Email & notifications architecture — Bloqer 2.0

## Decisión

Enviar correos transaccionales con **Resend** cuando el proyecto tenga variables de entorno válidas. Las plantillas viven en **`@bloqer/email`** (HTML + texto plano en Phase 8E; React Email puede sustituir o complementar más adelante). Las **notificaciones in-app** siguen el modelo funcional ([`../02-modules/NOTIFICATIONS.md`](../02-modules/NOTIFICATIONS.md)); los **eventos** que disparan correo deben alinearse a [`../01-domain/EVENTS_AND_AUTOMATIONS.md`](../01-domain/EVENTS_AND_AUTOMATIONS.md) §4 y jobs ([`BACKGROUND_JOBS_ARCHITECTURE.md`](./BACKGROUND_JOBS_ARCHITECTURE.md)).

## Correo entrante del piloto I1

En una demo aislada, configurar el dominio de recepción en Resend y suscribir el evento `email.received` a `POST /api/integrations/document-intake/email`. En el servidor de esa demo se configuran `BLOQER_INBOUND_EMAIL_ENABLED`, `BLOQER_INBOUND_EMAIL_SIGNING_SECRET`, `BLOQER_INBOUND_EMAIL_API_KEY` y `BLOQER_INBOUND_EMAIL_ROUTES`. La última variable es una lista JSON con `address`, `tenantId`, `companyId` y `actorUserId` de cada empresa de prueba. Usar la cuenta técnica destinada al piloto, con acceso vigente de edición a AP corporativo. El receptor se apaga en producción y ante configuración incompleta. [Ejemplo de entorno](../../../.env.example) · [Evento oficial](https://resend.com/docs/webhooks/emails/received)

El servidor verifica los bytes firmados antes de interpretar el destino. Una única dirección de la tabla debe figurar en Para. Si figura otra empresa piloto en Para, CC o CCO, la entrega se omite. Se descargan los adjuntos a partir de sus identificadores en Resend. Se comprueban el formato y el límite de 3 MiB durante la descarga. [Recuperación de un adjunto](https://resend.com/docs/api-reference/emails/retrieve-received-email-attachment)

Una entrega terminada responde 204. Ante un fallo temporal de Resend, permisos o almacenamiento, el endpoint responde 503 y un reintento salta los originales ya confirmados. Si supera los 20 adjuntos admitidos se devuelve 422 antes de iniciar la carga. Para comprobar el circuito de correo real, enviar un archivo de prueba a la dirección demo, abrirlo en **Ingreso documental** y reintentar esa entrega desde el proveedor. Debe conservar el mismo renglón y los mismos bytes. [Contrato de recuperación](./DOCUMENT_INTAKE_RECOVERY_CONTRACT.md)

## Phase 8E — Foundation (implementado)

- **Config (`@bloqer/config`):** `isEmailConfigured()` y `getEmailEnv()` (retorna `null` si faltan o son inválidos `RESEND_API_KEY` + `RESEND_FROM_EMAIL`). No son obligatorias para arrancar la app; no se loguea la API key. `getPublicAppBaseUrl()` para enlaces absolutos en el cuerpo del mail (AUTH_URL, NEXT_PUBLIC_APP_URL, APP_URL).
- **Package (`@bloqer/email`):** `sendEmail({ to, subject, html, text, attachments? })` → `{ ok, provider: "resend" | "disabled", messageId?, error? }`. Si email no está configurado → `ok: true`, `provider: "disabled"` (no-op). Dependencia **`resend`** solo en este package. **Adjuntos (Phase 9C):** opcional `attachments: [{ filename, content, contentType }]` mapeado a la API de Resend (sin persistir el archivo).
- **Templates:** `notification-email.ts`, `operational-alert-email.ts`, `auth-email.ts` — mismo layout transaccional (encabezado Bloqer · organización, título, cuerpo, tabla de contexto, ítems, CTA, footer). El **Subject** de notificaciones, invitaciones y reportes se prefija con el tenant (`[Indari] …`). Auth (verificar email / reset) no lleva tenant porque el destinatario puede no tener workspace aún. Invitación: organización, quién invitó y roles. Reportes: organización, proyecto si aplica, nombre de archivo. El servicio de notificación resuelve contexto desde `tenantId` / `companyId` / `projectId` / entidad vinculada (SC, OC, facturas, certificación, parte de obra, recepción, documento, stock) al momento del send.
- **Service (`notification-email.service.ts`):** `sendNotificationEmail`, `sendOperationalAlertEmail` (solo tipos operativos Phase 8B). Carga `Notification` por `tenantId`, valida destinatario con membresía ACTIVE, envía al **email del usuario** (`User.email`). El **Subject** del correo se deriva del título de la notificación, prefijado con el nombre del tenant (`[Indari] Nueva solicitud · SC-003`) y saneado de saltos de línea (mitigación básica de header injection). No muta la notificación, no marca leída, no crea filas nuevas. AuthZ: **recipient** o **OWNER** / **ADMIN** (`canRunOperationalAlerts`).
- **No envío automático** desde creación de notificación, runners 8C, ni cron 8D (evita spam accidental). Phase 8F puede conectar cron/eventos con preferencias y dedupe de entrega.
- **Schema 8E:** sin tabla de entregas; **Phase 9D** agrega `EmailDeliveryLog` para trazabilidad de emails enviados (ver sección 9D).

## Phase 9C — Envío manual de reportes por email (implementado)

- **Acción explícita del usuario** (“Enviar por email” en pantallas de reporte). Los envíos periódicos usan la configuración de [reportes programados](./SCHEDULED_REPORTS_ARCHITECTURE.md).
- **`sendReportByEmail`** (`packages/report-pdf/src/report-email.service.ts`): valida input (Zod), genera CSV o PDF con los mismos builders que Phase 9A/9B, nombre de archivo con `safeReportFilename`, llama a `sendEmail` con adjunto. Si `isEmailConfigured()` es falso → devuelve `ok: true`, `provider: "disabled"`, `skippedReason: "email_not_configured"` (la UI indica envío simulado / correo deshabilitado).
- **Sin** subir adjuntos a R2, **sin** `DocumentAttachment` para el flujo de reporte por email.
- **Phase 9D:** cada intento de envío de reporte queda en **`EmailDeliveryLog`** (`REPORT_MANUAL`, `PENDING` → `SENT` \| `SKIPPED` \| `FAILED`).
- **PDF o CSV** para Aging CxC/CxP, EDT y costos y Avances del proyecto. Los demás reportes con envío manual ofrecen CSV en este recorrido.
- **Seguridad:** `recipientEmail` y `subject` validados/saneados en servidor; sin `tenantId` desde el cliente; mismos gates de permiso que las rutas `GET /api/reports/**`.
- **D-140:** quien tiene permiso de exportar puede elegir la dirección en este envío puntual. La autorización por destinatario corresponde a los [envíos programados](./SCHEDULED_REPORTS_ARCHITECTURE.md).

## Phase 9D — EmailDeliveryLog (foundation)

- **Modelo Prisma** `EmailDeliveryLog` (`tenantId`, `recipientEmail`, `subject`, `emailType`, `status`, `provider`, `providerMessageId`, `skippedReason`, `errorMessage`, vínculo opcional a entidad, `reportType`/`reportFormat` para reportes, `idempotencyKey` informativa, `metadata` acotado sin secretos).
- **Índices:** compuestos por tenant + fecha / destinatario / estado / tipo / entidad relacionada; **`@@index([tenantId, idempotencyKey])` sin `@@unique`** — no se bloquean reenvíos manuales por clave; dedupe duro queda para fases posteriores si el producto lo exige.
- **Servicio** `packages/services/src/email-delivery/email-delivery-log.service.ts`: `createEmailDeliveryLog`, `markEmailDeliverySent` \| `Skipped` \| `Failed`, `getEmailDeliveryLogById`, `listEmailDeliveryLogs`. Listado: solo **OWNER** / **ADMIN** (`canRunOperationalAlerts`).
- **`sendReportByEmail`:** crea fila `PENDING` antes de generar adjunto; `SKIPPED` + `email_not_configured` si Resend no está configurado; `SENT` / `FAILED` según `sendEmail`; `idempotencyKey` informativa por minuto (no bloquea reenvíos manuales).
- **`sendNotificationEmail` / `sendOperationalAlertEmail`:** registran cada intento (`NOTIFICATION` / `OPERATIONAL_ALERT`); skips tempranos crean fila `SKIPPED` con placeholder de email interno cuando no hubo destinatario real; **no** se activa envío automático al crear notificaciones in-app.
- **UI:** `/notificaciones/emails` — tabla con filtros básicos (OWNER/ADMIN).
- **Pendiente (post-17E):** cola de reintentos automáticos, destinatarios externos, dedupe estricta global. **Preferencias usuario + digest:** [D-114]. **Reportes programados:** ver [`SCHEDULED_REPORTS_ARCHITECTURE.md`](./SCHEDULED_REPORTS_ARCHITECTURE.md).

## Phase D-114 — Preferencias email + digest

- **Gate:** `shouldSendNotificationEmailForRecipient` en el path de `sendNotificationEmail*` (no cambia audiencia in-app).
- **Modelos:** `TenantNotificationEmailPolicy`, `UserNotificationEmailPreference`; `EmailDeliveryType.NOTIFICATION_DIGEST`.
- **UI:** `/configuracion/notificaciones`; política en `/configuracion/politicas` § Email a dirección.
- **Cron:** `/api/cron/notification-digest` diario `5 10 * * *` (10:05 UTC ≈ 07:05 ART). Hobby no permite crons horarios. El runner respeta `digestHourLocal` + ventana de catch-up el mismo día local.

## Justificación para Bloqer 2.0

- Aprobaciones, vencimientos de AR/AP, alertas operativas y recordatorios son **core** del día a día ([`../06-reports/`](../06-reports/), [`../03-finance/ACCOUNTS_RECEIVABLE.md`](../03-finance/ACCOUNTS_RECEIVABLE.md)).
- Resend encaja con despliegues tipo Vercel y dominios de envío verificados.
- Arranque local y previews sin credenciales Resend deben seguir siendo posibles (Q-009).

## Problemas que evita

- Emails **ad-hoc** sin trazabilidad ni diseño consistente.
- Mezclar **contenido** de email con strings en servicios sin plantilla.
- Caída del boot por variables de correo ausentes en desarrollo.

## Qué NO hacer

- No enviar email **síncrono** en la misma transacción crítica de pago/cobranza si puede bloquear — preferir **cola** o envío tras commit (según implementación).
- No incluir **datos sensibles** innecesarios (listados completos de proveedores, montos de otros tenants, etc.).
- No documentar **API keys** aquí.

## Modelo conceptual

- **Evento de dominio** → **Notification intent** (tenant, user(s), template, payload mínimo).
- **Idempotencia de entrega** por `event_id` / dedupe key (cuando exista log de entregas).
- **Preferencias** por usuario (futuro) sin romper obligatorias legales/seguridad.

## Pendientes (producto / técnico)

| ID | Descripción |
|----|-------------|
| **P-EMAIL-01** | **Phase 9D (base):** `EmailDeliveryLog` en Prisma + servicio + UI listado; ampliar con dedupe estricta / retención / export si hace falta |
| **P-EMAIL-02** | **Hecho ([D-114]):** preferencias por usuario por categoría + defaults por rol + política tenant |
| **P-EMAIL-03** | **Hecho MVP ([D-114]):** digest diario OWNER/ADMIN (conteos Pendientes + críticos). Pendiente: digest otros roles / semanal |
| **P-EMAIL-04** | Cola de reintentos / worker para envíos fallidos |
| **P-EMAIL-05** | Envíos **programados** — **MVP implementado** (Phase 17B–17E): CRUD, cron, `REPORT_SCHEDULED`, ejecutar ahora / reintentar fallidos. Pendiente: cola automática, externos, digest ZIP |

## Referencias funcionales

- [`../02-modules/NOTIFICATIONS.md`](../02-modules/NOTIFICATIONS.md)
- [`../01-domain/EVENTS_AND_AUTOMATIONS.md`](../01-domain/EVENTS_AND_AUTOMATIONS.md) §4
- [`../00-product/OPEN_QUESTIONS.md`](../00-product/OPEN_QUESTIONS.md) Q-009
- [`NOTIFICATIONS_ARCHITECTURE.md`](./NOTIFICATIONS_ARCHITECTURE.md) (in-app + puente 8E)

## Documentos técnicos relacionados

- [`BACKGROUND_JOBS_ARCHITECTURE.md`](./BACKGROUND_JOBS_ARCHITECTURE.md)
- [`DEPLOYMENT_PLAN.md`](./DEPLOYMENT_PLAN.md)
- [`OBSERVABILITY_ARCHITECTURE.md`](./OBSERVABILITY_ARCHITECTURE.md)
- [`SECURITY_ARCHITECTURE.md`](./SECURITY_ARCHITECTURE.md)

### Recuperación del digest — D-153, 30/11/2026

Sustituye la liberación por antigüedad: PENDING nunca se convierte a FAILED por timeout local. FAILED sólo habilita otra reserva si conserva `provider_rejected: `; cualquier ID de aceptación bloquea. La consulta contempla todos los registros de la identidad, sin límite de diez. Un advisory lock transaccional por idempotencyKey serializa consulta y reserva; el POST queda fuera de la transacción. La ejecución por tenant concilia previamente PENDING históricos con ID, en páginas de 100 y cursor por ID, con update condicional por tenant/estado/ID del proveedor. Errores y omisiones tardías sólo escriben sobre PENDING sin ID. Ver EMAIL_DIGEST_RECOVERY_CONTRACT.md. No agrega scheduler, outbox ni esquema.
