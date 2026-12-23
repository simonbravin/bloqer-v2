# Compras e IA · Reintentos y confirmación del saldo · 17/12/2026

## 1. Encargo y base

Corrección local del punto 2 solicitado por el Owner. Codex sobre `main`, HEAD `1995294ac2b8e3f898f1dc55257264cc6d417baa`. Se cotejaron el árbol efectivo, `git diff HEAD`, los archivos nuevos y el [cierre del punto 1](./2026-12-17-ag-06-accesos-durante-operaciones.md). Había 353 archivos modificados y 138 sin seguimiento al comenzar. Se mantuvo el índice vacío. La evidencia se refiere únicamente a la versión local. Sin cambios en Prisma, migraciones, producción, commit ni push.

## 2. Fuentes y alcance

Se retomaron los casos T26, T27, T30 y T39 del [diagnóstico](./2026-12-17-ag-06-auditoria-final-compras-ia.md) y del [anexo de reproducción](./2026-12-17-ag-06-auditoria-final-compras-ia-pruebas.md). Se incluyeron los caminos por empresa y por obra, las entradas directas, la carga desde el chat, la recuperación del lote y los consumidores de pago por OC y subcontrato.

- [Compras a pago](../../05-workflows/PURCHASE_TO_PAY.md), [facturas, notas y pagos](../../02-modules/EXPENSES_AND_PAYMENTS.md), [Tesorería](../../02-modules/TREASURY.md) y [proveedores](../../02-modules/SUPPLIERS.md).
- [Decisiones D-053, D-115, D-154, D-157 y D-166](../../00-product/DECISION_LOG.md), [modelo monetario](../../03-finance/MONEY_MODEL.md), [saldos de Tesorería](../../04-formulas/TREASURY_BALANCE_FORMULAS.md), [permisos](../../00-product/PERMISSIONS_MATRIX.md) y [estados](../../01-domain/STATE_MACHINES.md).
- [Contrato de ingreso documental](../DOCUMENT_INTAKE_RECOVERY_CONTRACT.md), [aislamiento](../TENANT_ISOLATION_MODEL.md) y [esquema vigente](../../../../packages/database/prisma/schema.prisma). Se conservaron los identificadores existentes y los importes monetarios con la precisión documentada. El saldo revisado viaja con la solicitud y no se agrega a la base.

## 3. Evidencia de recorridos

| Caso | Prueba y resultado local |
| --- | --- |
| T26 · Anticipos y devoluciones | [Formulario](../../../../apps/web/features/ap/components/supplier-advance-form.tsx) → [acción](../../../../apps/web/features/ap/supplier-advance-actions.ts) → [servicio](../../../../packages/services/src/ap/register-supplier-advance.service.ts). Dos pedidos simultáneos que escribían el mismo UUID en mayúsculas y minúsculas devolvieron un único movimiento. Se cotejaron los importes, el saldo y la auditoría. Una operación independiente por igual monto con otra clave se pudo registrar. Se rechazó reutilizar la clave con otros datos, otra obra o distintos permisos. [Pruebas SQL](../../../../packages/services/src/procurement/procurement-orders-audit.live.test.ts). |
| T39 · Respuesta perdida | El [intento local](../../../../apps/web/features/ap/lib/supplier-advance-attempt.ts) queda ligado a usuario, organización, empresa activa y efectiva, obra, operación y OC o anticipo. Los controles de verificación solo consultan el resultado. Se comprobó la recarga, la OC ausente del selector, el saldo devuelto completo, el cambio de usuario y la reversión posterior. La reversión confirmada se informa y libera la referencia de la pantalla. El servidor conserva el rechazo de un nuevo envío con la clave anulada. [Pruebas de interfaz](../../../../apps/web/features/ap/lib/supplier-advance-attempt.test.ts). |
| T27 · Saldo modificado | [Cuenta de empresa](<../../../../apps/web/app/(app)/finanzas/cuentas-por-pagar/actions.ts>) y [cuenta de obra](<../../../../apps/web/app/(app)/proyectos/[id]/cuentas-por-pagar/actions.ts>) → [validación](../../../../packages/validators/src/ap.ts) → [pago](../../../../packages/services/src/ap/payment.service.ts). La anulación de $40 llevó un saldo de $60 a $100. No hubo débito hasta revisar de nuevo. Conservar $60 como pago parcial dejó $40 pendientes. Se ensayaron también una nota de crédito, un pago adicional, saldo cero y dos parciales simultáneos. Un reintento de un pago ya confirmado recuperó el pago antes de comprobar el saldo remanente. [Pruebas SQL](../../../../packages/services/src/ap/ap-platform-audit.live.test.ts). |
| T27 · Interfaz | El [formulario de pago](../../../../apps/web/features/ap/components/payment-form.tsx) preserva el saldo que se mostró al preparar el pago. La respuesta de cambio muestra ambos saldos, conserva el importe escrito y pide **Revisar pago** y **Confirmar pago**. Si el importe supera el saldo queda bloqueado y si la deuda se saldó se ofrece consultar la cuenta. Se probó la secuencia $60 → $100 → $40 antes de confirmar y la salida cuando quedó en cero. [Acciones](../../../../apps/web/features/finance/lib/financial-actions.test.ts) y [componentes](../../../../apps/web/features/finance/lib/financial-interactions.test.ts). |
| T30 · Ingresos documentales | [Bandeja](../../../../apps/web/features/ap/components/document-intake-inbox.tsx) → [acciones](<../../../../apps/web/app/(app)/ingreso-documental/actions.ts>) → [ingreso](../../../../packages/services/src/ap/document-intake.service.ts) y [chat](../../../../packages/services/src/ap/supplier-invoice-chat.service.ts). Dos preparaciones y confirmaciones del mismo intento devolvieron un ingreso y un borrador. Se preservaron las firmas de lectura, el alcance de empresa y obra y la recuperación autorizada. Un acuse perdido después de verificar el archivo no obliga a transmitirlo otra vez. [SQL](../../../../packages/services/src/ap/document-intake.live.test.ts) e [interacciones](../../../../apps/web/features/ap/lib/supplier-invoice-document-ui.test.ts). |

