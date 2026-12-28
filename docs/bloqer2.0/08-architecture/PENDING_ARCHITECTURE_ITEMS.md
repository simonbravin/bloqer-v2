# Pending architecture items — Bloqer 2.0

> Lista viva de **decisiones técnicas pendientes** y mejoras sugeridas. Completar antes o durante Phase 0 / implementación.  
> **No** sustituye [`../00-product/OPEN_QUESTIONS.md`](../00-product/OPEN_QUESTIONS.md) (producto); aquí predomina **cómo** modelar o implementar.

## Fronteras detectadas por la auditoría global

## P-AG10-01 — FX de movimientos manuales y transferencias

- **Origen:** frontera detectada en AG-09 al contrastar el alta Solo caja con D-008/MONEY_MODEL. La auditoría completa de cuentas, movimientos y transferencias corresponde a AG-10, aún no iniciada.
- **Evidencia:** AccountMovement conserva amount/currency pero no tiene columnas fxRate/amountArs; InternalTransfer tampoco representa un snapshot FX. Payment/Collection y facturas sí lo tienen y se corrigen/verifican en AG-09. Agregar un campo visible sin persistencia perdería el dato ingresado.
- **Pendiente:** diseñar representación, todos sus escritores/lectores/GL, tratamiento explícito de históricos desconocidos y migración. Requiere propuesta y autorización de nuevos campos conforme AGENTS §5; no se presume FX 1 para moneda extranjera ni se regularizan históricos automáticamente.
- **Estado:** Q-081 aprobada como D-134. Se agregan columnas en `AccountMovement`, y la transferencia propia lee el snapshot de sus piernas. Migración validada en base aislada. Implementación y verificación de escritores, lectores y UI en [AG-10](./platform-audit/2026-11-05-ag-10-treasury-accounting.md).

## INDARI / Casa Hogar — auditoría del 21/10/2026

Plan de trabajo: [INDARI_CASA_HOGAR_IMPROVEMENT_PLAN.md](./INDARI_CASA_HOGAR_IMPROVEMENT_PLAN.md). Los siguientes pendientes no autorizan cambios de datos ni nuevos modelos.

### P-IND-01 — Reconciliar procedencia de tres migraciones aplicadas

- **Estado:** VERIFICACIÓN ESTRUCTURAL COMPLETADA 21/10/2026; procedencia histórica exacta no recuperada. Ver [resultados de fase 0](./INDARI_CASA_HOGAR_PHASE_0.md).
- **Hallazgo aclarado:** los checksums de `20260807220000_d074_treasury_settlement_method`, `20260807230000_d075_bank_reconciliation` y `20260808140000_d078_period_close` son etiquetas literales, no hashes SHA-256. Se repiten en producción y dev. Los registros no permiten identificar el SQL original ni quién los registró.
- **Distinción:** la diferencia de `20260914120000_d115_fiscal_credit_debit_notes` sí se explica por CRLF local; producción coincide con Git/LF.
- **Evidencia:** 69 migraciones reproducidas en DB vacía aislada. Producción y reconstrucción coinciden en 1.206 columnas, 346 restricciones, 355 índices y 387 valores de enum. No se compararon exhaustivamente funciones, triggers, roles ni datos.
- **Medida:** conservar la salvedad de trazabilidad; no editar checksums, reescribir migraciones aplicadas ni usar reset/resolve para ocultar las etiquetas. No hay divergencia estructural detectada que justifique una reparación de producción.
- **Dependencia:** habilita desarrollar PR sin schema. Las futuras migraciones requieren ensayo específico, revisión de objetos afectados fuera de esta comparación y controles ordinarios de despliegue; la coincidencia no certifica todos los objetos de la DB.

### P-IND-02 — Cobertura de factura y concurrencia OC/recepción

- **Estado:** CORREGIDO Y VERIFICADO EN DB AISLADA 21/10/2026. Carrera reproducida: Dos disparadores simultáneos (panel OC/recepción) provocaron P2002 por numeración de factura duplicada. No demuestra causa de duplicados históricos.
- **Corrección implementada:** bloqueo de la OC y lectura de cobertura/creación/refresco del borrador en una única transacción. `createSupplierInvoice` admite cliente transaccional interno; sin transacción anidada ni nueva restricción «una factura por OC».
- **Contexto:** cobertura por cabecera/línea vinculadas no cuenta de igual modo registros legacy sin vínculos. Buscar un borrador existente antes de crear no demuestra exclusión de dos disparadores simultáneos.
- **Verificación:** panel OC y recepción simultáneos devuelven el mismo ID; una segunda recepción amplía ese borrador; anularlo permite uno nuevo sin contar el anulado. Cobertura final recibida 847, facturada 242, reservada 605, pendiente 0 y pagada 121 (datos sintéticos). Vínculos de líneas conservados. No cambia la numeración general de documentos de otras OC concurrentes (P-ERD-04).
- **Cierre:** reproducción y fix de causa con regresión, o evidencia de que el control actual cubre el escenario. Regularización legacy separada y respaldada por comprobantes; no asociar por texto/importe silenciosamente.

**Continuación fase 2 (21/10/2026):** controles D-066 de vínculos de líneas automáticas al crear/editar/emitir; aislamiento de lectura y edición por empresa y membresía de obra; avisos de cobertura por cantidad incompleta en facturas con vínculo solo de cabecera. Alta manual conserva ese caso válido. Suite AP aislada: 6 escenarios aprobados, incluyendo emisión única, NC/ND, crédito/deuda, caja y devengado. Sin migraciones ni regularización histórica. Ver §13 del plan.

