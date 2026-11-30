# P-EMAIL-06 — Recuperación de resúmenes diarios por email

Fecha: 30/11/2026. **Estado: PROPUESTO, no aprobado.** Este documento concreta una decisión pendiente; no modifica D-114, no amplía D-143 y no autoriza implementar la política propuesta. La corrección independiente de persistencia de una aceptación conocida se describe por separado.

## Problema y comportamiento actual

El digest reserva un `EmailDeliveryLog` por tenant, usuario y fecha local antes de llamar a Resend. La clave es `notification-digest:{tenantId}:{userId}:{fechaLocal}`. El índice parcial vigente impide dos reservas `PENDING`, envíos `SENT` o resúmenes vacíos `SKIPPED/digest_empty` para esa identidad.

Actualmente `notification-digest.service.ts` marca `FAILED` cualquier resultado `ok: false`, incluso si `sendEmail` indica `failureKind: unconfirmed`. También convierte en `FAILED` una reserva `PENDING` sin `providerMessageId` que supera 15 minutos. En ambos casos se libera el bloqueo y otro intento puede llamar al proveedor. El registro no distingue una caída antes del POST de una caída después de la aceptación; la antigüedad no demuestra rechazo.

La idempotencia de Resend conserva la clave durante 24 horas y exige el mismo contenido. El digest vuelve a calcular conteos, destinatario, enlaces y texto al ejecutar; su clave diaria no acredita igualdad del payload. El proveedor documenta conflictos por contenido diferente y por una solicitud simultánea. Esos resultados tampoco prueban que la solicitud original no haya sido aceptada.

## Decisión propuesta para aprobar como conjunto

Priorizar la ausencia de duplicados del mismo resumen diario cuando falta evidencia. Esto puede dejar sin enviar un resumen reservado cuyo proceso murió antes de contactar al proveedor. El día siguiente conserva su ejecución normal, con otra identidad; no se arrastra ni reenvía automáticamente el resumen incierto del día anterior.

| Evidencia disponible | Persistencia propuesta | Repetición de esa identidad diaria |
|---|---|---|
| Aceptación con identificador de Resend | Guardar `providerMessageId` y `SENT`; si falla DB, repetir exclusivamente la escritura local | Bloqueada |
| Rechazo explícito según el clasificador existente de `sendEmail` | `FAILED`, con `errorMessage` prefijado por `provider_rejected: ` y diagnóstico acotado | Permitida por los disparadores existentes, después de revalidar acceso y preferencias |
| Timeout, excepción de red, 5xx, respuesta sin ID o error que no demuestra rechazo | `PENDING`, proveedor `RESEND`, `errorMessage: delivery_unconfirmed` mediante el helper existente | Bloqueada, incluso después de 15 minutos o 24 horas |
| Reserva antigua `PENDING` sin ID y sin evidencia del punto de caída | Conservar la reserva; mostrar que requiere revisión | Bloqueada; no suponer que el POST nunca comenzó |
| `PENDING` con ID ya persistido | Conciliar a `SENT` mediante escritura condicional, sin llamar al endpoint de envío | Bloqueada |
| `FAILED` histórico sin evidencia distinguible de rechazo | Conservar el registro original y mostrar ausencia de confirmación | Bloqueada para esa identidad; no inferir rechazo desde texto libre o antigüedad |
| Proveedor deshabilitado o resumen vacío | Conservar la semántica actual de `SKIPPED` | Se mantiene la regla vigente de cada motivo |

`SENT` sigue significando aceptación del proveedor; no garantiza entrega, ausencia de rebote ni lectura. No se añade estado nuevo: “Sin confirmar” es una presentación de la evidencia disponible, no un enum persistido.

## Reserva abandonada, plazo y operación de conciliación

