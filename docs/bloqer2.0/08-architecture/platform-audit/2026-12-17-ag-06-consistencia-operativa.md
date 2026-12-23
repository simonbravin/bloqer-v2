# Compras e IA · Consistencia operativa · 17/12/2026

## 1. Encargo y base

Corrección local del punto 3 solicitado por el Owner. Codex en `main`, HEAD `1995294ac2b8e3f898f1dc55257264cc6d417baa`. Se revisaron el árbol de trabajo, las diferencias frente a HEAD y los archivos nuevos. Había 360 modificados y 142 sin seguimiento al comenzar. Se conservaron los cambios anteriores, incluidos los del esquema y las migraciones aprobadas previamente. El índice siguió vacío. Este bloque no modificó el ERD ni ejecutó migraciones, commit, push o despliegue.

## 2. Fuentes y alcance

Se retomaron T23, T24, T25, T34, T36 y T37 del [diagnóstico](./2026-12-17-ag-06-auditoria-final-compras-ia.md) y sus [escenarios reproducibles](./2026-12-17-ag-06-auditoria-final-compras-ia-pruebas.md), después de los cierres de [acceso](./2026-12-17-ag-06-accesos-durante-operaciones.md) y [reintentos](./2026-12-17-ag-06-reintentos-y-saldo-revisado.md).

Se usaron el [circuito de compra a pago](../../05-workflows/PURCHASE_TO_PAY.md), [proveedores](../../02-modules/SUPPLIERS.md), [facturas y pagos](../../02-modules/EXPENSES_AND_PAYMENTS.md), el [modelo de dinero](../../03-finance/MONEY_MODEL.md), la [excepción de lectura corporativa](../REQUIRE_PROJECT_IN_TENANT_AUDIT.md) y los [límites documentados de exportación](../DEPLOYMENT_SMOKE_TEST.md). Se comprobó el comportamiento en roles y empresas de prueba. El informe es evidencia local de estas correcciones.

## 3. Evidencia de recorridos

- **Recepciones.** El [cálculo de reservas](../../../../packages/services/src/procurement/receipt-reservations.ts) revisa la orden asociada a la cabecera y la de cada renglón antes de sumar, excluir el borrador propio o devolver referencias. Se controla empresa, obra, proveedor, renglón y cantidad positiva. La [anulación de la OC](../../../../packages/services/src/procurement/purchase-order.service.ts) repite el control bajo bloqueo y sólo libera los borradores verificados. En caso de conflicto, el [aviso de revisión](../../../../apps/web/features/procurement/components/receipt-read-failure.tsx) permite volver a Compras. El asistente usa el lector de recepciones.
- **Adjudicación.** El [identificador de la revisión](../../../../packages/services/src/procurement/quote-award-revision.ts) se calcula con la oferta y los renglones que se mostraron. El [servicio](../../../../packages/services/src/procurement/purchase-request-to-po.service.ts) compara cada oferta bajo bloqueo. El atajo también coteja los renglones libres exactos. Si cambian, se vuelve a revisar y confirmar el conjunto antes de crear órdenes.
- **Exportaciones.** El [lector de listados](../../../../packages/services/src/report-exports/operational-list-export.service.ts) recorre páginas con filtros y orden estables. Si varía el total o se repiten identificadores rechaza la descarga. El detalle de cuentas sin obra está en CSV, y el de facturas en CSV y Excel. Los PDF de listado conservan 90 filas y explicitan cuántas se omitieron. El límite general es 10.000 filas. El informe de antigüedad tiene su propio límite de 350 filas en PDF. En consolidado se identifica la empresa en cada cuenta, incluso en [antigüedad](../../../../packages/report-pdf/src/pdf/aging-pdf.tsx).
- **IA.** [Cuentas por pagar](../../../../packages/services/src/ai/tools/finance-tools.ts) mantiene el total financiero autorizado. Separa la parte sin obra de las obras por moneda antes de recortar el detalle. La etiqueta «Ver cuentas sin obra» describe la parte que abre Finanzas. Una consulta de obra dirige a esa obra. Los [subtotales](../../../../packages/services/src/aging/aging.service.ts) y la antigüedad usan las mismas filas y el mismo criterio de redondeo. En el detalle consolidado viaja el nombre de la empresa.
- **WhatsApp.** El [control del archivo temporal](../../../../packages/services/src/communications/whatsapp-invoice-staging.ts) comprueba el estado terminal y la clave privada exacta. Un reintento firmado del mismo mensaje puede terminar la limpieza de un descarte aunque falte la fecha de almacenamiento. Para transferencias se verifica el reemplazo independiente. Se conserva el original activo. En Nueva factura, un rechazo explícito o cambio de sesión o destino oculta el formulario y revoca la URL del original. Si se pierde la conexión se conserva el archivo y la copia local cifrada.
- **Celular.** El [servicio de cuentas](../../../../packages/services/src/ap/payable.service.ts) lee una instantánea en lotes de 500. Los indicadores cuentan todas las cuentas accesibles del ámbito. Filtro, búsqueda y orden se aplican antes de paginar. Se envían hasta 200 tarjetas por página. Los [cuatro indicadores](../../../../apps/web/features/ap/components/payables-field-view.tsx) también son filtros. En consolidados la empresa figura en tarjetas, tabla y detalle y se puede buscar en la vista móvil.

