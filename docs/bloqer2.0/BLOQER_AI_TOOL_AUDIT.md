# Bloqer AI — Tool Audit (MVP READ-only)

> **Fecha de auditoría:** 2026-09-04 (código en `packages/services/src/ai/`).  
> **Alcance:** 17 herramientas iniciales y 3 consultas adicionales de Compras en el registro de lectura (`createDefaultBloqerAiToolRegistry`).
> **Criterio:** factual — services reales, tenant vía `ServiceContext`, project vía `resolveAiProjectId` + `requireProjectInTenant`, sin `tenantId` del LLM.  
> **Resultado:** `PASS` = cumple invariantes MVP; `WARN` = cumple pero con riesgo operativo (volumen, sensibilidad, o gate incompleto a nivel tool).

---

## Hallazgo y revalidación AG-13

- Las dos herramientas de cronograma usaban el recorrido de escritorio que inicializa el cronograma o su línea base para usuarios editores. Desde AG-13 usan la variante de solo lectura del mismo servicio. La prueba de auditoría compara el grafo antes y después en obras activas con y sin cronograma.
- La política distingue solicitudes de compra de órdenes. Capataz puede consultar solicitudes por su permiso y las herramientas de órdenes requieren el permiso correspondiente. Las certificaciones comprueban también su permiso específico. Las herramientas de cronograma, materiales y libro de obra reutilizan la capacidad de lectura de su propio servicio. Las obras se revalidan con `requireProjectAccess` (tenant, empresa y asignación D-111).
- Los vínculos presentados por el modelo deben coincidir con los que una herramienta exitosa devolvió para esa consulta. El servidor conserva la etiqueta de la herramienta y oculta los mensajes crudos del proveedor en el stream y los logs.

El inventario siguiente conserva el diagnóstico de septiembre de 2026. La revalidación AG-13 aplica al código posterior a las correcciones anteriores.

## Ajuste de consultas de compras — 19/11/2026

`search_purchase_requests` y `search_purchase_orders` usan ahora las variantes acotadas de sus servicios: los filtros se aplican en SQL antes de `take` y el total se obtiene con el mismo alcance en una transacción de lectura `RepeatableRead`. Se conservan el orden de solicitudes/órdenes, los DTOs, el total y la truncación informados. Estados desconocidos o filtros incompatibles devuelven cero coincidencias después de autorizar el acceso.

`get_pending_purchase_orders` conserva los conteos del hub y consulta hasta diez órdenes por grupo de pendientes, sin cargar todas las órdenes del proyecto. Las variantes comparten permisos, tenant/empresa/obra y validación de relaciones con los listados actuales; estos mantienen su contrato sin límite para los callers existentes. Sin cambios de rutas, etiquetas o procedimientos de usuario: sin impacto en Guía/Help; sí se actualiza esta evidencia AI.

Regresión: `packages/services/src/procurement/procurement-search.test.ts` verifica límites de consulta, filtros, total, DTO monetario, empresa activa y contexto global, obra compartida, módulos/permisos/ACL, relaciones inconsistentes y continuidad de los listados existentes. Sustituye únicamente I/O Prisma; no acredita comportamiento SQL ni rendimiento de producción. La verificación PostgreSQL requiere las fixtures aisladas del runbook.

El limitador de consultas IA sigue en memoria (`apps/web/lib/ai-rate-limit.ts`). No se encontró infraestructura Redis/KV ni contador distribuido persistido existente; esta mejora de lecturas no convierte ese límite en una cuota global. La elección de infraestructura/persistencia distribuida y su política de fallo siguen requiriendo diseño/decisión, sin reutilizar tablas financieras o auditoría como contadores improvisados.

---

## Invariantes confirmados (transversales)

### Revisión de contexto — 23/11/2026

La sesión del servidor determina usuario, tenant, empresa y roles. Cada herramienta revalida permisos y acceso a los proyectos; el historial no concede autorización. El alcance conserva D-111 y las reglas corporativas vigentes: acceso por asignación cuando corresponde, roles globales y datos compartidos dentro del tenant. Esto no implica que todos los usuarios estén limitados a registros que crearon personalmente ni cambia la política de tesorería corporativa.

Se corrigió la continuidad del historial al navegar entre obras: el chat se desmonta y cancela la respuesta pendiente al cambiar de proyecto o entrar/salir del alcance de obra. Conserva la conversación dentro de la misma obra; la clave del layout ya reiniciaba por cuenta/tenant/empresa/roles. Un proyecto explícito inaccesible ahora detiene el endpoint antes de invocar al proveedor, en lugar de descartar el proyecto y continuar sin ese contexto.

El audio de SC reutiliza el proveedor configurado y sus credenciales, con una operación/modelo de transcripción distinto y propuesta estructurada sin herramientas de lectura. Autoriza la obra antes de llamar al proveedor; permanece desactivado por defecto. No comparte el historial del chat, no guarda el audio/transcripción y solo prepara datos para revisión humana. No se modificaron permisos, políticas de acceso, servicios externos ni flags de producción.

