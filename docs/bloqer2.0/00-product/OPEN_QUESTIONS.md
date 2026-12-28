# Open Questions — Bloqer 2.0

> Preguntas funcionales que **no bloquean la generación de la base documental**, pero que deben resolverse antes o durante la implementación de cada módulo.  
> Cada pregunta tiene un ID `Q-NNN`. Cuando se resuelve, se mueve a [`DECISION_LOG.md`](./DECISION_LOG.md) y se marca aquí como `RESUELTA → D-NNN`.

---

## Formato

```
### Q-NNN — <Pregunta corta>

- **Categoría:** <módulo / transversal>
- **Estado:** ABIERTA | EN DEBATE | RESUELTA → D-NNN
- **Impacto si no se resuelve:** <qué bloquea>
- **Opciones identificadas:** <lista>
- **Recomendación inicial:** <sugerencia del equipo>
```

---

## Preguntas abiertas

### Q-001 — Multi-empresa por tenant

- **Categoría:** Multitenancy
- **Estado:** EN DEBATE (núcleo N:1 **Company** bajo **Tenant** ya decidido — ver [ADR-Phase1-02](../08-architecture/ARCHITECTURE_DECISION_RECORDS.md); **corte Phase 1 de membresía** → [D-036](./DECISION_LOG.md); pendiente el **caso de uso usuario ↔ varias empresas simultáneas** dentro del mismo tenant si el negocio lo exige).
- **Impacto si no se resuelve:** no queda claro cómo un mismo login opera en razón social X **y** Y con numeración y GL acotados por empresa; riesgo de mezclar contexto en reportes.
- **Opciones (tenant vs razón social):**
  1. Tenant 1:1 con empresa (razón social).
  2. Tenant puede contener múltiples empresas (razones sociales) con datos compartidos pero contabilidad separada.
- **Resolución parcial (2026-05-13):** en implementación vigente, **Alternativa B** (varias `Company` por `Tenant`) está **aceptada en ADR-Phase1-02**. `UserMembership.companyId` es nullable (membresía “a todo el tenant” vs anclada a una empresa).
- **Default operativo ([D-092], 2026-08-26):** mientras no haya selector de empresa, si el tenant tiene **una sola** `Company` ACTIVE se ancla sola (sesión, invitaciones, membresías, proyectos). 0 o 2+ empresas → no se elige. Cada tenant opera como 1:1 con su razón social hasta Q-001/0B.
- **Sub-problema abierto — mismo usuario en empresa X e Y (mismo tenant):** hoy Prisma impone `@@unique([userId, tenantId])` en `UserMembership` → **como máximo una fila de membresía por par usuario+tenant**, con un solo `companyId`. Un **selector de empresa en el shell** que permita alternar X/Y **sin migración** solo sirve si ese usuario **cambia** de `companyId` en esa única membresía (no pertenencias simultáneas a dos sociedades). Para **dos pertenencias activas** (p. ej. PEPE auditor en X y en Y) hace falta **evolución de modelo**: p. ej. relajar unicidad a `(userId, tenantId, companyId)`, tabla `user_company_access`, o membresías múltiples con reglas de `ctx.companyId` — documentar en ADR antes de tocar producción.
- **Recomendación inicial:** si el caso “una persona, dos sociedades” es real, priorizar diseño de **membresía por empresa** + **contexto `companyId` en sesión** alineado a `buildTenantServiceContext`; si no, mantener membresía única y selector solo cuando haya **una** empresa asignada y varias `Company` en el tenant para admins globales.
- **Bloquea:** [`02-modules/USERS_AND_PERMISSIONS.md`](../02-modules/USERS_AND_PERMISSIONS.md), [`07-non-functional/MULTITENANCY.md`](../07-non-functional/MULTITENANCY.md), selector global de empresa en UI (sin segunda membresía hasta variante 0B + ADR).

### Q-002 — Numeración de comprobantes

