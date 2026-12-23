# Órdenes de compra y Recepciones

> Ver [D-006](../00-product/DECISION_LOG.md), [D-020](../00-product/DECISION_LOG.md), [D-044](../00-product/DECISION_LOG.md), [D-050](../00-product/DECISION_LOG.md#d-050--procedimientos-de-oc-wbs-obligatorio-cotizaciones-comparables-notificaciones-y-rechazo).

## 1. Objetivo
Formalizar la compra con **OC** como compromiso con el proveedor (tras **confirmación**) y **Recepción** como confirmación física, **separadas de la factura** ([D-020]).

## 2. Usuarios y roles que lo usan
- **PROCUREMENT**, **WAREHOUSE**, **PM**, **ADMIN**, **OWNER**.

## 3. Problema que resuelve
Mezclar OC, recepción y factura genera errores de stock, de compromiso de caja y de control presupuestario.

## 4. Datos que consume (inputs)
- Proveedor, proyecto, líneas con cantidad/precio y **`wbs_node_id` obligatorio** ([BR-PUR-007]).
- Origen opcional: `PurchaseRequest` + cotización seleccionada; o **OC directa** si política/umbral lo permiten ([BR-PUR-008]).
- Depósito destino para recepción física de bienes inventariables.
- Snapshot de costo presupuestario por línea (también en OC directa, [D-050]).

## 5. Datos que produce (outputs)
- **PurchaseOrder** numerada `OC-NNN` **por empresa** ([D-050] / Q-002).
- En `CONFIRMED` aporta a **`committed_amount`**; la factura asociada aporta a **`accrued_amount`** sin duplicar ([BR-COS-002], [D-006], [D-065]).
- **Receipt** parcial o total → **StockMovement IN** si hay producto ([BR-INV-005]).
- Trazabilidad: SC (si aplica) → cotización → OC → recepción → factura → pago. Líneas de factura desde OC pueden persistir `SupplierInvoiceLine.purchaseOrderLineId` ([D-066]).
- Matching 3 vías: recepción respeta `overReceiptTolerancePct` (bloqueo); factura vs recibido usa `invoiceMatchTolerancePct` como **aviso** ([D-067]).
- `PurchaseOrderLine.costAnalysisLineId` / `PurchaseRequestLine.costAnalysisLineId` opcionales: hint de insumo APU; imputación de $ sigue en `wbs_node_id` ([D-068] / [D-057]).

## 6. Entidades principales
- **PurchaseOrder**, **PurchaseOrderLine**, **Receipt** / `PurchaseReceipt`, **ReceiptLine**.

## 7. Estados y transiciones
Ver [`STATE_MACHINES.md`](../01-domain/STATE_MACHINES.md) §7.

```
DRAFT → SUBMITTED → APPROVED → CONFIRMED → PARTIALLY_RECEIVED / RECEIVED
              ↘ DRAFT (rechazo con motivo)
```

### Significado de estados clave
| Estado | Significado operativo |
|---|---|
| `DRAFT` | Editable; sin compromiso. |
| `SUBMITTED` | Pendiente de aprobación (alto monto o desvío). |
| `APPROVED` | Autorizada internamente; **aún no** compromete costo; habilita confirmar al proveedor. |
| `CONFIRMED` | Confirmada al proveedor; **sí** compromete costo; habilita recepción y factura. |
| `PARTIALLY_RECEIVED` / `RECEIVED` | Avance físico. |

## 8. Acciones disponibles

**Alta manual interrumpida.** El intento conserva el mismo UUID por cuenta, empresa y obra. La revisión del resultado se basa en la solicitud original de guardado registrada en auditoría. **Verificar guardado** ofrece la OC ya creada sin alterar ediciones posteriores. **Empezar otra orden** habilita una compra nueva. Ver [Guía §9.4](../GUIA_OPERATIVA_BLOQER_V2.md).
- Crear/editar OC borrador (desde SC o directa) → **enviar** → **aprobar** o **rechazar/devolver** → **confirmar al proveedor**.
- **Autorizar y comprometer ([D-105], ampliado por [D-106]):** con `CompanyProcurementSettings.allowAuthorizeAndCommit` (default off), desde `DRAFT`/`SUBMITTED` se puede autorizar y confirmar en un acto (persiste APPROVED+CONFIRMED). Alto nivel admite el atajo solo para OWNER/ADMIN habilitado, manteniendo segregación: el originador no puede auto-comprometer alto nivel. Compras/PM conservan el alcance bajo umbral.
- Al enviar: calcular tiers de varianza ([BR-PUR-009]); si no hay alto nivel y el actor está autorizado respetando segregación [BR-APR-004], puede auto-aprobarse en el mismo acto. Con `autoConfirmOnApprove` OFF queda `APPROVED`; con ON también confirma y queda `CONFIRMED` ([D-107]). Si no cumple las condiciones de auto-aprobación, queda pendiente.
- **Auto-confirmar al aprobar ([D-107]):** la aprobación explícita también puede confirmar en la misma transacción si la política está ON y la OC no es de alto nivel. Alto nivel conserva Confirmar o el atajo autorizado de D-106. Con política OFF la aprobación no compromete.
- Mostrar **costo referencial** y **saldo de partida** al armar/enviar ([BR-PUR-011]).
- Registrar recepciones parciales. En una OC confirmada o parcialmente recibida, **Revisar cierre de saldo** permite cerrar todo el remanente que se deja de esperar. **Revisar reapertura** lo habilita de nuevo antes de registrar otra entrega o anular una recepción confirmada ([BR-PUR-013], D-155).
- Anular solo si no hay recepciones confirmadas ni facturas activas.
- **PDF para proveedor (ADR-019):** ver, descargar o preparar el archivo para compartir desde el dispositivo. Incluye datos comerciales, moneda/importes y advertencias de estado; omite todas las notas, imputaciones, presupuesto, desvíos y aprobadores internos. No cambia el estado de la OC ni registra envío/entrega/aceptación; la confirmación operativa sigue siendo una acción separada.

## 9. Pantallas y vistas necesarias
- Listado y detalle OC con estado de aprobación, recepción y facturación por línea.
- Detalle con orientación de próximo paso y área interviniente según el estado existente, compartida con las OC vinculadas de la SC. Es lectura informativa: no determina permisos/transiciones ni afirma que recibido equivale a pagado.
- Alta y edición comparten la referencia de presupuesto y el producto autorizado del insumo vigente. El saldo para una línea excluye ese renglón. El saldo proyectado incluye todas las líneas de la misma partida, netas de descuento y sin IVA ni percepciones. El aviso de exceso es informativo (BR-PUR-011).
- Registro de recepción; panel “siguiente paso: facturar desde OC”.
- En el Tablero de compras, **Recepción y facturación por OC** reúne órdenes confirmadas/parciales/recibidas de la empresa y obra autorizadas, diez por página ordenadas por número descendente. Reutiliza el resumen de facturación y sus avisos D-067/D-108/D-112/D-115/D-145; distingue recepción, cobertura emitida, reservas de borrador e imposibilidad de verificar. Detalle desplegable por línea/unidad, importes en moneda original y enlaces al documento/borrador. No es un contador global de pendientes ni una certificación de pago; no modifica documentos, tolerancias ni estados. Las lecturas se acotan y el tablero principal carga independientemente del seguimiento.
- Pendientes y Campo cuentan las OC con cantidades recibidas por emitir según el mismo cálculo de líneas y asignaciones de la ficha. La alerta D-097 cesa ante la primera emisión. Un borrador compartido reserva cada cantidad en su orden y la emisión genera una sola obligación. Las diferencias de importe sin unidades disponibles se muestran para revisión. La revisión de cierre identifica la parte de cada OC sin percepciones y el saldo compartido, conservando el bloqueo de cierre y reapertura por consolidada activa.
- Cuando una OC tiene más de un borrador, Pendientes ofrece revisar la OC. Los códigos de factura y enlaces individuales requieren acceso AP. Al volver la señal en una recepción, el formulario de la misma pestaña conserva los datos para revisión y guardado explícito. No se ofrece restaurar el remito al cerrar el navegador.

## 10. Reglas de negocio
- **Lectura asistida de remitos (A3):** en el alta de recepción de una OC `CONFIRMED` o `PARTIALLY_RECEIVED`, una capacidad opcional y apagada por defecto puede leer un PDF/JPG/PNG/WebP de hasta 3 MiB. Comprueba sesión, permiso de recepción, módulo, empresa, obra, estado de OC, obra operativa y contenido real antes del proveedor. Sólo devuelve evidencia transitoria; nunca escribe una recepción ni ejecuta herramientas.
- El usuario vincula o excluye expresamente cada renglón leído con un ítem de la OC. No hay correspondencias automáticas, conversiones de unidades/bultos ni suma automática de renglones repetidos. Un documento que no sea remito bloquea aplicar. Cantidades y unidades desconocidas se conservan visibles para exclusión o carga manual; no se completan con el saldo de la OC. Fecha de recepción desconocida queda vacía.
- **Aplicar remito al formulario** reemplaza la fecha y cantidades; los ítems no vinculados quedan en cero. Requiere revisar el original y las correspondencias y, antes de **Guardar borrador**, revisar fecha/cantidades/depósito. Editar estos datos vuelve a pedir revisión. Guardar usa el servicio y controles vigentes, incluidos tolerancia y reservas; no confirma recepción ni genera stock/factura/pago.
- El original aplicado queda en **Foto / remito** y se adjunta a la recepción creada. **Usar carga manual y adjuntar original** conserva el archivo aun cuando falle o se cancele la lectura, sin aplicar una propuesta. Si la carga falla, se conserva el archivo en la pantalla y se reintenta contra el mismo borrador; nunca se crea otra recepción para reintentar adjuntos. Una respuesta de guardado perdida conserva la misma clave idempotente. Reabrir el borrador mantiene cantidades guardadas y cero en los ítems ausentes. Cerrar la pestaña antes de completar la subida requiere volver a seleccionar el original desde el equipo.
- [BR-PUR-001] compromiso en `CONFIRMED`.
- [BR-PUR-004] recepción solo si OC `CONFIRMED+`.
- [BR-PUR-005] recepciones parciales.
- [BR-PUR-006] tolerancia sobrecantidad.
- [BR-PUR-007] WBS obligatorio.
- [BR-PUR-008]–[BR-PUR-016] (umbrales, varianza, cotizaciones, saldo, matching, cierre, periodo, notificaciones, rechazo).

## 11. Validaciones
- Cantidades recepción ≤ pendiente OC ± tolerancia.
- Depósito obligatorio si línea inventariable.
- Si el ingreso de stock tiene renglón de recepción, su cantidad y producto deben coincidir con el origen. El movimiento debe respetar el depósito indicado. Un vínculo inconsistente bloquea el saldo y la reversión de ese ingreso.
- **Unidad del producto (D-130):** crear/editar una compra con producto exige que la unidad explícita coincida con la del catálogo, sin conversión. Confirmar una recepción vuelve a comprobarla antes de generar stock. Una OC histórica incompatible se conserva consultable; un nuevo ingreso incompatible se rechaza sin efectos parciales y requiere revisar el documento origen, sin editar una OC confirmada para eludir el control. Los replays ya confirmados no repiten efectos.
- Período cerrado: controles D-078 sobre tesorería y asientos; el control transversal de OC/recepción/factura operativa sigue diferido ([BR-PUR-014]).
- Sumar líneas repetidas de una recepción por ítem de OC antes de comprobar tolerancia. Para productos se requiere depósito destino; servicios sin producto no generan stock.
- Alta y modificación, aprobación, recepción y vínculo OC→AP validan empresa/obra y el grafo de padres. Las comprobaciones se repiten dentro de la transacción antes de mutar.
- Emergencia sobre umbral: motivo + OWNER/ADMIN + flag de settings.

## 12. Fórmulas relacionadas
- Valor recepción = Σ qty × unit_cost línea; [`STOCK_FORMULAS.md`](../04-formulas/STOCK_FORMULAS.md).
- Exposición de costo: [`COST_FORMULAS.md`](../04-formulas/COST_FORMULAS.md).

## 13. Casos borde
- Servicio sin stock: recepción confirma “hecho” sin movimiento inventario.
- OC en moneda extranjera: FX en factura puede diferir — política multi-moneda ([D-008]).
- Matching 3 vías OC ↔ recepción ↔ factura ([BR-PUR-012]).
- Panel de facturación: cobertura monetaria neto + IVA, sin IIBB (D-112); pagos son importes efectivos completos. El indicador `allIssuedInvoicesSettled` es derivado, no persistido: requiere facturas emitidas, Payables consistentes en estado PAID y saldo canónico normalizado cero (D-115). Sin facturas/Payable válido no afirma cierre. La nota de crédito puede saldar sin pago de caja; la presentación dice sin saldo pendiente, no pago efectivo.
- Ese indicador financiero incluye obligaciones de ND emitidas vinculadas a la OC o referenciadas a sus facturas; las NC/ND siguen fuera de la cobertura/cantidades de recepción. El indicador derivado `allReceivedAmountIssued` usa solo cobertura emitida: las reservas DRAFT evitan duplicados pero no completan Facturar (D-006/D-108).
- El atajo D-108 usa las cantidades recibidas pendientes comprobables por línea, incluso cuando la diferencia entre importes es cero. Para líneas históricas sin vínculo se conserva el criterio de cobertura monetaria disponible. Si hay una edición guardada en el borrador automático, **Completar factura** permite incorporar las nuevas cantidades manualmente ([D-145](../00-product/DECISION_LOG.md#d-145--protección-de-un-borrador-de-proveedor-editado-al-recibir-otra-entrega)).
- Cierre parcial con saldo sin recibir ([BR-PUR-013]).
- D-158 exige conservar los remitos que respaldan cantidades ya facturadas. Al revertir una recepción, el servicio comprueba por renglón que las recepciones confirmadas restantes alcanzan para las facturas emitidas de esa OC. Una factura histórica sin vínculos verificables debe revisarse antes de revertir el remito. Compras y Finanzas pueden preparar un reemplazo documentado desde la factura original. [Guía operativa, §9.1.1](../GUIA_OPERATIVA_BLOQER_V2.md#911-oferta-vencida-compra-ya-pagada-o-unidad-incorrecta)

## 14. Reportes relacionados
- OC pendientes de aprobación / recepción / factura; desvío vs presupuesto; matching 3 vías.

## 15. Relación con otros módulos
- [`PROCUREMENT.md`](./PROCUREMENT.md), [`PURCHASE_REQUESTS.md`](./PURCHASE_REQUESTS.md), Inventario, AP/Pagos, Presupuesto.

## 16. Permisos
- Crear/editar/confirmar: PROCUREMENT, PM (borrador), ADMIN, OWNER.
- Aprobar estándar: PROCUREMENT, ADMIN, OWNER.
- Aprobar alto monto / `EXTRA_APPROVAL`: solo ADMIN u OWNER ([D-044], [Q-017] cerrada).
- Recepción: WAREHOUSE, PROCUREMENT, ADMIN, OWNER.
- Para cerrar y reabrir el saldo se requiere OWNER o ADMIN, con Compras y AP habilitados, acceso vigente a la obra activa y cumplimiento de la política de aprobación sobre el importe original de la OC.

## 17. Eventos disparados / consumidos
- `purchase_order.submitted` / `approved` / `returned_for_changes` (o equivalente de rechazo) / `confirmed` / `cancelled`
- `receipt.confirmed`, `receipt.cancelled`
- Notificaciones ([BR-PUR-015]).

## 18. Fase de implementación
**Fase 1, núcleo implementado.** Baseline directo, devolución con motivo, email/SLA y saldo están implementados. D-155 entrega el cierre de todo el saldo pendiente y la reapertura auditada de la OC. AG-06 corrige alcance, concurrencia, FX/monedas e integridad de recepciones/facturación. D-127 agrega correlativo a recepciones nuevas: `RC-NNN`, único por tenant y empresa; los históricos conservan UUID y número nulo. Anulación y reintento no reutilizan ni cambian el número.

## Hallazgo — AG-06: numeración, período y estado de implementación

La afirmación de numeración ya cerrada omitía que el schema solo tenía UUID para recepciones. Q-074/D-127 aprueba el campo y la migración aditiva, sin backfill. Se reemplaza la lista obsoleta de gaps por el inventario actual y se armoniza el alcance de períodos con D-078.

## 19. Preguntas abiertas
- Q-075 resuelta en D-129: si cambia el FX al confirmar se renueva la aprobación con actor habilitado y segregación dentro de la misma transacción; si no, OC intacta. Numeración: D-050 para OC/SC y D-127 para recepciones nuevas, con históricos UUID preservados.
- D-155 y ADR-025 resuelven la representación del cierre de saldo de Q-076 que D-128 había diferido.

## Hallazgo — primer paquete 2026-11-19: atajo y comunicación externa

El resumen de §8 seguía restringiendo el atajo de D-105, aunque D-106 ya lo amplió para OWNER/ADMIN bajo controles. También negaba toda auto-confirmación al enviar, mientras la guía y `submitPurchaseOrder` aplican D-107 cuando el actor puede auto-aprobar una OC estándar. Se alinea la descripción con las decisiones y el comportamiento vigente sin cambiar permisos ni transiciones. Confirmada identifica el compromiso registrado en Bloqer; el estado por sí solo no acredita que un mensaje haya sido enviado, recibido o aceptado por el proveedor. El PDF individual tampoco agrega esa evidencia.

## Hallazgo — El cierre de saldo ya está disponible (D-155 / ADR-025)

Las secciones de acciones y fase todavía describían la postergación de D-128. El detalle de la OC, la guía operativa y la ayuda ya incorporan el cierre y la reapertura. [Guía operativa, §9.2.1](../GUIA_OPERATIVA_BLOQER_V2.md#921-cerrar-el-saldo-y-reabrir-una-oc)

### Cierre de saldo aprobado (D-155 / ADR-025)

Cerrar todo el remanente sin alterar original, recepciones, stock ni obligaciones. Reapertura auditada previa a entregas/reversas. No libera adjudicaciones SC. Modelo, permisos, validaciones, eventos y UX/UI: [contrato](../08-architecture/PURCHASE_ORDER_PARTIAL_CLOSE_CONTRACT.md); importes y exposición: [fórmulas](../04-formulas/PURCHASE_ORDER_CLOSURE_FORMULAS.md). La condición «Saldo cerrado» es independiente del estado físico y financiero.
