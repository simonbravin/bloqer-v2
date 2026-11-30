# WhatsApp oficial — contrato de entrega B2/B3

Fecha: 29/11/2026. Base de la propuesta: `main 137abdf`. **APROBADO por el Owner en D-151**, después de publicarse la preparación en `256e163`. Referencia: ADR-022, Q-099 y P-COMMS-01. El número estará disponible próximamente; desarrollar y publicar no equivale a activar cuentas ni enviar mensajes reales. Las secciones de preparación conservan el alcance histórico de la primera entrega.

## Decisión aprobada (D-151)

1. Un número propio por **Company**, con tenant obligatorio. No compartir un número entre empresas en este primer corte. Conservar el historial de conexiones deshabilitadas cuando se cambia el número.
2. Meta Cloud API directa, usando `fetch` y criptografía de Node existentes. Sin partner pago, SDK ni dependencia nueva. Primer piloto con conexión administrada; el alta autoservicio mediante Embedded Signup se cierra después de comprobar los permisos reales de la app Meta. No prometer alta productiva por disponer de un token de prueba.
3. Registrar intención e intento en PostgreSQL antes de contactar a Meta. Un timeout o respuesta incompleta queda incierto y **no se reenvía automáticamente**. El callback puede reconciliarlo; si falta evidencia, permanece visible para revisión.
4. B2: envío explícito de una OC mediante plantilla aprobada y PDF comercial vigente. B3: aviso opt-in con enlace autenticado a la aprobación. Entrega/lectura no aprueba, confirma, recibe ni paga una operación. Respuestas de proveedores B4 se implementan después, con revisión interna.
5. Piloto apagado por defecto y habilitado por empresa. Consentimiento y baja específicos del canal; no interpretar teléfono de Contact/User ni preferencia email como permiso de WhatsApp. Sin campaña ni envío masivo.

## Estado de esta entrega

- Se construye y prueba únicamente el protocolo del proveedor: armado de plantilla, clasificación de aceptación/rechazo/incertidumbre, handshake, firma sobre bytes y normalización de estados externos.
- El adaptador no tiene llamadas desde rutas, UI, cron ni servicios de negocio; no se exporta por el barrel público. No lee credenciales del entorno ni escribe DB. Sus pruebas inyectan transporte sintético.
- Persistencia, credenciales cifradas, worker, endpoint público, UI y piloto siguen pendientes de la aprobación de este contrato y su implementación. Los tipos externos del adaptador no son estados nuevos del negocio.
- Sin impacto documental/AI en esta entrega preparatoria: no agregar instrucciones de uso a Guía/Help para un canal aún no disponible. El PR funcional posterior actualiza Guía, Help y knowledge juntos.

Validación local del adaptador: **26 pruebas aprobadas**, tipos estrictos con `noUncheckedIndexedAccess` y lint aprobados. Transporte inyectado, sin credenciales ni llamadas reales. Los resultados completos de CI y publicación se acreditan en el PR; estas pruebas no validan locks SQL, configuración Meta, plantillas reales, consentimiento operativo ni recepción externa.

Límites técnicos de este corte: POST de plantilla individual a teléfono internacional explícito, documento por media ID y botón URL parametrizado; versión Graph explícita, sin valor por defecto. Petición hasta 32 KiB, respuesta hasta 64 KiB y timeout de 10 s; webhook hasta 1 MiB y 1.000 elementos por dimensión. Son límites conservadores de Bloqer, no máximos prometidos por Meta. Un payload entrante con tipo desconocido produce contadores de no soportado; un evento conocido mal formado se rechaza completo. El futuro endpoint debe limitar el stream antes de reservar el body y registrar el diagnóstico antes de responder.

## Modelo aditivo propuesto

**No es un schema aplicado.** Todas las cinco raíces siguientes llevan `id` UUID, `tenantId` y `companyId` obligatorios, fechas de auditoría y autor para acciones humanas. Los callbacks registran actor de sistema/proveedor conforme al modelo de auditoría existente, sin atribuirlos a un usuario. Repositorios comprueban el scope y relaciones compuestas; no se amplía el catálogo de hijos sin tenant de ADR-018.