## 4. Hallazgos y estado

| ID del diagnóstico · P2 | Comprobación local | Resultado |
| --- | --- | --- |
| GA-AG-06-002 · T23 | [Reservas](../../../../packages/services/src/procurement/procurement-orders-audit.live.test.ts) cruzadas y cantidades inválidas en borradores. Consulta, edición y anulación. | Se bloquea la operación sin alterar los datos históricos. Una anulación válida sí libera las reservas. |
| GA-AG-06-076 · T24 | [Oferta](../../../../packages/services/src/procurement/purchase-requests-audit.live.test.ts) con precio modificado o nuevo renglón cotizado, por atajo y matriz. | Se pide otra revisión. El cambio de una oferta evita una adjudicación parcial no confirmada. |
| GA-AG-09-028 · T25 | [101 registros](../../../../packages/services/src/ap/ap-platform-audit.live.test.ts), otra empresa con el mismo código, otra obra y otra organización. [PDF leídos después de renderizar](../../../../packages/report-pdf/src/corporate-ap-pdf.test.tsx). | 101 de 101 en la empresa y 102 en el consolidado. Los PDF de listado con 501 y 101 resultados informan 411 y 11 omitidos. |
| GA-AG-09-028 · T34 | Herramienta real de IA contra SQL, límite de una fila, dos monedas, dos empresas, acceso denegado y decimales heredados. | 200 ARS generales se separan en 100 de obras y 100 sin obra. Dos saldos de 1,005 dan 2,01 en la IA y el informe. |
| GA-AG-13-013 · T36 | [Recepción firmada](../../../../packages/services/src/communications/whatsapp-link.live.test.ts), baja de acceso, eliminación fallida y reintento. | El descarte queda oculto. Sólo se elimina la copia temporal elegible. Una transferencia en curso conserva el original. |
| GA-AG-09-028 · T37 | 500 saldadas y una pendiente posterior. Búsqueda del último código, empresas, obra y consolidado. | Se ve la pendiente. Las saldadas se recorren en páginas de 200, 200 y 100 sin repetir cuentas. |

## 5. Cambios de uso

Se actualizaron la [guía operativa](../../GUIA_OPERATIVA_BLOQER_V2.md) y las fichas de [Compras](../../../../apps/web/features/help/lib/articles/planning-procurement.ts), [Finanzas](../../../../apps/web/features/help/lib/articles/finance.ts), [asistente](../../../../apps/web/features/help/lib/articles/concepts-reports.ts) y [WhatsApp](../../../../apps/web/features/help/lib/articles/whatsapp.ts). No se agregaron campos persistidos, estados ni dependencias.

## 6. Verificación

Sobre el árbol local, las pruebas seleccionadas se ejecutaron con Node y tsx, en serie para SQL. Se usó PostgreSQL de ensayo en `127.0.0.1:5432`, base `bloqer_audit_documents_ci`. Se verificaron destino, identidad y base efectiva antes de escribir datos sintéticos. No se usó una instancia remota. El inventario parte de la [selección del diagnóstico](./2026-12-17-ag-06-auditoria-final-compras-ia-pruebas.md) y el cierre anterior. Se incorporaron las pruebas de limpieza y PDF, los escenarios de oferta y las comprobaciones de integridad de facturas. Se cuentan casos únicos de las corridas completas y sus ampliaciones, sin sumar repeticiones dirigidas.

| Grupo | Pasaron | Evidencia |
| --- | ---: | --- |
| Servicios | 2.267 | Incluye 32 con condiciones de React Server y la [protección del original](../../../../packages/services/src/communications/whatsapp-invoice-staging.test.ts). |
| Web | 974 | 970 de la selección inicial, tres con React Server y el caso añadido de [tabla y tarjetas con códigos repetidos](../../../../apps/web/features/finance/lib/financial-interactions.test.ts). Incluye [Materiales](../../../../apps/web/features/schedule/lib/schedule-interactions.test.ts), ayuda, reselección de oferta y [rechazo al recuperar el foco](../../../../apps/web/features/ap/lib/supplier-invoice-document-ui.test.ts). |
| Dominio, validadores, utilidades, autenticación e IA | 379 | 117, 78, 86, 10 y 88 casos respectivamente. |
| Reportes PDF | 36 | Cuatro pruebas de utilidades y 32 de documentos, incluida la lectura de los PDF de listado y antigüedad. |
| Integración del circuito | 469 | Compras, cuenta corriente, documentos, IA, WhatsApp y subcontratos. Se repitieron 230 casos de cuatro archivos tras los últimos ajustes de reservas y exportación. |
| Integración de módulos relacionados | 237 | Presupuestos, materiales, inventario, tesorería, informes, cobranzas, acceso y costos. |
| Aislamiento SQL | 34 | D-111, IA y membresías. Se repitió después de la regresión de Compras. |
| Regresión SQL adicional | 27 | [Compras](../../../../packages/services/src/procurement/procurement-regression.live.test.ts), [renglones de ofertas](../../../../packages/services/src/procurement/quote-line-offer.live.test.ts) e [integridad de facturas](../../../../packages/services/src/ap/supplier-invoice-integrity.live.test.ts). |
| Esquema de WhatsApp | 5 | Verificación de la estructura local existente, una con PostgreSQL. |
| Navegador | 2 | [T37 en Chrome](../../../../apps/web/e2e/workspace-navigation.spec.ts) con Playwright, a 360 y 768 px. |
| **Total local** | **4.430** | **767 integraciones SQL**, más el control del esquema contado aparte dentro de las 4.430. |

