# Compras (Procurement) — visión general

> Ver [D-006](../00-product/DECISION_LOG.md#d-006--compras-impacto-al-confirmar-oc-o-al-cargarse-si-no-hay-oc), [D-020](../00-product/DECISION_LOG.md#d-020--oc-recepción-y-factura-como-entidades-separadas), [D-044](../00-product/DECISION_LOG.md#d-044--solicitud-de-compra-cotizaciones-y-flujo-de-oc), [D-050](../00-product/DECISION_LOG.md#d-050--procedimientos-de-oc-wbs-obligatorio-cotizaciones-comparables-notificaciones-y-rechazo).

## 1. Objetivo
Orquestar el **ciclo de compra** desde necesidad hasta pago: **solicitud (opcional según umbral) → cotizaciones → OC → aprobación → confirmación al proveedor → recepción → factura → pago**, con imputación a WBS y control de desvío presupuestario.

## 2. Usuarios y roles que lo usan
- **PROCUREMENT**, **PM** (y capataz vía `PURCHASE_REQUESTS`), **WAREHOUSE**, **FINANCE**, **ADMIN**, **OWNER**.

## 3. Problema que resuelve
Compras informales sin vínculo a partida de obra distorsionan presupuesto vs real, stock y caja comprometida.

## 4. Datos que consume (inputs)
- **Project**, **Supplier** (Contact rol SUPPLIER), **Product** (opcional), **WBS ITEM** obligatorio en líneas de proyecto ([BR-PUR-007]).
- Política por empresa: `CompanyProcurementSettings` (umbrales, cotizaciones mínimas, auto-aprobación, varianza).

## 5. Datos que produce (outputs)
- `PurchaseRequest`, `ProcurementQuote`, `PurchaseOrder`, `Receipt`, factura de proveedor / Payable.
- **Compromiso** (`committed_amount`) al **confirmar** OC ([D-006]); **devengado** al facturar; anti doble conteo ([BR-PUR-003], [BR-COS-002]).
- Movimientos de inventario cuando la recepción es de bien inventariable.

## 6. Entidades principales
- **PurchaseRequest**, **ProcurementQuote**, **PurchaseOrder**, **Receipt**, **PurchaseInvoice** / `SupplierInvoice`, líneas asociadas.
- Detalle: [`PURCHASE_REQUESTS.md`](./PURCHASE_REQUESTS.md), [`PURCHASE_ORDERS_AND_RECEIPTS.md`](./PURCHASE_ORDERS_AND_RECEIPTS.md).

## 7. Estados y transiciones
Ver [`STATE_MACHINES.md`](../01-domain/STATE_MACHINES.md) §7 (PurchaseOrder), §7b (PurchaseRequest) y Receipt.

**Resumen OC:** `DRAFT` → `SUBMITTED` → `APPROVED` → `CONFIRMED` → `PARTIALLY_RECEIVED` / `RECEIVED` | `CANCELLED`.  
Desde `SUBMITTED` se puede **devolver a `DRAFT`** con motivo ([BR-PUR-016]).  
**Aprobar ≠ listo:** el costo se compromete en `CONFIRMED`.

## 8. Acciones disponibles
- Crear **solicitud de compra** (camino formal con cotizaciones) o **OC directa** (si política/umbral lo permiten).
- Cargar y comparar cotizaciones (precio + plazo).
- Enviar / aprobar / rechazar-devolver / confirmar OC.
- Registrar recepciones parciales; facturar y pagar. OWNER/ADMIN pueden cerrar todo el saldo pendiente y reabrirlo con revisión, motivo y controles de aprobación ([BR-PUR-013], D-155 / ADR-025).

## 9. Pantallas y vistas necesarias
- El [tablero](../../../apps/web/features/procurement/components/procurement-dashboard.tsx) reúne acciones de solicitud, orden, recepción y factura según permisos, empresa y estado de la obra. Conserva los ocho indicadores y reúne los enlaces secundarios en **Consultas y reportes**. Con varios borradores de factura se elige el comprobante por código. La bandeja abre la OC sin seleccionar una factura arbitraria.
- `/proyectos/[id]/solicitudes-compra` — SC y cotizaciones.
- `/proyectos/[id]/ordenes-compra` — workflow submit / approve / reject / confirm.
- Comparativa de cotizaciones (precio, plazo, ref. presupuesto).
- Bandeja de OCs pendientes de aprobación / recepción / factura.
- Vista compras del proyecto y desvío vs presupuesto.

## 10. Reglas de negocio
- [BR-COS-001], [BR-COS-002], [BR-PUR-001]–[BR-PUR-016], [BR-APR-004], [BR-APR-005].
- WBS obligatorio; GG de obra vía partida WBS ([D-050]).
- Umbral SC ([BR-PUR-008]); tiers de varianza ([BR-PUR-009]).

## 11. Validaciones
- Proveedor con rol SUPPLIER activo.
- Líneas con WBS del proyecto y presupuesto aprobado/cerrado.
- Períodos: D-078 aplica el cierre al movimiento de tesorería y al asiento contable; el bloqueo transversal de documentos operativos está diferido ([BR-PUR-014]).
- Empresa/obra y padres de todas las referencias se comprueban antes de leer u operar; una obra compartida no habilita documentos de otra empresa.
- La compra conserva su moneda y FX; referencia y saldo requieren moneda comparable, con aviso y justificación cuando corresponda (D-125).
- Cotizaciones mínimas y vigencia antes de seleccionar ([BR-PUR-010]).

## 12. Fórmulas relacionadas
- Costo real vs presupuesto: [`../04-formulas/COST_FORMULAS.md`](../04-formulas/COST_FORMULAS.md).

## 13. Casos borde
- Compra de emergencia sobre umbral: OWNER/ADMIN + motivo + `allowEmergencyDirectPo`.
- Servicio sin stock: recepción confirma ejecución sin movimiento de inventario.
- Factura sin OC (directa): impacto al cargar factura ([D-006]); gate por umbral ([BR-APR-005]).
- Multi-moneda: FX manual ([D-008]).

## 14. Reportes relacionados
- Gastos por proveedor, desviaciones OC vs presupuesto, OC pendientes de recepción, matching 3 vías.

## 15. Relación con otros módulos
- **Inventario**, **AP/Pagos**, **Presupuesto / WBS**, **Directorio**, **Notificaciones**.

## 16. Permisos
- Solicitudes: `PURCHASE_REQUESTS` (PM/capataz EDIT).
- Cotizaciones / OC: `PURCHASE_ORDERS` / PROCUREMENT.
- Aprobación OC: `APPROVE PURCHASE_ORDERS` (alto nivel: OWNER/ADMIN).
- Pagos: FINANCE.

## 17. Eventos disparados / consumidos
- `purchase_request.*`, `procurement_quote.*`, `purchase_order.*`, `receipt.*`, `purchase_invoice.*` ([`EVENTS_AND_AUTOMATIONS.md`](../01-domain/EVENTS_AND_AUTOMATIONS.md)).
- Notificaciones in-app + email + SLA ([BR-PUR-015], [D-050]).

## 18. Fase de implementación
**Fase 1, núcleo implementado.** Inventario AG-06: WBS obligatorio, plazo de cotización, baseline de OC directa, devolución con motivo, saldo, notificaciones in-app/email y SLA existen en servicios y pantallas. El cierre formal BR-PUR-013 solicitado por D-128 fue especificado, aprobado e implementado en D-155 / ADR-025 (PR #55); conserva la OC original y las obligaciones, reduce el compromiso desistido y exige reapertura antes de recibir o anular una recepción confirmada. Los proveedores externos no se ejecutan en la auditoría aislada. D-125/D-126 corrigen moneda e historial; D-127 completa el correlativo de recepciones nuevas conservando los históricos. La evidencia histórica de AG-06 y el estado de publicación del plan se distinguen del piloto operativo pendiente.

## Hallazgo — 01/12/2026: cierre de OC ya publicado

§8 y §18 seguían describiendo BR-PUR-013 como inexistente, en contradicción con D-155 y la sección de cierre de este módulo. Se actualiza su disponibilidad sin cambiar fórmulas, estados ni permisos.

## Hallazgo — AG-06: pendientes históricos y alcance de períodos

La lista anterior de gaps provenía de la alineación documental D-050 y no reflejaba la implementación actual. Se sustituyó por un inventario comprobable. La precondición genérica de período abierto contradecía el alcance posterior D-078; se conserva ese alcance documentado, sin introducir un bloqueo operativo nuevo.

## 19. Preguntas abiertas
- _Ninguna bloqueante para el procedimiento canónico._ Detalle de implementación de SLA (horas exactas) configurable en settings.

### Cierre de saldo aprobado (D-155 / ADR-025)

Cerrar todo el remanente sin alterar original, recepciones, stock ni obligaciones. Reapertura auditada previa a entregas/reversas. No libera adjudicaciones SC. Modelo, permisos, validaciones, eventos y UX/UI: [contrato](../08-architecture/PURCHASE_ORDER_PARTIAL_CLOSE_CONTRACT.md); importes y exposición: [fórmulas](../04-formulas/PURCHASE_ORDER_CLOSURE_FORMULAS.md). La condición «Saldo cerrado» es independiente del estado físico y financiero.
