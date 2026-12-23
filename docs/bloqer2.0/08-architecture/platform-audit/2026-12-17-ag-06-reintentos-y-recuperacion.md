# Compras e IA · Reintentos y recuperación · 17/12/2026

**Punto 2 corregido en local.** Ante una respuesta perdida se puede comprobar el resultado sin repetir la operación. En las pruebas de la misma factura por la web y WhatsApp, incluidos envíos simultáneos, quedó una sola factura por destino. La comprobación es por contenido exacto. Una nueva foto puede requerir cotejo manual.

## 1. Encargo y base

Revalidación de AG-06, AG-09 y AG-13 con correcciones autorizadas. Codex sobre `main` en `1995294a`, antes y después. El árbol inicial tenía 288 archivos modificados y 114 sin seguimiento al contar los archivos individualmente. Se preservaron el [punto 1](./2026-12-16-ag-06-permisos-y-aprobaciones.md) y los cambios previos de Compras, chat y WhatsApp. Se inspeccionaron el diff contra HEAD y los archivos locales nuevos. El diff completo contiene trabajo de varias entregas.

El alcance de este punto se detalla en §§3 a 5. Se reutilizaron IDs, índices, adjuntos y eventos de auditoría existentes. Las migraciones de WhatsApp ya presentes en el árbol corresponden a la etapa anterior. Este punto no cambió el ERD ni aplicó migraciones. Sin commit, push, despliegue ni acceso a datos de clientes.

## 2. Fuentes y alcance

