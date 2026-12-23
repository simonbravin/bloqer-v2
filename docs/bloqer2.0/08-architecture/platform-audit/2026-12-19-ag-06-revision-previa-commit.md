# Compras e IA · Revisión del código local del 19/12/2026

## 1. Encargo y base

Auditoría de cambios con corrección, solicitada por el Owner antes de versionar. Codex revisó `main` sobre `1995294ac2b8e3f898f1dc55257264cc6d417baa`. Se cotejaron `git diff HEAD` y los archivos nuevos con `git ls-files --modified --others --exclude-standard`. Al inicio había 391 archivos modificados, 153 nuevos y el índice vacío. El alcance es el circuito de Compras e IA desarrollado en este árbol y los consumidores afectados. Es una selección por riesgo, no una certificación de todo el ERP.

El trabajo se hizo en local. Las dos migraciones de WhatsApp y el cambio de Prisma ya estaban en el árbol. Se verificó el esquema de prueba sin modificarlo. No se accedió a producción ni se hizo commit, push o despliegue.

## 2. Fuentes y alcance

Se retomó la [revalidación del 17/12](./2026-12-17-ag-06-revalidacion-compras-ia.md) con sus identificadores y el [inventario de regresión](./2026-12-17-ag-06-auditoria-final-compras-ia-pruebas.md). Se contrastaron [Compras](../../02-modules/PROCUREMENT.md), [facturas y gastos](../../02-modules/EXPENSES_AND_PAYMENTS.md), [avisos](../../02-modules/NOTIFICATIONS.md), [permisos](../../02-modules/USERS_AND_PERMISSIONS.md) y [compra hasta el pago](../../05-workflows/PURCHASE_TO_PAY.md) con D-069, D-070, D-111, D-158, D-165, D-166 y D-167 del [registro de decisiones](../../00-product/DECISION_LOG.md).

Se agruparon los casos por causa y efecto observable. **Crítica** indica que el defecto debería impedir la publicación por autorización incorrecta en una operación, lectura o envío (P1 del procedimiento). **Media** corresponde a P2 y **leve** a P3. Ninguna prueba demostró pérdida financiera irreversible o un incidente real de clientes.

## 3. Evidencia de recorridos

- Carga y corrección de factura de obra o empresa, con y sin OC. Se revisaron la selección del proveedor, el guardado manual, la recuperación con la misma clave, el reparto, el reemplazo, la emisión, la anulación y los efectos en cuentas por pagar.
- Pago y anticipos. Un segundo proceso retuvo la fila del proveedor, documento, cuenta o movimiento. La prueba esperó la contención real en PostgreSQL, retiró el permiso y liberó el bloqueo. Se cotejaron estado, importes, movimientos, vínculos y auditorías antes y después. Se repitió la operación con acceso restituido.
- Avisos de Tesorería y Compras. Se comprobaron alcance por empresa y obra, cambios de rol, módulo y modo de asignación, contador, campana, listado, lectura y entrega de correo simulada.
- IA y WhatsApp. Se simuló un cambio de acceso durante la espera de cuota y un corte tras escribir bytes en almacenamiento privado. Se observaron las llamadas al proveedor de prueba y la conservación de originales aceptados.

## 4. Hallazgos corregidos