| Modelo propuesto | Campos de negocio adicionales | Restricciones |
|---|---|---|
| `WhatsAppConnection` | `wabaId`, `phoneNumberId`, `displayPhoneNumber`, `status` (`ACTIVE`, `DISABLED`), `accessTokenCiphertext`, `credentialKeyVersion`, `verifiedAt`, `disabledAt` | `phoneNumberId` único global; índice parcial para una conexión ACTIVE por tenant/Company. Identidad inmutable: cambiar número crea otra conexión y deshabilita la anterior. ACTIVE solo después de comprobar que el token accede al WABA/número. Desconectar elimina el secreto recuperable y conserva identidad/historial |
| `WhatsAppRecipient` | `connectionId`, `contactId` o `recipientUserId`, `phoneNumber`, `businessScopedUserId` opcional, `consentGrantedAt`, `consentEvidence`, `optedOutAt` | Exactamente un Contact o User; alcance y rol vigentes. Identidad explícita por conexión, sin fusionar usuarios/empresas por teléfono. Cambiar destino exige renovar consentimiento; el BSUID no sustituye la identidad interna ni concede permisos |
| `WhatsAppDelivery` | `connectionId`, `recipientId`, `projectId` opcional, `purchaseOrderId` o `notificationId`, `requestKey`, `payloadHash`, `templateName`, `templateLanguage`, `templateParameters`, `documentId` opcional, `documentSha256` opcional, `cancelledAt` | Exactamente una operación origen. Único `(tenantId, companyId, requestKey)`; misma clave con otro payload es conflicto. Destino y contenido son snapshot inmutable. PDF privado conservado por Documentos y vinculado a la OC con permisos; nunca URL pública permanente |
| `WhatsAppDeliveryAttempt` | `deliveryId`, `number`, `status` (`PREPARED`, `DISPATCHING`, `ACCEPTED`, `REJECTED`, `UNKNOWN`), `callbackToken`, `providerMessageId` opcional, `leaseToken`, `leaseUntil`, `dispatchStartedAt`, `completedAt`, `errorCode` opcional, `mediaId` opcional | Únicos `(deliveryId, number)`, `callbackToken` y `providerMessageId` cuando existe. `callbackToken` aleatorio, sin tenant/usuario/importe dentro; se envía como `biz_opaque_callback_data`. Una reserva activa por entrega |
| `WhatsAppDeliveryEvent` | `connectionId`, `attemptId` opcional hasta correlación, `providerMessageId`, `providerStatus`, `occurredAt`, `receivedAt`, `recipientPhoneNumber` opcional, `recipientBusinessScopedUserId` opcional, `callbackToken` opcional, `errorCodes`, `eventHash` | Único `(connectionId, eventHash)`; conserva estados normalizados del proveedor. No guardar el cuerpo HTTP completo ni texto de respuestas B4 en este primer corte. Evento huérfano permanece bajo su conexión y se reconcilia sin reenviar |

Antes del código persistente se trasladan estos contratos a entidades, estados, ERD, auditoría y permisos canónicos. Las migraciones son aditivas y se prueban primero en SQL descartable; la aprobación de diseño no prueba compatibilidad del entorno remoto ni aplica una migración a portal.

## Identidad, secretos y autorización

