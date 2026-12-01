# Cierre del saldo de una OC — contrato aprobado

**Estado: APROBADO por el Owner, 30/11/2026; implementación en curso (D-155).** Continúa D-128 / Q-076 / P-AG06-01. El Owner autorizó continuar con el diseño; D-128 exige resolver esta representación antes del código. Base comprobada: `main fc24f4e`, después de A1/A4 publicado en PR #54. ADR-025 aceptado por D-155.

## 1. Decisión concreta recomendada

Cerrar **todo el saldo aún no recibido de una OC** confirmada o parcialmente recibida. Conservar su documento original, recepciones, stock, facturas, notas y pagos. Registrar por separado cantidades desistidas y compromiso vigente. Permitir una **reapertura explícita y auditada antes de recibir más o anular una recepción confirmada**.

El primer corte no permite elegir una fracción del remanente ni cerrar renglones individualmente. Es cierre del saldo completo, aunque la OC se haya recibido parcialmente. No crea una devolución física, nota de crédito, quita de deuda ni comunicación al proveedor. Si todavía se esperan entregas, se conserva abierta.

| Alternativa | Resultado | Evaluación |
|---|---|---|
| Cierre de saldo con reducción del compromiso vigente y reapertura auditada | Retira del pendiente de entrega lo desistido y ajusta la exposición según las fórmulas, preservando obligaciones | **Recomendada**, cumple el objetivo BR-PUR-013 |
| Cierre solamente operativo | Oculta el pendiente de entrega, pero sigue contabilizando toda la compra como compromiso | Más acotada; no resuelve el objetivo financiero de BR-PUR-013 y debe identificarse como otro alcance |

La aprobación expresa «apruebo el criterio… implementar los cambios necesarios en ux/ui. procede» abarca este contrato y sus [fórmulas aprobadas](../04-formulas/PURCHASE_ORDER_CLOSURE_FORMULAS.md), incluidos permisos, reapertura y persistencia. No solicita nuevamente acceso a Node/GitHub.

## 2. Evidencia y comportamiento existente

| Fuente real | Hallazgo relevante |
|---|---|
| `packages/database/prisma/schema.prisma`, PurchaseOrder/Line | Original confirmado con cantidad, componentes monetarios, FX y receivedQuantity; no hay cierre de saldo |
| `procurement/purchase-order.service.ts` | Pendiente físico derivado de cantidad original menos recibida; la anulación conserva sus restricciones |
| `procurement/purchase-receipt.service.ts` | DRAFT reserva cantidades; confirmar/anular modifica cantidades, stock y estado físico con locks de proyecto/documentos |
| `ap/supplier-invoice-from-po.service.ts` | Facturación recibida, reservas DRAFT y obligaciones separadas; NC/ND no equivalen a entregas |
| `cost-control/cost-control.service.ts`, `cost-exposure.ts` | Compromiso neto por línea; devengado vinculado y piso de abierto por origen, sin doble conteo |
| `reports/project-supplier-report-pure.ts`, `procurement-deviation.service.ts` | También hay agregaciones por OC/proveedor; no confundir ese grano con el detalle por línea de EDT |
| `reports/project-progress.service.ts` | Curva de compromiso por fecha de la OC; aplicar el último saldo a esa fecha reescribiría el pasado |
| `materials/material-commitment-pure.ts`, `resources/project-resource-board.service.ts` | La cantidad pedida participa en faltantes y prefills; conservar la cantidad original como cobertura dejaría una necesidad falsamente cubierta |
| `procurement/purchase-request-to-po.service.ts`, BR-PUR-024 | Una adjudicación activa por línea completa de SC; cierre no es anulación ni división de adjudicación |

## 3. Alcance y permisos aprobados

