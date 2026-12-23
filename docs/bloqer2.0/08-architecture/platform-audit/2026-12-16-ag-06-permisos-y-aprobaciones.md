# Compras e IA · Permisos, seguridad y aprobaciones · 16/12/2026

**Punto 1 corregido y verificado en local.** Se cerraron los seis hallazgos de [autorización y confirmación](./2026-12-16-ag-06-compras-ia.md#41-autorización-y-confirmación) en los escenarios detallados abajo. Pasaron 3.217 pruebas. Sigue pendiente resolver los reintentos y la recuperación de archivos antes de considerar una publicación.

## 1. Encargo y base

Revalidación con corrección autorizada por el responsable del producto. Codex, AG-06 con cruces de AG-07, AG-09, AG-10, AG-12 y AG-13. [Diagnóstico](./2026-12-16-ag-06-compras-ia.md) y [reproducciones T01 a T19](./2026-12-16-ag-06-compras-ia-pruebas.md). La prioridad y la atribución previa de los hallazgos se conservan en el diagnóstico.

La base y el final comparten `main` en `1995294ac2b8e3f898f1dc55257264cc6d417baa`. Se revisaron el diff contra HEAD, el contenido local y los archivos nuevos. El árbol inicial ya incluía 258 archivos modificados y 111 sin seguimiento, entre ellos el rediseño y la integración de WhatsApp. El diff completo incluye ese trabajo. Los cambios de esta entrega se identifican por recorrido en §§3 a 5. Se conservaron el esquema y las migraciones existentes. Sin commit, push, migración, despliegue ni acceso a producción.

## 2. Fuentes y alcance

- [Compra a pago](../../05-workflows/PURCHASE_TO_PAY.md), [solicitudes](../../02-modules/PURCHASE_REQUESTS.md), [órdenes y recepciones](../../02-modules/PURCHASE_ORDERS_AND_RECEIPTS.md), [facturas y pagos](../../02-modules/EXPENSES_AND_PAYMENTS.md), [estados](../../01-domain/STATE_MACHINES.md) y [BR-APR-005](../../01-domain/BUSINESS_RULES.md).
- [Matriz de permisos](../../00-product/PERMISSIONS_MATRIX.md), [rutas](../PERMISSIONS_ROUTE_MATRIX.md), [aislamiento](../TENANT_ISOLATION_MODEL.md), [esquema vigente](../../../../packages/database/prisma/schema.prisma) y [decisiones](../../00-product/DECISION_LOG.md) D-053, D-056, D-069, D-072, D-090, D-105 a D-107, D-111, D-112, D-154, D-155 y D-166.
- [Recuperación documental §5](../DOCUMENT_INTAKE_RECOVERY_CONTRACT.md), [chat web](../BLOQER_AI_INVOICE_CHAT_PROPOSAL.md) y [recepción por WhatsApp](../WHATSAPP_INVOICE_INTAKE.md). Se incluyeron las consultas de Campo y las cobranzas porque compartían el riesgo de sustituir la obra solicitada o de combinar permisos de ámbitos distintos.
- Se contrastaron propietarios, administradores, jefes de proyecto, Compras, Tesorería, capataces y lectores, entre otros. Las pruebas incluyen organizaciones distintas, empresas A y B, obras propias y compartidas, selección global, obras activas y canceladas, roles individuales y combinados, módulos deshabilitados y revocaciones durante una espera. La cobertura específica varía por recorrido.

## 3. Evidencia de recorridos

| Caso del diagnóstico | Interacción y control | Resultado comprobado en local |
| --- | --- | --- |
| T05 · Pagos | Compras + Lector ante una deuda corporativa de $100. Repetición después de quitar permisos o desactivar la empresa mientras un pago espera. | Se denegaron el pago de $40, la anulación, el anticipo, el pago inmediato y la edición corporativa sin atribución suficiente. Las carreras de pago rechazadas mantuvieron deuda y caja. Se conservaron las acciones autorizadas de empresa y obra. [Pruebas de pagos](../../../../packages/services/src/ap/ap-platform-audit.live.test.ts). |
| T19 · Órdenes y solicitudes | Se abrió una orden por $10 y se cambió a $20. También se editó sin cambiar el importe, se devolvió y reenvió, y se revocó al aprobador durante la espera. | Ninguna revisión vencida permitió comprometer el costo. La revisión nueva permitió continuar. Entre dos ediciones de una solicitud se conservó la primera válida. [OC](../../../../packages/services/src/procurement/procurement-orders-audit.live.test.ts), [solicitudes](../../../../packages/services/src/procurement/purchase-requests-audit.live.test.ts) y [cierre y reapertura](../../../../packages/services/src/procurement/purchase-order-closure.live.test.ts). |
| T03 · Adjudicación | Empresa desactivada después de cotizar. Adjudicación simple y por lote en obra propia y compartida. | Las cuatro combinaciones rechazaron crear órdenes o reservar importes. La adjudicación autorizada posterior a la reactivación sí se completó. [Pruebas de adjudicación](../../../../packages/services/src/procurement/purchase-requests-audit.live.test.ts). |
| T07 y T08 · Factura directa | Se redujo el límite de $2.000 a $1.000 mientras esperaba la emisión por $1.500. Se probó además $980 más 3 % de percepción de IIBB. | La factura quedó en borrador sin deuda. El control reconoce $1.009,40 en alta, edición y emisión. En contexto global se aplicó la política de la empresa de cada factura, incluso en la misma obra compartida. [Pruebas de facturación](../../../../packages/services/src/ap/ap-platform-audit.live.test.ts). |
| T01 · Documentos | Capataz asignado a una obra con una solicitud y un PDF de cotización. | Se preservó el acceso a la evidencia de la solicitud. Se ocultaron el archivo comercial y los precios indexados. El actor autorizado pudo consultar la oferta. [Pruebas de Compras](../../../../packages/services/src/procurement/procurement-platform-audit.live.test.ts). |
| T10 y T16 · Ingreso documental | Se cambió el acceso durante la espera por el ingreso o el proveedor. Se probó perder obra, empresa, membresía, cuenta, organización o módulos. | Se rechazaron las operaciones sin permiso y se preservó el original. Una revisión posterior autorizada generó un solo borrador. Con Cuentas por pagar inactivo se denegaron nuevas descargas del ingreso pendiente y se conservó el acceso histórico permitido al original emitido. [Pruebas de ingreso](../../../../packages/services/src/ap/document-intake.live.test.ts). |
| T12 · Privacidad | Ingreso personal de WhatsApp antes de confirmar. | Otro administrador no recibió un aviso con el nombre del archivo privado. [Pruebas del vínculo](../../../../packages/services/src/communications/whatsapp-link.live.test.ts). La limpieza de copias temporales se trata por separado. |
| T15 · Campo e IA | Dos obras autorizadas con tareas y pendientes distintos. Cambio explícito de obra, cancelación y contexto de otra organización. | Los ítems y conteos correspondieron a la obra pedida. Si dejó de estar disponible, el asistente no sustituyó sus datos por los de otra. [Pruebas de aislamiento](../../../../packages/services/src/ai/live-isolation.test.ts). |

## 4. Hallazgos y estado

| ID | Causa confirmada y alcance del cierre |
| --- | --- |
| P1 · GA-AG-09-001 | Se combinaba la lectura corporativa de un rol con la edición de obra de otro. Corregido en pagos y en el permiso corporativo equivalente de cobranzas. |
| P1 · GA-AG-06-076 | Se comparaban versiones leídas después de la edición. Corregido en las acciones de orden y solicitud que dependen de la revisión. |
| P1 · GA-AG-06-069 | Se heredaba el acceso de lectura de la solicitud para un adjunto comercial. Corregido en Documentos y sus consumidores revisados. |
| P1 · GA-AG-09-051 | El ingreso ordinario reutilizaba los permisos iniciales después de esperar un bloqueo. Corregido en preparación, revisión, recuperación, descarte y finalización. |
| P1 · GA-AG-06-071 | La adjudicación y la factura directa podían usar la empresa o la política anteriores a la espera. Se comprobó la vigencia en el destino del documento. |
| P2 · GA-AG-13-001 | El ingreso pendiente permitía pedir enlaces cuando su módulo estaba inactivo. Corregida la emisión de enlaces nuevos. Un enlace ya firmado puede seguir vigente hasta su vencimiento de 300 segundos. |

También se cubrieron GA-AG-09-019 (percepción), GA-AG-09-048 (rechazo uniforme de una OC fuera de alcance), GA-AG-09-044 (lectura de líneas comerciales), GA-AG-13-012 (privacidad del aviso) y GA-AG-13-006 (obra indicada en Campo). GA-AG-06-073 queda parcialmente corregido en aprobación, cierre y reapertura de OC. Continúan pendientes otros accesos de interfaz del [diagnóstico §4.4](./2026-12-16-ag-06-compras-ia.md#44-uxui-y-contratos-inspeccionados-en-código).

## 5. Cambios aplicados

- **Finanzas.** Se ajustaron las acciones visibles en Facturas de proveedor, Transacciones y Cuentas por cobrar. [Pagos](../../../../packages/services/src/ap/ap-access.ts) y [cobranzas](../../../../packages/services/src/ar/ar-access.ts) requieren que un mismo rol habilite la edición corporativa correspondiente. Se conservó el permiso específico de Tesorería para pagar. Se probaron los 12 roles y sus combinaciones de dos en la [matriz financiera](../../../../packages/services/src/finance/finance-access.d056.test.ts) y las [cobranzas en SQL](../../../../packages/services/src/ar/ar-audit.live.test.ts). [assertApCashAuthority](../../../../packages/services/src/ap/ap-integrity.ts) y [assertCurrentDocumentActor](../../../../packages/services/src/security/access.ts) verifican el contexto vigente tras los bloqueos pertinentes.
- **Compras.** Los formularios, botones, acciones y validadores de solicitudes y órdenes transmiten la identificación de empresa, obra, documento y la versión vista mediante el campo existente `updatedAt`. El [control de revisión](../../../../packages/services/src/procurement/procurement-document-review.ts) protege las acciones de [órdenes](../../../../packages/services/src/procurement/purchase-order-workflow.service.ts) y [solicitudes](../../../../packages/services/src/procurement/purchase-request.service.ts). Ante conflicto se pide recargar y volver a revisar. Se distingue el desvío actual para aprobar del registrado al enviar para una devolución. Se corrigió la acción del jefe de proyecto y se alinearon el aviso de compromiso, la segregación y el [cierre de OC](../../../../packages/services/src/procurement/purchase-order-closure.service.ts).
- **Adjudicación y factura.** La [política de la empresa del documento](../../../../packages/services/src/procurement/company-procurement-settings.service.ts) se comprueba bajo bloqueo en la [adjudicación](../../../../packages/services/src/procurement/purchase-request-to-po.service.ts) y en la [factura](../../../../packages/services/src/ap/supplier-invoice.service.ts). Al elegir una OC se valida su alcance antes de comparar estado o proveedor. La [selección de órdenes](../../../../packages/services/src/ap/invoice-order-allocations.ts) exige acceso comercial. Tesorería puede editar los datos de cabecera que le corresponden sin importar precios de una orden restringida.
- **Documentos y chat.** El [alcance del adjunto](../../../../packages/services/src/documents/document-link-scope.ts) se aplica al [acceso documental](../../../../packages/services/src/documents/document.service.ts), búsquedas, avisos y conteos. El [ingreso](../../../../packages/services/src/ap/document-intake.service.ts) revalida permisos y módulos, incluidos Directorio y, para obra, Compras al guardar la revisión o crear el borrador. Se mantiene la identidad personal para chat y WhatsApp. La [herramienta de Campo](../../../../packages/services/src/ai/tools/field-cert-tools.ts) solicita al [servicio](../../../../packages/services/src/field/field-home.service.ts) una obra específica cuando la consulta tiene ese alcance.
- **Documentación.** Se ajustaron la [Guía §§0.3, 2.3, 9, 12.2, 12.3 y 22.3](../../GUIA_OPERATIVA_BLOQER_V2.md) y las fichas de [Compras](../../../../apps/web/features/help/lib/articles/planning-procurement.ts), [Finanzas](../../../../apps/web/features/help/lib/articles/finance.ts), [ingreso documental](../../../../apps/web/features/help/lib/articles/document-intake.ts), [WhatsApp](../../../../apps/web/features/help/lib/articles/whatsapp.ts) y [consultas](../../../../apps/web/features/help/lib/articles/concepts-reports.ts). Se regeneró y verificó el índice local de IA con 836 fragmentos.

## 6. Verificación

Node 22.23.2. Se repitió la [selección de archivos del diagnóstico](./2026-12-16-ag-06-compras-ia-pruebas.md#selección-de-pruebas-existentes) con las regresiones incorporadas y [aislamiento de Campo](../../../../packages/services/src/field/field-isolation.test.ts). Las comprobaciones del diagnóstico se identifican por T en §3. Las reproducciones aún pendientes del diagnóstico no se cuentan como aprobadas ni como omisiones del ejecutor.

Se usó `node --import tsx --test --test-reporter=spec` por paquete según el anexo, con `--test-concurrency=1` para las integraciones. La base descartable `bloqer_audit_documents_ci` en 127.0.0.1 se verificó antes de escribir, con datos sintéticos. Los indicadores de entorno de prueba habilitan las suites locales. La comprobación de esquema leyó la base ya preparada. No se aplicaron migraciones.

| Selección final | Aprobadas |
| --- | ---: |
| Servicios | 1.650 |
| Web, acciones, componentes y ayuda | 618 |
| Dominio, validadores, utilidades y autenticación | 117 + 76 + 86 + 10 |
| IA y PDF | 88 + 9 |
| SQL de Compras, Documentos y vinculación personal de WhatsApp | 240 |
| SQL de cuentas por pagar, ingreso documental, cobranzas y Tesorería | 120 |
| SQL de aislamiento de IA y acceso a obra | 28 |
| SQL de presupuesto, directorio, materiales, inventario, informes y cuotas de IA | 126 |
| SQL de entregas de WhatsApp con proveedor simulado | 44 |
| Verificación de WhatsApp, cuatro contratos y una lectura del esquema local | 5 |
| **Total** | **3.217** |

**Resultado final.** 0 fallidas, omitidas, canceladas o pendientes en la selección. Hubo 558 casos de integración SQL más una lectura del esquema real local. Se excluyeron del total las repeticiones de desarrollo y las del revisor. Pasaron TypeScript sin emisión en servicios, web, validadores e IA, ESLint en la selección afectada sin advertencias, comprobación del índice y 4 de 4 evaluaciones estructurales de cotizaciones, saldo de orden, facturación y recepciones con proveedor simulado.

**Incidencias durante la verificación.** Se corrigieron llamadas a la firma anterior, datos de prueba de membresías, asignación de obra, encabezado de saldo y dobles de módulos y acciones. La limpieza de D-155 falló por una referencia de entrega de correo. Se corrigió el orden de limpieza de los registros sintéticos y se repitió el lote completo. En T15 se contrastó el conteo específico de cada obra con sus registros ya existentes en la prueba, sin asumir una bandeja vacía. Los avisos de fallo de notificación de AG-14 corresponden a fallos simulados después de la transacción.

**No ejecutado.** Se excluyeron las suites que exigen el entorno remoto y el ensayo de recuperación entre bases del diagnóstico. Sin CI, proveedores reales, archivos de clientes, evaluación lingüística, pruebas de carga ni publicación. En esta ejecución se verificaron componentes y contratos, sin navegación visual, mediciones de accesibilidad o pruebas en dispositivo físico. Quedan para el lote de UX escritorio, móvil, teclado, foco, temas, pérdida de señal y aceptación de operadores.

## 7. Revisión independiente

Se distribuyeron las acciones de órdenes y solicitudes a `fix_approvals` y el ingreso documental a `fix_intake`. Codex integró los cambios, cubrió los controles compartidos y ejecutó las pruebas SQL. `verify_point1` revisó los cambios locales y repitió 244 pruebas en 12 archivos sin fallos ni omisiones. Señaló la descripción del botón cuando coinciden D-105 y D-107 y la falta de evidencia directa de tareas y conteos en dos obras. Se alinearon Guía y Ayuda y se amplió T15 antes de la verificación final. La revisión independiente no incluyó ejecución SQL ni navegación.

## 8. Cierre y continuación

1. **Punto 1 verificado en local** en los recorridos de §3. No se requirieron decisiones nuevas de esquema. No se verificó una versión desplegada.
2. **Reintentos y archivos.** T02, T04 y T09 para altas manuales, T06 para cambios de intención de pago, T11 y T14 para duplicados entre web y WhatsApp, T12 y T13 para la limpieza de copias temporales. Solicitar autorización previa si la solución requiere cambiar el ERD.
3. **Empresa, obra, saldos y stock.** T17 y T18 para facturas consolidadas y exportaciones, GA-AG-06-048 a 050 para producto, referencias y saldo proyectado.
4. **UX/UI.** Completar GA-AG-06-073 y 051, comprobar recuperación del chat, dispositivos y accesibilidad.
5. **Nueva auditoría local.** Repetir las regresiones tras los cambios de permisos, políticas, formularios, herramientas o almacenamiento. La integración y publicación quedan sujetas a la decisión del responsable del producto.