Regresión: `chat-context-route.test.ts` prueba el handler con sesión/ACL/proveedor simulados; `chat-context.spec.ts` verifica navegación e historial en navegador con respuestas sintéticas. Las suites de permisos y aislamiento prueban los controles existentes; sus mocks no sustituyen una auditoría SQL o un piloto con proveedor real. Los resultados ejecutados se registran en el PR.

| Invariante | Evidencia |
|---|---|
| **No LLM-supplied `tenantId`** | `buildAiExecutionContext` toma `service` de sesión autenticada. Tools no aceptan `tenantId` en schema. |
| **Project isolation** | `resolveAiProjectId` → `requireProjectInTenant(candidate, ctx.service.tenantId)`. Args `projectId` opcionales se validan igual. |
| **Reuse de services** | Tools llaman services existentes (`listProjects`, aging, procurement, etc.); no Prisma directo desde tools. |
| **Module gate registry** | `BloqerAiToolRegistry.execute` chequea `requiredModules` vía `getTenantModuleGate` antes de ejecutar. |
| **Solo READ** | Todas las tools del registry default tienen `risk: "READ"`. |
| **Límites / truncación** | Donde hay listas: `limit`/`pageSize` + `truncation` o `slice` en la mayoría. |

---

## Consultas de Compras · 16/12/2026

El acceso a Compras exige los módulos de Proyectos y Compras, rol vigente, empresa efectiva, pertenencia a la obra y coincidencia con la obra abierta. Una cuenta global sin empresa activa sólo puede utilizar obras privadas con empresa inequívoca. El detalle de una SC omite cotizaciones para quien sólo ve solicitudes. La búsqueda de OC por proveedor aplica el filtro en SQL. Las recepciones devuelven hasta 20 documentos, con indicador de resultados adicionales, y hasta 10 líneas por documento. El detalle de OC distingue saldo cerrado y cantidades reservadas en borradores. Las acciones web de borrador están fuera del registro del modelo.

## Tabla de auditoría

