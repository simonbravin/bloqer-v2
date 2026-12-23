# Compras e IA · Saldos, facturas consolidadas, exportaciones y stock · 17/12/2026

**Punto 3 verificado en local.** Al emitir una factura por lo recibido de dos órdenes, desaparecen las dos acciones de facturar. Si queda mercadería por entregar, ambas siguen abiertas para recibir. La factura y el pago figuran una sola vez. Una diferencia de precio con las cantidades ya cubiertas se muestra para revisión. Las descargas distinguen la empresa, incluso con numeración repetida.

## 1. Encargo y base

Revalidación y corrección local de AG-06 con dependencias en Campo, AP, IA, Inventario y reportes. Codex sobre `main` en `1995294a` al inicio y al cierre. La base local ya tenía 300 archivos modificados y 125 sin seguimiento al contarlos individualmente. Se compararon el árbol y los archivos locales nuevos con HEAD y con la lectura inicial de los archivos afectados. Se conservaron los cambios anteriores, incluidos [permisos y aprobaciones](./2026-12-16-ag-06-permisos-y-aprobaciones.md) y [recuperación y reintentos](./2026-12-17-ag-06-reintentos-y-recuperacion.md).

Las intervenciones de este punto están identificadas en §§3–6. Sin cambios al esquema, ERD o migraciones. Las dos migraciones de WhatsApp preexistentes corresponden a otra etapa. Sin commit, push, despliegue ni acceso a producción.

## 2. Fuentes y alcance

- [Diagnóstico original](./2026-12-16-ag-06-compras-ia.md), §§4.3, 4.4 y 8. Casos T17, T18 y GA-AG-06-048 a 050. Se volvieron a cubrir percepción y obra de Campo, intervenidas en el punto 1.
- [Compra a pago](../../05-workflows/PURCHASE_TO_PAY.md), [órdenes y recepciones](../../02-modules/PURCHASE_ORDERS_AND_RECEIPTS.md), [gastos y pagos](../../02-modules/EXPENSES_AND_PAYMENTS.md), [inventario](../../02-modules/INVENTORY.md), [reportes](../../02-modules/REPORTING.md) y [notificaciones](../../02-modules/NOTIFICATIONS.md).
- [Permisos](../../00-product/PERMISSIONS_MATRIX.md), [aislamiento](../TENANT_ISOLATION_MODEL.md), [decisiones](../../00-product/DECISION_LOG.md) D-053, D-090, D-095, D-097, D-108, D-111, D-112, D-115, D-130 y D-155, y [esquema Prisma](../../../../packages/database/prisma/schema.prisma). Se mantienen las asignaciones, cantidades e importes existentes.

## 3. Evidencia de recorridos

