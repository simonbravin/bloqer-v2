# Workflow: De certificación a cobranza

## 1. Objetivo
Encadenar **certificación aprobada → factura venta → receivable → cobranza en caja**.

## 2. Actor
FINANCE (+ PM para hitos intermedios).

## 3. Precondiciones
- La fuente de medición queda fijada en el certificado. Con planilla adjudicada (D-168), la factura lleva una prestación por línea por el importe del período. Preserva la referencia, moneda y tratamiento de impuestos de la factura. El precio unitario informativo no se vuelve a multiplicar por la cantidad física.
- Certificación `APPROVED` (facturación desde certificación; la UI y el service gateean en `APPROVED`).
- Datos fiscales cliente completos.

## 4. Pasos
1. Generar **SalesInvoice** desde certificación (o manual). A lo sumo **una factura activa** (no `CANCELLED`) por `certificationId` — guard en service + índice parcial DB `sales_invoices_one_active_per_certification_key`.
2. Estado factura `ISSUED` → crea **Receivable** (`receivable.created`) y aviso `RECEIVABLE_READY_TO_COLLECT` a finanzas empresa ([D-072]).
3. Abrir la **CxC** de la factura y elegir **Cobrar**. Elegir cuenta de la misma moneda, fecha, importe y FX manual para moneda extranjera. [Registrar cobranza](./REGISTER_COLLECTION.md).
4. Aplicar el cobro a esa única obligación. Una misma CxC admite varios cobros parciales ([D-010]).
5. Confirmar para registrar **AccountMovement** `INFLOW` y actualizar `paid_amount`. La cobranza acredita tesorería ([D-072]).

### Carga histórica

Usar el período y la fecha de emisión de cada certificado original. Para la factura, indicar sus propias fechas de emisión y vencimiento. La cuenta por cobrar conserva esas fechas. Para cada cobro efectivamente recibido, elegir la cuenta y la fecha real de cobro. Antes de registrar un ingreso anterior, comprobar que no exista ya en tesorería para evitar duplicarlo.

R-012 agrupa lo certificado por fin del período medido, lo facturado por emisión de la factura y lo cobrado por fecha de cobranza. La fecha documental del certificado queda en su detalle. Los [cierres financieros](../03-finance/PERIOD_CLOSE_AND_LOCKS.md) aplican a los movimientos y asientos por fecha y empresa. Si el mes del movimiento está cerrado, se requiere la reapertura autorizada con motivo para registrarlo con su fecha real.

## 5. Postcondiciones
- En **Finanzas → Oficina y obras** y en Finanzas, Flujo de caja y Reportes → Caja de la obra, **Certificado por facturar** muestra las certificaciones aprobadas de cualquier período sin factura emitida. Un borrador mantiene el importe pendiente. Al emitir, el certificado sale de esa lista y la deuda se proyecta por su saldo y vencimiento. Una anulación permitida devuelve el certificado a la lista si continúa aprobado y sin otra factura emitida. Ver [Reporting](../02-modules/REPORTING.md).
- El mismo cobro confirmado integra el banco de la empresa y el flujo del proyecto. La proyección consolidada toma el saldo inicial de Tesorería una vez por moneda y sólo el saldo abierto de las obligaciones visibles. Los certificados sin factura quedan fuera de esas deudas.
- Avance financiero del proyecto actualizado.
- `Certification.payment_status` recalculado desde AR/cobranzas (`receivable.payment_status_recalculated` / cadena desde `collection.confirmed`); **`Certification.status`** solo cambia por ciclo documental (emitir/aprobar/rechazar/anular), **no** por facturación.

## 6. Eventos
- `sales_invoice.issued`, `collection.confirmed`, `receivable.fully_paid`, `receivable.overdue_detected`, `receivable.payment_status_recalculated`

## Referencias
- [`SALES_AND_COLLECTIONS.md`](../02-modules/SALES_AND_COLLECTIONS.md)