- Obra operativa y acceso actual a tenant, empresa y proyecto. OC en CONFIRMED o PARTIALLY_RECEIVED, con al menos una cantidad pendiente positiva.
- Cerrar y reabrir: **OWNER/ADMIN**, además de permisos vigentes de Compras y consulta AP y módulos PROCUREMENT/AP habilitados. El primer corte requiere poder revisar el impacto financiero completo. El permiso de depósito, por sí solo, no habilita estas acciones.
- Reutilizar los controles vigentes de umbral, alto nivel y segregación de aprobación de OC sobre el importe original en ARS. No evaluar solo el pequeño saldo liberado para eludir una autorización. No crear configuración ni permiso adicional en este corte.
- Motivo obligatorio entre 3 y 2.000 caracteres para ambas acciones. Fecha/hora y autor determinados por servidor; sin fecha retroactiva.
- Los lectores autorizados de Compras podrán consultar el cierre y los importes comerciales que ya pueden ver. Las facturas/saldos AP siguen sus permisos actuales, sin filtraciones por conteos o advertencias.
- No agregar bloqueo de período a una acción operativa que no crea tesorería ni asiento: preservar D-078. Cerrar no modifica el presupuesto ni su versión.

## 4. Precondiciones y revisión humana

La vista previa mostrará por línea: cantidad original, recibida confirmada, saldo a desistir y cantidad que conserva compromiso; componentes original/vigente/liberado en moneda de OC. Mostrará además facturas/borradores y obligaciones accesibles con sus advertencias, separadas del saldo físico.

Antes de confirmar se verificará el grafo de empresa/obra/proveedor, unidades, sumas de recepción y componentes monetarios. `receivedQuantity` debe reconciliar con recepciones CONFIRMED. Una inconsistencia impide cerrar y explica el documento a revisar; no se corrige historia silenciosamente. Sobre-recepciones válidas dentro de tolerancia conservan sus cantidades físicas reales.

**Recepciones DRAFT:** si existe alguna, el cierre se bloquea hasta confirmar o anular expresamente cada borrador por su flujo habitual. No se cancela evidencia ni se liberan reservas por detrás del usuario. Una carrera de creación/confirmación de recepción invalida la revisión del cierre.

**Facturas DRAFT/ISSUED y notas:** no bloquean por el mero hecho de existir. Se muestran antes de confirmar, especialmente si hay facturación por encima de lo recibido, vínculos de línea ausentes o deuda pendiente. El usuario confirma expresamente que cerrar entregas no elimina deuda. Un fallo técnico al obtener esa revisión no se presenta como ausencia de facturas.

El cliente envía OC, clave UUID de operación, motivo y huella de la revisión. Nunca cantidades o importes a persistir como autoridad. El servidor recalcula dentro de la transacción; si cambió el grafo relevante, devuelve conflicto y exige actualizar la revisión. La huella incluye cierre vigente, líneas originales/recibidas, borradores de recepción, facturas/notas y sus versiones/obligaciones, y la política de autorización utilizada.

## 5. Efecto físico y económico

Las expresiones, precisión y ejemplos viven exclusivamente en [PURCHASE_ORDER_CLOSURE_FORMULAS.md](../04-formulas/PURCHASE_ORDER_CLOSURE_FORMULAS.md), aprobadas por D-155.

- No editar `quantity`, precios, descuento, IVA, IIBB, FX ni totales originales. No fabricar recepción por lo desistido.
- Conservar `receivedQuantity` y el estado físico existente. Mostrar **Saldo cerrado** como condición independiente; no usar RECEIVED ni CANCELLED para afirmar algo que no ocurrió.
- Pendiente de entrega operativo cero mientras esté cerrado; cantidad desistida visible. La cobertura pedida de materiales/recursos usa cantidad vigente, sin cambiar lo efectivamente recibido/consumido.
- El compromiso neto vigente baja por el saldo desistido. Devengado, NC/ND, deuda, pagos, caja y stock se calculan con los documentos vigentes como hasta ahora. Una factura superior al compromiso retenido sigue siendo obligación.
- Reutilizar el reparto del devengado y los pisos por origen existentes. Los pesos de fallback D-066 siguen basados en líneas originales, no en las reducidas ni en un total que pudo quedar cero. No desplazar una factura a otra partida para que coincida con el cierre.
- Fuente compartida de compromiso vigente por línea, consumida por los reportes; conservar base neta, grano, moneda y filtros de cada reporte. El reporte por proveedor agrega por OC y EDT conserva su grano por línea/partida. No cambiar esa semántica en secreto ni prometer igualdad entre agregaciones con distinto grano. Casos con facturas desiguales entre líneas deben documentarse en pruebas de ambos recorridos.
- Sin cierre activo, resultados operativos/financieros idénticos a los actuales. No completar ni cerrar automáticamente órdenes históricas.

