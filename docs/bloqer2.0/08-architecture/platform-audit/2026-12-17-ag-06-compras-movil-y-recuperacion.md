# Compras · Experiencia móvil y recuperación · 17/12/2026

**Punto 4 en local.** El tablero conserva los ocho indicadores y reúne los accesos de carga según el rol. Una cantidad desconocida se completa a mano. Si una orden tiene varios borradores de factura, el usuario elige el comprobante. En el teléfono, el aviso de guardado permite distinguir cuándo se puede cerrar y cuándo hace falta conservar el original.

## 1. Encargo y base

Codex, revalidación y corrección del [diagnóstico de Compras e IA](./2026-12-16-ag-06-compras-ia.md), punto 4. Se conservaron los cambios anteriores de [permisos](./2026-12-16-ag-06-permisos-y-aprobaciones.md), [recuperación](./2026-12-17-ag-06-reintentos-y-recuperacion.md) y [saldos y stock](./2026-12-17-ag-06-saldos-exportaciones-stock.md). HEAD `main 1995294a` al inicio y al cierre. El árbol inicial tenía 315 cambios y 128 archivos nuevos sin preparar. Se inspeccionaron el diff local, los archivos sin seguimiento, el estado de partida de los recorridos y las correcciones de esta etapa.

Sólo se usaron el servidor de desarrollo local y bases de prueba en loopback. Sin cambios en el ERD, esquema o migraciones, sin commit, push, datos reales ni despliegue.

## 2. Fuentes y alcance

- [Compras](../../02-modules/PROCUREMENT.md), [solicitudes](../../02-modules/PURCHASE_REQUESTS.md), [OC y recepciones](../../02-modules/PURCHASE_ORDERS_AND_RECEIPTS.md), [facturas](../../02-modules/EXPENSES_AND_PAYMENTS.md), [compra a pago](../../05-workflows/PURCHASE_TO_PAY.md) y [permisos](../../00-product/PERMISSIONS_MATRIX.md).
- [Decisiones de arquitectura](../ARCHITECTURE_DECISION_RECORDS.md), [aislamiento](../TENANT_ISOLATION_MODEL.md) y [recuperación documental](../DOCUMENT_INTAKE_RECOVERY_CONTRACT.md). Se preservan las reglas de autorización, asignación, emisión y confirmación previa y el alcance de la copia local del original.
- Se verificó el acceso de una empresa definida, sesión consolidada, obras compartidas, usuario sin membresía y combinaciones de módulos y roles mediante servicios, componentes y pruebas SQL. Los ensayos visuales usaron un usuario ficticio de tipo propietario en Obra Demo Norte.

## 3. Evidencia de recorridos

| Escenario | Resultado |
| --- | --- |
| Tablero → indicador → quitar filtro → recibir | Se conservaron los dos grupos de cuatro indicadores y los listados completos. Las acciones dependen de los módulos, el estado de la obra y las capacidades del usuario. El selector permite iniciar una recepción o retomar un borrador existente. |
| Diez bolsas adjudicadas y diez horas facturadas | El caso previo sugería diez cuando el perfil no podía consultar todas las fuentes. En los [ensayos SQL](../../../../packages/services/src/materials/planning-boards-audit.live.test.ts) se dejó el faltante sin verificar para ese perfil. Los precios y pedidos restringidos siguen protegidos. |
| Orden con factura compartida en borrador y otro borrador propio | [Integración Q-062 y T17](../../../../packages/services/src/procurement/procurement-orders-audit.live.test.ts). Se conserva la reserva y se elige entre los códigos. Una orden con un único borrador sigue accediendo directamente a él. Depósito sin AP no recibe los identificadores. |
| Módulo de presupuestos o permisos faltantes | Las altas que dependen de elegir partidas avisan el impedimento y mantienen el acceso autorizado al listado. Cambiar de rol o módulo durante una carga de chat vuelve a comprobarse antes de guardar. Se preservan las consultas autorizadas de datos previos. |
| Nueva factura con foto de prueba → pérdida de señal → cierre completo de Chrome | Se cortó la red con la pantalla preparada. Se esperó el aviso de guardado, se cerró el navegador y se abrió otro proceso con el mismo perfil. La copia se recuperó con conexión, sin solicitud de lectura hasta tocar **Leer comprobante**. Se interrumpió esa lectura simulada y el original siguió disponible. |
| Chat → cámara → vuelta sin señal | Con la pestaña oculta se eligió una imagen ficticia. El aviso de guardado quedó visible con los datos privados ocultos. Al reabrir, la copia apareció en su obra, desapareció al cambiar a **Sin obra** y pudo retomarse en el destino original sin lectura automática. |
| Acceso local interrumpido, foto excesiva y descarga alternativa | Se ensayó el reintento de acceso al dispositivo y una imagen superior a 3 MiB. Al fallar la preparación, se mostró la opción de descargar. Se rechazó una copia de igual tamaño con contenido distinto y se aceptó el archivo idéntico. |
| Recepción abierta sin red | Se conservó la cantidad en la pestaña, se bloqueó el guardado y al reconectar se habilitó sin enviar. En componentes se verificó que una anulación sin enviar se cierra ante el corte y requiere una nueva acción. |

