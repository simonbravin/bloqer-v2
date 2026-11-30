# WhatsApp B4 — respuestas y baja automática

Fecha: 29/11/2026. **APROBADO por el Owner el 30/11/2026, D-152 / ADR-023.** Después de presentar esta propuesta, el Owner indicó «completa b4, whtsapp aun no tengo numero asi que que quede todo armado. desarrolla resto de programa». Q-100 queda resuelta para esta ampliación concreta de persistencia y reglas. La autorización de desarrollo, migración aditiva y publicación sigue vigente. El canal queda preparado y apagado hasta disponer del número y realizar su conexión/piloto; no se configuran cuentas ni se envían mensajes reales por esta entrega.

## Recorrido propuesto

1. Recibir el webhook firmado y conservar una respuesta individual por ID de Meta, bajo la empresa/conexión comprobada. Texto, respuesta de botón y selección de lista quedan como texto sin HTML. Audio, documentos, imágenes y otros tipos conservan solo identificador/tipo/fecha para informar que requieren revisión externa: no descargar medios ni seguir URLs.
2. Si el mensaje cita un envío conocido y el remitente coincide con el destinatario de esa misma conexión, vincularlo a esa entrega y mostrarlo en la OC. Un vínculo no marca la respuesta como revisada ni cambia la OC. Sin cita o con correspondencia dudosa, queda en la bandeja de la empresa para un administrador.
3. Permitir al administrador elegir una entrega anterior al mismo destinatario y vincular la respuesta. No deducir la OC por un número escrito en el texto ni por la última compra del proveedor. La revisión permite marcar «Revisada» o «Descartada» y volver a «Por revisar», con auditoría; el texto recibido permanece inmutable.
4. Un texto completo `BAJA` o `STOP`, ignorando espacios exteriores y mayúsculas, registra de inmediato la baja de los consentimientos coincidentes de esa conexión. No interpretar frases como «baja el precio». No enviar respuesta automática ni rehabilitar por `ALTA`/`START`: un nuevo consentimiento sigue requiriendo evidencia y la acción administrativa existente. Otras solicitudes se atienden desde la bandeja con la baja manual existente.
5. La recepción no aprueba, confirma, recibe, factura ni paga operaciones; tampoco ejecuta instrucciones mediante IA. Los avisos B3 conservan su enlace autenticado. El número/cuenta/plantillas y piloto real siguen pendientes; publicar no envía mensajes a terceros.

## Modelo aditivo propuesto

Una raíz `WhatsAppInboundMessage`, con `tenantId` y `companyId` obligatorios. No reutilizar `WhatsAppDeliveryEvent` para textos: sus estados externos de entrega mantienen su significado.

| Campos | Contrato |
|---|---|
| `id`, `tenantId`, `companyId`, `connectionId` | UUID interno y scope obligatorio; FK compuesta a empresa/conexión, sin identidad tomada del texto |
| `providerMessageId`, `payloadHash` | ID del mensaje y SHA-256 de campos normalizados; único `(connectionId, providerMessageId)`. Duplicado idéntico no vuelve a ejecutar efectos; un ID con contenido distinto no sobrescribe la evidencia |
| `senderPhoneNumber`, `senderBusinessScopedUserId` | Uno o ambos presentes; teléfono normalizado e identidad BSUID del proveedor. No crear Contact/User ni inferir identidad desde nombre de perfil |
| `inReplyToMessageId` | ID citado opcional, inmutable; conserva la evidencia incluso si el envío original aún no pudo correlacionarse |
| `messageType`, `textBody` | Tipo externo acotado a 32 caracteres; texto/etiqueta hasta 4096 caracteres, nullable para tipos no soportados. No body HTTP, perfil, payload oculto de botones, URLs de media ni adjuntos |
| `occurredAt`, `receivedAt` | Fecha informada por Meta y fecha de recepción local; no se sustituyen entre sí |
| `deliveryId` | Vínculo opcional a una entrega de la misma empresa/conexión; de allí se deriva OC/obra y destinatario. La relación y el remitente se verifican también en el service layer |
| `reviewStatus`, `reviewedAt`, `reviewedBy` | `PENDING_REVIEW` inicial, `REVIEWED` o `DISMISSED`; las dos últimas exigen autor y fecha. Volver a pendiente limpia ambos; toda transición queda auditada |
| `optOutAppliedAt` | Fecha en que este mensaje produjo una baja; null si no correspondía o no se pudo identificar al destinatario. Revisar/descartar el mensaje no revierte la baja |
| `createdAt`, `updatedAt`, `createdBy`, `updatedBy` | Auditoría estándar; recepción tiene actor sistema/proveedor, sin atribución humana inventada |