## 6. Entregas tardías, reversas y reapertura

| Operación | Con cierre activo |
|---|---|
| Crear, editar o confirmar recepción; aplicar remito asistido | Rechazada; primero reabrir con permiso y motivo. Incluye formularios abiertos antes del cierre y llamadas directas al servicio |
| Anular recepción CONFIRMED | Rechazada hasta reabrir; evita que una reversa aumente un saldo desistido sin revisión |
| Anular DRAFT histórico encontrado | Puede conservar su acción habitual para limpieza explícita; no tiene stock y no altera el cierre |
| Consultar recepción/original/stock | Lectura habitual autorizada |
| Crear/editar/emitir/anular factura o NC/ND; pagar | Flujo AP actual; cierre no es bloqueo de registro de una obligación ni autorización para eludir sus controles |
| Crear borrador automático desde OC | Solo cantidades efectivamente recibidas pendientes según D-108/D-145; no generar líneas por lo desistido ni completar el total original cuando no hubo recepción |
| Anular OC | Rechazada mientras tenga cierre activo; reabrir y después aplicar los frenos de anulación existentes |

Reabrir deja sin efecto **todo** el cierre vigente, no cambia el original y restaura su compromiso. Las cantidades ya recibidas continúan recibidas. Requiere nueva revisión, motivo y autorización vigentes; no basta haber sido quien cerró. Una nueva recepción o anulación posterior usa los controles habituales. Si se vuelve a cerrar, se crea otro antecedente con nuevas cantidades/revisión; nunca se sobrescribe el anterior.

NC/ND posteriores y cancelaciones de factura modifican devengado/deuda por sus servicios existentes. No reabren entregas ni reactivan el saldo desistido. Si una NC reduce el devengado por debajo del compromiso retenido, puede quedar compromiso abierto por la parte retenida; el cierre no equivale a liquidación financiera final.

## 7. SC, presupuesto y comunicación

- Conservar `isActiveAward`, vínculos SC/cotización y la inmutabilidad de la adjudicación. No liberar la línea de SC como si la OC estuviera CANCELLED ni crear una segunda adjudicación contra el mismo renglón.
- `COMPLETED` de SC conserva el significado vigente de compra adjudicada/confirmada. El detalle debe mostrar que una OC vinculada tiene saldo cerrado; no afirmar entrega completa. Si se necesita comprar a otro proveedor lo desistido, se crea una **nueva SC u OC directa** por las reglas actuales. No se clonan cantidades ni se obvia el umbral de solicitud automáticamente.
- La necesidad presupuestaria sigue existiendo: liberar el pedido puede hacer aparecer un faltante en materiales/recursos/cronograma. No es un ahorro presupuestario definitivo ni una decisión de eliminar esa necesidad.
- Suprimir solo pendientes y alertas de **entrega** de la OC cerrada. Mantener facturación de lo recibido, pagos y obligaciones pendientes. Historial de notificaciones recibido se conserva; acciones consultan la situación actual.
- PDF de la OC conserva el original y añade una sección factual de cierre (fecha y cantidades originales/recibidas/desistidas), sin publicar motivo interno, presupuesto o aprobadores. No equivale a aceptación del proveedor.
- B2/B3 WhatsApp y compartir documento mantienen confirmación explícita. El documento de una preparación nueva incluye el cierre y su huella; no reenviar ni alterar entregas previas. Sin envíos automáticos ni plantillas nuevas por este cambio.

## 8. Modelo técnico aprobado

D-155 autoriza la migración aditiva de este modelo. Dos entidades operativas nuevas **con `tenantId` propio**; ninguna excepción nueva al catálogo ADR-018.

