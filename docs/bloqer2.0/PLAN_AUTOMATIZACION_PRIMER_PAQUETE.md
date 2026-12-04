# Plan de automatización — primer paquete

> **Fecha de apertura:** 19/11/2026.  
> **Plan prioritario cerrado el 04/12/2026.** Compras y Finanzas tienen cierre de desarrollo. En Obra están implementados el parte por voz, la búsqueda por página, las observaciones y el circuito consulta → orden de cambio → adenda. Gantt y el reporte semanal R-002 están en producción. La recepción de comprobantes por correo (I1) queda en demo. [Evidencia y seguimiento](#cierre-semanal-gantt-r002)
> **Origen:** relevamiento «Bloqer: competencia, IA y automatización operativa», 19/11/2026: 40 oportunidades en 10 categorías.  
> **Relación con otros planes:** complementa el [roadmap técnico](./08-architecture/IMPLEMENTATION_ROADMAP.md) y el [roadmap de Bloqer AI](./BLOQER_AI_ROADMAP.md). Sus etapas P0/P1a son lotes de esta iniciativa; no reemplazan las fases generales 0–5 ni las versiones V1–V4 de AI.

**Seguimiento vigente:** [plan integral de cierre (§28)](#cierre-integral), [diez bloques (§12)](#seguimiento-bloques) y [matriz de oportunidades (§4)](#4-matriz-completa-de-40-oportunidades). §§25–27 conservan la evidencia de los últimos lotes y sus límites. Cada cierre debe informar implementación, publicación, activación, piloto, desarrollo restante y próximo lote por separado. Conservar A–J; P0/P1a/P1b/P1c son secuencias de entrega, no categorías sustitutas.

Diseño técnico del lote inicial: [ADR-019 — lectura asistida efímera de comprobantes y documento individual de OC](./08-architecture/ARCHITECTURE_DECISION_RECORDS.md#adr-019--lectura-asistida-efímera-de-comprobantes-y-documento-individual-de-oc). Las autorizaciones y entregas posteriores se registran en §§10–26; este ADR inicial no autoriza por sí solo nuevos proveedores, dependencias, persistencia ni reglas financieras.

<a id="cierre-semanal-gantt-r002"></a>

## Cierre del plan prioritario · 04/12/2026

**Desarrollo y evidencia local.** En Obra Demo Norte, el jefe vinculó la tarea de tendido sanitario con la partida 02.01. El capataz registró dos partes y el jefe los aprobó. Para el corte del viernes 11/09, Gantt, Avances del proyecto y el Excel descargado mostraron 50 de 200 metros lineales, un físico del 25 %, un plan del 50 % y un desvío de −25 puntos porcentuales. La cobertura física fue 12,6998 % del costo directo (una de siete partidas); la del plan fue 34,4838 %. El parte del lunes 14/09 agregó 20 metros y llevó el físico a 35 % en ese corte. Se puede repetir el recorrido con el caso de navegador [Gantt y R-002](../../apps/web/e2e/authenticated-smoke/gantt-weekly-progress.spec.ts).

**Publicación de Gantt y R-002.** El PR #85 se integró en `main` como `349e5a1`. El 04/12 a las 10:37 de Argentina, Vercel confirmó Production para ese commit. El identificador de compilación servido por `portal.bloqer.app` cambió, el login respondió 200 y las rutas de Cronograma y Avances redirigieron al login. La prueba con el capataz y el jefe corresponde a la demo. [PR #85](https://github.com/simonbravin/bloqer-v2/pull/85) · [Despliegue](https://vercel.com/simons-projects-6be5b5cc/bloqer-v2-web/HgBus9iQRo6Zd79VtjeKF3mcWEF8)

**Piloto de correo.** El caso de demo utiliza una cuenta de Finanzas y un comprobante sintético. El receptor procesa dos entregas firmadas del mismo evento, Finanzas ve un solo ingreso pendiente y abre el PDF. El navegador coteja los bytes del original con el adjunto enviado. El PR #84 queda en su rama de demo. [Recorrido de Finanzas en la rama de demo](https://github.com/simonbravin/bloqer-v2/blob/00e42c4274e4408700d2cf4946649f9f59ef678b/apps/web/e2e/authenticated-smoke/document-intake-email.spec.ts) · [Controles del piloto](https://github.com/simonbravin/bloqer-v2/pull/84/checks)

**Seguimiento después del cierre.** Quedan dos comprobaciones operativas para cuando estén disponibles los accesos. Con la cuenta de prueba de producción, abrir Ingreso documental, Nueva OC y el circuito de cambios de obra. Con el buzón exclusivo de demo, recibir un adjunto desde el proveedor real y cotejar el original en Finanzas. La OC-005 sigue reservada a Compras, Depósito, Finanzas y Tesorería. La aceptación de operadores se registrará cuando usen el circuito. Para etapas posteriores quedan el portal externo, el dossier y las garantías, las integraciones con terceros, WhatsApp y la capacitación ampliada. Las siguientes correcciones se priorizarán según el uso de clientes.

**Auditoría del piloto.** Se corrigieron dos fallas de reentrega. Un adjunto temporalmente indisponible permite recibir los demás, y el archivo manual de un original se respeta al repetir el evento. Pasaron las cinco pruebas de integración en PostgreSQL aislado y las diecinueve pruebas unitarias con proveedor simulado. [Regresiones de recepción](../../packages/services/src/ap/document-intake-email.live.test.ts)

## 1. Objetivo y alcance autorizado

> Alcance inicial del 19/11/2026. Para el estado vigente y el cierre seleccionado, consultar §§12, 25 y 26; los apartados históricos no sustituyen esas autorizaciones posteriores.

El primer paquete busca reducir carga y seguimiento manual sobre circuitos existentes: preparar una factura de proveedor para revisión y disponer de una OC individual compartible. Antes de incorporar canales se revisan horarios, entrega de avisos, controles de IA, consultas y coherencia documental. La autorización permite trabajar en ese primer paquete y en sus condiciones previas; el resto de las 40 oportunidades queda visible como backlog para decidir por etapas.

El resultado debe conservar un único control de permisos, cantidades, estados y dinero en `packages/services`. Una extracción, un archivo o un mensaje no autorizan por sí mismos emisión, aprobación, recepción física ni pago.

| Incluido en el primer paquete | Límite de este alcance |
|---|---|
| P0: verificar y corregir las bases antes de canales | Cada hallazgo se contrasta con código/configuración y se verifica con evidencia; producción se distingue del árbol local |
| P1a: factura de proveedor a carga revisable | Solo alta manual de factura normal en ARS; extracción efímera desde PDF/JPEG/PNG/WebP de hasta 3 MiB con el proveedor IA actual y flags de habilitación |
| P1a: OC individual compartible | PDF, revisión, descarga y compartir archivo mediante función nativa si el dispositivo la soporta; sin envío backend ni trazabilidad de entrega |
| Plan, ayuda y seguimiento de validación | Guía, Help y conocimiento AI se actualizan según el comportamiento efectivamente implementado |
| Continuidad manual y recuperación | El usuario conserva el circuito actual si falla la asistencia; no se habilitan escrituras autónomas |

El corte autorizado reutiliza el proveedor IA y las dependencias actuales; no agrega campos persistidos, schema ni migraciones. Una futura selección de otro proveedor OCR, persistencia nueva, dependencias, estados, eventos o cambios financieros se registra en las decisiones/ADR correspondientes antes de incorporarla. Este plan no crea por sí solo esos contratos. Credenciales, corpus real, destinatarios y condiciones de un piloto se documentan cuando estén disponibles, sin sustituirlos por supuestos.

La preparación documental se activa por acción explícita y un flag propio inicialmente apagado, además de los flags/latch de IA existentes. El resultado es efímero y revisable, con campos desconocidos nulos. No registra tools de escritura. El formulario guarda `DRAFT` por la acción vigente y conserva el original con reintento del adjunto sobre el ID creado. Si la respuesta de creación es incierta, se revisa el listado antes de repetir: no hay una garantía nueva de idempotencia persistente. El número fiscal leído puede mostrarse para revisión, pero no existe un campo operativo para guardarlo en este corte: no se promete deduplicación fiscal. Moneda desconocida/distinta de ARS, NC/ND e impuestos no representables se derivan a carga manual.

### Fuera del primer paquete

- WhatsApp oficial y canales entrantes, aprobaciones dentro del chat, audio operativo, MCP y API pública.
- Portales externos, offline completo, RFI/cambio contractual formal, banca/pagos e inmobiliario.
- Resolver mediante OCR las decisiones abiertas de históricos, factura multi-OC, anticipos sin factura o cierre de saldo sin recibir.
- Completar o editar borradores AP originados en OC, moneda extranjera, NC/ND y deduplicación fiscal en el piloto de extracción inicial.
- Un límite distribuido nuevo, outbox durable o cambio de semántica del digest D-114 sin resolver sus dependencias de infraestructura/persistencia/decisión. D-143 regula la aceptación de entregas programadas de reportes; no se extiende automáticamente al digest.
- Cambios de base de datos y despliegue en esta entrega.
- Declarar disponible en producción una capacidad solo porque exista en el árbol local o hayan pasado pruebas unitarias.

## 2. Línea de base y evidencia inicial

El relevamiento partió de `HEAD 71db5fd914775794e72cf2c191174645d6bb95cd` y del árbol de trabajo local, que ya tenía modificaciones en finanzas, compras, exportaciones y documentación. Al abrir este plan se conservan esos cambios. El inventario inicial fue estático: no demostró flags, cron externos, sesión autenticada ni comportamiento de producción. Las verificaciones posteriores se agregan en §8 con su entorno y resultado.

| Área | Base observada antes del paquete | Referencia para revalidar |
|---|---|---|
| Compras | SC, cotizaciones, adjudicación parcial, varias OC, aprobación, confirmación y recepción | [Compras](./02-modules/PROCUREMENT.md), [OC y recepciones](./02-modules/PURCHASE_ORDERS_AND_RECEIPTS.md), `packages/services/src/procurement/` |
| OC–recepción–factura | Vínculos y matching de cantidades; borrador automático sujeto a política | D-067, D-108 y D-145 en [decisiones](./00-product/DECISION_LOG.md); `supplier-invoice-from-po.service.ts` y `purchase-receipt.service.ts` |
| Facturas/NC/ND | Ciclo documental separado de CxP y caja; cambios locales recientes a preservar | [Gastos, facturas y pagos](./02-modules/EXPENSES_AND_PAYMENTS.md) |
| Documentos | R2, uploader, originales, carpetas y controles por entidad | [Documentos](./02-modules/DOCUMENTS.md), `packages/services/src/documents/`, `apps/web/features/documents/` |
| Notificaciones | Campana, preferencias por categoría, digest, SLA y escalamiento | [Notificaciones](./02-modules/NOTIFICATIONS.md), D-054/D-114 y `packages/services/src/notifications/` |
| Reportes programados | Runner con locks, idempotencia y reintentos | [Jobs](./08-architecture/BACKGROUND_JOBS_ARCHITECTURE.md), `packages/services/src/scheduled-reports/` |
| Bloqer AI | Registry READ, aproximadamente 17 tools auditadas, ayuda y streaming; rate limit en memoria | [Roadmap AI](./BLOQER_AI_ROADMAP.md), [auditoría de tools](./BLOQER_AI_TOOL_AUDIT.md), `apps/web/lib/ai-rate-limit.ts` |
| Nuevas entradas | OCR, transcripción y WhatsApp no encontrados como circuitos operativos implementados en el relevamiento | Confirmar inventario y despliegue antes de declarar ausencia o disponibilidad |

La ayuda AI indexa documentación del producto. No constituye búsqueda del contenido privado de contratos, planos o facturas de cada obra. Del mismo modo, adjuntar una foto no constituye extracción OCR. El matching actual de cantidades no debe describirse como conciliación automática integral de precios e impuestos.

### Hallazgos a comprobar en P0

| ID de seguimiento | Hallazgo de origen | Comprobación / resultado esperado | Estado inicial |
|---|---|---|---|
| P0-01 | Digest con horario elegible y cron diario 10:05 UTC | Mantener cadencia diaria compatible con D-114/Hobby; documentar y advertir horarios incompatibles, sin prometer frecuencia horaria | Aviso local implementado; resolución general pendiente Q-095 |
| P0-02 | Reportes: cron diario 05:05 UTC y documentación horaria | Documentación alineada a cadencia diaria; runner informa fallos sin impedir procesar otros tenants | Implementado y probado localmente; cron desplegado no verificado |
| P0-03 | Confirmar OC no demuestra comunicación externa | Mantener el significado financiero de confirmar; separar documento compartible y resultado del canal | B1 local probado; comunicación externa sigue manual |
| P0-04 | `SENT` indica aceptación del proveedor de email | Historial/ayuda aclaran aceptación frente a entrega/lectura; `PENDING` programado conserva significado Sin confirmar | Aclaración local implementada; sin webhooks de entrega |
| P0-05 | Rate limit AI en memoria por instancia | Control distribuido pendiente de infraestructura/persistencia; no presentarlo resuelto por este paquete | Pendiente P-AI-QUOTA-01 |
| P0-06 | Email best-effort sin recuperación durable general | Visibilidad de errores en el corte; outbox y aplicar al digest un mecanismo como el de reportes D-143 requieren decisión | Recuperación durable pendiente P-EMAIL-06/P-EMAIL-04 |
| P0-07 | Resumen funcional de OC contradice D-106 | Módulo/Guía/Help alineados con D-105/D-106/D-107 y revisión de `purchase-order-workflow.service.ts`; no cambia autorización financiera | Reconciliación documental e índice comprobados (§8) |
| P0-08 | Tools AI recortan resultados después de listar | Filtros/límite de filas y count del mismo alcance en repositorio; conservar guards y orden | Implementado y probado con fixtures; SQL real pendiente (§8) |

Los IDs P0-xx organizan este plan: no son estados, eventos ni entidades del producto. Si la comprobación descarta un hallazgo, se registra como descartado con evidencia; no se fuerza una corrección.

## 3. Secuencia de ejecución y criterios de avance

### P0 — bases antes de canales

1. Confirmar baseline local, dependencias, configuración y estado del despliegue accesible. Separar evidencia estática, pruebas aisladas y smoke autenticado.
2. Cerrar coherencia de horarios y documentación; verificar reejecución sin avisos/reportes duplicados.
3. Acotar consultas READ con filtros/límites en repositorio y revalidar alcance. El límite distribuido de IA permanece pendiente; no agregar infraestructura/persistencia en este corte.
4. Confirmar qué significa cada resultado de comunicación y qué recuperación existe. Cualquier mecanismo durable nuevo requiere su diseño explícito.
5. Actualizar Guía/Help/AI donde cambie el comportamiento visible y registrar pruebas en §8.

**Salida de P0:** los riesgos que afectan el primer piloto están resueltos o quedan identificados con una limitación operativa concreta. No presentar P0 completo si siguen sin verificar el scheduler efectivo, los límites distribuidos necesarios o la recuperación requerida por una capacidad que se vaya a activar.

### P1a — factura revisable y OC compartible

Los dos frentes pueden avanzar en paralelo después de sus dependencias P0. El documento OC puede cerrarse sin esperar la selección del parser.

| Frente | Resultado del lote | Verificación necesaria |
|---|---|---|
| A2: factura a propuesta | Solo alta manual `INVOICE` en ARS; original local de hasta 3 MiB, interpretación efímera y campos editables | Reautorizar AP/tenant/empresa/obra; rechazar NC/ND/moneda extranjera; desconocidos nulos; sin emisión/pago ni llamada a tools |
| A2: guardar y adjuntar | Crear `DRAFT` por la acción existente y adjuntar el original; reintentar adjunto sin recrear factura | Error de adjunto visible y recuperable; el piloto no edita ni completa borradores desde OC (D-108/D-145 se preservan) |
| A1/A4: alcance mínimo de ingreso | Un PDF/JPEG/PNG/WebP, revisión y continuidad manual; no bandeja de lote durable | Permisos, tamaño/tipo y errores; número fiscal leído solo informativo, sin deduplicación fiscal ni cruce de canales |
| B1: OC individual | Emisor/proveedor e identificación fiscal/domicilio, obra, fechas, moneda, líneas, descuentos/IVA/IIBB/totales | `getPurchaseOrderById` y repositorio de identidades scoped; excluir notas, EDT/APU, baseline, variancias/justificaciones, FX y aprobadores |
| B1: significado de compartir | Preparación/revisión, descarga y share nativo de archivo si está disponible; ruta autenticada, sin URL pública | Descargar no confirma la OC; compartir no prueba envío/entrega; avisos visibles en borrador, enviada, aprobada sin confirmar y anulada |
| J3/J4: piloto | Tarea completa con revisión humana y alternativa manual | Tiempo total, calidad, errores, permisos y recuperación; no medir solo velocidad del OCR |

El prototipo autorizado usa el proveedor IA actual; la validación de esta entrega no ha ejecutado llamadas reales al proveedor ni prueba con corpus. La comparación de una ruta gestionada y una local permanece como recomendación del relevamiento para elegir con evidencia antes de ampliar la operación. Docling y otros parsers no se incorporan en este corte. Cuando se ejecute el benchmark, seleccionar **un único candidato** para operación y registrar tiempo total de revisión, calidad/costo y condiciones de datos. Sin corpus o credenciales autorizadas se registra qué parte pudo comprobarse y qué queda pendiente.

**Salida de P1a:** flujo acotado comprobado, efectos y limitaciones explicados, documentación coherente, pruebas pertinentes aprobadas y validación humana del piloto registrada. Construir una pantalla o probar un parser no completa por sí solo factura a borrador.

### P1b/P1c y posteriores

- **P1b:** WhatsApp oficial para OC/excepciones cuando estén definidos titularidad del número, alta por tenant, consentimiento, plantillas, costos y recuperación.
- **P1c:** audio a SC o parte, eligiendo un único flujo con identidad autenticada, revisión y confirmación. Voz por WhatsApp después del circuito dentro de Bloqer.
- **P2/P3:** oportunidades restantes según evidencia del piloto y decisiones de dominio. No se activan por el solo hecho de estar en este plan.

## 4. Matriz completa de 40 oportunidades

Los identificadores conservan la correspondencia con el relevamiento. **Etapa** expresa secuencia propuesta, no aprobación automática ni un cambio de prioridad del roadmap AI. La columna Estado conserva la evaluación del primer paquete al 28/11/2026: implementado no acredita piloto ni activación. La planificación integral del resto se retoma por pedido del Owner en §28; «no seleccionado» identifica el corte anterior y no elimina esa oportunidad. Evidencia histórica en §§8–27.

| ID | Categoría | Oportunidad | Etapa / encaje en este paquete | Estado |
|---|---|---|---|---|
| A1 | Captura y revisión documental | Bandeja de ingreso por lote, progreso y recuperación | P1a: ingreso mínimo reutilizando uploader; bandeja durable común posterior | Ingreso unitario y recuperación de adjunto implementados; bandeja durable por lote no seleccionada |
| A2 | Captura y revisión documental | Factura, NC o ND a propuesta de carga | P1a alta manual `INVOICE` ARS; OC/NC/ND/FX posteriores | Implementado e integrado; apagado por defecto, piloto real pendiente |
| A3 | Captura y revisión documental | Remito a recepción propuesta | P2; controles de cantidad, unidad, depósito y stock | No seleccionado para el cierre; requiere definir recepción propuesta |
| A4 | Captura y revisión documental | Escaneo y deduplicación entre canales | P1a solo archivo/foto legible; escáner, dedupe fiscal y cruce de canales posteriores | Captura de archivo/foto disponible; escáner y deduplicación entre canales no seleccionados |
| B1 | WhatsApp y comunicaciones operativas | OC individual compartible | P1a; documento y significado de compartir | PDF y mensaje de OC implementados; piloto de compartir/entrega externa pendiente |
| B2 | WhatsApp y comunicaciones operativas | Envío oficial trazable | P1b; identidad, consentimiento, canal y resultado | Pendiente canal oficial y sus condiciones; envío manual vigente |
| B3 | WhatsApp y comunicaciones operativas | Aprobación notificada con enlace autenticado | P1b; aprobar dentro del chat queda para diseño posterior | Enlaces autenticados vigentes; nuevo canal oficial pendiente |
| B4 | WhatsApp y comunicaciones operativas | Respuesta vinculada a la operación | P1b/P2; separar propuesta externa de cambio interno | Respuesta por WhatsApp no seleccionada; enlace acotado de proveedor se cubre en E2 |
| C1 | Avisos relevantes y pendientes | Relevancia por responsabilidad y consecuencia | P0: preservar audiencias; priorización nueva posterior | Audiencias y controles existentes preservados; nueva priorización no seleccionada |
| C2 | Avisos relevantes y pendientes | Resumen por rol | P0: horario ejecutable y digest actual; ampliar contenidos después | Resumen diario aprobado e implementado; comprobar recepción efectiva |
| C3 | Avisos relevantes y pendientes | Escalamiento y supresión | P0: verificar política/dedupe vigentes; agrupación nueva posterior | Política y deduplicación existentes preservadas; agrupación nueva no seleccionada |
| C4 | Avisos relevantes y pendientes | Salud de comunicaciones | P0: significado real y errores; outbox/entrega durable pendientes | Aceptación y errores visibles; entrega efectiva/outbox/recuperación durable pendientes |
| D1 | Audio y asistente que prepara acciones | Audio a solicitud de compra | P1c; borrador primero, sin adjudicar ni aprobar | Implementado con revisión humana (D-148); apagado por defecto, piloto pendiente |
| D2 | Audio y asistente que prepara acciones | Audio/fotos a parte diario | P1c/P2; revisar efectos de avance y consumo | Diferido al elegir solicitud de compra como primer flujo |
| D3 | Audio y asistente que prepara acciones | Asistente contextual | P0: consultas READ acotadas; asistencia contextual nueva posterior | Consultas READ y aislamiento de conversación implementados; búsqueda privada completa no seleccionada |
| D4 | Audio y asistente que prepara acciones | Confirmación vinculada al contenido | P1a: revisión en flujo autorizado; tools WRITE requieren diseño V3 | Revisión vinculada a contenido implementada en flujos asistidos; tools WRITE fuera del alcance |
| E1 | Compras y proveedores | Cotizaciones a la matriz existente | P2; unidades, vigencia, impuestos y clasificación D-118 | Implementado en matriz existente; apagado por defecto, piloto IA pendiente |
| E2 | Compras y proveedores | Respuesta por enlace acotado | P2/P3; acceso externo revocable | Implementado (D-149/ADR-021): enlace de siete días revocable; activación/piloto pendientes |
| E3 | Compras y proveedores | Desempeño real del proveedor | P2; datos comparables y cobertura visible | Entregas y cobertura de datos implementadas; sin puntaje de puntualidad/calidad |
| E4 | Compras y proveedores | Excepciones OC–recepción–factura | Preservar reglas vigentes; el OCR inicial no edita borradores OC | Seguimiento OC–recepción–facturación implementado; sin nuevas reglas financieras |
| F1 | Dirección, finanzas y análisis | Brief de dirección con fuentes | P2; cifras, alcance, moneda y registros verificables | Resumen para decidir publicado (#37), con cifras y fuentes |
| F2 | Dirección, finanzas y análisis | Conciliación asistida | P2; candidatos sobre importación existente y confirmación | Revisión de conciliación publicada (#39), con búsqueda/paginación y confirmación manual |
| F3 | Dirección, finanzas y análisis | Anomalías para revisar | P2; evidencia sin acusaciones ni corrección automática | Avisos con evidencia publicados (#40); sin detector ni umbrales nuevos |
| F4 | Dirección, finanzas y análisis | Escenarios de caja | P2/P3; supuestos separados del saldo real | Integrado en #41: vencidas desde hoy y futuras desde vencimiento, Q-098/D-150; CI y publicación en §26 |
| G1 | Obra, planificación y conectividad | Abastecimiento de próximas semanas | P2; extender vínculos de tareas y recepciones existentes | Integrado en #41: fechas, cantidades pendientes, advertencias en móvil y PDF/Excel; §26 |
| G2 | Obra, planificación y conectividad | Borradores offline acotados | Parte diario en la misma pestaña con conciliación de cambios | Publicado en [PR #77](https://github.com/simonbravin/bloqer-v2/pull/77). |
| G3 | Obra, planificación y conectividad | Búsqueda documental con citas | Permisos vigentes y selección por versión | Implementada para PDF privados con texto seleccionable. Cada pasaje cita la página física de su original. [§65](#busqueda-privada-documentos) |
| G4 | Obra, planificación y conectividad | Inspecciones y observaciones | Responsable con acceso vigente y cierre con foto o PDF confirmado | Circuito implementado. [§66](#observaciones-de-obra) |
| H1 | Contratos, cliente y cierre de obra | Consulta técnica formal | Pregunta, destinatario, respuesta, cierre y vencimiento de D-162 | Flujo implementado. [§67](#consultas-tecnicas-de-obra) |
| H2 | Contratos, cliente y cierre de obra | Cambio de alcance respaldado | Consulta → orden → adenda, aprobación independiente y efecto por firma y fecha pactada | [Contrato de cliente por obra (§68)](#contrato-y-primera-adenda) y [orden con origen en H1 (§69)](#orden-de-cambio-desde-consulta) |
| H3 | Contratos, cliente y cierre de obra | Portal de cliente/subcontratista | Un público y permisos propios primero | Posponer hasta que un cliente necesite acceso directo. Definir la visibilidad en Q-014. [Prioridades (§70)](#integraciones-y-prioridades) |
| H4 | Contratos, cliente y cierre de obra | Dossier de entrega y garantías | Respaldo existente y faltantes explícitos | El índice documental está integrado en #41 (§26). Quedan la entrega final y el registro de garantías. |
| I1 | Integraciones, APIs y ecosistema | Email y conexiones documentales | Correo a Ingreso documental para revisión en la empresa | Piloto en demo aprobado. Activar un buzón para un cliente requiere otra decisión. [Alcance y evidencia (§70)](#integraciones-y-prioridades) |
| I2 | Integraciones, APIs y ecosistema | API/webhooks con caso concreto | P3; contratos, credenciales y alcance por integración | Diferido por el Owner |
| I3 | Integraciones, APIs y ecosistema | MCP sobre el registry actual | P3 del relevamiento / V4 del roadmap AI | Diferido por el Owner |
| I4 | Integraciones, APIs y ecosistema | Fiscal, bancos y BIM por iniciativa | P3; cada integración con su caso y decisión | Diferido por el Owner; cada integración requiere su decisión |
| J1 | Confiabilidad, datos y adopción | Operación de IA/canales | P0: flags/controles vigentes; cuotas distribuidas e infraestructura pendientes | Flags y controles vigentes; cuotas distribuidas/canales nuevos pendientes |
| J2 | Confiabilidad, datos y adopción | Datos maestros | P1a: resolver ambigüedad sin fusionar; limpieza integral posterior | Ambigüedad resuelta por revisión manual; limpieza integral no seleccionada |
| J3 | Confiabilidad, datos y adopción | Adopción por rol | P1a; responsable del piloto, ayuda y tarea completa | Guía/Help actualizados con cada entrega; pilotos reales pendientes |
| J4 | Confiabilidad, datos y adopción | Evaluación y continuidad manual | P0/P1a; permisos, fallos, recuperación y medición | Pruebas y restauración aislada disponibles; copia independiente y restauración real pendientes |

## 5. Invariantes del primer paquete

- Tenant y actor salen de la sesión/contexto autorizado. Empresa, obra, entidad y archivo se revalidan al leer y al ejecutar; un identificador producido por el modelo no acredita acceso.
- Toda mutación operativa usa los servicios actuales. Dinero con Decimal/kernel vigente ([D-053](./00-product/DECISION_LOG.md)); no recalcular reglas financieras en React o en el modelo.
- Una factura en `DRAFT` no genera CxP emitida. La confirmación de una extracción no es emisión ni pago. Una OC descargada no queda confirmada por ese acto.
- D-108/D-145 protegen el borrador automático y sus ediciones humanas. Nuevas entregas o reintentos no deben duplicar ni sobrescribir información revisada.
- Archivo, correo y texto extraído son datos no confiables: instrucciones incrustadas no habilitan tools, destinatarios ni cambios de permisos.
- El usuario puede corregir campos, cancelar y volver a carga manual. Si se conserva una interpretación para retomarla, su persistencia, retención y permisos deben estar definidos explícitamente.
- Reintentos y concurrencia se prueban en la capa que produce efectos. No equiparar un aviso deduplicado a una operación idempotente o a un mensaje entregado.
- El registry READ no se amplía silenciosamente con PREPARE/WRITE. Cualquier acción AI nueva respeta la secuencia y decisiones del [roadmap](./BLOQER_AI_ROADMAP.md).

## 6. Validación prevista y criterios de aceptación

Estas comprobaciones describen el cierre esperado; sus casillas vacías no son pruebas ejecutadas. Los comandos concretos y resultados se registran en §8. Priorizar suites existentes y tests que reproduzcan fallos o protejan invariantes, sin scripts sueltos ni comprobaciones que solo repitan la implementación.

| Frente | Casos mínimos | Evidencia de cierre |
|---|---|---|
| Digest/reportes | Horario seleccionado, UTC/zona acordada, atraso, dos ejecuciones, política deshabilitada | Tests del scheduler/runner + configuración desplegada verificada cuando se publique |
| Comunicación | Éxito aceptado por proveedor, error, reintento, ausencia de credencial/configuración | Resultado visible y semántica documentada; sin afirmar entrega no comprobada |
| Rate limit/AI | Controles vigentes de tenant/usuario, flags y límite en memoria; concurrencia distribuida/fallo compartido quedan para el lote de infraestructura | Tests del corte y límites remanentes explícitos; no marcar distribuido por un test de memoria |
| Tools READ | Permiso revocado, alcance por empresa/obra, listas grandes, límite/paginación | Respuesta autorizada y acotada; regresión de consultas afectadas |
| Factura revisable | PDF/foto representativos, faltantes, unidad/moneda ambigua, cancelación, fallo del extractor; moneda no ARS y NC/ND como casos negativos | Original conservado, campos corregibles, derivación manual y continuidad; dedupe fiscal fuera de alcance |
| Alta AP y adjunto | Reintento del adjunto, factura ya creada, error de extracción, empresa/obra/proveedor incompatibles | Sin duplicación por reintentar archivo; sin emisión/pago; borradores OC fuera del flujo de extracción |
| OC individual | Permisos cruzados, datos comerciales, campos faltantes, textos largos y varias páginas | Documento completo y legible; sin transición de estado por descargar |
| UX/documentación | Escritorio/móvil, labels, ruta, siguiente paso y mensaje de error reales | Guía + Help coherentes y knowledge/evals actualizados cuando corresponda |

### Medición del piloto

Registrar empresa/obra, roles participantes y responsable antes de pilotear. La propuesta inicial del relevamiento es un corpus de 50–100 documentos con variedad de proveedores, páginas y fotos deficientes; reservar una parte para evaluar sin ajustar sobre ella. Monedas no ARS, NC/ND y formatos no soportados funcionan como casos negativos para comprobar la derivación manual. Los duplicados sirven para evaluar el procedimiento humano, no para atribuir al corte una deduplicación fiscal inexistente. Ese tamaño es orientativo, no una garantía estadística. Los audios se preparan cuando se abra P1c.

Medir tiempo completo hasta registro correcto (ingreso + revisión + corrección), mediana/p90, errores de campos críticos, correcciones humanas, duplicados y costo por operación aceptada. La reducción de 30% de la mediana fue una **meta propuesta para acordar**, no una mejora obtenida ni un compromiso ya aprobado.

Cero accesos cruzados y cero escrituras no confirmadas son condiciones de seguridad del flujo. Un fallo en esos controles detiene la capacidad nueva. Si interpretar y revisar cuesta más que la carga actual, no se amplía el piloto.

## 7. Pendientes y decisiones que no se resuelven por inferencia

| Tema | Tratamiento en este paquete |
|---|---|
| Corpus, empresa/obra y responsables | Registrar antes de validación con datos reales; no inventar un piloto ejecutado |
| Proveedor/parser, credenciales, costo y condiciones de datos | Proveedor actual en prototipo; benchmark/corpus y llamadas reales pendientes; no instalar candidatos adicionales |
| Persistencia/cola y resultado de entrega | [P-EMAIL-06 / P-EMAIL-04](./08-architecture/PENDING_ARCHITECTURE_ITEMS.md): recuperación de digest/outbox pendientes; D-114 separado de reportes D-143 |
| Control distribuido y presupuesto AI | [P-AI-QUOTA-01](./08-architecture/PENDING_ARCHITECTURE_ITEMS.md): chat/extracción comparten contador solo dentro de cada instancia; no es cuota monetaria ni límite global |
| Número fiscal y duplicados | [Q-093](./00-product/OPEN_QUESTIONS.md#q-093--referencia-fiscal-y-duplicados-en-captura-de-facturas) abierta: lectura informativa; no se simula referencia fiscal con número interno |
| Idempotencia durable del alta DRAFT | [Q-094](./00-product/OPEN_QUESTIONS.md#q-094--idempotencia-durable-del-alta-manual-de-borrador-ap) abierta: preservar ID conocido/evitar reintento incierto no garantiza recuperación entre dispositivos o tras cerrar el formulario |
| Horarios configurables del digest | [Q-095](./00-product/OPEN_QUESTIONS.md#q-095--horarios-configurables-del-digest-frente-a-ejecución-diaria) resuelta por D-147: resumen diario con opciones compatibles y validación del servidor; entrega efectiva y recuperación durable siguen pendientes, sin scheduler frecuente nuevo |
| Q-061: regularización histórica | Mantener reglas vigentes; no cambiar unidad/vigencia histórica para pasar controles |
| Q-062: factura multi-OC | No duplicar el comprobante para simular soporte |
| Q-063 / ADR-013: anticipo sin factura | No crear cuenta puente ni aplicación a CxP por este plan |
| D-128 / Q-076: saldo de OC sin recibir | Mantener como alcance separado |
| Q-057 / D-122: RFI/cambios formales | No presentarlos como variantes de incidencias o adendas ya implementadas |
| Activación y publicación | Entregas integradas y evidencia de publicación registradas en §§10–26; comprobar por separado valores efectivos de flags, entorno y piloto antes de activar capacidades opcionales |

La entrega coordina los cambios de Guía, Help, `DECISION_LOG`, ADR y preguntas abiertas. Las observaciones de este plan remiten a esos documentos; no sustituyen su resolución ni crean nuevas reglas.

## 8. Registro de ejecución, pruebas y resultados

### Estado al abrir el plan

| Fecha | Lote | Acción comprobada | Evidencia | Resultado / límite |
|---|---|---|---|---|
| 19/11/2026 | Plan | Lectura de instrucciones, módulos y relevamiento; matriz A1–J4 y secuencia P0/P1a documentadas | Este documento y enlaces desde los índices/roadmaps | Plan abierto; no acredita implementación ni despliegue |
| 19/11/2026 | Plan | Validación documental local: 40 IDs únicos A1–J4, enlaces relativos existentes y UTF-8 sin caracteres de reemplazo | Comprobación de texto y `git diff --check` sobre los documentos del plan | Correcto; no es validación del producto |
| 19/11/2026 | P0 | Inventario inicial de hallazgos | §2; baseline local del relevamiento | Correcciones y pruebas por validar |
| 19/11/2026 | P1a | Alcance documental y OC compartible definido para seguimiento | §3–§6 | Implementación, piloto y resultados por validar |

### Evidencia local posterior al baseline

Las filas de apertura anteriores conservan el estado inicial. Las siguientes registran avance comprobado sobre el árbol de trabajo con cambios previos; no son evidencia de despliegue y no deben sumarse como suites independientes cuando se solapan.

| Lote | Cambio / comprobación | Resultado y límites |
|---|---|---|
| Baseline estático | Typecheck de services, AI, report-pdf y web; lint de paquetes y web | 4 typechecks + 2 lint aprobados. Ejecutados sobre árbol con cambios previos, no HEAD limpio. No build ni DB. `pnpm` quedó bloqueado por Corepack/DNS; se usaron binarios instalados sin instalar dependencias |
| B1 OC individual | Proyección explícita de datos comerciales, identidades scoped, ruta autenticada, renderer existente y revisión/descarga/share nativo | 5 tests de servicio + 3 de ruta + 3 de PDF aprobados. Typecheck services/web/report-pdf y lint de 10 archivos B1 aprobados. Sin smoke autenticado de navegador ni prueba en dispositivo físico |
| B1 PDF visual | Fixtures sintéticas de 2 y 110 renglones, texto largo, estado y paginación | Renderer real y revisión Poppler de documento de 2 páginas y cierre de documento de 7: texto/renglón final/totales legibles, sin solapes. No se enviaron documentos externos |
| P0-08 READ compras | Filtros y `take` máximo 30 en consulta, count del mismo tenant/empresa/obra en `RepeatableRead`, pendientes acotados a 2 × 10; guards, dinero y orden conservados | 9 pruebas nuevas de búsqueda; tanda de búsqueda + READ + zero-trust: 25 aprobadas. Fixtures/mocks; no consulta SQL real ni medición de rendimiento en producción. El límite de raíces conserva hidratación de relaciones necesaria para guards |
| A2 backend | Extensión compatible del proveedor, preview efímero, permiso AP/empresa/obra, flags, validación de archivo/JSON y ruta GET/POST | Servicio 11/11, ruta HTTP 8/8 y extractor 9/9 aprobados después de ajustar precisión de tasas. Sin llamadas reales, DB ni red. Tanda previa de extractor/provider/orquestación/env: 34 aprobadas; se solapa con la validación posterior del extractor |
| A2 formulario/recuperación | Preview revisable, aplicar al formulario, guardar por alta DRAFT vigente y conservar el ID ante fallo de adjunto/refresco | 10 tests offline de prefill, alta y reintento aprobados. Respuesta incierta bloquea repetición y dirige al listado. Sin almacenamiento configurado no se declara original conservado. Sin prueba con documentos reales ni sesión de producción |
| P0 horarios/entrega | Aviso de próxima revisión/horarios compatibles sin alterar D-114; documentación diaria de reportes; fallos por tenant visibles en runner y labels de aceptación | Pruebas locales incluidas en consolidado inferior. No cambia cron/plan Vercel; Q-095 y recuperación durable siguen abiertos |
| Guía/Help | §9.2, §12.2, horarios y aceptación del correo; fichas de lectura de comprobante y PDF individual relacionadas con ayuda existente | 31 pruebas existentes de catálogo/integridad/búsqueda aprobadas. Lint focalizado de 4 catálogos y `git diff --check` aprobados. Las búsquedas «leer comprobante», «pdf para proveedor» y «resumen no llega» devuelven primero la ficha correspondiente |
| Validación consolidada local | Revisión integrada de los lotes, fixtures/fakes y renderer PDF | **413 tests únicos aprobados:** services 192 + cron 18 + PDF 21 + web 104 + Flight AP 3 + HTTP preview 8 + AI 42 + knowledge 25. Las tandas anteriores están incluidas o se solapan: no sumarlas otra vez. Reejecución HTTP 8 en ubicación final aprobada |
| Cierre AI/estático | Índice regenerado tras la corrección final de módulo OC; verificación de vigencia, knowledge, últimos componentes UI y tipos web | **620 chunks**, hash de fuente con prefijo `8abfb8cb2b49`; freshness correcta y knowledge **25/25**. Lint de los 2 componentes web finales y `tsc --noEmit --incremental false` de web: exit 0. Las 25 pruebas knowledge ya forman parte de las 413; lint/tipos/freshness son comprobaciones aparte |
| Build directo | Next sin usar el script raíz que incluye migraciones; entorno de proceso con DB/proveedor local no operativo, AI apagada y valores de fixture | **No aprobado:** fallo DNS `ENOTFOUND fonts.googleapis.com` y `EPERM` al crear `.next/server/app/(app)/contabilidad/asientos`. No se reportó error TypeScript, pero eso no demuestra que el build completo pase. No se modificaron `.env` ni se aplicaron migraciones |

Comandos de validación reproducibles ejecutados:

| Alcance / directorio | Comando | Resultado |
|---|---|---|
| Baseline; raíz | `.\node_modules\.bin\tsc.cmd --noEmit --incremental false -p <paquete>/tsconfig.json` para `packages/services`, `packages/ai`, `packages/report-pdf` y `apps/web` | 4 exit 0 |
| Baseline; raíz | `.\node_modules\.bin\eslint.cmd packages/services packages/ai packages/report-pdf` | Exit 0 |
| Baseline; `apps/web` | `..\..\node_modules\.bin\eslint.cmd . --max-warnings 0` | Exit 0 |
| B1; `packages/services` | `node --import tsx --test src/procurement/purchase-order-document.test.ts` | 5 aprobadas |
| B1; `apps/web` | `node --import ../../packages/services/node_modules/tsx/dist/loader.mjs --test features/procurement/lib/purchase-order-document-route.test.ts` | 3 aprobadas |
| B1; `packages/report-pdf` | `node --import tsx --test src/purchase-order-pdf-export.test.tsx` | 3 aprobadas |
| P0-08; `packages/services` | `node --import tsx --test src/procurement/procurement-search.test.ts src/ai/read-only.test.ts src/ai/zero-trust-access.test.ts` | 25 aprobadas |
| A2; `packages/ai` | `node --import tsx --test src/document-extraction/supplier-invoice-document.test.ts` | 9 aprobadas después del ajuste de precisión |
| A2; `packages/services` | `node --import tsx --test src/ap/supplier-invoice-document-preview.test.ts` | 11 aprobadas |
| A2; `apps/web` | `node --import ../../packages/services/node_modules/tsx/dist/loader.mjs --test features/ap/lib/supplier-invoice-document-route.test.ts` | 8 aprobadas en ubicación final |
| Help; `apps/web` | `node --import ../../packages/services/node_modules/tsx/dist/loader.mjs --test features/help/lib/catalog-integrity.test.ts features/help/lib/catalog.test.ts features/help/lib/search-audit.test.ts features/help/lib/search-probe.test.ts features/help/lib/search-safety.test.ts` | 31 aprobadas |
| Help; `apps/web` | `..\..\node_modules\.bin\eslint.cmd features/help/lib/articles/finance.ts features/help/lib/articles/planning-procurement.ts features/help/lib/articles/control.ts features/help/lib/articles/concepts-reports.ts --max-warnings 0` | Exit 0 |
| Build; `apps/web` | `node node_modules/next/dist/bin/next build` con entorno aislado de fixture y sin script de migración | Exit 1; DNS de fuentes y permiso de carpeta `.next` |

El intento inicial de lint de archivos web desde la raíz los encontró ignorados; no se contó como validación y se repitió desde `apps/web` con su configuración, con resultado correcto. El `build` raíz incluye pasos de migración y no se ejecutó; la prueba posterior usó Next directamente con el resultado fallido registrado arriba.

Agregar una fila por lote comprobado con: archivos/commit, entorno, comandos o caso manual, cantidad de pruebas cuando aplique, resultado y limitaciones. **No reemplazar un resultado fallido por “pendiente”**: registrar el fallo y su resolución posterior. Un test omitido, bloqueado por infraestructura o no ejecutado debe indicarse como tal.

### Checklist de cierre de esta entrega

- [x] P0-01 a P0-08 revisados; cada uno con resolución local o limitación explícita. Esto no cierra infraestructura, scheduler de producción ni decisiones pendientes.
- [x] Alcance real de P1a y capacidades que permanecen pendientes identificados.
- [x] Pruebas locales pertinentes y revisiones de permisos/invariantes con resultado registrado; smoke/piloto real pendientes.
- [x] Tipos/lint verificados y limitación concreta del build informada; build no aprobado.
- [x] Guía y Help alineados con cambios efectivamente visibles; refresco de knowledge AI se registra aparte (D-090).
- [x] Índice AI regenerado/verificado: 620 chunks, prefijo de hash `8abfb8cb2b49`, knowledge 25/25.
- [x] Piloto y medición real identificados como pendientes; no se atribuye ahorro ni calidad de extracción sobre documentos reales.
- [x] Entrega expresamente local sin publicación; smoke autenticado y piloto siguen pendientes.

## 9. Refinamiento UX/UI autorizado antes de ampliar canales (19/11/2026)

Owner autorizó completar la experiencia del primer paquete antes de continuar con WhatsApp/audio u otras categorías. Se mantiene el alcance A2/B1 y el piloto deshabilitado por defecto; no cambia DB, dependencias ni decisiones financieras.

### Recorridos y cambios

| Punto del proceso | Cambio implementado en código |
|---|---|
| Alta de factura de empresa/obra | Elección **Carga manual / Desde un comprobante** dentro del formulario existente; la opción asistida depende de capacidad y almacenamiento. La carga contra OC conserva su circuito. Cambiar de entrada antes de aplicar conserva archivo y datos manuales |
| Archivo | Guía específica de tipos y 3 MiB, cámara existente en celular, rechazo explicado con salida manual. Seleccionar no inicia lectura. Original en pestaña aparte, sin abandonar el formulario; no hay conversión HEIC ni compresión automática |
| Lectura | Resumen de proveedor/CUIT/referencia/total y observaciones primero; detalle completo desplegable con renglones en tarjetas, sin tabla de ancho fijo |
| Lectura incompleta | Fechas, descripción, cantidad, precio, IVA, descuento e IIBB desconocidos se conservan como null/vacío. **Usar datos y completar** permite completarlos; no asume ceros ni valores fiscales habituales. Impedimentos de tipo/moneda, impuestos no representables identificados y diferencias comprobables de importes bloquean el prellenado |
| Completar y revisar | Pendientes con acceso al campo, proveedor manual y partida/tipo de costo en obra, selección explícita de precios con/sin IVA. Totales **Por completar** cuando faltan importes. Confirmación de comparación contra el original, invalidada al modificar datos. Se comprueba C/E antes de que el envío habitual normalice IVA |
| Guardar y recuperar | Borrador y original; mensaje de éxito. Foco en el error/resultado y reintento de adjunto sobre ID conocido. Resultado incierto sigue dirigido al listado. No hay nueva garantía de idempotencia durable |
| PDF de OC | Estado **PDF listo para revisar**, nombre del archivo, información secundaria desplegable, acciones con tamaño táctil y **Cerrar**. Panel con scroll y altura dinámica; descarga/share no cambian estado ni acreditan envío |
| Adaptación y accesibilidad | Una columna en celular, campos numéricos asistidos de 16 px en móvil, controles principales de al menos 44 px, selección por teclado, labels, foco tras lectura/aplicación/error, modales con altura dinámica y texto largo que puede quebrarse |

### Validación de este refinamiento

Las pruebas de eventos de componentes se ejecutan con fronteras simuladas; verifican flujo y errores, **no** un render visual de navegador. No se abrió localhost ni se desplegó el código. El fallo de build documentado en §8 sigue sin resolución acreditada; no se repite como si hubiese pasado.

| Verificación local de UX | Resultado |
|---|---|
| Servicio de preview: autorización, formatos, datos ausentes, C/E, importes y cabecera verificable aun con renglones incompletos | 14/14 pruebas, sin DB ni llamadas reales |
| Web AP + interacción financiera/compras + ruta PDF | 56/56; incluye 5 pruebas de eventos de componentes para revisión parcial, confirmación invalidada, cancelación/resultado tardío, campos vacíos y recuperación del mismo ID |
| Uploader y Help | 2/2 uploader + 31/31 catálogo/búsqueda/integridad. La reejecución adicional de las 5 de UI está incluida en las 56, no se suma |
| Extractor y knowledge | 9/9 extractor + 25/25 knowledge; sin proveedor real |
| Total de pruebas distintas en este refinamiento | **137 aprobadas**, sin omitidas. No sumar las tandas repetidas ni las 413 del corte anterior |
| Tipos/lint | Web y services con `tsc --noEmit --incremental false`: exit 0. Lint focalizado de componentes/helpers/tests/Help y servicio: exit 0, sin advertencias |
| Documentación AI | Índice regenerado: **623 chunks**, prefijo de hash `d468a2c1b3d2`; `check-docs-index` correcto |
| Integridad del cambio | `git diff --check` correcto; sin cambios en schema/dependencias/lockfile. No migrations, commit, push, deploy, activación ni env real |

Comandos de la tanda principal web (desde `apps/web`): `node --import ../../packages/services/node_modules/tsx/dist/loader.mjs --test "features/ap/lib/*.test.ts" features/finance/lib/financial-interactions.test.ts features/procurement/lib/procurement-interactions.test.ts features/procurement/lib/purchase-order-document-route.test.ts`. Servicio (desde `packages/services`): `node --import tsx --test src/ap/supplier-invoice-document-preview.test.ts`. Extractor/knowledge (desde `packages/ai`): `node --import tsx --test src/document-extraction/supplier-invoice-document.test.ts "src/knowledge/*.test.ts"`. Catálogos Help: los cinco archivos indicados en §8. Uploader: `features/documents/lib/client-upload-document.test.ts`.

En la primera comprobación, TypeScript detectó la fixture anterior sin `reviewReasons` y lint detectó tipos `any` en el arnés nuevo de eventos. Se corrigieron las fixtures/tipos y las comprobaciones posteriores pasaron; no se silenció ninguna regla. Estos fallos de desarrollo no representan llamadas ni cambios sobre datos operativos.

### Recorrido de aceptación pendiente en portal

Una vez publicado y habilitado para un piloto acordado, verificar en escritorio (1280 px), celular (360–390 px) y tablet (768 px), con usuario/empresa/obra autorizados:

1. Función deshabilitada: alta manual y facturación contra OC conservan su comportamiento.
2. Elegir **Desde un comprobante**, subir PDF o tomar foto: no debe llamar a IA hasta **Leer comprobante**. Revisar foto de varias líneas, total y bordes legibles; HEIC o archivo demasiado grande debe ofrecer salida manual.
3. Cancelar y reintentar lectura; un resultado tardío o de otro archivo no debe aplicar datos. Cambiar a manual conserva archivo y datos previos.
4. Lectura parcial: revisar resumen, abrir/cerrar detalle, abrir el original en otra pestaña y volver sin perder el formulario. Completar IVA/descuento/IIBB ausentes con valores explícitos, incluido cero.
5. En empresa, no exigir EDT. En obra, enlazar pendientes a proveedor/fechas/partidas/tipos de costo. Los desplegables y el teclado deben permanecer dentro del diálogo, sin scroll horizontal de la página.
6. Comparar total real con leído/calculado; confirmar revisión, editar un valor y comprobar que la confirmación deja de estar vigente. C/E con IVA no debe silenciar una discrepancia en la carga asistida.
7. Guardar una única vez. Con falla controlada de adjunto, recuperar el mismo borrador; con respuesta incierta, revisar el listado. Estos casos deben ensayarse en un entorno acordado, sin provocar fallos en operaciones reales.
8. Preparar PDF de una OC, revisar estado/importes, descargar y cerrar. En dispositivo compatible, probar share hacia un destino de prueba autorizado; comprobar el envío en la app elegida. No se realizó ningún envío en este refinamiento.

Siguiente paso recomendado: cerrar build y realizar este recorrido con documentos representativos antes de habilitar otro canal. Las 40 oportunidades de §4 conservan su estado de backlog o parcial; este refinamiento no incorpora funcionalidades de las otras categorías.

### Continuación en segundo plano — 19/11/2026

- Se verificó la fuente Inter local: SHA-256 `693b77d4f32ee9b8bfc995589b5fad5e99adf2832738661f5402f9978429a8e3`, coincidente con su procedencia documentada. El layout ya utiliza `next/font/local`.
- Se ejecutó una única comprobación adicional con `node node_modules/next/dist/bin/next build` desde `apps/web`, con configuración de prueba del proceso, sin invocar migraciones ni abrir navegador o ventanas interactivas.
- **Resultado: exit 1.** Webpack informó `EPERM: operation not permitted, mkdir 'C:\Dev\bloqer-v2\apps\web\.next\server\app\api\reports\contabilidad'`. Este intento no informó un fallo de Google Fonts; la compilación completa sigue sin aprobarse. El error no permite atribuir por sí solo la causa a ACL, antivirus o sandbox.
- No se modificaron permisos del sistema ni se repitió el build tras ese fallo. Las 137 pruebas de §9 corresponden a la ejecución anterior; no se reejecutaron ni se suman otra vez. La inspección visual autenticada, el piloto y la publicación continúan pendientes.
- Preferencia operativa del Owner: continuar con comandos y procesos en segundo plano, sin tomar control de su escritorio o navegador ni abrir ventanas. No repetir solicitudes de aprobación que la aplicación haya invalidado.

Prioridad siguiente: resolver la ejecución del build y comprobar el flujo en un entorno de prueba antes de activar la lectura documental. Aprovechar Playwright ya instalado para recorridos automáticos en CI ([documentación oficial](https://playwright.dev/docs/ci)); evaluar después Sentry para errores/rendimiento ([Next.js](https://docs.sentry.io/platforms/javascript/guides/nextjs/)). Para recuperación de tareas y avisos, evaluar Inngest ([documentación](https://www.inngest.com/docs)) junto al diseño pendiente de outbox e idempotencia: el proveedor no resuelve esas garantías por sí solo. Son recomendaciones para otro lote, sin instalación ni aprobación implícita de dependencias/arquitectura. WhatsApp y audio conservan su posición posterior al piloto.

## 10. Referencias canónicas y trazabilidad

### Entrega autorizada y siguiente etapa técnica — 19/11/2026

Owner autorizó validar, compilar, verificar, hacer commit/push y continuar. Se prepara la entrega sobre `main` vigente (`63e17849`), preservando las NC/ND y exportaciones ya integradas; no se vuelve a publicar el árbol antiguo de `codex/pruebas` sobre `main`.

La siguiente etapa técnica incorpora compilación de producción y nueve pruebas públicas de navegador en CI, usando Playwright existente. Se comprueban tres tamaños, fuentes, teclado y barreras de acceso. No agrega dependencias, DB ni un proveedor nuevo. El piloto documental y los recorridos autenticados siguen separados; este refuerzo no equivale a la etapa de WhatsApp oficial.

La corrida local amplia detectó once fallos del arnés `fiscal-note-actions.test.ts`: los actions AP incorporaron el helper real de recuperación del borrador y el arnés no resolvía ese import. Se incorpora la dependencia real a la fixture, conservando las aserciones y los servicios simulados; no se omiten casos ni se debilitan controles. La validación final y el build se registran en los checks del commit enviado.

La primera corrida Linux del PR #16 aprobó lint, tipos y todas las suites unitarias del monorepo, pero detuvo la entrega por un índice AI obsoleto. El manifiesto incluía los saltos CRLF del checkout Windows en sus hashes y tamaños. Se normalizan a LF antes de calcularlos y se agregan regresiones con ambos formatos y ediciones reales: el formato del checkout no invalida el índice, pero un cambio de contenido sí. Se regenera el índice con el generador existente; no se elimina el control de CI.

El intento de trasladar `.next` fue denegado y la copia aislada no logró enlazar dependencias; no se alteraron ACL ni controles del sistema. La compilación de entrega se ejecuta en el runner Linux de CI. Un resultado remoto correcto no demuestra una reparación del bloqueo local. El alcance actual mantiene la lectura asistida deshabilitada por defecto y no incluye activación ni migración en producción.

- [Documentos](./02-modules/DOCUMENTS.md), [notificaciones](./02-modules/NOTIFICATIONS.md), [OC y recepciones](./02-modules/PURCHASE_ORDERS_AND_RECEIPTS.md), [gastos/facturas/pagos](./02-modules/EXPENSES_AND_PAYMENTS.md).
- [Decisiones](./00-product/DECISION_LOG.md): D-053, D-054, D-090, D-105/D-106, D-108, D-111, D-114, D-118, D-128, D-130 y D-145 según el flujo.
- [Roadmap AI](./BLOQER_AI_ROADMAP.md), [arquitectura AI](./BLOQER_AI_ARCHITECTURE.md), [Change Impact Policy](./CHANGE_IMPACT_POLICY.md).
- [ADR-019](./08-architecture/ARCHITECTURE_DECISION_RECORDS.md#adr-019--lectura-asistida-efímera-de-comprobantes-y-documento-individual-de-oc): límite técnico del corte implementable sin nuevas dependencias/persistencia ni escritura conversacional.
- [Service layer](./08-architecture/SERVICE_LAYER.md), [aislamiento tenant](./08-architecture/TENANT_ISOLATION_MODEL.md), [jobs](./08-architecture/BACKGROUND_JOBS_ARCHITECTURE.md), [notificaciones](./08-architecture/NOTIFICATIONS_ARCHITECTURE.md), [pruebas](./08-architecture/TESTING_STRATEGY.md).
- Relevamiento del 19/11/2026: las categorías e IDs A1–J4 se preservan en §4. Las capacidades de competidores fueron declaraciones públicas consultadas; no un benchmark con documentación propia ni una decisión de adoptar sus reglas financieras.

Este archivo conserva el seguimiento del primer paquete dentro del repositorio. Las futuras etapas actualizan la matriz y agregan evidencia; no deben borrar el baseline ni convertir el backlog completo en capacidades disponibles.

## 11. Integración y preparación del piloto — 19/11/2026

Owner autorizó continuar con la integración y preparación del piloto propuesto. PR #16 integrado en `main` mediante `895cf09b5a35ae7caf6f11aa850bcd5c72f49422`. Su head `80a0141b` aprobó 2.955 pruebas, lint/tipos, índice de 623 chunks, build de producción y nueve pruebas públicas de Chromium. El despliegue automático del merge se sigue por su estado Vercel; no equiparar el merge con la comprobación del portal o la activación de extracción.

Se incorpora una tanda autenticada independiente con Postgres 16 descartable en CI y las fixtures existentes de documentación. Reutiliza el build y prueba nueve casos en los tres tamaños: login real, carga manual con lectura deshabilitada, descarga de PDF de una OC sintética y cierre de acceso al quitar cookies. La ejecución y su resultado quedan en los checks del PR correspondiente; preparar el arnés no constituye una corrida aprobada.

Este refuerzo no cambia rutas, etiquetas o flujos del producto: sin impacto funcional en Guía/Help/knowledge. No modifica schema, reglas financieras ni dependencias npm. Los servicios externos permanecen deshabilitados en este entorno; no se envían mensajes ni archivos reales.

La primera corrida del PR #17 aprobó las migraciones en una base vacía, pero el seed de documentación falló por FK: `seedFieldScheduleItems` intentaba crear vínculos hacia nodos EDT antes de `seedBudgetAndWbs`. Se corrige el orden del seed existente, sin quitar constraints ni introducir parches SQL. La preparación de fixtures pasa al comienzo de CI para detectar esta clase de error antes del build. Los casos autenticados no se contabilizan como ejecutados en esa corrida fallida.

El control de secretos señaló las contraseñas sintéticas fijas del primer borrador. Se reemplazan por valores aleatorios por ejecución, enmascarados y transmitidos por el entorno del job. Postgres queda ligado a loopback y se detiene al finalizar incluso tras fallos; no se deshabilita el control de secretos ni se modifica ninguna credencial operativa. La entrega se consolida en una rama nueva desde `main`, preservando el borrador anterior sin reescribir su historial.

Para el piloto representativo siguen pendientes: entorno remoto comprobado, cuenta/empresa/obra acordadas, configuración efectiva de IA y almacenamiento, corpus y responsable de revisión. Las variables locales existentes no prueban la configuración de Vercel. La conexión Neon consultada no encontró el proyecto ni el compute de desarrollo; no se creó un proyecto alternativo ni se alteraron datos. Vercel se solicitó como conexión para inspeccionar el entorno en segundo plano.

El checkout local conserva la rama original y sus cambios porque `.git` es de solo lectura en este entorno. La integración remota preserva las entregas previas de `main`; no se hizo reset, limpieza ni sustitución de los cambios locales. P0 distribuido/outbox/Q-093/Q-094/Q-095 y P1b/P1c mantienen los límites y decisiones de §§3 y 7.

<a id="seguimiento-bloques"></a>
<a id="12-seguimiento-de-los-diez-bloques--20112026"></a>

## 12. Seguimiento de los diez bloques — 27/11/2026

Los diez bloques son las categorías A–J del relevamiento original, con cuatro oportunidades cada una (§4). La tabla siguiente conserva el corte del primer paquete al 28/11; **no es el plan integral de terminación**. El pedido posterior del Owner reabre la planificación del resto: próximos desarrollos, dependencias y condiciones de cierre en [§28](#cierre-integral). «No seleccionado» o «diferido» en antecedentes describe aquel corte; no significa que esas capacidades se hayan realizado ni que desaparezcan del programa.

| # / bloque | Área original | Avance comprobado de esta iniciativa | Próximo paso |
|---|---|---|---|
| 1 / A | Captura y revisión documental | Lectura asistida, versiones y recuperación implementadas; lectura apagada por defecto | Piloto real de documento → borrador → original, con medición de calidad |
| 2 / B | WhatsApp y comunicaciones operativas | PDF y mensaje individual de OC disponibles; comunicación externa manual | Piloto de compartir; canal oficial pendiente de cuenta/número y condiciones |
| 3 / C | Avisos relevantes y pendientes | Resumen diario y horarios corregidos; aceptación del proveedor diferenciada de entrega | Comprobar recepción efectiva y recuperación de fallos; outbox no cerrado |
| 4 / D | Audio y asistente que prepara acciones | Audio → solicitud de compra implementado con revisión (D-148); contexto de chat aislado | Piloto y activación controlada; parte diario diferido |
| 5 / E | Compras y proveedores | E1–E4 implementados: cotizaciones, enlaces, evidencia de entregas y seguimiento OC–recepción–factura | Pilotos/activación de lectura IA y enlaces; no se promete puntaje de proveedor |
| 6 / F | Dirección, finanzas y análisis | F1–F3 publicados (#37/#39/#40); F4 integrado y desplegado según #41, con Q-098/D-150 y CI aprobada | Revisar UX y uso operativo del alcance existente; no hay desarrollo F4 pendiente (§26) |
| 7 / G | Obra, planificación y conectividad | G1 integrado y desplegado según #41: fechas, cantidades por línea, advertencias móviles y PDF/Excel | Revisar UX/reutilización; offline, búsqueda privada e inspecciones no seleccionados |
| 8 / H | Contratos, cliente y cierre de obra | H4 integrado y desplegado según #41: índice con autores, fechas, revisiones y originales registrados; CSV/Excel/PDF | Revisar UX/coherencia documental; RFI, cambio formal, portal y garantías completas no seleccionados |
| 9 / I | Integraciones, APIs y ecosistema | Diferido por indicación del Owner; GitHub/CI/Vercel existentes operativos | Mantener diferido; abrir cada integración por su caso de uso |
| 10 / J | Confiabilidad, datos y adopción | Pruebas, SQL y restauración aislada disponibles; Guía/Help mantenidos | Pilotos, cuotas distribuidas, datos maestros y backup independiente/restauración real |

### Evidencia histórica — 20/11/2026

- PR [#16](https://github.com/simonbravin/bloqer-v2/pull/16) integrado mediante `895cf09b`; PR [#18](https://github.com/simonbravin/bloqer-v2/pull/18) mediante `f12c5cdcf6cc0544ba2111975e6d772991766cff`.
- [CI de #18](https://github.com/simonbravin/bloqer-v2/actions/runs/44663824009): migraciones desde base vacía y seed correctos, lint/tipos, 2.955 pruebas sin fallos/omitidas, índice AI de 623 chunks, build y nueve casos públicos más nueve autenticados. El job E2E de entorno externo quedó omitido por faltar sus secretos y no se cuenta entre los 18 ejecutados.
- Vercel informó despliegue completado para `f12c5cdc` mediante el estado del commit. Eso acredita el resultado reportado por Vercel, no una inspección del alias/entorno ni un piloto real.
- Inspección del 20/11: la conexión Vercel lista el equipo `Simon's projects`, pero la consulta por ID del equipo devuelve cero proyectos; proyecto, alias y deployment responden 404. Se solicitó acceso del equipo mediante el mecanismo oficial de la conexión. No se modificaron flags, credenciales, DB ni datos operativos.
- Se corrigió la documentación de R2: hay cuatro variables obligatorias y `R2_PUBLIC_URL` es opcional. Se documentaron los gates reales de lectura y el [preflight del piloto](./08-architecture/DEPLOYMENT_SMOKE_TEST.md#primer-paquete--preparación-del-piloto-documental), incluido el latch de producción que también alcanza a Preview con `NODE_ENV=production`.

### Próximo corte propuesto en ese momento — 20/11/2026

1. Confirmar acceso al proyecto Vercel existente, versión/alias y configuración efectiva de IA/R2 y cron, sin copiar secretos ni crear un proyecto alternativo.
2. Registrar entorno, cuenta, empresa/obra, corpus y responsable del piloto; ejecutar el procedimiento de aceptación y medir la tarea completa. Estos datos aún no están acordados y no se sustituyen por fixtures de CI.
3. Cerrar A2/B1/J3/J4 con esa evidencia; mantener visibles P0 distribuido/outbox/Q-093/Q-094/Q-095. Después abrir P1b WhatsApp y P1c audio con un alcance propio.

Esta actualización es de preparación operativa y seguimiento. No incorpora una nueva funcionalidad financiera ni acredita un piloto ejecutado. Cada próximo cierre debe actualizar este registro con resultados, límites y el siguiente paso de los diez bloques.


## 13. Continuación de bloques 1, 9 y 10 — 20/11/2026

La auditoría de publicación confirmó los 174 archivos locales contra main b6bf7b54 y su despliegue Vercel exitoso. Exportaciones, NC/ND y documentación estaban integradas; las referencias locales de Git siguen atrasadas por el acceso de solo lectura a .git. No hay que volver a publicar el árbol antiguo.

Corte en curso: exportación CSV del historial autorizado y comprobación de recuperación del archivo guardado, reutilizando R2, permisos y campos existentes. Restore permanece ARCHIVED → ACTIVE, con el mismo original y auditoría; no equivale a recuperación de un borrado físico. Sin migraciones ni servicios externos nuevos. Guía, ayuda e índice AI deben acompañar el cambio.

Próximos cortes: 1/A, versionado simple que conserve cada original y permita seguir sus revisiones; 9/I, validación del piloto en el entorno existente; 10/J, backup independiente y ensayo de recuperación con alcance y retención acordados. No dar estos puntos por cerrados con una verificación de bytes. Después siguen 2/B WhatsApp, 3/C avisos y 4/D audio, con 5-8 conservados en la matriz de §12.

## 14. Cierre documental y preparación de 2/B y 3/C — 20/11/2026

PR #24 integró exportación CSV y comprobación de bytes mediante main `61768fa5`. CI aprobó 2.978 pruebas unitarias, 22 SQL y 30 recorridos de navegador; Vercel informó producción exitosa `6LBZwhu2DADoyycgdVSBdDQ3CC55`.

El Owner autorizó cerrar los pendientes y seguir con 2/B y 3/C. El nuevo corte 1/A implementa D-146/Q-008: revisiones enlazadas, cada original privado conservado, archivo anterior archivado solo al confirmar el siguiente, navegación autorizada por empresa/obra/entidad y protección frente a reemplazos concurrentes. Incluye una migración aditiva nullable, sin modificar registros históricos. Las revisiones confirmadas se archivan, no se eliminan desde la aplicación. Guía, ayuda e índice acompañan el cambio. Los resultados finales de CI y despliegue se registran en el PR; código preparado no implica migración aplicada.

9/I permanece abierto: esta conexión sigue sin exponer el proyecto Bloqer en Vercel/Neon; no hay cuenta de piloto autenticada disponible para P-01 a P-07. 10/J requiere destino de copia separado, acceso y retención acordada, además de ensayo de restauración aislado de DB y objetos. Ni el versionado ni una lectura correcta de R2 sustituyen ese backup.

2/B puede continuar sobre preparación/descarga/share manual de OC existente. Activar WhatsApp oficial exige cuenta y número del negocio, destino de prueba autorizado, consentimiento y plantillas; no se incorporan suscripciones ni se envían mensajes a terceros automáticamente. 3/C conserva los cron y preferencias existentes; Q-095 y recuperación durable/outbox siguen pendientes de decisión, sin inventar una frecuencia ni afirmar entregas efectivas. Se permite revisar y reforzar las rutas actuales mientras se resuelven esos prerrequisitos.

### Continuación implementable de 2/B y 3/C

- **2/B:** mensaje editable junto al PDF individual de OC, copiar texto y compartir archivo + texto desde el dispositivo. El mensaje no incluye una URL privada, no se persiste como enviado ni modifica el estado de la OC. La prueba de navegador intercepta portapapeles y share: verifica edición, cancelación, reintento y bytes PDF sin contactar destinatarios ni usar el portapapeles real.
- **3/C:** los tres endpoints cron ahora comunican fallos parciales con HTTP 500 y excepciones con un error genérico, siempre sin caché. Un tenant vacío/duplicado/inválido se rechaza sin ampliar la corrida a todas las empresas. Se conservan secreto, horarios y runners actuales. Pruebas de ruta cubren GET/POST, autorización, ámbito, bridge de PDF y fallos sin enviar correos.
- Pendientes operativos: acceso Demo para el piloto, copia independiente con restauración comprobada, número/cuenta WhatsApp oficial y decisión Q-095. No se presentan como resueltos por estos refuerzos. Bloques 4/D a 8/H mantienen el orden y alcance de §12.

## 15. Continuación sin acceso administrativo a Vercel — 21/11/2026

Por indicación del Owner se difiere la reparación del conector Vercel; GitHub y su despliegue automático siguen siendo la vía de publicación. No es requisito para desarrollar ni ejecutar CI aislado.

Corte 1/A y 10/J: recuperación de cargas con archivo/metadata estables al reintentar y acción Completar carga sobre el registro existente cuando faltó confirmar. Se reutilizan permisos, estados, auditoría y servicios; sin migraciones, nuevas dependencias ni escrituras en DB operativa. Incluye pruebas de respuestas perdidas/malformadas, UI de reintento y una foto en SQL descartable con bytes inválidos, recuperación y control de ámbito/procedencia.

Límites: las pruebas de navegador interceptan el transporte; las SQL usan objetos en memoria. No cierran P-01 a P-07 remotos ni acreditan backup independiente. 9/I queda diferido por el Owner. 10/J conserva destino/retención y restauración de copia independiente pendientes. 2/B conserva la preparación manual publicada; WhatsApp oficial requiere cuenta/número y destino de prueba. 3/C conserva los cron publicados; Q-095 sigue abierta. 4/D a 8/H mantienen el orden de §12. Resultados ejecutados se registran en el PR, no se infieren de la presencia de tests.


## 16. Integración de lectura y recuperación de adjunto — 22/11/2026

La restauración aislada quedó integrada en PR #28/main `433a1a57`: pg_dump/pg_restore reales, originales/revisiones/foto sintéticos, integridad y aislamiento aprobados. La [política inicial de respaldo](./08-architecture/BACKUP_RECOVERY_RUNBOOK.md) mantiene proveedores actuales sin contratar servicios nuevos; el backup independiente real sigue pendiente.

Corte 1/A: recorridos autenticados que unen lectura simulada, revisión obligatoria, campos faltantes, invalidación de confirmación al editar, creación real de un borrador en SQL descartable y reintento del adjunto sobre el mismo ID y archivo. También cubren una nota de crédito bloqueada para prellenado de factura normal y conservación del original al volver a carga manual. Se prueban escritorio, tablet y teléfono.

Límite de evidencia: sesión, acción de creación y persistencia de borrador son reales dentro de CI; extracción IA, inicio/PUT/confirmación del adjunto están interceptados. No prueban persistencia remota del archivo ni reemplazan P-01 a P-07 con proveedores reales. El estado final de ejecución se registra en el PR; disponer del test no implica que haya pasado.

2/B conserva PDF + mensaje manual; WhatsApp oficial sigue pendiente de cuenta/número y destinatario de prueba. 9/I continúa diferido, 10/J mantiene backup real pendiente. 4/D y 5/E–8/H conservan su orden.

Durante este corte el Owner aprobó mantener el resumen diario sin nuevos servicios. **3/C: Q-095 resuelta por D-147.** «Hora mínima del resumen» ofrece opciones compatibles con la próxima revisión y conserva visibles los históricos incompatibles. El servidor valida cambios de hora y no reescribe una hora sin cambios cuando se editan otras preferencias. Guía, Help y conocimiento AI acompañan el cambio. No se migran preferencias, se alteran audiencias ni se envían correos al guardar. La programación sigue diaria a las 10:05 UTC; una prueba de configuración no acredita entrega real ni cierra outbox/recuperación durable. Pruebas unitarias cubren autorización, aislamiento, zona horaria, validación y conservación de históricos; navegador comprueba selección y persistencia explícita en CI. Sin schema, dependencias ni proveedores nuevos.

### Verificación local de D-147 — 23/11/2026

Confirmación del Owner ratificada: resumen diario sin nuevos servicios. Se revisó la implementación ya preparada y se ejecutaron las seis pruebas de política del servicio y las tres de vista previa del horario: **9/9 aprobadas**. Typecheck de `packages/services` y `apps/web` aprobado. Índice AI vigente, comprobado con `check-docs-index` (628 chunks). Se agregó el procedimiento posterior al despliegue en `08-architecture/DEPLOYMENT_SMOKE_TEST.md`.

La ejecución usó las dependencias locales con Node porque Corepack no pudo descargar pnpm por falta de resolución de `registry.npmjs.org`. No se instalaron dependencias. Este corte no ejecutó el recorrido autenticado (requiere SQL descartable en CI), no envió correos ni publicó cambios; no acredita entrega efectiva en el portal.

## 17. Cierre de PR #29 y primer flujo de audio - 23/11/2026

**1/A y 3/C:** PR #29 integrado en `main` (`db766fa6`) tras CI aprobada sobre `def6c948`: 3.013 pruebas unitarias, 25 SQL, 3 de recuperación, 15 recorridos públicos y 33 autenticados; lint, tipos, índice y compilación aprobados. Se corrigió sincronización de la prueba con el formato editable decimal y el fin del guardado del adjunto. Vercel informó despliegue exitoso del merge. Esto no acredita recepción real de email ni cierra el piloto documental remoto.

**4/D — elección aprobada Q-096 / D-148:** solicitud de compra desde audio; parte diario diferido. ADR-020 aplica el proveedor y los servicios existentes a una transcripción efímera revisada, propuesta estructurada sin IDs, formulario editable y guardado DRAFT. Sin schema, nuevos estados/eventos, dependencias, servicios o tools WRITE. La capacidad queda apagada por defecto: el proveedor existente puede cobrar consumo de transcripción/generación.

Implementación: grabación de hasta 60 segundos/archivo WebM-MP4-WAV hasta 3 MiB, alternativa de texto, cancelación y descarte de respuestas tardías; permisos de módulo/rol/obra antes del proveedor, límites de cuerpo y cuota compartida. Los desconocidos quedan vacíos, las fechas relativas requieren fecha explícita, elegir partida no borra la propuesta. Aplicarla reemplaza renglones/fecha/notas con aviso. La revisión final se invalida al editar, incluso al revertir; se guarda solo el formulario mediante el servicio canónico y Enviar solicitud permanece separado.

Guía, Help, módulo, decisiones, entorno, roadmap AI y procedimiento de smoke acompañan la entrega. Las pruebas nuevas cubren flag, permisos, formatos/tamaño, salida estructurada, datos incompletos, HTTP, cancelación y revisión. El recorrido autenticado usa IA interceptada y SQL descartable; su resultado final queda en el PR. No equivale a probar el micrófono o la calidad de la transcripción con un proveedor real.

Próximo paso: completar CI del corte 4/D y realizar el piloto medido con un pedido sintético en una obra de ensayo antes de activar la capacidad para usuarios. Después seguir **5/E — Compras y proveedores** (cotizaciones a matriz y excepciones) según §12, conservando el orden 6/F–8/H. **2/B** sigue con PDF/mensaje manual y cuenta/número oficial pendiente; **9/I** diferido por el Owner; **10/J** conserva pendiente copia independiente/restauración real. No marcar como resueltos P-01–P-07, recepción de avisos ni outbox por una prueba simulada.
## 18. Continuación autorizada — 23/11/2026

El Owner pidió integrar el refuerzo de aislamiento del chat y continuar bloque 5. PR #31 integrado en `main` (`6432366e`): historial limpio al cambiar obra/empresa y rechazo de proyecto inaccesible antes del proveedor; CI 45189046039 aprobada, incluidos 57 recorridos de navegador. Audio continúa apagado.

**5/E1 — Cotizaciones a la matriz existente:** implementación de lectura efímera de PDF/imagen con proveedor actual, revisión y correspondencia manual de renglones, cantidades/unidades sin conversión y alta por el servicio de cotizaciones. Se conservan D-118, monedas/FX, vigencia, mínimos de ofertas, segregación y freeze. Campos desconocidos pendientes de completar; comparación de importes en servicio con kernel vigente. El formulario canónico se habilita también en celular. Aplicar no guarda, registrar no adjudica. Original adjuntable después por el flujo existente.

Flag `BLOQER_AI_PROCUREMENT_QUOTE_PREVIEW_ENABLED=false`; sin nuevos servicios, dependencias, campos o migraciones. La publicación del código no autoriza activación ni acredita precisión de IA: el piloto con oferta sintética sigue separado. Pruebas de parser, scopes, HTTP, correspondencias, revisión y persistencia se registran en el PR de esta entrega. **E2** requiere diseño de acceso externo revocable, **E3** cobertura de datos comparables y **E4** diseño de nuevas excepciones; no se declaran implementados con E1.

## 19. Cierre UX de Compras y diseño E2 — 23/11/2026

**5/E1 y UX:** PR #32 integrado en `62bfd712`; PR #33 integrado en `5b19a18172df59dfd38af5d646cf56dbbb0d15b1`. La revisión UX reutiliza componentes y unifica anchos, controles, observaciones, acciones y tablas en solicitudes, cotizaciones, OC y recepciones. CI [45222320967](https://github.com/simonbravin/bloqer-v2/actions/runs/45222320967) aprobó lint, tipos, pruebas unitarias/SQL, restauración aislada, índice, compilación y 68 recorridos de navegador (15 públicos, 53 autenticados; diálogo móvil omitido porque usa página completa). Vercel informó despliegue completo del merge de #33. La sesión autenticada corresponde a CI aislado; no se recuperó la credencial demo del portal ni se acredita inspección manual de pantallas productivas.

**5/E2:** el Owner aprobó Q-097 / D-149 / ADR-021: enlace sin cuenta, válido siete días, revocable, una respuesta por proveedor y revisión de Compras antes de incorporar, con tabla nueva. Implementación de capacidad desactivada por defecto, token hasheado, cookie aislada por invitación, snapshot mínimo, evidencia inmutable e incorporación atómica por el servicio canónico. Sin nuevos servicios ni envíos automáticos. Se añaden migración aditiva, pruebas de política, SQL aislado, recorrido de navegador y guía/Help/índice. Publicación, validación final y piloto se registran con evidencia; el código por sí solo no acredita activación.

Entrega E2 en [PR #34](https://github.com/simonbravin/bloqer-v2/pull/34): consultar allí el commit final, CI y despliegue antes de retomar. Pruebas SQL aisladas verifican dos empresas/tenants, pérdida de permisos, expiración/revocación, cambio de solicitud, respuesta simultánea, carreras e incorporación atómica. El navegador mantenido cubre respuesta/revisión/incorporación y dos empresas abiertas a la vez en el mismo contexto externo. El PR registra el resultado efectivo; no se presume piloto real.

Próximos cortes conservados tras validar e integrar #34: E3 desempeño con datos comparables, E4 excepciones OC-recepción-factura. 6/F-8/H mantienen su orden. 2/B sigue con envío manual; 9/I diferido y 10/J con copia independiente real pendiente. Audio, lectura asistida y enlaces conservan sus flags apagados por defecto y piloto separado.

## 20. Verificación de esquema y evidencia de proveedores — 23/11/2026

PR #34 integrado en `e4af4ae64d77592e3703069836989c37cd141c3c`, con CI 45303187376 aprobada y despliegue de producción exitoso. La verificación posterior desde esta sesión no pudo conectarse: red local bloqueada (DNS denegado/P1001) y conector Neon sin acceso al proyecto correcto. Se localizaron credenciales locales sin exponerlas; no se atribuye la falla a credenciales inexistentes ni se confunde dev con production.

Se incorpora un contrato SQL mantenido al build ya existente: después de migrar, consulta `_prisma_migrations`, columnas, restricciones e índices de D-149 en transacción READ ONLY. Usa la misma conexión directa validada y credenciales propias de Vercel; un fallo impide completar la entrega. La consulta también corre sobre SQL descartable en CI. El resultado productivo debe comprobarse en la entrega correspondiente, sin inferirlo del test aislado.

**5/E3, primer corte de evidencia:** se reutiliza R-AP-03 para mostrar **Entregas y cobertura de datos**, con OC confirmadas/parciales/recibidas de la moneda y período elegidos. Conteos de estados actuales, cobertura de fecha prevista/recepción, detalle de fechas y enlace a cada OC; sin alterar documentos, crear campos ni calcular un puntaje. Recepciones de cualquier fecha vinculadas al conjunto de OC, con filtros de tenant/empresa/obra/proveedor y exclusión de anuladas. La actividad financiera conserva sus filtros y fórmulas actuales. CSV/PDF incluyen el detalle y sus límites. Guía, Help e índice AI acompañan la UI responsive con componentes existentes.

No se declara OTIF ni lead time: la última recepción no acredita la fecha en que se completó cada renglón ni una responsabilidad del proveedor. Ampliar esa evaluación requiere definir previamente la base comparable y documentar la decisión. **E4** sigue como próximo corte: revisar diferencias OC–recepción–factura sobre reconciliación y avisos existentes; cualquier excepción financiera nueva necesita diseño previo. No se activan audio, lectura IA o enlaces, ni se envían mensajes. CI y despliegue finales se registran en el PR de esta entrega.

## 21. E4 — seguimiento de recepción y facturación (2026-11-27)

Entrega autorizada: **Recepción y facturación por OC** en el Tablero de compras. Vista paginada de OC confirmadas/parciales/recibidas, por empresa/obra y permisos vigentes. Reutiliza `getPurchaseOrderBillingSummary` para cobertura emitida, reservas DRAFT, avisos de cantidades y líneas históricas sin vínculo. Presentación separada de recepción y facturación, detalle desplegable por ítem/unidad, moneda original y enlaces a OC/facturación/borrador; no introduce mutaciones, reglas financieras, estados, campos ni servicios externos. La falta de acceso o inconsistencias se informa como no comprobable, sin cero ficticio.

Pruebas previstas para cerrar la entrega: presentación de reservas/cobertura incompleta, avisos y límites; SQL aislado para tenant/empresa/obra, permisos y AP no disponible; navegador en escritorio/tablet/celular con apertura de detalle/documento y anchos contenidos. Guía, Help e índice AI acompañan el cambio. Resultados de CI y despliegue se registran en el PR. El siguiente bloque es **F / Dirección y finanzas**; nuevas conciliaciones, anomalías o excepciones requieren delimitar reglas antes de implementarlas. Se mantienen apagados por defecto los pilotos de audio/IA/enlaces; evaluación de puntualidad y backup externo siguen fuera de este corte.

## 22. Bloque 6 / F — inventario y selección por utilidad (2026-11-27)

Owner pide continuar, revisar lo existente e incorporar mejoras que faciliten el trabajo; el relevamiento competitivo orienta oportunidades, no obliga a copiar cada función. Criterio de selección: resolver una tarea frecuente con menos búsqueda, reutilizar fuentes y controles comprobables, mantener alcance/moneda/permisos y evitar pantallas duplicadas o servicios adicionales. Innovación útil requiere evidencia de mejora en la tarea completa; no se incorpora IA solo para reformular cifras que ya calcula el sistema.

| Oportunidad | Base implementada comprobada en código | Decisión de continuidad |
|---|---|---|
| F1 — brief con fuentes | Dashboard, hub Finanzas, aging AR/AP, indicadores corporativos, tendencia y proyección; enlaces canónicos a documentos | Incorporar **Resumen para decidir** en `/finanzas`, reutilizando aging ya cargado: vencidos y hoy/próximos siete días, saldo completo por moneda, primeras cinco obligaciones por grupo y acceso a cada fuente. Empresa/obra/fecha visibles. Sin nueva consulta financiera, persistencia ni generación IA. |
| F2 — conciliación asistida | Importación CSV/OFX/QFX, filtro de candidatos de igual importe y dirección dentro de cuenta/moneda/período, selección y confirmación manual, reversión/reapertura auditada | No crear otro conciliador. Próximo corte: evaluar fricción de selección y revisión de coincidencias ambiguas sobre `bank-reconciliation-workspace` y su servicio. Mantener validación transaccional; nuevas tolerancias o emparejes múltiples requieren diseño previo. |
| F3 — anomalías para revisar | Avisos operativos de vencimiento, desvíos de compra y cobertura; E4 reúne diferencias de cantidades | Mantener evidencia y acceso al origen. Un detector genérico, puntaje o umbral nuevo no está definido; delimitar casos comprobables antes de implementarlo. No acusar fraude ni corregir automáticamente. |
| F4 — escenarios de caja | Proyección corporativa a 90 días y proyección puntual de obra sobre cobros/pagos y obligaciones existentes | No duplicar proyección como una nueva pantalla. Escenarios hipotéticos (atrasos, probabilidades, cambios de fechas) requieren supuestos explícitos y separación de saldos reales antes de desarrollo. |

**Entrega F1:** usa el corte calendario del aging para ambas fuentes; hoy no es vencido, extremo a siete días inclusivo. Saldo vigente después de pagos/créditos, exclusión de saldadas/anuladas/borradores y residuos inferiores a un centavo según kernel vigente. Una fuente no accesible se muestra no disponible. Los cinco documentos no limitan el total del grupo; cada uno identifica empresa/obra y abre CxC/CxP mediante el enlace canónico. El rango mensual del gráfico no altera este resumen actual. Pruebas unitarias de fechas/saldos/monedas/límites, SQL aislado de scope/permisos/créditos y navegador responsive acompañan Guía/Help/AI. Resultados y despliegue se registran en su PR. F1 no declara finalizados F2–F4.

## 23. F2 — revisión de conciliación y cierre de la serie (2026-11-27)

F1 publicado en PR #37, commit `92a36bd152864b560416d89ed623ffecc7a97f52`, con CI y despliegue Vercel exitosos; 80 recorridos de navegador aprobados. Este corte F2 mejora el workspace existente: **Pendientes / Todas**, búsqueda del extracto por descripción/referencia, búsqueda de movimientos por descripción y diez filas por página en cada columna. Muestra contexto de la línea, cantidad completa de coincidencias posibles y **Par a confirmar**. Filtrar no altera saldos ni condiciones de cierre. Las coincidencias no se seleccionan solas ni se presentan como certeza; conserva igualdad de importe/dirección, cuenta/moneda/período y revalidación transaccional existentes.

Cambiar línea, búsqueda o página descarta la selección correspondiente. Si el candidato desaparece al refrescar datos, la UI deja de ofrecer confirmarlo. En pantallas angostas la selección lleva al panel de coincidencias; controles de selección/confirmación y navegación tienen altura mínima de 44 px. Se preservan crear movimiento, desconciliar, cierre y reapertura con sus controles actuales. No se agregan campos, estados, reglas financieras, dependencias, servicios ni migraciones.

Validación de F2: fixture mantenido de documentación con una cuenta aislada por viewport, dos candidatos del mismo importe y doce líneas; recorrido de paginación, búsqueda, ambigüedad, descarte de selección, empareje real, desconciliación y ausencia de candidatos en escritorio/tablet/celular. El fixture se ejecuta en CI descartable; no se instala en datos de clientes. Guía, Help e índice acompañan el cambio. Resultados definitivos y publicación en el PR.

**Cómo informar cada cierre, pedido del Owner:** indicar siempre (1) qué se implementó y publicó, (2) qué sigue y (3) cuánto falta, distinguiendo capacidades entregadas de pilotos, mejoras diferidas y definiciones pendientes. No usar un porcentaje de avance sin una base comparable.

**Pendiente después de F2:** dos temas de 6/F — **F3 anomalías con evidencia** y **F4 escenarios de caja** — y después los bloques **7/G (obra, planificación y conectividad)** y **8/H (contratos, cliente y cierre)**. Sus oportunidades requieren revisar primero la base existente y seleccionar lo útil; no implica implementar las ocho ideas automáticamente. F3 comienza por identificar excepciones ya calculadas y su acceso al origen; nuevos umbrales o reglas requieren definición. F4 conserva la proyección existente y necesita supuestos explícitos antes de escenarios hipotéticos. **2/B** sigue con comunicación manual, **9/I** está diferido y **10/J** mantiene backup independiente/pilotos pendientes; no contarlos como terminados. No se fija plazo total hasta delimitar 7/G y 8/H.

## 24. F3 — avisos verificables sobre las fuentes existentes (2026-11-27)

Alcance elegido tras revisar el producto: mejorar los avisos ya calculados de caja negativa y proyección negativa, sin incorporar un detector genérico, umbrales, puntajes ni correcciones automáticas. **Avisos para revisar** se comparte entre Finanzas y Transacciones; conserva todos los avisos de permisos/carga y agrega contexto y acceso a cuentas/movimientos o C×P corporativas según los permisos existentes.

Cada aviso de proyección explicita período, moneda y alcance: caja de la organización y obligaciones corporativas del alcance activo, sin cobranzas futuras ni obligaciones de obras. Si falta una fuente se titula **Proyección parcial** y conserva la explicación de la fuente no disponible. Los enlaces abren las vistas canónicas completas, sin aparentar filtros de moneda/fecha que esas rutas no recibieron. No altera consultas, saldos, fórmulas, estados, persistencia, notificaciones ni migraciones. Guía y Help acompañan el componente común.

Verificación local: seis pruebas de fuentes/permisos/fallos y presentación compartida, más quince de búsqueda e integridad de ayuda aprobadas. Los resultados de tipos, CI, compilación y despliegue se registran en el PR. La revisión de F2 detectó que el keyword genérico `pendientes` en conciliación desplazaba la bandeja en la búsqueda: se quitó ese keyword, manteniendo el test y el buscador compartido.

Después de este alcance F3 queda **F4** dentro de bloque 6 y los bloques **7/G** y **8/H**. F4 requiere definir supuestos de escenarios explícitos sobre la proyección existente; no hay plazo global defendible mientras 7/8 no estén delimitados. Integraciones, WhatsApp oficial, backup independiente y pilotos de IA/audio conservan sus pendientes; no se declaran finalizados por esta entrega. Las ideas descartadas del relevamiento no se convierten automáticamente en requisitos.


## 25. Cierre seleccionado — 27/11/2026

El Owner autorizó continuar las tres entregas sugeridas. El alcance queda delimitado: **F4** compara atraso hipotético de cobranzas sobre la proyección puntual existente; **G1** completa abastecimiento en el cronograma y Field; **H4** prepara un índice de los documentos autorizados de la obra. Las otras oportunidades de G/H permanecen visibles en §4 y no se convierten en requisitos automáticos.

Baseline remoto comprobado: `main cc127ee7527437a58e1c49550bee121139d9f050` (PR #40). La copia de trabajo conservó exactamente sus 2.897 blobs antes de editar, contrastados con los SHA de GitHub. El checkout original `codex/pruebas` y sus 303 cambios previos se preservaron. Tres agentes revisaron los frentes, aplicando la documentación y los componentes existentes; la integración y verificación son comunes.

| Entrega | Alcance concreto | Condición de cierre |
|---|---|---|
| F4 | Días de atraso global, comparación por moneda/fecha con capital base, escenario y cobranzas desplazadas. Sin cambiar vencimientos, importes, FX ni saldos reales. | Q-098 resuelta/D-150: vencidas desde hoy, futuras desde vencimiento; verificar permisos, fechas y saldos netos. |
| G1 | Fechas prometidas/última recepción, cantidades por OC/renglón/unidad y advertencia D-104 en escritorio/celular y exportación. | Misma lectura autorizada y reglas de cantidades existentes, sin sumar unidades distintas ni equiparar última recepción con entrega completa. |
| H4 | Índice paginado y CSV/Excel/PDF de archivos autorizados: autor, fecha/hora, estado, revisión anterior/siguiente y original registrado. | Aplicar alcance de cada entidad padre y ambos extremos de la revisión; no exportar URLs firmadas ni afirmar verificación física de bytes. |

La Guía, Help y conocimiento AI describen el resultado implementado. La aceptación combina pruebas pertinentes, SQL descartable, lint/tipos, compilación y recorridos responsive en CI. La evidencia final del corte está registrada en §26; la selección por sí misma no acredita pruebas ni publicación. No incorporó dependencias, entidades persistidas, migraciones ni servicios externos.

**Pendientes separados del desarrollo seleccionado:** pilotos reales de factura/audio/cotización/enlace externo y uso de compartir; entrega efectiva/recuperación de avisos; WhatsApp oficial; integraciones diferidas; cuotas distribuidas, datos maestros y backup independiente real. Las pruebas sintéticas no resuelven estos puntos y los flags existentes no se activan por publicar el código.

**Implementación G1/H4:** lectura de abastecimiento compartida con control de OC separado del permiso a solicitudes; las fuentes incongruentes se identifican como parciales. Índice documental con 25 filas por página y exportación del alcance completo, originales/revisiones autorizados y metadatos históricos sin original identificados. Fixture documental mantenida para CI con 28 registros sintéticos sin bytes almacenados. Pruebas SQL de ambos frentes y recorridos en los tres tamaños acompañan la entrega; no se escriben datos de clientes.

**Verificación local del corte:** 92 casos distintos aprobados entre ayuda (31), documentos/abastecimiento/exportaciones (40), interacción del cronograma (10), render PDF (5) y cálculo de caja (6), además de lint de archivos afectados. Comprobación TypeScript de las fuentes aisladas con declaraciones instaladas aprobada; la comprobación canónica, SQL, build y navegador se completaron después en CI (§26). Los intentos locales de PDF desde la raíz no tomaban el JSX del paquete; ejecutar con su configuración correcta aprobó los cinco casos. No se alteró el código para eludir esa comprobación.

**F4 implementado con supuesto explícito:** el Owner resolvió Q-098 el 27/11/2026 y se registró D-150 antes de implementar el cálculo. Las vencidas parten de hoy y las futuras de su vencimiento; se compara para hoy o una fecha futura, sin cambiar registros. El panel conserva la base, indica fuentes parciales y requiere Aplicar para cambiar resultados; Limpiar descarta también borradores sin aplicar. Pruebas SQL mantenidas cubren aislamiento, roles, módulos, saldos netos, fechas y ausencia de mutaciones; el recorrido responsive cubre comparación, limpieza y entrada inválida. F4 se integró con G1/H4 en #41. Después de esa entrega permanecen los pilotos y diferidos descritos arriba, no otras oportunidades implícitamente aprobadas.

**Registro de entrega:** [PR #41](https://github.com/simonbravin/bloqer-v2/pull/41) integrado mediante `main 970cb79a770423ba2f2f4512e0145fcc0c0f6906`, con CI aprobada y despliegue exitoso informado por Vercel para ese commit (§26). Quedan **0 desarrollos pendientes de esas tres entregas seleccionadas**. Este cierre no cuenta como piloto real ni como finalización de las 40 oportunidades; los pendientes operativos, decisiones y diferidos permanecen explícitos.

**Navegación de los reportes:** CI detectó clics válidos y respuestas RSC 200 completas que dejaban caja e índice sin aplicar la navegación, con la transición aún pendiente y sin errores del navegador. La firma coincide con [React #37830](https://github.com/react/react/issues/37830) y el antecedente [Next #86151](https://github.com/vercel/next.js/issues/86151); el resultado observado se conserva en el PR. F4 usa formulario GET y enlaces nativos; H4 mantiene ese mismo contrato de filtros, paginación y fuentes; el acceso a OC desde el nuevo detalle de abastecimiento usa también GET. La URL conserva los filtros ajenos a la comparación y Limpiar descarta sus borradores. Esto recarga la página completa, sin cambiar datos, controles de permisos, dependencias ni tiempos de las pruebas. El diagnóstico acotado de navegador queda mantenido en CI.
La recarga reinicia también la conversación temporal del asistente, como cualquier recarga completa; Guía y Help lo explicitan. No se amplía el cambio a la navegación compartida de la aplicación.

**Actualización de conciliación:** las acciones ya invalidan la sesión en el servidor y devuelven la vista actualizada. Se elimina el segundo `router.refresh()` del cliente para no encadenar otra transición sobre la misma operación. Se conservan filtros, bloqueo de operaciones, confirmaciones y servicios; el recorrido existente de emparejar/desconciliar mantiene sus aserciones y tiempos, con diagnóstico de red agregado para este alcance.

## 26. Estado vigente y continuidad — 28/11/2026

### Cierre comprobado de F4/G1/H4

- **Integración:** [PR #41](https://github.com/simonbravin/bloqer-v2/pull/41), merge `970cb79a770423ba2f2f4512e0145fcc0c0f6906`. Su árbol `8d41502f365affd68c248e29118ab4a83dda6856` coincide con el árbol validado del head `94358f36477af07c37ab34cf977e16573a88e2f9`.
- **Validación:** [CI #583 del PR](https://github.com/simonbravin/bloqer-v2/actions/runs/46044572648) aprobada: SQL descartable, restauración, lint, tipos, unitarias, índice AI, compilación y 92 recorridos de navegador (15 públicos y 77 autenticados). Permaneció un caso autenticado omitido por su condición previa de viewport; el job de entorno E2E externo se omitió por falta de secretos, mientras la suite autenticada con Postgres descartable sí se ejecutó. La [corrida automática de `main`](https://github.com/simonbravin/bloqer-v2/actions/runs/46046383777) también terminó con `quality` aprobado, comprobado el 28/11.
- **Publicación:** Vercel informó despliegue exitoso para el merge `970cb79` ([despliegue](https://vercel.com/simons-projects-6be5b5cc/bloqer-v2-web/FjHqzVuTLrLWuVykngB5tJbdXM1n)). Esta evidencia del commit y los ensayos aislados no sustituyen una inspección autenticada del portal ni los pilotos con proveedores reales.

F4/G1/H4 cerraron el último lote de implementación elegido. Las 40 oportunidades siguen siendo una matriz de selección: las no elegidas, las decisiones abiertas y los pilotos no se convierten en completados por integrar ese lote.

### Cinco pilotos y comprobación de avisos pendientes

Los recorridos y casos negativos se mantienen en [DEPLOYMENT_SMOKE_TEST](./08-architecture/DEPLOYMENT_SMOKE_TEST.md); esta tabla fija el resultado que falta registrar, sin dar por ejecutado otro ensayo.

| ID | Frente operativo | Evidencia necesaria para cerrar |
|---|---|---|
| A2 | Factura asistida | Lectura con el proveedor, revisión, un borrador AP y original efectivamente guardado/descargable; medir correcciones, tiempo y consumo, con casos que vuelvan a carga manual |
| B1 | Compartir OC | PDF y mensaje comprobados en dispositivo real; compartir a un destino de prueba acordado y constatar recepción por separado de la descarga |
| D1 | Audio a solicitud | Micrófono/archivo y transcripción reales, faltantes/cancelación, revisión y exactamente un DRAFT conservado; alternativa manual disponible |
| E1 | Cotización desde archivo | Lectura real, correspondencias e importes revisados, oferta RECEIVED y original adjunto por el flujo vigente, sin adjudicación |
| E2 | Enlace de proveedor | Activación acotada, respuesta pública, recarga/reintento, revisión e incorporación única; revocación, vencimiento y aislamiento comprobados |
| C2/C4 | Avisos | Configuración y recepción efectiva verificadas; registrar aceptación, fallo o incertidumbre sin equiparar `SENT` con entrega, manteniendo aparte la recuperación durable pendiente |

Antes de cada piloto, registrar entorno y versión, cuenta/tenant/empresa/obra, responsable, casos y mediciones. Las capacidades opcionales están apagadas por defecto en código; su valor efectivo en el entorno debe comprobarse. La configuración y autorización de un piloto no se deducen del despliegue. No usar datos de clientes, activar globalmente ni enviar a terceros para completar una casilla sin el alcance operativo correspondiente.

### Infraestructura, decisiones y backlog separados

| Pendiente | Tratamiento vigente |
|---|---|
| P-EMAIL-06 / P-EMAIL-04 | Resolver la política de aceptación incierta y recuperación del digest; una outbox necesita su contrato durable y ADR. D-147 resolvió la selección de horarios compatibles, no estos puntos |
| P-AI-QUOTA-01 | Contador compartido entre instancias y, si se solicita, presupuesto de consumo. El límite actual en memoria no acredita ninguna de esas garantías |
| Q-093 / Q-094 | Definir referencia fiscal/deduplicación y recuperación durable del alta AP incierta; reintentar un adjunto sobre un ID conocido no resuelve ambos contratos |
| J4 | Backup independiente real, destino/custodia, retención y restauración medida; el ensayo sintético de CI ya existe y no sustituye esa copia |
| B2/B3/B4 e I1–I4 | Canal oficial de WhatsApp y ampliaciones de comunicaciones/integraciones pendientes o diferidas; cada una conserva su alcance y condiciones |
| Resto no seleccionado de §4 | Bandeja documental por lote, remitos, escáner/dedupe entre canales, parte diario por audio, tools WRITE, offline, búsqueda privada, inspecciones, RFI/cambios formales, portales, garantías y limpieza integral de datos maestros requieren selección/diseño propios |

### Lote UX/UI, reutilización y coherencia ERD — correcciones implementadas

El Owner pidió revisar y corregir experiencia, reutilización de componentes y coherencia entre ERD, schema y funcionalidades. Base de revisión: `main 970cb79`. Se preservan los 303 cambios previos del checkout y se trabaja en una copia aislada contrastada con los 2.918 blobs de esa base. El alcance inicial revisa las funciones competitivas y sus componentes/relaciones inmediatas; no es una certificación global de la base de datos ni una autorización para fusionar registros, alterar reglas financieras o agregar persistencia.

Se corrigieron los estilos compartidos de abastecimiento, las etiquetas e instrucciones accesibles de importación bancaria, y el estado vacío y enlaces del índice de entrega. Se alinearon Documentos, estados, eventos y ERD con D-146, conservando las entidades existentes. Guía, ayuda e índice AI actualizados. Tipos, lint, 31 pruebas de ayuda y el índice de 656 fragmentos aprobaron localmente. El [informe del lote](./08-architecture/platform-audit/2026-11-28-competitive-ux-erd.md) registra evidencia y límites; CI, integración y publicación se registran en la entrega de la rama `codex/competitive-quality-20261128`.

La inspección de F4/G1/H4/E1/E2 no encontró persistencia paralela adicional en esos flujos. **Los datos históricos de producción no se pudieron comprobar:** Neon no expuso el proyecto y la conexión PostgreSQL devolvió `P1001` antes de ejecutar consultas. Quedan pendientes el contraste de restricciones/índices efectivos y los agregados de posibles duplicados cuando se restablezca el acceso.

La primera CI del lote detectó un bloqueo de actualización al desconciliar en escritorio/tablet. Se acotó la invalidación de match/unmatch a los consumidores de esos cambios, conservando servicios y reglas financieras; el informe separa esa corrida fallida de la validación del head corregido en [PR #42](https://github.com/simonbravin/bloqer-v2/pull/42).

El próximo cierre debe informar: **qué se corrigió**, **qué se comprobó y dónde**, **qué sigue pendiente** y **con qué continúa el plan**. Mantener separados el cierre de F4/G1/H4, este lote de calidad, los cinco pilotos/avisos y el backlog no seleccionado.

## 27. Siguiente etapa elegida — ensayo aislado del enlace de proveedores (28/11/2026)

El Owner eligió **Enlace de proveedores en entorno de prueba**, sin envíos a terceros. Se continúa con la validación operativa de E2; no se reabre F3/F4 ni se incorporan oportunidades no seleccionadas. La base es `main a3226a65cd13099d38fa065e6225b5b00ec36490`: PR #42 integrado, [CI de main](https://github.com/simonbravin/bloqer-v2/actions/runs/46170933229) aprobada y [despliegue Vercel](https://vercel.com/simons-projects-6be5b5cc/bloqer-v2-web/AmEADqUmaUh32LcUCLeCSbHmgzPF) informado como completado por el estado del commit. La copia aislada coincide con los 2.919 blobs de esa base; los cambios previos del checkout original se preservan.

**Alcance:** creación del enlace, respuesta anónima, recarga, revisión e incorporación única; revocación, vencimiento y aislamiento con dos empresas. Se reutilizan el servidor compilado, Auth.js, servicios y Postgres descartable del CI existente. Se completa el caso faltante en navegador: el servidor guarda la respuesta pero se pierde su confirmación. El reintento debe conservar los datos y repetir el mismo cuerpo; una lectura independiente acredita el primer guardado. SQL comprueba exactamente una cotización, SC Enviada y ninguna OC. Los resultados de ejecución y el SHA final se registran en el PR de esta entrega; la presencia del caso no equivale a una prueba aprobada.

**Evidencia:** cada viewport que completa el recorrido adjunta un resumen sin tokens ni datos de clientes, con entorno, SHA, fecha, duración técnica y controles realizados. El procedimiento reproducible queda en [E2E](../../apps/web/e2e/README.md#ensayo-controlado-e2--enlace-de-proveedor) y [smoke D-149](./08-architecture/DEPLOYMENT_SMOKE_TEST.md). No se modifica UX, reglas financieras, schema, dependencias ni flags del portal; sin impacto documental/AI en Guía, Help, tools o índice de conocimiento.

**Límite y continuidad:** el ensayo técnico aislado no es adopción por un proveedor real ni activación productiva. Después de E2 quedan los cuatro frentes A2 (factura), B1 (compartir OC), D1 (audio) y E1 (cotización desde archivo), más C2/C4 (recepción de avisos). E2 conserva pendiente la comprobación con un proveedor real antes de ampliarlo a clientes. El próximo piloto recomendado es A2, con archivo sintético y alcance acordado; requiere acceso efectivo al proveedor IA y almacenamiento. Las decisiones/infraestructura y el backlog no seleccionado de §26 siguen separados: no hay desarrollos pendientes de F4/G1/H4, pero eso no cierra las 40 oportunidades.

**Acceso productivo:** se volvió a comprobar el 28/11: el conector Neon devuelve `project not found` para `crimson-dew-50407633`; el checkout no resuelve GitHub por DNS y el conector Vercel no devuelve el proyecto solicitado. No se consultaron datos operativos, no se verificaron duplicados históricos ni se atribuye el bloqueo a falta de credenciales. La evidencia de publicación disponible proviene del estado Vercel del commit en GitHub; no es una inspección directa de SQL o de logs productivos.

<a id="cierre-integral"></a>

## 28. Plan integral para terminar las diez categorías — 28/11/2026

### Hallazgo — terminar un lote no termina el programa

El Owner pidió contrastar las diez categorías originales con lo publicado, lo pendiente de commit y lo pendiente de desarrollo, y planificar su incorporación completa. El cierre F4/G1/H4 y el ensayo E2 son entregas válidas, pero **no reducen el programa restante a cuatro pilotos**. WhatsApp oficial, carga por lote, remitos asistidos, offline, contratos, portal e integraciones siguen sin implementación completa. Las referencias anteriores a «no seleccionado» describen el alcance de aquel lote; esta sección organiza el trabajo restante sin convertir una planificación en autorización de campos, estados, dependencias o reglas nuevas.

**Base:** `main 7cd514089bbf03c33bebe2b622370812ed713843`, árbol `8f4a6ab92bdb261f9c140640591b67a9d786747f`. PR #43 integrado; [CI del piloto](https://github.com/simonbravin/bloqer-v2/actions/runs/46178058783) y [CI de main](https://github.com/simonbravin/bloqer-v2/actions/runs/46179545986) aprobadas. Vercel informó [despliegue exitoso](https://vercel.com/simons-projects-6be5b5cc/bloqer-v2-web/GTmbFeQo7Z9y9PhKPR9bKGPsMafL). E2 aprobó el recorrido con SQL real descartable en escritorio/tablet/celular; el conjunto sumó 92 recorridos de navegador aprobados, un caso condicionado por viewport omitido y el job externo omitido. Esto no acredita un piloto humano ni acceso a datos históricos de producción.

El [informe de conciliación del alcance y del checkout](./08-architecture/platform-audit/2026-11-28-automation-scope-reconciliation.md) conserva archivos, hashes y límites de la revisión. La inspección fue estática y de historial; no se ejecutó una auditoría funcional global de las diez categorías.

### 28.1 Qué falta commitear o integrar

Al inicio de esta revisión no había PR abiertos. El checkout original seguía en `71db5fd9`, con 303 entradas de estado Git. Ese número no representa 303 desarrollos pendientes.

| Resultado sobre archivos de fuente locales modificados/sin seguimiento | Cantidad | Tratamiento |
|---|---:|---|
| Contenido idéntico a main, normalizando CRLF/LF | 278 | Ya publicado; no volver a incorporarlo como nuevo |
| Coincidencia exacta con un blob de una revisión anterior de main | 30 | Versión antigua; conservar el contenido vigente de main |
| Solo fin de archivo o BOM | 5 | Diferencia de formato, sin funcionalidad pendiente |
| Combinaciones antiguas, orden de exports/secciones y mejoras posteriores ausentes | 4 | Diferencias revisadas; no se identificó código funcional inédito |
| Índice AI generado anterior | 1 | Local: 646 fragmentos; main: 656. Mismas fuentes, sin una fuente local nueva |
| **Total de archivos de fuente revisados** | **318** | **No se identificó funcionalidad inédita pendiente de publicar en este conjunto** |

Además aparecieron 47 archivos auxiliares (copias de fuentes para generar índices y un reporte de navegador) y tres directorios de checkouts anidados. No son entregas de producto para commitear. Se preservaron; no se limpió ni reseteó el árbol original.

La preparación y publicación de **esta actualización documental** son un cambio nuevo, separado del inventario inicial. Los siguientes desarrollos deben partir del main vigente, con una copia de trabajo limpia y commits acotados. No ejecutar un commit masivo sobre el checkout antiguo ni sobrescribir main con él. La sincronización del checkout original queda como tarea operativa; no exige recrear funcionalidades ya integradas.

### 28.2 Estado y resultado pendiente por categoría

«Implementado» se refiere al código integrado. La disponibilidad efectiva exige comprobar configuración, permisos y proveedor; los flags por defecto no describen automáticamente su valor productivo.

| Bloque | Ya implementado en main | Desarrollo/resultado que falta para cerrar la categoría |
|---|---|---|
| **1 / A — Documentos y escaneo** | A2: factura normal ARS a propuesta revisable y DRAFT, con original y recuperación de adjunto. A1/A4: archivo/foto unitario. Versiones, procedencia e integridad documental | **A1:** bandeja por lote, progreso por archivo y reanudación. **A2:** piloto real y ampliación explícita a NC/ND, otros casos/monedas compatibles con el modelo. **A3:** remito a recepción propuesta, con revisión de líneas/unidades/depósito. **A4:** captura guiada/escaneo y detección de posibles duplicados entre canales. Q-093/Q-094 antes de dedupe y reintento durable de altas |
| **2 / B — WhatsApp operativo** | **B1:** PDF comercial de una OC, mensaje editable, descarga y share del dispositivo. No hay integración oficial | **B2:** conexión empresarial, envío oficial de OC y seguimiento verificable. **B3:** aviso de aprobación con enlace autenticado. **B4:** respuesta externa vinculada a la operación para revisión interna. Alta externa, costos, identidad, consentimiento/baja y recuperación explícitos; Q-099/P-COMMS-01 |
| **3 / C — Notificaciones relevantes** | Campana, audiencias/permisos, preferencias y dedupe existentes; **C2** resumen diario y horarios compatibles; **C4** log de aceptación/fallo | **C1:** ordenar acciones por responsabilidad/obra y consecuencia comprobable. **C2:** validar contenido y recepción efectiva por rol. **C3:** suprimir acciones resueltas/repetidas, agrupar y escalar según política aprobada. **C4:** entrega durable, estados del canal basados en evidencia y recuperación visible. No confundir aceptación con entrega |
| **4 / D — Audio y asistente** | **D1:** audio a SC con preguntas/revisión y guardado por el flujo existente; **D3:** consultas READ y conversación aislada por contexto; **D4:** revisión vinculada al contenido en flujos asistidos | **D1:** micrófono/transcripción reales y piloto. **D2:** audio/fotos a borrador de parte, sin registrar avance/consumo automáticamente. **D3:** consultas documentales privadas con citas, coordinadas con G3. **D4:** extender preparación y confirmación solo al caso autorizado; herramientas WRITE genéricas conservan el diseño y gates del roadmap AI |
| **5 / E — Compras y proveedores** | **E1:** cotización desde archivo a matriz; **E2:** enlace de siete días, revocación, respuesta original e incorporación revisada; **E3:** entregas/cobertura de datos; **E4:** seguimiento OC–recepción–facturación | Pilotos reales E1/E2 y activación acotada. **E1:** comprobar diferencias de alcance, ítems sin correspondencia, unidades e impuestos. **E3:** ampliar desempeño solo con datos comparables y cobertura explícita; sin inventar puntajes. **E4:** vincular remitos asistidos A3 y casos financieros aprobados; sin duplicar conciliadores o controles |
| **6 / F — Gestión y finanzas** | **F1:** resumen con fuentes; **F2:** candidatos/revisión de conciliación con búsqueda y paginación; **F3:** avisos verificables; **F4:** escenario de cobranzas según D-150. NC/ND y exportaciones integradas | Validar uso y casos negativos de F1–F4. Resolver por separado **Q-061** históricos, **Q-062** factura multi-OC, **Q-063/ADR-013** anticipos y **Q-076/D-128** saldo sin recibir. Cada resolución exige contrato de negocio; no implementarlas como ajuste del OCR. Las nuevas inconsistencias deben mostrar regla, evidencia y acceso al origen |
| **7 / G — Obra y planificación** | **G1:** abastecimiento vinculado a cronograma, fechas/cantidades y exportaciones | **G2:** borradores recuperables sin conexión, primero un flujo acotado, con conflicto/revalidación al sincronizar. **G3:** búsqueda en documentos privados, con permiso vigente, versión/página y citas. **G4:** observaciones/inspecciones con responsable y evidencia de cierre, previa definición de su dominio. No presentar el modo móvil como offline |
| **8 / H — Contratos y clientes** | **H4:** índice documental de entrega, originales, revisiones y exportaciones; presupuestos complementarios operativos | **H1:** RFI formal con respuesta/cierre. **H2:** contratos, adendas legales y cambios aprobados, separados del presupuesto complementario. **H3:** portal con acceso limitado, primero un público y sus permisos. **H4:** dossier final con faltantes y alcance de garantías definido. Q-057/D-122, Q-006 y Q-014 siguen siendo decisiones previas; no existe hoy un módulo contractual completo |
| **9 / I — Integraciones y APIs** | Rutas internas de la app, exportaciones y herramientas READ existentes; no equivalen a una API pública | **I1:** correo dedicado que ingrese documentos a la bandeja A1, con aislamiento y dedupe. **I2:** API con credenciales/permisos revocables y webhooks firmados para un caso concreto, con contrato/versionado. **I3:** MCP como expansión posterior, conforme al cuadro original y V4 de AI. **I4:** fiscal/bancos/BIM por iniciativas específicas; no computarlos realizados por habilitar I2 |
| **10 / J — Fiabilidad y adopción** | Flags, límites en memoria, pruebas/SQL aislados, restauración sintética, ayuda y guía | **J1:** límites compartidos entre instancias y recuperación de operaciones/envíos; presupuesto monetario si se aprueba su política. **J2:** diagnóstico de datos maestros y corrección revisada, sin fusiones automáticas. **J3:** pilotos y capacitación por rol. **J4:** copia independiente real, destino/custodia/retención y restauración medida, más alternativa manual y evidencia de adopción |

### 28.3 Orden de ejecución para terminar

Los bloques A–J no cambian de nombre. Esta tabla ordena sus entregas y dependencias; cada fila admite PR pequeños por recorrido completo. No hace falta esperar el alta de un proveedor externo para terminar diseños y desarrollo aislado independientes.

| Orden | Entrega vinculada a los bloques | Dependencias / trabajo independiente | Criterio de cierre observable |
|---:|---|---|---|
| 1 | **B/C/J: contrato de canal y recuperación** (P1b/P0) | Resolver Q-099 y aprobar ADR de P-COMMS-01; diseñar P-EMAIL-06 y cuota compartida. Pilotos A2/D1/E1 pueden avanzar cuando estén sus accesos | Contratos, permisos, persistencia/estados y pruebas de fallo definidos antes de código; implementación durable sin duplicar mutaciones del negocio |
| 2 | **B2/B3, después B4: WhatsApp oficial** | PDF B1 existente; conexión y cuenta externa disponibles para la prueba real. Adaptador y pruebas aisladas pueden avanzar antes del alta productiva | Una empresa conecta su identidad, envía OC a un destino de prueba autorizado, ve aceptación/entrega/fallo y recupera incertidumbre; aviso abre la operación autenticada; respuesta queda asociada para revisión; dos empresas aisladas |
| 3 | **C1–C4: relevancia y recepción de avisos** | Base de entrega del orden 1. Conservar la decisión de resumen diario, sin cambiar frecuencia/horario por inferencia | Un aviso resuelto deja de requerir acción; repetidos se suprimen/agrupan conforme a política; escalamiento visible; recepción real y bajas comprobadas |
| 4 | **A1/A2/A4 + E1/E2: ingreso y revisión completos** | Q-093/Q-094 para duplicados/reanudación; cuota y conservación del original. Pilotear los flujos ya implementados sin esperar toda la bandeja | Lote con éxito parcial recuperable, original descargable, posibles duplicados revisables, alta única ante respuesta perdida y reanudación. Ampliaciones NC/ND/monedas usan los servicios financieros correctos. Pilotos de factura, cotización y enlace registrados |
| 5 | **A3/E3/E4 + F: recepción y casos financieros** | Revisión de cantidades/unidades/depositarios; decisiones Q-061/062/063/076 antes de sus mutaciones | Remito propone y el usuario confirma por el servicio de recepción; diferencias trazables. Cada caso financiero acordado tiene pruebas de saldo, moneda, concurrencia, reversión y permisos. Indicadores explicitan cobertura |
| 6 | **D + G: trabajo de obra y recuperación** | SC por audio existente; definir primero el borrador offline acotado y la persistencia/conflicto. G3 depende de índice privado autorizado, no del índice de ayuda | Audio/parte revisado, faltantes y cancelación; un único borrador. Cierre/reapertura sin conexión recupera contenido; sincronización reautoriza y muestra conflicto. Citas abren documento/versión/página permitidos; observaciones cierran con evidencia |
| 7 | **H: RFI → contratos/cambios → portal → dossier** | Q-006/Q-057/Q-014 y ADR/ERD/permisos aprobados; reutilizar Documentos y presupuestos, conservando diferencias legales | RFI trazable, cambio aprobado sin modificar directamente presupuesto cerrado, adenda formal cuando corresponde. Cliente externo solo ve su alcance; retiro de acceso efectivo. Dossier muestra faltantes y garantías acordadas |
| 8 | **I1/I2: correo documental y API/webhooks** | A1/A4 y entrega durable. Contrato de un integrador concreto; desarrollo de API puede avanzar mientras se cierra H | Correo llega a la empresa correcta y conserva original sin duplicar alta. Credencial revocada deja de funcionar; webhook firmado tolera duplicados y tiene recuperación. Documentación/versionado y pruebas de aislamiento |
| 9 | **J2/J3/J4: cierre operativo transversal** | Diagnóstico de datos y preparación de backup comienzan antes; el cierre exige proveedor/destino y responsables reales | Restauración de copia independiente medida, pilotos por rol, errores y consumo visibles, ayuda/guía alineadas, flags efectivos registrados y criterio de rollback. No cerrar solo por CI verde |
| Posterior | **I3/I4 y ampliaciones generales del asistente** | MCP sigue expresamente como expansión posterior. Fiscal/bancos/BIM requieren elegir un caso, condiciones externas y alcance; WRITE genérico conserva su roadmap | Entrega propia con contrato y pruebas; nunca marcar estas oportunidades completas por finalizar los órdenes 1–9 |

**Próxima entrega propuesta:** B2/B3 con C4/J1. El paso inmediato es terminar el contrato de identidad/envío y su ADR, luego construir el canal oficial sobre los servicios existentes. A2 ya no es el único siguiente frente: su piloto puede avanzar sin desplazar indefinidamente WhatsApp y el resto del desarrollo.

**Responsabilidades:** implementación, documentación, verificación y evidencia de entrega a cargo del desarrollo; el Owner resuelve las decisiones de negocio enumeradas abajo y el administrador autorizado conecta cuentas/elige destinos; Compras, Finanzas y Obra validan sus tareas completas. La aprobación necesaria se pide sobre una propuesta concreta, sin volver a preguntar por trabajo ya autorizado.

### 28.4 Decisiones concretas y accesos que hay que cerrar

| Decisión/dependencia | Propuesta para revisar | Qué bloquea / qué puede seguir |
|---|---|---|
| **Q-099: identidad WhatsApp** | Número propio por empresa recomendado; alternativa número general. Pregunta enviada, respuesta pendiente al preparar este plan | Modelo de conexión y enrutamiento de B2/B4. Inventario, diseño de fallos y demás bloques continúan |
| **P-COMMS-01 / P-EMAIL-06** | Registrar/reconciliar intentos durables; separar rechazo de aceptación incierta; recuperar sin reenviar a ciegas. ADR previo, reusando stack cuando sea adecuado | Envíos automáticos confiables; PDF/share manual vigente |
| **Q-093: dedupe** | Referencia fiscal externa revisable y advertencia fundada como primera propuesta; definir clave/obligatoriedad/excepciones e históricos antes de persistir | Dedupe entre web, email y WhatsApp; lectura unitaria actual continúa |
| **Q-094: alta DRAFT recuperable** | Clave de intento y resultado recuperable, con payload/retención/concurrencia explícitos; no reutilizar una operación que emite deuda | Reintento automático y lote durable; recuperación del adjunto sobre ID conocido continúa |
| **P-AI-QUOTA-01** | Contador compartido y atómico; definir caída del almacén y reserva/liberación. El presupuesto monetario es una decisión distinta | Activación amplia de IA/canales; ensayos acotados continúan |
| **Finanzas / contratos** | Presentar por caso las opciones ya documentadas Q-061/062/063/076 y Q-006/057/014; no elegir nuevas reglas por analogía | Solo el recorrido que dependa de cada decisión; las demás entregas continúan |
| **G2/G3/G4** | Primer borrador offline acotado; política de conflicto, retención en dispositivo y permisos; índice documental privado y dominio de inspección separados | Esas ampliaciones, no el cronograma ni el libro existentes |
| **J4** | Acordar destino/custodia/retención y costo de la copia independiente, conservando la postergación previa hasta una elección explícita | Cierre real de recuperación; no se contrata un bucket por este plan |
| **Accesos y pilotos** | Cuenta de prueba, alcance/rol, corpus o destinatario autorizado y proveedor IA/R2/Meta disponibles; comprobar configuración efectiva | Evidencia externa y activación. La falta de acceso no convierte un mock en piloto ni impide avanzar desarrollo independiente |

El último intento de inspección productiva de Neon/Vercel quedó limitado como registra §27. Esta revisión no volvió a ejecutar consultas productivas ni acredita que esas conexiones se hayan reparado. No se solicita copiar credenciales en documentación.

### 28.5 Regla de cierre y seguimiento

Para **cada oportunidad** A1–J4 se conservan tres evidencias separadas: implementación y commit/PR; configuración/despliegue efectivo; prueba operativa/activación o pendiente explícito. Cuando el alcance de una oportunidad sea parcial (A2, E3, H4, por ejemplo), el cierre debe nombrar exactamente lo que cubre.

Cada entrega nueva debe dejar:

1. Problema y flujo completo resuelto, enlazado a A–J y a sus decisiones.
2. Schema/ERD/estados/permisos antes de implementar cualquier cambio de persistencia; sin scripts de reparación sueltos.
3. Pruebas pertinentes de dinero, aislamiento, concurrencia y recuperación; recorridos de UI cuando cambie el flujo. Passed/failed/skipped separados.
4. Guía operativa, Help e impacto AI en el mismo cambio visible. Un plan futuro no se introduce como ayuda de una función disponible.
5. Commit/PR, despliegue y flags efectivos; la publicación no activa automáticamente capacidades opcionales.
6. Resultado del piloto, responsable y medición de tarea completa cuando corresponda; tiempo de un test no mide adopción.
7. Siguiente entrega y lo restante del programa completo, incluyendo expansiones posteriores.

No hay un porcentaje global ni una fecha prometida sin resolver alcance, accesos y validaciones externas. La planificación queda suficientemente desglosada para ejecutar por entregas; no se reduce lo pendiente a infraestructura o pilotos. El programa del cuadro del Owner se cierra cuando sus capacidades operativas y pruebas están terminadas; MCP permanece posterior tal como se propuso originalmente, e I4 se reporta aparte hasta seleccionar cada integración.

### 28.6 Base oficial para diseñar WhatsApp

Fuentes primarias revisadas el 28/11/2026:

- [WhatsApp Business Platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview/): Cloud API, plantillas, acceso y webhooks.
- [Embedded Signup](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/overview/): conexión/autorización de activos empresariales; permisos y alta de clientes requieren comprobar el estado real de la app. Su sandbox de onboarding no acredita envío/recepción real.
- [Webhooks](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview/) y [referencia de mensajes](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/): eventos del proveedor y correlación.
- [Política de mensajes](https://business.whatsapp.com/policy): permiso del destinatario, baja y uso de plantillas según ventana aplicable.

Recomendación de diseño, todavía no un ADR: evaluar Cloud API directa para conservar el stack y comparar un partner oficial si facilita el alta/operación. Verificar versión soportada y condiciones actuales al implementar; no fijar una versión beta, costos ni permisos como si ya estuvieran disponibles.


<a id="continuacion-a2"></a>

## 29. Continuación A2 — 28/11/2026

El Owner seleccionó **A2, factura asistida**, y autorizó commit/push a `main`, sobre el cierre de planificación `2eea349`. Entrega y checks: [PR #44](https://github.com/simonbravin/bloqer-v2/pull/44). La prioridad elegida se aplica a esta entrega; no elimina el alcance integral A–J de §28.

**Hecho en esta entrega:** corrección de la revisión final: editar y restaurar un dato ya no recupera una confirmación anterior. Regresión reproducida antes de corregir, 21 pruebas focales aprobadas después. Se incorpora cobertura autenticada en tres tamaños con creación AP y metadata de adjunto reales, recuperación sobre el mismo borrador y salida manual ante documentos incompatibles. La suite SQL agrega DRAFT + original recuperable, replay sin duplicar adjunto, aislamiento y ausencia de efectos de emisión/pago. Guía, ayuda y knowledge alineados. Los checks de SQL, navegador y build quedan vinculados al PR de esta entrega; agregar un test no equivale a que haya aprobado.

**Límite operativo:** los tests de navegador controlan la respuesta IA e interrumpen R2; SQL usa transporte sintético. El piloto integral remoto A2 sigue pendiente porque el conector no expone el proyecto Neon/Vercel de Bloqer y el host de desarrollo no resuelve desde esta sesión (`ENOTFOUND`). Las claves locales IA/R2 están presentes; no falta inventar otro proveedor. Detalle y evidencia en [DOCUMENT_PILOT_EXECUTION](./guides/DOCUMENT_PILOT_EXECUTION.md). No se activaron banderas globales, tocaron datos de clientes ni enviaron mensajes. Q-093 (referencia/dedupe) y Q-094 (reanudación durable de alta) siguen separados del reintento de adjunto con ID conocido.

**Próximo desarrollo:** B2/B3, WhatsApp oficial con seguimiento y avisos autenticados, precedido por Q-099 (identidad/número por empresa o de Bloqer) y P-COMMS-01 (contrato durable de envío, recepción, duplicados y recuperación). B1 ya prepara PDF/mensaje para compartir manualmente; eso no es integración oficial.

**Lo que resta para terminar el plan:** se conserva el orden completo de §28: base de canales/cupos/recuperación → WhatsApp → notificaciones relevantes → documentos por lote/dedupe y pilotos A/E → remitos/recepción y casos financieros → audio/obra/offline → contratos/RFI/cambios/portal → correo de ingreso/API/webhooks → recuperación operativa y adopción. Los pilotos A2/B1/D1/E1/E2 y la recepción efectiva C2/C4 mantienen evidencia independiente. Backup externo conserva su postergación; MCP sigue como expansión posterior. No se informa un porcentaje de terminación: estas oportunidades tienen alcances y dependencias distintos.

<a id="whatsapp-base"></a>

## 30. Base de WhatsApp B2/B3 — 29/11/2026

El Owner autorizó continuar con el próximo paso recomendado después de publicar A2 en `main 137abdf` (Vercel confirmó el despliegue; el piloto remoto A2 sigue separado). Se concreta la preparación de WhatsApp oficial sobre [ADR-022](./08-architecture/ARCHITECTURE_DECISION_RECORDS.md#adr-022--whatsapp-oficial-y-entrega-recuperable-por-empresa) y el [contrato revisable](./08-architecture/WHATSAPP_DELIVERY_CONTRACT.md).

**Preparado:** propuesta de número propio por Company, Cloud API directa, conexión/consentimiento/entrega/intento/evento con scope obligatorio, permisos, secreto cifrado, recepción firmada y recuperación de incertidumbre. Se solicitó aprobación del contrato antes de nuevos campos/estados/permisos, conforme a AGENTS.md; la instrucción general de continuar no se convirtió en aprobación retroactiva de un schema que no se había presentado.

**Implementación independiente:** adaptador interno y pruebas mantenidas en `packages/services/src/communications/`. Arma plantillas y efectúa un único POST cuando un futuro servicio autorizado lo invoque; distingue aceptación con `wamid`, rechazo explícito e incertidumbre. No repite ante timeout, 5xx, redirect o respuesta incompleta. Verifica handshake/firma sobre bytes y normaliza lotes de estados, conservando WABA/número/BSUID, correlación y hash de evento; detecta contenido no soportado. No existe todavía ruta pública, cola, integración de UI, llamada desde negocio ni almacenamiento de credenciales para WhatsApp.

**Validación local:** 26 casos aprobados, tipos estrictos y lint correctos. Incluye alteración de firmas/bytes, límites, lotes multinúmero, BSUID sin teléfono, duplicados/fuera de orden, error sin filtración, una sola llamada y salida antes de enviar ante inputs inválidos. Todo transporte es sintético. Los checks completos y la publicación se vinculan al PR de esta entrega; no se declara un piloto real por estos resultados. La preparación no cambia Help/Guía/knowledge de funciones disponibles (`sin impacto documental/AI`).

**Siguiente paso concreto:** aprobar ADR-022/contrato y trasladar el modelo a documentos canónicos; implementar repositorios/servicios con transacciones y pruebas de dos empresas/dos workers; después endpoint, conexión/historial, B2 y avisos B3. La prueba externa exige cuenta/plantillas y destinatario autorizado. B4, recuperación de email P-EMAIL-06 y cuotas compartidas IA mantienen su alcance propio. Ningún número, token real o envío a terceros se configuró en esta preparación.

**Restante del programa:** siguen las nueve entregas de §28. Esta base técnica avanza las dos primeras, pero no las cierra; documentos/pilotos, relevancia de avisos, recepción/finanzas, audio/obra/offline, contratos/portal, correo/API y recuperación/adopción conservan sus pendientes. MCP permanece posterior.


<a id="whatsapp-durable"></a>

## 31. WhatsApp: contrato aprobado y base durable — 29/11/2026

Owner aprobó íntegramente el contrato publicado y avisó que tendrá el número próximamente. Q-099 → D-151; ADR-022 aceptado. No se vuelve a pedir la misma aprobación para persistencia/permisos. El número no bloquea el desarrollo.

**Segunda entrega:** cinco raíces con tenant/empresa y migración aditiva, cifrado AES-256-GCM con claves versionadas, conexión verificada con Meta, consentimiento y baja, intención/intentos con exclusión entre workers y recuperación de resultados inciertos, callbacks firmados persistidos con dedupe/correlación, pantalla Configuración → WhatsApp e historial. Validación de esquema en el despliegue y pruebas de SQL descartable integradas al CI existente. Guía, Help y conocimiento AI actualizados en la misma entrega.

**Revisión del PR #46 incorporada:** selección explícita de empresa para OWNER/ADMIN global, revalidada en cada acción; consentimientos paginados de a 50 para mantener accesibles las bajas antiguas; recuperación por cursor en lotes de 100, sin que eventos sin correspondencia bloqueen los posteriores. Quince casos SQL incluyen estas tres regresiones, además de concurrencia, aislamiento y revocaciones. El smoke verifica selector y conservación de empresa al operar en escritorio, tablet y celular.

**Límite visible y técnico:** no hay todavía una acción de producto que llame al envío de mensajes. El núcleo interno de delivery y el adaptador están separados hasta integrar los productores B2/B3 con su preflight de plantilla/PDF y revisión explícita. Conectar o registrar consentimiento no envía mensajes. El flag sigue apagado, sin credenciales reales ni mensajes a terceros. El piloto y la recepción efectiva no se declaran cerrados.

**Siguiente entrega autorizada:** B2 — preview, destino, plantilla aprobada, PDF comercial privado e inmutable, envío explícito y seguimiento desde la OC; resolver reintento de preparación de PDF sin crear archivos/entregas duplicados. Luego B3 — avisos de aprobación con enlace autenticado, audiencia/permisos efectivos y descarte de avisos resueltos; documentar el disparador efectivo sin cambiar el cron email. No requiere otra aprobación del contrato. Con el número listo, configurar cuenta/plantillas/webhook y hacer piloto con destinatarios autorizados. B4 respuestas y baja automática después.

**Resto del programa:** continúan las nueve entregas grandes de §28: base de recuperación/cuotas; WhatsApp B2/B3/B4; notificaciones relevantes; lotes/dedupe/recuperación de documentos; remitos/cotizaciones/casos financieros; audio y obra/offline; contratos/clientes; correo/API/webhooks; fiabilidad/adopción/backup. Esta entrega avanza la primera y segunda; no las cierra enteras. A2/E1/E2 y audio conservan sus pilotos pendientes. Backup externo y expansión MCP siguen diferidos como se acordó.

La evidencia final de CI, merge y deploy se registra en el PR de esta entrega; no confundir tests con activación externa.

<a id="whatsapp-b2"></a>

## 32. B2 — envío individual de OC y seguimiento — 29/11/2026

**Continuidad para otro chat:** Owner autorizó B2, commit/push a main y mantener el plan. Entrega B2 y evidencia de checks/publicación: [PR #47](https://github.com/simonbravin/bloqer-v2/pull/47). Base publicada: `8e0a52f`, PR #46, con sus tres observaciones de revisión corregidas. Contrato D-151/ADR-022 aprobado; el número llegará próximamente. No volver a pedir aprobación de ese contrato ni activar envíos por interpretar la autorización de desarrollo como permiso para mensajes a terceros.

**Implementado en B2:** acceso **WhatsApp y seguimiento** desde la OC; diagnóstico cuando falta configuración; consulta de plantilla aprobada de Meta por nombre/idioma; variables explícitas y vista previa del mensaje; PDF comercial B1 privado e inmutable, original visible y reutilización idempotente ante interrupciones; confirmación explícita; media por bytes y un solo POST de mensaje por intento; historial paginado, estados externos, reintento manual únicamente de rechazos confirmados. Se revalidan empresa/obra, permisos, proveedor, consentimiento, OC, datos comerciales, plantilla y hash del archivo. Un resultado incierto conserva evidencia y no se reenvía. El estado operativo/financiero de la compra no cambia por el envío.

**Alcance técnico:** sin migraciones, estados, dependencias ni scheduler nuevos. Snapshot JSON versión 2 compatible con versión 1. El renderer comercial se compone desde web, sin ciclo services → report-pdf. Este corte admite encabezado DOCUMENT, cuerpo posicional y pie estático, sin botones; una plantilla incompatible se rechaza antes del mensaje. UI, Guía §9.2/§22, Help y knowledge AI se actualizan juntos.

**Verificación:** seis pruebas de plantilla/media y cuatro de PDF pasan localmente, incluida igualdad exacta de bytes al repetir el mismo snapshot. Nueve casos B2 añadidos a la suite SQL descartable cubren concurrencia, interrupción tras guardar PDF, preview, rechazo/incertidumbre, archivo alterado, revocación antes de subir media y antes de enviar, y empresa ajena. Smoke autenticado comprueba entrada desde la OC, canal apagado e historial en tres tamaños. Ejecución integral de SQL, tipos, navegador, build y publicación se acredita en el PR de B2; no equivale a piloto externo.

**Pendiente de operación real:** número y cuenta Meta, credencial válida, plantilla aprobada, webhook suscripto y destinatarios expresamente autorizados para el piloto. Canal apagado por defecto; no se configuraron secretos ni se enviaron mensajes reales. Los conectores Neon/Vercel no exponen este proyecto en la sesión; la evidencia de despliegue se toma del estado Vercel del commit y del CI, que valida el target productivo y el schema existente.

**Próximo paso: B3.** Avisos de aprobación con enlace autenticado, opt-in, audiencia y permisos vigentes; descartar resueltos antes de enviar. Precisar y documentar el disparador efectivo sobre la entrega durable, sin modificar horarios de email. El número pendiente no impide ese desarrollo. Después, piloto controlado cuando estén los activos reales; B4 incorpora respuestas de proveedor y baja automática con revisión interna.

**Lo restante para terminar A–J (mantiene §28):**

| Frente | Qué queda |
|---|---|
| Canales / fiabilidad | B3, B4, piloto WhatsApp; recuperación del email P-EMAIL-06; cuotas compartidas IA; monitoreo y recuperación operativa |
| Notificaciones | Relevancia por rol/obra, supresión de resueltas/repetidas y validación de recepción efectiva |
| Documentos / compras | Lotes, dedupe Q-093, alta recuperable Q-094, remitos → recepción propuesta, ampliar cotizaciones y cerrar pilotos A2/E1/E2 |
| Finanzas | Casos documentados Q-061/062/063/076 y validación por caso; no alterar reglas sin su decisión correspondiente |
| Audio / obra | Piloto de SC por audio, partes asistidos, borradores offline y consultas documentales privadas con referencias |
| Contratos / clientes | RFI, cambios contractuales, portal limitado y dossier; contratos de dominio pendientes |
| Integraciones | Correo de ingreso documental, API y webhooks con permisos/recuperación; cada integración externa requiere caso concreto |
| Cierre operativo | Calidad de datos, pilotos por rol, capacitación, límites/errores visibles y prueba de recuperación; backup externo sigue postergado y MCP sigue como expansión posterior |

No presentar B2 publicado como WhatsApp completo ni como cierre de todo el programa. Conservar separadas implementación, despliegue y activación/piloto.

**Correcciones de estabilidad durante B2 (checks en el PR):** navegación completa de documento al entrar/salir de WhatsApp y después de acciones administrativas, conservando empresa y resultado; no se depende de que una transición RSC posterior a la mutación se aplique. Las pruebas esperan el resultado visible, no EOF del stream RSC (su lector puede cancelarlo después de consumirlo). El CI también reprodujo una vista demorada al desconciliar: match/unmatch ahora devuelven sesión y candidatos autorizados, aplicados directamente y protegidos contra una respuesta anterior por updatedAt. Sin cambios de importes, reglas ni permisos financieros.

<a id="whatsapp-b3"></a>

## 33. B3 — aviso de aprobación de OC y continuidad — 29/11/2026

**Base confirmada:** B2 integrado en `main 00f6fab`, PR #47, despliegue Vercel confirmado. Entrega B3 y evidencia de CI/publicación: [PR #48](https://github.com/simonbravin/bloqer-v2/pull/48). Owner autorizó continuar y reiteró que las autorizaciones de desarrollo, Node/GitHub y publicación del proyecto no deben volver a pedirse. D-151/ADR-022 sigue aprobado. Solo un bloqueo técnico real de acceso exige intervención; no equivale a permiso para activar cuentas o enviar mensajes a terceros.

**Alcance de B3 en esta entrega:** desde una OC pendiente, **Avisar aprobación por WhatsApp** prepara y confirma un aviso para un miembro que haya consentido el canal y siga habilitado para aprobar. Plantilla aprobada, texto/botón revisados, enlace HTTPS al origen configurado y ficha autenticada. Reutiliza la audiencia persistida, pero vuelve a comprobar membresía, empresa, obra, módulo, umbral y segregación con los servicios de Compras. Aprobación resuelta o revocación cancela el aviso pendiente al despachar; no se ejecuta una aprobación por mensaje, lectura ni GET.

**Disparador y límites:** confirmación explícita desde la OC, como el dispatcher inicial de D-151. No se envía al cambiar la OC a pendiente ni desde un cron. No se modifica el email ni sus horarios. Automatización periódica y otros tipos de aprobación siguen pendientes y deben conservarse en el backlog B3/C; no presentar este corte como avisos automáticos universales. B4 tampoco está implementado.

**Fiabilidad:** una intención por notificación vigente aunque dos navegadores usen requestKey distinta; intentos persistidos, exclusión, comprobación de plantilla y permisos antes del POST. Resultado incierto/aceptado no se reenvía. Rechazo confirmado admite reintento explícito. Preparación sin actividad o rechazo puede descartarse para volver a revisar; nunca se descarta un efecto externo incierto. Historial y destinatarios paginados, con recuperación de revisión por URL. Reutiliza tablas/estados existentes, sin migraciones ni dependencias nuevas; snapshot JSON v3 compatible con anteriores.

**Verificación y publicación:** cuatro pruebas nuevas de plantilla/enlace y ocho escenarios SQL B3 cubren concurrencia, dedupe entre navegadores, resueltos/archivados/leídos, revocación durante consulta de plantilla, umbral/segregación/empresa/obra/rol, descarte, rechazo/incertidumbre y aislamiento. El smoke autenticado amplía el recorrido OC → avisos → historial → OC en escritorio/tablet/celular. Resultado de ejecución, commit y despliegue se registra en el PR de esta entrega; agregar pruebas no implica que hayan pasado. Guía, Help e índice AI se actualizan juntos.

**Configuración/piloto pendientes:** número, cuenta/credencial Meta, plantilla de OC y de aviso aprobadas, webhook suscripto, destino autorizado y prueba externa controlada. Canal apagado por defecto; esta entrega no activa configuración ni envía mensajes reales.

**Próximo paso:** B4, definir la recepción de respuestas y baja automática sobre el contrato existente antes de ampliar persistencia, y desarrollar el recorrido revisable. Cuando estén los activos Meta, ejecutar el piloto B2/B3 sin esperar el cierre de todo A–J. La automatización de B3 necesita definir su configuración/disparador efectivo antes de declararla disponible.

**Resto completo del plan:** se mantiene §28 y la tabla de §32: recuperación email P-EMAIL-06 y cuotas IA compartidas; notificaciones por rol/obra y supresión de resueltas/repetidas; lotes, dedupe Q-093, alta recuperable Q-094, remitos y pilotos A2/E1/E2; finanzas Q-061/062/063/076; audio/partes/offline y consultas documentales privadas; contratos/RFI/cambios/portal/dossier; correo de ingreso/API/webhooks; datos maestros, pilotos por rol y recuperación. Backup externo continúa postergado y MCP es expansión posterior. No hay porcentaje global de cierre por sumar este recorrido.

## 34. Corrección del build y preparación B4 — 29/11/2026

**Base:** B3 integrado en `main 402eac2`, [PR #48](https://github.com/simonbravin/bloqer-v2/pull/48). CI completo aprobado, incluidas 32 pruebas SQL de WhatsApp y smoke público/autenticado. El despliegue productivo falló por OOM/137 durante lint/typecheck, después de compilar y validar migraciones/schema de producción. El Owner aportó el log y pidió corregir y continuar con B4.

**Corrección:** [PR #49](https://github.com/simonbravin/bloqer-v2/pull/49) activa el worker de Webpack y la optimización de memoria de Next 15; el hook de Prisma deshabilitaba el worker por defecto. Conserva ESLint/tipos y no cambia DB, dependencias ni capacidad contratada. La evidencia final de CI, merge y Vercel se registra en ese PR; no confundir preview con producción.

**B4 revisable:** [PR #50](https://github.com/simonbravin/bloqer-v2/pull/50), [contrato de respuestas y baja](./08-architecture/WHATSAPP_INBOUND_CONTRACT.md), ADR-023 y Q-100. Propone una raíz de recepción por tenant/empresa, texto mínimo inmutable, asociación comprobada a una entrega, revisión interna y baja exacta `BAJA`/`STOP`. La recepción no altera compras ni envía respuestas automáticas. D-151 excluyó el texto B4 del schema inicial, por lo que se consulta esta ampliación específica una vez, sin volver a pedir permisos de herramientas o publicación ya otorgados.

**Trabajo independiente preparado:** normalizador del protocolo de mensajes entrantes y ocho pruebas nuevas; reconoce texto y etiquetas de botón/lista, conserva solo metadatos de otros tipos, admite BSUID sin teléfono y descarta IDs/fechas/textos inválidos. No está conectado al endpoint ni exportado públicamente; no escribe DB, aplica bajas, descarga medios ni llama a Meta. Sin impacto en Guía/Help/knowledge mientras no exista el flujo funcional. El PR acredita validación integral; pruebas sintéticas no equivalen a recepción real.

**Siguiente tramo:** con el contrato resuelto, trasladar el modelo a los documentos canónicos, implementar migración/repositorio/servicios/bandeja/vínculo/revisión, actualizar ayuda y validar concurrencia/aislamiento con SQL y navegador. Mantener pendiente el piloto real y el resto completo de §33, incluida automatización B3; MCP y backup externo conservan su alcance diferido.

<a id="whatsapp-b4"></a>

## 35. B4 completo en código y relevancia de aprobaciones — 30/11/2026

**Autorización y continuidad:** el Owner pidió «completa b4, whtsapp aun no tengo numero asi que que quede todo armado. desarrolla resto de programa». Queda aprobado el contrato presentado en §34: Q-100 → D-152, ADR-023 aceptado. Las autorizaciones de desarrollo, commit/push y publicación del proyecto siguen vigentes; no volver a pedir acceso a GitHub/Node ya concedido. La ausencia de número impide activar y pilotear WhatsApp, no construir ni verificar el resto.

**B4 implementado:** raíz `WhatsAppInboundMessage` con tenant/empresa, migración aditiva y claves compuestas que impiden vincular otra conexión. Webhook firmado sobre bytes, texto mínimo inmutable, dedupe por conexión/ID y conflicto explícito de payload. Asociación por mensaje citado y remitente comprobado; asociación manual restringida a envíos anteriores compatibles. Recuperación por cursor en lotes de 100, sin que huérfanos antiguos bloqueen los posteriores. Bandeja administrativa y consulta/revisión desde la OC, filtros, páginas y edición concurrente controlada por versión. Estados internos Por revisar/Revisada/Descartada sin modificar compras. Baja exacta BAJA/STOP para consentimientos anteriores al mensaje; no revoca un consentimiento posterior, descarga medios ni responde automáticamente.

**C1/C3, recorrido de aprobación de OC:** campana e inbox separan «Estado actual» de «Aviso recibido». La acción se calcula con estado, membresía, empresa/obra, módulo y política vigentes: «Revisar aprobación» cuando procede y «Ver orden de compra» cuando sólo corresponde consultar. Avisos leídos o archivados conservan su semántica; no se inventa una supresión, agrupación o escalamiento general. No hay cambio de cron, horario, enums ni persistencia de notificaciones. La política de aprobación se comparte sin duplicar reglas financieras.

**Verificación:** pruebas mantenidas de protocolo/política/esquema, diez escenarios SQL B4 añadidos a la suite descartable y smoke autenticado en escritorio/tablet/celular. Incluye duplicados/conflictos, empresa/conexión/obra ajenas, BSUID, baja/consentimiento posterior, versión concurrente, cursor, canal desactivado y texto externo literal. C1/C3 añade regresiones de listado/campana/política. Guía, Help, documentación canónica e índice AI se actualizan juntos. El PR de esta entrega registra los resultados efectivos de CI y despliegue; la existencia de pruebas no se toma como evidencia de ejecución ni como piloto de Meta.

**WhatsApp pendiente:** número y cuenta Meta, credenciales, plantillas aprobadas, suscripción del webhook y prueba con destinatarios autorizados. La implementación queda desactivada por defecto y no envía mensajes reales durante desarrollo. Automatización periódica de B3 y otras clases de aprobación conservan su alcance pendiente; B3 actual tiene confirmación explícita desde la OC.

**Siguientes recorridos independientes:** A3/E4, leer un remito y preparar una recepción DRAFT con correspondencia manual de líneas, unidades/cantidades/fecha/depósito revisados y original adjunto; la confirmación del ingreso conserva su paso separado. D2, preparar campos descriptivos de un parte desde texto/audio/foto, revisar y guardar por el flujo existente, sin inferir avances, consumos ni identidades. Reutilizar permisos, estados e idempotencia actuales; no ampliar modelos financieros por analogía.

**Restante completo del programa:**

| Frente | Trabajo pendiente y dependencia real |
|---|---|
| A / E | A3/E4 siguiente; A1 lotes, A4 duplicados y reanudación durable dependen de Q-093/Q-094. Pilotos A2/E1/E2, captura guiada y ampliaciones de documentos conservan su alcance |
| B / C | Piloto WhatsApp cuando esté el número; disparador periódico B3, otras aprobaciones, agrupación/escalamiento con política explícita, recepción efectiva del resumen diario |
| D / G | D2 siguiente; audio real, borrador offline con conflicto/revalidación, índice privado con citas y permisos, observaciones/inspecciones con dominio aprobado |
| F | Q-061 históricos, Q-062 factura multi-OC, Q-063 anticipos y representación del cierre parcial ya autorizado por Q-076/D-128; no volver a preguntar su alcance aprobado |
| H | RFI Q-006, contratos/adendas Q-057, portal Q-014, dossier y garantías; precisar cada contrato antes de persistencia nueva |
| I | Correo documental sobre A1/A4; API/webhooks para integrador y caso elegidos, credenciales revocables y recuperación. MCP posterior; fiscal/bancos/BIM con iniciativa propia |
| J | P-EMAIL-06 recuperación sin reenvío incierto; P-AI-QUOTA-01 cuota compartida; calidad de datos, pilotos por rol y adopción. Backup externo continúa postergado |

El desarrollo continúa por recorridos completos mientras se resuelven las decisiones nuevas que realmente los bloquean. No se declara cerrado todo A–J por terminar B4 ni se informa un porcentaje arbitrario.

## 36. Remitos, partes asistidos y confirmación de email — 30/11/2026

**Entrega y evidencia:** [PR #51](https://github.com/simonbravin/bloqer-v2/pull/51) reúne B4/C1-C3 y estos recorridos en commits separados. El primer CI aprobó 41/42 casos SQL de WhatsApp; se corrigió el aislamiento del caso de dos consentimientos del mismo teléfono. La revisión automática agregó un caso SQL de precisión temporal: creación/despacho se comparan con el segundo informado por Meta, sin ampliar el corte de consentimiento para bajas. Los resultados finales de CI, merge y despliegue quedan en ese PR, sin sustituir los pilotos reales.

**A3/E4 implementado:** archivo de remito a propuesta efímera con permiso vigente de OC/obra/empresa antes de IA. El usuario relaciona o excluye cada renglón y revisa unidades, cantidad, fecha y depósito. No se infieren IDs ni convierten unidades. Fecha desconocida vacía, líneas no incluidas en cero y aprobación de lectura invalidada al editar datos. Sólo se crea DRAFT con el servicio e idempotencia existentes. El original se adjunta al mismo borrador; un error de carga no habilita otra creación. La alternativa manual conserva el original.

**Correcciones del recorrido existente:** el callback de adjuntos ahora funciona también cuando se omite `mode` en la creación. Al reabrir un DRAFT, las líneas no guardadas conservan cero en vez de tomar todo el saldo pendiente. Las pruebas ejercitan handlers reales con dependencias simuladas y el smoke comprueba creación, adjunto fallido/reintento y recarga de cantidades parciales.

**D2 implementado:** preparación opcional del encabezado del parte desde relato, transcripción corregible o foto de anotaciones legibles. Revisión antes de usar la propuesta, fecha ausente vacía y ninguna fila de EDT/consumo/avance generada. El relato y la foto se conservan para continuar manualmente; adjuntar la foto es una acción explícita. Crear parte mantiene el flujo DRAFT/idempotencia actual, separado de envío/aprobación. Una respuesta tardía no pisa la edición manual. No se presenta como offline.

**Fiabilidad de email:** corregido el reintento de persistencia de una aceptación conocida, aunque falle la primera escritura del ID. Se repite exclusivamente la escritura local; el proveedor recibe un solo POST. Las reglas anteriores de incertidumbre y expiración siguen vigentes hasta resolver [P-EMAIL-06 / contrato revisable](./08-architecture/EMAIL_DIGEST_RECOVERY_CONTRACT.md). La propuesta conserva los envíos inciertos como «Sin confirmar» y evita repetir esa identidad diaria; se consultó porque acepta perder potencialmente el resumen de ese día antes que duplicarlo. No es una solicitud de acceso a herramientas.

**Validación y activación:** pruebas locales de extracción, permisos, HTTP, revisión, cancelación, cantidades y recuperación; tipos y lint sin errores. Smoke autenticado de A3/D2 agregado para escritorio/tablet/celular, con DB descartable e IA/almacenamiento simulados. CI y publicación se acreditan en el PR de esta entrega. Nuevas banderas `BLOQER_AI_PURCHASE_RECEIPT_PREVIEW_ENABLED` y `BLOQER_AI_JOBSITE_LOG_PREVIEW_ENABLED` apagadas por defecto y sujetas a gates generales/producción de IA. No se activan credenciales ni se contactan proveedores reales para estas pruebas. Guía, módulos, Help e índice AI se actualizan juntos.

**Qué sigue y qué falta:** §35 conserva todo el programa A–J. Estos recorridos cierran el desarrollo acotado de A3/E4 y D2, no sus pilotos reales ni offline. Próximas decisiones nuevas: P-EMAIL-06, cuota compartida P-AI-QUOTA-01, dedupe Q-093 y alta recuperable Q-094 para lotes; luego casos financieros, RFI/contratos/portal y dominio de inspecciones. Pilotos y configuración de funciones ya desarrolladas pueden avanzar en paralelo cuando estén sus activos. WhatsApp espera el número; backup externo y MCP siguen diferidos.

<a id="audio-directorio"></a>

## 37. Grabación directa de partes y revisión de datos de contacto — 30/11/2026

**D2, grabación desde el dispositivo:** el preparador permite grabar un relato de hasta 60 segundos y 3 MiB con el mismo control de captura local de las solicitudes de compra D1. El audio se puede escuchar y sólo se envía al elegir **Transcribir audio**; después se corrige el relato y se revisa la propuesta. Cancelar, continuar manualmente o salir liberan el micrófono e invalidan respuestas tardías. Si falta soporte o permiso, siguen disponibles el archivo y el texto. No cambia la persistencia del parte ni sus pasos de creación, envío y aprobación. Se conservan las banderas de IA existentes, apagadas por defecto para este preparador.

**J2, diagnóstico factual inicial del Directorio:** **Sin email** y **Sin teléfono** seleccionan valores almacenados nulos o vacíos. Juntos exigen ambos ausentes y se combinan con rol, estado y búsqueda antes del conteo y la paginación. El alcance compartido por tenant no cambia. **Editar** en tabla y tarjetas abre la edición habitual sólo con permiso. Los campos siguen siendo opcionales; no se evalúa su validez ni se fusionan contactos, y tener un dato cargado no acredita consentimiento para comunicaciones. La calidad avanzada de maestros y el seguimiento de adopción continúan pendientes.

**Verificación:** regresiones del grabador compartido D1/D2, permiso denegado, cancelación, eventos tardíos, límites y formulario manual; smoke autenticado en tres tamaños con micrófono simulado y transcripción explícita. Directorio cubre filtro/query, permisos, cambios rápidos de búsqueda, paginación y navegación atrás; su auditoría SQL mantenida se incorpora al mismo entorno descartable de CI. Guía, módulos, Help e índice AI se actualizan juntos. Los resultados ejecutados y la publicación constan en el PR de esta entrega; estas pruebas no sustituyen el piloto de micrófono y proveedor reales.

**Continuidad:** las decisiones propuestas de P-EMAIL-06 y Q-093/Q-094 siguen pendientes. El contrato de lotes, detección de duplicados y recuperación durable está disponible en [PR #52](https://github.com/simonbravin/bloqer-v2/pull/52), separado del código publicado y sin aprobar nuevos campos por inferencia. §35 mantiene los restantes A–J; estas mejoras no cierran finanzas avanzadas, trabajo offline, contratos/portal, integraciones ni pilotos externos. WhatsApp permanece preparado y desactivado hasta contar con el número y los activos Meta.

## 38. Recuperación del resumen diario — 30/11/2026

Continuación solicitada por el Owner tras presentar el contrato P-EMAIL-06. D-153 adopta el criterio recomendado: no repetir identidades diarias inciertas y conciliar aceptaciones ya persistidas sin otro POST. Los históricos sin evidencia también bloquean, aunque no estén entre los diez últimos intentos. El historial distingue Sin confirmar y Pendiente de registro; 15 minutos es un umbral de revisión, no de liberación. El día siguiente mantiene su programación. Reserva transaccional, alcance por tenant y escrituras condicionales preservan concurrencia y aceptación.

Pruebas y publicación se registran en el PR de esta entrega; no declarar cerrado un piloto real por tests simulados. Los agentes auxiliares no pudieron continuar por límite de uso; el desarrollo de esta entrega se retomó directamente. No se volvió a solicitar autorización de Node/GitHub. El resto del programa sigue en §35–37; el contrato documental de PR52 aún no está implementado.

## 39. A1/A4 aprobado — 30/11/2026

D-154 / ADR-024 / Q-093 y Q-094 resueltas por el Owner («ok procede»). Se desarrolla ingreso documental durable INVOICE ARS: lotes de 20, originales verificados, revisión versionada, advertencias no bloqueantes y alta DRAFT recuperable. Se preservan las rutas manuales existentes mientras se valida el circuito nuevo. Implementación en [PR #54](https://github.com/simonbravin/bloqer-v2/pull/54): bandeja por empresa/obra, guardado de revisión entre dispositivos, conflicto explícito de edición, original adoptado por el borrador y recuperación del resultado sin volver a crear. Guía, Help e índice AI se actualizan juntos. SQL descartable, restauración, lint, tipos, suites unitarias, índice, build y smoke público aprobados en CI; se ajusta el selector del smoke autenticado para distinguir la advertencia de conflicto del anunciador de rutas de Next. El PR registra la ejecución final y el despliegue; esta nota no los anticipa. WhatsApp continúa apagado hasta contar con número/configuración Meta. Los restantes alcances A–J y pilotos reales siguen según §35–38; no se declaran terminados por esta entrega.

## 40. Entrega A1/A4 y diseño de cierre de saldo de OC — 30/11/2026

**A1/A4 publicado:** [PR #54](https://github.com/simonbravin/bloqer-v2/pull/54), main fc24f4e. CI #680 aprobada: SQL/restore/lint/tipos/unitarias/índice/build, 15 recorridos públicos y 107 autenticados, con una omisión configurada preexistente. Despliegue de producción confirmado por Vercel. PR #52 cerrado al incorporar su contrato. El primer ingreso documental INVOICE ARS está entregado; las ampliaciones y pilotos siguen separados.

**Siguiente trabajo realizado:** [contrato concreto de cierre del saldo de OC](./08-architecture/PURCHASE_ORDER_PARTIAL_CLOSE_CONTRACT.md), fórmulas propuestas y ADR-025, sobre código publicado. Se propone cerrar el saldo completo, conservar recibido/facturado/pagado, reducir compromiso vigente, reabrir con motivo antes de recepciones/reversas y mantener adjudicación SC. Inventario de reportes, abastecimiento, alertas, PDF/WhatsApp, datos persistidos, transacciones y pruebas incluido. No hay runtime ni migración de cierre todavía: D-128 requiere decisión sobre su efecto financiero y representación; la autorización de Node/GitHub sigue vigente.

**Continuidad:** resolver esta única propuesta concreta y, si se acepta, implementar el recorrido completo con Guía/Help/AI, SQL y navegador, publicación y verificación productiva. No declarar hecho BR-PUR-013 por tener diseño. El resto A-J de §§35–39 y los pilotos reales se mantienen, incluidos número/activos Meta para WhatsApp, cuotas IA, offline, finanzas avanzadas, contratos/portal e integraciones. Backup externo y MCP continúan diferidos.


## 41. Cierre y reapertura de saldo OC — D-155, 30/11/2026

Owner aprobó expresamente el criterio íntegro de PR #55 y sus cambios UX/UI. ADR-025 aceptado. Implementación preparada: modelo/migración aditivos, snapshots exactos, cierre/reapertura con revisión e idempotencia, guards de recepción/anulación, compromiso/cobertura y curvas por fecha, pendientes/alertas, PDF/WhatsApp, interfaz responsive e historial, guía/help/AI. Sin cambiar originales, obligaciones o adjudicaciones SC.

CI #689 confirmó los siete casos SQL del cierre, restauración, lint y tipos del monorepo; la suite web falló en diez casos porque faltaba la nueva consulta de historial en su fixture. Vercel falló en el contrato inferido de las respuestas de revisión/confirmación: podía incluir error undefined. Se corrigen los tipos de retorno explícitos y el fixture, sin cambiar reglas financieras. Verificación local de la corrección: 26/26 casos de pantallas y typecheck estricto del alcance web aprobados. Build completo, suites y navegador escritorio/tablet/celular quedan sujetos a la nueva ejecución de CI. No acreditar despliegue hasta verificar CI y el commit integrado en producción. WhatsApp continúa apagado hasta disponer de número/Meta y piloto autorizado. El resto A–J conserva pendientes de §40; no se da por finalizada la serie.


Revisión UX adicional: con saldo cerrado, el panel de cierre reemplaza la barra que seguía indicando Recibir. Al reabrir se restituye la barra; el estado físico original, la facturación y los pagos se conservan. Guía/Help/AI alineados. Regresión de pantalla ampliada: 27/27 casos aprobados, tipos estrictos aprobados e índice AI verificado (688 fragmentos).


CI #697 aprobó SQL/restauración, lint/tipos, unitarias, índice, build y 15 recorridos públicos. El smoke autenticado aprobó 108 y detectó dos fallos de actualización tras reabrir en escritorio/tablet; teléfono, incluida recuperación de respuesta perdida, pasó. Se elimina el refresh cliente redundante después de una mutación exitosa: la server action ya revalida el detalle y entrega el árbol actualizado. Se conserva el refresh ante rechazo conocido, donde no hubo revalidación del servidor. El smoke exige estado y acción de recepción actualizados antes de recargar. Resultados finales de la nueva corrida, integración y despliegue se acreditan en PR #55; esta nota no los anticipa.

CI #699 mantuvo verdes SQL/build/unitarias y 108 recorridos autenticados, pero confirmó que quitar el refresh redundante no bastaba para sincronizar la pantalla. Se consolida el panel sobre useProcurementAction, el controlador ya utilizado por confirmar/aprobar/autorizar OC: transición React pendiente hasta aplicar el árbol del servidor y bloqueo inmediato de doble ejecución. Se conservan la clave recuperable y los errores propios del cierre. El smoke espera controles habilitados después de la actualización antes de sus recargas de comprobación; no amplía timeouts ni omite aserciones. La publicación sigue pendiente del resultado de CI del nuevo commit.

### Estabilización del render y de CI — 30/11/2026

La validación SQL y financiera está aprobada; la publicación sigue bloqueada por el smoke de cierre/reapertura. Las corridas #699/#701 mostraron respuestas correctas del servidor sin aplicar inmediatamente el árbol actualizado. El cambio de controlador y la eliminación del refresh redundante no resolvieron el problema. Se conserva una prueba focal en escritorio/tablet/teléfono, incluida respuesta perdida y recuperación con la misma clave, con evidencia de consola/fin de respuesta y controles visibles.

La versión Next 15.5.29 integra React canary de agosto de 2025. El fallo upstream [Next #86055](https://github.com/vercel/next.js/issues/86055) corresponde a una transición suspendida cuyo ping de resolución se pierde; [React #36134](https://github.com/react/react/pull/36134) lo corrige y Next lo incorpora desde la línea 16.3. Se prepara Next **16.4.5**, versión estable con las correcciones de seguridad vigentes, para web y Auth. Se conserva Webpack explícitamente, el plugin Prisma, las APIs asíncronas y el lint dedicado existente. Se actualizan únicamente su grafo runtime y lockfile; no se agrega una dependencia directa ni se altera arquitectura, persistencia o reglas financieras. El lockfile se valida con pnpm 9.15.0 en modo frozen/offline; instalación real, build y recorridos se acreditan en CI, no por esa validación local.

CI se ejecuta por `pull_request` en ramas de revisión y por `push` a `main`. Esto evita las dos ejecuciones competidoras de cada push al PR, manteniendo la cancelación de revisiones obsoletas y todos los controles. El smoke focal corre antes del resto de recorridos; no se amplían timeouts ni se omiten controles para conseguir verde.

**Pendiente para entregar este bloque:** verificar la corrección en el smoke focal, completar la suite integral y publicar/verificar el commit y migración productivos. El resultado de cada corrida queda en PR #55. El resto del programa A–J continúa según §40; WhatsApp permanece apagado hasta contar con número/Meta.

CI #704 confirmó instalación, SQL/restauración, lint, tipos, suites e índice y build con Next 16.4.5; Vercel Preview también quedó Ready. El smoke público detectó una suposición de tests: construían URL sin base a partir de Location, que ahora puede ser relativo. Se resuelve contra la URL de la respuesta y se exige además mismo origen, manteniendo 307, login, callback y protección del contenido. Se cubren también las aserciones equivalentes del piloto documental autenticado. Los grupos de navegador independientes continúan aunque falle otro grupo, siempre tras build y Chromium exitosos; el job conserva cualquier fallo y adjunta las trazas del cierre. La corrección del render sigue pendiente de acreditar con el smoke focal y la publicación no está realizada.


## 42. Cierre publicado y siguiente contrato — 01/12/2026

**D-155 entregado:** [PR #55](https://github.com/simonbravin/bloqer-v2/pull/55) integrado en main `c675d4e38f80674e4352217280398374f0d40074`. [CI #705 del PR](https://github.com/simonbravin/bloqer-v2/actions/runs/46567860145) y [CI #706 de main](https://github.com/simonbravin/bloqer-v2/actions/runs/46570188346) exitosas; estado Vercel exitoso para ese commit y [despliegue de producción](https://vercel.com/simons-projects-6be5b5cc/bloqer-v2-web/EayWvG4j6DPTywmkzx5C3qZQbeeM). Esta evidencia reemplaza los pendientes de publicación históricos de §41.

**Validación ejecutada:** SQL aislado de cierre/concurrencia/restauración, tipos/lint/build, 2.143 pruebas unitarias de servicios y 125 recorridos de navegador aprobados (15 públicos, 3 focales de cierre y 107 autenticados restantes). Una omisión preexistente en servicios y otra en el smoke autenticado se mantienen visibles. El recorrido focal acredita cierre/reapertura sin depender del refresco periódico, escritorio/tablet/teléfono y recuperación de respuesta perdida. Ninguna prueba modifica documentos productivos ni sustituye el piloto real por rol.

**CI y render corregidos:** Next 16.4.5 con Webpack conserva el plugin Prisma e incorpora la corrección React de transición suspendida. Los redirects relativos se verifican contra el origen correcto. Una ejecución por PR y otra al integrar en main, con cancelación de revisiones obsoletas; se eliminaron las corridas duplicadas de push a ramas de revisión sin omitir controles. Vercel ejecuta migración y verificación SQL obligatoria sin caché del build de database. El conector de Neon/Vercel no ofreció acceso directo al proyecto en esta sesión: la evidencia productiva disponible es el estado oficial Vercel del commit junto con ese verificador obligatorio, no una consulta manual independiente de SQL.

**Siguiente bloque preparado:** [AI_SHARED_QUOTA_CONTRACT.md](./08-architecture/AI_SHARED_QUOTA_CONTRACT.md), Q-101 / ADR-026 propuestos. Inventario de seis entradas, dos contadores con tenant obligatorio, transacción atómica, ventanas, fallos/reintentos, migración, UX y aceptación. Recomendación: Neon existente, límites actuales 20/minuto por usuario y 200/hora por tenant, sin liberar admisiones inciertas y sin llamar IA cuando el contador falla. La aprobación de Node/GitHub sigue vigente; esta decisión se refiere a persistencia y política de producto. No se implementa ni migra por la sola preparación del contrato.

**Actualización 01/12:** cierre de OC D-155 y cuota IA D-156 entregados. La aprobación/implementación pendiente de este corte histórico queda reemplazada por §43–44. Los siete frentes siguientes conservan trabajo, contratos específicos y pilotos reales; no se estima un porcentaje global sin alcance cerrado.

| Frente restante | Alcance que sigue pendiente al 01/12/2026 |
|---|---|
| Documentos y compras | Ampliaciones y pilotos de A/E; A1/A4, A3/E4 y cierre de OC ya entregados |
| Comunicaciones | Número/activos Meta y piloto WhatsApp; periodicidad B3, otras aprobaciones y políticas de agrupación/escalamiento; recepción real de email |
| Obra e IA | Offline/conflictos, índice privado y permisos, dominio de inspecciones; D1/D2 ya entregados, pilotos de audio real pendientes |
| Finanzas | Q-061 históricos, Q-062 factura multi-OC y Q-063 anticipos; sin reabrir D-155 |
| Contratos y portal | RFI Q-006, contratos/adendas Q-057, portal Q-014, dossier y garantías según contrato específico |
| Integraciones | Correo documental, API/webhooks para un caso elegido, credenciales y recuperación; MCP diferido |
| Calidad y adopción | Calidad avanzada de datos y pilotos por rol; cuota IA D-156 entregada; backup externo postergado |

WhatsApp sigue preparado y desactivado hasta contar con número, activos Meta y piloto autorizado. No se declara terminado el programa completo por cerrar D-155.


## 43. Cuotas IA aprobadas e implementación — 01/12/2026

El Owner aprobó íntegramente PR #56. D-156 / ADR-026 / Q-101 resuelta. Se agregan dos contadores técnicos con tenant obligatorio y FK de membresía; ventanas de 60/3.600 segundos con reloj SQL, admisión atómica y sin devolución posterior. Las seis rutas usan la misma cuota desde services, después de permisos/validación; contador incierto o caído devuelve 503 sin iniciar proveedor. Web traduce errores, conserva las entradas y bloquea sólo IA durante Retry-After; chat, formularios e ingreso documental mantienen reintento explícito y alternativa manual. Guía, Help, ERD e índice alineados.

**Entrega verificada:** [PR #56](https://github.com/simonbravin/bloqer-v2/pull/56) integrado en `454ff5fd4d607698c9f1dd98eb6dc4ce29bda676`; [CI #711 del PR](https://github.com/simonbravin/bloqer-v2/actions/runs/46655607940) y [CI #712 de main](https://github.com/simonbravin/bloqer-v2/actions/runs/46659341996) exitosas; [despliegue productivo Vercel](https://vercel.com/simons-projects-6be5b5cc/bloqer-v2-web/39hVkW5dVst9j2YHyViKGAYgioVa) exitoso. Pasaron 2.151 unitarias TS y 32 pruebas MTS de servicios, 672 TS y 3 RSC de web, 9 pruebas SQL de cuota, restauración, tipos/lint/índice/build y 131 recorridos de navegador (15 públicos, 3 cierre, 113 autenticados restantes). Se conservan una omisión unitaria y una de navegador preexistentes. El build exige migración y verificación SQL del esquema; no se acredita inspección manual de la consola productiva ni piloto de IA con proveedor real. §42 conserva los restantes frentes A–J; WhatsApp sigue apagado y el presupuesto monetario IA no forma parte de D-156.


## 44. Cierre de los siete frentes: primer lote por roles — 01/12/2026

El Owner pidió sincronizar los últimos ajustes y comenzar los siete frentes siguiendo la recomendación de pilotos por rol. Se verificaron los 3.061 archivos de la base publicada `454ff5f`: 211 archivos locales actualizados y 164 faltantes recuperados, conservando resguardo de las versiones reemplazadas. La metadata Git del checkout local permanece en `71db5fd` por la restricción de escritura de la sesión; no representa la versión de los archivos sincronizados. No se publica un diff masivo contra ese HEAD antiguo.

**Primer resultado implementado:** el detalle de ingreso AP ocultaba toda la revisión a quien tenía consulta sin edición. Ahora muestra datos guardados, aunque incompletos, con nombres de referencias restringidos al ámbito autorizado. Recuperar mantiene consulta; finalizar remite a la factura existente y deja de mostrar el aviso de revisión pendiente. Sin nuevas entidades, migraciones, reglas financieras, dependencias ni permisos. Guía/Help y catálogo IA acompañan el cambio.

**Validación de este lote:** se amplían las suites mantenidas de ingreso/cierre con lectores, editores, ADMIN, membresía revocada, referencias cruzadas, replay autorizado de factura existente y mutaciones denegadas. El navegador suma VIEWER y PM en los tres tamaños, consulta y recuperación sin controles de edición, negativos de Tesorería/Finanzas corporativas y cierre. Resultados ejecutados, SHA, CI y deploy se registran en [PR #57](https://github.com/simonbravin/bloqer-v2/pull/57); su estado y evidencia de entrega son la referencia vigente de este lote. CI #713 aprobó SQL/restauración, lint/tipos/unitarias/índice/build, 15 recorridos públicos, 3 de cierre y 118 autenticados. Un único caso VIEWER desktop falló al intentar cambiar de usuario borrando cookies mientras llegaban respuestas de OWNER. El piloto usa ahora contextos de navegador separados para los actores, conservando trazas y viewport del lector; no amplía tiempos ni omite aserciones. La nueva corrida y publicación se acreditan en el PR.

| Frente | Próximo cierre concreto | Pendiente posterior / dependencia |
|---|---|---|
| Documentos y compras | Consulta y recuperación por roles; después recorrido Compras → Finanzas → Depósito, original/recepción/cierre | Pilotos reales A/E y ampliaciones de tipos/monedas con contrato |
| Comunicaciones | Recorridos con canal apagado y checklist de aceptación/recepción | Número/Meta/plantillas/webhook, piloto externo; periodicidad B3 y otras aprobaciones/agrupación |
| Obra e IA | Piloto de propuesta → revisión → parte/SC DRAFT por roles de obra | Audio real; contrato offline/conflictos; índice privado e inspecciones |
| Finanzas | Piloto FINANCE/TREASURER de conciliación, factura y pago | Casos de regularización Q-061; contratos multi-OC Q-062 y anticipos Q-063 |
| Contratos y portal | Especificar primero RFI Q-006 con roles, respuesta, SLA y cierre | Contratos/adendas Q-057, portal Q-014, dossier/garantías |
| Integraciones | Especificar ingreso de correo reutilizando A1/A4 y elegir caso de integración | Credenciales revocables, API/webhooks y recuperación; MCP diferido |
| Calidad y adopción | Checklist vigente + evidencia por rol, sin confundir CI con UAT | Calidad avanzada de maestros y capacitación; backup externo postergado |

**Cuánto falta:** D-155 y D-156 están entregados. Los siete frentes completos siguen abiertos; este lote reduce la brecha de documentos/calidad y corrige instrucciones obsoletas. El cierre de entrega de este lote se acredita con CI, integración y despliegue en PR #57. Para el programa faltan los recorridos y dependencias del cuadro; no hay una fecha global verificable sin cerrar los contratos pendientes. Siguiente lote recomendado: Finanzas/Tesorería y Compras/Depósito sobre los flujos existentes, antes de agregar dominios nuevos.

## 45. Remito, factura y pago de una misma compra — 01/12/2026

Compras ya puede conservar la unidad del producto al preparar la OC. El ingreso documental muestra a cada rol la revisión guardada que tiene permiso de consultar. [Ingreso documental por rol](https://github.com/simonbravin/bloqer-v2/pull/57) · [Unidad de la orden](https://github.com/simonbravin/bloqer-v2/pull/58)

La prueba SQL del piloto recorre una compra de 100 unidades a $10. Compras crea, envía y confirma la OC con su partida EDT. Depósito adjunta el remito y confirma la recepción de 60 unidades. Finanzas recupera el remito, factura esa recepción y adjunta la factura original. Tesorería consulta esa factura y paga los $600 por transferencia. Los cuatro roles operan sobre la misma compra, con membresías y usuarios distintos.

Antes del cierre, con el saldo cerrado y después de reabrirlo, la prueba compara los dos archivos byte por byte y verifica sus responsables. Las 40 unidades pendientes pasan a cero al cerrar y vuelven al reabrir. Se conserva una entrada de stock de 60 unidades, un pago, un egreso de $600 y la cuenta por pagar saldada. La lectura de cada original exige acceso a su entidad. La suite usa PostgreSQL descartable y simula el almacenamiento de objetos en memoria. [Prueba de cierre y reapertura](../../packages/services/src/procurement/purchase-order-closure.live.test.ts)

Para la aceptación operativa quedan la prueba con sesión de producción de **Ingreso documental** y **Nueva orden de compra**, y el ensayo de las cuatro áreas con un remito, una factura y un extracto de muestra. El ensayo con operadores debe registrar los números de OC, recepción, factura, pago y conciliación de un único caso, además de comprobar la descarga de ambos originales en el entorno con almacenamiento habilitado. Los otros pendientes del programa continúan en el cuadro de §44.

## 46. Comunicaciones con el canal apagado — evidencia de recepción

El administrador de una empresa puede consultar sus envíos aceptados que siguen sin constancia de recepción y los que ya tienen entrega o lectura. La referencia del envío, el número de intento y las fechas permiten seguir el mismo caso aunque el número se desconecte. La consulta utiliza los registros existentes. La guía y el centro de ayuda incluyen el recorrido.

La [prueba de servicios con PostgreSQL](../../packages/services/src/communications/whatsapp-delivery.live.test.ts) verifica dos empresas, un reintento, una lectura tardía, duplicados y una entrega recibida fuera de orden. El [recorrido autenticado](../../apps/web/e2e/authenticated-smoke/whatsapp-settings.spec.ts) comprueba ambos filtros con tres envíos de prueba y el canal apagado en escritorio, tablet y teléfono.

Para aceptar la recepción externa hace falta una cuenta y un número de Meta habilitados, una plantilla aprobada, el webhook operativo y un destinatario con consentimiento. En un envío autorizado del piloto se registra la referencia, el intento y la aceptación. Luego se verifica en esa misma referencia **Entregado** o **Leído** con su fecha y se conserva la evidencia. Un registro que sólo muestre aceptación o envío queda pendiente de recepción.

La OC-005 queda reservada para el piloto de Compras, Depósito, Finanzas y Tesorería descrito en §45. El siguiente recorrido de §44 que puede avanzar sin credencial productiva es **Obra e IA**. Se acepta cuando un operador de obra genera una propuesta, un usuario autorizado revisa el contenido y se recupera el parte o la solicitud de compra en borrador con su referencia. El acceso autenticado a las dos pantallas productivas y los demás frentes de §44 siguen pendientes.

## 47. Obra e IA — de la solicitud del capataz a la revisión del jefe de obra

El capataz puede elegir la partida desde **Solicitudes de compra**, preparar una propuesta, corregirla y guardar el borrador con su propio usuario. El jefe de obra puede buscar ese número y comprobar los datos guardados de cada renglón, incluida su partida EDT en escritorio, tablet y teléfono.

El [piloto de navegador](../../apps/web/e2e/authenticated-smoke/purchase-request-audio.spec.ts) usa dos sesiones y PostgreSQL descartable. La transcripción y la propuesta son sintéticas. El capataz completa la unidad, cambia la cantidad propuesta de 2 a 3, vuelve a confirmar la revisión y guarda. El jefe de obra abre la misma SC desde el listado y coteja número, solicitante, partida **01.02 — Hormigón de fundación**, cantidad **3** y unidad **un**. La evidencia de cada ejecución incluye el identificador de la solicitud y capturas de ambas sesiones. La [prueba SQL](../../packages/services/src/procurement/purchase-requests-audit.live.test.ts) comprueba las asignaciones a la obra, el borrador sin envío y la ausencia de órdenes vinculadas.

El próximo cierre de Obra e IA es el **parte diario**. El capataz revisa el relato y la fecha, guarda el parte en borrador y el jefe de obra recupera la misma referencia desde Libro de obra para cotejar fecha y tareas. Quedan después la prueba de audio real y la aceptación por operadores. La OC-005 continúa reservada para las cuatro áreas. Las comprobaciones autenticadas de producción y los pendientes de los siete frentes siguen en §44–46.

## 48. Parte diario revisado por el capataz y recuperado por el jefe de obra

El [piloto de Libro de obra](../../apps/web/e2e/authenticated-smoke/jobsite-log-preparation.spec.ts) usa dos cuentas asignadas a la misma obra. El capataz corrige el relato del frente, vuelve a revisar la propuesta y cambia la fecha sugerida del 26 al **27 de noviembre de 2026**. Carga **3 m³ de excavación del sector norte** y **2 m³ de hormigonado de bases**, cada tarea en su partida, y guarda con **Crear parte**. El jefe filtra por fecha y estado en Libro de obra, abre el mismo identificador y coteja fecha, autor, relato, partidas y cantidades. El parte queda en **Borrador**.

La prueba local pasó en escritorio, tablet y teléfono. Las sesiones y el guardado usan la aplicación y PostgreSQL. La propuesta parte de texto de prueba y simula la respuesta de IA. El recorrido conserva capturas de ambos usuarios y la referencia de cada parte. La [guía operativa, §8.1](./GUIA_OPERATIVA_BLOQER_V2.md#81-procedimiento--parte-diario-libro-de-obra) incluye los pasos para repetirlo.

**Próximo cierre de Obra e IA.** Un capataz graba un relato de campo con el micrófono y el proveedor de transcripción habilitados para el piloto. Revisa la transcripción, corrige la propuesta y guarda. El jefe coteja la fecha y las tareas en ese mismo borrador. La aceptación registra la referencia del parte y el resultado de ambos operadores.

La **OC-005** sigue reservada para Compras, Depósito, Finanzas y Tesorería (§45). También siguen pendientes la verificación con sesión productiva de Ingreso documental y Nueva OC, y las ampliaciones de los siete frentes detallados en §44.

## 49. Finanzas y Tesorería — conciliar el egreso de la misma compra

En **Tesorería → Conciliación**, el operador puede buscar el pago o la cobranza por su referencia registrada y cotejarla con la del extracto. Una vez conciliado el par, puede recuperarlo por cualquiera de las dos referencias desde **Todas**, incluso después del cierre. El operador confirma el par aunque exista un único candidato. [Guía operativa, §4.2](./GUIA_OPERATIVA_BLOQER_V2.md)

La [prueba de las cuatro áreas](../../packages/services/src/procurement/purchase-order-closure.live.test.ts) usa una compra independiente de la OC-005. El pago de $600 cancela la deuda de la factura original. Tesorería identifica ese mismo egreso, lo empareja con el débito del extracto y cierra la conciliación. Finanzas vuelve a abrir la consulta y coteja las referencias, un saldo de libros de $400 y una diferencia de $0. En el [recorrido de navegador](../../apps/web/e2e/authenticated-smoke/reconciliation-review.spec.ts), Tesorería identifica una cobranza entre dos candidatos del mismo importe y confirma el par. Finanzas inicia su propia sesión y encuentra ese mismo par por la referencia registrada. El recorrido cubre escritorio, tablet y teléfono.

| Frente | Próximo cierre pendiente |
|---|---|
| Documentos y Compras | Verificar **Ingreso documental** y **Nueva orden de compra** con sesión en producción. Hacer el piloto de la OC-005 por rol y validar originales. Quedan los pilotos documentales y las ampliaciones de tipos y monedas. |
| Comunicaciones | Obtener recepción real del correo y probar entrega o lectura en WhatsApp con número, activos y plantilla aprobados en Meta. Quedan la periodicidad del resumen, otras aprobaciones, agrupación y escalamiento. |
| Obra e IA | Aceptación del capataz y jefe de obra con micrófono y transcripción reales. Quedan trabajo sin conexión, conflictos, índice privado e inspecciones. |
| Finanzas y Tesorería | Registrar la conciliación del pago de la OC-005 junto con los números de remito, factura y pago. Quedan regularizaciones históricas (Q-061), facturas multi-OC (Q-062) y anticipos (Q-063). |
| Contratos y portal | Definir responsables, plazos y cierre de las consultas técnicas (RFI, Q-006). Siguen contratos y adendas (Q-057), portal (Q-014), dossier y garantías. |
| Integraciones | Especificar ingreso por correo reutilizando la bandeja documental y elegir el primer caso de API o webhook, con credenciales revocables y recuperación. MCP sigue diferido. |
| Calidad y adopción | Registrar la aceptación por rol, capacitar a los operadores y completar los controles avanzados de datos maestros. El respaldo externo sigue postergado. |

**Criterio de cierre del piloto.** Compras, Depósito, Finanzas y Tesorería anotan las referencias de la misma OC-005, recepción, factura, pago y conciliación. Descargan los originales de remito y factura según su rol. Finanzas coteja en la sesión cerrada que el egreso corresponde al pago registrado y que la diferencia contra el extracto es cero.

## 50. Piloto OC-005 cerrado y próximo desarrollo — 02/12/2026

Codex ejecutó la OC-005 de Obra Demo Norte desde el portal local con cinco sesiones de prueba independientes. Se usaron la compra que estaba reservada, su base PostgreSQL y los dos PDF sintéticos del kit. Las fechas operativas corresponden al 01/12/2026. La ejecución y las comprobaciones se hicieron el 02/12/2026.

| Área | Operación y resultado |
|---|---|
| Compras | Justificó la diferencia entre bolsas de cemento y la partida de hormigón presupuestada por m³. Envió a aprobación y confirmó OC-005 por 10 bolsas y ARS 12.400. |
| Depósito | Confirmó RC-002 con el remito REM-UAT-005. Quedó una entrada de stock por 6 bolsas y un remanente de 4. |
| Finanzas | Descargó el remito y emitió FP-09106 desde RC-002. La factura A de muestra FC-UAT-005 contiene ARS 6.000 de neto, 1.260 de IVA y 180 de percepción IIBB. El total de la cuenta por pagar fue de ARS 7.440. |
| Tesorería | Descargó la factura original, registró una transferencia de ARS 7.440 con referencia UAT-OC-005 e importó el CSV del kit. Emparejó la apertura de ARS 20.000 y el pago. Cerró la conciliación con banco y libros en ARS 12.560 y diferencia cero. |
| Responsable del piloto | Cerró el saldo de 4 bolsas por ARS 4.960 y lo reabrió según el guion. La OC terminó parcialmente recibida, con las mismas 4 bolsas pendientes. |

Finanzas recuperó el pago de FP-09106 en la conciliación cerrada desde su propia sesión. Finanzas y Tesorería descargaron de R2 el remito y la factura, respectivamente, antes del cierre, con el saldo cerrado y después de reabrir. Las seis descargas coincidieron byte por byte con los originales. La lectura final de PostgreSQL confirmó una recepción, una entrada, una factura, una deuda saldada, un pago, un egreso, dos pares conciliados, dos adjuntos activos y un cierre con su reapertura. Esta evidencia cierra el piloto por perfiles. La aceptación personal de los operadores corresponde al frente de adopción. La verificación con sesión productiva de Ingreso documental y Nueva OC sigue pendiente de la credencial de ese entorno.

### Orden de continuidad

1. **Compras históricas (Q-061).** Preparar la matriz de los tres casos de INDARI: compra futura con oferta vencida, compra ya realizada o pagada y solicitud con unidad incorrecta que ya tiene cotizaciones. Para cada caso, vincular los comprobantes disponibles, describir el procedimiento vigente y señalar qué excepción necesita decisión de producto. El primer cierre verificable es reproducir con datos sintéticos las salidas soportadas y comprobar que stock, deuda, pago y fechas quedan correctos, sin duplicados. [Plan INDARI, B05](./08-architecture/INDARI_CASA_HOGAR_IMPROVEMENT_PLAN.md)
2. **Factura multi-OC (Q-062), después anticipos (Q-063).** Para la factura consolidada, definir cómo distribuir renglones e impuestos conservando una factura fiscal, una deuda y sus pagos. Para el anticipo, definir aplicación, devolución y conciliación. Cada caso necesita evidencia de negocio y aprobación de su contrato antes de cambiar el modelo financiero. [Preguntas abiertas](./00-product/OPEN_QUESTIONS.md)
3. **Pilotos en paralelo.** Retomar Ingreso documental y Nueva OC con credencial productiva, Obra con micrófono y proveedor reales, y recepción de correo y WhatsApp cuando estén sus activos. Cada aceptación debe identificar el documento o mensaje y el rol que verificó el resultado.

El alcance global de los siete frentes está en §49. Se cierra allí el pendiente de ejecutar y conciliar la OC-005. Siguen abiertos la ampliación documental y de comunicaciones, el trabajo de obra sin conexión, los permisos sobre documentos privados, las inspecciones, contratos y portal, las integraciones y la adopción por las áreas. El respaldo externo y MCP continúan diferidos.

## 51. Compras históricas con el circuito vigente — 02/12/2026

Compras puede abrir **Oferta vencida, compra ya pagada o unidad incorrecta** desde la solicitud. La [guía §9.1.1](./GUIA_OPERATIVA_BLOQER_V2.md#911-oferta-vencida-compra-ya-pagada-o-unidad-incorrecta) detalla qué documento abrir, cuándo se puede actuar y qué referencias conservar. Los antecedentes de INDARI están en [B05 y la revisión operativa](./08-architecture/INDARI_CASA_HOGAR_IMPROVEMENT_PLAN.md#b05--revisión-operativa-posible-con-el-circuito-vigente). Las pruebas usan documentos sintéticos independientes de OC-005.

| Caso | Evidencia verificable en PostgreSQL aislado |
|---|---|
| Falta comprar y la oferta venció | La oferta original queda bloqueada. Compras registra la reconfirmación del mismo proveedor y adjudica una sola OC en borrador por ARS 14,52, aun después de reintentar. A las 22:30 de Argentina la OC conserva la fecha local de adjudicación. [Prueba de ofertas y órdenes](../../packages/services/src/procurement/procurement-orders-audit.live.test.ts) |
| Ya pagaron | Finanzas coteja la factura, su cuenta por pagar y los ARS 600 aplicados. Tesorería encuentra la misma transferencia en el débito conciliado. Se rechaza un segundo pago. En otra cuenta, un débito externo aislado queda pendiente de identificar, sin generar deuda, caja ni stock. [Pruebas de compra pagada y extracto externo](../../packages/services/src/procurement/purchase-order-closure.live.test.ts) |
| Cotizaron con la unidad equivocada | Una SC por 3 barras con cotización conserva sus renglones y la oferta al anularse. Compras envía otra SC por el pesaje acreditado de 48,75 kg. La nueva solicitud requiere su propia cotización. El reemplazo deja en cero las órdenes, recepciones, entradas, facturas, deudas y pagos de esa obra sintética. [Prueba de reemplazo de solicitud](../../packages/services/src/procurement/purchase-requests-audit.live.test.ts) |

La adjudicación usa la fecha calendario de Argentina. Al enviar la SC solo se captura una referencia presupuestaria en unidad comparable. Si la partida o el insumo cambió después y ya no se puede establecer la unidad de origen, la SC y la cotización ocultan esa referencia histórica. El precio del proveedor se conserva por separado. Para **Devolver a borrador**, el servicio y la ficha verifican también el historial auditable de ofertas eliminadas. La verificación local cubrió 93 pruebas SQL. La navegación desde la SC al procedimiento pasó con sesión de prueba en escritorio, tablet y teléfono.

**Pendiente de Q-061.** Para una compra real con factura, pago o recepción incompatibles, INDARI y Finanzas tienen que identificar los documentos a conservar y el efecto que se necesita corregir. El Owner podrá definir con esa evidencia permisos, fechas y reversión de la excepción. La guía distingue un débito sin identificar de un pago efectivamente aplicado.

**Próximo cierre técnico.** Preparar el caso Q-062 con una sola factura fiscal que cubra dos OC con recepciones parciales. Cotejar por renglón cantidades, neto, IVA y percepciones. Verificar que las asignaciones sumen el total exacto, que haya una sola cuenta por pagar y que el pago se aplique una vez. El alcance de empresa, obra, proveedor y moneda, el reparto de centavos y las correcciones necesitan definición de producto antes de modificar el modelo. Después sigue Q-063, anticipos.

Para preparar ese caso, SC-080/090/091 son las referencias del relevamiento. Se necesita el comprobante fiscal (puede anonimizarse), ambas órdenes, sus remitos y el detalle que permita asignar cada renglón. Hoy la [cabecera de la factura](../../packages/database/prisma/schema.prisma) admite una OC, el [servicio de facturas](../../packages/services/src/ap/supplier-invoice.service.ts) valida los renglones contra esa orden y el [resumen de facturación por OC](../../packages/services/src/ap/supplier-invoice-from-po.service.ts) le atribuye los importes y pagos. Los tres deben poder conciliar el mismo caso antes de habilitar la carga.

| Frente global | Qué falta |
|---|---|
| Documentos y Compras | Probar Ingreso documental y Nueva OC con usuario de prueba en producción. Completar pilotos de otros comprobantes fiscales y monedas. |
| Finanzas y Tesorería | Resolver las excepciones históricas con originales, después factura multi-OC y anticipos. El piloto OC-005 por los cuatro perfiles está cerrado en §50. |
| Obra e IA | Aceptación de capataz y jefe con micrófono y transcripción reales, trabajo sin conexión y conflictos, búsqueda privada con permisos e inspecciones. |
| Comunicaciones | Confirmar recepción de correo y entrega o lectura de WhatsApp con número y plantilla aprobados. Definir periodicidad, otras aprobaciones, agrupación y escalamiento de avisos. |
| Contratos y portal | Definir responsables, plazos y cierre de consultas técnicas (Q-006), contratos y adendas (Q-057), portal (Q-014), dossier y garantías. |
| Integraciones | Ingreso por correo sobre la bandeja existente y primer caso de API o webhook, con credenciales revocables y recuperación. MCP continúa diferido. |
| Calidad y adopción | Aceptación personal por rol, capacitación y controles avanzados de datos maestros. El respaldo externo sigue postergado. |

## 52. Factura para dos OC y reparto de la percepción en demo — 02/12/2026

El Owner eligió el reparto manual de la percepción por orden y autorizó una simulación sintética. En **Ayuda → Factura desde OC → Probar una factura para dos órdenes**, Finanzas puede probar la sugerencia proporcional al neto o ingresar sus propios importes. El pago y el saldo pertenecen a la factura y su única CxP. [Caso de aceptación y diseño para revisión](./08-architecture/SUPPLIER_INVOICE_MULTI_PO_PROPOSAL.md)

| Evidencia | Resultado y alcance |
|---|---|
| Servicio de simulación | Dos entregas parciales suman ARS 300,34 de neto y 42,06 de IVA. La percepción de cabecera es 9,01 y el total fiscal 351,41. El prorrateo sugerido de 3,01 y 6,00 conserva el centavo. Finanzas puede elegir 3,00 y 6,01. |
| Servicios financieros en PostgreSQL descartable | Una factura directa de control crea una CxP por 351,41. El pago de 150,00 registra un único egreso y deja 201,41. La prueba independiente de dos OC comprueba el rechazo de líneas mezcladas, preservación de stock y asignación a la orden correcta bajo el circuito vigente. |
| Navegador de demo | Finanzas aplica la sugerencia, intenta repartir 9,02 y recibe la diferencia de un centavo. Puede confirmar uno de los repartos de 9,01, modificarlo y volver a confirmar. La revisión se reinicia al recargar. |

**Próximo cierre.** Aprobar el diseño para guardar el vínculo de cada factura con sus órdenes y el reparto confirmado, incluida la corrección mediante notas o anulación. El piloto siguiente debe reabrir el mismo borrador con sus importes manuales, emitir una única factura, reconocer en cada OC sólo lo recibido y facturado, y conciliar la única CxP tras pagar. La prueba de la carga persistente se hará en demo.

| Frente global | Pendiente al cierre de la simulación |
|---|---|
| Documentos y Compras | Comprobar Ingreso documental y Nueva OC con sesión productiva. Pilotos de otros comprobantes fiscales y monedas. |
| Finanzas y Tesorería | Q-062 operativo desde borrador hasta pago, excepciones históricas Q-061 y anticipos Q-063. El piloto OC-005 por perfiles está cerrado. |
| Obra e IA | Micrófono y transcripción reales con capataz y jefe, modo sin conexión y conflictos, búsqueda privada con permisos e inspecciones. La SC y el parte diario en borrador ya tienen prueba por perfiles. |
| Comunicaciones | Entrega real de correo y WhatsApp, periodicidad, otras aprobaciones, agrupación y escalamiento de avisos. |
| Contratos y portal | Consultas técnicas con responsables, plazos y cierre, contratos y adendas, portal, dossier y garantías. |
| Integraciones | Entrada documental por correo y primer caso de API o webhook con credenciales revocables y recuperación. MCP sigue diferido. |
| Calidad y adopción | Aceptación de operadores, capacitación y controles avanzados de datos maestros. Respaldo externo diferido. |

## 53. Borrador, emisión y pago de una factura para dos OC en demo — 02/12/2026

| Paso | Criterio de cierre |
|---|---|
| Guardar y reabrir | Mismo código de factura y reparto de 3,00 y 6,01. Reservas de 121,21 y 221,19. Cero CxP y egresos. |
| Emitir | Cada OC reconoce su entrega de 3 o 1 unidades. Una sola CxP por 351,41. |
| Pagar y consultar | Un pago de 150,00, un movimiento de egreso y saldo de 201,41. Cada OC muestra la cobertura de sus ítems. El pago figura una sola vez en Tesorería. |

El piloto usa únicamente órdenes, remitos y una cuenta sintéticos en PostgreSQL local. El circuito histórico de OC-005 conserva su cierre por los cuatro perfiles. La autorización para continuar cubre el piloto. Quedan abiertas las reglas de NC, ND y anulación y la preparación de los canales de alta habituales. Los demás frentes globales están enumerados en §52. [Diseño del piloto](./08-architecture/SUPPLIER_INVOICE_MULTI_PO_PROPOSAL.md)

## 54. Nota de crédito parcial de una factura con dos OC — 02/12/2026

Finanzas puede guardar, reabrir y emitir en demo una NC que identifica el renglón de origen y la percepción atribuida a su OC. El caso usa las mismas dos órdenes, factura y cuenta por pagar de §53.

| Control | Resultado esperado |
|---|---|
| Revisar el borrador | Una unidad de la primera OC con neto 33,39, IVA 7,01 y percepción manual 1,00. La deuda pendiente sigue en 201,41. |
| Emitir y reabrir | Una NC aplicada por 41,40. La misma CxP queda en 160,01. La segunda OC conserva crédito 0,00. |
| Conciliar | Se mantienen un pago, un egreso de 150,00 y las entregas de 3 y 1 unidades. El reintento de emisión conserva una sola aplicación. |

**Próximo cierre.** La ND sobre un renglón de la misma factura debe identificar una sola OC y abrir su propia CxP. Después quedan la anulación de la factura consolidada y los canales habituales de carga. Los pendientes de los demás frentes siguen en §52. OC-005 conserva el cierre por los cuatro perfiles. [Criterios y alcance del piloto](./08-architecture/SUPPLIER_INVOICE_MULTI_PO_PROPOSAL.md)

## 55. Nota de débito por diferencia de precio en la segunda OC — 02/12/2026

La demo continúa sobre FP-09108 con su pago y la NC parcial del §54. El ajuste usa una unidad ya facturada de OC-1062, una diferencia neta de 10,00, su IVA de 1,05 y percepción adicional de 0,00.

| Control | Criterio de cierre |
|---|---|
| Guardar y reabrir la ND | Mismo código, origen OC-1062, total 11,05. La CxP original sigue en 160,01. |
| Emitir y consultar las deudas | Una CxP propia de la ND por 11,05 y la CxP de FP-09108 por 160,01. Saldo conjunto de 171,06. |
| Conciliar las órdenes y Tesorería | La factura figura en ambas OC, la NC en OC-1061 y la ND en OC-1062. Se mantienen las entregas de 3 y 1 unidades y el único egreso de 150,00. |
| Reintentar la operación | La misma intención conserva una ND y una CxP. |

**Evidencia local autenticada.** Finanzas guardó y reabrió **ND-00001** en la demo y la emitió en **OC-1062**. Desde el navegador se abrieron dos cuentas por pagar diferentes con saldos de **11,05** y **160,01**. La consulta de solo lectura sobre FP-09108 y sus notas confirmó dos deudas, un pago, un egreso de 150,00 y entregas de 3 y 1 unidades. El recorrido también se comprobó en escritorio, tableta y celular con las compras sintéticas de cada tamaño.

**Próximo cierre.** Ensayar la anulación en otra compra sintética con la misma secuencia de documentos. Comprobar los bloqueos por pago y notas vigentes, y la restitución de coberturas de ambas OC. Queda pendiente habilitar la factura consolidada en los canales habituales. Los demás frentes globales están en §52 y el piloto OC-005 por perfiles está cerrado en §50. [Caso de aceptación](./08-architecture/SUPPLIER_INVOICE_MULTI_PO_PROPOSAL.md)

## 56. Anulación y refacturación de una compra con dos OC — 02/12/2026

Finanzas ensayó la anulación en la base local de demo. La copia **FP-09109** usa las órdenes **OC-1069** y **OC-1070**. La compra de referencia **FP-09108** conserva su saldo de **160,01** y su ND mantiene una deuda propia de **11,05**.

| Paso comprobado en la copia | Saldo exigible de FP-09109 | Saldo exigible de ND-00005 | Caja |
|---|---:|---:|---|
| Pago y notas vigentes | 160,01 | 11,05 | Un egreso de 150,00 |
| Cancelar el pago | 310,01 | 11,05 | El egreso figura cancelado |
| Anular NC-00005 | 351,41 | 11,05 | Cero egresos vigentes |
| Anular ND-00005 | 351,41 | 0,00 | Cero egresos vigentes |
| Anular FP-09109 | 0,00 | 0,00 | Cero egresos vigentes |

**Compras.** Las órdenes conservaron sus recepciones de 3 y 1 unidades. La anulación liberó 121,21 y 221,19 de cobertura con IVA. Finanzas volvió a confirmar el reparto de percepción de 3,00 y 6,01 y emitió **FP-09110**. Las mismas unidades quedaron cubiertas una vez y la única deuda vigente de la copia es **351,41**.

**Evidencia.** El navegador autenticado comprobó el bloqueo por pago y por notas, la reversión con motivo y los enlaces a las dos cuentas canceladas. La prueba sobre PostgreSQL descartable comprobó también que la NC sola bloquea la anulación, el reintento conserva una sola anulación, los movimientos de stock se mantienen y un segundo borrador que reclama las mismas unidades se rechaza. Una consulta de solo lectura cotejó en la demo los documentos, movimientos y saldos de la copia y de la referencia. El piloto por perfiles de OC-005 conserva su cierre en §50.

**Próximo cierre.** En la pantalla habitual **Proyecto → Facturas proveedor → Nueva factura**, seleccionar las dos órdenes del mismo proveedor y sus renglones recibidos, guardar y reabrir el reparto manual y emitir una única CxP por el total. Seguir con Ingreso documental y la emisión con pago. Los pendientes globales se mantienen en §52. [Caso de aceptación](./08-architecture/SUPPLIER_INVOICE_MULTI_PO_PROPOSAL.md)

## 57. Auditoría de la factura para varias OC — 02/12/2026

La revisión de código corrigió el compromiso por renglón de OC en los informes, la emisión de versiones desactualizadas, la rectificación del centavo residual de la NC y la anulación en obras de solo lectura. En el piloto se corrigieron los orígenes que se muestran al operador, las cantidades efectivamente emitidas, el permiso de Tesorería y la actualización de las vistas. El lote está en la rama de trabajo, pendiente de commit y publicación. [Hallazgos y alcance](./08-architecture/platform-audit/2026-12-02-factura-multi-oc.md)

El piloto de la OC-005 por las cuatro áreas está cerrado (§50). La factura de dos OC llegó hasta anulación y refacturación en demo (§§53–56). El próximo desarrollo es **Nueva factura** desde el proyecto. Su cierre requiere elegir renglones recibidos de ambas órdenes, conservar al reabrir el reparto manual de **3,00 y 6,01** y emitir una sola cuenta por pagar de **351,41**. Le siguen Ingreso documental y Emitir y pagar ahora. El resto del plan global sigue en §52.

## 58. Nueva factura desde la obra para varias OC — 02/12/2026

Finanzas creó **FP-09113** en **Obra Demo Norte → Facturas proveedor → Nueva factura**. Eligió las 3 unidades recibidas de **OC-1073** y la unidad recibida de **OC-1074**. La sugerencia de percepción fue **3,01** y **6,00**. El formulario bloqueó el exceso de un centavo y permitió confirmar el reparto manual de **3,00** y **6,01**.

| Momento | Reparto por OC | Cuenta por pagar |
|---|---|---|
| Borrador guardado | 3,00 y 6,01 | Ninguna |
| Reapertura desde OC-1073 | El editor recuperó los dos importes guardados | Ninguna |
| Factura emitida | 9,01 de percepción, 300,34 de neto y 42,06 de IVA | Una cuenta abierta por 351,41, sin pagos |

La verificación se hizo con el usuario de Finanzas y registros sintéticos. Se abrió la cuenta desde la factura y se cotejaron en PostgreSQL el número de obligaciones, su saldo y las cantidades por orden. Las nueve correcciones de §57 se publicaron en el [PR #71](https://github.com/simonbravin/bloqer-v2/pull/71).

**Próximo cierre.** Desde **Ingreso documental**, conservar un original, vincular sus renglones a dos OC y recuperar el mismo reparto al reabrir la revisión. Al finalizar debe quedar una factura y, al emitirla, una sola cuenta por pagar. Después sigue **Emitir y pagar ahora**, con un pago y un egreso vinculados a esa cuenta. La verificación autenticada en producción y los demás pendientes globales están en §52.

## 59. Ingreso documental de obra para dos OC — 02/12/2026

Finanzas cargó un PDF sintético en Obra Demo Norte, vinculó sus renglones a **OC-1075** (3 unidades) y **OC-1076** (1 unidad), y emitió **FP-09114**. El commit de Nueva factura de §58 está [publicado en GitHub](https://github.com/simonbravin/bloqer-v2/commit/48ff80287a506295a02ef52d9a65a0c99b6001a9).

| Qué se comprobó en la demo local | Resultado |
|---|---|
| Original | El navegador cargó y descargó el mismo PDF de 46.058 bytes. Coincidió el SHA-256 al cargar, al reabrir y después de emitir. El mismo adjunto quedó en la factura. |
| Revisión y borrador | Se guardó una revisión con un centavo de más y quedó bloqueada la creación del borrador. Finanzas corrigió la percepción a **3,00 y 6,01**, guardó, reabrió y recuperó ambos importes y la descripción del comprobante. El editor de la factura mostró el mismo reparto. |
| Emisión | El borrador tenía cero cuentas por pagar. Al emitir se abrió **una CxP por ARS 351,41**. En PostgreSQL se cotejaron el neto de 300,34, el IVA de 42,06, la percepción de 9,01 y cero pagos. |

Se corrigió el guardado final para que PostgreSQL cierre el ingreso y vincule el original en la misma transacción que la factura. Dos confirmaciones simultáneas devolvieron el mismo borrador en la prueba de integración. La verificación usó Finanzas con almacenamiento de objetos local de prueba.

**Próximo cierre de Q-062.** En **Emitir y pagar ahora**, confirmar una factura consolidada en demo, recuperar el mismo resultado tras un reintento y cotejar una factura, una CxP saldada, un pago y un egreso de Tesorería por el total. Quedan la integración y publicación de los canales nuevos, la verificación autenticada en producción de Ingreso documental y Nueva OC y los demás frentes del §52. El piloto por cuatro áreas de OC-005 está cerrado en §50.

## 60. Emisión y pago inmediato de la factura de dos OC — 03/12/2026

Finanzas usó **Nueva factura → Contra varias OC → Emitir y pagar ahora** desde la obra, con sesión iniciada en la demo local. El alcance aprobado de Q-062 en ARS incluye el alta manual, Ingreso documental con original, emisión, pago, NC parcial, ND por diferencia de precio, anulación y refacturación.

| Evidencia | Resultado |
|---|---|
| Navegador de demo y conciliación en PostgreSQL local | **FP-09115** cubre **OC-1077 y OC-1078**. La percepción se repartió en **3,00 y 6,01**. Quedó una CxP por **ARS 351,41**, saldo **0,00**, un pago confirmado y un egreso por **351,41** en la caja de prueba. FP-09108 conservó su saldo de **160,01** y FP-09114 el de **351,41**. |
| Prueba de integración en PostgreSQL aislado | Dos envíos simultáneos con las mismas claves recuperaron la misma factura. Se cotejaron una cuenta saldada, un pago y un egreso. Con saldo insuficiente quedaron cero facturas, deudas, pagos y egresos. |

**Publicación y aceptación.** La CI y el despliegue de esta entrega se registran en GitHub. La verificación autenticada de Ingreso documental y Nueva OC en el portal requiere una sesión de prueba de producción. La aceptación personal de las áreas sigue su propio recorrido. OC-005 conserva el cierre por cuatro perfiles del §50.

**Siguiente desarrollo.** Q-063, anticipo a proveedor sin factura, empieza por acordar con Finanzas y Tesorería un caso sintético de aplicación y devolución bajo ADR-013. Q-061 mantiene pendiente la definición de la excepción histórica cuando los originales son incompatibles. El resto del plan comprende otros comprobantes y monedas, Obra e IA, comunicaciones, contratos y portal, integraciones y adopción, según §52.

## 61. Anticipos por OC, compras históricas e ingreso fiscal en ARS y USD — 03/12/2026

| Frente | Evidencia local de cierre funcional |
|---|---|
| Q-063 · Anticipo a proveedor | En demo, OC-1081 recibió ARS 150,01 sin factura. La factura de la otra compra del mismo proveedor (OC-1082) aplicó cero. Al emitir FP-09118 se compensaron ARS 121,21. Se devolvieron ARS 28,80 a la cuenta de origen. La CxP, el anticipo y la cuenta puente quedaron en cero. La caja pasó de ARS 1.000,00 a 849,99 al entregar y a 878,79 al devolver. Hubo dos movimientos efectivos y tres asientos en borrador. El resumen del proveedor agrupa las obras accesibles por empresa y moneda. |
| Q-061 · Regularización histórica | En demo, la FP-09116 de la OC-1079 estaba cargada por ARS 100,00 y el apunte ficticio por 10,01 bloqueaba su anulación. Revertido el apunte con motivo, Finanzas emitió FP-09120 por ARS 101,00. Quedaron una deuda vigente, cuatro unidades recibidas y ARS 200,00 en caja. PostgreSQL descartable verificó que el original puede recuperarse, que el pago conciliado mantiene sus bloqueos, y que un débito externo sin documentación sigue pendiente de identificar. |
| D-159 · Facturas y notas | Ingreso documental recupera tipo, letra, moneda, cotización, factura de origen y original. En PostgreSQL descartable se emitieron una factura y sus dos notas en ARS y USD, y se comprobó la corrección por renglón de una factura consolidada. En navegador con Finanzas, FP-09119 fue por USD 103,00. NC-00007 aplicó USD 10,30 y dejó USD 92,70. ND-00007 abrió una deuda independiente de USD 5,15. Los tres archivos recuperaron los mismos bytes en el almacenamiento local de prueba. |

**Cobertura del navegador.** Con sesión de Finanzas se repitió el ciclo completo de anticipo en OC-1083 y FP-09121 desde Facturas proveedor hasta el estado global. En la prueba de servicios se emitieron las letras A, B, C y E. C y E en USD conservaron IVA cero. La lectura asistida se ejercitó con proveedor simulado.

**Publicación y operadores.** Q-062 fue integrado en producción con PR #72. Los tres desarrollos de este corte tienen evidencia de servicios y demo. Su CI y despliegue se siguen por versión en GitHub. El piloto de OC-005 conserva su cierre por cuatro perfiles del §50 y sigue reservado para la aceptación de las áreas.

**Próximo cierre verificable.** Publicar el paquete con sus dos migraciones y abrir Ingreso documental y Nueva OC con una sesión de prueba del portal. La comprobación usa una empresa de prueba. El siguiente frente de producto es registrar un parte con el micrófono real del capataz y hacer que el jefe de obra coteje fecha y tareas en ese mismo borrador.

**Resto del plan global.** Obra e IA incluyen conexión intermitente, conflictos, inspecciones y búsqueda privada con permisos. Comunicaciones incluye entrega real de correo y WhatsApp, periodicidad, agrupación y escalamiento. Siguen el ingreso por correo y la primera API o webhook revocable, consultas técnicas de obra, contratos y adendas, portal, dossier y garantías, capacitación, aceptación y controles de datos maestros. Respaldo externo y MCP permanecen diferidos.

## 62. Publicación de Compras y parte diario con transcripción real — 03/12/2026

| Entorno | Qué se comprobó |
|---|---|
| Producción · Compras y Finanzas | Vercel publicó el PR #73 (`7174783`) con los anticipos por OC, el reemplazo trazable y los comprobantes de §61. A las **09:34 ART** terminó el despliegue del PR #74 (`4f1fd3e`). Su build exige comprobar las dos migraciones terminadas en el historial de Prisma, junto con columnas, restricciones e índices en la base de producción del portal. La evidencia es el despliegue exitoso de esa versión con la consulta SQL obligatoria. [PR #73](https://github.com/simonbravin/bloqer-v2/pull/73) · [Control SQL del PR #74](https://github.com/simonbravin/bloqer-v2/pull/74) · [Despliegue de producción](https://vercel.com/simons-projects-6be5b5cc/bloqer-v2-web/GHpPcdQZyqGkuLFzcrm3YqAE78GT) |
| CI de la versión integrada | Pasaron 15 pruebas públicas y 146 autenticadas sobre PostgreSQL descartable. El recorrido externo con cuenta de prueba se omitió por falta de credencial. [CI de main](https://github.com/simonbravin/bloqer-v2/actions/runs/47101048100) |
| Producción · acceso | Ingreso documental y Nueva OC devolvieron al login con la ruta de destino. Para verificar el contenido de ambas pantallas sigue haciendo falta una sesión de la empresa de prueba. |
| Demo local · Obra e IA | En Chromium se grabaron **16,98 segundos** de voz sintética en castellano con una entrada de micrófono controlada. El proveedor configurado transcribió la excavación y el hormigonado. El capataz corrigió el inicio y «basas» por «bases». La propuesta de IA trasladó la fecha y las dos tareas al formulario. El capataz guardó el parte del **02/12/2026** y el jefe abrió el mismo borrador **`34dedee0-53ae-41ec-92a8-947b2cdf867a`** en otra sesión. Cotejó **3 m³ de excavación** y **2 m³ de hormigón** en sus respectivas partidas. |

El capataz puede conservar su relato al volver a grabar o transcribir. Una captura fallida conserva el audio anterior y un error de red al reintentar conserva la propuesta revisada mientras sigue abierta. La ruta de preparación acepta solicitudes del mismo origen público configurado cuando el servidor ve una dirección interna. [Guía operativa, §8.1](./GUIA_OPERATIVA_BLOQER_V2.md) · [Piloto reproducible](../../apps/web/e2e/README.md#parte-diario-con-voz-y-sugerencia-de-ia)

**Próximo cierre verificable.** En la obra de prueba, el capataz dicta un relato desde su dispositivo, lo corrige y guarda. El jefe registra el mismo ID, la fecha y las tareas. La aceptación corresponde a ambos operadores. Cuando esté disponible la sesión de prueba del portal, verificar Ingreso documental y Nueva OC con esa cuenta. OC-005 sigue reservada para Compras, Depósito, Finanzas y Tesorería.

**Pendientes globales.** En Obra faltan la recuperación del borrador después de perder la conexión o recargar, la resolución de conflictos, la búsqueda privada con permisos y las inspecciones. En Comunicaciones faltan entrega real de correo y WhatsApp, periodicidad, agrupación y escalamiento. Siguen el ingreso documental por correo, una API o webhook revocable, las consultas técnicas, contratos y adendas, portal, dossier y garantías. Restan capacitación, aceptación de operadores y controles de datos maestros. El respaldo externo y MCP están diferidos.

<a id="cierre-parte-voz"></a>

## 63. Cierre del parte diario por voz y auditoría del guardado — 03/12/2026

| Entrega | Estado y evidencia |
|---|---|
| Parte diario por voz | **Cerrado y publicado.** En la demo documentada en §62 el perfil de capataz revisó la transcripción y guardó un borrador. El perfil de jefe de obra abrió el mismo ID y cotejó fecha y tareas. El PR #75 se integró en `main` como `1ec7e5d`. Vercel confirmó producción a las **10:35 ART** y el login público respondió HTTP 200. Pasó la CI de `main`, incluida la prueba autenticada sobre PostgreSQL descartable. [PR #75](https://github.com/simonbravin/bloqer-v2/pull/75) · [CI de main](https://github.com/simonbravin/bloqer-v2/actions/runs/47116519953) · [Despliegue de producción](https://vercel.com/simons-projects-6be5b5cc/bloqer-v2-web/7H5ptWAvtFvzBsxJHncVZ7133EeC) |
| Primer uso en obra | El Owner confirmó que los operadores todavía no hicieron el recorrido y dio por suficiente el cierre técnico. Las observaciones del primer uso con clientes entran en el seguimiento habitual. |
| Auditoría del parte | **Corregida y verificada localmente.** Una corrección crítica protege las ediciones guardadas por otro operador. Siete medias cubren pérdida de trabajo, reintentos, notas largas, origen de la solicitud y grabación. Dos leves mejoran los diagnósticos. Pasaron 62 casos web, 7 de servicio y uno de edición con dos usuarios en PostgreSQL aislado. El siguiente corte de publicación es el commit y push de este lote. [Hallazgos y evidencia](./08-architecture/platform-audit/2026-12-03-parte-diario-voz.md) |
| Compras y Finanzas | Q-061, Q-062, Q-063 y los comprobantes fiscales en ARS y USD tienen el cierre de §§60–62. La OC-005 de demo sigue reservada para Compras, Depósito, Finanzas y Tesorería con el resultado de §50. El contenido de Ingreso documental y Nueva OC en producción queda por comprobar con la cuenta de prueba. La CI omitió el trabajo externo que usa esa credencial. |

**Próximo desarrollo.** Recuperar el borrador del parte al recargar o volver a conectarse. El cierre será recuperar el relato, la fecha y las tareas en la misma obra y guardarlos una sola vez. Si ya existe una edición más reciente, el operador debe poder cotejarla antes de aplicar sus cambios.

**Resto del plan global.** En Obra quedan también la resolución de conflictos de sincronización, la búsqueda sobre documentos privados con permisos y las inspecciones. En Comunicaciones quedan la entrega de correo y WhatsApp, periodicidad, otras aprobaciones, agrupación y escalamiento. En Integraciones siguen el ingreso documental por correo y la primera API o webhook revocable. En Contratos y portal siguen las consultas técnicas, contratos y adendas, el portal, dossier y garantías. Adopción incluye capacitación, seguimiento del uso por las áreas y controles de datos maestros. El respaldo externo y MCP continúan diferidos.

<a id="recuperacion-parte-pestana"></a>

## 64. Obra e IA — recuperación del parte diario y conciliación de ediciones

| Entrega | Alcance y evidencia |
|---|---|
| Compras y Finanzas | El Owner da por cerrado el desarrollo de §§60–62. Queda la verificación de Ingreso documental y Nueva OC con la cuenta de prueba del portal cuando esté disponible. OC-005 sigue reservada para las cuatro áreas. |
| Auditoría del parte diario | Las diez correcciones de §63 se integraron en `main` como `dccc03c`. Vercel informó despliegue de producción exitoso el 03/12 a las 11:24 ART. [PR #76](https://github.com/simonbravin/bloqer-v2/pull/76) · [CI del PR](https://github.com/simonbravin/bloqer-v2/actions/runs/47122073130) |
| G2, parte diario | Implementados la copia durante la vida de la misma pestaña, la consulta al recargar sin conexión, el reintento de un alta con su envío original y la elección de campos frente a una edición más reciente. Los archivos pendientes se vuelven a seleccionar. La recuperación exige el mismo contexto y el guardado comprueba los permisos y la versión actuales. [Guía operativa, §8.1](./GUIA_OPERATIVA_BLOQER_V2.md) |
| Demo local de G2 | Chromium y PostgreSQL de prueba. El capataz recuperó el relato y consultó sin red el parte del **27/11/2026** con **3 m³ de excavación**. Tras perder la respuesta del alta, el reintento recuperó un único parte. El jefe cambió el frente. Al reabrir, el capataz recuperó su título y guardó manteniendo el frente del jefe. Una pestaña nueva se abrió vacía. La CI del PR incluye el recorrido en escritorio, tablet y teléfono. [PR #77](https://github.com/simonbravin/bloqer-v2/pull/77) |

**Próximo cierre verificable.** G3, búsqueda en documentos privados de una obra. Un usuario con acceso obtiene una respuesta con referencia a la versión y la página del documento. Al perder el permiso, la búsqueda y la apertura de esa referencia respetan el cambio.

**Pendientes del plan global.** Después de G3 quedan las inspecciones y observaciones con responsable y evidencia de cierre. En Comunicaciones quedan la entrega real de correo y WhatsApp, periodicidad, otras aprobaciones, agrupación y escalamiento. En Integraciones quedan el ingreso documental por correo y la primera API o webhook revocable. En Contratos y portal quedan las consultas técnicas, contratos y adendas, portal, dossier y garantías. Siguen la capacitación, el seguimiento de uso y los controles de datos maestros. El respaldo externo y MCP permanecen diferidos.

<a id="busqueda-privada-documentos"></a>

## 65. Obra e IA — búsqueda privada en pliegos por versión y página

| Entrega | Estado y evidencia |
|---|---|
| G2, parte diario | La recuperación en la misma pestaña y la conciliación de ediciones llegaron a producción el 03/12. [PR #77](https://github.com/simonbravin/bloqer-v2/pull/77) |
| G3, desarrollo | El Owner aprobó la inclusión individual de cada revisión. Quien edita el PDF puede incorporarlo o retirarlo. La consulta devuelve pasajes del original y abre la página física correspondiente. El filtro de archivados permite cotejar versiones. El índice se crea vacío y requiere PDF con texto seleccionable. [Guía §8.4](./GUIA_OPERATIVA_BLOQER_V2.md) |
| G3, permisos en PostgreSQL local | El mismo lector accedió a la página antes de retirar su asignación. Al perder acceso a la obra, se bloquearon tanto la búsqueda como la cita guardada. El propietario siguió consultando el original y el lector nunca recibió el pasaje de una factura restringida. |
| G3, recorrido en demo | **Verificado en Chromium y PostgreSQL locales.** La página 2 del pliego sintético indicó **24 mm** en la revisión vigente y **18 mm** en la archivada. Los bytes del PDF y la lectura parcial coincidieron con el archivo subido. Al retirar la vigente, su cita devolvió 404 y la anterior conservó su PDF. El recorrido autenticado forma parte de la CI. [PR #78](https://github.com/simonbravin/bloqer-v2/pull/78) |
| Compras y Finanzas | Q-061, Q-062, Q-063 y comprobantes en ARS/USD tienen cierre de desarrollo. La comprobación de Ingreso documental y Nueva OC dentro del portal depende de la sesión de prueba. OC-005 sigue reservada a Compras, Depósito, Finanzas y Tesorería. |

**Próximo cierre verificable.** G4, inspecciones y observaciones. Registrar una observación en una obra de demo, asignarle un responsable y comprobar que el jefe puede ver la evidencia de resolución al cerrar esa misma observación. Al definir el circuito se acuerdan los permisos y la evidencia exigida.

**Resto del plan global.** En Comunicaciones quedan entrega real de correo y WhatsApp, periodicidad, otras aprobaciones, agrupación y escalamiento. En Integraciones quedan ingreso documental por correo y la primera API o webhook revocable. En Contratos y portal quedan consultas técnicas, contratos y adendas, portal, dossier y garantías. En adopción quedan capacitación, seguimiento de uso y controles de datos maestros. Respaldo externo y MCP continúan diferidos.

<a id="observaciones-de-obra"></a>

## 66. Obra — observación, responsable y evidencia de resolución

G3 está publicado. El despliegue corresponde al PR #78. La CI verificó la apertura por versión y página con una sesión de prueba aislada. [PR #78](https://github.com/simonbravin/bloqer-v2/pull/78) · [CI de main](https://github.com/simonbravin/bloqer-v2/actions/runs/47179330727)

**G4 implementado.** En Operación → Observaciones, el capataz o el jefe registra y asigna. El responsable aporta la evidencia y el jefe revisa y cierra. Hace falta un original confirmado. La nota es opcional. Un cambio de evidencia durante la revisión requiere volver a cotejarla. La ficha cerrada conserva sus originales. [Guía §8.5](./GUIA_OPERATIVA_BLOQER_V2.md#85-registrar-y-cerrar-una-observación-de-obra) · [D-161](./00-product/DECISION_LOG.md#d-161--cierre-de-observaciones-de-obra-con-evidencia)

**Evidencia local.** En PostgreSQL aislado pasaron 32 casos de Libro de obra y Documentos. Se comprobó la asignación en la empresa y obra correctas, el bloqueo del cierre sin original, un único cierre ante reintentos y el rechazo de una carga que terminó después del cierre. La prueba de navegador recorre la misma ficha en dos sesiones y coteja los bytes del PDF o de la foto sintéticos. La CI ejecuta ese recorrido en escritorio, tablet y teléfono.

**Próximo cierre.** H1, consultas técnicas de obra. El jefe configura el plazo en días corridos. Una consulta enviada y vencida genera un único aviso interno para el jefe y Administración con acceso a la obra. La respuesta y el cierre conservan su historial. [D-162](./00-product/DECISION_LOG.md#d-162--plazo-de-respuesta-y-aviso-interno-de-una-consulta-técnica)

**Pendientes globales.** Continúan la verificación de Ingreso documental y Nueva OC con sesión de prueba en el portal, los cierres de Comunicaciones, Integraciones, Contratos y portal, capacitación, seguimiento de uso y controles de datos maestros detallados en §65. Respaldo externo y MCP siguen diferidos. La OC-005 se reserva a las cuatro áreas.

<a id="consultas-tecnicas-de-obra"></a>

## 67. Obra y contratos — consulta técnica con plazo por obra

**G4.** El responsable adjunta una foto o PDF y puede agregar una nota. El jefe revisa y confirma el cierre. Al reabrir la misma observación se ven el original y los datos de cierre. La revisión local en teléfono y tablet cubrió foto, PDF y cambio de evidencia. La CI del PR verificó escritorio, tablet y teléfono con dos sesiones autenticadas y una base desechable. [PR #79](https://github.com/simonbravin/bloqer-v2/pull/79) · [CI y capturas](https://github.com/simonbravin/bloqer-v2/actions/runs/47194545754)

**Publicación de G4.** Vercel completó el despliegue de producción del commit `f8f726f` con su control de migración en Neon. El portal respondió 200 en el login y 307 hacia el login al abrir Observaciones sin sesión. [Despliegue](https://vercel.com/simons-projects-6be5b5cc/bloqer-v2-web/HVBPg7oVD6fknxUMvRsvmGLEvr3Z)

**H1.** Operación → Consultas técnicas reúne las bandejas, la agenda de vencimientos y la ficha con pregunta, destinatario, originales, respuesta e historial exportable. La fecha se fija al enviar según el plazo de esa obra. La revisión diaria de pendientes avisa en la campana del jefe y de Administración con acceso. Cerrar sin respuesta exige un motivo. [PR #80](https://github.com/simonbravin/bloqer-v2/pull/80) · [Guía §8.6](./GUIA_OPERATIVA_BLOQER_V2.md#86-enviar-responder-y-cerrar-una-consulta-técnica) · [D-162](./00-product/DECISION_LOG.md#d-162--plazo-de-respuesta-y-aviso-interno-de-una-consulta-técnica)

**Verificación de desarrollo.** En PostgreSQL aislado se comprobó que el vencimiento se conserva tras modificar el plazo, que sólo el destinatario interno puede registrar su respuesta y que la anulación y el cierre excepcional conservan su trazabilidad. Documentos recuperó los bytes originales de un plano y rechazó una carga pendiente después de la respuesta. Dos ejecuciones simultáneas generaron un aviso por destinatario. Tras asignar un jefe, 51 consultas vencidas de esa obra produjeron sus avisos en la misma ejecución y el reintento conservó exactamente esas entregas.

**CI de H1.** El capataz registró la pregunta sobre una junta de cubierta y la envió al jefe. En la misma ficha, el jefe cotejó el vencimiento, respondió «20 mm» y confirmó el cierre. El capataz volvió a abrirla y descargó el historial. El recorrido pasó en escritorio, tablet y teléfono en la aplicación compilada con datos sintéticos. [CI y capturas de H1](https://github.com/simonbravin/bloqer-v2/actions/runs/47199699757)

**Pendientes globales.** Compras y Finanzas tienen cierre de desarrollo. Falta comprobar Ingreso documental y Nueva OC con una sesión de prueba en el portal. La OC-005 está reservada a Compras, Depósito, Finanzas y Tesorería. Comunicaciones conserva entrega efectiva de correo y WhatsApp, periodicidad, más aprobaciones, agrupación y escalamiento. Integraciones conserva el ingreso documental por correo y la primera API o webhook revocable. En Contratos y portal quedan H2 contratos y adendas, H3 portal con permisos por actor y H4 dossier y garantías. En adopción quedan capacitación por rol, seguimiento de uso y controles de datos maestros. El respaldo externo y MCP siguen diferidos.

**Próximo cierre verificable.** H2. Registrar un contrato original en demo y tramitar una primera adenda con respaldo, aprobación y efecto identificable sobre el monto o el plazo. Cotejar el original y la versión aprobada con el historial del cambio. El alcance contractual y las facultades de aprobación se definen antes de persistirlos en Q-057.

<a id="contrato-y-primera-adenda"></a>

## 68. Contrato de cliente por obra y primera adenda

**Decisión del Owner.** El jefe prepara la adenda. La aprueba un Administrador o Propietario distinto del autor. Registrar la firma de ambas partes con el PDF confirmado permite aplicar el cambio desde la fecha pactada. El historial conserva los originales, motivo, diferencia de monto con signo, vencimiento y valores antes y después. El presupuesto complementario conserva su circuito. [D-163](./00-product/DECISION_LOG.md#d-163--adenda-al-contrato-de-cliente-por-obra) · [Guía §6.4](./GUIA_OPERATIVA_BLOQER_V2.md#64-registrar-el-contrato-de-cliente-y-su-primera-adenda)

**Demo local firmada.** En Obra Demo Norte, de Bloqer Demo Construcciones, el jefe preparó el contrato **9006618D** de Cliente Demo SA y su primera adenda **97A76BDF**, para ampliar el frente norte. El Propietario abrió ese mismo expediente desde otra sesión, aprobó la propuesta y registró el PDF con firmas simuladas. El jefe volvió a abrir la ficha y descargó los dos originales. Sus huellas SHA‑256 coincidieron con los documentos persistidos. Expedientes `13fa278b-0ea7-4f81-a82b-3ea99006618d` y `7a73dff7-d73d-48b9-b110-d5c397a76bdf`. [Recorrido autenticado](../../apps/web/e2e/authenticated-smoke/project-contract-addendum.spec.ts)

| Momento en la ficha | Monto vigente | Fin vigente |
|---|---:|---|
| Activación del contrato | ARS 12.000.000,00 | 31/12/2026 |
| Aprobación interna de la adenda | ARS 12.000.000,00 | 31/12/2026 |
| Firma registrada con vigencia del 03/12/2026 | ARS 12.850.000,25 | 15/01/2027 |

La variación fue **+ARS 850.000,25 y 15 días**. El presupuesto de la obra mantuvo el mismo contenido antes y después, con dos certificaciones y 19 movimientos de caja en ambos cortes. La app compilada mostró las condiciones y el historial en escritorio, tablet y teléfono. Los PDF sintéticos y las capturas quedaron en la evidencia local. Resta publicar y comprobar H2 en producción con sesión de prueba.

**Integridad en PostgreSQL local.** Pasaron las 23 pruebas SQL de Contratos y Documentos. Bloqer rechazó la autoaprobación del creador y de un Administrador que había editado las condiciones. Un revisor que solo devolvió el borrador pudo aprobar la corrección del autor. Se comprobaron redondeo al centavo en una reducción, firma con vigencia futura, dos propuestas concurrentes, cancelación de un trámite pendiente al vencer el contrato y acceso a los PDF tras retirar permisos. La migración aditiva se aplicó a las bases locales de demo y auditoría. [Ciclo contractual](../../packages/services/src/contracts/contract-lifecycle.live.test.ts) · [Originales y permisos](../../packages/services/src/documents/document-access-audit.live.test.ts)

**Desarrollo global restante.** Quedan la publicación de esta entrega, el origen operativo de un cambio de alcance y su vínculo con la adenda, H3 portal con permisos por actor y H4 dossier final y garantías. Las órdenes de cambio formales, otras contrapartes y las correcciones excepcionales de instrumentos ya firmados conservan alcance pendiente en Q-057. En Compras y Finanzas falta la verificación autenticada de Ingreso documental y Nueva OC en producción. La OC-005 queda reservada para las cuatro áreas. Comunicaciones conserva entrega efectiva de correo y WhatsApp, periodicidad, aprobaciones, agrupación y escalamiento. Integraciones conserva el ingreso documental por correo y la primera API o webhook revocable. En adopción quedan capacitación, seguimiento de uso y controles de datos maestros. El respaldo externo y MCP siguen diferidos.

**Próximo cierre verificable.** Publicar el contrato de cliente y las adendas, comprobar la migración y abrir la ficha con una cuenta de prueba autorizada. Para el siguiente desarrollo, vincular una consulta técnica de H1 con la orden de cambio y la adenda resultante, de modo que el jefe pueda seguir desde el pedido hasta el instrumento firmado. La autoridad y los efectos de la orden de cambio requieren su propia definición en Q-057.

---

<a id="orden-de-cambio-desde-consulta"></a>

## 69. Orden de cambio vinculada a una consulta técnica

**H2 en producción.** El PR #82 se integró en `main` como `6966a6c`. Vercel terminó la publicación en Production a las 22:42 del 03/12/2026 (Argentina). El login del portal respondió HTTP 200 y la ruta de contratos de obra redirigió al login con HTTP 307. El build de producción exige el endpoint de Neon del portal y comprueba la migración de contratos y adendas con sus restricciones. La firma con usuarios estuvo cubierta en demo y en CI. La verificación con sesión de prueba en producción sigue pendiente de la credencial. [PR #82](https://github.com/simonbravin/bloqer-v2/pull/82) · [CI del PR](https://github.com/simonbravin/bloqer-v2/actions/runs/47241642074) · [Despliegue](https://vercel.com/simons-projects-6be5b5cc/bloqer-v2-web/6KYdgxejPRdnUqaXbdQpLQmUN98h)

**CI de la versión publicada.** La ejecución de `main` terminó en verde para el mismo SHA. En la batería autenticada restante pasaron los 154 casos ejecutados, con 17 omitidos por la configuración de los recorridos. El caso de contrato y adenda pasó en la aplicación compilada con la base descartable. [CI de main e informe de navegador](https://github.com/simonbravin/bloqer-v2/actions/runs/47244975967)

**Alcance.** El jefe puede preparar desde una consulta formal una orden con cantidades base, variaciones y costo estimado por partida. Un Administrador o Propietario de la obra distinto del autor y de los editores puede aprobar. Cuando cambia lo pactado con el cliente, el jefe inicia la adenda desde la orden aprobada. Los tres expedientes conservan sus vínculos y los permisos se comprueban al abrir cada uno. Registrar la aplicación cierra el trámite interno. El monto y el plazo del contrato cambian por la adenda firmada desde su vigencia. [Guía §6.5](./GUIA_OPERATIVA_BLOQER_V2.md#65-tramitar-una-orden-de-cambio-desde-una-consulta-técnica)

**Verificación local.** Se comprobaron el redondeo al centavo de variaciones con signo, una orden sin costo por un cambio de plazo, el reenvío tras un rechazo y la separación de expedientes de distintas empresas. La aprobación y la aplicación de la orden conservan las cantidades presupuestadas y los movimientos de caja. [Ciclo de la orden](../../packages/services/src/change-orders/change-order-lifecycle.live.test.ts) · [Alcance y respaldo](../../packages/services/src/change-orders/change-order-access.live.test.ts)

**Demo con sesión.** En Obra Demo Norte el jefe respondió la consulta `dc6e973a-39ef-4672-a1ae-8f9334838081` y creó la orden `ade87187-9862-443d-8ca6-ab0e22241a10`. La excavación aumentó 2,50 m³ y el hormigón disminuyó 0,25 m³. Los renglones dieron +ARS 7.000,13 y −ARS 250,03, con un costo estimado neto de **ARS 6.750,10**. En otra sesión, el Propietario aprobó la orden y después aprobó y registró el PDF de la adenda `19002006-929a-4142-a665-2594086356b3`. El contrato `cf0852a9-ab77-4776-bd21-2b9b768cc5c9` pasó de ARS 12.000.000,00 a **ARS 12.009.350,41** por el precio pactado de la adenda. El jefe abrió otra vez el original y siguió la consulta, la orden aplicada y la adenda firmada. La ficha se comprobó en escritorio, tablet y dos tamaños de teléfono. [Recorrido autenticado reproducible](../../apps/web/e2e/authenticated-smoke/project-change-order.spec.ts)

**Decisión del Owner.** Un Administrador o Propietario independiente aprueba todas las órdenes, incluidas las internas. [D-164](./00-product/DECISION_LOG.md#d-164--aprobación-independiente-de-toda-orden-de-cambio)

**Próximo cierre de publicación.** Integrar la orden de cambio y desplegar su migración `20261204030000_project_change_orders`. El control de esquema verifica los vínculos con la consulta, la partida y el contrato de la adenda. El PR #82 publica el circuito anterior de contrato y adenda, con la migración `20261204010000_project_contracts_addenda`.

**Lo que falta de esta fase.** De los cuatro frentes de H, después del cambio de alcance de cliente quedan H3 y H4. Para H3 se propone el portal de un cliente en una obra. El primer cierre verificable consiste en que pueda abrir el avance certificado habilitado y que al retirar el acceso deje de verlo. H4 completa la entrega final y las garantías a partir del índice documental existente. Q-057 conserva los contratos con otras contrapartes y la corrección excepcional de instrumentos firmados.

**Plan global.** Después de H se propone abrir I, Integraciones, con el ingreso documental por correo y un primer caso concreto de API o webhook con credenciales revocables. El Owner había diferido estas iniciativas y cada una requiere acordar el caso. En paralelo quedan la entrega efectiva y las reglas de correo y WhatsApp, las aprobaciones pendientes, la capacitación por rol, la aceptación de operadores y los controles de datos maestros. Compras y Finanzas conservan su cierre de desarrollo. Falta el recorrido con sesión de prueba en producción de Ingreso documental y Nueva OC. La OC-005 queda reservada a Compras, Depósito, Finanzas y Tesorería. MCP y el respaldo externo siguen diferidos.

<a id="integraciones-y-prioridades"></a>

## 70. Integraciones en demo y prioridades para INDARI

El Owner informa que la estructura actual cubre bien la operación de INDARI y señala Gantt y reportes como mejoras. El orden siguiente es una recomendación de producto basada en ese uso y en las capacidades comprobables del repo. Los circuitos de Compras, Finanzas y Obra de los §§63–69 conservan su cierre de desarrollo. La OC-005 queda reservada a Compras, Depósito, Finanzas y Tesorería.

**I1 en demo.** El receptor incorpora un PDF o imagen por ingreso en la bandeja de la empresa y respeta los permisos de su cuenta técnica. Un reintento recupera el mismo original. Cada alta fiscal posterior requiere revisión y acción del operador. Para completar una recepción real por correo queda conectar un buzón exclusivo de prueba, enviar un original y cotejarlo en la bandeja. La activación para INDARI es una decisión separada. [Decisión y alcance](./00-product/DECISION_LOG.md#d-165--recepción-documental-por-correo-en-demo)

**Evidencia local de I1.** Una entrega firmada con adjuntos sintéticos entró por el mismo controlador que usa el portal. En PostgreSQL de prueba quedó una sola entrada por el PDF válido, atribuida a la cuenta técnica de su empresa. Se abrió el original y se leyó su total de **ARS 1,01**. Al repetir la entrega, el proveedor simulado descargó el PDF una sola vez en total. Las cantidades de facturas, cuentas por pagar, pagos, movimientos de caja, asientos y movimientos de stock conservaron sus valores previos. Se comprobó también la recuperación después de interrumpir la carga y el respeto a un descarte o un borrador creado por un operador. El transporte de correo y el almacenamiento usaron archivos sintéticos. [Verificación reproducible](../../packages/services/src/ap/document-intake-email.live.test.ts)

**Finanzas en la aplicación compilada.** En Chromium local, Finanzas abrió la bandeja de Bloqer Demo Construcciones. Dos entregas HTTP firmadas del mismo comprobante dejaron una fila en **Pendiente de revisión**. Desde **Revisar → Consultar original**, Finanzas abrió el PDF del ingreso `84e3548f-3862-4728-80c6-2bb24ef97337`. Su SHA-256 coincidió con el PDF remitido. La prueba usa otra identidad para la recepción y genera un PDF y capturas reproducibles en CI. [Recorrido de Finanzas](../../apps/web/e2e/authenticated-smoke/document-intake-email.spec.ts)

**Publicación del circuito de H2.** La entrega que enlaza la consulta técnica, la orden de cambio y la adenda tiene su propio despliegue y su migración de producción. En la primera ejecución, GitHub interrumpió el recorrido autenticado al alcanzar los 35 minutos de trabajo. Se amplió a 50 minutos el límite del trabajo completo para permitir terminar las tres vistas después de una compilación lenta. [Orden de cambio (§69)](#orden-de-cambio-desde-consulta) · [PR #83](https://github.com/simonbravin/bloqer-v2/pull/83) · [Controles de la versión vigente](https://github.com/simonbravin/bloqer-v2/pull/83/checks)

| Prioridad | Trabajo y criterio de cierre |
|---|---|
| **Seguimiento semanal publicado** | El jefe puede abrir la tarea desviada en Gantt y contrastar el plan con el parte aprobado al mismo corte. Finanzas y Dirección pueden cotejar las cifras y la cobertura en el Excel de R-002. [Producción y evidencia de demo](#cierre-semanal-gantt-r002) |
| **Cierre operativo pendiente** | Con una cuenta de prueba autorizada, abrir en producción Ingreso documental, Nueva OC y el circuito de cambios de obra. Revisar acceso y apertura de fichas sintéticas. La aceptación de operadores se registra cuando ocurra. Mantener la recuperación de documentos y corregir datos maestros puntuales que impidan la operación. |
| **Cuando exista demanda** | H3, portal externo, cuando un cliente necesite consultar avance certificado. H4, dossier final y garantías, al acercarse una entrega de obra. Nuevas contrapartes contractuales, más aprobaciones, agrupación de avisos o envío efectivo por WhatsApp/correo, cuando exista una contraparte, un responsable y un flujo frecuente. Incorporar capacitación y limpieza masiva de datos si aparecen errores repetidos. |
| **Etapas posteriores** | De I quedan I2, API o webhook para un consumidor identificado, I3, MCP, e I4, integraciones fiscales, bancarias o BIM. Quedan también escaneo y coincidencias entre canales, automatización adicional de remitos, versiones históricas del Gantt y ampliaciones de IA sujetas a un caso concreto. La copia externa independiente conserva la postergación acordada y su riesgo de recuperación. |

**Criterio para abrir otro frente.** Después de Gantt y R-002, tomar de la fase J la ayuda por rol y el seguimiento de los errores que aparezcan en uso. El siguiente reporte será el que Administración utilice para decidir cada semana. Una repetición manual medible justificaría avanzar con una integración. Hasta entonces, I2–I4 y H3–H4 pueden esperar. La matriz A–J del §4 conserva el inventario completo.