**Incidencias y repeticiones.** Los primeros controles de tipos detectaron contratos de prueba de adjudicación pendientes de actualizar y una compilación intermedia mientras cambiaba la lectura de saldos. Se corrigieron y se repitieron sobre la versión completa.

Antes de abrir Chrome, el ensayo D-111 encontró cinco facturas sintéticas de 242 en la misma obra A1 que el caso de 10 millones. La [preparación de Compras](../../../../packages/services/src/procurement/fixtures/procurement-regression.ts) ahora usa otra obra y partida. La [prueba de aislamiento](../../../../packages/services/src/ai/d111-scoped-live.test.ts) contrasta cada página, ID e importe con una consulta de control de A1 por organización, empresa y obra. Verifica expresamente la cuenta de 10 millones y la ausencia de la de A2. El control de integridad adicional comparaba costo devengado con deuda bruta. Se separó el ajuste de deuda con IVA de −48,40 del efecto neto en costo de −40,00 según [D-095](../../00-product/DECISION_LOG.md#d-095--committed-y-saldo-de-partida-usan-neto-sin-iva). Se mantuvo el cálculo del producto.

**Controles del árbol.** TypeScript sin emisión en servicios, validadores, web y reportes PDF. ESLint sin advertencias en los archivos TypeScript de esta corrección. Compilación local de Next.js con webpack y servicios externos desactivados. Verificación de diferencias con `git diff --check HEAD`. Índice de ayuda regenerado y verificado con 854 fragmentos. Por separado, las 206 evaluaciones estructurales de IA con proveedor simulado y herramientas externas desactivadas pasaron sin advertencias.

**Navegador y límites.** La prueba se ejecutó en el servidor temporal de Playwright en el puerto 3187. Se probó cambiar filtros, buscar sin resultados, recuperar una factura, recargar con el filtro y búsqueda, abrir el detalle de esa obra y comprobar que la cuenta no aparece en Finanzas sin obra. Las primeras capturas mostraban dos distintivos de vencimiento. Se dejó uno, se priorizó el saldo y se repitió la prueba con comprobación de la etiqueta, moneda y ancho. Se inspeccionaron las capturas de 360 y 768 px. Se verificaron el estado seleccionado, el saldo con moneda, la ausencia de desborde horizontal y el acceso al botón «Ver cuenta» sobre la barra inferior al desplazarse. Los archivos `cuentas-360.png` y `cuentas-768.png` quedaron en los resultados locales de Playwright en `output/platform-audit/ag-06-local-operaciones-p3-2026-12-17/d111-view/`.

No hubo casos omitidos por el ejecutor en las selecciones informadas. No se midió la latencia sobre carteras masivas. El servidor aún recorre el conjunto autorizado por lotes en cada búsqueda. No se validaron un teléfono de obra físico, lector de pantalla, Meta, R2, modelo real, CI remoto, piloto de operadores o producción. La recuperación de un descarte interrumpido requiere que llegue el reintento firmado del mensaje o una recuperación autorizada desde la web con su identificador. No hay un barrido periódico nuevo. Revocar un enlace no retira un archivo ya descargado o abierto en otra pestaña.

## 7. Revisión independiente

Se distribuyó la implementación entre reservas y adjudicación, exportaciones, y WhatsApp y acceso al original. La coordinación integró IA, lectura de saldos, vistas de cuentas, pruebas SQL, navegador y documentación. El revisor independiente de verificación inspeccionó código y cobertura sin ejecutar pruebas. Señaló el manejo de conflictos en las pantallas, la liberación de reservas al anular, los rótulos de empresa y el redondeo de decimales heredados. Se incorporaron sus observaciones. La coordinación verificó también la corrección final en el CSV y el PDF de antigüedad.

## 8. Cierre y continuación

T23, T24, T25, T34, T36 y T37 quedan corregidos y verificados localmente con los límites indicados. Se mantiene [Q-106](../../00-product/OPEN_QUESTIONS.md#q-106--detalle-del-aviso-de-pago-para-compras) sobre qué detalle del pago corresponde mostrar a Compras. Continúa el punto 4 del diagnóstico, con revalidación del conjunto final, dos sesiones de empresas distintas y un teléfono de obra. La preparación de salida debe comprobar el esquema ya aprobado. La publicación queda pendiente de autorización.