## 4. Hallazgos y estado

| Referencia original | Prioridad | Estado en el árbol local |
| --- | --- | --- |
| GA-AG-09-017 y GA-AG-09-024 · T26, T39 | P1 | Corregida la comparación de claves y la pérdida del intento tras volver a abrir. |
| GA-AG-09-055 · T27 | P1 | Corregido el débito de un saldo distinto del revisado, incluido el monto escrito que coincidía con el total. |
| GA-AG-09-056 · T30 | P1 | Corregida la duplicación por representación del identificador al preparar, recuperar y finalizar. |

Estos casos se documentaron en el diagnóstico previo sobre el rediseño local. No se atribuyen a una versión concreta de producción. Si ya existen dos registros ambiguos, se detiene la operación para revisión y se conserva el historial. No se fusionaron ni cambiaron registros de clientes.

## 5. Cambios y compatibilidad

- Las claves nuevas se guardan en minúsculas. Los reintentos reconocen variantes históricas. En anticipos y devoluciones se serializa el intento por organización y clave. En ingreso documental se conservan las restricciones de unicidad de la base, los bloqueos y los controles de origen y lote.
- Los [intentos del lote](../../../../apps/web/features/ap/lib/document-intake-attempt.ts) guardan en el navegador identificadores y una huella, sin el archivo, el nombre ni los importes. Si la carga original se interrumpió antes de verificarse, se debe volver a elegir el mismo archivo. Sin almacenamiento disponible, la recuperación local solo se mantiene mientras el formulario siga abierto. Un ingreso ya guardado en servidor conserva sus vías de consulta autorizadas.
- El pago de una deuda existente exige `reviewedBalance`, incluido el ingreso por [Transacciones](../../../../packages/services/src/finance/register-transaction.service.ts) y el [piloto de varias OC](../../../../packages/services/src/ap/multi-order-invoice-pilot.service.ts). Una pantalla antigua sin ese dato debe volver a abrirse. El servicio calcula el saldo con pagos, créditos y anticipos y lo compara bajo bloqueo. Se conserva la precisión de D-053. Las altas con emisión y pago en una transacción mantienen el contrato de pago inmediato.
- Se actualizó la [guía operativa](../../GUIA_OPERATIVA_BLOQER_V2.md), la ayuda de [Finanzas](../../../../apps/web/features/help/lib/articles/finance.ts) y [Ingreso documental](../../../../apps/web/features/help/lib/articles/document-intake.ts) y el [índice de IA](../../../../packages/ai/knowledge/generated/docs-index.json).