| Recorrido local | Resultado comprobado |
| --- | --- |
| [T17 y T-stock en PostgreSQL](../../../../packages/services/src/procurement/procurement-orders-audit.live.test.ts) · dos órdenes de diez unidades, una unidad recibida de cada una y factura compartida | El tablero cuenta dos entregas parciales. Entraron dos unidades de stock. Pendientes y Campo pasan de dos órdenes por facturar a cero. La ficha, el seguimiento y la herramienta de IA arrojan $0 pendiente. La deuda, el pago y sus exportaciones registran $20,60 una sola vez, incluidos $0,60 de percepción. Otra empresa de la misma obra no obtiene la factura. |
| Borrador común, emisión parcial y anulación | Las dos órdenes abren el mismo borrador. Emitir deja sólo la orden con una unidad pendiente por $10. La alerta de OC sin factura emitida se detiene. Anular restituye ambas acciones y los avisos que corresponden. Se comprobó destinatario, empresa y obra con datos ficticios. |
| Una unidad de $10 facturada a $9 y otra de $10 a precio completo | No quedan unidades facturables. La diferencia de $1 se conserva para revisión. La vista previa de cierre informa $9 o $10 según la OC y el saldo compartido de $19. No atribuye la totalidad a cada orden ni dispara un falso exceso. Se mantiene el bloqueo del cierre. |
| Empresa, obra o deuda incompatibles | Ante una factura consolidada con empresa u obra alterada en el ensayo, la ficha rechaza la relación. Pendientes y la alerta omiten esa OC, tanto en la sesión de empresa como en los alcances globales probados. Ante una CxP ajena, ficha y listado rechazan su saldo. Depósito sin membresía no accede a la obra y con membresía no recibe el saldo de AP. |
| [T18 de Compras](../../../../packages/services/src/procurement/procurement-platform-audit.live.test.ts), [AP](../../../../packages/services/src/ap/ap-platform-audit.live.test.ts) y Pendientes | A y B con código repetido en una obra compartida, otra obra, obra exclusiva de B, sesión global y de empresa, búsqueda vacía, filtro de otra empresa y otro tenant. Las filas globales identifican empresa. La empresa única se conserva en el encabezado de las salidas operativas. Se leyeron planillas y PDF locales, incluidas razones sociales con el mismo comienzo. |
| Edición de OC → aprobación → recepción → anulación | En el formulario se comprobó el envío con acción simulada. En SQL el servicio rechazó producto de otra empresa, insumo de otra obra, producto inactivo y catálogo deshabilitado. Cambiar a un insumo sin producto generó cero movimientos. Con producto nuevo, sólo ingresó ese producto y la anulación lo dejó en cero. Alterar un ingreso de dos a tres unidades bloqueó la consulta del saldo y la reversión sin efectos parciales. |
| Saldo presupuestario | Alta y edición usan las referencias de material y costo directo de la partida. El cálculo incluye todos los renglones de esa partida una vez, netos de descuentos y sin IVA ni IIBB. Ante un exceso se puede continuar. No se propone una cifra con datos o monedas incomparables. |

## 4. Hallazgos y límites

- **GA-AG-06-077 · T17 · P2.** Se reprodujeron dos órdenes pendientes con todo lo recibido ya facturado y la pérdida del acceso al borrador común. Los consumidores que leían sólo la cabecera omitían las asignaciones. La revisión detectó además el cierre sin comprobantes visibles, la falsa sugerencia por precio y el riesgo de considerar libre una OC si se filtraba antes de validar el vínculo. Corregido y cubierto localmente.
- **GA-AG-06-041 y 068 · T18 · P2.** Las solicitudes y órdenes repetían códigos sin sociedad en los archivos. El mismo problema alcanzaba Pendientes. La lectura del PDF generado mostró que recortar una razón social a 48 caracteres podía hacer indistinguibles dos empresas. Corregido en las salidas detalladas.
- **GA-AG-06-048 · P1, 049 y 050 · P2.** Al cambiar el insumo en el editor podían quedar datos del anterior. Se perdían referencias al editar y el aviso ignoraba el renglón actual. Se comprobaron además la reutilización de un enlace de catálogo al cambiar el origen y un ingreso inconsistente con la recepción. Corregidos en edición, servicio y validación del saldo.
- El stock físico se mantiene por producto y depósito. Un depósito general de empresa puede atender más de una obra autorizada. La obra de cada movimiento se valida contra sus padres. No se redistribuyó inventario ni se regularizaron registros de clientes. La comprobación exacta de cantidad requiere que el movimiento esté vinculado al renglón de recepción.
- D-097 avisa si aún no hubo factura emitida. Pendientes sigue las cantidades recibidas por emitir. D-112 conserva las percepciones fuera de ese indicador. Las notas no agregan unidades. Se conserva la cautela por importes para documentos históricos sin enlace de línea verificable.

## 5. Cambios aplicados