- El tenant/Company se obtiene de sesión o de una conexión ya verificada, nunca de parámetros del webhook. Resolver `(WABA, phoneNumberId)` mediante índice interno y comprobar todos los IDs antes de modificar un intento.
- Configurar, rotar, desconectar y ver diagnósticos: OWNER/ADMIN de la empresa activa. La credencial es de escritura, nunca vuelve en DTO/log. Cifrado autenticado AES-256-GCM con clave versionada del entorno servidor y AAD de tenant/Company/conexión; nonce nuevo en cada cifrado. Rotación con key ring de lectura y una clave actual de escritura. Falta de clave impide enviar, sin fallback a texto plano.
- B2: actor con `EDIT PURCHASE_ORDERS`, gate PROCUREMENT y acceso a empresa/obra; reutilizar la proyección comercial B1 y su servicio de lectura. Propuesta de primer corte: OC `APPROVED`, `CONFIRMED`, `PARTIALLY_RECEIVED` o `RECEIVED`; conservar la advertencia de APPROVED. Borrador, pendiente de aprobación y anulada conservan PDF/share manual, sin envío oficial. Esta restricción requiere aprobación como parte del contrato.
- B3: solo avisos de aprobación para destinatarios internos con membresía activa y permiso actual sobre la operación. Comprobar audiencia de notificación y acceso al despachar; si está resuelta/revocada, cancelar el envío pendiente. Enlace absoluto compuesto desde origen de la app confiable y ruta interna existente; no enviar tokens de sesión ni aprobar desde WhatsApp.
- Una conexión deshabilitada bloquea nuevos envíos. Los estados tardíos de intentos previos siguen registrándose bajo su identidad histórica, sin reactivar credenciales ni habilitar mensajes nuevos.
- Respetar baja antes de cada intento. La administración puede registrar una baja de inmediato. El reconocimiento automático de texto de baja forma parte de la recepción B4; antes de uso externo debe existir un canal de baja claro y operativo.

## Envío y recuperación

1. Validar actor, empresa/obra, operación, destinatario/consentimiento, plantilla aprobada y configuración efectiva. Preparar el PDF con el renderer comercial vigente, conservar original privado y hash; validarlo antes de subirlo como media a Meta. Revalidar condiciones justo antes del efecto externo.
2. Crear entrega e intento PREPARED dentro de transacción con la clave del cliente. Repetir la misma petición devuelve el registro; no crea otro intento por doble clic.
3. Un worker reclama con compare-and-set y lease. Solo PREPARED demuestra que todavía no se abrió el envío del mensaje; la recuperación de lease puede reclamarlo. Persistir DISPATCHING antes de llamar al proveedor. Una caída a partir de ese punto es UNKNOWN, aunque pudiera haber ocurrido antes del POST.
4. HTTP exitoso con un único `wamid` válido: ACCEPTED, todavía sin afirmar entrega. Error Graph explícito en respuesta 4xx: REJECTED. Error de transporte, timeout, 5xx, redirect o respuesta inesperada/sin ID: UNKNOWN. El adaptador realiza un solo POST, no hace retry ni sigue redirects.
5. Solo REJECTED puede ofrecer un nuevo intento manual, revalidando permisos, baja y contenido; si cambió la operación/PDF, preparar una entrega nueva. En este corte no hay reintento automático del mensaje. UNKNOWN se reconcilia por callback y muestra diagnóstico; no existe botón de reenvío ciego.
6. Persistir aceptación recibida aunque falle el refresco de UI, sin volver a llamar a Meta. Un fallo de persistencia tras aceptación se recupera mediante `callbackToken`; no asumir una clave de idempotencia soportada por Meta por usar ese campo.
7. El dispatcher inicial procesa un lote acotado tras petición explícita; la recuperación lee registros durables. La automatización periódica no cambia los crons/horarios de email ni contrata una cola. Se documenta el disparador efectivo antes de declarar envío automático B3. Cuotas compartidas IA y migración del digest P-EMAIL-06 mantienen contratos separados.

## Callbacks y lectura de estados

