# Implementation roadmap — Bloqer 2.0

> Plan técnico por fases para construir el producto **desde cero** con Claude Code / Cursor.  
> Alineado a la filosofía de producto: **producto completo por bloques ordenados** ([`../00-product/PRODUCT_SCOPE.md`](../00-product/PRODUCT_SCOPE.md) §1–2), sin “MVP recortado” comercial — el orden es **de implementación**, no de venta.

## Decisión

Implementar en **6 fases numeradas 0–5**: setup → fundación → operaciones núcleo → finanzas/tesorería → compras/inventario/reportes → endurecimiento y deploy maduro.

## Qué construir primero (recomendación)

**Empezar por Phase 0**, inmediatamente seguida de **Phase 1**. Sin tenant + auth + DB scoped + layout, cada módulo posterior duplica riesgo de refactor y fugas de datos.

**Dentro del trabajo paralelo posible:** tras Phase 1, priorizar **Directory → Projects → Budgets** antes que certificaciones completas, porque las certificaciones dependen de presupuesto aprobado/cerrado y WBS ([`../01-domain/ENTITY_RELATIONSHIPS.md`](../01-domain/ENTITY_RELATIONSHIPS.md)).

## Visión por fase

| Fase | Documento | Enfoque |
|---|---|---|
| 0 | [`PHASE_0_PROJECT_SETUP.md`](./PHASE_0_PROJECT_SETUP.md) | Repo, tooling, carpetas, env, docs enlazados |
| 1 | [`PHASE_1_FOUNDATION.md`](./PHASE_1_FOUNDATION.md) | Auth, tenancy, usuarios, permisos, auditoría, DB base, shell UI |
| 2 | [`PHASE_2_CORE_OPERATIONS.md`](./PHASE_2_CORE_OPERATIONS.md) | Directorio, proyectos, presupuestos, contratos, certificaciones, documentos |
| 3 | [`PHASE_3_FINANCE_TREASURY.md`](./PHASE_3_FINANCE_TREASURY.md) | Cuentas, ledger, AR/AP, cobranzas/pagos, transferencias, cashflow, cierre |
| 4 | [`PHASE_4_REPORTING.md`](./PHASE_4_REPORTING.md) | Compras, inventario, warehouse, reportes y dashboards |
| 5 | [`PHASE_5_HARDENING.md`](./PHASE_5_HARDENING.md) | Tests, performance, observabilidad, endurecimiento deploy |

## Alcance MVP técnico

Ver [`MVP_TECHNICAL_SCOPE.md`](./MVP_TECHNICAL_SCOPE.md): define **qué debe estar cerrado** antes del primer uso interno/piloto, sin contradecir el scope funcional Fase 1 del producto.

## Próximo backlog de bases (post corte Phase 1 Q-001 / Q-030)

