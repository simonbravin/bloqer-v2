# Reportes — marco general

## 1. Objetivo
Definir el **marco transversal** de reporting en Bloqer: filtros estándar (fecha, proyecto, moneda), exportaciones XLSX/PDF, paquetes por audiencia (operativo vs financiero), y **query builder** ([`PRODUCT_SCOPE.md`](../00-product/PRODUCT_SCOPE.md)).

### Certificado por facturar

La lectura de empresa y obra reutiliza el pendiente comercial de certificaciones aprobadas con importe positivo a dos decimales y sin factura emitida. Un total cero conserva el avance registrado y queda fuera de los pendientes y alertas de facturación. En la comparación contra presupuesto se cuenta toda partida con saldo por certificar desde un centavo, tanto en la modalidad oficial como en la cotización de Bloqer. Incluye el borrador de factura con enlace para retomarlo. Se computa el importe contractual de cada certificado una sola vez en su moneda. La lectura es actual, independiente del horizonte de caja y de la fecha de proyección. Las notas de crédito y los cobros de una factura emitida no vuelven a habilitar el certificado. Si la factura se anula y el certificado sigue aprobado, se vuelve a mostrar.

El informe distingue el permiso de consultar deuda del permiso de consultar certificaciones. La lectura de los pendientes requiere ambos y respeta la empresa, las obras accesibles y el filtro de moneda. La proyección de obligaciones y la lista por facturar usan la misma instantánea de la base. El monto sin facturar no se agrega a la posición de caja ni tiene vencimiento estimado.

## 2. Usuarios y roles que lo usan
Todos según permiso; rentabilidad neta restringida ([D-013]).

## 3. Problema que resuelve
Fragmentación de Excel externos y métricas inconsistentes entre módulos.

## 4. Datos que consume (inputs)
- Todas las entidades operativas y financieras consolidadas en ARS para tableros globales.

## 5. Datos que produce (outputs)
- Reportes predefinidos ([`../06-reports/REPORT_CATALOG.md`](../06-reports/REPORT_CATALOG.md)).
- Exportaciones y dashboards ([`EXECUTIVE_DASHBOARD.md`](../06-reports/EXECUTIVE_DASHBOARD.md)).

## 6. Entidades principales
_No persistidas específicas_; pueden existir `SavedReport` en Fase 2.

## 7. Estados y transiciones
_No aplica._

## 8. Acciones disponibles
- Ejecutar reporte con parámetros.
- Exportar.
- Guardar favoritos / programar envío email (Fase 2).

## 9. Pantallas y vistas necesarias
- **Pendientes** (empresa y obra, mejora solicitada el 27/11/2026): exportar CSV, Excel o PDF de todos los pendientes del alcance actual o de la vista filtrada, incluyendo todas sus páginas. Reutiliza las fuentes, permisos y reglas de la bandeja; no incorpora estados ni asignaciones. Búsqueda por documento, obra, descripción/proveedor y solicitante; filtro de vencidos; agrupación por etapa o por obra; orden operativo o antigüedad y vista compacta/detallada, con 25 acciones por página. El límite técnico de lectura completa es el mismo de las exportaciones operativas (10.000); se informa un error para acotar filtros si se excede, nunca se descarga un archivo parcial. PDF sin truncado de filas. Importes identificados como monto del documento, con moneda, sin sumarlos ni tratarlos como saldo a pagar.
- En obras compartidas con acceso global, las exportaciones operativas de SC, OC, recepciones, facturas de proveedor y pagos identifican empresa por fila y alcance consolidado en Excel y PDF. Para una única empresa se usa su nombre en el encabezado, incluso con filtros sin resultados. Los pendientes de Compras se identifican por empresa en la bandeja global y sus archivos CSV, Excel y PDF. La marca del PDF global no debe atribuir las filas a una empresa predeterminada.
- Biblioteca de reportes por categoría.
- **Avances del proyecto** (`/proyectos/[id]/reportes/avances`, R-002 / D-120): indicadores, plan y ejecución registrada, certificado, consumo del presupuesto de costo, cobranza, cobertura y pendientes con evidencia. Exportar CSV/Excel/PDF, enviar por email y programar mediante el registro existente.
- **Proveedores de la obra** (`/proyectos/[id]/reportes/proveedores`, R-AP-03): líderes y tabla.
- Query builder ([`QUERY_BUILDER.md`](../06-reports/QUERY_BUILDER.md)).

## 10. Reglas de negocio
- Toggle **Comprometido / Pagado** en presupuesto vs real ([D-021]).
- Datos sensibles filtrados por rol ([D-013]).
- R-003: margen por presupuesto. La base Facturado utiliza el subtotal neto de facturas emitidas de sus certificaciones, con notas emitidas vinculadas a su factura origen (D-141). Las ventas directas se consultan desde la facturación de obra.
- R-012: la serie mensual usa fin del período del certificado, emisión de factura y fecha de cobranza. Los importes de facturación y cobranza requieren acceso al módulo AR. Una NC aplicada se refleja en el saldo sin crear una cobranza.
- EDT y costos y varianza de recursos: base en moneda original del presupuesto y error funcional ante fuente contribuyente incompatible (D-122), sin convertir ni omitir silenciosamente. Costo/varianza basados en consumo desconocido y sus totales afectados quedan no calculables (D-124), con la misma advertencia en UI/CSV/PDF; exposición documental y cantidades se conservan.
- R-002: físico por libro ponderado por costo directo presupuestado de partidas hoja del alcance vigente (principal y adendas APPROVED/CLOSED); avance observado y cobertura explícitos. Fuentes ambiguas o faltantes no equivalen a cero validado; plan comparable con igual alcance/pesos. Corte de ejecución y estado actual identificados. Ver D-120 y `PROGRESS_FORMULAS.md`.

## 11. Validaciones
- Rango fechas obligatorio salvo reportes “snapshot actual”.
- Respetar periodo cerrado en drill-down a movimientos.

## 12. Fórmulas relacionadas
- Ver carpeta [`../04-formulas/`](../04-formulas/).

## 13. Casos borde
- Reportes multi-moneda: identificar la moneda original y conservar subtotales separados. Una base consolidada en ARS requiere los datos y reglas de conversión de su reporte (D-008). Una moneda incompatible o una fuente ausente se señala antes de mostrar un total comparable.

## 14. Reportes relacionados
Ver [`../06-reports/REPORT_CATALOG.md`](../06-reports/REPORT_CATALOG.md).

## 15. Relación con otros módulos
- Consume **todos** los módulos.

## 16. Permisos
Matriz por tipo reporte ([`PERMISSIONS_MATRIX.md`](../00-product/PERMISSIONS_MATRIX.md)).

D-140: la entrega programada reutiliza el alcance de la configuración, la sesión cuando corresponde y el acceso vigente del destinatario. El envío manual desde el reporte requiere permiso de exportación y admite una dirección elegida.

## 17. Eventos disparados / consumidos
- `report.generated` (analytics interno).

## 18. Fase de implementación
**Fase 1** núcleo reportes; query builder **Fase 1** mínimo filtros ([Q-010]).

## 19. Preguntas abiertas
- UI query builder ([Q-010]).