### P-IND-03 — Acreditar versión de portal y entorno de regresión

**Estado vigente 22/10/2026:** publicación y migración de producción acreditadas; queda smoke operativo UI. PR #1 integrado, SHA `1d07699a`, deployment Vercel `9SKYgHtUNWHcZs6z7trTLGXaWwqU` Ready con alias `portal.bloqer.app`. D-118 aplicada: 70 migraciones, 191 líneas anteriores preservadas y clasificación null. Recuperación Neon de 6 horas verificada antes de migrar. Login/sesión/consola correctos; la cuenta de plataforma carece de contexto operativo para revisar Casa Hogar. No ampliar permisos para el smoke. Preview diferido explícitamente por Owner; se mantienen overrides de DB, sin cambios de URL/clave. Ver §17 del plan INDARI. El seguimiento siguiente es histórico, no el estado de publicación vigente.

**Seguimiento 21/10/2026:** reabierto por pedido del usuario antes de fase 2. Se identificó el proyecto Vercel `bloqer-v2-web` y se ofreció su integración; aún falta conexión autenticada para acreditar el alias. El push a una rama de revisión no acredita producción.

- **Estado:** PARCIAL 21/10/2026. Último deployment GitHub Production `6764344935` exitoso con SHA `527c824c9ad9009b0d9cf2d729a184dc5f2e31f9`, base de la intervención. La vista previa de `399128cf` pasó Vercel y CI; no acredita el alias de producción. Falta acreditar la asignación actual del alias de portal desde Vercel autenticado.
- **Entorno listo:** DB `bloqer_indari_phase0_20261021` en compute dev, con 69 migraciones y fixtures sintéticos protegidos. Integración ampliada: 13 casos distintos aprobados (12 juntos y el caso adicional de recepción posterior en una ejecución dirigida de 2 casos); ver P-IND-02/04. No equivale a E2E UI aprobado.
- **Acción pendiente:** verificar alias/deployment antes de publicar y completar regresión de cada PR. `prisma validate` y pruebas unitarias no sustituyen esa comprobación.
- **Fase 3 / D-118:** migración aditiva de clasificación aplicada en DB aislada (70 migraciones). Confirmar también las URLs efectivas del preview antes de push: `vercel-migrate-if-needed.mjs` aplica automáticamente las migraciones pendientes al entorno del build. La autorización del campo no acredita el destino. Producción aún no migrada; guía de recuperación y smoke en `DEPLOYMENT_SMOKE_TEST.md`.
- **Fase 4:** Vercel autenticado confirmó el alias `portal.bloqer.app` en Production, deployment `G2wxsALbkwt2mWCeriW6SB9HjmGS`, SHA `527c824c`. El preview de `b3d178cb` figura exitoso, pero heredaba las conexiones compartidas Production/Preview. Con autorización explícita se guardaron `DATABASE_URL` y `DIRECT_URL` exclusivas de Preview para `codex/indari-pendientes-decimales`, apuntando a la DB aislada; se aplican al próximo deployment. No se cambiaron las variables de Production. Otras ramas siguen pendientes de aislamiento global y no deben usarse para probar migraciones. Consulta de solo lectura confirma que D-118 todavía no está aplicada en producción. Recuperación Neon y smoke publicados pendientes; revisión/controles en §16 del plan.
- **Entrega de revisión:** PR #1 / `08b13fdf`, CI aprobado (E2E omitido) y Vercel exitoso. El build acreditó DB aislada/70 migraciones. Smoke detenido porque el acceso del preview redirige a producción: separar `AUTH_URL`, `APP_URL`, `NEXT_PUBLIC_APP_URL` y `AUTH_SECRET` por rama antes de continuarlo. Owner consultado; ningún cambio de esas variables aplicado todavía. No promover este preview como si estuviera validado funcionalmente.
- **Cierre:** versión y destino de pruebas documentados por entrega. No usar datos reales de Casa Hogar como fixtures mutables.

### P-IND-04 — Timeout de adjudicación en integración aislada

**Seguimiento 21/10/2026:** reabierto por pedido del usuario. Corrección implementada y regresión aislada de adjudicación aprobada (parcial, concurrencia, rollback, anulación/readjudicación y lote de dos proveedores).

- **Estado:** CORREGIDO Y VERIFICADO EN DB AISLADA 21/10/2026; publicación y smoke UI pendientes (P-IND-03).
- **Evidencia:** `procurement-regression.live.test.ts` falla al adjudicar una de dos líneas con Prisma `P2028`: 5.160 ms y 5.560 ms frente al límite de 5.000 ms, en dos ejecuciones. La DB confirma ambas SC sin líneas adjudicadas ni líneas de OC persistidas tras los fallos.
- **Alcance:** falla desde esta conexión al compute de desarrollo; no prueba que portal tenga la misma latencia ni que explique OC-051. Los otros tres casos de integración pasan.
- **Corrección:** creación de líneas y vínculo a SC por lote; totales de cabecera con el mismo helper canónico sobre las líneas seleccionadas, sin releerlas; quitada la lectura redundante de cotización; settings y clasificación EDT usan el cliente transaccional. Se conserva la relectura de líneas después del bloqueo. Timeout explícito de 30 s solo en adjudicación y anulación vinculada a SC, con espera de conexión de 10 s, sin cambio global. La anulación también reprodujo P2028 con 5 s antes del ajuste.
- **Cierre técnico:** regresión aprobada con configuración efectiva del servicio, sin override del test. La publicación sigue condicionada a P-IND-03 y smoke UI.