**Prioridad operativa vigente.** El piloto de correo de I1 queda limitado a demo. Para la operación semanal de INDARI se recomienda el recorrido Gantt → parte aprobado → reporte de avance al mismo corte. Los disparadores para retomar portal, garantías y otras integraciones están en [el último corte del plan de automatización](../PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md#integraciones-y-prioridades).

**Continuidad D2/J2, 30/11/2026:** grabación directa de relatos con captura local compartida con D1, transcripción explícita y cancelación segura; filtros de Directorio por email/teléfono ausentes con edición habitual y alcance vigente. Sin schema ni dependencias nuevas. Guía, Help e índice acompañan el código; evidencia de pruebas y publicación en el PR de la entrega. Ver [§37 del plan](../PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md#audio-directorio). Las propuestas de recuperación de email y documentos por lote siguen pendientes; no se declaran cerrados los restantes A–J.

**Continuidad A3/E4 y D2, 30/11/2026:** remito a recepción DRAFT y texto/audio/foto a encabezado de parte DRAFT implementados con revisión humana, permisos y evidencia sobre los servicios existentes; guardas separadas y desactivadas por defecto. Correcciones de recuperación de adjuntos/cantidades y persistencia de aceptación de email incluidas. Ver [§36 del plan](../PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md#36-remitos-partes-asistidos-y-confirmación-de-email--30112026) y PR de la entrega para validación efectiva. P-EMAIL-06 tiene contrato concreto propuesto; las decisiones de lote/dedupe/cupos, finanzas, offline, contratos/portal e integraciones conservan sus pendientes.

**Continuidad B4 y C1/C3, 30/11/2026:** D-152/ADR-023 aprobados. Recepción firmada, dedupe, asociación con envío comprobado, bandeja/revisión y baja exacta BAJA/STOP implementadas; canal desactivado mientras el Owner no tenga número. Los avisos de aprobación de OC consultan estado y permisos actuales, conservando su historial. Evidencia de pruebas/publicación y siguiente A3/E4 (remito a recepción DRAFT) y D2 (parte asistido) en [§35 del plan](../PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md#whatsapp-b4). El piloto externo y las decisiones pendientes de los restantes A–J siguen separados del desarrollo.

**Continuidad B3, 29/11/2026:** B2 publicado en `main 00f6fab`, despliegue confirmado. B3 incorpora el aviso explícito de aprobación de OC con destinatario opt-in, política vigente, enlace autenticado y seguimiento, sin cron nuevo. Estado y continuidad en [§33 del plan](../PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md#whatsapp-b3). No declarar automatización periódica ni otros tipos de aprobación implementados por este corte. Siguiente: piloto cuando estén los activos Meta y B4 (respuestas/baja); restantes A–J conservan §28/§33.

**Continuidad B2, 29/11/2026:** contrato D-151/ADR-022 aprobado; base durable publicada en main 8e0a52f. El envío individual de OC incorpora plantilla verificada, PDF privado, revisión explícita y seguimiento desde la ficha. Estado de validación/publicación y siguiente B3 en [§32 del plan](../PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md#whatsapp-b2). B3, B4, activación/piloto real y resto A–J siguen pendientes; las notas del 28/11 son el corte histórico anterior.

**Plan integral de automatización, 28/11/2026:** [§28 del plan A–J](../PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md#cierre-integral) sustituye como continuidad al cierre acotado F4/G1/H4/E2. Se contrastaron `main 7cd5140`, los 2.919 archivos de su snapshot y las diferencias locales; no se identificó funcionalidad inédita pendiente de publicar en ese alcance. Siguen por desarrollar WhatsApp oficial, ingreso por lote/dedupe/remitos, ampliaciones de audio y obra, contratos/portal e integraciones. Próximo lote: B2/B3 con base C4/J1; Q-099 y P-COMMS-01 delimitan las decisiones previas. Los pilotos existentes se ejecutan en paralelo cuando sus dependencias estén disponibles; no vuelven a ocultar el backlog de desarrollo. Este es un plan, no aprobación de nuevos modelos, reglas financieras o servicios.

**Automatización, 19/11/2026:** [Plan del primer paquete](../PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md): condiciones previas a canales (P0), factura de proveedor revisable y OC individual compartible (P1a), con matriz de 40 oportunidades y registro de validación. El plan distingue alcance autorizado, implementación comprobada y despliegue; sus lotes no reemplazan las fases generales 0–5 ni el [roadmap de Bloqer AI](../BLOQER_AI_ROADMAP.md).

**Cierre competitivo, 27/11/2026:** el [seguimiento consolidado](../PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md#12-seguimiento-de-los-diez-bloques--27112026) conserva las 40 oportunidades y separa implementación, publicación y pilotos. El Owner seleccionó tres entregas de cierre: escenario de cobranzas F4 (Q-098/D-150), abastecimiento de cronograma G1 e índice documental H4. Alcance y evidencia en [§25 del plan](../PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md#25-cierre-seleccionado--27112026); las restantes oportunidades y los diferidos no se declaran completos por esta selección.

Intervención específica posterior: [Plan de mejoras INDARI / Casa Hogar — 21/10/2026](./INDARI_CASA_HOGAR_IMPROVEMENT_PLAN.md). Define correcciones de compras/AP, controles de integridad y decisiones pendientes; sus fases no sustituyen las fases generales 0–5 de este roadmap.

Preparación ejecutada: [Resultados de fase 0 INDARI](./INDARI_CASA_HOGAR_PHASE_0.md). Schema comparado sin diferencias en los objetos revisados; fixtures aislados y 67 pruebas unitarias aprobadas. Integración 3/4: timeout de adjudicación pendiente (P-IND-04), más confirmación del alias del portal antes de publicar.

Fase 1 INDARI preparada en código el 21/10/2026: selección parcial escritorio/celular, desglose de importes y mensajes de justificación/procedencia. 76 pruebas aprobadas, tipos/lint correctos y ayuda/guía/knowledge alineados. **Sin deploy**; P-IND-03/P-IND-04 y validación integral siguen pendientes por indicación del usuario. Ver §11 del plan.

**Actualización INDARI 21/10/2026:** los pendientes técnicos P-IND-02/P-IND-04 se corrigieron y probaron en DB aislada antes de fase 2 (commit `399128cf`). Fase 2 agrega integridad de vínculos AP, aislamiento empresa/obra y avisos de cantidades sin vínculo; estado vigente y resultados en §12/13 del plan. Las referencias anteriores a pendientes de fase 0/1 son historial. P-IND-03 (publicación/smoke UI) sigue abierto.

**Fase 3 INDARI:** Q-064 resuelta por Owner en D-118: clasificación Cotizado/No cotizado/Bonificado, campo opcional sin backfill y conservación de procesados. Implementación y validación en §15 del plan. Q-061/062/063 siguen pendientes de definición; no se amplía facturación multi-OC ni cuenta puente por esta decisión.

**Entrega INDARI 22/10/2026:** fases 1/2 y B08 de fase 3 publicadas en producción mediante PR #1, SHA `1d07699a`; revisión de fase 4 incluida. Migración D-118 aplicada y preservación de las 191 líneas existentes comprobada. Login y consola verificados; smoke de compras/AP pendiente de cuenta operativa. Preview diferido por Owner. Estado vigente y límites en §17 del plan; las referencias previas a falta de publicación son históricas.

**2026-05-14:** corte documentado — [D-036](../00-product/DECISION_LOG.md) (membresía única), [D-037](../00-product/DECISION_LOG.md) (ingreso corporativo sin obra vía GL+tesorería), [ADR-Phase1-06](./ARCHITECTURE_DECISION_RECORDS.md), [ADR-Phase1-07](./ARCHITECTURE_DECISION_RECORDS.md).

Orden sugerido **antes** de invertir fuerte en UX de cronograma/WBS ([Q-003](../00-product/OPEN_QUESTIONS.md), [Q-004](../00-product/OPEN_QUESTIONS.md)):

1. **Q-001 variante 0B** (misma persona, dos `Company` activas): solo si negocio lo exige — ADR + migración + selector de contexto; hasta entonces [D-036](../00-product/DECISION_LOG.md).
2. **Q-030 opción (1) AR nullable:** **cerrada** con [D-051](../00-product/DECISION_LOG.md) / ADR-015 (opción 3 descartada). Phase 1 opción (2) GL+tesorería sigue válida para ingresos sin CxC — [`Q030_CORPORATE_INCOME_CHECKLIST.md`](./Q030_CORPORATE_INCOME_CHECKLIST.md).
3. **Q-007** conciliación bancaria / extractos (tesorería “ERP completo”) — ver [`PENDING_ARCHITECTURE_ITEMS.md`](./PENDING_ARCHITECTURE_ITEMS.md) P-TRZ-05 / P-ERD-06.
4. **Phase 4** ([`PHASE_4_REPORTING.md`](./PHASE_4_REPORTING.md)): compras, inventario, reportes operativos.
5. **Phase 5** endurecimiento: tests de invariantes financieros, observabilidad, performance.

## Riesgos globales

Ver [`RISK_REGISTER.md`](./RISK_REGISTER.md). Deploy operativo: [`DEPLOYMENT_PLAN.md`](./DEPLOYMENT_PLAN.md).

## Documentos de referencia obligatorios por cualquier fase

- [`SERVICE_LAYER.md`](./SERVICE_LAYER.md), [`MULTITENANCY_ARCHITECTURE.md`](./MULTITENANCY_ARCHITECTURE.md), [`TECHNICAL_ERD.md`](./TECHNICAL_ERD.md)  
- [`AGENT_GUARDRAILS.md`](./AGENT_GUARDRAILS.md), [`AI_DEVELOPMENT_WORKFLOW.md`](./AI_DEVELOPMENT_WORKFLOW.md)  
- [`PENDING_ARCHITECTURE_ITEMS.md`](./PENDING_ARCHITECTURE_ITEMS.md) — cerrar ítems bloqueantes antes de schema definitivo.

## Qué NO hacer en ninguna fase

- Implementar **sin** leer el módulo funcional correspondiente en `docs/bloqer2.0/`.  
- Violar [`DECISION_LOG.md`](../00-product/DECISION_LOG.md).  
- Adelantar **microservicios**, segundo datastore operativo, o reglas financieras solo en frontend.