- [Cobertura por orden](../../../../packages/services/src/ap/purchase-order-invoice-coverage.ts) reutilizada por [facturación](../../../../packages/services/src/ap/supplier-invoice-from-po.service.ts), [Pendientes](../../../../packages/services/src/field/field-pending.service.ts) y [alertas](../../../../packages/services/src/procurement/procurement-overdue-alerts.service.ts). La lectura por lotes parte del tenant y los IDs de OC autorizados y valida empresa, obra, proveedor, moneda y orígenes antes de construir enlaces. No se midió rendimiento con tráfico real.
- [Revisión de cierre](../../../../packages/services/src/procurement/purchase-order-closure.service.ts), [panel](../../../../apps/web/features/procurement/components/purchase-order-closure-panel.tsx), [seguimiento](../../../../apps/web/features/procurement/components/procurement-follow-up.tsx), [detalle de facturación](../../../../apps/web/features/procurement/components/po-billing-next-step-panel.tsx) y [herramienta del asistente](../../../../packages/services/src/ai/tools/procurement-tools.ts). La [regularización histórica](../../../../packages/services/src/ap/supplier-invoice-po-reconciliation.service.ts) rechaza asignaciones ya existentes y exige que coincidan partida, deuda y pagos. Se probó con dobles y sin intervenir documentos históricos reales.
- [Exportación operativa](../../../../packages/services/src/report-exports/operational-list-export.service.ts), [membrete](../../../../packages/report-pdf/src/operational-list-pdf-export.service.tsx), [tabla PDF](../../../../packages/report-pdf/src/pdf/project-simple-table-pdf.tsx), [CSV y Excel de Pendientes](../../../../packages/services/src/field/field-pending-export.service.ts), [filas](../../../../packages/services/src/field/field-pending-export-pure.ts) y [PDF de Pendientes](../../../../packages/report-pdf/src/field-pending-pdf-export.service.tsx). En la bandeja global se puede buscar por razón social o código.
- [Ruta de edición](<../../../../apps/web/app/(app)/proyectos/[id]/ordenes-compra/[poId]/editar/page.tsx>), [editor](../../../../apps/web/features/procurement/components/purchase-order-lines-editor.tsx), [saldo proyectado](../../../../apps/web/features/procurement/lib/purchase-order-preview.ts), [servicio de OC](../../../../packages/services/src/procurement/purchase-order.service.ts) y [control del movimiento](../../../../packages/services/src/inventory/inventory-scope.ts). Se conserva la secuencia de confirmación.
- [Guía operativa](../../GUIA_OPERATIVA_BLOQER_V2.md), fichas de [Compras](../../../../apps/web/features/help/lib/articles/planning-procurement.ts), [Finanzas](../../../../apps/web/features/help/lib/articles/finance.ts) y [Pendientes](../../../../apps/web/features/help/lib/articles/control.ts), documentos de órdenes y reportes, y regeneración del índice local de IA.

## 6. Verificación

**3.346 pruebas locales aprobadas, cero fallidas, canceladas, pendientes u omitidas en la selección final.** Los 590 casos de integración SQL están incluidos. La comprobación de esquema figura por separado dentro del total. Se usó PostgreSQL descartable `bloqer_audit_documents_ci` en 127.0.0.1, verificando base, usuario y servidor antes de los lotes. Los indicadores de CI habilitan los ensayos locales. No se ejecutó CI remoto.

| Selección final sin repetir casos | Aprobadas |
| --- | ---: |
| Servicios, 180 archivos | 1.678 |
| Web, 97 archivos de acciones, componentes y ayuda | 663 |
| Dominio, validadores, utilidades y autenticación | 117 + 77 + 86 + 10 |
| IA y PDF | 88 + 32 |
| SQL de OC, solicitudes, AP, ingreso documental, acceso a documentos y vínculos de WhatsApp | 261 |
| SQL de Compras, cierre, ofertas, presupuesto por partida, AR, Tesorería y entregas | 175 |
| SQL de Presupuestos, Contactos, Materiales, Inventario, reportes y cuotas de IA | 126 |
| SQL de aislamiento de IA y permisos de obra | 28 |
| Contratos del esquema de WhatsApp y una lectura de la base local | 5 |