| Prioridad | Referencia | Falla reproducida y resultado de la corrección |
| --- | --- | --- |
| Crítica | C1 · T41 | Al revertir un anticipo o su devolución, se podía perder el permiso durante la escritura del movimiento. El servicio de [reversas](../../../../packages/services/src/ap/register-supplier-advance.service.ts) vuelve a validar después de las esperas y antes de confirmar los efectos. |
| Crítica | C2 · T20 | El [registro de gastos](../../../../packages/services/src/ap/register-ap-expense.service.ts) podía finalizar tras desactivar cuentas por pagar o Compras mientras se esperaba al proveedor o la cuenta. Se revalidan los módulos de la operación en el alta y la recuperación, incluso si un anticipo cubre el pago. |
| Crítica | C3 · T20 | La [factura con OC](../../../../packages/services/src/ap/supplier-invoice.service.ts), el [reparto y pago consolidado](../../../../packages/services/src/ap/project-order-invoice.service.ts) y el [reemplazo](../../../../packages/services/src/ap/supplier-invoice-replacement.service.ts) tenían rutas que terminaban con permisos o módulos vencidos. Las pruebas cubren alta, vinculación, emisión, anulación, reparto, cobertura total por anticipos y reemplazo con borrador existente. La pérdida de acceso al vincular el reemplazo revierte también la anulación de la original. |
| Crítica | C4 · T09 | La recuperación o repetición del [borrador manual](../../../../packages/services/src/ap/supplier-invoice.service.ts) podía devolver la factura tras deshabilitar el módulo durante la espera por la clave del intento. El control se realiza después de adquirirla. La misma clave sigue recuperando un solo registro con permiso vigente. |
| Crítica | C5 · GA-AG-01-008, T31, T32 y T43 | Quien dejaba de poder pagar conservaba el aviso «Listo para pagar». También se reprodujo un cambio de acceso general a acceso por asignación con el modo anterior en caché. [Campana y bandeja](../../../../packages/services/src/notifications/notification.service.ts) y [correo](../../../../packages/services/src/notifications/notification-email.service.ts) distinguen la audiencia de Finanzas del detalle comercial de Compras y comprueban la obra vigente. |
| Crítica | C6 · T28 | Cuando se retiraba la asignación durante la espera de cuota, el [chat de Compras](../../../../packages/services/src/procurement/procurement-chat.service.ts) alcanzaba a enviar el texto al proveedor simulado. Se comprueba el acceso otra vez antes de transmitir. La prueba exige cero llamadas. La cuota interna pudo haberse admitido antes del rechazo. |
| Media | M1 · T06 | Un gasto repetido con otras notas o notas internas devolvía éxito aunque conservaba el texto original. La [comparación del reintento](../../../../packages/services/src/idempotency/idempotency.ts) ahora rechaza esa diferencia. |
| Media | M2 · GA-AG-13-013, T36 | Si se perdía la respuesta a la escritura y se revocaba el vínculo, el adjunto podía quedar sin marca de almacenamiento o descarte. El [reintento firmado](../../../../packages/services/src/communications/whatsapp-inbound.service.ts) permite [descartar la reserva inconclusa](../../../../packages/services/src/communications/whatsapp-invoice-receipt.ts) y limpiar sólo la copia temporal. |
| Media | M3 · T32 | Un cambio a sólo avisos dentro de la aplicación durante un envío pendiente podía dejar salir el correo. Se comprueba el [canal de la empresa](../../../../packages/services/src/notifications/notification-email.service.ts) también antes del envío y en reintentos. Una falla al leer la configuración conserva el aviso interno sin habilitar correo. |
| Media | M4 · T44 | La [API de la campana](../../../../apps/web/app/api/notifications/bell/route.ts) descartaba el estado y la acción actual de aprobación calculados para la OC. Ahora transmite la decisión del servicio, incluida la ausencia de una acción permitida. |
| Media | M5 · T27 | Al revisar un pago de empresa tras un cambio de saldo faltaba el proveedor. El [diálogo](../../../../apps/web/features/ap/components/register-company-payment-dialog.tsx) lo lleva al [formulario](../../../../apps/web/features/ap/components/payment-form.tsx) como dato obligatorio. |
| Leve | L1 · T45 | El [selector de órdenes recibidas](../../../../apps/web/features/ap/components/received-order-line-picker.tsx) pedía OC en ARS para un comprobante en USD. El texto usa la moneda seleccionada. El filtro del servicio ya era correcto. |