| Entidad | Campos propuestos y límites |
|---|---|
| `PurchaseOrderClosure` | `id` UUID; `tenantId`, `companyId`, `projectId`, `purchaseOrderId` obligatorios; `requestKey` UUID; `requestHash`, `reviewFingerprint` SHA-256; `reason` varchar(2000); `closedAt`, `closedByUserId`; `currency` varchar(3), `fxRate` Decimal(18,6); `amountsSnapshot` JSON v1 cerrado; `reopenedAt`, `reopenedByUserId`, `reopenReason`, `reopenRequestKey`, `reopenRequestHash` nullable como grupo completo; `createdAt`, `updatedAt`, `createdBy`, `updatedBy` |
| `PurchaseOrderClosureLine` | `id` UUID; `tenantId`, `closureId`, `purchaseOrderId`, `purchaseOrderLineId`; `originalQuantity`, `receivedQuantity`, `closedQuantity`, `retainedQuantity` Decimal(18,4); `amountsSnapshot` JSON v1 cerrado; `createdAt`, `updatedAt`, `createdBy`, `updatedBy` |

`amountsSnapshot` de raíz contiene `version: 1` y grupos `original`, `retained`, `released`, cada uno con `subtotal`, `taxAmount`, `iibbPerceptionAmount`, `totalAmount`, `totalAmountArs` como strings monetarios a 2 dp. El de línea contiene `version: 1` y esos tres grupos con `subtotal`, `taxAmount`, `totalAmount`; sin montos JS Number, claves extra ni texto de documentos. Valores calculados exclusivamente por servidor. Snapshot de cierre y líneas inmutables; solo se completa el grupo de reapertura una vez.

Integridad aprobada:

- FK de raíz a OC por `(tenantId, companyId, projectId, purchaseOrderId)` y clave compuesta correspondiente en OC; FK tenant y actores. Relaciones con borrado Restrict y verificación de todos los padres.
- FK de línea a cierre por `(tenantId, purchaseOrderId, closureId)` y a línea de OC por `(purchaseOrderId, purchaseOrderLineId)`; claves compuestas correspondientes, sin agregar tenant artificialmente a hijos históricos del catálogo.
- Un cierre activo por `(tenantId, purchaseOrderId)` con índice parcial `reopenedAt IS NULL`; una fila por `(closureId, purchaseOrderLineId)`.
- Unicidad tenant/requestKey para cerrar y tenant/reopenRequestKey para reabrir (dos espacios de idempotencia por acción). Misma clave con otra solicitud produce conflicto.
- Checks de cantidades no negativas, retención dentro de la cantidad original, conservación de original/retención/desistimiento; cantidades recibidas pueden exceder original por tolerancia válida. Checks del grupo completo de reapertura y hashes válidos. Validación estricta de snapshots en servicio.
- Lifecycle derivado: activo al crear; reabierto al completar el grupo de reapertura. Incorporarlo a STATE_MACHINES antes de implementación, sin agregar CLOSED a PurchaseOrderStatus.
- Eventos nuevos aprobados `purchase_order.balance_closed` y `purchase_order.balance_reopened`, con IDs y deltas derivados, alcance y actor; sin datos AP sensibles en logs. Actualizar `updatedAt/updatedBy` de la OC para invalidar sus revisiones/preparaciones, sin cambiar su estado/importes.

Migración aditiva, sin backfill. La implementación actualiza documentos canónicos, catálogo de tenant, validadores, repositorios, servicios, controles de despliegue, Guía/Help/AI y pruebas en la misma entrega.

## 9. Concurrencia, recuperación y consumidores

Servicios aprobados: `previewPurchaseOrderClosure`, `closePurchaseOrderBalance`, `previewPurchaseOrderReopening`, `reopenPurchaseOrderBalance` y lectura de historial autorizado. Mutaciones transaccionales; bloqueos de proyecto/empresa y OC antes de calcular, revisar cierre activo y guardar; orden compatible con recepciones y AP existentes. No llamadas externas dentro de transacciones.