La nueva raíz se agrega al catálogo de aislamiento, entidades, estados, ERD y permisos antes del schema. No se añaden dependencias, servicios externos ni scheduler. La migración es aditiva y se prueba primero con SQL descartable; el despliegue usa el target productivo validado existente.

## Identidad y concurrencia

- El scope se resuelve por WABA y phoneNumberId verificados. Conexiones históricas deshabilitadas pueden recibir evidencia tardía y bajas, pero no habilitan envíos nuevos.
- Comparar los identificadores disponibles: teléfono coincidente y BSUID sin contradicción, o BSUID previamente conocido cuando falta teléfono. Nunca aprender identidad o conceder permisos de un BSUID aislado desconocido. Las coincidencias dudosas permanecen pendientes de atención administrativa.
- La baja afecta los consentimientos activos coincidentes de la misma conexión/identidad cuya fecha de consentimiento no sea posterior al mensaje. Un callback antiguo no revoca un consentimiento nuevo otorgado después; la deduplicación tampoco repite una baja. El lock de empresa serializa recepción, consentimiento, preparación e inicio de despacho. Una baja no puede retirar un POST ya iniciado.
- Asociación automática solo por ID citado y remitente comprobados. Asociación manual exige una entrega con intento iniciado/aceptado de esa misma conexión/destino; se rechazan IDs cruzados y modificaciones concurrentes mediante versión `updatedAt`. Cambiar vínculo vuelve a pendiente de revisión.
- Precisión temporal de asociación: Meta informa el mensaje en segundos enteros; `createdAt` de la entrega y `dispatchStartedAt` del intento se comparan con el límite exclusivo del inicio del segundo siguiente. Una entrega dentro del mismo segundo puede vincularse; una del segundo posterior se rechaza. Aplica a cita automática, candidatos/vínculo manual y recuperación. No se amplía el límite de baja: `consentGrantedAt <= occurredAt` conserva la protección de un consentimiento posterior, incluso dentro de ese mismo segundo.
- La recuperación administrativa recorre respuestas sin vínculo con cursor estable y lotes de 100, reintentando únicamente la correlación por cita. No aplica bajas nuevamente ni bloquea filas posteriores por una huérfana. El alta de una respuesta no falsifica aceptación/lectura de un envío incierto.
- El endpoint responde éxito después de guardar cada evento reconocido; falla transitoria de DB permite reentrega. No registrar texto o identificadores personales en logs técnicos. Un conflicto de contenido deja diagnóstico sin sobrescribir el original.

## Acceso, retención y auditoría

- Bandeja completa y respuestas sin vínculo: OWNER/ADMIN de la empresa activa, igual que la administración del canal. Paginación, filtro de revisión y fecha/remitente visibles.
- Respuestas vinculadas a OC: quienes ya pueden operar WhatsApp de esa OC (`EDIT PURCHASE_ORDERS`, PROCUREMENT habilitado, membresía/empresa/obra vigentes). La administración general no elude la autorización de la OC al abrirla. Revisar desde una OC exige el mismo control y no expone otras respuestas del remitente.
- Eventos nuevos propuestos: `whatsapp.message_received`, `whatsapp.message_linked`, `whatsapp.message_reviewed`; guardan IDs, transición y resultado, nunca texto. La baja reutiliza `whatsapp.recipient_opted_out`, actor sistema y referencia al mensaje causante.
- Texto privado conservado con el historial hasta la política de retención/eliminación de la empresa, igual que D-151; sin purgado automático inicial ni borrado al desconectar. No indexar contenido entrante en Bloqer AI ni enviarlo a modelos.
- La entrega funcional actualiza Guía, Help y knowledge juntos. Esta propuesta y su adaptador aislado no enseñan un flujo aún inexistente.

## Validación requerida

Firma y bytes, lotes de varias empresas, duplicados/reordenados/ID conflictivo, Unicode y límites, BSUID sin teléfono, tipos desconocidos y texto no confiable. SQL: aislamiento/FK, callbacks concurrentes, consentimiento posterior, baja frente a despacho, IDs citados de otro destino/empresa, respuesta antes del callback, recuperación paginada, revisión concurrente y permisos revocados. Navegador: bandeja, vínculo y revisión desde OC, filtros/paginación y móvil. Piloto externo separado del CI y apagado hasta disponer de activos reales.

## Fuentes

- [Messages de Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages): envelope e identificadores.
- [Text](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/text) e [Interactive](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/interactive): texto, contexto y etiquetas; estos campos externos no dictan reglas comerciales de Bloqer.
- [D-151/contrato vigente](./WHATSAPP_DELIVERY_CONTRACT.md), repositorio y servicios `communications/`, revisión de OC y administración de consentimiento existentes.