## ERD / modelo físico (ver [`TECHNICAL_ERD.md`](./TECHNICAL_ERD.md))

| ID | Tema | Acción sugerida |
|---|---|---|
| P-ERD-01 | Forma del puente **collection/payment → AR/AP** (`*_application` vs líneas embebidas) | **HECHO 2026-08-08** — 1:1 sin `*_application`; parcialidad = múltiples docs ([D-081]) |
| P-ERD-02 | Columna **`balance`** en `receivable`/`payable`**: solo derivada vs mantenida por servicio | **HECHO 2026-08-08** — `paidAmount`/`originalAmount` mantenidos; balanceDue derivado; OVERDUE on-read ([D-081]) |
| P-ERD-03 | Tabla explícita **`direct_sale`** vs solo `sales_invoice` sin `certification_id` | Alinear con venta directa |
| P-ERD-04 | **Numeración correlativa** ([Q-002](../00-product/OPEN_QUESTIONS.md)) | Tabla `number_sequence` vs advisory lock |
| P-ERD-05 | Modelo fino de **`tax_line`** y polimorfismos | Normalización vs pragmatismo Fase 1 |
| P-ERD-06 | Entidad **línea de extracto** en conciliación bancaria | **HECHO 2026-08-08** — tabla `BankStatementLine` ([D-081]) |
| P-ERD-07 | **UUID v4 vs v7** | **HECHO 2026-05-07** — UUID v4 elegido. Ver ADR-Phase1-01. |
| P-ERD-08 | **Equipo de obra / R-USR-007** | **Antecedente superado por ACL [D-111], revalidado AG-01 (03/11/2026):** `ProjectTeamMember` conserva función de roster; `ProjectMembership` + `ProjectAccessMode` controlan acceso. Pendientes, shell, empresa y avisos se corrigieron y verificaron con suites SQL aisladas; ver [AG-01](./platform-audit/2026-11-03-ag-01-identity-access.md). La revisión operativa/visual completa de Field sigue en AG-11. |
| P-PUR-01 | **Oleada B compras** (atajo alto nivel, auto-confirm on approve, auto-draft AP) | **Hecho 2026-08-30** — [D-106]/[D-107]/[D-108]. Commitment unificado / Workflows → Oleada C ([Q-060]). |

## Gastos generales → obra (D-040)

| ID | Tema | Acción sugerida |
|---|---|---|
| P-GG-01 | ~~**Q-013 opción 3**~~ — prorrateo automático de GG según peso del CD del período | **Hecho:** `Company.overheadAllocationMode` (`MANUAL` \| `AUTO_WEIGHT`); `overhead-auto-weight.service.ts` |
| P-GG-02 | Filtro de período en margen neto | Rentabilidad suma **todas** las imputaciones manuales históricas; filtro `periodFrom`/`periodTo` en `getProjectOverheadAmount` listo para reportes con rango |
| P-GG-03 | Moneda de imputación manual | Debe coincidir con presupuesto aprobado del proyecto (validado en servicio) |

## Reportes (ver [`REPORTING_DATA_MODEL.md`](./REPORTING_DATA_MODEL.md))

| ID | Tema | Acción sugerida |
|---|---|---|
| P-RPT-01 | Vistas SQL para joins repetidos | Crear cuando haya 3+ copias del mismo SQL |
| P-RPT-02 | MV para `payment_status` / `settlement_status` materializados | Solo si perf muestra necesidad; documentar staleness |
| P-RPT-03 | Query builder ([Q-010](../00-product/OPEN_QUESTIONS.md)) | Lista blanca de tablas + límites |

## API / transporte (ver [`API_STRUCTURE.md`](./API_STRUCTURE.md))

| ID | Tema | Acción sugerida |
|---|---|---|
| P-API-01 | Lista cerrada de rutas que **deben** ser Route Handler vs Action | Tabla en ADR cuando exista `app/` |
| P-API-02 | **Idempotency-Key**: tabla y TTL de dedupe | Diseñar con tesorería |
| P-DOC-05 | **Upload create-subcontrato → direct-to-R2** | UI Documentos / evidencias / facturas ya usan initiate→PUT→confirm (hasta 50 MB; CORS en bucket). Pendiente: adjuntos al *crear* subcontrato (aún Server Action, tope ~3.5 MB). Ver [`FILE_STORAGE_ARCHITECTURE.md`](./FILE_STORAGE_ARCHITECTURE.md). |

## Repo / packages (prompt 3)

| ID | Tema | Acción sugerida |
|---|---|---|
| P-REP-01 | Nombres exactos de paquetes (`@bloqer/*`) | Definir al crear `pnpm-workspace.yaml` |
| P-REP-02 | **Turborepo** on/off ([ADR-006](./ARCHITECTURE_DECISION_RECORDS.md)) | Decidir al segundo paquete compilable |
| P-REP-03 | Ubicación de **E2E** (`apps/web/e2e` vs root) | **HECHO 2026-08-08** — `apps/web/e2e` + Playwright; CI job opcional con secrets |