Las carencias de control final en reversas, gastos y facturas, la comparación de notas, el canal, la campana y el texto fijo de moneda tienen antecedentes en HEAD. La recepción personal de WhatsApp, la recuperación manual y la interpretación desde el chat pertenecen al desarrollo local. En los casos con varias versiones del flujo, se atribuye el defecto al recorrido reproducido sin asignarle una fecha de introducción.

## 5. Cambios aplicados

Se reutiliza una sola consulta de [módulos por comprobación transaccional](../../../../packages/services/src/ap/ap-integrity.ts) para cuentas por pagar, Compras y Tesorería. La [selección de una OC](../../../../packages/services/src/ap/invoice-order-allocations.ts) conserva el permiso correspondiente. La [audiencia de pago](../../../../packages/services/src/notifications/payment-notice.ts) se comparte entre [generación](../../../../packages/services/src/ap/ap-notifications.service.ts), lectura y envío. El [filtro de obra](../../../../packages/services/src/security/access.ts) consulta el modo y la asignación vigentes para los avisos de pago. Se mantienen el alta automática por recepción y las reglas existentes de edición de cabecera, redondeo y confirmación.

Se actualizó la [guía](../../GUIA_OPERATIVA_BLOQER_V2.md) y la ayuda de [avisos](../../../../apps/web/features/help/lib/articles/control.ts), [pagos](../../../../apps/web/features/help/lib/articles/finance.ts) e [ingreso documental](../../../../apps/web/features/help/lib/articles/document-intake.ts). Se regeneró y comprobó el índice de conocimiento. No se incorporaron campos, reglas financieras, estados, paquetes ni servicios externos.

## 6. Verificación

Node 22.23.2, `node --test --test-reporter=spec` y el cargador local de cada paquete. Se verificaron base, usuario, IP de loopback y ambas URL antes de usar las pruebas de integración sobre PostgreSQL desechable. La variable CI sólo habilitó el entorno aislado local. Cada archivo de integración se ejecutó en serie. No se usaron documentos de clientes.

| Bloque | Aprobadas | Fallidas | Omitidas |
| --- | ---: | ---: | ---: |
| Servicios TS y MTS | 2.269 | 0 | 0 |
| Web TS y MJS | 993 | 0 | 0 |
| Dominio, validadores, utilidades, autenticación, IA y PDF | 415 | 0 | 0 |
| SQL de Compras, AP y chat web | 247 | 0 | 0 |
| SQL de documentos, notificaciones, órdenes, cuotas, obras, permisos, reportes y costos | 260 | 0 | 0 |
| SQL de presupuesto, directorio, materiales, inventario, caja, cobranzas y subcontratos | 203 | 0 | 0 |
| SQL de aislamiento de IA y membresías | 34 | 0 | 0 |
| SQL de regresión de Compras, cotizaciones y facturas | 27 | 0 | 0 |
| SQL de recepciones en cronograma | 3 | 0 | 0 |
| SQL de vínculos personales y recepción de WhatsApp | 30 | 0 | 0 |
| Verificación del esquema WhatsApp, cuatro controles y una lectura real | 5 | 0 | 0 |
| **Total sin repeticiones** | **4.486** | **0** | **0** |

Se contaron 449 archivos de pruebas sin base y 804 casos de integración SQL, además de los cinco controles de esquema. La selección parte del inventario del 17/12, con las pruebas de subcontratos, recuperación de resúmenes, avisos de RFI y el filtro `receipt` de cronograma. Se volvieron a ejecutar las pruebas directamente afectadas tras la limpieza de código, entre ellas 721 de servicios, las 247 del bloque principal, 117 de integraciones relacionadas y 27 de regresión de Compras. Se contabiliza una sola vez cada caso.

**Regresiones reproducibles.** En la base aislada se pueden seleccionar por nombre con `--test-name-pattern` y el procedimiento del inventario. Las variantes nuevas fallaron antes de las correcciones. Los casos financieros verifican tanto el rechazo durante el bloqueo como el camino autorizado.

