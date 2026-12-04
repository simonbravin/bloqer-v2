# Conciliación del alcance de automatización y del checkout — 28/11/2026

## 1. Encargo y base

El Owner pidió revisar las diez categorías originales, identificar qué está publicado, qué falta commitear y qué falta desarrollar, y preparar un plan para terminarlas. Modalidad: planificación y contraste estático de código/historial, sin implementación de módulos ni auditoría global de comportamiento.

- Base remota: `main 7cd514089bbf03c33bebe2b622370812ed713843`; árbol `8f4a6ab92bdb261f9c140640591b67a9d786747f`.
- Checkout original: `codex/pruebas`, HEAD `71db5fd9`, 303 entradas de estado. Se preservó su contenido operativo.
- Copia de lectura: `.worktrees/plan-next-20261128`. Se compararon sus 2.919 archivos con los blobs de main: **cero diferencias**, admitiendo CRLF/LF equivalentes. Este control se hizo antes de las ediciones documentales de esta entrega.
- GitHub: sin PR abiertos al iniciar; main contiene PR #43 y los lotes previos. No se confunde una rama que conserva commits históricos con trabajo nuevo sin publicar.
- Fuentes: GitHub mediante conexión del repositorio configurado y archivos locales; no se expusieron credenciales ni datos operativos.
- Responsable: agente principal. No hubo revisión independiente de otro agente.
- Antecedentes: [revisión UX/ERD](./2026-11-28-competitive-ux-erd.md) y [§26–27 del plan](../../PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md#26-estado-vigente-y-continuidad--28112026).

## 2. Fuentes y alcance

Leídos AGENTS, README, arquitectura/roadmap, guardrails y procedimiento; contrastados el plan A–J, módulos de Documentos, Compras, Notificaciones, Finanzas, Cronograma, RFI/Contratos/Cambios, roadmap AI, decisiones/preguntas abiertas, schema, rutas/servicios y configuración. Se verificó presencia y conexión de las capacidades relevantes; no se ejecutaron todas sus acciones ni se certificó toda la plataforma.

| Recorrido | Evidencia de implementación / exposición | Resultado del contraste |
|---|---|---|
| A2, factura asistida | `apps/web/app/api/ai/supplier-invoice-preview/route.ts` → `packages/services/src/ap/supplier-invoice-document-preview.service.ts`; editor/guardado AP vigente | Propuesta efímera para factura ARS; piloto real pendiente. No bandeja por lote ni dedupe fiscal |
| B1, compartir OC | `purchase-order-document-actions.tsx` → export PDF autenticado; `navigator.share` o descarga/copia | Comunicación manual. No envío backend, callback, tracking ni recepción oficial de WhatsApp |
| C2/C4, avisos | Cron `notification-digest`, `notification-digest.service.ts`, `EmailDeliveryLog` | Resumen diario existente; P-EMAIL-06 conserva recuperación incierta pendiente. El log no prueba entrega |
| D1/D3/D4 | Route de audio → `purchase-request-audio.service.ts`; chat READ con scope | Audio SC y revisión disponibles bajo flags; parte por audio y WRITE genérico no se acreditan por ese flujo |
| E1/E2 | `procurement-quote-document.service.ts`; `supplier-quote-invitation.service.ts`, repositorio y `/cotizar` | Matriz/lectura y enlace revisable integrados. E2 probado en CI aislado; E1 con proveedor y E2 humano pendientes |
| E3/E4/F | Evidencia de entregas, seguimiento de compra, brief financiero, conciliación y proyección de caja | Cortes integrados; no constituyen puntaje genérico de proveedor, detector genérico ni resolución de las decisiones financieras abiertas |
| G1/H4 | `schedule-procurement.service.ts`; `document-delivery-index.service.ts`; routes/specs respectivos | Abastecimiento e índice documental; no offline ni módulo contractual |
| H1/H2/H3 | Spec RFIS/CONTRACTS/CHANGE_ORDERS, Q-057/D-122; schema y rutas | Contratos y RFI formales documentados, sin entidad/servicio/ruta operativa correspondientes. Un usuario con rol de lectura no acredita un portal externo |
| I/J | Rutas internas, exports, registry READ, límites en memoria y restauración sintética | No API pública scoped/webhooks de producto ni MCP desplegado. Cuotas compartidas/copia independiente/pilotos siguen abiertos |

La búsqueda en los archivos de código versionados encontró WhatsApp solo en el texto de compartir OC y ayuda; se contrastó el handler real, configuración y schema. No se encontraron adaptadores oficiales, modelos de conexión/mensajes ni callbacks WhatsApp. Para offline, las únicas coincidencias eran errores simulados en tests; no se encontró persistencia de borradores offline. Estos son hallazgos del alcance inspeccionado, no una auditoría universal de todas las integraciones posibles.

## 3. Evidencia del checkout

Se expandieron las rutas modificadas/sin seguimiento del estado Git y se compararon por contenido/hash con main. De 318 archivos fuente:

- 278 coinciden con main al normalizar CRLF/LF.
- 30 coinciden exactamente con blobs de revisiones históricas de main.
- 5 solo difieren por BOM o líneas finales.
- 4 son combinaciones anteriores/reordenamientos que carecen de mejoras ya publicadas.
- 1 es el índice generado anterior: 646 fragmentos frente a 656, sin fuentes ni rutas de chunks locales nuevas. Las diferencias de manifiesto están en Guía y Cronograma.

Los 47 archivos auxiliares restantes corresponden a copias de fuentes/índice y un reporte HTML. Los tres directorios anidados son checkouts de trabajo. No se borraron ni incorporaron a una publicación.

**Conclusión acotada:** no se identificó una funcionalidad inédita que falte commitear en los archivos fuente locales revisados. Esto no autoriza resetear el checkout ni concluir que todo el programa está desarrollado.

### Clasificación de los 40 archivos distintos de main

| Archivo | Clasificación | Evidencia |
|---|---|---|
| `.github/workflows/ci.yml` | histórica | Blob local `e6da319d75` en [d8f757fa](https://github.com/simonbravin/bloqer-v2/commit/d8f757fa64a7122545c1f2009d86f62a0262e71c) |
| `apps/web/e2e/README.md` | histórica | Blob local `1b7ecf7384` en [d94722e4](https://github.com/simonbravin/bloqer-v2/commit/d94722e4880dd896bedfe4a69feb39d1e774799d) |
| `apps/web/features/documents/components/document-form.tsx` | histórica | Blob local `49ae6021ec` en [2af647f7](https://github.com/simonbravin/bloqer-v2/commit/2af647f7529c306c625cee1469cc822a6709b5a6) |
| `apps/web/features/documents/components/entity-documents-panel.tsx` | histórica | Blob local `cdbcac327c` en [2af647f7](https://github.com/simonbravin/bloqer-v2/commit/2af647f7529c306c625cee1469cc822a6709b5a6) |
| `apps/web/features/documents/lib/client-upload-document.test.ts` | histórica | Blob local `b51983830f` en [2af647f7](https://github.com/simonbravin/bloqer-v2/commit/2af647f7529c306c625cee1469cc822a6709b5a6) |
| `apps/web/features/documents/lib/client-upload-document.ts` | histórica | Blob local `330a1db730` en [2af647f7](https://github.com/simonbravin/bloqer-v2/commit/2af647f7529c306c625cee1469cc822a6709b5a6) |
| `apps/web/features/field/components/field-pending-card.tsx` | formato | Diff limitado a BOM o líneas finales |
| `apps/web/features/finance/finance-hub-view.tsx` | histórica | Blob local `a5d3b4cd5c` en [d8f757fa](https://github.com/simonbravin/bloqer-v2/commit/d8f757fa64a7122545c1f2009d86f62a0262e71c) |
| `apps/web/features/help/lib/articles/concepts-reports.ts` | histórica | Blob local `0f38f5d34a` en [d8f757fa](https://github.com/simonbravin/bloqer-v2/commit/d8f757fa64a7122545c1f2009d86f62a0262e71c) |
| `apps/web/features/help/lib/articles/control.ts` | formato | Diff limitado a BOM o líneas finales |
| `apps/web/features/help/lib/articles/finance.ts` | histórica | Blob local `c02334ffe9` en [d8f757fa](https://github.com/simonbravin/bloqer-v2/commit/d8f757fa64a7122545c1f2009d86f62a0262e71c) |
| `apps/web/features/help/lib/articles/planning-procurement.ts` | histórica | Blob local `6d7fe04490` en [d8f757fa](https://github.com/simonbravin/bloqer-v2/commit/d8f757fa64a7122545c1f2009d86f62a0262e71c) |
| `apps/web/features/help/lib/articles/setup-treasury.ts` | combinación anterior | Diff revisado: exports/secciones reordenados y actualizaciones posteriores ausentes |
| `apps/web/features/treasury/components/bank-reconciliation-workspace.tsx` | histórica | Blob local `90b1ae7723` en [d8f757fa](https://github.com/simonbravin/bloqer-v2/commit/d8f757fa64a7122545c1f2009d86f62a0262e71c) |
| `docs/bloqer2.0/00-product/DECISION_LOG.md` | histórica | Blob local `f413adeeb2` en [d8f757fa](https://github.com/simonbravin/bloqer-v2/commit/d8f757fa64a7122545c1f2009d86f62a0262e71c) |
| `docs/bloqer2.0/00-product/OPEN_QUESTIONS.md` | histórica | Blob local `2aecbad0b4` en [d8f757fa](https://github.com/simonbravin/bloqer-v2/commit/d8f757fa64a7122545c1f2009d86f62a0262e71c) |
| `docs/bloqer2.0/01-domain/EVENTS_AND_AUTOMATIONS.md` | histórica | Blob local `2375e4afc2` en [d8f757fa](https://github.com/simonbravin/bloqer-v2/commit/d8f757fa64a7122545c1f2009d86f62a0262e71c) |
| `docs/bloqer2.0/01-domain/STATE_MACHINES.md` | histórica | Blob local `08e5c95e3d` en [d8f757fa](https://github.com/simonbravin/bloqer-v2/commit/d8f757fa64a7122545c1f2009d86f62a0262e71c) |
| `docs/bloqer2.0/02-modules/DOCUMENTS.md` | histórica | Blob local `e6453b180f` en [d94722e4](https://github.com/simonbravin/bloqer-v2/commit/d94722e4880dd896bedfe4a69feb39d1e774799d) |
| `docs/bloqer2.0/02-modules/REPORTING.md` | formato | Diff limitado a BOM o líneas finales |
| `docs/bloqer2.0/08-architecture/DEPLOYMENT_SMOKE_TEST.md` | combinación anterior | Diff revisado: exports/secciones reordenados y actualizaciones posteriores ausentes |
| `docs/bloqer2.0/08-architecture/IMPLEMENTATION_ROADMAP.md` | histórica | Blob local `59e2168fff` en [d94722e4](https://github.com/simonbravin/bloqer-v2/commit/d94722e4880dd896bedfe4a69feb39d1e774799d) |
| `docs/bloqer2.0/08-architecture/PENDING_ARCHITECTURE_ITEMS.md` | histórica | Blob local `a17dc235ce` en [d8f757fa](https://github.com/simonbravin/bloqer-v2/commit/d8f757fa64a7122545c1f2009d86f62a0262e71c) |
| `docs/bloqer2.0/08-architecture/TECHNICAL_ERD.md` | histórica | Blob local `797af6a3df` en [d8f757fa](https://github.com/simonbravin/bloqer-v2/commit/d8f757fa64a7122545c1f2009d86f62a0262e71c) |
| `docs/bloqer2.0/GUIA_OPERATIVA_BLOQER_V2.md` | histórica | Blob local `020970d6e6` en [d8f757fa](https://github.com/simonbravin/bloqer-v2/commit/d8f757fa64a7122545c1f2009d86f62a0262e71c) |
| `docs/bloqer2.0/README.md` | histórica | Blob local `abce885e92` en [d8f757fa](https://github.com/simonbravin/bloqer-v2/commit/d8f757fa64a7122545c1f2009d86f62a0262e71c) |
| `packages/ai/knowledge/generated/docs-index.json` | generado anterior | 646 fragmentos vs 656; sin fuentes ni rutas de chunks nuevas |
| `packages/database/src/seed-docs-guide.ts` | histórica | Blob local `3fd3aa1f6a` en [d8f757fa](https://github.com/simonbravin/bloqer-v2/commit/d8f757fa64a7122545c1f2009d86f62a0262e71c) |
| `packages/report-pdf/src/index.ts` | combinación anterior | Diff revisado: exports/secciones reordenados y actualizaciones posteriores ausentes |
| `packages/services/src/documents/document-access-audit.live.test.ts` | histórica | Blob local `028d324875` en [2af647f7](https://github.com/simonbravin/bloqer-v2/commit/2af647f7529c306c625cee1469cc822a6709b5a6) |
| `packages/services/src/finance/finance-hub-overview.service.ts` | histórica | Blob local `b405747e76` en [d8f757fa](https://github.com/simonbravin/bloqer-v2/commit/d8f757fa64a7122545c1f2009d86f62a0262e71c) |
| `packages/services/src/index.ts` | combinación anterior | Diff revisado: exports/secciones reordenados y actualizaciones posteriores ausentes |
| `packages/services/src/report-exports/report-export.service.ts` | formato | Diff limitado a BOM o líneas finales |
| `apps/web/e2e/authenticated-smoke/chat-context.spec.ts` | histórica | Blob local `0c01b0ff13` en [d8f757fa](https://github.com/simonbravin/bloqer-v2/commit/d8f757fa64a7122545c1f2009d86f62a0262e71c) |
| `apps/web/e2e/authenticated-smoke/document-pilot.spec.ts` | histórica | Blob local `48765b35f9` en [2af647f7](https://github.com/simonbravin/bloqer-v2/commit/2af647f7529c306c625cee1469cc822a6709b5a6) |
| `apps/web/e2e/authenticated-smoke/reconciliation-review.spec.ts` | histórica | Blob local `20c14f5cfc` en [d8f757fa](https://github.com/simonbravin/bloqer-v2/commit/d8f757fa64a7122545c1f2009d86f62a0262e71c) |
| `apps/web/e2e/authenticated-smoke/supplier-quote-link.spec.ts` | histórica | Blob local `746a0abe1d` en [d8f757fa](https://github.com/simonbravin/bloqer-v2/commit/d8f757fa64a7122545c1f2009d86f62a0262e71c) |
| `docs/bloqer2.0/PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md` | histórica | Blob local `eca34d2df7` en [d8f757fa](https://github.com/simonbravin/bloqer-v2/commit/d8f757fa64a7122545c1f2009d86f62a0262e71c) |
| `packages/services/src/procurement/supplier-quote-invitation.live.test.ts` | histórica | Blob local `09506c7ae6` en [d8f757fa](https://github.com/simonbravin/bloqer-v2/commit/d8f757fa64a7122545c1f2009d86f62a0262e71c) |
| `packages/services/src/report-exports/operational-list-export-pure.ts` | formato | Diff limitado a BOM o líneas finales |

## 4. Hallazgos y tratamiento

- **PLAN-01 — continuidad incompleta del programa.** Mejora de planificación: los cierres recientes priorizaban los lotes seleccionados y pilotos, mientras el cuadro original incluía capacidades sin desarrollo. Se actualizó el encabezado y se añadió §28 con las diez categorías, secuencia, decisiones, responsables y criterios de cierre. No se declaró un defecto funcional nuevo.
- **PLAN-02 — checkout desfasado.** Estado operativo confirmado por hashes e historial. No procede un commit masivo. El trabajo futuro parte de main; la sincronización de la carpeta original conserva cualquier trabajo ajeno y debe tratarse por separado.
- **PLAN-03 — WhatsApp manual frente a integración oficial.** Brecha de producto documentada y confirmada en código, no regresión: B2/B3/B4 siguen pendientes. Q-099 y P-COMMS-01 preparan identidad y recuperación antes de implementar.
- **PLAN-04 — documentación no equivale a módulo construido.** Se mantiene la diferencia entre adenda económica/índice documental y contrato/RFI/portal. La nueva planificación incluye sus entregas y decisiones, sin inventar un schema.

## 5. Cambios de esta entrega

Solo documentación: plan integral, Q-099, P-COMMS-01, referencias del roadmap/índice/registro y este informe. No se modificaron código de producto, dependencias, schema, estados, reglas financieras, flags, datos ni configuraciones externas. No se enviaron comunicaciones a terceros.

Sin impacto funcional en Guía/Help/tools/knowledge: describir funciones futuras como disponibles sería incorrecto. `check-docs-index.ts` aprobó con 656 fragmentos y hash fuente `715dbe87dad3…`; no fue necesario regenerar conocimiento. La comprobación documental confirmó las 40 oportunidades únicas, el ancla de continuidad y los enlaces relativos de los siete archivos editados, excluyendo ejemplos de código.

## 6. Verificación y límites

- Comparación de blobs de la base: 2.919 comprobados, cero diferencias antes de editar documentación.
- Clasificación local: 318 archivos fuente revisados; hashes históricos y diffs para los restantes.
- Evidencia previa, no reejecutada aquí: [CI de PR #43](https://github.com/simonbravin/bloqer-v2/actions/runs/46178058783) y [CI de main](https://github.com/simonbravin/bloqer-v2/actions/runs/46179545986), ambas exitosas. El piloto registró 15 recorridos públicos y 77 autenticados aprobados; un caso por condición de viewport y el job externo omitidos.
- Publicación previa comprobada: estado Vercel exitoso para `7cd5140`; no equivale a inspección autenticada del portal ni SQL de producción.
- No ejecutados en esta revisión: nuevos tests de aplicación, navegación, llamadas reales a IA/R2/Meta, migraciones y consultas productivas. No hubo cambios de comportamiento que justificaran otra regresión amplia.
- Último bloqueo de acceso productivo: registrado en §27; no se reintentó ni se declaró reparado durante esta planificación.
- Referencias Meta actuales verificadas en documentación oficial; detalle en §28.6. No se presume app aprobada, número conectado ni costo contratado.

## 7. Revisión independiente

No hubo una segunda revisión independiente. Se hicieron pasadas separadas de documentación, árbol de código, historial/hashes, diferencias y criterios de cierre. El resultado es un inventario/plan con evidencia, no certificación funcional ni de seguridad.

## 8. Continuación

[§28 del plan](../../PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md#cierre-integral) es la referencia vigente. Próximo lote: B2/B3 con C4/J1, precedido por Q-099 y su ADR. Los pilotos ya construidos avanzan cuando tengan acceso efectivo; no sustituyen el desarrollo restante. Mantener todos los IDs A1–J4 y separar implementación, publicación, activación y uso real en cada cierre.