## 6. Verificación

**4.378 pruebas aprobadas** en la selección final, sin fallos, cancelaciones ni omisiones. Cada prueba dirigida que se repitió en la regresión se cuenta una sola vez.

| Grupo | Aprobadas | Cobertura |
| --- | ---: | --- |
| Servicios | 2.261 | 2.229 ordinarias y 32 con la condición de servidor de React. Incluye [verificación de anticipos](../../../../packages/services/src/ap/register-supplier-advance.test.ts), permisos y validación monetaria. |
| Web | 969 | 966 ordinarias y 3 con la condición de servidor de React. Formularios de oficina y campo, acciones, bandeja y recuperación local. |
| Paquetes compartidos | 410 | Dominio 117, validadores 77, utilidades 86, autenticación 10, IA 88 y reportes PDF 32. |
| Integración del circuito | 462 | 13 archivos de pruebas de Compras, anticipos, deuda, [subcontratos](../../../../packages/services/src/subcontracts/subcontracts-audit.live.test.ts), archivos, cupo, chat y WhatsApp. Se repitió después de incorporar las reversiones. |
| Integración de módulos relacionados | 237 | 15 archivos de Presupuestos, contactos, planificación, Inventario, Tesorería, reportes, cobranzas, proyectos, accesos y costos. |
| Integración de aislamiento | 34 | Consultas de IA sobre las organizaciones ficticias y asignaciones por obra D-111. |
| Esquema WhatsApp | 5 | Verificación del esquema existente, una prueba contra la base local. |

La base comprobada fue `bloqer_audit_documents_ci` en `127.0.0.1:5432`. Antes de las escrituras se validaron el host, nombre de base y usuario de ensayo. Las 733 integraciones se ejecutaron en tres grupos mediante `node --import tsx --test --test-reporter=spec --test-concurrency=1` desde servicios. Se mantuvo la [selección previa](./2026-12-17-ag-06-auditoria-final-compras-ia-pruebas.md) con la incorporación de subcontratos. El control de versiones de esquema está separado de las integraciones.

La primera corrida detectó una referencia fiscal sintética repetida en dos pruebas de ingreso, nueve pruebas de subcontratos que usaban usuarios con estado predeterminado de invitado y simulaciones de interfaz a las que les faltaba el temporizador o la misma clase de error en las dependencias. Se corrigieron los datos de ensayo y se repitieron las suites. Se mantuvieron las validaciones reales de membresía y de comprobantes.

Pasaron TypeScript sin emisión para servicios, web y validadores, ESLint sin advertencias en los archivos TypeScript de la corrección y `git diff --check HEAD`. El índice se regeneró y verificó con 853 fragmentos. Pasaron por separado las 206 evaluaciones estructurales de IA con proveedor simulado y herramientas externas desactivadas.

## 7. Revisión independiente

Se dividió el trabajo por contratos de ingreso documental, movimientos y acceso a datos, recuperación en la interfaz y revisión independiente. La coordinación cubrió el contrato de pago, los ajustes de sus consumidores, las pruebas SQL y la guía. El revisor ejecutó 127 casos incluidos en la selección. Señaló la necesidad de recuperar un movimiento revertido, limpiar un intento rechazado por cambio de saldo y refrescar los datos del piloto. Se incorporaron esos tres ajustes.

Los cortes, las pestañas y las recargas se simularon en pruebas de componentes y transporte. La concurrencia y los efectos financieros se verificaron en PostgreSQL local. No se abrió el navegador en esta etapa. No se probaron banco, almacenamiento externo, entrega de mensajes, teléfono físico, modelo de IA real, CI remoto ni producción.

## 8. Cierre y continuación

Los cuatro escenarios del punto 2 quedan cerrados localmente. No se modificó la política de detalle de los avisos internos de pago. [Q-106](../../00-product/OPEN_QUESTIONS.md#q-106--detalle-del-aviso-de-pago-para-compras) continúa abierta. El siguiente bloque corresponde a consistencia de reservas, adjudicación, exportaciones, enlaces del asistente, limpieza de WhatsApp y vista móvil (T23, T24, T25, T34, T36 y T37). Después corresponde repetir la auditoría y verificar el despliegue previsto, incluido el esquema aprobado anteriormente. Sin autorización de publicación en esta etapa.
