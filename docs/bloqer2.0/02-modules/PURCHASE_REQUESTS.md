# Solicitudes de compra y cotizaciones

> Ver [D-044](../00-product/DECISION_LOG.md#d-044--solicitud-de-compra-cotizaciones-y-flujo-de-oc), [D-050](../00-product/DECISION_LOG.md#d-050--procedimientos-de-oc-wbs-obligatorio-cotizaciones-comparables-notificaciones-y-rechazo).

## 1. Objetivo
Canalizar pedidos de obra (PM / capataz) hacia compras con **cotizaciones comparables** (precio y plazo) y aprobación de OC segregada, **antes** de comprometer costo en proyecto.

## 2. Usuarios y roles que lo usan
- **PM / capataz:** crean y envían solicitudes (`EDIT PURCHASE_REQUESTS`).
- **PROCUREMENT:** cargan cotizaciones, seleccionan proveedor, generan y operan la OC.
- **OWNER / ADMIN:** aprueban OC de alto monto o desvío; emergencia sobre umbral.

## 3. Problema que resuelve
Pedidos informales sin comparación de ofertas ni vínculo a partida presupuestada.

## 4. Datos que consume (inputs)
- Proyecto, líneas con **WBS ITEM obligatorio** ([BR-PUR-007]), cantidad, unidad, descripción.
- Proveedores (Contact rol SUPPLIER) para cotizaciones.
- `CompanyProcurementSettings` (`minQuotesRequired`, `maxQuotesAllowed`, umbrales).

## 5. Datos que produce (outputs)
- `PurchaseRequest` numerada `SC-NNN` (por empresa).
- `ProcurementQuote` / líneas con precio, impuestos, **plazo de entrega**, vigencia.
- Una o más OC en `DRAFT` al adjudicar líneas (por cotización/proveedor); SC `QUOTE_SELECTED` con cobertura 100 %; `COMPLETED` cuando todas las OC de cobertura están confirmadas ([BR-PUR-024]).

## 6. Entidades principales

| Entidad | Descripción |
|---|---|
| `PurchaseRequest` | Solicitud por proyecto (`SC-NNN`). |
| `PurchaseRequestLine` | Ítems pedidos (**WBS obligatorio**); snapshot APU al enviar. |
| `ProcurementQuote` | Cotización de un proveedor sobre una solicitud. |
| `ProcurementQuoteLine` | Precio por línea de solicitud. |
| `CompanyProcurementSettings` | Política 1:1 con `Company`. |

## 7. Estados y transiciones
Ver [`STATE_MACHINES.md`](../01-domain/STATE_MACHINES.md) §7b.

`DRAFT` → `SUBMITTED` → `QUOTE_SELECTED` → `COMPLETED` | `CANCELLED`

### ProcurementQuote
`DRAFT` | `RECEIVED` → `SELECTED` | `REJECTED` | `SUPERSEDED`

## 8. Acciones disponibles

**Alta manual interrumpida.** El intento conserva el mismo UUID en el navegador por cuenta, empresa y obra. El servicio comprueba los permisos vigentes y la huella del alta original en auditoría. **Verificar guardado** permite consultar si ya se creó la solicitud. **Empezar otra solicitud** inicia un pedido distinto tras revisar el listado. Ver [Guía §9.4](../GUIA_OPERATIVA_BLOQER_V2.md).
1. Crear / editar SC en borrador (todas las líneas con WBS).
2. **Enviar** → snapshot de costo unitario presupuestario + cantidad; notifica a Compras ([BR-PUR-015]).
3. **Devolver a borrador** desde `SUBMITTED` con motivo ([BR-PUR-025], D-126): solo si nunca tuvo cotizaciones de ningún estado y no hay OC/cobertura que lo impida; limpia snapshots y permite editar de nuevo. Con historial se conserva la solicitud y se usa una nueva para cambiar ítems. Un borrador histórico con cotizaciones permite corregir fecha/notas, conservando ítems, cantidades y snapshots al reenviar.
4. Cargar ofertas suficientes para alcanzar `minQuotesRequired` por ítem (clasificación/precio por línea + **plazo de entrega** + `validUntil`, D-118).
5. **Comparar** cotizaciones (total, desglose, plazo, ref. presupuesto / saldo de partida).
6. Adjudicar por ítem (o atajo **Adjudicar cotizados** con confirmación en **Generar OC en borrador** sobre líneas libres de importe positivo) → una o más OC `DRAFT` ([BR-PUR-024]); los bonificados se seleccionan explícitamente en la matriz. Cobertura parcial deja la SC en `SUBMITTED`.
7. Seguir workflow de cada OC (enviar → aprobar o devolver → confirmar).

## 9. Pantallas y vistas necesarias
- `/proyectos/[id]/solicitudes-compra` — listado; filtro pendientes de cotización.
- Detalle SC: líneas con **costo referencial** y WBS; tabla comparativa de cotizaciones; adjuntos.
- Enlaces de Materiales, Mano de obra y Equipos usan el faltante vigente solo con cobertura verificable. Sin datos suficientes, se conserva la referencia y se requiere cantidad manual. Agregar faltantes omite las cantidades desconocidas. La edición permitida de fecha y notas se conserva aun sin acceso al selector de líneas.
- Orientación de consulta: OC vinculadas con estado en español y próximo paso; Enviada identifica el envío a Compras, no una aprobación de OC. Cotizaciones y adjuntos siguen consultables al completar la SC; celular muestra también vigencia y adjuntos por proveedor. Ayuda para ofertas vencidas/compras realizadas enlaza el procedimiento vigente, sin cambiar estados, permisos ni documentos.
- Resumen del proyecto: contador de SC + alerta si hay enviadas sin cotizar.

## 10. Reglas de negocio
- [BR-PUR-007] WBS obligatorio; GG de obra = partida WBS, no línea sin imputación.
- [BR-PUR-008] OC directa restringida por umbral / política.
- [BR-PUR-009] Tiers de varianza (aplican al enviar la OC generada).
- [BR-PUR-010] Cotizaciones mínimas + vigencia + plazo comparable.
- [BR-PUR-024] Adjudicación multi-OC por línea completa (sin partir qty).
- [BR-PUR-025] Devolver SC a borrador solo sin cotizaciones ni OC.
- [BR-PUR-011] Costo referencial y saldo de partida visibles.
- [BR-APR-004] Segregación: quien solicita no aprueba (salvo excepción de settings).
- [BR-APR-005] Factura directa a obra sobre umbral.

## 11. Validaciones
- Cada línea: `wbs_node_id` de ítem del presupuesto APPROVED/CLOSED del proyecto.
- Cotización debe representar **todas** las líneas de la SC, indicando Cotizado / No cotizado / Bonificado ([D-118]); un proveedor activo por cotización activa. Cotizado tiene total positivo; No cotizado lleva precio/descuento/importes cero; Bonificado tiene total cero. El total de la cotización completa debe ser positivo.
- Adjudicación: línea SC entera a un solo proveedor/OC; N OC por SC sin solapar líneas ([BR-PUR-024]).
- No adjudicar cotización vencida ni por debajo del mínimo por ítem: cuentan renglones cotizados/bonificados de ofertas `RECEIVED`/`SELECTED`; no cuentan No cotizado ni cero histórico sin clasificar. La vigencia se valida en la oferta seleccionada.
- `validUntil` es fecha calendario (`@db.Date`): se compara con el día de la plataforma (Argentina), no con la hora actual. La fecha indicada todavía es válida; vence al comenzar el día siguiente. Usa el mismo criterio de fechas que las alertas de compras.
- Cotización usada por OC activa: no editar ni eliminar (freeze).
- Históricos conservan `offerKind = null` y sus importes; no hay backfill. Si el total de línea es positivo sigue disponible; un cero pendiente exige revisión antes de adjudicar. Las OC ya procesadas no se invalidan ni recalculan. Si la oferta está congelada, no se habilita edición excepcional.

## 12. Fórmulas relacionadas
- Baseline: insumo APU explícito de la partida (incluye LABOR/EQUIPMENT), o fallback documentado; referencia identificada con moneda y unidad. El estimado presupuestario solo existe si todos sus ítems tienen base comparable en la misma moneda; no se muestra un subtotal parcial como total. Ver D-125 y [`COST_FORMULAS.md`](../04-formulas/COST_FORMULAS.md).

## 13. Casos borde
- Anular SC con OC `DRAFT`: se puede; con OC activa no-DRAFT: bloqueado.
- Anular OC `DRAFT` vinculada: SC vuelve a `SUBMITTED` y cotización seleccionada vuelve a `RECEIVED`.
- Sin baseline de partida comparable (ni insumo MATERIAL ni costo dir. /u en unidad física): al enviar la OC → `NO_BUDGET_BASELINE` + justificación ([BR-PUR-009]). Partida en `gl` vs línea física no es desvío unitario.

## 14. Reportes relacionados
- SC pendientes de cotización; tiempo promedio SC → OC confirmada; desvío cotización vs presupuesto.

## 15. Relación con otros módulos
- [`PROCUREMENT.md`](./PROCUREMENT.md), [`PURCHASE_ORDERS_AND_RECEIPTS.md`](./PURCHASE_ORDERS_AND_RECEIPTS.md), WBS/Presupuesto, Notificaciones.

## 16. Permisos (resumen)

| Acción | Módulo / helper | Roles típicos |
|--------|-----------------|-------------|
| Ver solicitudes | `VIEW PURCHASE_REQUESTS` | PM, capataz, compras, depósito (V), finanzas (V) |
| Crear / enviar / editar borrador / devolver a borrador | `EDIT PURCHASE_REQUESTS` | PM, capataz |
| Cargar cotización / generar OC | `canManageProcurementQuotes` (= editar OC) | Compras, PM (OC borrador) |
| Aprobar OC | `canApprovePurchaseOrders` | Compras, owner/admin — no el solicitante (BR-APR-004) |

Matriz canónica: [`PERMISSIONS_MATRIX.md`](../00-product/PERMISSIONS_MATRIX.md).

## 17. Eventos / notificaciones
- `purchase_request.created` / `submitted` / `returned_for_changes` / `cancelled`
- `procurement_quote.received` / `selected`
- Notificar Compras al enviar SC; notificar solicitante cuando hay cotización seleccionada / OC confirmada o rechazada ([BR-PUR-015], [D-050]). Email e in-app identifican organización, proyecto y solicitante.

## 18. Fase de implementación
**Fase 1 implementada.** WBS obligatorio, plazo, referencia/saldo, email e in-app/SLA tienen implementación. AG-06 verifica contratos, aislamiento, concurrencia y preservación histórica D-126; el envío real por proveedores externos queda fuera de la base aislada.

## Hallazgo — AG-06: historial y lista de gaps

La documentación anterior no distinguía ofertas históricas al devolver una SC y seguía enumerando funcionalidades ya existentes como pendientes. D-126 resuelve la primera contradicción; el inventario actual reemplaza la segunda. D-125 exige identificar la moneda de cada referencia, incluso en solicitudes con partidas de presupuestos diferentes.

## 18.1 Preparación por audio revisada (D-148 / ADR-020)

En **Nueva solicitud**, **Dictar solicitud** aparece únicamente con la capacidad habilitada. Grabar hasta 60 segundos o elegir WebM/MP4/WAV de hasta 3 MiB; también se puede escribir el texto. La transcripción y la propuesta pasan por el proveedor IA existente; no se guardan audio, transcripción ni propuesta en Bloqer. Solo el formulario revisado se persiste mediante el alta DRAFT vigente. El uso del proveedor puede tener costo; no se agrega un servicio ni una dependencia.

El usuario revisa el texto antes de **Preparar renglones**. Los campos desconocidos quedan vacíos; fechas relativas requieren fecha explícita. **Usar propuesta y completar** reemplaza renglones, fecha y observaciones del formulario: el usuario elige partida, completa descripción/cantidad/unidad y fecha y confirma una segunda revisión. Cualquier edición invalida esa revisión. **Guardar borrador** no envía a Compras ni crea OC. El envío sigue siendo una acción posterior explícita.

Los servicios verifican sesión, tenant, módulo, permisos EDIT y acceso/estado de obra antes del proveedor. No se aceptan IDs de negocio del modelo. Cancelar descarta respuestas tardías y detiene el micrófono; fallos conservan el texto editable y permiten continuar manualmente. Sin tools WRITE, nuevos campos, estados, eventos ni migraciones. Los recorridos con IA interceptada no acreditan calidad de transcripción real.

## Hallazgo — selección y consulta de la partida del borrador

El selector de partidas exigía acceso a órdenes de compra al abrir el listado, el alta o la edición de una SC. Ahora acepta el permiso de edición de solicitudes de §16 y consulta los ítems del presupuesto aprobado o cerrado de la empresa y obra habilitadas. Los saldos de órdenes conservan su permiso propio. La ficha muestra la partida guardada de cada renglón en todos los tamaños de pantalla. El jefe de obra puede cotejarla con el capataz buscando el mismo número de SC en **Borrador**.

## 19. Preguntas abiertas

### Bloque 5/E1 — lectura asistida de cotizaciones

En una SC **Enviada**, con permiso de cargar cotizaciones, el formulario **Cargar cotización** está disponible también en celular. Si está habilitada la capacidad, **Leer cotización desde archivo** acepta PDF/JPG/PNG/WebP de hasta 3 MiB. **Leer oferta** envía el archivo al proveedor IA configurado y devuelve evidencia efímera, sin IDs internos ni herramientas operativas. El servicio autoriza tenant, empresa, usuario, obra y solicitud antes del proveedor y comprueba que la SC admite nuevas ofertas.

El usuario vincula cada renglón leído con un ítem de la SC o lo excluye expresamente. No hay vinculación automática: las cantidades y unidades deben coincidir, sin conversiones ni modificación de la SC; las diferencias o datos de cantidad/unidad desconocidos requieren carga manual. Las omisiones no se clasifican como No cotizado y un cero no implica Bonificado. Las clasificaciones siguen D-118.

**Aplicar propuesta al formulario** reemplaza los valores actuales, no guarda. El proveedor se elige manualmente; moneda, IVA, descuento e IIBB desconocidos quedan pendientes de completar, FX se ingresa manualmente y plazo/vigencia conservan el contrato vigente. Se revisan precios con/sin IVA, total, correspondencias y exclusiones. Cambiar los valores después de confirmar invalida la revisión, incluso si se vuelve al valor anterior. **Registrar cotización** usa el servicio canónico y crea una oferta **Recibida**; no selecciona proveedor ganador, no genera OC ni adjudica. Ofertas existentes/congeladas no reciben propuestas de archivo.

La comparación de importes usa el kernel actual: cargos no representables o totales completos inconsistentes se derivan a carga manual. Los importes incompletos no se completan con supuestos. La evidencia no se persiste ni se adjunta automáticamente; después de registrar, el original se agrega por **Adjuntos por cotización**. Flag propio `BLOQER_AI_PROCUREMENT_QUOTE_PREVIEW_ENABLED=false`, además de los gates globales/producción, sin nuevos servicios, dependencias o campos persistidos. La activación requiere piloto real separado; las pruebas con IA interceptada no acreditan precisión de lectura.
- SLA exacto (horas) por defecto en settings — sugerido 48–72 h; no bloquea el procedimiento.
## Respuesta externa por enlace — D-149 / ADR-021

Capacidad opcional y apagada por defecto. En una SC Enviada de obra activa, Compras puede crear un enlace para un proveedor activo del tenant. Es un permiso acotado a esa SC, empresa y proyecto, sin cuenta externa. Vence en siete días; quien lo tenga puede responder. Un nuevo enlace revoca el anterior pendiente del mismo proveedor/SC. La entrega es manual: no envía emails ni WhatsApp.

El proveedor sólo ve nombres de empresa, obra y proveedor, código SC y descripciones, cantidades y unidades solicitadas. No accede a presupuestos, WBS/APU, otras ofertas, archivos, IA ni navegación interna. Completa moneda, interpretación de IVA, IIBB, plazo, vigencia, observaciones y oferta/precio/IVA/descuento de cada ítem. No modifica cantidades ni unidades. D-118 y el kernel financiero se validan en servidor.

Una única respuesta definitiva queda como evidencia inmutable en `ProcurementQuoteInvitation`; reintentos idénticos son idempotentes. No crea una cotización automáticamente. Compras revisa, puede corregir los valores a incorporar y completa FX si corresponde. La incorporación usa el servicio canónico de `ProcurementQuote` en la misma transacción que registra el vínculo: genera `RECEIVED`, nunca adjudica ni crea OC. Se conserva la respuesta original y el revisor. La expiración/revocación no elimina una respuesta ya recibida; cambios en la estructura o ciclo de envío de la SC bloquean su incorporación. Eliminar una cotización incorporada no permite volver a importar la evidencia.

Límites: 200 ítems, cuerpo 256 KiB, observaciones 2000 caracteres, sin adjuntos. El emisor debe conservar membresía, rol, alcance de empresa y acceso al proyecto; módulo, empresa, tenant, proyecto y proveedor deben seguir habilitados. El guard público no construye un contexto de usuario interno. Ver ADR-021, guía §9.1.1 y pruebas SQL de aislamiento/concurrencia.

