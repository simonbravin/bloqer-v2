# AG-06 · Recepciones de compra · 15/12/2026

## 1. Encargo y base

Simplificación y verificación local desde una orden de compra hasta la recepción y los movimientos asociados. Codex trabajó en `main` sobre `1995294a`, con cambios anteriores de Compras, Facturas, OC y Solicitudes sin publicar. Se inspeccionaron los archivos en su estado inicial, el diff de trabajo y los archivos nuevos. Se mantuvieron los cambios anteriores. Sin commit, push, migraciones, cambios de ERD ni intervención sobre datos de clientes.

## 2. Fuentes y alcance

[Órdenes y recepciones](../../02-modules/PURCHASE_ORDERS_AND_RECEIPTS.md), [Inventario](../../02-modules/INVENTORY.md), [estados](../../01-domain/STATE_MACHINES.md), [reglas](../../01-domain/BUSINESS_RULES.md) BR-PUR-004/005/012/013 y BR-INV-005. Se conservaron la separación documental D-020, la precisión D-053, los hitos D-104, la política de borrador D-108, la numeración D-127, la unidad D-130 y las condiciones de cierre y reversión D-155/158.

El [selector](../../../../apps/web/features/procurement/components/receipt-order-picker.tsx) lee las órdenes por recibir de la obra activa. Requiere acceso a la obra, al área de Compras y permiso de edición de recepciones. Reutiliza el alcance del tablero, valida las relaciones de la OC y devuelve solo identificadores y datos para elegir la entrega. El [formulario](../../../../apps/web/features/procurement/components/receipt-form.tsx) envía los valores al servidor. Las acciones de órdenes validan la ruta, OC y recepción. El [servicio](../../../../packages/services/src/procurement/purchase-receipt.service.ts) controla versión, acceso, reservas, tolerancia, depósito y transacción. Se refrescan las lecturas de Compras e Inventario. Se mantienen el enlace a facturación y sus controles independientes.

## 3. Recorridos comprobados

Navegador de Codex con sesión autenticada en la obra de demostración. Se usaron dos bases distintas del PostgreSQL descartable en loopback, una para el navegador y otra para las pruebas automatizadas.

| Caso | Evidencia local |
| --- | --- |
| Entrega parcial con inventario | Desde 29 órdenes disponibles se filtró OC-001. Se guardaron 4 de 10 bolsas con una nota, sin depósito. El selector reabrió el mismo borrador RC-1085. Al elegir el depósito central se habilitó la confirmación. La ficha mostró la entrada de 4 y el paso a factura. Se abrió el diálogo de anulación y se volvió sin anular. |
| Saldo y cambio de ancho | La siguiente entrega propuso 6. Ingresar 7 señaló un exceso de 1. Se dejó como ejemplo sin guardar una cantidad de 2 con saldo 4. Se comprobó el ancho visible y de contenido a 390 y 1366 px, sin desborde horizontal de página. |
| Dos unidades | En OC-933 se omitió el segundo de dos ítems, con unidades distintas. La vista indicó entrega parcial y conservó el saldo en kg. Completar todo restauró ambos pendientes. Se salió sin guardar. |
| Completar saldo | En OC-1084 se confirmaron las 3 unidades restantes de 4, con 1 ya recibida. Se obtuvo RC-1086 sin producto de inventario. La orden dejó de aparecer en el selector. |
| Historial | Se filtró por OC-001 y Confirmadas, con una sola recepción. Se accionaron Excel y PDF. Ambas peticiones llegaron autenticadas al servidor y la interfaz terminó sin error. La comprobación del contenido se realizó con pruebas de generación independientes. |

## 4. Hallazgos y cambios verificados

