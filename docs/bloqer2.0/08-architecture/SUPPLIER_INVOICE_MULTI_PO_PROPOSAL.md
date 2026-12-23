# Q-062 · Una factura de proveedor para dos órdenes

**Corte del 02/12/2026.** El Owner eligió que Finanzas indique la percepción por OC y que Bloqer controle la suma al centavo. El prorrateo sirve de sugerencia editable. El pago se registra una vez en la factura y su única cuenta por pagar. El Owner autorizó comprobar el caso con datos sintéticos de demo. El uso de facturas de un cliente queda fuera de este piloto.

## El caso que debe poder conciliar Finanzas

Dos órdenes del mismo proveedor, empresa, obra y moneda. Cada renglón del comprobante corresponde a una sola línea de OC. Los importes están en ARS, los precios son netos y las cantidades se expresan en unidades.

| Origen | Pedido | Recibido y a facturar | Precio unitario | Neto | IVA | Neto más IVA | Pendiente de recibir |
|---|---:|---:|---:|---:|---:|---:|---:|
| Primera OC | 5 | 3 | 33,39 | 100,17 | 21,04 (21 %) | 121,21 | 2 |
| Segunda OC | 4 | 1 | 200,17 | 200,17 | 21,02 (10,5 %) | 221,19 | 3 |
| Total factura | | | | 300,34 | 42,06 | 342,40 | |

La percepción del 3 % sobre el neto de la factura da **9,01**. El total fiscal es **351,41**. Un pago de **150,00** deja **201,41** en una cuenta por pagar. El neto alimenta el costo, el neto más IVA mide la cobertura de mercadería y la percepción forma parte del total fiscal y de la deuda. Se mantienen las reglas de dinero y de IIBB vigentes. [Modelo de dinero](../03-finance/MONEY_MODEL.md) · [D-112](../00-product/DECISION_LOG.md)

### Cómo se resuelve el centavo en la demo

Si se aplica el 3 % independientemente y se redondea cada orden, los importes dan 3,01 y 6,01. Suman 9,02. La fuente del reparto es la percepción del documento completo, **9,01**.

La sugerencia reparte esos 901 centavos según el neto de cada OC. Toma las partes enteras y asigna los centavos restantes a los mayores restos. Ante restos iguales se usa una clave de orden estable. Así, cambiar el orden visual no cambia el resultado. Para este caso sugiere **3,01 y 6,00**. Finanzas también puede confirmar **3,00 y 6,01**. Ambos repartos conservan la cabecera. Un importe negativo, una fracción de centavo o una diferencia impiden confirmar. El pago y el saldo se muestran una vez al pie de la factura.

## Evidencia inicial del simulador