## Certificaciones / concurrencia

| ID | Tema | Acción sugerida |
|---|---|---|
| P-CERT-01 | `issueCertification` corre dentro de una txn READ COMMITTED. Reduce la ventana de race condition pero no la elimina si dos DRAFT certs para el mismo `wbsNodeId` se emiten simultáneamente | Añadir advisory lock (`pg_try_advisory_xact_lock`) o usar `SERIALIZABLE` isolation cuando aparezca alta concurrencia real |

## Tesorería / Cobranzas (Phase 3C — implementado 2026-05-08)

| ID | Tema | Acción sugerida |
|---|---|---|
| P-TRZ-01 | **OVERDUE derivado en lectura** — `serializeReceivable` computa `OVERDUE` en cada `getReceivableById` / `listReceivablesByProject`. Costoso a escala pero correcto | Agregar background job / cron que persiste `status = OVERDUE` en DB cuando haya > 10k cuentas |
| P-TRZ-02 | **FX collections no soportado** — `createCollection` valida `account.currency === receivable.currency`. Multi-divisa requiere tipo de cambio negociado | **DIFERIDO** cierre Phase 3 ([D-081]) — misma moneda; `ExchangeRate` fuera de fases 0–5 |
| P-TRZ-03 | **Política de saldo negativo** — `createInternalTransfer` bloquea si `sourceBalance < amount` (D4). No hay "overdraft autorizado" | **DIFERIDO** cierre Phase 3 ([D-081]) — saldo no negativo; sin `allowOverdraft` |
| P-TRZ-04 | **Ajustes manuales** — UI genérica `/tesoreria/cuentas/[id]/ajuste` | **HECHO 2026-08-08** — `registerManualTreasuryAdjustment` + UI ([D-081]); también vía conciliación [D-075] |
| P-TRZ-05 | **Conciliación bancaria** — manual + CSV + OFX + ajuste desde extracto + reapertura formal ([D-080]). API bancaria → `INTEGRATIONS_FUTURE` | **HECHO 2026-08-08** (API banco fuera de fases 0–5) |
| P-TRZ-06 | **Doble conteo saldo inicial** — `getAccountBalance` sumaba `TreasuryAccount.openingBalance` **y** movimientos `OPENING_BALANCE` | **HECHO 2026-05-29** — `resolveOpeningBase` + `getAccountBalanceAsOf` en `balance.service.ts`; reportes tesorería migrados. Cuentas legacy sin movimiento siguen usando el campo. |
| P-TRZ-07 | **Tests e2e de concurrencia** — locking optimista en create/cancel payment/collection | **HECHO 2026-05-29** — `assertOptimisticRowUpdate` centraliza contrato (`count === 1`); 76 tests unitarios cubren guards + locking + balance. Tests DB paralelos diferidos hasta CI con infra dedicada (no blocker Fase A). |

## Contradicciones a vigilar

- Cualquier divergencia entre [`BACKEND_LAYERING`](./BACKEND_LAYERING.md) (“handlers delgados”) y ejemplos futuros en código → actualizar doc o código.  
- Q-001 **núcleo resuelto 2026-05-07**: Tenant 1:N Company (Alternativa B). Ver ADR-Phase1-02. FK `company_id` en `user_memberships`.
- **Sub-problema 2026-05-13:** mismo usuario con **dos sociedades activas** en un tenant sigue **abierto** en [`OPEN_QUESTIONS.md`](../00-product/OPEN_QUESTIONS.md) Q-001 (`@@unique([userId, tenantId])` en Prisma).

## Cómo usar este archivo

- Al resolver un ítem: marcar **HECHO** con fecha y enlace a PR/ADR, o **MOVIDO** a `OPEN_QUESTIONS` si era ambigüedad de producto.  
- Los agentes IA: **no** borrar filas sin confirmación; agregar fila si surge nueva duda técnica.

## P-AG05-01 — Memoria del servidor de desarrollo durante smoke prolongado

- **Estado:** observación técnica abierta, 04/11/2026; causa de producto no confirmada. No autoriza cambiar arquitectura, dependencias ni límites globales de memoria.
- **Evidencia:** `output/platform-audit/ag-05-2026-11-04/local-server.log`. Después de aproximadamente una hora con recompilaciones HMR y varias rutas, el proceso local Next dev terminó con `FATAL ERROR ... JavaScript heap out of memory`, cerca de 12,9 GB de heap, al compilar el resumen de una obra para el VIEWER sintético. El login/dashboard ya habían cargado; la navegación de obra quedó sin verificar en esa corrida. Proceso y puerto efectivos comprobados como ausentes después del fallo.
- **Límite:** una caída de dev durante una auditoría con múltiples ediciones no demuestra la misma falla en el build publicado. Tampoco se presenta una prueba corta del build como garantía de memoria estable a largo plazo.
- **Próxima comprobación:** repetir navegación de consulta en build local fresco con base aislada y proveedores deshabilitados; separar compilación/HMR de ejecución normal. Si se reproduce, perfilar el recorrido y los imports antes de proponer una corrección. Conservar como entrada de regresión/rendimiento AG-14 y reabrir antes si afecta un recorrido necesario de otra etapa.
- **Repetición acotada realizada:** build de producción local aprobado; en proceso nuevo, VIEWER accedió a obra asignada, cronograma y detalle sin edición y cerró sesión. Evidencia `visual-checks.json`, `preview-server.log` y `preview-environment.json` de AG-05. La instancia se detuvo luego del smoke; este recorrido corto no comprueba estabilidad de HMR ni memoria a largo plazo, por lo que la observación no se marca resuelta.