**Reproducción.** Se reutilizaron la [selección inicial](./2026-12-16-ag-06-compras-ia-pruebas.md) y los agregados del [punto 2](./2026-12-17-ag-06-reintentos-y-recuperacion.md#6-verificación). Se incluyeron los tres archivos de pruebas `field-pending-*` de servicios, los dos de `apps/web/features/field` y todos los de `packages/report-pdf/src`. Comando base `node --import tsx --test --test-reporter=spec` con el cargador local del monorepo, concurrencia dos en unitarias y uno en SQL. Ejemplos de regresión adicionales en [interacciones](../../../../apps/web/features/procurement/lib/procurement-interactions.test.ts), [editor](../../../../apps/web/features/procurement/lib/purchase-order-entry.test.ts), [vistas de OC](../../../../apps/web/features/procurement/lib/procurement-read-views.test.ts), [aislamiento](../../../../packages/services/src/field/field-isolation.test.ts), [bandeja](../../../../packages/services/src/field/field-pending-complete.test.ts), [exportación de pendientes](../../../../packages/services/src/field/field-pending-export.test.ts), [Excel](../../../../packages/services/src/report-exports/operational-list-export.test.ts), [PDF operativo](../../../../packages/report-pdf/src/operational-list-pdf-layout.test.tsx), [PDF de pendientes](../../../../packages/report-pdf/src/field-pending-pdf.test.tsx), [lector local](../../../../packages/report-pdf/src/testing/read-pdf-page.ts) y [regularización](../../../../packages/services/src/ap/supplier-invoice-po-reconciliation.test.ts).

**Controles complementarios.** TypeScript sin emisión en servicios, web y report-pdf. ESLint con cero advertencias sobre 39 archivos TypeScript y TSX. Índice regenerado y verificado con 843 fragmentos. Cuatro evaluaciones estructurales de IA aprobadas con proveedor simulado, sin herramientas externas. Las repeticiones de desarrollo, los controles de tipos y las evaluaciones no se suman a las 3.346 pruebas.

**Incidencias al integrar.** Los casos nuevos rompieron dos supuestos de los datos de ensayo sobre el primer número de factura y recepción disponible. Se corrigió la preparación por empresa y se completaron los datos simulados de membresía, deuda y pago. En la [prueba de identidad de WhatsApp](../../../../packages/services/src/communications/whatsapp-link.live.test.ts) un mensaje creado antes de aprobar podía llegar al segundo anterior al vínculo. Se verifican explícitamente el rechazo del segundo anterior y la aceptación a partir del instante autorizado, sin modificar el servicio. Se repitieron los lotes afectados hasta quedar en verde.

**Sin ejecución en esta etapa.** No hubo navegación manual, teléfono físico, pérdida real de señal, carga en producción, aceptación de usuarios ni llamadas reales a Meta, modelos externos o correo. Se probaron las operaciones del servicio, los componentes, la generación de archivos y el resultado de las consultas de IA. La lectura del texto de un PDF no sustituye la revisión visual de maquetación.

## 7. Revisión independiente

El equipo de edición comprobó la interacción de Nueva OC y Editar y el de exportaciones comprobó la salida de archivos. El revisor de datos señaló la regularización de comprobantes ya asignados, el saldo de CxP y el control del renglón de stock. La segunda revisión de verificación, en modo de lectura, detectó el filtrado prematuro de relaciones dañadas, el precio inferior con cantidades completas, la vista previa de cierre y la identificación de empresa en Pendientes. Se incorporaron los controles y se ejecutaron las regresiones locales. Las pruebas de los revisores no se contaron de nuevo.

## 8. Cierre y continuación

Se cierra el punto 3 en el alcance probado. Los siguientes pasos del [orden acordado](./2026-12-16-ag-06-compras-ia.md#8-cierre-y-continuación) son los siguientes.

4. **UX/UI.** Completar GA-AG-06-073 y 051. Revisar accesos según módulos, cantidades sugeridas con información parcial y la elección de destino cuando una orden tiene dos borradores. Hoy Pendientes prioriza el más antiguo y el tablero permite revisar la OC. Probar escritorio, móvil, accesibilidad y recuperación al cerrar sin señal en un teléfono físico.
5. **Auditoría integral local.** Repetir recorridos y regresión de Compras e IA con los cambios finales. Mantener commit y publicación sujetos a autorización posterior.