Esta tabla corresponde a la etapa anterior al guardado de comprobantes. El [plan, §§53 a 56](../PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md#53-borrador-emisión-y-pago-de-una-factura-para-dos-oc-en-demo--02122026) registra el piloto persistente, sus notas, la anulación y la refacturación.

| Entorno y recorrido | Qué demuestra |
|---|---|
| [Simulador autenticado](../../../apps/web/app/(app)/ayuda/demo-factura-dos-ordenes/page.tsx) en demo local | Finanzas compara las dos recepciones sintéticas, aplica la sugerencia, corrige los importes y confirma únicamente cuando coinciden al centavo. Cambiar un importe invalida esa confirmación. El simulador trabaja en memoria. |
| [Servicios de Compras sobre PostgreSQL descartable](../../../packages/services/src/procurement/procurement-orders-audit.live.test.ts) | Dos recepciones parciales reales de la prueba. Se rechaza mezclar sus líneas al crear o editar una factura con cabecera mono-OC. Se preservan el borrador y las entradas de stock. La factura válida de la primera OC crea una sola deuda y la segunda conserva su cobertura pendiente. |
| La misma suite, factura directa independiente | Los servicios de Finanzas emiten el comprobante sintético de 351,41, crean una cuenta por pagar y registran el pago parcial de 150,00 con un egreso. Las dos órdenes ajenas al comprobante conservan facturado y pagado en cero. Este control verifica el efecto contable de la factura actual. El vínculo operativo con dos OC queda pendiente. |

## Qué requiere el circuito operativo

| Parte del circuito | Cambio que debe contemplar el diseño de persistencia |
|---|---|
| Origen fiscal y alta/edición/emisión | Hoy la [cabecera y los renglones](../../../packages/database/prisma/schema.prisma) permiten una OC de cabecera y un ítem de OC por renglón. El [servicio AP](../../../packages/services/src/ap/supplier-invoice.service.ts) valida empresa, obra, proveedor, moneda y pertenencia del ítem. Conservar esos controles para ambas OC y los permisos existentes. El alta directa, Ingreso documental y Emitir y pagar ahora deben respetar el mismo contrato. |
| Cantidades, reservas y recepción | El [resumen y el borrador desde OC](../../../packages/services/src/ap/supplier-invoice-from-po.service.ts) trabajan por cabecera. Para varias órdenes, reservar y consumir sólo cantidades e importes de sus líneas. Serializar las OC por ID estable al competir con otra emisión o un borrador automático. Mantener la protección del borrador ya editado por Finanzas. |
| Costos, pagos y resúmenes | Identificar el origen por línea y conservar la EDT. El [control de costos](../../../packages/services/src/cost-control/cost-control.service.ts) usa imputación por partida. Reportes de compras y de proveedor deben sumar cada renglón una vez. Un enlace al pago completo identifica el documento común. Los totales por OC no pueden sumarlo dos veces. |
| Cierre y correcciones | El [cierre de saldo](../../../packages/services/src/procurement/purchase-order-closure.service.ts) y los controles de anulación deben revisar ambas órdenes. Una NC acredita la deuda según D-115, una ND tiene su propia CxP. La NC parcial identifica la línea fiscal y su OC. La ND por diferencia de precio abre su CxP en la OC corregida. La anulación conserva el reparto histórico y libera la cobertura de las dos órdenes después de revertir pagos y notas. Los pagos conservan el tratamiento vigente. |

## Diseño de persistencia del piloto

- Conservar el ítem de OC en cada renglón fiscal. Para un comprobante consolidado, agregar una relación por cada OC de origen con su percepción confirmada en la moneda del documento. La propuesta requiere tenant obligatorio, referencia a la factura y a la OC, unicidad por tenant/factura/OC y monto decimal a dos posiciones. El Owner autorizó continuar con esta representación en la base sintética.
- Al guardar, comprobar dentro de la transacción que las órdenes del reparto coinciden exactamente con las de los renglones. Cada línea debe pertenecer al mismo tenant, empresa, obra, proveedor y moneda, con su partida y cobertura válidas. El servidor verifica las cantidades y compara la suma manual con la percepción calculada por el servicio AP. Al editar líneas o cabecera corresponde volver a comprobar el reparto.
- Mantener la cabecera histórica para una sola OC. Las facturas manuales conservan su representación. Una factura consolidada obtiene sus orígenes de las relaciones explícitas. La combinación de ambas representaciones para una misma factura debe detectarse como inconsistencia. Conservar una OC «principal» arbitraria atribuiría el pago o la reserva completos a esa orden. Guardar el desglose en notas impediría validar sus referencias y consultar las coberturas.
- Ensayar una migración aditiva en demo, actualizar primero lectores y validadores y habilitar después la escritura consolidada. Mantener legibles los documentos nuevos al suspender su alta. Los casos antiguos se conservan como están. Un registro ambiguo necesita revisión documental antes de cualquier vinculación.

## Piloto persistente en demo

La base local contiene dos OC parcialmente recibidas con renglones y remitos identificados. **Guardar borrador** crea una factura y dos asignaciones dentro de la misma transacción. Al reabrirla conserva el reparto manual de **3,00** y **6,01** y la reserva de **121,21** y **221,19**. **Emitir factura** convierte las reservas en cobertura y abre una CxP de **351,41**. El pago parcial único de **150,00** deja **201,41**. Los pagos se consultan en la CxP común.

Las pruebas incluyen reintentos, competencia por la misma recepción, orden incompatible, diferencia de un centavo y reapertura en navegador.

## Nota de crédito parcial de la primera orden

Finanzas selecciona el renglón de la primera OC e indica **1 unidad** y **1,00** de la percepción asignada a esa orden. La NC guarda la referencia a la factura original y al ítem de compra corregido. Se admite el caso en que ese ítem identifica un único renglón fiscal de origen. La cantidad, el neto, el IVA y la percepción ya utilizados por otras notas activas reducen lo disponible. La última fracción toma el remanente exacto de neto e IVA del renglón.

| Estado de la nota | Crédito en primera OC | Crédito en segunda OC | Saldo de la CxP | Tesorería |
|---|---:|---:|---:|---|
| Borrador reabierto | 0,00 | 0,00 | 201,41 | Un pago y un egreso por 150,00 |
| Emitida | 41,40 | 0,00 | 160,01 | Un pago y un egreso por 150,00 |

El crédito incluye **33,39** de neto, **7,01** de IVA y **1,00** de percepción manual. Las recepciones y la cobertura de cantidades siguen en 3 y 1 unidades. El servicio comprueba el saldo disponible y aplica la nota una sola vez ante reintentos concurrentes.

## Nota de débito por diferencia de precio en la segunda orden

La ND de prueba corrige el precio de la unidad ya facturada de la segunda OC. Finanzas ingresa **10,00** de diferencia unitaria neta efectiva. El comprobante sintético lleva el IVA del renglón (**10,5 %**) y **0,00** de percepción adicional. El borrador reabierto muestra **10,00** de neto, **1,05** de IVA y **11,05** de total.

Al emitir, la ND conserva la factura y el ítem de la OC de origen y abre su propia CxP por **11,05** según D-115. La deuda original conserva sus **351,41** de origen, **150,00** pagados y **41,40** acreditados. Su saldo es **160,01**. El proveedor tiene dos obligaciones separadas, cuyo saldo conjunto es **171,06**. El único egreso sigue siendo **150,00**. Las recepciones, las cantidades facturadas y las coberturas de mercadería de ambas órdenes se conservan.

## Anulación y refacturación en una copia de demo

El pago confirmado y las notas emitidas bloquean la anulación en Finanzas. Cancelar el pago de 150,00 anula el egreso y deja 310,01 en la factura con su NC de 41,40 todavía aplicada. Al anular la NC el saldo vuelve a 351,41. Anular la ND retira sus 11,05 de la deuda exigible. Al anular la factura se conservan ambas cuentas canceladas, sus importes originales y los renglones de origen. El saldo exigible de cada cuenta es cero. Las entregas de 3 y 1 unidades quedan disponibles. El reemplazo vuelve a reservarlas en borrador y, al emitirse, las dos OC quedan cubiertas con una deuda nueva de 351,41.

## Alta desde la obra

En **Facturas proveedor → Nueva factura → Con OC**, Finanzas elige el proveedor, marca las órdenes y revisa los renglones recibidos que va a facturar. Las órdenes deben pertenecer a la misma empresa y obra y estar en ARS. Cada renglón conserva la cantidad elegida, el precio, el descuento, el IVA y la partida de su OC. El servicio vuelve a comprobar las recepciones y las cantidades reservadas antes de guardar.

Finanzas puede aplicar la sugerencia proporcional al neto o repartir la percepción manualmente. Sólo puede confirmar cuando las asignaciones suman la percepción exacta del comprobante. Desde el detalle del borrador, **Editar reparto** muestra los importes guardados. **Emitir factura** genera una única cuenta por pagar por el total fiscal.

**Ingreso documental** permite guardar y reabrir el reparto por orden, conservar los valores del comprobante y adoptar el mismo original al crear el borrador. Comparte la validación de cobertura y la emisión de la única CxP con el alta manual.

**Emitir y pagar ahora** desde Nueva factura registra la emisión, su única deuda, el pago total y el egreso en una transacción. El comprobante conserva la percepción que Finanzas confirmó para cada OC. La falta de fondos revierte también la factura y sus reservas. Un reintento con ambas claves y los mismos datos recupera la operación registrada. [Alcance aprobado de Q-062](../00-product/OPEN_QUESTIONS.md#q-062--factura-de-proveedor-que-cubre-varias-órdenes-de-compra)