## 4. Hallazgos y límites

- **GA-AG-06-051 y 073 · P2.** Corregidos los faltantes sugeridos con datos parciales, las altas sin fuentes habilitadas y las rutas de acceso vinculadas. Se conservaron los permisos de aprobación y cierre revisados en el punto 1.
- **GA-AG-06-077 · continuación.** En presencia de varios borradores, la tarea personal ya no elige el más antiguo. El servidor conserva el destino del borrador automático para la actualización autorizada.
- Se detectó que al volver de la cámara sin red la protección del chat ocultaba incluso la confirmación de guardado. Se separó el aviso de la información privada. También se eliminó la contradicción entre poder cerrar con copia confirmada y tener que dejar la ventana abierta.
- **Alcance sin señal.** Para capturar hace falta haber preparado la pantalla con conexión. El aviso de copia guardada protege el archivo original en ese navegador y dispositivo. No garantiza la recuperación de campos aún sin guardar, otro dispositivo, almacenamiento borrado o sesión privada. Reabrir exige conexión, la cuenta, organización, empresa y obra originales y autorización vigente. No hay envío ni emisión al reconectar. La foto o remito de una recepción pendiente de subir debe mantenerse en la pestaña o conservarse en el dispositivo.

## 5. Cambios aplicados

- [Ruta del tablero](<../../../../apps/web/app/(app)/proyectos/[id]/compras/page.tsx>), [acciones e indicadores](../../../../apps/web/features/procurement/components/procurement-dashboard.tsx), [navegación de obra](../../../../apps/web/components/layout/project-workspace-subnav.tsx), [etiquetas adaptables](../../../../apps/web/components/layout/module-subnav.tsx) y [selector de recepción](../../../../apps/web/features/procurement/components/receipt-order-picker.tsx). Los accesos a informes y listados secundarios están en **Consultas y reportes**.
- [Acceso al alta](../../../../apps/web/features/procurement/lib/purchase-entry-access.ts), [orígenes de factura](../../../../apps/web/features/ap/lib/project-invoice-sources.ts), [contexto del chat](../../../../packages/services/src/ap/supplier-invoice-chat.service.ts) y [validación de la operación](../../../../packages/services/src/ap/document-intake-access.ts). Se revisaron las rutas de creación y edición de SC y OC, el listado de facturas y las acciones de Recursos y Materiales.
- [Materiales](../../../../packages/services/src/materials/material-commitment.ts), [recursos](../../../../packages/services/src/resources/project-resource-board.service.ts), [EDT](../../../../packages/services/src/cost-control/cost-control.service.ts), [IA](../../../../packages/services/src/ai/tools/materials-tools.ts) y [formulario](../../../../apps/web/features/procurement/lib/purchase-request-form-lines.ts). Tarjetas, tablas y solicitudes conservan la referencia, sin precargar cantidades no verificadas desde enlaces anteriores.
- [Pendientes](../../../../packages/services/src/field/field-pending.service.ts), [cobertura](../../../../packages/services/src/ap/purchase-order-invoice-coverage.ts), [resumen de OC](../../../../packages/services/src/ap/supplier-invoice-from-po.service.ts), [seguimiento](../../../../apps/web/features/procurement/components/procurement-follow-up.tsx) y [elección de borrador](../../../../apps/web/features/procurement/components/po-billing-next-step-panel.tsx).
- [Carga desde chat](../../../../apps/web/features/bloqer-ai/components/invoice-chat.tsx), [Nueva factura](../../../../apps/web/features/ap/components/supplier-invoice-form.tsx), [copia alternativa](../../../../apps/web/features/ap/components/invoice-offline-copy.tsx), [aviso en recepción](../../../../apps/web/features/procurement/components/receipt-form.tsx) y [sesión](../../../../apps/web/components/providers/app-session-provider.tsx). Se evita una consulta de sesión al recuperar el foco si el navegador informa que está sin red. Al reconectar, el chat y la recuperación de la copia exigen verificar el acceso.
- [Guía operativa](../../GUIA_OPERATIVA_BLOQER_V2.md), [ayuda de Compras](../../../../apps/web/features/help/lib/articles/planning-procurement.ts), [Pendientes](../../../../apps/web/features/help/lib/articles/control.ts), [Finanzas](../../../../apps/web/features/help/lib/articles/finance.ts), [ingreso documental](../../../../apps/web/features/help/lib/articles/document-intake.ts), [asistente](../../../../apps/web/features/help/lib/articles/concepts-reports.ts) e índice local de IA.