## AG-06 — Cierre parcial formal de órdenes

### P-AG06-01 — Representación del saldo que no se recibirá

- **Actualización 30/11/2026:** contrato revisable [PURCHASE_ORDER_PARTIAL_CLOSE_CONTRACT.md](./PURCHASE_ORDER_PARTIAL_CLOSE_CONTRACT.md), fórmulas y ADR-025 propuesto preparados sobre main fc24f4e. Incluye modelo durable, cierre/reapertura, consumidores, concurrencia y matriz de aceptación. Aprobación financiera/física pendiente; todavía no hay cambios de runtime ni migración.

- **Estado:** desarrollo separado aprobado por el Owner, D-128/Q-076 (04/11/2026). No implementado; no bloquea el cierre correctivo AG-06 en su alcance aprobado.
- **Evidencia:** BR-PUR-013 y destino conceptual «cierre» en el diagrama, pero no hay acción, enum ni campo de remanente desistido en el schema. No se simula editando cantidades/importes de una OC confirmada ni anulando documentos reales.
- **Antes del código:** especificar representación y efecto exacto en compromiso/exposición, recepción tardía/reversa, facturas/NC/ND, permisos, trazabilidad y migración. El Owner debe aprobar el diseño y las reglas/campos nuevos; D-128 solo aprueba la separación de alcance.
- **Fuentes:** [propuesta aprobada](./platform-audit/2026-11-04-ag-06-partial-close-scope-proposal.md), [informe AG-06](./platform-audit/2026-11-04-ag-06-procurement.md). La guía y ayuda distinguen esta capacidad futura de las recepciones parciales actuales.

## P-AG08-01 — Rectificación de certificaciones ya reconocidas

- **Estado:** alcance separado con diseño previo, aprobado en D-132/Q-079 (05/11/2026). No implementado ni comprometido como función de certificados negativos; no bloquea el cierre correctivo AG-08.
- **Contrato vigente:** las cantidades de una certificación habitual son no negativas y respetan los topes D-119. No se alteran históricos ni se usa una NC para simular avance físico negativo.
- **Si se solicita:** definir previamente autorización, acumulados, estados, vínculo con facturas/NC/CxC y trazabilidad; someter las nuevas reglas o campos a aprobación. La aprobación actual solo separa el alcance.
- **Fuentes:** [propuesta aprobada](./platform-audit/2026-11-05-ag-08-negative-certification-scope-proposal.md), [CERTIFICATIONS §13](../02-modules/CERTIFICATIONS.md).

## P-AG08-02 — Fuente de las partidas certificables y continuidad de saldos