- **Categoría:** Operativo / legal
- **Estado:** CERRADA (parcial) — ver [D-050](./DECISION_LOG.md#d-050--procedimientos-de-oc-wbs-obligatorio-cotizaciones-comparables-notificaciones-y-rechazo)
- **Impacto:** afecta OCs, solicitudes de compra, recepciones; otros comprobantes siguen la misma línea por defecto.
- **Decisión Fase 1:** numeración **por empresa** (correlativa por tipo de documento dentro de `company_id` + `tenant_id`) para `PurchaseRequest`, `PurchaseOrder` y recepciones de compra. Alineado a la implementación vigente (`SC-NNN`, `OC-NNN`).
- **Diferido:** numeración configurable por tipo (opción 3 original) si un tenant lo requiere; no bloquea compras.
- **Documentos:** [`02-modules/PURCHASE_ORDERS_AND_RECEIPTS.md`](../02-modules/PURCHASE_ORDERS_AND_RECEIPTS.md), [`02-modules/PURCHASE_REQUESTS.md`](../02-modules/PURCHASE_REQUESTS.md).

### Q-003 — Cronograma: Gantt, hitos o ambos

- **Categoría:** Cronograma
- **Estado:** CERRADA — ver [D-038](./DECISION_LOG.md#d-038--cronograma-híbrido-gantt--hitos)
- **Impacto:** define la complejidad del módulo.
- **Opciones:**
  1. Gantt clásico con tareas, dependencias, duración.
  2. Solo hitos (milestones) con fecha esperada y avance.
  3. Híbrido: hitos como ciudadanos primarios + tareas detalladas opcionales.
- **Recomendación:** opción 3. Permite empresas chicas usar solo hitos; empresas grandes usar Gantt completo.
- **Bloquea:** [`02-modules/PROJECT_SCHEDULING.md`](../02-modules/PROJECT_SCHEDULING.md).

### Q-004 — Vinculación cronograma ↔ WBS

- **Categoría:** Cronograma / Presupuesto
- **Estado:** CERRADA — ver [D-039](./DECISION_LOG.md#d-039--cronograma-y-wbs-entidades-separadas-vínculo-nm-opcional)
- **Impacto:** define si una tarea de cronograma "es" un ítem del WBS o son entidades independientes con relación opcional.
- **Opciones:**
  1. Tarea de cronograma = ítem del WBS (1:1).
  2. Cronograma y WBS independientes con vínculo N:M opcional.
  3. WBS jerárquico se "expande" automáticamente como cronograma editable.
- **Recomendación:** opción 2.
- **Bloquea:** [`02-modules/PROJECT_SCHEDULING.md`](../02-modules/PROJECT_SCHEDULING.md), [`02-modules/WBS_AND_COST_ITEMS.md`](../02-modules/WBS_AND_COST_ITEMS.md).

### Q-005 — Libro de obra: firma digital y aprobación externa

- **Categoría:** Libro de Obra
- **Estado:** ABIERTA
- **Impacto:** define si los partes diarios son legalmente válidos sin papel.
- **Opciones:**
  1. Solo registro interno, sin valor legal externo.
  2. Firma digital con timestamp para uso interno entre PM y Owner.
  3. Aprobación de inspector externo (cliente o dirección de obra) con su propio rol.
- **Recomendación:** opción 1 en Fase 1, opción 3 en Fase 2/3.
- **Bloquea:** [`02-modules/JOBSITE_LOG.md`](../02-modules/JOBSITE_LOG.md).

### Q-005b — Libro de obra: semántica legacy de `physicalPct`

- **Categoría:** Libro de Obra
- **Estado:** RESUELTA para R-002 → D-120 (2026-10-28). No autoriza normalizar el histórico ni altera D-045.
- **Impacto:** partes `APPROVED` previos a jun-2026 pueden haber cargado % acumulado en lugar de % incremental del día; la suma histórica puede superar 100 o no coincidir con cantidades.
- **Opciones:**
  1. Dejar datos legacy sin migrar; UI/validación aplica solo a partes nuevos.
  2. Script de normalización one-off (fuera de producto) tras auditoría manual.
  3. Flag por tenant «modo acumulado legacy» hasta migración completa.
- **Recomendación:** opción 1 + advertencia en UI si suma histórica > 100.
- **Resolución para R-002:** conservar datos, advertir los porcentajes de partes anteriores a junio de 2026 como ambiguos y no presentar un físico global validado cuando su fuente incluya esa ambigüedad. Un acumulado menor a 100 tampoco demuestra semántica incremental. No aplicar correcciones masivas ni un tope visual que oculte el exceso. Cantidades y porcentajes conservan su evidencia y fecha; el tratamiento de cobertura está en `PROGRESS_FORMULAS.md`.
- **Bloquea:** ya no bloquea R-002 bajo D-120; cualquier futura regularización de datos requiere una decisión específica.

### Q-006 — RFIs con SLA

- **Categoría:** RFIs
- **Estado:** RESUELTA el 03/12/2026 en D-162. El Owner eligió días corridos configurables por obra y un único aviso interno al vencer para el jefe y Administración con acceso a la obra.
- **Impacto:** complejidad del módulo.
- **Opciones:**
  1. Sin SLA, solo estados manuales.
  2. SLA configurable por proyecto con alertas automáticas al vencer.
  3. SLA configurable por tipo de RFI (urgente / normal / consultivo).
- **Recomendación:** opción 2 desde Fase 1.
- **Bloquea:** [`02-modules/RFIS.md`](../02-modules/RFIS.md), [`02-modules/NOTIFICATIONS.md`](../02-modules/NOTIFICATIONS.md).

### Q-007 — Conciliación bancaria: importación de extractos

- **Categoría:** Tesorería
- **Estado:** RESUELTA → [D-075](./DECISION_LOG.md) + [D-076](./DECISION_LOG.md)
- **Impacto:** define si Fase 1 es 100% manual.
- **Resolución:**
  1. **Opción 1** ([D-075]): Fase 1 manual (sesión + líneas + match → `RECONCILED`).
  2. **CSV** ([D-076]) + **OFX/QFX** ([D-079]) + **reapertura formal** ([D-080]). Integración API bancaria → [`INTEGRATIONS_FUTURE.md`](../07-non-functional/INTEGRATIONS_FUTURE.md) (fuera de fases 0–5).
- **Documentos:** [`02-modules/BANK_RECONCILIATION.md`](../02-modules/BANK_RECONCILIATION.md).

### Q-008 — Documentos: versionado y check-in/check-out

- **Categoría:** Documentos
- **Estado:** RESUELTA → D-146, opción 2 autorizada. Implementación y migración verificadas por entrega; check-in/check-out queda fuera.
- **Impacto:** complejidad del módulo de documentos.
- **Opciones:**
  1. Sin versionado, solo última versión.
  2. Versionado simple (cada upload sobre el mismo doc crea versión nueva).
  3. Versionado + check-in/check-out (lock para edición exclusiva).
- **Recomendación:** opción 2.
- **Bloquea:** [`02-modules/DOCUMENTS.md`](../02-modules/DOCUMENTS.md).

### Q-009 — Notificaciones: email desde día 1

- **Categoría:** Notificaciones
- **Estado:** CERRADA (parcial para compras) — ver [D-050](./DECISION_LOG.md#d-050--procedimientos-de-oc-wbs-obligatorio-cotizaciones-comparables-notificaciones-y-rechazo); resto del producto sigue alineado a la recomendación.
- **Impacto:** define infraestructura de email.
- **Decisión para procurement:** **in-app + email automático** en cambios de estado de SC/OC + **recordatorio por antigüedad/SLA** con escalamiento a OWNER/ADMIN ([BR-PUR-015]). Opción 2 ampliada; no solo email.
- **Resto del producto:** se mantiene la recomendación opción 2 (in-app + email transaccional); digest avanzado diferido.
- **Documentos:** [`02-modules/NOTIFICATIONS.md`](../02-modules/NOTIFICATIONS.md), [`08-architecture/NOTIFICATIONS_ARCHITECTURE.md`](../08-architecture/NOTIFICATIONS_ARCHITECTURE.md), [`01-domain/APPROVAL_WORKFLOWS.md`](../01-domain/APPROVAL_WORKFLOWS.md).

### Q-010 — Query Builder: visual o por filtros

- **Categoría:** Reportes
- **Estado:** ABIERTA
- **Impacto:** complejidad del constructor.
- **Opciones:**
  1. Visual drag-drop (estilo Looker / Metabase).
  2. Filtros + columnas + agregaciones (estilo simple, dropdowns).
  3. SQL-like guiado (avanzado).
- **Recomendación:** opción 2 en Fase 1, opción 1 en Fase 2.
- **Bloquea:** [`06-reports/QUERY_BUILDER.md`](../06-reports/QUERY_BUILDER.md).

### Q-011 — Costo financiero del presupuesto

- **Categoría:** Fórmulas / presupuesto
- **Estado:** RESUELTA → [D-073](./DECISION_LOG.md)
- **Impacto:** afecta cálculo de costo total y precio de venta.
- **Resolución:** opción 2 — tasa anual y días promedio en `BudgetSettings`; CF = base × r × d/365 cuando d > 0; d = 0 conserva % plano legacy.

### Q-012 — Subcontratos: avance certificado igual que proyecto, o por hitos

- **Categoría:** Subcontratos
- **Estado:** ABIERTA
- **Impacto:** modelo del módulo.
- **Opciones:**
  1. Subcontrato es "mini-proyecto" con WBS propio y certificaciones de avance físico/económico.
  2. Subcontrato avanza solo por hitos definidos en el contrato.
  3. Configurable por subcontrato (depende de su tipo).
- **Recomendación:** opción 3 en Fase 1.
- **Bloquea:** [`02-modules/SUBCONTRACTS.md`](../02-modules/SUBCONTRACTS.md).

### Q-013 — Imputación de gastos generales (GG) a proyectos

- **Categoría:** Costeo
- **Estado:** RESUELTA → D-040
- **Impacto:** afecta rentabilidad neta por proyecto.
- **Opciones:**
  1. Prorrateo manual mensual por Admin.
  2. % fijo configurado por empresa, aplicado automáticamente sobre costos directos.
  3. Prorrateo automático según costo directo del periodo.
- **Recomendación:** soportar opciones 1 y 2 desde Fase 1; opción 3 en Fase 2.
- **Bloquea:** [`04-formulas/PROFITABILITY_FORMULAS.md`](../04-formulas/PROFITABILITY_FORMULAS.md), [`03-finance/PROFITABILITY_BY_PROJECT.md`](../03-finance/PROFITABILITY_BY_PROJECT.md).

### Q-014 — Cliente externo (Project Viewer) en qué Fase

- **Categoría:** Roles / portales
- **Estado:** ABIERTA
- **Impacto:** define si el cliente accede a su obra desde Fase 1.
- **Opciones:**
  1. Fase 1: PROJECT_VIEWER simple (ve avance certificado).
  2. Fase 2: portal de cliente con login propio.
  3. Fase 3: portal completo con cliente / proveedor / subcontratista.
- **Recomendación:** opción 1 mínima en Fase 1, opciones 2 y 3 en Fases siguientes.
- **Bloquea:** [`USER_ROLES.md`](./USER_ROLES.md), [`02-modules/USERS_AND_PERMISSIONS.md`](../02-modules/USERS_AND_PERMISSIONS.md).

### Q-015 — Flujo de invitación de usuarios

- **Categoría:** Usuarios
- **Estado:** CERRADA — ver [D-064](./DECISION_LOG.md#d-064--invitación-por-email-al-tenant-q-015)
- **Decisión:** opción 2 — invitación por email con token + aceptación en sesión (email coincidente). Sin auto-registro con código de tenant; sin join-request público.
- **Implementación:** Phase 10C (`TenantInvitation`, `/invitaciones/aceptar`, Resend opcional).
- **Documentos:** [`02-modules/USERS_AND_PERMISSIONS.md`](../02-modules/USERS_AND_PERMISSIONS.md), [`08-architecture/SECURITY_ARCHITECTURE.md`](../08-architecture/SECURITY_ARCHITECTURE.md).

### Q-016 — 2FA obligatorio para roles privilegiados

- **Categoría:** Seguridad
- **Estado:** ABIERTA
- **Opciones:**
  1. 2FA opcional para todos.
  2. 2FA obligatorio para `OWNER` y `ADMIN`.
  3. Política configurable por tenant.
- **Recomendación:** opción 2.
- **Bloquea:** [`07-non-functional/SECURITY_AND_COMPLIANCE.md`](../07-non-functional/SECURITY_AND_COMPLIANCE.md).

### Q-017 — Umbrales de aprobación de OC

- **Categoría:** Compras
- **Estado:** CERRADA — ver [D-044](./DECISION_LOG.md#d-044--solicitud-de-compra-cotizaciones-y-flujo-de-oc)
- **Decisión (Fase 1):** umbral configurable por empresa en `CompanyProcurementSettings.poApprovalThresholdArs`; OCs en ARS ≥ umbral requieren aprobador OWNER/ADMIN o varianza `EXTRA_APPROVAL`; workflow multinivel queda para Fase 2.
- **Implementación:** `packages/services/src/procurement/purchase-order-workflow.service.ts`, UI `/configuracion/politicas`.
- **Documentos:** [`02-modules/PURCHASE_REQUESTS.md`](../02-modules/PURCHASE_REQUESTS.md), [`01-domain/BUSINESS_RULES.md`](../01-domain/BUSINESS_RULES.md) [BR-PUR-008]–[BR-APR-005].

### Q-018 — Configuración del método de valuación de stock por depósito

- **Categoría:** Inventario
- **Estado:** ABIERTA
- **Impacto:** flexibilidad del módulo.
- **Opciones:**
  1. Un solo método por empresa (toda la empresa usa FIFO o todo Promedio Móvil).
  2. Método por depósito (cada depósito puede usar uno).
  3. Método por producto (cada producto define el suyo).
- **Recomendación:** opción 1 en Fase 1, opción 2 en Fase 2.
- **Bloquea:** [`02-modules/INVENTORY.md`](../02-modules/INVENTORY.md).

### Q-019 — Stock reservado para obra

- **Categoría:** Inventario
- **Estado:** ABIERTA
- **Impacto:** complejidad del módulo.
- **Opciones:**
  1. Sin reserva: el stock está disponible o egresa.
  2. Reserva manual: usuario puede reservar stock para una obra; baja del disponible.
  3. Reserva automática desde OC pendiente.
- **Recomendación:** opción 2 desde Fase 1.
- **Bloquea:** [`02-modules/INVENTORY.md`](../02-modules/INVENTORY.md).

### Q-020 — Formato exacto de adjuntos / documentos

- **Categoría:** Documentos
- **Estado:** ABIERTA (parcialmente acotada en runtime)
- **Opciones:**
  1. Solo PDF + imágenes.
  2. Cualquier tipo de archivo (con tamaño máximo).
  3. Tipos permitidos configurables por tenant.
- **Recomendación:** opción 2 con tamaño máximo (ej. 25 MB).
- **Runtime actual:** allowlist fija hasta **50 MB** — PDF, imágenes (jpeg/png/webp/heic/heif), Word, Excel, CSV, texto, **DWG/DXF**. No es “cualquier tipo” ni configurable por tenant.
- **Bloquea:** [`02-modules/DOCUMENTS.md`](../02-modules/DOCUMENTS.md), [`02-modules/JOBSITE_LOG.md`](../02-modules/JOBSITE_LOG.md).

### Q-021 — Anulación de movimientos confirmados

- **Categoría:** Tesorería
- **Estado:** ABIERTA
- **Opciones:**
  1. Solo Admin/Owner pueden anular movimientos confirmados.
  2. Quien creó puede anular hasta cierto plazo (24h).
  3. Anulación requiere motivo escrito + log de auditoría.
- **Recomendación:** opción 1 + 3 (combinadas).
- **Bloquea:** [`02-modules/TREASURY.md`](../02-modules/TREASURY.md), [`03-finance/ACCOUNT_MOVEMENTS.md`](../03-finance/ACCOUNT_MOVEMENTS.md).

### Q-022 — Devengado: cuándo exponerlo en UI

- **Categoría:** Reportes financieros
- **Estado:** ABIERTA
- **Opciones:**
  1. Devengado solo backend (no expuesto en UI en Fase 1).
  2. Devengado expuesto en Fase 1 como tercera opción del toggle Comprometido / Pagado / Devengado.
  3. Devengado expuesto en Fase 2.
- **Recomendación:** opción 3.
- **Bloquea:** [`06-reports/OPERATIONAL_REPORTS.md`](../06-reports/OPERATIONAL_REPORTS.md).

### Q-023 — Manejo de retenciones acumuladas en certificaciones públicas

- **Categoría:** Certificaciones / impuestos
- **Estado:** ABIERTA
- **Opciones:**
  1. Cada certificación se carga con sus retenciones manuales y listo.
  2. Sistema acumula retenciones por proyecto y se devuelven al final (típico fondo de reparo).
- **Recomendación:** opción 2 con la opción 1 disponible para casos simples.
- **Bloquea:** [`02-modules/CERTIFICATIONS.md`](../02-modules/CERTIFICATIONS.md), [`03-finance/TAXES_AND_WITHHOLDINGS.md`](../03-finance/TAXES_AND_WITHHOLDINGS.md).

### Q-024 — Roles personalizables vs solo predefinidos

- **Categoría:** Permisos
- **Estado:** ABIERTA
- **Opciones:**
  1. Solo los roles predefinidos en `USER_ROLES.md`.
  2. Tenant puede crear "roles custom" combinando permisos.
- **Recomendación:** opción 1 en Fase 1 (alineado con D-012 simpleza). Opción 2 en Fase 2.
- **Aclaración del Owner (03/11/2026, AG-03):** evaluar 4 o 5 roles con límites de visibilidad o lectura por usuario, preservando lo que funciona. [Propuesta por etapas](../08-architecture/platform-audit/2026-11-03-role-simplification-proposal.md), pendiente de definición y aprobación; no reemplaza la matriz vigente ni autoriza nuevos campos.
- **Bloquea:** [`02-modules/USERS_AND_PERMISSIONS.md`](../02-modules/USERS_AND_PERMISSIONS.md).

### Q-025 — Diferencias de cambio (multi-moneda)

- **Categoría:** Multi-moneda
- **Estado:** ABIERTA
- **Opciones:**
  1. No se calculan diferencias de cambio en Fase 1 (cada movimiento se mantiene en su FX original).
  2. Se calcula diferencia al cobrar/pagar comparando con FX de origen.
  3. Revaluación periódica completa (Fase 3).
- **Recomendación:** opción 1 en Fase 1, opción 2 en Fase 2.
- **Bloquea:** [`03-finance/MULTI_CURRENCY_RULES.md`](../03-finance/MULTI_CURRENCY_RULES.md).

### Q-026 — Plantillas de presupuesto / análisis de precios reutilizables

- **Categoría:** Presupuestos
- **Estado:** ABIERTA
- **Opciones:**
  1. Sin plantillas en Fase 1.
  2. Copiar desde un presupuesto existente.
  3. Biblioteca de plantillas reutilizables a nivel tenant.
- **Recomendación:** opción 2 en Fase 1, opción 3 en Fase 2.
- **Nota (2026-05):** implementada importación parcial de estructura WBS vía CSV/Excel (columna A numerada, sin montos); copiar presupuesto completo sigue pendiente.
- **Bloquea:** [`02-modules/BUDGETS.md`](../02-modules/BUDGETS.md).

### Q-027 — Cómputo métrico avanzado

- **Categoría:** Presupuestos
- **Estado:** ABIERTA
- **Opciones:**
  1. Cómputo simple (cantidad × precio unitario).
  2. Cómputo con sub-cálculos (área = largo × ancho × alto, etc.).
  3. Cómputo paramétrico avanzado.
- **Recomendación:** opción 2 desde Fase 1.
- **Bloquea:** [`02-modules/WBS_AND_COST_ITEMS.md`](../02-modules/WBS_AND_COST_ITEMS.md).

### Q-028 — Soporte de múltiples planes de cuenta o categorías

- **Categoría:** Master data
- **Estado:** ABIERTA
- **Opciones:**
  1. Categorías de movimiento simples (planas).
  2. Categorías jerárquicas configurables por tenant.
  3. Plan de cuentas formal (desestimado por D-018 conceptual).
- **Recomendación:** opción 2 desde Fase 1.
- **Bloquea:** [`01-domain/MASTER_DATA.md`](../01-domain/MASTER_DATA.md).

### Q-029 — SubcontractCertification `REJECTED`: nuevo ciclo vs corrección en borrador

- **Categoría:** Subcontratos
- **Estado:** RESUELTA → [D-033](./DECISION_LOG.md)
- **Impacto:** define si un certificado `REJECTED` puede reabrirse a `DRAFT` / nuevo número o exige nuevo documento.
- **Opciones:**
  1. Terminal: solo un **nuevo** `SubcontractCertification` (recomendado para trazabilidad).
  2. Permitir `REJECTED` → `DRAFT` con mismo ID para corrección interna.
- **Resolución:** opción 1 lockeada — ver [D-033](./DECISION_LOG.md); regla [BR-SUB-005] en [`BUSINESS_RULES.md`](../01-domain/BUSINESS_RULES.md).
- **Bloquea:** _(cerrado)_ permisos y UX de certificación subcontrato ([`02-modules/SUBCONTRACTS.md`](../02-modules/SUBCONTRACTS.md), [`STATE_MACHINES.md`](../01-domain/STATE_MACHINES.md) §19).

### Q-030 — Ingresos corporativos sin proyecto (AR vs GL vs nuevo documento)

- **Categoría:** Finanzas / AR / Contabilidad
- **Estado:** RESUELTA → [D-037](./DECISION_LOG.md) (Phase 1: opción 2) + [D-051](./DECISION_LOG.md) **(opción 1: AR nullable implementada)**.
- **Impacto si no se resuelve:** _(histórico)_ no había cadena operativa para facturación sin obra.
- **Contexto:** egresos corporativos ya tenían AP con `projectId` null; AR quedó asimétrico hasta D-051.
- **Cierre:**
  - Phase 1 ([D-037](./DECISION_LOG.md)): GL + `TREASURY_INFLOW` sin CxC.
  - [D-049](./DECISION_LOG.md): enriqueció el inflow con contraparte + comprobante externo.
  - [D-051](./DECISION_LOG.md): `projectId` nullable en `SalesInvoice` / `Receivable` / `Collection`; flujo `AR_INCOME` en Registrar transacción. Opción **(3)** (documento nuevo) descartada a favor del espejo de AP.
- **Bloquea:** _(cerrado)_ ARCA / emisión legal electrónica sigue diferida.

### Q-032 — Asignación de personas/equipo en ítems de cronograma

- **Categoría:** Cronograma / Equipo de obra
- **Estado:** ABIERTA
- **Impacto si no se resuelve:** no hay modelo para responsables por tarea; la UI no debe inventar `assignedUserId` ni avatares en Gantt/Kanban sin decisión.
- **Opciones identificadas:**
  1. `assignedUserId` en `ScheduleItem` (un responsable por tarea).
  2. Tabla `ScheduleItemAssignee` N:M (varios por tarea).
  3. Reutilizar membresía de proyecto / rol de obra cuando exista el modelo “equipo de obra”.
- **Recomendación inicial:** cerrar con Owner antes de migrar schema; ver [PROJECT_SCHEDULING.md](../02-modules/PROJECT_SCHEDULING.md) y [CORE_ENTITIES.md](../01-domain/CORE_ENTITIES.md).
- **Bloquea:** asignación visual en cronograma, notificaciones por responsable, permisos FOREMAN por tarea asignada.

### Q-031 — Acciones masivas en listados (directorio / proyectos)

- **Categoría:** UX / Directorio / Proyectos
- **Estado:** ABIERTA
- **Impacto si no se resuelve:** no hay selección múltiple para archivar, exportar o reasignar en masa; la UI no debe improvisar mutaciones sin reglas de negocio documentadas.
- **Opciones identificadas:**
  1. Archivar contactos / pausar proyectos en lote (requiere permisos y estados en `STATE_MACHINES.md`).
  2. Exportar CSV de la página actual (solo lectura, sin cambio de estado).
  3. Postergar hasta definir flujos con Owner.
- **Recomendación inicial:** opción 3 hasta decisión; si se avanza, priorizar **(2)** antes que mutaciones masivas.
- **Bloquea:** checkboxes y barra de acciones en listados de directorio y proyectos.

### Q-032 — Consolidado económico tenant (`getCompanyIncomeExpenseReport`)

- **Categoría:** Finanzas / Reporting
- **Estado:** ABIERTA
- **Impacto si no se resuelve:** el tablero `/finanzas` pestaña Económico suma importes nominales entre obras sin FX; puede distorsionar tendencias multimoneda.
- **Opciones identificadas:**
  1. Mantener v1 nominal + aviso UI (implementado Phase 17).
  2. Consolidación ARS con tipos de cambio de comprobantes (alinear a `report-currency-view`).
  3. Mostrar solo obras de una moneda seleccionada.
- **Recomendación inicial:** (1) en Phase 17; cerrar (2) o (3) antes de usar el gráfico para decisiones de tesorería cross-moneda.
- **Bloquea:** FX en rollup tenant y export CSV del consolidado.

### Q-050 — Reportes programados: evolución post-MVP

- **Categoría:** Reporting / email
- **Estado:** ABIERTA (MVP cerrado Phase 17E — ver [`SCHEDULED_REPORTS_ARCHITECTURE.md`](../08-architecture/SCHEDULED_REPORTS_ARCHITECTURE.md))
- **Impacto si no se resuelve:** no hay criterio de producto para destinatarios externos, cola de reintentos ni digest ZIP.
- **Opciones identificadas:**
  1. Mantener solo usuarios internos + cron + reintento manual (estado actual).
  2. Agregar `externalEmail` con validación y opt-in legal.
  3. Worker/cola para reintentos automáticos y paquetes ZIP.
- **Recomendación inicial:** (1) hasta demanda explícita; cualquier (2)/(3) requiere ADR.
- **Bloquea:** ampliación de Phase 17 sin decisión.

### Q-033 — Marcadores de obra ad-hoc en cronograma

- **Categoría:** Cronograma / UX
- **Estado:** ABIERTA
- **Impacto si no se resuelve:** no hay criterio para persistir fechas de obra dibujadas en Gantt (distintas de ítems `MILESTONE`).
- **Opciones identificadas:**
  1. Solo ítems `MILESTONE` + línea “Hoy” (estado actual, Opción A).
  2. Entidad `ScheduleMarker` persistida con nombre y fecha.
- **Recomendación inicial:** (1) hasta demanda explícita del negocio.
- **Bloquea:** ampliación de Gantt más allá de hitos de tarea.

### Q-051 — Semántica de umbrales de varianza de compra

- **Categoría:** Compras / aprobaciones
- **Estado:** ABIERTA
- **Impacto si no se resuelve:** `varianceNoteRequiredPct` se configura y muestra en UI, pero BR-PUR-009 define `NOTE_REQUIRED` desde `varianceSoftAlertPct`; hoy el umbral de nota no altera `evaluateLineVariance`.
- **Opciones identificadas:**
  1. Mantener BR-PUR-009 y retirar `varianceNoteRequiredPct` de configuración.
  2. Introducir un tier/alerta no bloqueante entre `varianceSoftAlertPct` y `varianceNoteRequiredPct`.
  3. Usar `varianceNoteRequiredPct` como inicio de `NOTE_REQUIRED` y redefinir qué efecto tiene el umbral soft.
- **Recomendación inicial:** (2), pero requiere actualizar reglas, tipos, UI y tests en una decisión coordinada.
- **Bloquea:** cualquier cambio de semántica en `evaluateLineVariance`; no bloquea los Lotes 1–7.

### Q-052 — WBS obligatorio en líneas de SC / OC de proyecto

- **Categoría:** Compras / control de costos
- **Estado:** CERRADA — ver [D-050](./DECISION_LOG.md#d-050--procedimientos-de-oc-wbs-obligatorio-cotizaciones-comparables-notificaciones-y-rechazo)
- **Decisión:** toda línea de `PurchaseRequest` y `PurchaseOrder` de proyecto **debe** imputar a un WBS `ITEM` del presupuesto aprobado/cerrado. Los gastos generales / indirectos de obra se modelan como **partida(s) WBS presupuestables**, nunca como línea sin `wbs_node_id`. Overhead de empresa sin obra queda fuera de este flujo ([D-035], [D-040]).
- **Documentos:** [`02-modules/PURCHASE_REQUESTS.md`](../02-modules/PURCHASE_REQUESTS.md), [`02-modules/PURCHASE_ORDERS_AND_RECEIPTS.md`](../02-modules/PURCHASE_ORDERS_AND_RECEIPTS.md), [BR-PUR-007].

### Q-053 — Cost code / WBS en líneas de factura de proveedor (gasto manual)

- **Categoría:** Costos / AP
- **Estado:** CERRADA — ver [D-055](./DECISION_LOG.md#d-055--wbs-en-líneas-de-factura-de-proveedor-de-proyecto-y-consumo-jl)
- **Contexto:** `SupplierInvoiceLine` no tenía `wbsNodeId`. Un gasto de proyecto sin OC no imputaba a ítem de presupuesto.
- **Decisión:** opción 1 — `wbsNodeId` obligatorio en líneas de factura **con proyecto**; corporativo sin WBS. Consumos de libro de obra también imputan WBS al crear `StockMovement` CONSUMPTION.

### Q-054 — Método de pago y referencia/comprobante en Payment / Collection

- **Categoría:** Tesorería / AP-AR
- **Estado:** RESUELTA → [D-074](./DECISION_LOG.md)
- **Contexto:** `Payment` y `Collection` no tenían `paymentMethod` (efectivo / transferencia / cheque / tarjeta) ni `reference` (nro de transferencia o cheque). Hoy solo `notes`. Estándar en QuickBooks/Xero; útil para conciliación ([Q-007]).
- **Resolución:** campos opcionales `paymentMethod` (`TreasurySettlementMethod`) + `reference` en Collection y Payment; UI en cobro/pago y flujos collectNow/payNow.

### Q-055 — Cobrar ahora inline en facturas de venta de proyecto

- **Categoría:** AR / UX
- **Estado:** RESUELTA → [D-077](./DECISION_LOG.md)
- **Contexto:** a nivel empresa ya existía `collectNow` ([D-051]). En obra la CxC suele venir de certificaciones; el alta manual de factura de venta de proyecto no ofrecía cobro inmediato.
- **Resolución:** paridad con AP proyecto ([D-052]): checkbox “Emitir y cobrar ahora” (cuenta + fecha + método) vía `registerArSale`; visible solo con `EDIT TREASURY`.

### Q-056 — Quién elige la cuenta de tesorería al pagar CxP de proyecto

- **Categoría:** AP / Tesorería / RBAC
- **Estado:** RESUELTA → [D-069](./DECISION_LOG.md)
- **Resolución:** opción 2 — `canRegisterApPayment` (company-finance + `EDIT AP`, o `EDIT TREASURY`). Notificaciones `PAYABLE_READY_TO_PAY` / `PAYMENT_CONFIRMED`; canal por empresa `apPaymentNotificationChannel` ([D-070]: in-app o in-app+email, default email). Compras/PM emiten factura/CxP; finanzas/tesorería eligen cuenta y pagan.

### Q-057 — Módulo Contract / Addendum / ChangeOrder (entidades legales)

- **Categoría:** Contratos / presupuesto
- **Resuelta para el contrato de cliente por obra y sus adendas.** El 03/12/2026 el Owner aprobó que el jefe de obra prepare la adenda, que otro usuario con rol Administrador o Propietario la apruebe y que el PDF firmado por las partes respalde el cambio desde la fecha pactada. Se conservan el original, el motivo, la diferencia con signo en la moneda original, el nuevo fin cuando corresponda y los valores antes y después. El presupuesto complementario conserva su aprobación propia. [D-163](./DECISION_LOG.md#d-163--adenda-al-contrato-de-cliente-por-obra)
- **Resuelta para la orden derivada de una consulta técnica.** El Owner confirmó la aprobación por otro Administrador o Propietario para todos los cambios, incluidos los internos. El jefe inicia una adenda vinculada cuando cambia lo pactado con el cliente. [D-164](./DECISION_LOG.md#d-164--aprobación-independiente-de-toda-orden-de-cambio)
- **Quedan abiertos** los contratos con proveedores o subcontratistas y las correcciones excepcionales de instrumentos ya firmados.

---

### Q-040 — TaxType / TaxLine normalizados + libro IVA

- **Categoría:** Impuestos / contabilidad
- **Estado:** ABIERTA — diferida (status quo operativo = [D-085])
- **Contexto:** `MASTER_DATA` describe `TaxType` (IVA_21, IVA_10_5, …) y `TaxLine` polimórfico; Prisma aún no los tiene. Hoy el IVA vive en `taxRate` de líneas de factura y el asiento puede discriminar IVA vía CoA ([D-085]).
- **Impacto si no se resuelve:** no hay catálogo tenant-editable de impuestos, ni retenciones/percepciones estructuradas, ni libro IVA / DDJJ.
- **Opciones identificadas:**
  1. Implementar P-ERD-05 (`TaxType` + `TaxLine`) + reportes fiscales.
  2. Seguir solo con `taxRate` en líneas + split GL (status quo [D-085]).
- **Recomendación inicial:** opción 2 hasta priorizar compliance AFIP; no inventar TaxLine en código sin ADR.

---

### Q-058 — Contraparte de gasto corporativo: ¿empleados en el desplegable de AP?

- **Categoría:** AP / Directorio / Tesorería
- **Estado:** RESUELTA → [D-089](./DECISION_LOG.md#d-089--payee-de-gasto-ap-proveedor-o-empleado-subcontrato--oc)
- **Resolución:** opción 2. Gasto/factura sin OC acepta `SUPPLIER` o `EMPLOYEE` como payee. OC sigue `SUPPLIER`. Subcontrato sigue su propio flujo (`SUBCONTRACTOR`), no el desplegable de gasto. No se exige doble rol Proveedor al empleado.

---

### Q-059 — Forecast to Complete / EAC por partida (y por tipo de costo)

- **Categoría:** Control de costos / proyecciones
- **Estado:** ABIERTA — diferida ([D-099] v1 usa exposición)
- **Contexto:** Procore Budget ofrece Forecast to Complete / Estimated Cost at Completion editable por budget code×type. Bloqer hoy usa **exposición esperada** (devengado + comprometido abierto, [D-065]) y, con [D-099], desglose por `CostCategory`. No hay proyección manual “cuánto falta gastar al cierre”.
- **Impacto si no se resuelve:** el PM alerta con exposición, pero no carga un EAC explícito ni forecast por tipo.
- **Opciones identificadas:**
  1. Campo/proyección editable por partida (y opcionalmente por tipo) estilo Procore.
  2. Seguir solo con exposición + % físico/económico (status quo D-099).
- **Recomendación inicial:** opción 2 hasta priorizar forecasting; no inventar EAC en código sin D-NNN.

### Q-060 — Oleada B compras (post Pendientes-portero / UX)

- **Categoría:** Compras / OC
- **Estado:** PARCIAL — #1 → [D-106](./DECISION_LOG.md#d-106--autorizar-y-comprometer-en-alto-nivel-owneradmin); #2 → [D-107](./DECISION_LOG.md#d-107--auto-confirmar-al-aprobar-política); #3 → [D-108](./DECISION_LOG.md#d-108--borrador-ap-automático-al-confirmar-recepción) (auto-draft, **no** remito→CxP).
- **Contexto:** Oleada A shipped (portero). Menú visual «Compromisos» se revirtió: OC y Subcontratos vuelven bajo **Compras**. Oleada B (2026-08-30) acorta clics sin romper Comprometido=`CONFIRMED+` ni CxP=factura ISSUED.
- **Resuelto en B:**
  1. Atajo alto nivel con OWNER/ADMIN — [D-106].
  2. Auto-confirmar al aprobar (política `autoConfirmOnApprove`, default OFF; solo no-alto-nivel) — [D-107]. Comprometido sigue en `CONFIRMED`.
  3. Auto-borrador AP al confirmar recepción (política; no Payable desde remito) — [D-108].
- **Backlog Oleada C (visión, no rechazado para siempre):**
  4. Entidad/listado Commitment unificado OC+Sub (no confundir con sección de menú; menú operativo = Compras).
  5. Motor tipo Workflows multi-paso (cuando el cuello sea gobernanza, no clicks).
- **Fuera de alcance permanente (salvo decisión nueva):** CxP «Listo para pagar» dentro de Pendientes ([D-094]); Payable sin factura AP.
- **Documentos:** [D-105](./DECISION_LOG.md#d-105--autorizar-y-comprometer-atajo-de-oc-con-política)–[D-108](./DECISION_LOG.md#d-108--borrador-ap-automático-al-confirmar-recepción), guía §9.2–9.3.

---

### Q-061 — Regularización de compras históricas y unidades con documentos posteriores

- **Categoría:** Compras / operación histórica
- **Estado:** RESUELTA por D-158. Finanzas y Compras regularizan con reversión y reemplazo trazables. Un débito externo sin respaldo queda pendiente de identificar.
- **Contexto:** hay compras ya realizadas/pagadas con cotización vencida y SC con unidad incorrecta que ya tienen cotizaciones. Los controles actuales no equivalen a un circuito de regularización histórica.
- **Pregunta:** ¿qué casos deben resolverse con los flujos vigentes y cuáles requieren un procedimiento excepcional, con qué permisos, fechas, evidencias y efectos en compromiso, recepción, costos y deuda?
- **Recomendación para evaluar:** documentar primero el procedimiento soportado; diseñar una excepción trazable solo donde resulte insuficiente. No renovar vigencias ficticias, habilitar edición libre ni asumir conversión barras/kg.
- **Bloquea:** ampliación B05, no mejoras acotadas de UI. Ver [plan INDARI, fase 3](../08-architecture/INDARI_CASA_HOGAR_IMPROVEMENT_PLAN.md#7-fase-3--decisiones-de-producto-antes-de-ampliar-el-modelo).
- **Cierre del 03/12/2026.** En demo, la OC-1079 conservó su recepción confirmada de cuatro unidades. La FP-09116 quedó anulada con motivo y vinculada a FP-09120. El reemplazo dejó una sola deuda de ARS 101,00 y caja de ARS 200,00 tras revertir exclusivamente el apunte de prueba. Un pago real conciliado conserva su respaldo. [Guía de Compras, §9.1.1](../GUIA_OPERATIVA_BLOQER_V2.md#911-oferta-vencida-compra-ya-pagada-o-unidad-incorrecta)

### Q-062 — Factura de proveedor que cubre varias órdenes de compra

- **Categoría:** AP / Compras / Costos
- **Estado:** Alcance aprobado en ARS implementado y verificado en demo. El seguimiento de publicación y aceptación operativa está en el plan.
- **Contexto:** Prisma y los servicios actuales enlazan una OC opcional por factura y validan sus líneas. El cliente puede recibir un documento fiscal que consolida varias compras.
- **Decisión del Owner, 02/12/2026.** Probar en demo sintética una factura del mismo proveedor, empresa, obra y moneda, con un origen de OC por renglón. Finanzas indica la percepción por orden, con sugerencia de prorrateo y control de suma al centavo. El pago se conserva en la factura y su única CxP. No se requiere un comprobante real de INDARI para cerrar la simulación.
- **Cierre parcial, 02/12/2026.** En demo, una NC corrige un renglón identificable de la factura. Finanzas indica la cantidad y la percepción correspondiente a su OC. Al emitir se acredita una sola vez la CxP original. La recepción y la cantidad facturada se conservan.
- **ND por diferencia de precio en demo, 02/12/2026.** La segunda OC admite un ajuste neto unitario sobre el renglón ya facturado, con su IVA y sin percepción adicional en el caso probado. La ND abre una CxP propia y mantiene el saldo de la factura original y la cobertura física de ambas órdenes.
- **Anulación en demo, 02/12/2026.** Aplican los controles de D-115. Revertir el pago confirmado y las notas emitidas permite anular la factura. Las recepciones se conservan y cada orden recupera la cantidad disponible para facturar. El reemplazo usa un número nuevo y su propia cuenta por pagar. Queda pendiente la carga consolidada en los canales habituales. [Caso y criterios del piloto](../08-architecture/SUPPLIER_INVOICE_MULTI_PO_PROPOSAL.md)
- **Alta habitual de obra, 02/12/2026.** Nueva factura permite elegir los renglones recibidos en ARS, reabrir el reparto por OC y emitir una CxP. El piloto cubre pago, NC parcial, ND por diferencia de precio, anulación y refacturación.
- **Ingreso documental, 02/12/2026.** La revisión de obra guarda los vínculos por renglón y la percepción de cada OC. Al finalizar adopta el original y permite emitir una única deuda desde el borrador. Queda **Emitir y pagar ahora** para la factura consolidada. [Plan vigente](../PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md)
- **Pago inmediato, 03/12/2026.** Desde Nueva factura, emitir y pagar una factura consolidada en ARS crea una sola CxP saldada por el total, un pago y un egreso. La confirmación exige el reparto exacto y fondos suficientes. Los reintentos de la misma operación recuperan el comprobante original.
- **Referencia:** [plan INDARI](../08-architecture/INDARI_CASA_HOGAR_IMPROVEMENT_PLAN.md).

### Q-063 — Prioridad y reglas de aplicación del anticipo a proveedor sin factura

- **Categoría:** AP / Tesorería / Contabilidad
- **Estado:** RESUELTA por D-157. Implementación verificada con una entrega, aplicación automática y devolución en la demo local del 03/12/2026.
- **Decisión del Owner.** Aplicar al emitir únicamente los anticipos de la compra asociada, en la misma empresa, obra, proveedor y moneda. El estado por proveedor agrupa sus obras visibles y separa las monedas.
- **Caso de demo.** OC-1081 recibió ARS 150,01. FP-09118 aplicó ARS 121,21 y la devolución de ARS 28,80 dejó saldo cero. OC-1082 conservó íntegra su deuda. Entrega, aplicación y devolución dejaron tres asientos de borrador vinculados. Publicación y aceptación de operadores se siguen en el plan.
- **Referencia:** [plan INDARI](../08-architecture/INDARI_CASA_HOGAR_IMPROVEMENT_PLAN.md), [ADR-013](../08-architecture/ARCHITECTURE_DECISION_RECORDS.md#adr-013--anticipos-a-proveedor-cuenta-puente-fase-2).

### Q-064 — Renglón no cotizado frente a renglón bonificado

- **Categoría:** Compras / Cotizaciones
- **Estado:** RESUELTA → D-118 (Owner, 21/10/2026). Clasificación explícita aprobada; históricos preservados, ceros pendientes requieren revisión. Implementación/publicación se siguen en el plan INDARI.
- **Contexto:** una oferta puede tener una línea con precio cero si otra está valorizada. El cero por sí solo no permite distinguir ausencia de oferta de bonificación legítima.
- **Pregunta:** ¿cómo se expresa esa diferencia y cómo afecta comparación, selección y mínimo de cotizaciones válidas?
- **Recomendación para evaluar:** representación explícita y comprensible; no transformar los ceros históricos sin evidencia ni prohibir toda bonificación. Acordar primero la regla y después decidir si requiere persistencia nueva.
- **Bloquea:** B08 y cualquier nuevo bloqueo por precio cero; no bloquea corregir la adjudicación parcial de líneas ya cotizadas.
- **Referencia:** [plan INDARI](../08-architecture/INDARI_CASA_HOGAR_IMPROVEMENT_PLAN.md).

---

### Q-065 — Tope acumulado de certificación en obras privadas

- **Fecha:** 2026-10-22.
- **Estado:** RESUELTA → D-119.
- **Resolución:** el pedido explícito del Owner de no superar nunca el 100% entre todos los certificados reemplaza la excepción privada de D-004.
- **Sugerencias:** Owner confirmó avance físico inicial y compras/recepciones como alternativas editables.

### Q-066 — Reporte de avance del proyecto: ponderación física y base histórica

- **Fecha:** 2026-10-28.
- **Categoría:** Proyectos / Reportes / Libro de obra.
- **Estado:** RESUELTA → D-120 (2026-10-28), por aprobación explícita del Owner de las bases propuestas y su implementación completa.
- **Contexto:** R-002 está integrado en Certificaciones y se propone convertirlo en un reporte propio de proyecto, con indicadores, gráficos, pendientes y exportaciones. El Real del cronograma ya puede provenir del libro aprobado (D-045): no son dos ejecuciones sumables. El KPI temporal pondera hojas por duración; no constituye una ponderación física global de partidas heterogéneas.
- **Preguntas a resolver:**
  1. ¿Cómo se pondera el físico global de partidas con distintas unidades? Opciones: costo directo presupuestado, venta presupuestada o pesos explícitos. **Recomendación para evaluar:** costo directo presupuestado de las partidas hoja del alcance seleccionado, con cobertura visible y sin excluir silenciosamente partidas sin medición. La fórmula y los casos de base nula/costo cero requieren aprobación y documentación antes del código; pesos explícitos implicarían modelo nuevo.
  2. ¿Se adopta para R-002 el tratamiento recomendado en Q-005b: conservar históricos, advertir la semántica legacy y no presentar como validado un físico ambiguo? Una suma menor a 100 tampoco prueba que el histórico sea incremental. No normalizar datos ni ocultar excesos mediante un tope visual.
  3. ¿Se acepta como primera versión una consulta de ejecución al corte contra **alcance vigente seleccionado**, incluyendo principal y adendas APPROVED/CLOSED (D-116), con el plan actual identificado como referencia? No equivale a reconstruir el alcance o el cronograma originalmente aprobados en cada fecha. La reconstrucción histórica de aprobaciones/anulaciones y un plan versionado requieren definición adicional.
- **Recomendación de presentación:** separar avance de cronograma, físico por libro, certificado sobre venta, consumo del presupuesto de costo y cobrado sobre facturado. La comparación plan/físico exige igual alcance y ponderación; no restar directamente el KPI temporal ponderado por duración del físico ponderado por costo.
- **Pendientes:** reutilizar documentos/estados existentes para cantidades por ejecutar, ejecución pendiente de certificar, aprobación, facturación y cobranza. Exposición de costo no es EAC; el costo necesario para terminar sigue diferido por Q-059.
- **Resolución:** físico global ponderado por costo directo presupuestado de las partidas hoja del alcance vigente; costo cero sin peso pero con advertencia y cobertura visible; base cero no calculable. Partidas sin medición conservan el denominador y generan un porcentaje observado, sin afirmar que son 0% validadas. Global validado solo con cobertura completa y sin fuentes ambiguas. Se adopta el tratamiento conservador de Q-005b y el plan vigente recalculado con iguales pesos/alcance. Corte por fecha de ejecución y estado actual, sin reconstrucción histórica de aprobaciones o anulaciones. Fórmulas canónicas en `PROGRESS_FORMULAS.md`.
- **Bloquea:** cerrado para el alcance aprobado; EAC y regularización legacy no forman parte de esta resolución.
- **Especificación:** [Reportes operativos — R-002](../06-reports/OPERATIONAL_REPORTS.md#r-002--avance-del-proyecto-d-120).

### Q-067 — Acceso del creador a una obra nueva en modo por asignación

- **Fecha:** 2026-11-03.
- **Categoría:** Proyectos / acceso / AG-03.
- **Estado:** RESUELTA → enmienda de D-111 — Project membership ACL (Owner, 2026-11-03).
- **Situación:** un PM con `EDIT PROJECTS` puede crear una obra en `MEMBERSHIP_SCOPED`, pero el alta solo incorpora el roster de avisos D-091; no crea el ACL D-111 y el propio creador no puede abrir la obra nueva.
- **Pregunta:** ¿se asigna acceso al creador en la misma transacción, se reserva la creación a administradores con acceso global o se mantiene alta con asignación manual y retorno al listado?
- **Propuesta preparada:** [acceso del creador — AG-03](../08-architecture/platform-audit/2026-11-03-ag-03-project-creator-proposal.md). Se recomienda asignación únicamente para el creador y la obra nueva, conservando los permisos y la separación con el roster.
- **Resolución:** el Owner aprobó expresamente «Acceso del creador solo a la obra nueva». Se crea la asignación existente en la misma transacción que el alta, únicamente cuando el modo por asignación y los roles del creador la requieren. No se conceden otras obras ni roles, ni se migran históricos. Ver [D-111 — ACL](./DECISION_LOG.md#d-111--project-membership-acl-procurement--view-projects-treasury-sin-viewer).
- **Límite:** la simplificación general a 4 o 5 roles con límites de visibilidad/lectura por usuario sigue como propuesta separada; esta aprobación no autoriza ese rediseño.
- **Bloquea:** cerrado para el comportamiento aprobado; implementación y verificación se registran en AG-03.

### Q-068 — Cancelar presupuesto durante la revisión

- **Fecha:** 2026-11-03.
- **Categoría:** Presupuestos / workflow.
- **Estado:** RESUELTA → D-121 (2026-11-04), aprobación explícita del Owner: conservar los tres orígenes actuales.
- **Contradicción:** `cancelBudget` admite `DRAFT`, `IN_REVIEW` y `RETURNED_FOR_CHANGES`; el diagrama solo incluye `DRAFT → CANCELLED` y el catálogo de eventos usa `* → CANCELLED`.
- **Propuesta concreta:** [conservar los tres orígenes actuales y documentarlos](../08-architecture/platform-audit/2026-11-03-ag-04-budget-cancellation-proposal.md), preservando permisos y bloqueo en `APPROVED`/`CLOSED`. Alternativa: restringir el flujo a `DRAFT`.
- **Límite:** no autoriza cancelar presupuestos aprobados/cerrados, eliminar datos ni rediseñar roles.

### Q-069 — Comparabilidad monetaria y alcance pendiente de AG-05

- **Fecha:** 2026-11-04.
- **Categoría:** Planificación / control de costos.
- **Estado:** RESUELTA → D-122, aprobación explícita del Owner el 04/11/2026. Implementación y verificación en el cierre AG-05.
- **Hallazgo:** EDT y costos y varianza de recursos suman importes originales de distintas monedas contra una base presupuestaria sin FX contractual. No es válido interpretar esa suma como un resultado comparable (D-008/D-053).
- **Propuesta concreta:** [moneda del presupuesto, rechazo explícito de fuentes incompatibles y RFIs fuera del lote correctivo](../08-architecture/platform-audit/2026-11-04-ag-05-comparability-scope-proposal.md). Sin conversión implícita, nuevos campos ni modificación de históricos.
- **Alcance aprobado:** Q-057 mantiene diferidos contratos/change orders y RFIs queda para desarrollo posterior con definición propia. Q-006 no se resuelve por delimitar AG-05; partes/adendas económicas no sustituyen esas entidades.
- **Continuación:** aplicar y verificar D-122 antes de cerrar AG-05; AG-06 espera indicación del usuario.

### Q-070 — Cantidades de NC/ND en cobertura APU de recursos

- **Fecha:** 2026-11-04.
- **Categoría:** Mano de obra / equipos.
- **Estado:** RESUELTA → D-123, misma aprobación explícita del Owner el 04/11/2026.
- **Ambigüedad:** D-115 define signo de importes; D-109 no distingue cantidades de notas. Hoy el tablero suma todas las cantidades como positivas.
- **Propuesta concreta:** [cantidad facturada neta por recurso/unidad compatible](../08-architecture/platform-audit/2026-11-04-ag-05-resource-notes-proposal.md), sin afectar stock, documentos ni pagos.
- **Continuación:** cantidad facturada neta por recurso/unidad compatible; no cambiar stock ni documentos. Verificar antes de cerrar AG-05.

### Q-071 — Consumos de stock sin valuación/moneda en tableros de costos

- **Fecha:** 2026-11-04.
- **Categoría:** Materiales / control de costos.
- **Estado:** RESUELTA → D-124, misma aprobación explícita del Owner el 04/11/2026.
- **Hallazgo:** consumos manuales y del parte dejan costos nulos y no tienen moneda/lote valorizado; MaterialVariance y CC los presentan como cero. D-083 difiere FIFO/valuación completa y no habilita asumir ARS.
- **Propuesta concreta:** [Sin valuación, cantidades conservadas y varianza no calculable](../08-architecture/platform-audit/2026-11-04-ag-05-stock-valuation-proposal.md). Sin nuevas reglas de valuación ni cambios de datos.
- **Continuación:** costos y varianzas basadas en consumo desconocido quedan no calculables; cantidades y capas documentales conservadas. Verificar DTO/UI/CSV/PDF/consumidores antes del cierre AG-05.

### Q-072 — Moneda comparable en referencia y varianza de compras

- **Fecha:** 2026-11-04.
- **Estado:** RESUELTA → D-125, aprobación explícita del Owner de la propuesta recomendada el 04/11/2026.
- **Hallazgo:** la referencia APU/WBS y el saldo de partida usan importes originales sin comprobar su moneda frente a la compra; D-122 no define esta mutación/varianza de compras.
- **Propuesta concreta:** [NO_BUDGET_BASELINE y justificación ante moneda no comparable, conservando la compra y sus controles ARS](../08-architecture/platform-audit/2026-11-04-ag-06-purchase-comparability-proposal.md). Saldo no calculable con aviso si sus compromisos mezclan monedas. Sin FX presupuestario inferido ni cambios históricos.
- **Continuación:** D-125 implementada y verificada en AG-06; no queda decisión pendiente para ese alcance. Se conservan las limitaciones de falta de FX presupuestario y datos históricos.

### Q-073 — Devolver SC con cotizaciones rechazadas o sustituidas

- **Fecha:** 2026-11-04.
- **Estado:** RESUELTA → D-126, aprobación explícita del Owner de la propuesta recomendada el 04/11/2026.
- **Hallazgo:** devolver con cotizaciones históricas y editar líneas rompe sus referencias o reescribe la cantidad que muestran esos antecedentes; D-118 exige conservarlos.
- **Propuesta concreta:** [devolución solo si nunca hubo cotizaciones y protección de borradores históricos](../08-architecture/platform-audit/2026-11-04-ag-06-request-history-proposal.md). Alternativa: diseñar versionado/snapshots antes de persistir cambios nuevos.
- **Continuación:** D-126 implementada y verificada en AG-06, incluidos borradores históricos con ofertas. No se incorpora versionado ni backfill.

### Q-074 — Identificación propia de recepciones de compra

- **Fecha:** 2026-11-04.
- **Estado:** RESUELTA → D-127, aprobación explícita del Owner de la propuesta recomendada el 04/11/2026.
- **Hallazgo:** D-050.8 prescribe correlativo por empresa, pero PurchaseReceipt solo tiene UUID y la interfaz repite el código de la OC.
- **Propuesta:** [correlativo para altas nuevas, históricos con UUID conservado](../08-architecture/platform-audit/2026-11-04-ag-06-receipt-number-proposal.md). Requiere aprobar un campo persistido y su índice (AGENTS.md §5); sin renumeración histórica ni despliegue en producción.
- **Continuación:** D-127 implementada y migrada/verificada únicamente en la base aislada de auditoría. Altas nuevas con correlativo; históricos sin renumerar. Publicación/migración en otros destinos no ejecutadas.

### Q-075 — Aprobación vigente al cambiar el FX en la confirmación de OC

- **Fecha:** 2026-11-04.
- **Estado:** RESUELTA → D-129, aprobación explícita del Owner de la propuesta recomendada el 04/11/2026.
- **Hallazgo:** el FX manual al confirmar puede elevar el nivel de aprobación ARS sin revalidarlo; D-008 y la inmutabilidad desde CONFIRMED no definen ese intervalo.
- **Propuesta:** [revalidar aprobación y segregación dentro de la confirmación cuando cambia el FX](../08-architecture/platform-audit/2026-11-04-ag-06-confirmation-fx-proposal.md). Conservar la OC APPROVED intacta si el actor no puede aprobar y permitir revisión por otro aprobador habilitado. Sin estados ni eventos nuevos.
- **Continuación:** D-129 implementada y verificada en AG-06 con ocho escenarios SQL, frontend y revisión independiente. No quedan decisiones pendientes en ese alcance.

### Q-076 — Representación y alcance del cierre parcial formal de OC

- **Fecha:** 2026-11-04.
- **Estado:** RESUELTA en alcance → D-128, aprobación explícita del Owner el 04/11/2026. El diseño y desarrollo siguen pendientes por separado; no se declara implementada BR-PUR-013.
- **Hallazgo:** BR-PUR-013 anuncia el cierre de saldo no recibido, pero no tiene acción implementada ni representación física/regla de compromiso completa. «Cierre» en el diagrama es conceptual, no enum persistido.
- **Propuesta:** [desarrollo separado con especificación previa; sin simularlo modificando OC confirmadas](../08-architecture/platform-audit/2026-11-04-ag-06-partial-close-scope-proposal.md). Alternativa: mantener AG-06 abierta hasta diseñar/aprobar/implementar esa funcionalidad.
- **Continuación:** D-128 delimita el cierre correctivo AG-06 y registra el desarrollo separado en PENDING_ARCHITECTURE_ITEMS. La funcionalidad de cierre parcial no está implementada ni aprobada en su diseño; su alcance ya no bloquea AG-06.
- **Diseño concreto preparado el 30/11/2026:** [contrato de cierre de saldo](../08-architecture/PURCHASE_ORDER_PARTIAL_CLOSE_CONTRACT.md) y [fórmulas propuestas](../04-formulas/PURCHASE_ORDER_CLOSURE_FORMULAS.md), ADR-025 propuesto. Recomienda cerrar todo el remanente, reducir compromiso vigente sin alterar obligaciones, reabrir con motivo antes de nuevas recepciones/reversas y conservar adjudicaciones SC. Pendiente aprobación de esta regla y persistencia; no volver a consultar la separación de alcance ya aprobada ni permisos de herramientas.

### Q-077 — Unidad maestra y compatibilidad física al afectar stock

- **Fecha:** 2026-11-05.
- **Estado:** RESUELTA → D-130, aprobación explícita del Owner de ambas protecciones recomendadas el 05/11/2026.
- **Hallazgo:** editar Product.unit reetiqueta movimientos anteriores y materiales del parte sin convertir cantidades; una recepción puede copiar cantidades de una unidad distinta al producto. El parte usa la unidad del producto y no guarda una independiente. No había una regla explícita de conversión/inmutabilidad en esta frontera.
- **Propuesta concreta:** [unidad fija desde primera referencia y compatibilidad antes de nuevos efectos de stock](../08-architecture/platform-audit/2026-11-05-ag-07-stock-unit-proposal.md), sin conversiones ni migraciones/históricos alterados. Las reglas precisas y verificaciones están preparadas; AGENTS §§2/5 exige aprobación porque define una regla de negocio.
- **Continuación:** D-130 implementada y verificada en AG-07, con unidades protegidas y efectos atómicos. Sin conversiones ni cambios históricos; AG-08 espera indicación del usuario.

### Q-078 — Estado de revisión real del certificado de subcontrato

- **Fecha:** 2026-11-05.
- **Estado:** RESUELTA → D-131, aprobación explícita del Owner de la propuesta recomendada el 05/11/2026.
- **Contradicción:** STATE_MACHINES §19 / D-028 usan SUBMITTED; schema, servicios y UI usan ISSUED. D-089 ya precisa la factura AP borrador y CxP al emitirla.
- **Propuesta:** [formalizar ISSUED y conservar el circuito vigente sin migrar históricos](../08-architecture/platform-audit/2026-11-05-ag-08-subcert-lifecycle-proposal.md). La aprobación se refiere a armonizar el estado previo; no se vuelve a someter D-089 a decisión.
- **Continuación:** aplicar D-131 y verificar el flujo conservado, junto con las correcciones de acceso, integridad, formularios y auditoría de AG-08. Sin migrar estados o documentos históricos.

### Q-079 — Certificación negativa sin procedimiento de autorización definido

- **Fecha:** 2026-11-05.
- **Estado:** RESUELTA en alcance → D-132, aprobación explícita del punto 1 por el Owner el 05/11/2026.
- **Contradicción:** CERTIFICATIONS §13 promete negativos autorizados, pero el contrato vigente usa cantidades no negativas y no define permisos ni efectos financieros de esa excepción.
- **Propuesta:** [desarrollo separado con diseño previo, conservando y corrigiendo el flujo actual](../08-architecture/platform-audit/2026-11-05-ag-08-negative-certification-scope-proposal.md). Alternativa: diseñar/implementar esa funcionalidad completa antes de cerrar AG-08.
- **Continuación:** aplicar y verificar el contrato no negativo vigente. Cualquier rectificación requiere diseño previo separado; no se promete una función de certificación negativa. Sin autorizaciones, signos o cambios históricos inferidos.

### Q-080 — Signo de IVA y percepción en facturas AR/AP

- **Fecha:** 05/11/2026.
- **Estado:** RESUELTA → D-133, aprobación explícita del Owner de la propuesta recomendada: rechazar negativos sin alterar históricos.
- **Hallazgo:** los schemas aceptan alícuotas negativas y pueden reducir el total de factura sin NC ni retención explícita. BR-TAX-002/003 separan los conceptos, pero falta expresar el signo permitido de los campos de factura.
- **Propuesta aprobada:** [IVA/percepción no negativos, cero permitido, sin máximos nuevos ni cambios históricos](../08-architecture/platform-audit/2026-11-05-ag-09-nonnegative-invoice-tax-proposal.md). Incluye altas/ediciones/emisión de borradores AR/AP y NC/ND.
- **Continuación:** implementar D-133 en schemas y service layer, verificar llamadas directas y emisión de borradores persistidos, y actualizar guía/ayuda/AI en AG-09. La aprobación de la regla no sustituye la evidencia de implementación.

### Q-081 — Snapshot FX de movimientos de Tesorería

- **Fecha:** 05/11/2026. **Estado:** RESUELTA → D-134. El Owner aprobó guardar el tipo de cambio en movimientos nuevos.
- **Hallazgo:** D-008 exige el dato de la operación y su equivalente en ARS. `AccountMovement` no tiene dónde guardarlos. Ver P-AG10-01.
- **Propuesta:** [snapshot aditivo para nuevos movimientos, sin cotización inferida para históricos](../08-architecture/platform-audit/2026-11-05-ag-10-treasury-contract-proposal.md#q-081--tipo-de-cambio-de-nuevos-movimientos).

### Q-082 — Fecha valor de transferencias propias

- **Fecha:** 05/11/2026. **Estado:** RESUELTA → D-137. El Owner aprobó registrar ambas fechas para nuevas transferencias.
- **Hallazgo:** D-023 pide dos fechas y la transferencia solo guarda la fecha contable.
- **Propuesta:** [registrar ambas fechas para nuevas transferencias y explicitar el criterio del extracto](../08-architecture/platform-audit/2026-11-05-ag-10-treasury-contract-proposal.md#q-082--fecha-de-valor-en-transferencias-propias).

### Q-083 — Dirección ambigua de XFER en OFX/QFX

- **Fecha:** 05/11/2026. **Estado:** RESUELTA → D-138. El Owner aprobó el signo explícito para XFER y el aviso de fila ambigua.
- **Hallazgo:** tratar todo XFER como débito contradice el sentido de un crédito de transferencia. D-079 y los casos vigentes divergen en montos sin signo.
- **Propuesta:** [validar el signo explícito en XFER y conservar la compatibilidad de tipos inequívocos](../08-architecture/platform-audit/2026-11-05-ag-10-treasury-contract-proposal.md#q-083--dirección-de-transferencias-en-archivos-ofxqfx).

### Q-084 — Anular un origen con un borrador contable en mes cerrado

- **Fecha:** 05/11/2026. **Estado:** RESUELTA → D-135. El Owner aprobó bloquear hasta reabrir el período del asiento.
- **Hallazgo:** la sincronización D-061 cancela el borrador vinculado y hoy omite el bloqueo de D-078 si su fecha GL está en otro mes ya cerrado.
- **Propuesta:** [bloquear la anulación completa hasta reabrir el período del borrador](../08-architecture/platform-audit/2026-11-05-ag-10-treasury-contract-proposal.md#q-084--anular-un-origen-con-un-borrador-contable-en-mes-cerrado).

### Q-085 — Saldo inicial negativo en una cuenta nueva

- **Fecha:** 05/11/2026. **Estado:** RESUELTA → D-136. El Owner aprobó registrar la apertura negativa en el extracto.
- **Hallazgo:** la apertura negativa se permite, pero su registro omite ledger, período y cotización, a diferencia de una apertura positiva.
- **Propuesta:** [conservar el saldo negativo y guardar un egreso de apertura trazable](../08-architecture/platform-audit/2026-11-05-ag-10-treasury-contract-proposal.md#q-085--saldo-inicial-negativo-en-una-cuenta-nueva).

### Q-086 — Contabilidad de IVA e IIBB cuando falta solo la cuenta de IIBB

- **Fecha:** 05/11/2026. **Estado:** RESUELTA → D-139. El Owner aprobó conservar IVA separado y aclarar la documentación.
- **Hallazgo:** el generador y sus pruebas conservan la línea de IVA si falta solo la cuenta IIBB. El fallback de D-112 §7 no distingue este caso.
- **Propuesta:** [documentar el funcionamiento existente y conservar la línea de IVA](../08-architecture/platform-audit/2026-11-05-ag-10-treasury-contract-proposal.md#q-086--asientos-de-facturas-cuando-falta-solo-la-cuenta-de-iibb).

### Q-087 — Permisos del destinatario en reportes programados

- **Fecha:** 05/11/2026. **Estado:** RESUELTA → D-140. El Owner aprobó aplicar permisos por destinatario y conservar el envío manual autorizado.
- **Hallazgo:** excepto en el parte diario D-100, el reporte programado puede distribuir la misma exportación a destinatarios con distinto acceso.
- **Propuesta:** [aplicar el acceso efectivo por destinatario en programados y conservar el envío manual autorizado](../08-architecture/platform-audit/2026-11-05-ag-12-report-delivery-proposal.md).

### Q-088 — Base facturada del margen por presupuesto

- **Fecha:** 05/11/2026. **Estado:** RESUELTA → D-141. El Owner aprobó la base neta por presupuesto.
- **Hallazgo:** la lectura de margen usa costo del presupuesto elegido, total facturado con tributos y vínculo directo con la certificación. Omite ajustes de la factura origen. La documentación de rentabilidad de obra incluye además ventas directas.
- **Propuesta:** [base neta ajustada y alcance por presupuesto explícito](../08-architecture/platform-audit/2026-11-05-ag-12-profitability-basis-proposal.md).

### Q-089 — Moneda de los costos que ponderan gastos generales

- **Fecha:** 05/11/2026. **Estado:** RESUELTA → D-142. El Owner aprobó ponderar con equivalentes comprobables en ARS y bloquear el reparto y cierre si faltan datos.
- **Hallazgo:** el reparto automático del pool en ARS usa costos directos nominales de distinta moneda como si fueran comparables. D-041/D-043 definen la ponderación y el cierre, sin especificar cómo tratar un costo sin equivalencia en ARS.
- **Propuesta:** [ponderar con valores comprobables en ARS y bloquear el cálculo incompleto](../08-architecture/platform-audit/2026-11-05-ag-12-overhead-weight-currency-proposal.md).

### Q-090 — Entregas programadas sin confirmación

- **Fecha:** 05/11/2026. **Estado:** RESUELTA → D-143. El Owner aprobó conservar la evidencia y evitar el reenvío ambiguo.
- **Hallazgo:** un reporte puede ser aceptado por el proveedor y perderse su respuesta o confirmación local. La regla actual de reintento no distingue ese caso del rechazo confirmado.
- **Propuesta:** [preservar la evidencia y excluir los envíos ambiguos del reintento](../08-architecture/platform-audit/2026-11-05-ag-13-email-confirmation-proposal.md).

### Q-091 — Alcance de registros históricos sin empresa comprobable

- **Fecha:** 05/11/2026. **Estado:** RESUELTA → D-144. El Owner aprobó reservar los registros ambiguos a alcance global.
- **Hallazgo:** faltan campos de alcance en registros históricos y algunos eventos de membresía. Un valor vacío puede corresponder a una operación de otra empresa.
- **Propuesta:** [conservar los registros y exigir alcance global donde la empresa no se pueda verificar](../08-architecture/platform-audit/2026-11-05-ag-13-audit-history-scope-proposal.md).

### Q-092 — Recepción posterior a una factura de proveedor editada

- **Fecha:** 05/11/2026. **Estado:** RESUELTA → D-145. El Owner aprobó conservar la edición y avisar.
- **Hallazgo:** al refrescar un borrador automático tras otra recepción, pueden perderse precios y otros datos fiscales ya editados y guardados por Finanzas. D-108 y P-IND-02 no definen la prioridad entre esas ediciones y la sugerencia de nuevas líneas.
- **Propuesta:** [conservar la factura editada y pedir completarla manualmente](../08-architecture/platform-audit/2026-11-05-ag-14-edited-ap-draft-proposal.md).

### Q-093 — Referencia fiscal y duplicados en captura de facturas

**Resolución 30/11/2026: RESUELTA → D-154 / ADR-024.** Contrato A1/A4 aprobado explícitamente; el texto siguiente conserva el planteo histórico.

- **Fecha:** 19/11/2026. **Estado:** ABIERTA; no bloquea el prellenado efímero de ADR-019.
- **Hallazgo:** `SupplierInvoice.number` es el correlativo interno. No hay referencia fiscal externa persistida que permita comprobar un mismo comprobante entre web, correo y WhatsApp. La lectura inicial muestra la referencia y conserva el original, sin poblar campos alternativos ni afirmar deduplicación fiscal.
- **Decisión pendiente:** definir alcance de una clave comercial (empresa, emisor, tipo, punto de venta y número cuando corresponda), comportamiento ante duplicados e históricos incompletos. Alternativas: advertencia revisable con referencia opcional, o unicidad obligatoria para nuevos comprobantes con circuito de excepción. No crear campo ni índice hasta aprobar representación y casos de uso.
- **Seguimiento:** [primer paquete, A2/A4](../PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md).

### Q-094 — Idempotencia durable del alta manual de borrador AP

**Resolución 30/11/2026: RESUELTA → D-154 / ADR-024.** Contrato A1/A4 aprobado explícitamente; el texto siguiente conserva el planteo histórico.

- **Fecha:** 19/11/2026. **Estado:** ABIERTA.
- **Hallazgo:** `registerApExpense` tiene idempotencia pero emite/genera obligación; no reemplaza el alta DRAFT. El primer paquete conserva un ID confirmado frente a fallos de adjunto/refresco y bloquea repetición ante resultado incierto. No garantiza recuperación entre dispositivos ni después de perder una respuesta y cerrar el formulario.
- **Decisión pendiente:** extender el contrato del alta DRAFT con clave de intento validada y un resultado recuperable, definiendo scope, payload distinto con misma clave, concurrencia, retención y reanudación. Puede reutilizar persistencia existente solo después de comprobar su semántica; no se habilita por analogía con gastos emitidos.
- **Alternativa conservada:** revisión del listado antes de repetir una creación incierta; no automatizar reintentos de creación.

### Q-095 — Horarios configurables del digest frente a ejecución diaria

- **Fecha:** 19/11/2026. **Estado:** RESUELTA → D-147 (22/11/2026); se conserva D-114 con la configuración compatible de D-147.
- **Hallazgo:** el cron diario a 10:05 UTC no cubre todas las horas configurables de todos los tenants con su ventana de tres horas. El primer paquete muestra la próxima revisión y advierte incompatibilidad, sin cambiar preferencias ni frecuencia en silencio.
- **Decisión aprobada:** mantener revisión diaria y alinear nuevas elecciones de horario a esa capacidad, sin nuevos servicios. El servidor valida compatibilidad; los valores históricos se conservan con aviso y se corrigen por acción explícita. La campana y las demás categorías no cambian. No se promete puntualidad exacta ni se acredita recepción de correos con una prueba de configuración.

### Q-096 — Primer flujo de audio del bloque 4 / P1c

- **Fecha:** 23/11/2026. **Estado:** RESUELTA → D-148. El Owner eligió «Solicitud de compra (recomendado)».
- **Contexto:** el plan exige elegir un único flujo inicial: audio a solicitud de compra o a parte diario. Continuar el plan no define por sí solo esa elección ni habilita tools WRITE.
- **Decisión aprobada:** solicitud de compra dentro de una obra autenticada, con propuesta efímera editable; el usuario elige la partida y completa datos desconocidos antes de guardar DRAFT mediante el servicio existente. No enviar a Compras, adjudicar ni aprobar automáticamente. D-148 define el alcance; las validaciones y el despliegue se registran por separado en el plan.
- **Alternativas:** comenzar por parte diario, o diferir audio. El parte requiere conservar explícitamente los controles de avance/consumo y aprobación vigentes.
- **Arquitectura:** ADR-020 documenta audio/transcripción efímeros, límites y reutilización del proveedor. Sin nuevas dependencias, persistencia o servicios. El uso del proveedor actual no implica costo nulo de procesamiento; la función queda deshabilitada por defecto hasta su piloto.
- **Seguimiento:** [primer paquete, bloque 4/D y P1c](../PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md).

### Q-097 — Respuesta externa de proveedor por enlace (bloque 5/E2)

- **Fecha:** 23/11/2026. **Estado:** RESUELTA → D-149. El Owner respondió «Sí, aprobar este alcance (recomendado)»: acceso sin cuenta, siete días, revocación, respuesta única con revisión interna y tabla nueva según ADR-021.
- **Evidencia:** las cotizaciones actuales se registran con un usuario interno autorizado y nacen `RECEIVED`. `ServiceContext.actorUserId` es obligatorio. No existe una invitación externa de cotización ni un registro de respuesta pendiente; `VerificationToken` e invitaciones de membresía tienen otro propósito.
- **Opción recomendada:** enlace sin cuenta, específico para una SC y un proveedor, válido siete días desde su creación, revocable y con una sola respuesta definitiva. Compras comparte el enlace manualmente. El proveedor ve empresa/obra identificadas e ítems/cantidades/unidades; responde precios, clasificación D-118, impuestos, moneda, plazo y vigencia. Compras revisa y completa FX antes de incorporar por el alta canónica. La respuesta no adjudica ni crea OC. Sin adjuntos ni IA en este primer corte.
- **Límite explícito:** quien posea el enlace puede usarlo mientras siga vigente; no verifica la identidad personal ni la titularidad de un email. La pantalla de generación debe advertir que se comparta únicamente con el proveedor elegido. Si se requiere identidad verificada, elegir la alternativa con cuenta antes de programar.
- **Persistencia propuesta:** una raíz `ProcurementQuoteInvitation`, con `tenantId` propio, vínculos de empresa/obra/SC/proveedor, hash de token, vencimiento/revocación, snapshot mínimo de lo compartido, una respuesta inmutable validada y vínculo único a la cotización incorporada. Contrato de campos, auditoría, concurrencia y pruebas en [ADR-021 propuesto](../08-architecture/ARCHITECTURE_DECISION_RECORDS.md#adr-021--propuesta-de-respuesta-externa-de-cotizaciones-por-enlace).
- **Alternativas:** (a) enlace limitado y revisión interna, con menor fricción y riesgo de reenvío explícito; (b) acceso con cuenta/identidad verificada, con alta y administración de usuarios externos y diseño adicional; (c) diferir E2 y conservar carga interna/lectura de archivo, avanzando E3.
- **Aprobación solicitada:** opción (a), vencimiento de siete días, respuesta única con revisión interna y la migración aditiva descrita en ADR-021. No contratar servicios, enviar invitaciones reales ni activar el piloto por esta aprobación. Antes de migrar portal, aplicar el procedimiento de producción documentado y verificar el destino.

### Q-098 — Fecha de referencia para cobranzas vencidas en escenarios de caja

- **Fecha:** 27/11/2026. **Estado:** RESUELTA → D-150, por elección explícita del Owner.
- **Alcance autorizado:** comparar la proyección puntual de obra con un atraso hipotético global de las CxC pendientes, sin modificar obligaciones, caja real ni vencimientos guardados. El Owner autorizó continuar las tres entregas propuestas (F4, abastecimiento G1 e índice documental H4).
- **Definición aprobada:** «Desde hoy para las vencidas; desde el vencimiento para las futuras (recomendado)». El escenario desplaza cada cobranza pendiente desde el mayor entre hoy y su vencimiento, con el mismo número de días corridos. La proyección elegida debe ser hoy o futura para comparar ese escenario; la consulta base conserva su alcance existente.
- **Límite:** sin probabilidades, cambios de importes/FX, nuevas tablas ni mutaciones financieras. La elección no autoriza corregir vencimientos reales ni ejecutar cobranzas.
- **Seguimiento:** [plan, cierre seleccionado](../PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md#25-cierre-seleccionado--27112026).

### Q-099 — Identidad y alcance del canal oficial de WhatsApp

- **Fecha:** 28/11/2026. **Estado:** RESUELTA → D-151 el 29/11/2026. Owner: «sí apruebo el contrato, continúa; el número de WhatsApp lo tendré pronto». Se aprueba íntegramente ADR-022 y su contrato, no solo la elección del proveedor. El texto siguiente conserva el planteo histórico; ya no exige otra aprobación del mismo diseño.
- **Continuación 29/11:** el Owner autorizó avanzar con el siguiente paso sugerido después de A2. Se preparó la opción recomendada de número propio por Company en [ADR-022/contrato](../08-architecture/WHATSAPP_DELIVERY_CONTRACT.md), incluyendo persistencia, consentimiento/baja, permisos y tratamiento de incertidumbre. Se solicita aprobar ese contrato concreto antes de nuevas tablas y permisos; la orden de continuar no se registra como aprobación de campos que todavía no se habían presentado.
- **Base comprobada:** B1 genera PDF/mensaje y usa el share nativo del dispositivo. No existen conector oficial, recepción de webhooks ni registro operativo de mensajes de WhatsApp.
- **Decisión inmediata consultada:** número propio por empresa (recomendado para identidad y separación) o un número general de Bloqer. La recomendación no se considera aprobación mientras no haya respuesta. Precisar también si «empresa» corresponde a `Company` dentro del tenant o si varios emisores legales compartirán identidad antes del ADR.
- **Alternativas:** (1) identidad/número por empresa, con conexión y gestión por sus administradores; (2) número de plataforma, con identificación explícita de cada empresa y reglas de enrutamiento/replies; (3) conservar el envío manual mientras se habilita el canal oficial. Ninguna opción autoriza enviar a contactos reales sin el alcance operativo correspondiente.
- **Diseño que sigue a la elección:** acceso del administrador a Meta o partner, titularidad, destinos y consentimiento, plantillas, baja, quién asume costos, límites de uso y tratamiento de respuestas. Comparar Cloud API directa con partner oficial antes de contratar o agregar dependencias; no fijar precios ni onboarding como ya disponibles.
- **Límite de negocio propuesto:** mensaje entregado/leído no confirma una OC, no aprueba una compra ni acredita recepción física. B3 notifica y abre una ruta autenticada; B4 conserva la respuesta externa para revisión interna.
- **Seguimiento:** [plan integral, B/C/J](../PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md#cierre-integral) y P-COMMS-01. La pregunta no bloquea la auditoría ni las tareas independientes del plan.

### Q-100 — Persistencia y revisión de respuestas WhatsApp B4

- **Fecha:** 29/11/2026. **Estado:** RESUELTA → D-152, 30/11/2026. El Owner indicó completar B4 después de recibir la propuesta y aclaró que aún no dispone del número; se aprueba el contrato presentado y su migración aditiva, manteniendo el canal sin activar. Los permisos de desarrollo y publicación continúan vigentes.
- **Propuesta completa:** [WHATSAPP_INBOUND_CONTRACT.md](../08-architecture/WHATSAPP_INBOUND_CONTRACT.md). Una raíz con tenant/empresa, mensaje y remitente, vínculo opcional a entrega, revisión interna y evidencia de baja. Texto/botones/listas; otros medios solo metadatos. Asociación por cita verificada o selección interna; `BAJA`/`STOP` exactos sobre consentimientos anteriores al mensaje; nunca alterar una OC desde WhatsApp.
- **Decisión:** implementar el contrato aprobado: persistencia, bandeja, vínculo/revisión y baja automática. Probar con SQL y transporte aislados; conexión/piloto externo pendientes del número. No volver a solicitar esta aprobación.

## Cómo se resuelve una pregunta


1. Discusión con Owner / equipo.
2. Decisión tomada → se mueve a [`DECISION_LOG.md`](./DECISION_LOG.md) con ID `D-NNN`.
3. Acá se marca `RESUELTA → D-NNN`.
4. Se actualiza el documento bloqueado.


### Aprobación de cierre de saldo — 30/11/2026

D-155 acepta íntegramente ADR-025 y el contrato de cierre/reapertura de OC, incluidas fórmulas y UX/UI. Q-076 y P-AG06-01 tienen su decisión resuelta; la implementación y validación completa siguen pendientes de publicación. No se vuelve a pedir aprobación del alcance.


### Q-101 — Cuota de IA compartida entre instancias

- **Fecha:** 01/12/2026. **Estado:** RESUELTA → D-156 / ADR-026 aceptado. El Owner aprobó íntegramente el contrato. El planteo siguiente conserva el historial de la decisión.
- **Propuesta concreta:** [AI_SHARED_QUOTA_CONTRACT.md](../08-architecture/AI_SHARED_QUOTA_CONTRACT.md). Neon existente, dos contadores con tenant obligatorio, límites actuales 20/minuto por usuario y 200/hora por tenant; admisión atómica sin devolución, 503 sin llamar al proveedor cuando el contador falla. Alternativa manual conservada.
- **Decisión requerida:** aprobar persistencia y política ante fallos. Los nuevos intentos explícitos consumen otra unidad; un fallo después de admitir puede consumir cupo sin devolver resultado. Sin presupuesto monetario, nuevo proveedor ni activación de funciones apagadas.
- **Alcance revisable:** ventanas, seis canales, validación previa, concurrencia, incertidumbre de commit, migración, UX y pruebas detallados en el contrato. No se presenta como implementado.

### Q-102 — Evidencia de cierre de una observación de obra (G4)

El Owner pidió registrar una observación, asignar un responsable y mostrarle la evidencia al jefe al cerrar. La ficha pertenece a una obra y conserva descripción, responsable, autor y fecha de registro, evidencia y autor y fecha de cierre. El responsable debe tener acceso vigente a la obra. El capataz o el jefe registra y asigna, el responsable aporta la resolución y el jefe la revisa al cerrar.

Resuelta el 03/12/2026 en D-161. El Owner exigió una foto o un PDF para cerrar y dejó la nota opcional. [Plan §66](../PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md#observaciones-de-obra)

### Q-103 — Correspondencia entre partidas internas y planilla del comitente

**Resuelta para la base contractual del piloto · 28/12/2026 · [D-168](./DECISION_LOG.md#d-168--certificación-contra-la-oferta-adjudicada).** El Owner confirmó que pueden cambiar tareas, precios y ponderaciones. Aprobó separar las partidas de la oferta adjudicada y conservar el presupuesto de obra para operar. Una sola fuente certificable por alcance, con correspondencias opcionales y continuidad de saldos.

El Owner indicó aplicar el porcentaje económico del período al importe adjudicado de la partida. Las diferencias se muestran sin distribuir residuos. Se mantienen D-003, D-116 y D-119. Ver [implementación y criterios del piloto](../08-architecture/CLIENT_CERTIFICATION_BASIS_PROPOSAL.md).

**Pendiente de ejemplos aceptados y criterio del Owner**

- ¿Qué liquidación de acopio, descuentos e impuestos aplica frente al avance ordinario? Contrastar dos períodos consecutivos aceptados según la [prueba propuesta en la auditoría](../08-architecture/platform-audit/2026-12-15-ag-06-flujos-obra-lebane.md#cierro-el-mes-y-tengo-que-presentar-el-certificado). El fondo de reparo sigue en Q-023.
- ¿Cómo reconocer los antecedentes de Oficina sin duplicar documentos, caja ni ingresos? ¿Qué fechas y supuestos usar para proyectar montos todavía sin factura? ¿Cómo reexpresar una partida ya medida si una adenda cambia sus unidades o su cómputo?

El piloto conserva el historial y no altera cobros previos. Las respuestas pendientes requieren validación antes de registrar esos casos.

### Q-104 — Vinculación de WhatsApp para el asistente de Bloqer

**Resuelta para implementación local · 16/12/2026 · [D-165](./DECISION_LOG.md#d-165--vinculación-personal-de-whatsapp-por-empresa).** El Owner aprobó las dos tablas y la intervención de otro administrador o propietario de la empresa para cada alta y cambio. No se permite autoaprobación. El bloqueo inmediato cancela pedidos y revoca el acceso del número anterior. Sin un segundo aprobador, la vinculación queda sin habilitar y la web sigue disponible.

El [diseño](../08-architecture/WHATSAPP_USER_LINK_PROPOSAL.md) distingue identificación de consentimiento. No se aprobó modificar automáticamente los avisos comerciales D-151 al cambiar el número. El administrador revisa por separado los consentimientos y las bajas. La activación del proveedor, los envíos reales y cualquier despliegue quedan fuera de la entrega local.

### Q-105 — Facturas de proveedor recibidas por WhatsApp

**Resuelta · 16/12/2026 · [D-166](./DECISION_LOG.md#d-166--facturas-por-whatsapp-con-confirmación-web).** El paso 4 requiere revisión manual y confirmación en la web. El vínculo personal de D-165 identifica al remitente y la empresa. La obra aún no se conoce. Una entrada de la bandeja de proveedores de D-152 podría exponer contenido privado y un ingreso de D-154 sin obra sería ya un gasto de empresa.

El Owner autorizó una sola raíz adicional, `WhatsAppInvoiceReceipt`, con organización, empresa, conexión, vínculo activo y titular, ID externo único por conexión, huella, tipo y tamaño del archivo, custodia privada y referencia posterior al ingreso. No se infiere el destino de un mensaje. La web vuelve a verificar identidad, permisos y obra antes de la revisión y el alta de un borrador. El evento repetido recupera el mismo ingreso. El Owner confirma el bloqueo de duplicados exactos por empresa y obra en este canal, conservando el comportamiento de los demás flujos. Migración autorizada únicamente sobre la base local de pruebas. Sin cambios en la política financiera de emisión y pago.

### Q-106 — Detalle del aviso de pago para Compras

**Resuelta por el Owner · 17/12/2026.** En [T32](../08-architecture/platform-audit/2026-12-17-ag-06-auditoria-final-compras-ia.md#43-avisos-originales-y-coherencia-entre-pantallas) se pidió precisar el alcance del aviso incluso cuando Compras no puede abrir una cuenta de oficina. El aviso debe mostrar el detalle comercial tradicional, incluido el importe pagado, el proveedor, los ítems y sus cantidades e importes. El nombre de la cuenta de Tesorería queda fuera de ese detalle. Se mantienen los permisos de caja y de consulta del comprobante. Ver [D-167](./DECISION_LOG.md#d-167--detalle-comercial-del-pago-para-compras).