1. **Plazo:** conservar 15 minutos como umbral para señalar una reserva que necesita revisión. No dispara `FAILED`, liberación, nuevo POST ni una tarea de reenvío. Mientras no haya evidencia, el bloqueo continúa sin caducidad para esa identidad diaria.
2. **Aceptaciones guardadas:** ejecutar una conciliación local acotada y con cursor estable de registros `NOTIFICATION_DIGEST/PENDING` con `providerMessageId`, dentro del cron diario ya existente y de la ejecución manual vigente. Incluir históricos, no solamente la fecha local actual. Actualizar exclusivamente filas que siguen `PENDING` y conservan el mismo ID; no sobrescribir un resultado concurrente. No consulta ni envía correo a Resend.
3. **Sin ID:** mantener la evidencia como “Sin confirmar”. La revisión operativa puede inspeccionar el historial del proveedor, pero esta entrega no incorpora una acción que permita declarar aceptación/rechazo, pegar un ID arbitrario, desbloquear o forzar reenvío. La falta de un resultado en una búsqueda no prueba que el proveedor no aceptó el mensaje.
4. **Día siguiente:** el bloqueo pertenece a tenant, usuario y fecha local; no bloquea otras fechas ni otros destinatarios. La programación de D-114/D-147 y su catch-up se mantienen.
5. **Acción manual:** “Enviar resumen ahora” sigue usando la identidad del día. Puede conciliar una aceptación guardada o reintentar un rechazo comprobado; no genera una identidad nueva para evitar un bloqueo. Una acción futura de envío adicional explícito exigiría otra decisión de producto.

La conciliación sin ID por API externa necesitaría un contrato adicional de evidencia y correlación. Los endpoints actuales de logs de Resend permiten consultar solicitudes y sus respuestas, pero el contrato consultado no ofrece en la respuesta documentada el header de idempotencia que permita atribuir automáticamente una solicitud al log local. No correlacionar por parecido de asunto, casilla o fecha, ni exponer logs de toda la cuenta a un administrador de un tenant.

## Concurrencia, aislamiento y acceso

- Mantener el índice parcial existente. Comprobar todos los bloqueadores de la identidad, incluidos los históricos sin evidencia; no limitar esa comprobación a los diez registros más recientes.
- Serializar la comprobación y la reserva por identidad de digest en una transacción. Una recuperación no puede liberar una reserva mientras otro worker conserva una aceptación conocida. No mantener la transacción abierta durante el POST al proveedor.
- Revalidar destinatario activo, membresía, empresa, roles, preferencias y alcance de los conteos con los controles existentes antes de cada intento permitido. Un consentimiento o permiso anterior no autoriza un nuevo envío después de su revocación.
- La identidad sigue siendo diaria por usuario dentro del tenant; no crear un segundo resumen de la misma fecha porque cambie la empresa de su membresía. El registro conserva la empresa con la que se generó su contenido.
- El cron procesa únicamente registros dentro del tenant correspondiente. La consulta manual y cualquier estado visible mantienen los permisos y el alcance empresarial del historial existente. No añadir permisos administrativos basados en datos del proveedor.
- Las transiciones de confirmación usan actualizaciones condicionales. Las escrituras tardías de fallo u omisión no pueden reemplazar una aceptación ya persistida.

## Históricos y despliegue

No se reescriben registros para inventar evidencia, no se transforman en bloque los `FAILED` a `PENDING` y no se toca el contenido de correos anteriores. El servicio clasifica conservadoramente los históricos al decidir si puede reservar la misma identidad.

No se agrega schema, migración, dependencia, estado, evento ni credencial. Se reutilizan `EmailDeliveryLog`, `PENDING/SENT/FAILED/SKIPPED`, `providerMessageId`, `errorMessage`, `createdAt` y los helpers existentes. El prefijo `provider_rejected: ` se documentaría para digest antes de su implementación; su uso actual en reportes no autoriza por sí mismo ampliarlo.

La implementación aprobada deberá actualizar en el mismo cambio el contrato canónico correspondiente, estados documentados cuando describan estas transiciones, Guía operativa, Help y knowledge. Este documento propuesto no enseña todavía un flujo disponible.

## Pruebas de aceptación de la política propuesta

