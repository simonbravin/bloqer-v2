# Auditoría de cierre del plan prioritario · 04/12/2026

Se revisaron dos entregas. En Gantt y R-002, la base fue `349e5a1`, versión del [PR #85](https://github.com/simonbravin/bloqer-v2/pull/85) publicada en producción. Para la recepción de comprobantes por correo, se revisó `00e42c4` en la rama de demo del [PR #84](https://github.com/simonbravin/bloqer-v2/pull/84). Se trabajó sobre dos árboles limpios. El alcance comprendió servicios, filtros y permisos, exportación, recorrido del usuario y reintentos del proveedor.

## Hallazgos corregidos

| ID | Gravedad | Síntoma y corrección |
|---|---|---|
| R-01 | Media | Desde el Gantt de escritorio, el reporte semanal podía abrir otro conjunto de presupuestos y otra moneda. El enlace toma el presupuesto base visible. Al regresar a un corte que abarcaba varios presupuestos, conserva la selección original. |
| R-02 | Media | Con el Libro de obra deshabilitado, la ficha del corte ofrecía comparar contra el físico. Ahora muestra el plan e indica que el Libro de obra está fuera de alcance. Un cero medido se sigue distinguiendo de un dato ausente. |
| R-03 | Media | En la hoja Partidas del Excel, el físico, el plan, el porcentaje pendiente y el desvío eran texto. Los porcentajes usan el tipo y el formato de porcentaje de Excel. El desvío es un número en puntos porcentuales. Un valor ausente deja la celda vacía. |
| I-01 | Media | Un fallo temporal al descargar un adjunto posponía también los archivos siguientes. Se procesan los adjuntos disponibles y se solicita un reintento para recuperar los pendientes. |
| I-02 | Media | Un reintento posterior al archivo manual de un original sin borrador terminaba en error. El receptor reconoce el documento archivado, coteja su huella y conserva el estado elegido por Finanzas. |
| R-04 | Leve | En la dirección predeterminada del reporte, Limpiar podía dejar en pantalla valores editados sin aplicar. Ahora restablece también los controles visibles. |
| R-05 | Leve | El reporte recorría cuatro veces las mediciones del mismo corte para preparar las filas, la cobertura y la evolución. Reutiliza el resultado de la misma consulta. |

No se confirmó ningún hallazgo crítico en los dos recorridos revisados.

## Verificación y seguimiento

En R-002 se verificaron el presupuesto y la moneda del enlace, la vuelta a un corte global, el comportamiento con el Libro deshabilitado, la limpieza de filtros y el cálculo de servicios. La regresión de exportación vuelve a leer el archivo XLSX y comprueba el valor numérico, el formato de porcentaje, los puntos porcentuales, el cero y la celda vacía. [Pruebas de filtros](../../../../apps/web/features/project-progress/lib/project-progress-filters.test.ts) · [Pruebas de la exportación](../../../../packages/services/src/report-exports/project-progress-export.test.ts)

Pasaron 45 pruebas locales de servicios y exportación, cinco de PDF y quince del recorrido de filtros y cronograma. El control de tipos de servicios pasó. La guía, la ayuda y el índice de Bloqer AI reflejan el comportamiento corregido.

El recorrido de correo usa archivos sintéticos y un proveedor simulado. Incluye un lote con una descarga temporalmente fallida, la entrega posterior de ese adjunto y un reintento tras el archivo manual por Finanzas. Pasaron cinco pruebas de integración en PostgreSQL aislado y diecinueve unitarias. El cambio se entrega únicamente en la [rama de demo](https://github.com/simonbravin/bloqer-v2/pull/84).

El [corte del plan](../../PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md#cierre-semanal-gantt-r002) registra la evidencia de producción del PR #85 y las dos verificaciones operativas pendientes de acceso. La publicación original de Gantt y R-002 y las pruebas de esta auditoría corresponden a versiones distintas.
