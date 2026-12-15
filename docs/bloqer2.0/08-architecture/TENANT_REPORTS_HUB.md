# Hub de reportes de empresa (`/reportes`) — [D-098]

## Objetivo

Centralizar la reportería **multi-obra** a nivel tenant, separado del hub de obra (`/proyectos/[id]/reportes`). Evita “28 mil reportes”: 8 cards canónicos, 4 de ellos con servicio dedicado y 4 deep-links a pantallas operativas existentes.

## Secciones (UI)

- **Financieros:** rentabilidad multi-obra, aging CxC/CxP, flujo de caja, GG por proyecto.
- **Operativos:** portafolio de proyectos, compras multi-obra, inventario.

El hub de obra (`/proyectos/[id]/reportes`) usa las mismas secciones: financieros (caja, cobros, pagos, margen) y operativos (EDT, compras, materiales, subcontratos, certificaciones).

## Cards

| Card | Ruta | Fuente |
|------|------|--------|
| Portafolio de proyectos | `/reportes/portafolio` | `getProjectPortfolioReport` → `getProjectCostControl` por obra |
| Rentabilidad multi-obra | `/reportes/rentabilidad-multi-obra` | `getPortfolioProfitabilityReport` |
| Aging CxC | `/finanzas/cuentas-por-cobrar` | operativo (link) |
| Aging CxP | `/finanzas/cuentas-por-pagar` | operativo (link) |
| Flujo de caja | `/tesoreria/flujo-caja` | operativo (link) |
| Inventario | `/inventario` | operativo (link) |
| GG por proyecto | `/reportes/gastos-generales-por-proyecto` | `getOverheadByProjectReport` (`ProjectOverheadAllocation`) |
| Compras multi-obra | `/reportes/compras-multi-obra` | `getMultiProjectProcurementReport` suma el neto vigente de cada línea por proveedor y moneda. Con [cierre activo](./PURCHASE_ORDER_PARTIAL_CLOSE_CONTRACT.md) usa el subtotal retenido y excluye la OC de abiertas antes del límite de 200. Al reabrir vuelve a usar `lineSubtotal`. |

## Nav

**Empresa → Reportes** aparece cuando al menos una tarjeta del catálogo está disponible. Portafolio requiere lectura de proyectos y los módulos Proyectos y Presupuestos activos. Compras multi-obra exige el módulo Compras y lectura de compras u órdenes de compra. Los aging de CxC y CxP aplican el permiso corporativo de cada cuenta. Flujo de caja, inventario, gastos generales y rentabilidad conservan las condiciones de sus pantallas.

Dentro de una obra, **Documentación y reportes → Reportes** reúne las tarjetas disponibles para esa obra. Los aging de CxC y CxP y los reportes de compras se pueden abrir con sus módulos activos aunque Presupuestos esté desactivado. El análisis completo de costos de las compras requiere también Proyectos y Presupuestos.

## Exports / programados

- CSV / Excel / PDF: `/api/reports/portafolio.csv`, `rentabilidad-multi-obra.csv`, `gastos-generales-por-proyecto.csv`, `compras-multi-obra.csv` (`?format=csv|xlsx|pdf`).
- Keys programadas: `TENANT_PROJECT_PORTFOLIO`, `TENANT_MULTI_PROJECT_RENTABILITY`, `TENANT_OVERHEAD_BY_PROJECT`, `TENANT_MULTI_PROJECT_PROCUREMENT` (PDF y CSV).

## Relación con obra

Drill típico: Portafolio → `/proyectos/[id]/control-costos`; Rentabilidad multi → `/reportes/rentabilidad` de la obra; Compras multi → Análisis de compras de la obra.

## Referencias

- [D-098] `00-product/DECISION_LOG.md`
- `06-reports/REPORT_CATALOG.md` (sección hub empresa)
- `GUIA_OPERATIVA_BLOQER_V2.md` §1.2 · §13.2
