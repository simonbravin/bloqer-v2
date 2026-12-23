# Notificaciones y alertas

Arquitectura técnica: [`08-architecture/NOTIFICATIONS_ARCHITECTURE.md`](../08-architecture/NOTIFICATIONS_ARCHITECTURE.md). Decisión de campana in-app + audiencia: [D-054](../00-product/DECISION_LOG.md#d-054--campana-in-app-polling-y-cc-owneradmin).

## 1. Objetivo
Informar en tiempo casi real a usuarios sobre eventos críticos: vencimientos AR/AP, certificaciones, documentos, aprobaciones de compra, alertas operativas ([`EVENTS_AND_AUTOMATIONS.md`](../01-domain/EVENTS_AND_AUTOMATIONS.md)).

## 2. Usuarios y roles que lo usan
Todos los miembros activos del tenant (bandeja personal). OWNER/ADMIN reciben copia **in-app** de las notificaciones generadas (CC, [D-054]). El **email** se filtra por preferencias de categoría y defaults de rol ([D-114]); Propietario/Administrador no reciben por defecto el flujo diario SC/OC por correo.

## 3. Problema que resuelve
Errores por desconocimiento de estado del sistema y cuellos de botella de aprobación.

## 4. Datos que consume (inputs)
- Eventos del dominio y jobs programados (aging, stock, SLA compras).

## 5. Datos que produce (outputs)
- **Notification** in-app (obligatorio).
- **Email transaccional** para procurement (SC/OC y recordatorios SLA) según [D-050] / [BR-PUR-015], CxP/CxC ([D-069]/[D-072]), **libro de obra** ([D-091]), invitaciones y reportes. Todas las plantillas usan el mismo layout: organización (tenant) en encabezado y Subject, contexto de proyecto/entidad/actor, CTA. Auth (verificar / reset) no lleva tenant. Resto del producto: ver [Q-009](../00-product/OPEN_QUESTIONS.md) (cerrada parcial).

## 6. Entidades principales
- **Notification**, `TenantNotificationEmailPolicy`, `UserNotificationEmailPreference` ([D-114]).

## 7. Estados y transiciones
`UNREAD` ↔ `READ` → `ARCHIVED` (sin hard delete). El estado es **por destinatario** (una fila por usuario). Desde `READ` se puede volver a `UNREAD` (limpia `readAt`). Las archivadas no vuelven a leídas/no leídas en esta fase.

## 8. Acciones disponibles
- Marcar leída, marcar como no leída, marcar todas leídas, archivar.
- Ir a entidad origen (deep link).
- Configurar email por categoría en `/configuracion/notificaciones` ([D-114]).
- OWNER/ADMIN: política de CC email + digest en `/configuracion/politicas`.

## 9. Pantallas y vistas necesarias
- Campana en header: dropdown con las **últimas 5** no archivadas, badge solo si hay no leídas, enlace “Ver todas” (acceso principal a la bandeja; **sin** ítem en el sidebar de empresa ni de obra — [D-087]; **sin** ítem en Configuración).
- Centro `/notificaciones` con filtros (todas = no archivadas / no leídas / leídas / archivadas) y **paginación 20** por página. Sin búsqueda en esta fase. Mobile: enlace en **Más**.
- `/notificaciones/alertas` y `/notificaciones/emails` (OWNER/ADMIN). Alertas: cron diario **12:00 UTC** en prod; panel = corrida manual. Vencimientos = día calendario **UTC**.

## 10. Reglas de negocio
- Notificaciones in-app respetan tenant; audiencia por permiso + **CC OWNER/ADMIN** ([D-054]).
- **Email ([D-114]):** después de crear la fila in-app, `sendNotificationEmail*` consulta categoría + preferencia usuario + política tenant + default por rol. Skip logueado (`user_preference` / `role_default`). Flujo diario OFF para OA por default; escalamientos ON. Digest matutino estilo Pendientes para OA.
- Leído es por usuario: marcar leída no afecta otras copias.
- Dedupe de alertas operativas: misma entidad + destinatario en ventana de 7 días.
- Alertas operativas de estado (AR/AP, stock, etc.): job batch automático (cron) + runner manual opcional; AR/AP vencidos **materializan** `OVERDUE` y notifican. **Canal:** in-app (campana) **+ email best-effort** en todos los runners operativos (AR/AP vencidas, stock negativo, certificaciones sin factura, uploads pendientes, procurement SLA + D-097). Los emails van loguéados con `emailType: OPERATIONAL_ALERT` — el `sendNotificationEmailAsSystem` aplica ese tag automáticamente para cualquier notificación en `OPERATIONAL_NOTIFICATION_TYPES`, o se puede usar el wrapper explícito `sendOperationalAlertEmailAsSystem`.
- **Compras ([D-050], [BR-PUR-015], [D-094], [D-097], [D-105]):** in-app + email en cambios de estado de SC/OC; recordatorio por antigüedad con escalamiento a OWNER/ADMIN. El cuerpo in-app y el email incluyen organización, proyecto y solicitante; el Subject del mail va prefijado con el tenant (`[Indari] …`). Fallo de email = best-effort (no aborta la mutación). Audiencia ampliada de follow-through: `PURCHASE_ORDER_APPROVED` también a quien puede confirmar al proveedor; `PURCHASE_ORDER_CONFIRMED` a quien puede registrar recepción (Depósito / Compras / PM). **Atajo Autorizar y comprometer ([D-105]):** no emitir `PURCHASE_ORDER_APPROVED`; solo `PURCHASE_ORDER_CONFIRMED`. La cola operativa (SC a cotizar, OC a confirmar, OC a recibir, OC recibida sin factura) también aparece en **Pendientes** ([D-094], [D-097]); CxP **Listo para pagar** sigue solo en campana.
  - **Alertas de vencimiento** ([D-097]) — corren en el mismo cron `operational-alerts`, dedup 7 días por tipo+entidad+recipient, toggles y colchones por empresa en `CompanyProcurementSettings`:
    - `PURCHASE_ORDER_DELIVERY_OVERDUE` — OC `CONFIRMED/PARTIALLY_RECEIVED` con `expectedDeliveryDate` vencida. Audiencia: `EDIT PROCUREMENT|PURCHASE_ORDERS|INVENTORY` + CC OWNER/ADMIN. Deep-link al form de recepción. [BR-PUR-018].
    - `PURCHASE_REQUEST_NEEDED_BY_OVERDUE` — SC `SUBMITTED/QUOTE_SELECTED` con `neededByDate` vencida y sin OC confirmada. Audiencia: aprobadores SC/OC + CC OWNER/ADMIN. [BR-PUR-019].
    - `PURCHASE_ORDER_RECEIVED_WITHOUT_INVOICE` — OC `PARTIALLY_RECEIVED/RECEIVED` con primera recepción confirmada hace ≥ `receiptToInvoiceSlaDays` (default 5) sin `SupplierInvoice` en `ISSUED`. Audiencia: `EDIT|APPROVE AP` + CC OWNER/ADMIN. [BR-PUR-020].
- **Pago confirmado a Compras ([D-069], [D-070], [D-167]).** La campana y, cuando corresponda, el correo muestran proveedor, pago y comprobante con sus renglones. Se distingue el importe efectivamente pagado de los importes facturados. Si Compras no puede abrir la factura, puede leer el aviso completo en la bandeja sin enlace al comprobante ni datos bancarios.
- **Libro de obra ([D-091]):** in-app + email en `JOBSITE_LOG_SUBMITTED` (OWNER/ADMIN ∪ equipo de obra ∩ `canSuperviseJobsiteLog`), `JOBSITE_LOG_RETURNED` y `JOBSITE_LOG_APPROVED` (`createdBy` ∪ OWNER/ADMIN). Roster = `ProjectTeamMember` (no es RBAC). Fallo de email = best-effort.
- **Título identificable:** el título in-app (y el Subject del mail) es `{evento} · {identificador}` — p. ej. `Documento listo · Factura FP-00005`, `Listo para pagar · FP-00005`, `Parte pendiente · 24/08/2026`, `Parte devuelto · 24/08/2026`, `Nueva solicitud · SC-003`. El cuerpo conserva archivo, montos y notas. Helper: `packages/services/src/notifications/notification-copy.ts`. Las filas ya persistidas no se reescriben.

## 11. Validaciones
- **Resumen diario [D-147]:** nuevas elecciones de hora deben ser compatibles con la próxima revisión de las 10:05 UTC en la zona de la organización y el margen D-114. «Hora mínima del resumen» muestra las opciones válidas; no programa otro envío. El servidor revalida cada cambio. Los históricos incompatibles se muestran con aviso y no se reescriben al cambiar otras preferencias; no hay migración automática. La próxima revisión es orientativa, no una garantía de entrega puntual.
- Payload JSON schema-valid por tipo de evento.
- `actionUrl` solo ruta relativa in-app.

## 12. Fórmulas relacionadas
_No aplica._

## 13. Casos borde
- Usuario suspendido / sin membresía ACTIVE: no encolar.
- Sin miembros en el **Equipo de obra** (`ProjectTeamMember`): `JOBSITE_LOG_SUBMITTED` llega solo a OWNER/ADMIN ([D-091]). El fan-out genérico por permiso (sin roster) sigue siendo a nivel tenant para otros módulos.
- Capataz en el roster sin techo de supervisión: no recibe avisos de partes pendientes; sí recibe devolución/aprobación de *su* parte vía `createdBy`.

## 14. Reportes relacionados
_No usuario final_; métricas internas uso email (`EmailDeliveryLog`).

## 15. Relación con otros módulos
- Consume eventos listados en arquitectura y procurement; alertas operativas vía cron / runner manual.

## 16. Permisos
Bandeja personal: cualquier usuario autenticado con tenant. Alertas operativas y log de emails: OWNER/ADMIN. No exige `VIEW NOTIFICATIONS` para el inbox.

**AG-01 (03/11/2026):** la lectura y los cambios de estado revalidan tenant, destinatario, empresa y acceso actual a la obra. Revocar una asignación oculta también los avisos recibidos anteriormente sobre esa obra. El fan-out respeta empresa/membresía activa y el fallback [D-092]; ser OWNER no omite el alcance de empresa. Si el flag tenant `NOTIFICATIONS` está deshabilitado, campana/inbox devuelven listas y contadores vacíos y las mutaciones directas quedan bloqueadas; la emisión interna operativa y el historial se conservan. Las preferencias personales de correo no son ese flag ni requieren permisos de administración del equipo.

## 17. Eventos disparados / consumidos
- Consume eventos; puede emitir `notification.sent`.

## 18. Fase de implementación
In-app + campana con polling ([D-054]); email según [Q-009] / [D-050].

## 19. Preguntas abiertas
- Mute personal de campana in-app, Web Push, SLA de partes SUBMITTED, nuevos tipos (cobros, transferencias): diferidos — ver limitaciones en arquitectura. El acceso por obra ya usa `ProjectMembership` [D-111], no el roster `ProjectTeamMember`. Preferencias email + digest: [D-114].

## Continuación WhatsApp D-151 — 29/11/2026

Configuración → WhatsApp permite a OWNER/ADMIN preparar conexión, consentimiento/bajas y consultar el historial aislado de su empresa. La base durable y el webhook no activan el envío B3: los avisos automáticos siguen pendientes de conectar al productor y comprobar la audiencia/plantilla vigente. Ninguna entrega/lectura modifica una aprobación. Guía §22 y Help describen únicamente la administración disponible; los canales in-app/email y su cron conservan su comportamiento.

### Productor B3 — aprobación de OC, 29/11/2026

La continuación agrega **Avisar aprobación por WhatsApp** desde una OC `SUBMITTED`. Usa su notificación `PURCHASE_ORDER_PENDING_APPROVAL` más reciente por destinatario; exige opt-in y revalida empresa, obra, membresía, umbral, segregación y permiso actuales. El operador revisa plantilla aprobada, variables, teléfono y enlace autenticado antes de confirmar. Una notificación con entrega vigente reutiliza el intento; una fuente resuelta/revocada cancela el aviso pendiente al intentar despacharlo. Leer la notificación no significa resolver la operación.

El disparador inicial es **manual y explícito**, conforme al contrato D-151: no hay envío desde la mutación de compra ni cron nuevo. El enlace abre la OC existente, sin tokens de sesión ni acciones de aprobación por GET. Otros tipos de aprobación y automatización periódica conservan su alcance pendiente. Guía §9.2/§22, Help y plan §33 contienen recorrido y límites; el historial no equivale a piloto real.

### Respuestas B4 — D-152, 30/11/2026

Configuración → WhatsApp incorpora la bandeja de respuestas de la empresa para OWNER/ADMIN. Las respuestas vinculadas se consultan también desde la OC con el permiso vigente para operar su canal. La asociación automática exige una cita a un envío conocido y remitente coincidente; la asociación manual valida una entrega previa de esa misma conexión y destinatario. **Por revisar**, **Revisada** y **Descartada** son estados de revisión interna: no confirman lectura al remitente ni modifican una compra.

El texto completo **BAJA** o **STOP**, ignorando mayúsculas y espacios exteriores, aplica inmediatamente la baja a los consentimientos coincidentes de esa conexión cuya fecha no sea posterior al mensaje. Una respuesta antigua no revoca un consentimiento nuevo; revisar o descartar no deshace la baja. No hay respuesta automática, interpretación por IA ni aprobación, recepción, facturación o pago desde el mensaje. Los medios conservan únicamente su referencia para revisión externa. El canal queda preparado y apagado: número, conexión, plantillas y piloto real siguen pendientes. Contrato: [WHATSAPP_INBOUND_CONTRACT.md](../08-architecture/WHATSAPP_INBOUND_CONTRACT.md).

### Evidencia de recepción por empresa

Propietario y Administrador pueden filtrar el historial de la empresa antes de paginar. **Aceptados sin entrega ni lectura** incluye los envíos con algún intento aceptado que todavía carecen de entrega o lectura en todos sus intentos. **Con entrega o lectura** reúne los envíos con al menos uno de esos dos eventos asociado a un intento. Los estados enviados por Meta que aún no se asociaron quedan disponibles en la revisión de pendientes.

Cada envío conserva su referencia y muestra sus intentos por separado, incluso después de desconectar el número. La aceptación se fecha con el registro de finalización del intento aceptado. Para enviado, entregado, leído y fallo se muestra la primera fecha informada de cada tipo. Una lectura por sí sola acredita lectura y deja sin informar la fecha de entrega. Si un intento tiene evidencia de avance y fallo, ambas quedan visibles para revisión.

## Vigencia de avisos de aprobación de OC — C1/C3, 30/11/2026

La campana y el inbox muestran **Estado actual** para los avisos `PURCHASE_ORDER_PENDING_APPROVAL`. Es una proyección calculada al leer, desde la OC y los permisos, empresa, obra, membresía y política de aprobación vigentes. Reutiliza la misma política de aprobación que la OC y B3; no crea campos, estados ni eventos persistidos.

- **Revisar aprobación** aparece sólo si la OC sigue `SUBMITTED`, la obra permite operar y el destinatario puede aprobarla hoy. Una notificación leída puede seguir requiriendo esa acción.
- Una OC aprobada, confirmada, recibida, cancelada o devuelta a borrador muestra su estado actual. Si la consulta sigue permitida, **Ver orden de compra** abre el detalle autenticado. Una revocación de consulta o una fuente fuera de tenant/empresa/obra no ofrece un enlace operativo ni revela el estado de la fuente.
- El título y cuerpo originales se conservan como **Aviso recibido**. La proyección no archiva, elimina, marca como leída ni oculta filas por inferir que una aprobación terminó. El contador de no leídas, los filtros y las acciones `UNREAD` / `READ` / `ARCHIVED` mantienen su significado. El alcance de acceso previo AG-01 se conserva.

La proyección se actualiza al abrir o recargar el inbox y con el polling existente de la campana. No sustituye la validación al operar la OC ni cambia emails, WhatsApp, otros tipos de aviso, recordatorios o escalamientos.

## Recuperación del resumen diario — D-153

Un resumen sin confirmación no se repite para la misma fecha local, incluso al ejecutar manualmente o pasar más de 15 minutos. El historial muestra **Sin confirmar**; después de 15 minutos señala que requiere revisión. Los FAILED históricos sin rechazo comprobado se presentan igualmente como inciertos. **Pendiente de registro** significa que ya existe un identificador de aceptación: la ejecución vigente completa el registro local sin reenviar. **Enviado** acredita aceptación, no entrega ni lectura. El día siguiente conserva su programación. No hay botón de desbloqueo o reenvío forzado.

## Identidad privada de WhatsApp · D-165

La plantilla de autenticación y su constancia se procesan aparte de las entregas de compra. El código se introduce sólo en la web. La verificación, los mensajes internos y las respuestas a autenticación se excluyen antes de la bandeja de proveedores. Una cita comercial comprobada del mismo remitente puede conservar su curso. Se mantienen BAJA/STOP de D-152 y el consentimiento independiente para avisos. Pedidos, decisiones y bloqueos manuales procuran avisar por correo al titular verificado si el servicio está configurado. La entrega de ese aviso no decide el cambio. El asistente por WhatsApp sigue apagado.

## D-166 · Recepción personal

Con el canal habilitado, el webhook firmado deriva originales privados de titulares autorizados a Ingreso documental. Se conservan las bajas, los comprobantes de autenticación y las respuestas comerciales de D-152. La recepción no despacha respuestas, resúmenes ni avisos a terceros.