- [Diagnóstico §4.2](./2026-12-16-ag-06-compras-ia.md#42-duplicación-recuperación-y-privacidad), [casos y selección anterior](./2026-12-16-ag-06-compras-ia-pruebas.md) y [compra a pago](../../05-workflows/PURCHASE_TO_PAY.md). Se retomaron T02, T04, T06, T09 y T11 a T14. T07 y la privacidad del aviso de T12 ya tenían cobertura en el punto 1.
- [Solicitudes](../../02-modules/PURCHASE_REQUESTS.md), [órdenes](../../02-modules/PURCHASE_ORDERS_AND_RECEIPTS.md), [facturas y pagos](../../02-modules/EXPENSES_AND_PAYMENTS.md), [documentos](../../02-modules/DOCUMENTS.md), [roles](../../00-product/PERMISSIONS_MATRIX.md), [estados](../../01-domain/STATE_MACHINES.md) y [aislamiento](../TENANT_ISOLATION_MODEL.md).
- [Decisiones](../../00-product/DECISION_LOG.md) D-053, D-069, D-090, D-111, D-154, D-165 y D-166. [Ingreso documental](../DOCUMENT_INTAKE_RECOVERY_CONTRACT.md), [WhatsApp](../WHATSAPP_INVOICE_INTAKE.md) y [esquema](../../../../packages/database/prisma/schema.prisma). La recuperación de Nueva factura conserva la separación entre el borrador, la emisión y el pago.

## 3. Evidencia de recorridos

| Hallazgo | Caso y corrección | Evidencia local |
| --- | --- | --- |
| P1 · GA-AG-06-027 · T02 y T04 | Una OC o solicitud manual podía duplicarse al reenviar. El formulario mantiene el intento y el servidor compara usuario, organización, empresa, obra y huella de la solicitud validada. | Dos envíos simultáneos devolvieron el mismo documento. Una edición posterior se conservó. Cambiar datos o usar otra identidad no recuperó el resultado. [Orden](../../../../packages/services/src/procurement/procurement-orders-audit.live.test.ts), [solicitud](../../../../packages/services/src/procurement/purchase-requests-audit.live.test.ts) y [pestañas y adjuntos](../../../../apps/web/features/procurement/lib/procurement-interactions.test.ts). |
| P1 · GA-AG-09-047 · T09 | Nueva factura perdía el resultado del alta. Se conserva el intento junto a la modalidad original y las claves de pago y archivo. Comprobar el guardado sólo consulta. | Sin OC, con una o varias, con y sin pago. Se verificaron caída tras guardar, pago cubierto por anticipos, cambios de modalidad, reintento del adjunto y una segunda compra intencional. [SQL](../../../../packages/services/src/ap/ap-platform-audit.live.test.ts), [formulario](../../../../apps/web/features/ap/lib/supplier-invoice-document-ui.test.ts) y [copia cifrada](../../../../apps/web/features/ap/lib/invoice-device-vault.test.ts). |
| P2 · GA-AG-09-017 · T06 | Tras un pago parcial de $40 sobre $100, la misma clave podía dar por exitoso un pago del saldo total. Se exige la modalidad original, además de los datos financieros. | Un intento modificado se rechazó. Los envíos completos simultáneos devolvieron un único pago incluso al agotar caja y deuda. Si falla la navegación, el formulario confirmado no puede generar otro débito. [Pagos](../../../../packages/services/src/ap/payment.service.ts) y [regresión de interfaz](../../../../apps/web/features/finance/lib/financial-interactions.test.ts). |
| P1 · GA-AG-09-054 · T11 y T14 | La subida directa web confirmaba archivos sin huella. Se calcula SHA-256 completo en el servidor y se coteja el original por destino al crear y confirmar. | Se verificó el mismo PDF en ambos órdenes, dos titulares, carga simultánea y archivo cambiado después del prefijo. Se rechazó la sustitución del original por otros bytes del mismo tamaño. Se admitió otro respaldo. Una obra distinta, otra empresa y Sin obra se trataron por separado. [Documentos](../../../../packages/services/src/documents/document-access-audit.live.test.ts) y [WhatsApp](../../../../packages/services/src/communications/whatsapp-link.live.test.ts). |
| P2 · GA-AG-13-013 · T12 y T13 | La eliminación de la copia temporal podía fallar después de la transferencia o del descarte. Se recupera esa limpieza al reintentar o volver a la bandeja. | Después de la transferencia quedó una copia definitiva. Después del descarte quedaron cero copias. No se reabrió el acceso al archivo descartado ni se repitió la auditoría. Se rechazaron otro titular y otra empresa. [Pruebas de reconexión](../../../../apps/web/features/ap/components/whatsapp-invoice-inbox.test.ts). |

## 4. Hallazgos y límites

Los cinco hallazgos anteriores se corrigieron en los recorridos probados. La identificación de duplicados entre canales requiere el mismo archivo en la misma organización, empresa y obra. El sistema conserva los avisos fiscales para una foto distinta, una recompresión o un comprobante sin archivo. Una compra voluntariamente idéntica sigue siendo posible con otro intento donde no aplique el control de original de WhatsApp.

La comprobación de un pago inmediato histórico sin modalidad auditada usa los datos de la factura, el pago, el movimiento, los anticipos y la obligación. Si el importe explícito coincidía exactamente con el saldo inicial, el registro anterior no permite distinguir qué opción se eligió. Las nuevas altas guardan la modalidad en el evento de pago.

Las claves locales dependen del mismo navegador y del almacenamiento disponible. Los campos del formulario sin enviar pueden perderse al cerrar. Para el original hay que esperar **Original guardado en este dispositivo**. Si se borraron los datos del sitio o no existe una copia, se debe consultar el listado y conservar el archivo. La eliminación pendiente por reconexión necesita el marcador local y una sesión que siga autorizada. No se midió la retención del proveedor externo.

## 5. Cambios aplicados

- [Intentos en el navegador](../../../../apps/web/lib/manual-draft-attempt.ts) y [comprobación en servicios](../../../../packages/services/src/idempotency/manual-draft.ts). Se mantiene el UUID de la misma carga. En los borradores manuales, la huella se compara con el evento de alta, incluso si después cambia el documento. Se coordina el UUID con las columnas de los flujos compuestos bajo bloqueo en PostgreSQL.
- [Compras](../../../../apps/web/features/procurement/components/use-procurement-draft.tsx), [Nueva factura](../../../../apps/web/features/ap/components/supplier-invoice-form.tsx) y [pago](../../../../apps/web/features/ap/components/payment-form.tsx) ofrecen una consulta de recuperación. Se preservan los controles de acceso y el resultado al fallar la navegación. Se extiende la protección cifrada al original adjunto con conexión y con OC. El [chat](../../../../apps/web/features/bloqer-ai/lib/invoice-chat-delivery.ts) respeta la reserva del formulario.
- [Alta y recuperación](../../../../packages/services/src/ap/supplier-invoice.service.ts), [gasto inmediato](../../../../packages/services/src/ap/register-ap-expense.service.ts) y [varias OC](../../../../packages/services/src/ap/project-order-invoice.service.ts). Se cotejan el destino, los datos aprobados y el intento de pago. Se recupera el resultado antes de volver a consumir cantidades de la OC. Se normalizan los UUID de factura y pago.
- [Originales](../../../../packages/services/src/ap/invoice-original.ts), [subida](../../../../packages/services/src/documents/document.service.ts), [verificación en WhatsApp](../../../../packages/services/src/ap/whatsapp-invoice-access.ts) y [confirmación](../../../../packages/services/src/ap/document-intake.service.ts). La huella declarada cubre la ventana hasta que termina la subida. La huella verificada se calcula sobre los bytes almacenados. Los archivos anteriores sin huella se comparan en lectura por tamaño, destino y contenido, sin cambios masivos. Una falla al leer un candidato impide confirmar hasta reintentar.
- [Limpieza privada](../../../../packages/services/src/communications/whatsapp-invoice.service.ts) y [reconexión](../../../../apps/web/features/ap/lib/whatsapp-invoice-cleanup.ts). El marcador contiene el ID de recepción y el ámbito de sesión. El servidor revisa el titular y el estado antes de borrar exclusivamente la copia temporal. La reconexión no guarda, paga, confirma ni descarta una factura.
- Se actualizaron los módulos, [Guía §§9.4, 12.2 y 22.3](../../GUIA_OPERATIVA_BLOQER_V2.md) y las fichas de [Compras](../../../../apps/web/features/help/lib/articles/planning-procurement.ts), [Finanzas](../../../../apps/web/features/help/lib/articles/finance.ts), [Ingreso documental](../../../../apps/web/features/help/lib/articles/document-intake.ts) y [WhatsApp](../../../../apps/web/features/help/lib/articles/whatsapp.ts).

## 6. Verificación

**3.264 aprobadas, 0 fallidas, 0 omitidas, 0 canceladas, 0 pendientes en la selección final.** Node 22.23.2 y PostgreSQL descartable `bloqer_audit_documents_ci` en 127.0.0.1. Se verificaron base, usuario y dirección efectivos antes de ejecutar los lotes con escritura. Los indicadores de prueba de CI habilitan las suites en local. Se usaron datos ficticios, transporte de almacenamiento en memoria, mensajería simulada y proveedor de IA de prueba.

| Lote final | Aprobadas |
| --- | ---: |
| Servicios | 1.651 |
| Web, componentes, recuperación, acciones y ayuda | 642 |
| Dominio, validadores, utilidades y autenticación | 117 + 77 + 86 + 10 |
| IA y PDF | 88 + 9 |
| SQL de órdenes, solicitudes, facturas, pagos, ingreso documental, originales y vinculación de WhatsApp | 252 |
| SQL de Compras, cierre, ofertas, cobranzas, Tesorería y entregas de WhatsApp | 173 |
| SQL de presupuestos, contactos, materiales, inventario, informes y cuotas de IA | 126 |
| SQL de aislamiento de IA y acceso por obra | 28 |
| Verificación del esquema de WhatsApp, cuatro contratos y una lectura del esquema local | 5 |

**Reproducción.** Se usó la [selección de archivos del diagnóstico](./2026-12-16-ag-06-compras-ia-pruebas.md#selección-de-pruebas-existentes) con las adiciones del [punto 1 §6](./2026-12-16-ag-06-permisos-y-aprobaciones.md#6-verificación) y [pruebas de claves en el navegador](../../../../apps/web/lib/manual-draft-attempt.test.ts). Los casos nuevos de los recorridos están en las suites enlazadas en §3. Se usó `node --import tsx --test --test-reporter=spec` y su cargador del monorepo, con concurrencia dos para lógica y componentes y uno para SQL. Las 579 integraciones SQL y la verificación de esquema están incluidas en el total. Las repeticiones de desarrollo y el control independiente se excluyeron del recuento.

**Otros controles.** Pasaron TypeScript sin emisión en servicios, web, validadores e IA, ESLint sin advertencias en 75 archivos y la verificación del índice local regenerado con 840 fragmentos. Se aprobaron 4 de 4 evaluaciones estructurales de IA sobre cotizaciones, saldo de órdenes, facturación y recepciones con proveedor simulado y herramientas externas desactivadas.

**Incidencias resueltas.** Antes de corregir se reprodujeron T11 a T14 con cuatro fallos de control en SQL. Se corrigió también la comparación de pagos históricos que suponía igualdad de marcas de tiempo, el aislamiento de un adjunto de prueba en el listado de otra prueba y una palabra clave repetida en Ayuda. Durante la integración se ajustaron el cargador local de pruebas, dependencias entre módulos en edición y anotaciones de TypeScript. Se repitieron los lotes afectados hasta obtener los resultados anteriores.

**No ejecutado.** Sin navegación manual, teléfono físico, prueba de conexiones móviles reales, restauración entre bases, CI ni entornos remotos. La caída de conexión y la recarga se simularon en pruebas de interfaz, acciones, transporte y transacciones. No se verificaron Meta, almacenamiento externo, calidad de extracción de un modelo real ni aceptación operativa. El recorrido visual en dispositivos sigue pendiente.

## 7. Revisión independiente

Se distribuyeron Compras a `p2_orders`, facturas a `p2_invoice` y pagos a `p2_payment`. Codex integró los cambios, las claves compartidas, los archivos y WhatsApp y ejecutó los lotes SQL. `verify_p2` revisó el árbol local y repitió 204 pruebas únicas en 11 archivos sin errores ni omisiones, sin SQL propio. Detectó el riesgo de volver a enviar un pago parcial al fallar la navegación. También señaló la recuperación de limpieza al recargar, la comparación del original declarado y la normalización de claves en varias OC. Se incorporaron los controles y sus regresiones antes de cerrar.

## 8. Cierre y continuación

El punto 2 queda verificado localmente en estos casos. Las siguientes etapas del [diagnóstico §8](./2026-12-16-ag-06-compras-ia.md#8-cierre-y-continuación) son las siguientes.

3. **Empresa, obra, saldos y stock.** T17 y T18 para facturación consolidada y exportaciones. GA-AG-06-048 a 050 para asociación de producto, referencias y disponibilidad al editar OC.
4. **UX/UI.** Completar GA-AG-06-073 y 051. Recorrer el alta y la recuperación en escritorio, móvil y teléfono físico sin señal, incluidos foco, accesibilidad y mensajes.
5. **Auditoría final.** Repetir la regresión si cambian las claves, permisos, almacenamiento, políticas o formularios. La publicación queda sujeta a indicación del responsable del producto.
