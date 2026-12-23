# Integración de Compras, Finanzas y WhatsApp del 22/12/2026

## Base y alcance

Codex revisó el cambio sobre `main` en `41bef9ff` mediante el diff y el inventario de Git con todos los archivos sin seguimiento. Había 385 modificados y 153 nuevos. La base funcional es la [revisión del 19/12](./2026-12-19-ag-06-revision-previa-commit.md) y las decisiones D-111, D-165, D-166 y D-167 del [registro de decisiones](../../00-product/DECISION_LOG.md).

Se agruparon los archivos por responsabilidad principal. Los conteos incluyen 129 de facturas, pagos y documentos, 97 de solicitudes, órdenes y recepciones, 37 de obra y reportes, 33 de WhatsApp y sus dependencias, 29 de IA, 27 compartidos, 124 de pruebas y datos sintéticos, 58 de documentación y ayuda y 4 de configuración. Se revisaron los recorridos de mayor impacto con pruebas y lectura de código. El inventario no acredita la ejecución de cada variante funcional.

## Cambios y regresiones

| Área | Hallazgo y corrección | Evidencia reproducible |
| --- | --- | --- |
| Compras · P2 | Una fila con cantidad modificada o producto elegido podía desaparecer si faltaba la descripción. El formulario conserva la fila, exige completarla y evita estimados parciales. | `purchase-request-form-lines.test.ts` |
| Anticipos · P2 | El detalle devolvía saldo para un anticipo anulado, aunque el total lo excluía. Se conserva el importe original y el disponible queda en cero. | `register-supplier-advance.test.ts` |
| Anticipos · P2 | Un filtro con página fuera de rango ocultaba filas existentes. La página se limita al último resultado después del filtro. | `procurement-orders-audit.live.test.ts` |
| Chat de facturas · P2 | La reanudación aceptaba referencias a análisis de precios que el editor compacto no podía guardar. Se usa el mismo criterio que al guardar y se deriva al editor documental. | `document-intake.live.test.ts` |
| Ingreso documental · P2 | La pérdida de respuesta permitía nuevas escrituras con resultado incierto. Se exige recuperar el estado guardado. Se preserva la propuesta ante la reinstalación de efectos y se reinicia la confirmación al descartar o reabrir. | `supplier-invoice-document-ui.test.ts` |
| Lectura por lote · P2 | Una selección anterior podía enviar una revisión que ya no estaba visible o vigente. Se comprueba la versión, la verificación del original y la posibilidad de editarlo. | `supplier-invoice-document-ui.test.ts` |

La revisión de contratos cubrió Compras, materiales y reportes. La revisión de interfaz cubrió facturas y documentos. La verificación independiente de servicios señaló las diferencias en anticipos y chat. La coordinación corrigió esos servicios, actualizó la guía y la ayuda y cotejó el esquema.

## Esquema y verificación

Se reprodujeron las 90 migraciones en un PostgreSQL descartable, incluidas las dos de vinculación personal y recepción de facturas. La primera comparación detectó cinco nombres físicos distintos de los inferidos por Prisma, un índice existente de conciliaciones y el valor por defecto de la fecha de modificación de membresías de obra. Se alineó el modelo con el SQL ya existente sin reescribir migraciones. La segunda comparación quedó sin diferencias. Un segundo `migrate deploy` no encontró trabajo pendiente. Pasaron los 16 controles de esquema sobre esa base.

El índice de ayuda contiene 861 fragmentos. Las 206 evaluaciones estructurales de IA pasaron con proveedor simulado y herramientas externas apagadas. Los resultados de CI corresponden a la ejecución del commit publicado. El control SQL de Vercel consulta el historial de migraciones, las columnas, las restricciones y los índices de WhatsApp en el destino. Las pruebas locales no acreditan entrega real por Meta, calidad del modelo externo ni aceptación en un teléfono físico.

## Integración previa a producción

En la [primera ejecución de GitHub Actions](https://github.com/simonbravin/bloqer-v2/actions/runs/51212423296) pasaron las regresiones SQL, la restauración, las pruebas unitarias y la compilación. La vista previa de Vercel aplicó las dos migraciones y validó el esquema de WhatsApp. En las pruebas autenticadas hubo ocho fallos antes del límite de tiempo.

En tablet, el selector de proveedor de una nueva orden quedaba reducido a 26 píxeles. La cabecera y la descripción de cada renglón ahora aprovechan dos filas hasta el ancho de escritorio. La prueba exige más de 140 píxeles para el proveedor. Se actualizaron también las interacciones de las pruebas con la paginación, la carga de facturas manuales y de varias órdenes, la cotización y los enlaces a proveedores.