- GET: validar modo `subscribe` y verify token; devolver challenge textual. El verify token es distinto del App Secret.
- POST: limitar bytes antes de cargar todo el body, validar HMAC-SHA256 con App Secret sobre bytes originales y comparar en tiempo constante; solo después parsear JSON. Rechazar firma ausente, múltiple, truncada o inválida. No registrar secretos, headers de autorización ni body completo.
- Un lote puede contener varios WABA/números: cada entrada conserva ambos IDs y se procesa por su conexión. Transacción por evento y unicidad para tolerar duplicados; responder éxito solo después de persistir lo reconocido. Un fallo transitorio de DB requiere respuesta no exitosa para permitir reentrega, sin repetir eventos ya guardados.
- Correlacionar por `wamid` y/o token de intento, con concordancia de conexión y destinatario si está presente. Un callback firmado no autoriza reasignar un ID a otra empresa. Un token contradictorio se aísla y registra; no gana sobre un `wamid` existente.
- Los estados `sent`, `delivered`, `read`, `failed`, `played` son hechos externos. El resumen muestra el máximo avance comprobado y conserva errores contradictorios para revisión; un `sent` tardío no rebaja un `read`. `read` puede llegar sin evento `delivered`; no fabricar una fecha de entrega inexistente. `played` se conserva pero no afecta OC/avisos del primer corte.
- Admitir `recipient_user_id` (BSUID) sin `recipient_id`; un estado fallido puede llegar sin datos completos del destinatario. Nunca inferir tenant, identidad interna o consentimiento del número/BSUID recibido.
- Campos nuevos o mensajes entrantes se detectan como no soportados para monitorización. No descargar media ni ejecutar acciones desde textos/URLs recibidos. El corte B4 incorpora su persistencia, baja automática y asociación de respuestas antes de activarse.

## Retención propuesta y despliegue

- Conservar historial normalizado de entregas, intentos, consentimiento y estados hasta la política de retención/eliminación de la empresa, sin borrado automático inicial. Evitar guardar cuerpos crudos; un cambio de política debe definir plazos antes de agregar un purgado. Eliminar credencial recuperable al desconectar; no borrar la evidencia operativa junto con ella.
- Plantillas y medio comercial enviados salen hacia Meta por acción autorizada. El costo y alta real se comprueban antes del piloto; no asumir gratuidad, facturación habilitada ni que una plantilla de ejemplo esté aprobada.
- Integrar en etapas: (1) adaptador y contrato; (2) persistencia/servicios/locks; (3) endpoint y UI de conexión/historial + B2; (4) aviso B3 y recuperación operativa; (5) piloto externo; (6) B4. No considerar B2/B3 terminados al cerrar (1).
- Piloto de dos empresas, destinatarios sintéticos/autorizados, sin enviar a contactos de clientes existentes. Autorización para desarrollo o merge no autoriza esos mensajes reales.

## Pruebas exigidas

Protocolo: firma/bytes alterados, Unicode, tamaño, JSON inválido, lotes multinúmero, BSUID sin teléfono, estados repetidos/fuera de orden, datos desconocidos, cuerpo de error sin filtraciones; aceptación con ID, 4xx explícito, 5xx, timeout, redirect, confirmación incompleta y exactamente una llamada.

Persistencia: dos empresas/tenants y dos workers; claves iguales/diferentes, caída PREPARED/DISPATCHING/tras aceptación, callback antes de respuesta HTTP, IDs/token cruzados, eventos huérfanos, baja/revocación concurrente, permisos retirados y una sola entrega del negocio. No prometer exactamente un mensaje externo en presencia de pérdida de respuesta.

Producto: preview de OC, destino visible, plantilla/PDF, envío explícito, historial y diagnóstico en escritorio/tablet/celular; notificación resuelta, enlace autenticado y acceso retirado. CI completo y piloto real acreditados por separado.

## Fuentes primarias revisadas