| ID | Prioridad | Caso y solución |
| --- | --- | --- |
| GA-AG-06-062 | P1 | Una línea repetida podía perder cantidades y notas al editar o confirmar. Se conservan las filas originales y se calcula un saldo por ítem, respetando sus unidades. |
| GA-AG-06-063 | P1 | Se podía guardar o confirmar una revisión desactualizada. Se verifica el valor existente de `updatedAt` al editar, confirmar y anular. La confirmación utiliza la versión devuelta por el guardado. |
| GA-AG-06-064 | P2 | El historial exigía salir a buscar la orden. Se agregó Nueva recepción, búsqueda y retorno al borrador, con el mismo criterio ante varios históricos. El tablero permite recibir desde Por recibir. |
| GA-AG-06-065 | P2 | Los parciales requerían editar cada cantidad sin ver cuánto quedaría. Se permite poner todo en cero, completar, omitir y revisar el saldo antes de guardar. Un depósito inactivo se puede quitar. Las cantidades positivas de productos requieren uno válido al confirmar. |
| GA-AG-06-066 | P2 | La anulación de una confirmada se iniciaba con un toque. Se pide confirmación con RC, OC e impacto en stock, y se refresca también el inventario general. |
| GA-AG-06-067 | P2 | La carga manual podía guardarse mientras se revisaba un remito. Se requiere resolver la lectura y volver a revisar al quitar el original o editar la propuesta. Continúa disponible reintentar la carga sobre la misma recepción. |
| GA-AG-06-068 | P2 | El consolidado podía confundir códigos repetidos y mostrar una empresa predeterminada en el PDF. Se identifican empresas por fila y se respeta la búsqueda y el estado del listado. |

## 5. Verificación y límites

| Pruebas locales | Aprobadas | Fallidas | Omitidas |
| --- | ---: | ---: | ---: |
| Web, Compras, ayuda, recursos, documentos, rutas de exportación y contexto | 258 | 0 | 0 |
| Servicios de Compras y recursos, y exportación de listados | 370 | 0 | 0 |
| SQL de órdenes, recepciones y conexiones de Compras | 113 | 0 | 0 |
| SQL de cierres, inventario, unidades, opciones por obra y reportes | 80 | 0 | 0 |
| PDF de listados operativos | 5 | 0 | 0 |
| **Total** | **826** | **0** | **0** |

- [Interacciones](../../../../apps/web/features/procurement/lib/receipt-create-callback.test.ts), [lecturas](../../../../apps/web/features/procurement/lib/procurement-read-views.test.ts) y [acciones](../../../../apps/web/features/procurement/lib/procurement-actions.test.ts). Incluyen cantidades con cuatro decimales, renglones repetidos, revisión del remito y rutas cruzadas.
- [SQL de órdenes](../../../../packages/services/src/procurement/procurement-orders-audit.live.test.ts), [empresas en obra compartida](../../../../packages/services/src/procurement/procurement-platform-audit.live.test.ts) y [cierre y reapertura](../../../../packages/services/src/procurement/purchase-order-closure.live.test.ts). Incluyen escrituras simultáneas, contrapruebas por empresa y obra, versión antigua, falta de permisos y stock.
- [Excel](../../../../packages/services/src/report-exports/operational-list-export.test.ts) se volvió a abrir con dos empresas y números iguales. [PDF](../../../../packages/report-pdf/src/operational-list-pdf-layout.test.tsx) se renderizó y se verificaron encabezado, filtros y filas de entrada con varias empresas, una y ninguna.
- [Guía §9.3 y §13.2](../../GUIA_OPERATIVA_BLOQER_V2.md), [ayuda de Compras](../../../../apps/web/features/help/lib/articles/planning-procurement.ts) y ayuda de exportaciones actualizadas. Índice de IA regenerado y verificado. Una omisión de sintaxis transitoria en la ficha de ayuda se corrigió antes de repetir la suite.
- Sin CI, producción, aceptación de usuarios ni prueba con proveedor externo de IA o almacenamiento real. La lectura y el reintento de adjuntos se cubrieron con pruebas aisladas. Las comprobaciones del navegador fueron manuales asistidas con datos ficticios.

## 6. Revisión independiente y continuación

Se revisaron por separado las conexiones, datos, UX y las correcciones. La verificación independiente detectó el caso de depósito inactivo, la pérdida del aviso de adjunto rechazado, el refresco general de inventario y la selección de borradores históricos. Se incorporaron las correcciones. Las pruebas repetidas no se cuentan dos veces.

Sigue cuenta corriente del proveedor y luego carga inteligente desde PDF o imagen, chat y WhatsApp, con permisos por contexto y confirmación explícita.