Estas pruebas fijan el comportamiento esperado **sólo si se aprueba la propuesta**. Se ejecutarán con un proveedor simulado y SQL descartable, sin correos reales.

| Escenario | Evidencia exigida |
|---|---|
| Dos workers para la misma fecha/usuario | Una reserva efectiva y como máximo una llamada de envío |
| Proveedor acepta y se pierde su respuesta | `PENDING/Sin confirmar`; segunda ejecución y paso de 15 min/24 h no envían |
| Caída después de reservar pero antes del POST | Reserva retenida y visible; recuperación no supone rechazo |
| Aceptación conocida y fallo de escritura del ID o de `SENT` | Reintentos locales con el mismo ID; una sola llamada al proveedor |
| ID persistido y proceso interrumpido | Conciliación histórica a `SENT`, cero POST, segura ante otro conciliador |
| Rechazo explícito seguido de recuperación | Nuevo intento permitido con acceso vigente y evidencia de rechazo identificable |
| Histórico `FAILED` sin evidencia, incluido fuera de los diez últimos registros | Bloqueo conservador sin reescritura |
| Cambio de payload, identidad o error 409 | No confundir conflicto/solicitud en curso con rechazo de la solicitud original |
| Nueva fecha local y otra empresa/tenant | El incierto anterior no bloquea otra fecha; ningún log o conteo cruza su alcance |
| Revocación de acceso o preferencia antes de reintentar | No se contacta al proveedor |
| Historial y acción manual | “Sin confirmar” distingue la incertidumbre; la acción no fuerza un segundo resumen |

## Corrección independiente ya autorizada

El digest ya intenta conservar `providerMessageId` antes de marcar `SENT` y reintenta la escritura final. Existe un defecto concreto: si falla la primera escritura del ID, sale al `catch` externo antes de ese reintento aunque aún conserva en memoria la aceptación de Resend.

La corrección mantiene esa respuesta en memoria, intenta guardar el checkpoint y, aunque falle, ejecuta la escritura final que también guarda el mismo ID. Reintenta una vez la escritura final como antes; no vuelve a llamar al proveedor. Si ninguna escritura funciona, informa el error, sin afirmar que guardó `SENT`.

Esta corrección no cambia la clasificación actual de rechazos/incertidumbre, la expiración de reservas, el calendario ni las condiciones para otro intento. Sus pruebas inyectan errores de checkpoint, escritura final y respuesta de DB perdida; cuentan una sola llamada de envío. Puede entregarse sin aprobar la política anterior.

## Alcance que queda separado

- **P-EMAIL-04 / outbox:** intención transaccional durable, contenido o referencia inmutable, reserva del worker, historial de intentos, próxima ejecución, cadencia y retención requieren su propio modelo y ADR. No esconder estos contratos en `metadata`.
- **Entrega/rebote/lectura:** requiere webhooks autenticados, deduplicación, correlación y estados visibles propios. `SENT` no cubre ese resultado.
- **Conciliación externa y reenvío forzado:** requieren evidencia y permisos definidos; no se incorporan por inferencia.
- **Piloto real:** separado de CI y sujeto a destinatario autorizado/configuración efectiva. Aprobar el diseño no envía correo.

## Referencias

- [P-EMAIL-06](./PENDING_ARCHITECTURE_ITEMS.md#p-email-06---recuperación-del-digest-y-evolución-a-una-outbox), [D-114 / D-143](../00-product/DECISION_LOG.md) y [propuesta aprobada de reportes](./platform-audit/2026-11-05-ag-13-email-confirmation-proposal.md).
- [Arquitectura de notificaciones por email](./EMAIL_NOTIFICATIONS_ARCHITECTURE.md).
- Resend, consultado el 30/11/2026: [idempotencia](https://resend.com/docs/dashboard/emails/idempotency-keys), [implementación de idempotencia](https://resend.com/blog/engineering-idempotency-keys), [consulta de un email por ID](https://resend.com/docs/api-reference/emails/retrieve-email), [consulta de logs](https://resend.com/docs/api-reference/logs/retrieve-log).
