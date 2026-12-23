# AG-09 y AG-13 · Facturas desde el chat web · 16/12/2026

## 1. Encargo y base

Codex revisó el paso 2 en local, desde la selección de un destino hasta recuperar el borrador. La base y el cierre son `main 1995294a`. El árbol ya incluía 281 entradas locales, entre ellas el paso 1 y cambios de Compras. Se revisó el estado de trabajo, incluidos los archivos nuevos, y el diff con HEAD. El conjunto completo de ese diff no representa sólo esta entrega. Las correcciones se limitaron a los riesgos confirmados en este recorrido.

## 2. Fuentes y alcance

- [Flujo del chat](../BLOQER_AI_INVOICE_CHAT_PROPOSAL.md), [Gastos y pagos, A1/A4](../../02-modules/EXPENSES_AND_PAYMENTS.md#L104), [decisiones D-056, D-092, D-111, D-154 y D-156](../../00-product/DECISION_LOG.md), [ADR-019, 024 y 032](../ARCHITECTURE_DECISION_RECORDS.md) y [contrato de recuperación](../DOCUMENT_INTAKE_RECOVERY_CONTRACT.md#L101).
- [Ámbito de empresa](../TENANT_COMPANY_SCOPING.md), [modelo de aislamiento](../TENANT_ISOLATION_MODEL.md), [ERD técnico](../TECHNICAL_ERD.md), [permisos](../../../../packages/domain/src/permissions/matrix.ts), [estados](../../01-domain/STATE_MACHINES.md) y [dinero](../../03-finance/MONEY_MODEL.md). Se inspeccionaron las relaciones de usuario, membresía, proyecto, documento, ingreso y factura. Se conservaron esquema, estados, transacciones de AP y cálculos decimales existentes.
- Se revalidó la interacción con [la recuperación del original](./2026-12-16-ag-09-recuperacion-facturas.md) y [la selección de proveedor](./2026-12-16-ag-06-circuito-compras.md). La prueba previa de pantalla del paso 1 cubría el recorrido normal. No acredita las variantes de reconexión de esta revisión.

## 3. Evidencia de recorridos

| Recorrido | Controles y evidencia local |
| --- | --- |
| Abrir el panel y elegir destino | [Layout](../../../../apps/web/components/layout/app-layout.tsx), [sesión](../../../../apps/web/features/bloqer-ai/lib/use-chat-session-guard.ts), [chat de texto](../../../../apps/web/app/api/ai/chat/route.ts) y [captura](../../../../apps/web/features/bloqer-ai/components/invoice-chat.tsx). El historial queda en memoria y se verifica contra la sesión. La factura tiene un flujo separado. Perfiles propietario, Compras, Finanzas, responsable de obra y lector en las pruebas de alcance. Se ejercitaron el gasto sin obra, la obra privada, la compartida y la falta de asignación. |
| Leer PDF o imagen y guardar revisión | [HTTP](../../../../apps/web/app/api/ai/supplier-invoice-preview/route.ts), [acciones](../../../../apps/web/features/bloqer-ai/invoice-actions.ts) y [servicio](../../../../packages/services/src/ap/supplier-invoice-chat.service.ts). Sesión, módulos, empresa activa y efectiva, obra, huella del original y firma. Se verifican el comprador y los permisos antes de generar el ingreso. El directorio sigue perteneciendo a la organización. El chat de texto no guarda facturas. |
| Confirmar o derivar | [Editor](../../../../apps/web/features/bloqer-ai/components/invoice-chat-review.tsx) y [servicio de ingreso](../../../../packages/services/src/ap/document-intake.service.ts). La vía corta admite factura ARS sin orden. Las órdenes, notas y otras monedas siguen por revisión completa con empresa activa. La confirmación corresponde a una versión guardada. Se revalidan las rutas de ingreso y finanzas. Las pruebas SQL comprueban el borrador, el original, un registro de finalización y la ausencia de cuenta por pagar en la creación. |
| Reconectar o reabrir | [Reserva](../../../../apps/web/features/bloqer-ai/lib/invoice-chat-delivery.ts), [copia local](../../../../apps/web/features/ap/lib/invoice-device-vault.ts) y `findInvoiceChatAttempt`. Con el chat abierto se consulta la clave del intento. Al volver a elegir el archivo se propone la coincidencia más reciente del mismo usuario, organización, empresa y obra. El servidor vuelve a comprobar la pertenencia y los bytes antes de retomar. Las nuevas lecturas son explícitas. |

## 4. Hallazgos

| ID y riesgo | Evidencia, efecto y corrección local |
| --- | --- |
| GA-AG-09-051 · P1 | En el paso 1 una confirmación que esperaba un bloqueo podía crear el borrador con un rol revocado. Se reprodujo en SQL con 14 de 15 pruebas correctas. Se bloqueó la fila del ingreso, se inició la confirmación, se comprobó la espera con PostgreSQL y se cambió el rol a lector antes de liberar la fila. [La prueba de regresión](../../../../packages/services/src/ap/document-intake.live.test.ts) exige ahora rechazo por permiso, cero altas y original sin adoptar. Se amplió a la recuperación, al reintento de la revisión y al bloqueo del original durante la verificación. |
| GA-AG-09-052 · P1 | Cuando faltaba el CUIT del comprador, la interfaz pedía comprobar la razón social y el servicio sólo lo exigía al guardar la revisión. La primera autorización de subida podía haberse emitido antes. `startInvoiceChatUpload` exige la comprobación previa. CUIT contradictorio detiene la propuesta. |
| GA-AG-09-047 · P1, extensión | Una lectura nueva podía iniciar otro ingreso tras un corte. Se reserva la copia cifrada por versión y se recupera el intento antes de solicitar una nueva lectura. Un rechazo conocido libera la reserva propia. Una respuesta perdida la conserva. En obra privada sin empresa activa la copia se conserva hasta confirmar el resultado, porque la bandeja requiere empresa activa. |
| GA-AG-09-053 · P2 | El chat omitía parte de las advertencias de la revisión completa. [Presentación compartida](../../../../apps/web/features/ap/components/document-intake-matches.tsx) para alcance, coincidencias, anulados, emisor y enlaces. La recuperación de un resultado sin nueva comprobación lo indica expresamente. |
| GA-AG-13-011 · P1 | Una conversación abierta podía conservar información del contexto anterior al cambiar la sesión en otra pestaña. Se controla la identidad del historial antes de usar IA, se descarta el panel al perder acceso y se vuelve a verificar el destino al retomar. Se probaron el límite HTTP, eventos de sesión, foco y reconexión mediante simulaciones locales. Producción quedó fuera de la prueba. |

## 5. Cambios y documentación

El [control de autorización transaccional](../../../../packages/services/src/ap/document-intake-access.ts) lee usuario activo, membresía, módulos, proyecto y empresa en la misma transacción tras esperar los bloqueos. Se utiliza también en la [verificación del adjunto](../../../../packages/services/src/documents/document.service.ts). La UI retiene el intento incierto, permite consultar el resultado y evita editar los datos mientras falta comprobar el guardado de esa revisión. Se actualizaron la [guía](../../GUIA_OPERATIVA_BLOQER_V2.md#L100), la [ayuda](../../../../apps/web/features/help/lib/articles/concepts-reports.ts#L1006) y el índice de Bloqer AI.

## 6. Verificación local

Última ejecución por grupo sobre el árbol de trabajo. Las pruebas dirigidas repetidas durante la corrección se cuentan una sola vez. Se usó el ejecutor de pruebas de Node con TypeScript, datos ficticios y almacenamiento simulado. En SQL se verificó la identidad de la instancia descartable en 127.0.0.1 antes de las escrituras.

| Grupo | Pasaron | Fallaron | Omitidas |
| --- | ---: | ---: | ---: |
| Web. Chat, [sesión](../../../../apps/web/features/bloqer-ai/lib/chat-context-route.test.ts), [HTTP de lectura](../../../../apps/web/features/ap/lib/supplier-invoice-document-route.test.ts), [reintentos](../../../../apps/web/features/bloqer-ai/lib/invoice-chat-delivery.test.ts), copia cifrada, avisos y ayuda | 117 | 0 | 0 |
| Servicios. IA, contexto, cuota, documentos, referencia y comunicaciones simuladas | 100 | 0 | 0 |
| IA. Extracción, orquestación y política de instrucciones | 20 | 0 | 0 |
| Dominio. Selección y ambigüedad de proveedor | 6 | 0 | 0 |
| PostgreSQL. Aislamiento de IA, accesos D-111, AP, ingreso documental y entrega simulada de comunicaciones | 97 | 0 | 0 |
| **Total** | **340** | **0** | **0** |

- [Ingreso documental](../../../../packages/services/src/ap/document-intake.live.test.ts) aporta 19 de las 97 pruebas SQL. Incluye recuperación antes de verificar el original, respuesta perdida en la revisión, caducidad, roles y módulos retirados, cuenta suspendida, cambio de empresa sobre la misma obra, partidas fuera de alcance, doble confirmación y carrera contra la bandeja compartida. En una corrida intermedia hubo que corregir los presupuestos sintéticos para usar partidas aprobadas o cerradas y una única versión aprobada por obra.
- TypeScript sin emisión en web, servicios e IA, ESLint dirigido y comprobación del índice local de conocimiento con 822 fragmentos. Se corrigió una advertencia de implementación de la prueba de sesión detectada por ESLint.
- Sin ejecución de CI, navegador, dispositivo físico, proveedor de IA, almacenamiento remoto ni mensajería real en este paso. Las verificaciones de UI cubren código, pruebas de componentes, renderizado de avisos y eventos simulados. Quedan fuera la validación visual por ancho y tema, cortes reales de red, rendimiento bajo carga y aceptación de operadores. No se ensayaron emisión, pagos reales, reportes ni trabajos programados.

## 7. Revisión independiente

Las revisiones de contratos, datos y permisos, y recuperación de interfaz se hicieron por separado. Hubo una pasada independiente de verificación posterior. Señaló la espera durante la recuperación, la reserva local tras un rechazo y la conservación de la única foto de una obra privada sin empresa activa. Se corrigieron en el servicio, el manejo de la reserva y el panel respectivamente. La conservación de la foto en una cuenta global tiene revisión de código, pendiente de una prueba en celular. El coordinador ejecutó las pruebas y consolidó los resultados.

## 8. Cierre y continuación

El resultado comprobado es **una factura por ingreso confirmado**. La huella del archivo ayuda a recuperar un ingreso. Dos altas independientes siguen la política de advertencias de D-154. Si falta la respuesta y no aparece un ingreso, se conserva la copia incierta y se pide revisar el listado antes de iniciar otra carga. El cifrado local requiere que el dispositivo acepte la escritura y conserve los datos del sitio.

Entrega local sin migraciones, cambios de ERD, publicación, commit ni push. Antes de habilitar el circuito a usuarios conviene probar en un teléfono el cierre, la reapertura y la reconexión con dos cuentas y una obra compartida. El siguiente paso del plan es resolver [Q-104 sobre identificación y cambio de número](../../00-product/OPEN_QUESTIONS.md#q-104--vinculación-de-whatsapp-para-el-asistente-de-bloqer) antes de habilitar WhatsApp. Continúan pendientes la recepción con confirmación web, la ampliación de operaciones y la auditoría integral previa a la publicación.