## 6. Verificación

**3.008 casos locales aprobados en la selección de cierre.** La selección final no tuvo fallos, cancelaciones ni omisiones. Se cuentan una sola vez las pruebas dirigidas, aunque se hayan repetido durante la corrección. El siguiente detalle distingue las comprobaciones de componentes, la integración con PostgreSQL y las pruebas de navegador.

| Selección | Casos |
| --- | ---: |
| Servicios | 1.681 |
| Web, componentes, acciones, navegación y ayuda | 673 |
| Dominio, validadores, IA y autenticación | 117 + 77 + 88 + 10 |
| SQL de SC, OC, recepción, cierre, saldos, AP, ingreso documental, tableros, inventario y vínculos de WhatsApp | 356 |
| Chrome local con pantallas emuladas y perfiles de prueba | 6 |

**Pruebas reproducibles.** Se seleccionaron 180 archivos de servicios y 97 de web según la [selección previa](./2026-12-17-ag-06-saldos-exportaciones-stock.md#6-verificación), con `node --import tsx --test` o el cargador del monorepo. Para SQL se usó concurrencia uno y se verificó la identidad efectiva de `bloqer_audit_documents_ci` en 127.0.0.1 antes de cargar los casos. Se ejecutaron `procurement-orders-audit`, `procurement-platform-audit`, `purchase-requests-audit`, `purchase-order-closure`, `purchase-order-budget-balance`, `ap-platform-audit`, `document-intake`, `planning-boards-audit`, `inventory-audit` y `whatsapp-link`.

**Prueba visual y recuperación.** [Playwright de Compras](../../../../apps/web/e2e/procurement-mobile.spec.ts) con el piloto autenticado de 127.0.0.1:3178 y `bloqer_ci_pilot`. Se creó un operador sintético adicional con el seed mantenido del proyecto, sin instalar de nuevo el conjunto de datos ni cambiar cuentas existentes. Se revisaron anchos de 320, 360, 390, 768 y 1.280 px, con acciones de al menos 44 px, desborde de página, filtros y diálogo de recepción. Se probó la conservación de la foto cerrando y abriendo Chrome con un perfil temporal aislado. La vuelta de cámara se simuló con eventos de visibilidad en el navegador desconectado. El selector de destino de chat distinguió obra y gasto sin obra. Se usaron archivos ficticios y respuestas locales para evitar envíos. El navegador interno de Codex se usó para inspección visual y entrega del tablero. Las capturas de la corrida final se conservaron localmente en `output/platform-audit/ag-06-local-p4-2026-12-17/`, sin agregarlas al repositorio.

**Control técnico.** TypeScript sin emisión en web y servicios, ESLint sin advertencias en 68 archivos, verificación de los 845 fragmentos del índice actualizado y 4 de 4 evaluaciones estructurales de IA con proveedor simulado. Los controles técnicos quedan fuera de la suma.

**Ejecuciones iniciales.** Se reprodujeron las cantidades sugeridas incorrectas y los accesos faltantes. Se corrigieron los dobles del formulario de recepción y de la carga de facturas, una discrepancia de textos para borradores múltiples y el ancho de los indicadores y botones. Hubo tiempos de espera al compilar rutas y durante un reinicio automático de Next en desarrollo. Se volvieron a ejecutar los casos afectados en la aplicación disponible.

**Lo que queda sin verificar.** No se probaron teléfono físico, cámara nativa, cierre forzado del sistema operativo, navegación privada, borrado de almacenamiento, calidad de OCR de un proveedor real, Meta, correo, CI remoto, producción ni aceptación de operadores. No se realizó una compra ni se emitió o pagó una factura desde el navegador. Los efectos financieros se ensayaron en la base local descartable.

## 7. Revisión independiente

Se distribuyeron por separado los accesos, las cantidades sugeridas y el análisis de recuperación. La verificación independiente revisó el resultado y repitió 85 pruebas que ya están incluidas en las suites. Señaló el caso de archivo incompatible sin señal, textos y permisos de los borradores múltiples, la confirmación de anulación en un corte, la limpieza del selector de recepción y el nombre accesible en móvil. Se ajustaron esos casos y se repitieron los controles.

## 8. Cierre y continuación

El punto 4 queda verificado en local con los límites descritos. Sigue el **punto 5, auditoría integral de Compras e IA**, desde la solicitud hasta la recepción, factura, cuenta corriente y pago. Conviene validar también la cámara y la reapertura en los teléfonos físicos usados en obra. La publicación queda pendiente de autorización.