Todos los caminos que afecten recepción, anulación, facturación vinculada o saldo deben coordinarse con los mismos bloqueos de proyecto/OC. Comprobar permiso/módulos/obra nuevamente antes de mutar. No confiar en botones, snapshots de navegador ni `updatedAt` de la OC como única evidencia de factura modificada.

Reintentar una operación ya comprometida devuelve su antecedente duradero, aunque posteriormente se haya reabierto/cerrado de nuevo; no repite efectos. La respuesta distingue resultado de aquella operación de situación vigente. Una respuesta perdida se recupera por la misma clave; no genera otro cierre. Doble clic con claves diferentes también queda limitado por el cierre activo y la huella de revisión.

| Consumidor | Cambio necesario para una implementación completa |
|---|---|
| OC, recibos y asistente de remito | Pendiente/cierre independiente; guards de servidor en todos los caminos y reservas; historial y recuperación |
| AP y conciliación OC/factura | Mantener obligaciones; defaults solo sobre recibido y avisos de cierre/importe superior; conservar D-145 |
| EDT/costos, desvíos y proveedores, GG, KPIs y exportaciones | Usar el compromiso vigente compartido con base/grano/moneda actuales; exportar original, liberado y vigente cuando corresponda |
| Materiales, recursos y abastecimiento de cronograma | Pedido vigente y faltante real; conservar recibido/consumido; no volver a comprar automáticamente |
| Saldo de partida al armar otra OC | Descontar compromiso vigente, con las guardas de moneda D-125 |
| Curvas históricas de progreso | Ajuste de compromiso en fecha real de cierre/reapertura sobre el mismo origen; nunca reemplazar el valor original en la fecha de emisión |
| Pendientes, alertas, seguimiento de entregas y evidencia del proveedor | Distinguir saldo desistido de entrega completa; evitar alertas de entrega cerrada sin suprimir obligaciones |
| PDF/WhatsApp, ayuda, consultas AI | Estado comercial factual, autorizaciones y fuentes vigentes; no nuevas comunicaciones ni herramientas de escritura AI |

Reportes que filtran **cohorte por fecha de emisión** conservan ese alcance y muestran situación vigente; no se presentan como un cierre histórico a esa fecha. Las curvas/eventos por fecha usan la secuencia cierre/reapertura. Usar la zona de producto y los helpers de calendario existentes; no reinterpretar la fecha del servidor como una fecha contable elegida por el usuario.

## 10. Criterios de aceptación antes de publicar código

1. Casos numéricos de las fórmulas: cero recibido, parcial, facturado menor/mayor, NC/ND, sobre-recepción, precio cero, centavos/FX y dos OC independientes. Sin cierre se conserva exactamente el resultado anterior.
2. SQL descartable: cierre/reapertura repetidos, doble pestaña con claves distintas, respuesta perdida después de commit, revisión obsoleta, cierre vs recepción/confirmación/anulación, factura concurrente, rollback total y reapertura después de cambios AP.
3. Tenant/empresa/proyecto ajenos, rol/permiso/módulo revocado, obra cerrada, original financiero o relaciones inconsistentes y segregación de aprobación.
4. Ningún cierre cambia filas de recepción/stock, AP/NC/ND, Payable, Payment o AccountMovement; una reapertura tampoco. Referencias y actor originales preservados.
5. Matriz de consumidores anterior completa: faltantes, reportes por grano, historial temporal, alertas, PDF y exportaciones. Casos DRAFT editados y facturas históricas sin vínculo de línea.
6. Navegador escritorio/tablet/celular: revisión con importes, motivo, confirmar, recuperar resultado, historial, bloquear recepción tardía, reabrir y continuar por servicios existentes. Guía/Help/knowledge describen solo funciones realmente implementadas.
7. Migración y verificación en endpoint productivo validado cuando se publique; no basta DB local/dev. Mantener rollback de aplicación compatible con datos existentes y no eliminar cierres históricos.

La aprobación habilita implementar este contrato completo. El estado de implementación, pruebas y publicación se informa en el plan; aprobación no equivale a despliegue.