| Prueba mantenida | Qué cubre |
| --- | --- |
| [Órdenes y recepciones](../../../../packages/services/src/procurement/procurement-orders-audit.live.test.ts) | T41 de anticipo y devolución, T20 de alta, vinculación, emisión, anulación, reparto y cobertura total |
| [Cuentas por pagar](../../../../packages/services/src/ap/ap-platform-audit.live.test.ts) | T06 de notas, T09 de recuperación y reintento, T20 de gastos y reemplazo, T43 de visibilidad y asignación |
| [Entrega de notificaciones](../../../../packages/services/src/notifications/notification-delivery-audit.test.ts) | T32 de canal, detalle comercial y revocación, T43 de cambio de rol |
| [Compras desde el chat](../../../../packages/services/src/procurement/procurement-platform-audit.live.test.ts) | Retiro del acceso durante la espera de cuota, `withholds request text` |
| [WhatsApp](../../../../packages/services/src/communications/whatsapp-link.live.test.ts) | T36 de carga interrumpida y repeticiones concurrentes |
| [Campana](../../../../apps/web/components/layout/notification-bell.test.ts) y [formularios financieros](../../../../apps/web/features/finance/lib/financial-interactions.test.ts) | T44 de aprobación pendiente, resuelta o sin acceso, T27 de proveedor en la revisión del saldo y T45 de moneda del comprobante |

**Controles adicionales.** Se verificaron TypeScript de servicios y web, ESLint de los archivos TypeScript del cambio según la configuración de cada paquete y espacios en blanco. El índice de IA contiene 860 fragmentos. Pasaron por separado 206 de 206 evaluaciones estructurales con proveedor simulado y herramientas externas deshabilitadas. Estas evaluaciones no miden precisión del modelo real.

La compilación local de Next.js con webpack terminó con código 0 y generó 116 de 116 páginas estáticas. Se deshabilitaron integraciones y se usó una URL de base ficticia. La compilación advirtió que la convención de archivo `middleware` está deprecada. La migración global a `proxy` queda separada de esta revisión porque alcanza la sesión de todas las rutas. Se preservaron los cambios locales previos del archivo de tipos generado por Next.js.

**Incidencias de ejecución.** Se repitieron validadores con el cargador declarado por el paquete y la indexación desde el directorio de IA. Se excluyó de ESLint el archivo generado `next-env.d.ts`, ya ignorado por su configuración. No se cambió una regla para hacer pasar las pruebas.

## 7. Revisión independiente

Las revisiones de datos, contratos y UX detectaron las esperas transaccionales, la pérdida de respuesta en almacenamiento y los datos descartados en interfaz. La verificación independiente amplió los escenarios al cambio de modo de acceso entre instancias, el bloqueo por clave de factura y el módulo de Compras durante la vinculación y el cierre. El coordinador reprodujo los casos de servicio y ejecutó la regresión. La revisión de interfaz usó pruebas de componentes y de su contrato HTTP. No se ejecutó una sesión visual nueva ni una prueba en teléfono físico.

## 8. Cierre y continuación

Las doce causas agrupadas quedaron corregidas y probadas localmente. El reintento firmado de WhatsApp es necesario si la escritura quedó interrumpida sin constancia de su resultado. No se incorporó una tarea periódica de limpieza. No se probó entrega real de Meta, almacenamiento remoto, correo, bancos ni proveedor de IA.

El siguiente paso es revisar el conjunto a versionar. Antes de servir esta versión se deben comprobar en el destino las dos migraciones ya aprobadas de [vinculación](../../../../packages/database/prisma/migrations/20261216120000_whatsapp_user_links/migration.sql) y [recepción](../../../../packages/database/prisma/migrations/20261216150000_whatsapp_invoice_receipts/migration.sql), incluso con WhatsApp apagado. El resultado local no acredita el estado de producción, la aceptación por operadores ni la ejecución del CI remoto.