- **Resuelto para el piloto local · 28/12/2026.** D-168 y ADR-035 definen la fuente excluyente, el alcance de empresa y obra, el bloqueo transaccional y los topes por código. Ver [alcance y controles](./CLIENT_CERTIFICATION_BASIS_PROPOSAL.md). La migración se prueba en PostgreSQL aislado. La conciliación de históricos y el tratamiento de recuperos siguen en [Q-103](../00-product/OPEN_QUESTIONS.md#q-103--correspondencia-entre-partidas-internas-y-planilla-del-comitente).

## P-AG12-01 — Alcance de los archivos que recibe cada destinatario

- **Estado:** contrato resuelto en D-140/Q-087 (05/11/2026).
- **Contrato:** cada archivo programado usa el acceso vigente de su destinatario dentro del alcance autorizado de la configuración y de la sesión operadora cuando corresponde. El envío manual independiente conserva la posibilidad de compartir a una dirección elegida por quien puede exportar. Ver [propuesta aprobada](./platform-audit/2026-11-05-ag-12-report-delivery-proposal.md).

## P-AG13-01 — Confirmación del proveedor y persistencia de la entrega

- **Estado:** contrato resuelto en D-143/Q-090 (05/11/2026).
- **Caso tratado:** la aceptación confirmada se vuelve a registrar localmente sin repetir el envío. Un intento programado de aceptación incierta queda en el historial fuera del reintento. La verificación del proveedor se simula. Ver [propuesta aprobada](./platform-audit/2026-11-05-ag-13-email-confirmation-proposal.md).

## P-COMMS-01 — Entrega durable y canal oficial de WhatsApp

- **Estado:** contrato concreto propuesto el 29/11/2026 en [ADR-022](./ARCHITECTURE_DECISION_RECORDS.md#adr-022--whatsapp-oficial-y-entrega-recuperable-por-empresa) y [WHATSAPP_DELIVERY_CONTRACT](./WHATSAPP_DELIVERY_CONTRACT.md); pendiente de aprobación antes de persistencia/rutas/activación. La preparación aislada del protocolo no cierra B2/B3.
- **Alcance:** B2/B3/B4 + C4/J1. Reutilizar servicios, permisos y PDF comercial vigentes; no duplicar aprobación, confirmación de OC ni recepción.
- **Decisión de entrada:** Q-099 (identidad/número y alcance empresarial). Definir proveedor y acceso efectivo; no incorporar dependencias ni credenciales persistidas sin el contrato correspondiente.
- **Entregable previo a código:** ADR y contrato de persistencia con tenant/empresa, permisos de conexión/envío, protección y rotación de credenciales, relación con la operación, retención, consentimiento y baja, auditoría, política de reintento y recuperación de resultado incierto. Los nombres de entidades, campos, estados y eventos se definirán en sus documentos canónicos; este pendiente no los crea.
- **Entrega:** registrar el intento antes del efecto externo; distinguir reserva, aceptación, entrega, lectura cuando exista, rechazo e incertidumbre según evidencia del proveedor. No garantizar exactamente un envío por contar intentos. Determinar reconciliación de respuestas perdidas y reservas abandonadas; no reenviar automáticamente una aceptación incierta. Coordinar con P-EMAIL-06/P-EMAIL-04, sin trasladar D-143 a otro canal por analogía.
- **Webhook:** autenticación/firma, resolución segura de identidad empresarial, deduplicación, eventos repetidos y fuera de orden, revocación de conexión y correlación explícita de respuestas. No exponer archivos internos ni habilitar escrituras financieras desde un mensaje.
- **Aceptación:** dos empresas, dos workers, caída antes/después del envío, confirmación perdida, firma inválida, callback duplicado/tardío, destinatario sin permiso o dado de baja y reconexión. Luego prueba externa con destino autorizado y evidencia separada de recepción. Simular webhooks no cierra ese último control.
- **Seguimiento:** [§28 del plan](../PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md#cierre-integral). Puede avanzarse el diseño y el arnés aislado mientras se resuelve el alta externa; no declarar conexión lista por la presencia del botón o del adapter.

## P-EMAIL-06 — Recuperación del digest y evolución a una outbox

- **Estado:** propuesta pendiente de decisión (19/11/2026); no cambia D-114 ni extiende automáticamente D-143. No se agregaron modelos, campos, estados, dependencias o reintentos automáticos.
- **Contrato para revisar (30/11/2026):** [EMAIL_DIGEST_RECOVERY_CONTRACT.md](./EMAIL_DIGEST_RECOVERY_CONTRACT.md), **PROPUESTO, no aprobado**. Define incertidumbre, reserva abandonada, revisión a los 15 minutos sin liberar el bloqueo, conciliación local de IDs conocidos y tratamiento de históricos; separa la corrección autorizada de persistir una aceptación ya conocida. La política sigue pendiente de decisión explícita.
- **Evidencia actual:** `send-email.ts` distingue rechazo del proveedor de aceptación incierta (`failureKind`). El runner de reportes aplica D-143: conserva lo incierto fuera del reintento y vuelve a persistir una aceptación sin reenviar. `notification-digest.service.ts` todavía marca `FAILED` cualquier resultado `ok: false`, aunque sea incierto; además convierte un `PENDING` sin `providerMessageId` de más de 15 minutos en `FAILED`. Esos registros dejan de bloquear un nuevo intento. El digest envía la clave de idempotencia al proveedor, pero esto no constituye por sí solo una garantía durable de envío único.
- **Opción mínima, sin schema nuevo:** aprobar explícitamente para digest la distinción rechazo/aceptación incierta; conservar la reserva `PENDING` cuando no hay certeza, usar `markEmailDeliveryUnconfirmed` y reconciliar confirmaciones con `providerMessageId` sin volver a enviar. Reutiliza estados y restricción parcial existentes. Antes de implementarlo, decidir recuperación de reservas abandonadas antes de contactar al proveedor, plazo de revisión y operación de conciliación: el log actual no demuestra en qué punto murió el proceso. No tratar automáticamente todas las reservas viejas como rechazos.
- **Pruebas de aceptación propuestas (no ejecutadas contra proveedor):** simular respuesta perdida después de aceptar; dos workers con la misma fecha/destinatario; caída antes de contactar al proveedor; aceptación confirmada seguida de fallo de escritura; rechazo explícito seguido de recuperación. Verificar cantidad de llamadas al proveedor, bloqueo del segundo envío, tenant/empresa del log y visibilidad del resultado incierto. Estos escenarios requieren decidir la política del punto anterior antes de fijar su resultado esperado en tests.
- **Outbox durable (P-EMAIL-04), propuesta separada:** registrar la intención de envío en la misma transacción que la acción de negocio y procesarla después del commit. Necesita un contrato durable para contenido/referencia, identidad idempotente, reserva de worker, intentos, próxima ejecución y conciliación; `EmailDeliveryLog` hoy es historial de intentos y no implementa ese contrato. Diseñar y aprobar persistencia/ADR, cadencia y retención antes de introducir cola, worker o proveedor externo. No esconder un nuevo modelo de cola dentro de `metadata` sin contrato aprobado.
- **Aceptación y entrega:** `SENT` demuestra aceptación de Resend, no recepción ni lectura. Confirmar entrega/rebote requiere otro diseño: webhooks autenticados, deduplicación y orden de eventos, correlación por `providerMessageId`, retención y estado visible. No implementado en este paquete.
- **Horario resuelto dentro de la cadencia diaria (D-147/Q-095):** digest conserva una revisión diaria a las 10:05 UTC; reportes se revisan a las 05:05 UTC. La UI ofrece horas compatibles y el servidor valida los cambios; los históricos incompatibles se muestran con advertencia y no se reescriben al editar otras preferencias. Una frecuencia distinta requiere su propia decisión de infraestructura y contrato. Esta resolución no acredita recepción efectiva ni cierra P-EMAIL-06/P-EMAIL-04.

## P-AI-QUOTA-01 — Contador distribuido y presupuesto de IA

- **Propuesta concreta al 01/12/2026:** [AI_SHARED_QUOTA_CONTRACT.md](./AI_SHARED_QUOTA_CONTRACT.md), Q-101 / ADR-026 propuestos. Dos contadores en Neon existente, admisión atómica sin devolución, límites actuales y bloqueo exclusivo de IA ante falla del contador; incluye seis canales, UX y aceptación. Pendiente de aprobación antes de persistir; sin presupuesto monetario ni servicio nuevo.

- **Estado:** pendiente de diseño y aprobación de infraestructura/persistencia (19/11/2026). No se incorpora Redis/KV, migración ni dependencia nueva en este paquete.
- **Evidencia al 28/11/2026:** `apps/web/lib/ai-rate-limit.ts` usa mapas en `globalThis` por usuario+tenant y por tenant. Defaults: 20 solicitudes por minuto por usuario y 200 por hora por tenant, configurables por `BLOQER_AI_RATE_LIMIT_USER_PER_MINUTE` y `BLOQER_AI_RATE_LIMIT_TENANT_PER_HOUR`. `/api/ai/chat`, `/api/ai/supplier-invoice-preview`, `/api/ai/purchase-request-audio` y `/api/ai/procurement-quote-preview` comparten estos contadores dentro de cada instancia; no entre instancias. Los reinicios los pierden y la capacidad efectiva puede multiplicarse al escalar.
- **Contrato actual:** limitar cantidad de solicitudes no equivale a limitar gasto: tamaños de documentos, tokens, audio y modelos tienen consumos diferentes. No presentar el control en memoria como presupuesto monetario ni cuota global garantizada.
- **Propuesta:** elegir almacenamiento compartido y operaciones atómicas con caducidad; definir reserva/liberación entre límite de usuario y tenant, política ante indisponibilidad, tratamiento de reintentos y señales de consumo real. Si se requiere presupuesto monetario, aprobar unidades, períodos, tope y conciliación antes de agregar datos o reglas. Mantener aislamiento por tenant, autenticación y autorización de cada canal.
- **Validación pendiente:** concurrencia desde dos instancias, expiración, reinicio, denegación por tenant sin consumir cupo de usuario, interrupción del proveedor y recuperación del contador. Confirmar que chat y extracción consumen el límite compartido según la política aprobada, sin ejecutar pruebas contra datos o proveedores reales.

## P-PROC-E2-01 — Respuesta externa de cotizaciones

- **Fecha de aprobación:** 23/11/2026. **Estado actualizado al 28/11/2026:** desarrollo integrado en [PR #34](https://github.com/simonbravin/bloqer-v2/pull/34), `main e4af4ae64d77592e3703069836989c37cd141c3c`, según Q-097/D-149. La activación y el piloto real siguen pendientes; no se deducen del despliegue. La verificación SQL mantenida del build se describe en [DEPLOYMENT_SMOKE_TEST](./DEPLOYMENT_SMOKE_TEST.md#verificación-sql-mantenida-del-esquema-al-desplegar).
- **Contrato vigente:** [ADR-021](./ARCHITECTURE_DECISION_RECORDS.md#adr-021--propuesta-de-respuesta-externa-de-cotizaciones-por-enlace), permiso bearer para una SC/proveedor con siete días, revocación y respuesta única; revisión e incorporación por usuario interno real.
- **Persistencia implementada:** `ProcurementQuoteInvitation` es raíz con tenant propio, ámbito comprobable, token hasheado, snapshot público mínimo, respuesta inmutable y vínculo único a la cotización. La incorporación reutiliza el servicio canónico de cotizaciones; `VerificationToken`, la sesión del emisor y metadata de auditoría no sustituyen esa entidad.
- **Cierre operativo pendiente:** comprobar configuración efectiva y flujo en un entorno aislado autorizado: respuesta pública, recarga/reintento, revisión e incorporación única, expiración/revocación y aislamiento. El flag queda apagado por defecto; no se afirma aquí su valor efectivo en producción. No se agregan servicios ni envíos automáticos.
- **Límite conservado:** el enlace puede reenviarse. Si negocio exige identidad verificada, esa ampliación con cuenta necesita otro diseño; no es un bloqueo del contrato bearer aprobado ni acceso general del proveedor.

## AG-00 — Aislamiento: reconciliación documental resuelta

Diagnóstico inicial del 03/11/2026: [subanálisis de arquitectura](./platform-audit/2026-11-03-ag-00-architecture.md). El usuario confirmó explícitamente la [propuesta de reconciliación](./platform-audit/2026-11-03-ag-00-isolation-proposal.md), formalizada en [ADR-018](./ARCHITECTURE_DECISION_RECORDS.md). El cierre siguiente es documental/arquitectónico; no equivale a comprobar SQL ni autorización de todos los recorridos y no introduce schema, migraciones o middleware.

### P-AG00-01 — Reconciliar el filtro de tenant por defecto descrito con el cliente disponible

- **Estado:** HECHO 03/11/2026 — reconciliación del contrato en ADR-018 por confirmación explícita del usuario. Hallazgo GA-AG-00-005 resuelto en su alcance documental/arquitectónico; no se demostró fuga de datos ni se certifica ausencia de fugas.
- **Antecedente:** `MULTITENANCY_ARCHITECTURE.md` §defensa en profundidad y `TENANT_ISOLATION_MODEL.md` §enforcement describían filtro/inyección por defecto mediante repositorio o middleware.
- **Evidencia estática:** `packages/database/src/client.ts` exporta un `PrismaClient` simple y `index.ts` lo expone. Numerosos servicios construyen sus filtros y guards explícitamente; el control predeterminado descrito no está implementado globalmente en ese cliente.
- **Resolución:** las fuentes describen ahora el mecanismo explícito en servicios/repositorios: filtros masivos en consulta y guards de pertenencia antes de usar/devolver cargas por ID o mutar. No atribuyen automatismo inexistente a Prisma ni deciden implementarlo.
- **Verificación pendiente por recorrido:** AG-01 comprobará contexto, entradas directas y consultas con dos tenants en infraestructura apropiada. Este cierre documental no sustituye esa integración ni se justifica solo por schema o typecheck.

### P-AG00-02 — Aclarar columna de tenant en hijos frente a pertenencia heredada

- **Estado:** HECHO 03/11/2026 — contrato físico confirmado y fuentes reconciliadas por ADR-018. Hallazgo GA-AG-00-006 resuelto en su alcance documental/arquitectónico; no se demostró defecto de aislamiento.
- **Antecedente:** AGENTS y el modelo de aislamiento exigían columna en toda fila operativa, mientras `PRISMA_ERD_AUDIT.md` §1 aceptaba hijos sin tenant redundante por FK al padre.
- **Evidencia estática:** 22 modelos hijos/configuraciones del schema actual carecen de columna propia; ejemplos `BudgetSettings`, `WbsNode`, líneas de documentos y `CompanyProcurementSettings`. La pertenencia debe comprobarse a través del padre en los recorridos actuales.
- **Resolución:** raíces operativas con tenant obligatorio; catálogo cerrado de los 22 hijos existentes con padre dueño obligatorio, comprobación del padre autorizado y coherencia de referencias adicionales. Se distingue pertenencia lógica de columna redundante; no se permiten nuevos hijos sin columna por analogía.
- **Límites:** no se agregaron campos ni migraciones. Las anotaciones `## Hallazgo` conservan el diagnóstico inicial y registran la resolución por ADR-018. La comprobación SQL y de autorización de los recorridos afectados sigue pendiente para AG-01; la confirmación documental no la acredita.

## P-COMMS-01 — continuación D-151, 29/11/2026

Q-099 resuelta: contrato ADR-022 aprobado íntegramente. Base durable, cifrado, configuración por empresa, consentimiento/baja, historial y webhook implementados en la segunda entrega. Faltan productores/dispatcher B2/B3, plantillas/PDF y preflight de contenido, comprobación de permisos efectivos de aprobación, piloto Meta y B4. No queda pendiente volver a aprobar estos cinco modelos. Número pendiente; no bloquea el desarrollo restante. P-EMAIL-06 y P-AI-QUOTA-01 mantienen alcance propio.

### Actualización P-EMAIL-06 — 30/11/2026, D-153

El Owner indicó continuar después de recibir el contrato concreto. Se desarrolla recuperación conservadora y conciliación local, sin outbox: ver EMAIL_DIGEST_RECOVERY_CONTRACT.md. El estado de pruebas/publicación se registra en la entrega correspondiente; envío real, evidencia externa, reenvío forzado y outbox conservan su alcance separado.


### Aprobación de cierre de saldo — 30/11/2026

D-155 acepta íntegramente ADR-025 y el contrato de cierre/reapertura de OC, incluidas fórmulas y UX/UI. Q-076 y P-AG06-01 tienen su decisión resuelta; la implementación y validación completa siguen pendientes de publicación. No se vuelve a pedir aprobación del alcance.


### Cierre D-155 publicado — 01/12/2026

PR #55 integrado en main c675d4e; CI #705/#706 y Vercel exitosos. La implementación y publicación del cierre/reapertura ya no están pendientes. Evidencia y límites en §42 del plan de automatización; pilotos reales por rol permanecen separados.


### P-AI-QUOTA-01 aprobado — 01/12/2026, D-156

Q-101 resuelta y ADR-026 aceptado por aprobación expresa del contrato de PR #56. Se implementa contador compartido en Neon existente, seis canales, UX/Help y pruebas. No queda pendiente la decisión de persistencia o indisponibilidad. Resultados de CI/migración/publicación se registran en el PR; presupuesto monetario, nuevos servicios y pilotos reales conservan alcance separado. El planteo inicial de este archivo es histórico.

### P-AI-WA-01 — Identidad del asistente por empresa · 16/12/2026

[Q-104](../00-product/OPEN_QUESTIONS.md#q-104--vinculación-de-whatsapp-para-el-asistente-de-bloqer) y [ADR-033](./ARCHITECTURE_DECISION_RECORDS.md#adr-033--vinculación-personal-de-whatsapp) aprobados para el paso 3 local. Dos tablas aditivas, verificación con código y entrega firmada, aprobación independiente, revocación y separación previa a B4. Falta el piloto con credenciales y plantilla de autenticación, corroborar autenticación reciente con Google, entrega de avisos y rotación de claves. El canal de IA, la custodia privada de mensajes y los adjuntos por WhatsApp requieren el diseño del paso 4.