| Tool | Service usado | Tenant | Project | Permission | Module Gate | Limit | Datos sensibles | Resultado |
|---|---|---|---|---|---|---|---|---|
| `get_current_context` | `getTenantModuleGate` (+ campos de `AiExecutionContext`) | Sesión (`ctx.service`); no input LLM | Hint `currentProjectId` solo lectura; no resolve obligatorio | Roles/display de sesión | Ninguno a nivel tool (filtra enabled modules) | N/A (objeto fijo) | Roles, route, projectId de UI — sin secretos | **PASS** |
| `search_projects` | `listProjects` | Vía `ctx.service` en service | N/A (tenant-wide search) | Dentro de `listProjects` / PROJECTS | `PROJECTS` | `pageSize` default 10, max 20 + `truncation` | Nombre cliente, código obra | **PASS** |
| `get_project_summary` | `getProjectOverviewDashboard` | Sesión | `resolveAiProjectId` obligatorio | Dentro del dashboard / access de obra | `PROJECTS` | Dashboard completo (sin top-N extra) | KPIs, alertas, actividad agregada | **PASS** (WARN menor: payload amplio) |
| `get_project_schedule_summary` | `getProjectScheduleWorkspace` | Sesión | `resolveAiProjectId` obligatorio | Dentro schedule service / `canViewScheduleArea` | `PROJECTS`, `SCHEDULE` | Summary agregado | Progreso / totales cronograma | **PASS** |
| `get_delayed_schedule_items` | `getProjectScheduleWorkspace` (`delayedOnly`) | Sesión | `resolveAiProjectId` obligatorio | Igual schedule | `PROJECTS`, `SCHEDULE` | default 15, max 20 + `truncation` | Nombres de tareas, días de atraso | **PASS** |
| `get_project_material_shortages` | `getProjectMaterialsBoard` | Sesión | `resolveAiProjectId` obligatorio | Dentro materials board | `PROJECTS`, `BUDGETS` | default 20, max 30 + `truncation` | Cantidades need/ordered/shortfall | **PASS** |
| `search_purchase_requests` | `searchPurchaseRequestsByProject` | Sesión | Empresa efectiva y obra autorizada | Dentro procurement access | `PROJECTS`, `PROCUREMENT` | default 20, max 30 + `truncation` (lista completa en memoria antes de slice) | Números SC, fechas | **PASS** / **WARN** escala en obras grandes |
| `search_purchase_orders` | `searchPurchaseOrdersByProject` | Sesión | Obra y empresa efectiva | Dentro procurement | `PROJECTS`, `PROCUREMENT` | default 20, max 30 + `truncation` | Proveedor, montos, status | **PASS** / **WARN** escala |
| `get_purchase_order` | `getPurchaseOrderById` | Sesión (tenant check en service) | Por UUID o número en obra y empresa efectiva | Dentro `getPurchaseOrderById` | `PROJECTS`, `PROCUREMENT` | 1 entidad con hasta 30 líneas | Proveedor, monto, **notes** | **PASS** (WARN: notes pueden ser texto libre) |
| `get_purchase_request` | `searchPurchaseRequestsByProject` y `listProcurementQuotesForRequest` | Sesión | Empresa y obra | Según rol | PROJECTS y PROCUREMENT | 30 líneas y 30 cotizaciones | Proveedor, plazos e importes sólo con permiso | Local |
| `search_purchase_receipts` | `listReceiptsByProject` | Sesión | Empresa, obra y OC opcional | Compras | PROJECTS y PROCUREMENT | 20 documentos | Proveedor y cantidades | Local |
| `get_purchase_order_billing` | `getPurchaseOrderBillingSummary` | Sesión | Empresa y obra | Compras y facturas | PROJECTS, PROCUREMENT y AP | 1 orden | Importes propios sin ID de cuentas ni facturas | Local |
| `get_pending_purchase_orders` | `getProjectProcurementHub` + `searchPurchaseOrdersByProject` | Sesión | Empresa efectiva y obra autorizada | Dentro hub/list | `PROJECTS`, `PROCUREMENT` | top 10 approval + top 10 receipt | Proveedor, montos pendientes | **PASS** |
| `get_recent_jobsite_logs` | `listJobsiteLogsByProject` | Sesión | `resolveAiProjectId` obligatorio | Dentro jobsite access | `JOBSITE_LOG` | default 10, max 20 + `truncation` | Fechas, weather, status | **PASS** / **WARN** lista completa antes de slice |
| `get_project_field_summary` | `getMyFieldPendingCounts` + `getFieldHome` | Sesión | `resolveAiProjectId` opcional | Dentro field services | **Ninguno** en `requiredModules` | `todayItems` slice 10 | Pendientes del actor, acciones | **WARN** (sin module gate explícito a nivel tool; confía en services) |
| `get_payables` | `summarizePayablesByProject` / `getPayableAgingReport` + `canViewCompanyAp` | Sesión | Opcional vía `resolveAiProjectId`; sin proyecto → company si permiso | Project AP o `canViewCompanyAp` | `AP` | default 15, max 30 + `truncation` | Contactos, saldos, días vencidos | **PASS** |
| `get_receivables` | `summarizeReceivablesByProject` / `getReceivableAgingReport` + `canViewCompanyAr` | Sesión | Igual patrón que payables | Project AR o `canViewCompanyAr` | `AR` | default 15, max 30 + `truncation` | Clientes, saldos, aging | **PASS** |
| `get_cash_position` | `getTreasuryHubOverview` | Sesión | N/A (empresa) | Dentro treasury hub / finance access | `TREASURY` | `recentMovements` top 8 | **Saldos por moneda**, flujos, movimientos | **PASS** (sensibilidad alta, esperado) |
| `get_project_certification_summary` | `listCertificationsByProject` | Sesión | `resolveAiProjectId` obligatorio | Dentro certification service | `CERTIFICATIONS` | recent top 8; carga lista completa para conteos | Números/periodos de certificaciones | **PASS** / **WARN** escala |
| `search_bloqer_knowledge` | `searchKnowledge` (BM25 `@bloqer/ai`) + `searchHelp` inyectado desde web | N/A (docs/help públicos del producto, no datos de obra) | N/A | N/A | Ninguno | default 6, max 10; excerpt docs 500 chars | Solo guía/ayuda (sin datos tenant) | **PASS** |

---

## Resumen de la auditoría original de 17 herramientas

| Resultado | Cantidad | Notas |
|---|---|---|
| **PASS** puro | 10 | Contexto, projects search, schedule summary/delayed, materials, pending POs, payables, receivables, cash, knowledge |
| **PASS con WARN menor** | 6 | Summary amplio; procurement/jobsite/certs list-then-slice; PO notes |
| **WARN** (gate) | 1 | `get_project_field_summary` sin `requiredModules` — mitigado por access en field services |
| **FAIL** | 0 | No se halló tool que acepte `tenantId` del modelo ni bypass de `requireProjectInTenant` en paths con project |

### Conclusión de auditoría

El tool layer MVP **reutiliza services**, **no confía tenant/user al LLM**, y **valida project** con `resolveAiProjectId` + `requireProjectInTenant`. Los WARN son de volumen en memoria, sensibilidad financiera esperada, o ausencia de module gate explícito en Field — no de fuga cross-tenant por diseño.

**Próximo hardening recomendado:** paginación real en listados procurement/jobsite/certs; evaluar `requiredModules` para Field; no cachear resultados operativos entre requests.