- [Message API](https://developers.facebook.com/documentation/business-messaging/whatsapp/reference/whatsapp-business-phone-number/message-api): contrato HTTP de envío. Versión elegida explícitamente por configuración al integrar; no fijar una versión supuestamente actual por memoria.
- [Webhooks de Meta](https://developers.facebook.com/docs/graph-api/webhooks/getting-started): verificación y firma. La firma autentica el proveedor; el aislamiento de empresa se implementa en Bloqer.
- [Messages](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages) y [Status](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/status): lotes, IDs, estados, BSUID y correlación opaca.
- [Embedded Signup](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/overview/): alta y autorización externa pendiente de comprobar en la app Meta real.
- Código existente: `purchase-order-document.service.ts` (proyección comercial), `send-email.ts` y runner de reportes (precedente de incertidumbre, sin extender D-143 al digest), `NOTIFICATIONS.md` (audiencia/autorización).

## Implementación D-151 — base durable y administración, 29/11/2026

La segunda entrega implementa las cinco raíces, migración aditiva, repositorio con scope explícito y locks de empresa, servicios internos de preparación/reserva/inicio/finalización y recuperación, cifrado y administración de conexión/consentimiento/baja. El endpoint exacto `/api/integrations/whatsapp/webhook` limita el stream, autentica bytes, persiste eventos y conserva huérfanos; callbacks de conexiones deshabilitadas siguen siendo válidos. La UI `/configuracion/whatsapp` permite administración e historial sin necesitar todavía un número.

Administradores globales eligen empresa activa autorizada; la membresía vigente y el scope original prevalecen sobre el selector, query y formularios. Cada acción vuelve a validar la selección. Consentimientos paginados de a 50, con total y orden estable, mantienen accesible la baja de registros antiguos sin corte a los primeros 100.

Los productores B2/B3 y el dispatcher de red **no están conectados a UI/cron**: no existe una acción de producto que llame al POST de mensajes. Los servicios internos de delivery no se exportan por el barrel salvo recuperación administrativa. El primer validador B3 cubre la fuente OC SUBMITTED; completar audiencia de aprobación, PDF exacto/plantilla vigente y otros tipos se hace en su entrega funcional. Esto no declara B2/B3 cerrados. La pantalla lo dice explícitamente y no presenta un botón de envío ficticio.

Variables servidor: `BLOQER_WHATSAPP_ENABLED` default false; `WHATSAPP_GRAPH_VERSION` explícita; `WHATSAPP_CREDENTIAL_KEY_VERSION`; `WHATSAPP_CREDENTIAL_KEYS` como objeto JSON versión → clave aleatoria de 32 bytes en hex; `WHATSAPP_APP_SECRET`; `WHATSAPP_VERIFY_TOKEN` distinto y aleatorio. Sin configuración válida no se puede conectar; la lectura de estado sigue disponible. No guardar estos secretos en Git ni pegarlos en diagnósticos. Conservar claves antiguas al rotar hasta renovar las credenciales existentes; al desconectar se elimina el ciphertext.

Verificación de cuenta: GET del WABA y sus números en origen Graph fijo, con token en header, paginación por cursor acotada a cinco páginas, estado CONNECTED y display informado por Meta. No sigue URLs de paging ni registra respuestas. No realiza onboarding, suscripción de app, alta de número, contratación o creación de plantillas. La suscripción del WABA al webhook debe comprobarse con la cuenta real antes del piloto.

Recuperación efectiva: botón administrativo, acotado a 100 intentos vencidos y 100 huérfanos de la empresa por revisión. El recorrido de huérfanos usa cursor estable por ID y continúa sobre todas sus conexiones, incluidas deshabilitadas; eventos sin correspondencia no bloquean lotes posteriores. El cursor se conserva en la URL/formulario, sin campos persistidos nuevos; al terminar se puede iniciar otro recorrido para reconsiderar evidencia reciente. El total pendiente se consulta por empresa, separado del lote procesado. No hay scheduler nuevo. PREPARED permite reclamar lease vencido; DISPATCHING vencido pasa a UNKNOWN; el callback concordante puede completar aceptación. Una reserva no es una garantía de autorización futura: se revalida inmediatamente antes de DISPATCHING. Revocación posterior no borra la evidencia de un efecto ya iniciado.

Validación y despliegue se acreditan en el PR. El número y las credenciales reales siguen pendientes del Owner; no se activó el flag ni se enviaron mensajes.

## Implementación B2 — OC individual, 29/11/2026

El corte funcional conecta la ficha de OC con preparación, revisión y confirmación explícita de un mensaje. Reutiliza el modelo aprobado sin columnas, estados, dependencias ni crons nuevos. El renderer comercial se inyecta desde la composición de servidor web, como los reportes existentes: `services` conserva autorización y mutaciones sin importar `report-pdf` (que ya depende de servicios).

El snapshot JSON de `templateParameters` admite versión 2 para B2: campos de versión 1 más `commercialHash` (proyección comercial B1), `generatedAt` y `template` (id, nombre, idioma, cuerpo, pie y cantidad de variables). No contiene credenciales. Se conserva la lectura de versión 1. Nombre/idioma se verifican contra Meta; este corte acepta encabezado DOCUMENT, cuerpo posicional y pie estático opcional. Plantillas con botones, variables nombradas u otros componentes se rechazan explícitamente. Los valores se revisan como texto; no se asigna significado comercial a variables por su posición.

Preparar no envía a Meta: crea un PDF privado vinculado a la OC y una entrega PREPARED. El PDF usa la fecha de actualización de la OC para metadatos y pie reproducibles, y una clave de Documentos derivada de requestKey y huellas de origen/contenido. La reutilización verifica los bytes exactos; una interrupción entre PDF y entrega puede recuperarse sin duplicar el original. Una clave ya usada para otra selección de destino/plantilla/variables se rechaza. La vista previa muestra el original guardado, no un PDF regenerado.

Confirmar ejecuta un intento acotado en la petición de servidor. Reclama PREPARED, revalida plantilla aprobada idéntica, archivo/hash, proyección comercial, consentimiento y permisos; sube los bytes como media, persiste DISPATCHING y abre un único POST de mensaje. Fallos anteriores a DISPATCHING liberan la reserva PREPARED; después de iniciarlo rige la incertidumbre del contrato, sin reenvío automático. REJECTED permite reintento manual sobre el intento observado. Historial paginado y revisión del original están disponibles desde la OC. El envío no cambia el estado de la compra.

Fuentes de integración: [plantillas de WABA](https://developers.facebook.com/docs/graph-api/reference/whats-app-business-account/message_templates/) y [media](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/media). No se activa el canal, se crean plantillas ni se envían mensajes reales al publicar este desarrollo. B3, B4 y piloto real siguen pendientes.

## Implementación B3 — aviso de aprobación de OC

El primer productor de avisos usa `PURCHASE_ORDER_PENDING_APPROVAL` ya existente, con OC `SUBMITTED`. El disparador es explícito: desde la OC, «Avisar aprobación por WhatsApp», seleccionar un aprobador con notificación vigente y consentimiento, consultar plantilla, revisar y confirmar. No se ejecuta al abrir una página, enviar la OC a aprobación, ni desde un cron. Otros tipos de aprobación y la automatización periódica se mantienen fuera de este corte; no se altera in-app/email ni su horario.

La audiencia se revalida al preparar, reservar y justo antes del POST: membresía/empresa/obra y módulo vigentes, notificación más reciente no archivada, política actual de umbral, segregación y permiso de aprobación. Una OC resuelta o una revocación cancela el aviso aún no iniciado. Una lectura in-app no equivale a resolver la aprobación. La revisión e historial permanecen disponibles con permiso del operador sobre la OC, sin conceder el del destinatario.

Plantilla aprobada: cuerpo con variables posicionales, pie estático opcional y un único botón URL cuyo patrón exacto es `{origen confiable}/proyectos/{{1}}`; sin encabezado ni otros botones. El origen se obtiene de la configuración servidor de la app y debe usar HTTPS. El sufijo se arma con los UUID de obra y OC, sin aceptar enlaces del cliente ni tokens. El botón abre la ficha existente, exige sesión y vuelve a aplicar sus permisos; no aprueba por GET ni por lectura del mensaje.

El snapshot JSON versión 3 conserva plantilla/botón revisados y URL absoluta, además de destino, fuente y variables. Reutiliza las cinco tablas y estados de D-151, sin migraciones ni dependencias. Bajo el lock de empresa, una notificación con entrega no cancelada reutiliza su intención incluso si otro navegador usa otra requestKey: un aviso aceptado o incierto no genera otro. Solo un rechazo confirmado admite reintento explícito. La plantilla se vuelve a consultar antes del envío y el snapshot no se cambia silenciosamente.

Pruebas aisladas, publicación y piloto externo se acreditan por separado en la entrega B3. El número/credenciales y activación real siguen pendientes; desarrollar este productor no autoriza mensajes a terceros.
