# A1/A4 — Ingreso documental y recuperación del borrador AP

## Extensión fiscal aprobada el 03/12/2026

La revisión v3 admite facturas A/B/C/E y notas de crédito o débito vinculadas a la factura emitida del mismo ámbito, proveedor, moneda y letra. Persiste la moneda y el FX manual en la revisión, crea el comprobante con esos valores y adopta el original en la misma transacción. Los borradores v1/v2 siguen interpretándose como facturas ARS. La referencia revisada se compara por tipo fiscal, CUIT, letra, punto y número. Para una nota sobre una factura consolidada se conserva el renglón de origen y se aplican los límites y el reparto de Q-062. La lectura asistida requiere original verificado y confirmación humana. El operador completa el tipo de cambio y elige la factura y los renglones.


**Estado: APROBADO — D-154 / ADR-024.** Fecha: 30/11/2026. El Owner indicó «ok procede» después del alcance concreto A1/A4: lotes, revisión, coincidencias y recuperación entre dispositivos. Resuelve Q-093/Q-094. El lenguaje condicional que sigue conserva la propuesta aceptada; la disponibilidad se acredita mediante pruebas y publicación de la implementación.

## 1. Resultado propuesto y alcance

**Extensión I1, posterior al corte web inicial.** El piloto de demo registra cada original recibido por correo en la bandeja corporativa del destinatario. Reutiliza la identidad única del ingreso, el original confirmado y el flujo humano de revisión de A1. El ámbito y la trazabilidad se documentan en [D-165](../00-product/DECISION_LOG.md#d-165--recepción-documental-por-correo-en-demo) y [ADR-032](./ARCHITECTURE_DECISION_RECORDS.md#adr-032--recepción-de-originales-en-la-bandeja-de-empresa).

Desde una bandeja de la empresa activa, una persona con permisos AP podría guardar originales, revisar su contenido y crear un borrador por documento. Podría continuar desde otro dispositivo y recuperar el resultado de un guardado cuya respuesta se perdió. Una coincidencia fiscal produciría una **advertencia sin bloquear, fusionar, anular ni sustituir comprobantes**.

El primer corte sería web, exclusivamente para el alta manual de `SupplierInvoice` normal `INVOICE` en **ARS**, con empresa obligatoria y proyecto opcional. La lectura AI conservaría el alcance de ADR-019: PDF/JPEG/PNG/WebP, revisión humana y cálculos del kernel vigente. Otras monedas y tipos seguirían por sus rutas actuales, fuera de esta bandeja y de su garantía nueva de recuperación. Ningún ingreso emitiría, pagaría, aprobaría, modificaría stock ni crearía contactos. Los borradores automáticos de OC/recepción/certificación conservarían sus servicios y reglas.

La bandeja no conectaría correo ni WhatsApp, no leería enlaces remotos y no agregaría escáner, procesamiento AI en segundo plano ni integración fiscal externa. Una misma factura recibida por otro canal y cargada manualmente podría advertir una coincidencia por su referencia revisada; eso no equivale a tener deduplicación automática entre canales. NC/ND y otros tipos documentales quedarían fuera de este primer ingreso asistido.

## 2. Base existente comprobada

| Pieza actual | Garantía que ya existe | Límite comprobado |
|---|---|---|
| [`SupplierInvoice`](../../../packages/database/prisma/schema.prisma), `number` y `@@unique([tenantId, companyId, documentKind, number])` | Correlativo interno por empresa/tipo | No representa punto de venta ni número fiscal del proveedor |
| [`createSupplierInvoice`](../../../packages/services/src/ap/supplier-invoice.service.ts) y [`createSupplierInvoiceSchema`](../../../packages/validators/src/ap.ts) | Alta DRAFT, validaciones AP, bloqueo de proyecto/empresa, numeración, líneas, totales y auditoría en transacción; admite `options.tx` para composición interna | No acepta ni escribe una clave idempotente para el alta manual |
| `SupplierInvoice.idempotencyKey` y [`registerApExpense`](../../../packages/services/src/ap/register-ap-expense.service.ts) | UUID e índice parcial único por tenant; reintento del flujo de gasto `ISSUED + Payable`, con pago opcional | Su replay carga obligación/pagos y compara ese flujo. No es un contrato de creación DRAFT ni un registro inmutable de su solicitud |
| `Contact.taxId`, `taxIdType`, `country` y `@@unique([tenantId, taxId])` | Identidad actual del contacto; unicidad del valor almacenado de `taxId` por tenant | No es una copia de la identidad del emisor declarada en un comprobante; el contacto puede editarse y no se debe inferir retroactivamente una referencia fiscal |
| [`SupplierInvoiceDocumentFields`](../../../packages/ai/src/document-extraction/supplier-invoice-document.ts) | Lee `fiscalReference` y `supplierTaxId` en una propuesta efímera | No persiste esos campos ni verifica duplicados |
| [`DocumentAttachment`](../../../packages/database/prisma/schema.prisma) | Tenant obligatorio, empresa/proyecto, enlace operativo, estados de archivo, clave idempotente y SHA-256 nullable | No hay raíz de bandeja ni enlace `DOCUMENT_INTAKE_ITEM` |
| [`initiateDocumentUpload` / `confirmDocumentUpload`](../../../packages/services/src/documents/document.service.ts) | Subida directa a R2, tamaño/tipo comprobados, URL temporal, transición `UPLOADING → ACTIVE` y repetición de la confirmación; la intención de subida compara padre, alcance, metadatos y autor | Requiere un padre existente. La confirmación directa comprueba tamaño y firma del archivo, pero no rellena `contentSha256`; el carril de `uploadDocument` con bytes en servidor sí calcula ese hash |
| [`clientUploadDocument`](../../../apps/web/features/documents/lib/client-upload-document.ts) | PUT con `If-None-Match: *`; un 412 permite confirmar bytes ya subidos; el ID conocido permite reintentar confirmación | Un `File` local no sobrevive al cierre del navegador ni aparece en otro dispositivo |
| [`usePendingEntityEvidence`](../../../apps/web/features/documents/lib/use-pending-entity-evidence.ts) | Conserva el ID creado y reintenta archivos fallidos sobre ese ID mientras continúa montado el flujo | No recupera una respuesta de alta perdida ni conserva el original local entre dispositivos |
| [`cleanupStaleUploadingDocuments`](../../../packages/services/src/documents/document.service.ts) y [D-146](./DOCUMENT_STORAGE_DATA_MODEL.md) | Limpieza administrativa de metadatos `UPLOADING` abandonados; nuevas revisiones como nueva fila/objeto, sin sobrescritura del original | No hay política general de eliminación automática de originales ACTIVE ni una bandeja recuperable |

**Conclusión de diseño:** reutilizar las validaciones, transacción de creación, adjuntos, almacenamiento y permisos; agregar el mínimo estado durable que hoy falta. No reutilizar `SupplierInvoice.idempotencyKey` con otra semántica ni llamar a `registerApExpense` para obtener un borrador. No se encontró una entidad genérica de idempotencia o de ingreso documental ya disponible para este propósito.

## 3. Q-093: referencia revisada y advertencia de coincidencia

### 3.1 Datos propuestos en la factura

Todos los campos fiscales nuevos serían opcionales. Los registros existentes conservarían `null`, sin extraer números desde `notes`, `internalNotes` o el correlativo interno, y sin completar desde el contacto actual. La UI distinguiría claramente «Número interno» y «Referencia del comprobante del proveedor».

| Campo / elemento | Existente o nuevo | Contrato propuesto |
|---|---|---|
| `tenantId`, `companyId`, `supplierContactId` | Reutilizados | Alcance y proveedor seleccionado con autorización actual; el ID del contacto no sería la identidad fiscal de la coincidencia |
| `documentKind`, `invoiceLetter` | Reutilizados | Tipo y letra del comprobante; este corte compara `INVOICE`. Una letra sugerida por el sistema no cuenta como revisada hasta confirmación humana |
| `fiscalReferenceText` | Nuevo, `String?`, máximo 160 caracteres | Transcripción literal opcional para consulta; no se usa como clave ni se interpreta silenciosamente |
| `fiscalIssuerCuit` | Nuevo, `String?`, 11 caracteres normalizados | CUIT argentino del emisor confirmado; se conserva como copia en la factura, independiente de cambios posteriores del contacto. No se usa para otro tipo/país de identificación |
| `fiscalPointOfSale` | Nuevo, `String?`, máximo 16 caracteres | Componente separado y revisado; conserva los ceros escritos para mostrarlo |
| `fiscalVoucherNumber` | Nuevo, `String?`, máximo 32 caracteres | Componente separado y revisado; nunca se asigna a `number` |
| `fiscalReferenceReviewedAt`, `fiscalReferenceReviewedBy` | Nuevos, fecha/usuario nullable | El servidor registra cuándo y quién confirmó la referencia completa. Significa revisión humana del original, no validación fiscal oficial |
| Índice de búsqueda de referencia | Nuevo, no único | Por tenant/empresa y componentes normalizados; su definición física se registra al aprobar el ADR. No impide duplicados |

Los límites de longitud son límites técnicos propuestos, no una afirmación sobre numeración fiscal legal. La comparación inicial admite sólo emisores argentinos identificados por CUIT: se normaliza quitando sólo espacios y guiones y debe contener 11 dígitos. Un identificador incompleto puede conservarse en el texto literal de revisión, pero no llena `fiscalIssuerCuit` ni habilita coincidencia. Punto de venta y número deben ser secuencias de dígitos dentro de los límites indicados: para comparar se quitan ceros iniciales, dejando `0` si todos son cero; para mostrar se conservan los valores revisados. No se corrigen letras parecidas a números, no se inventa el punto de venta y no se considera un identificador extranjero como CUIT. No se agrega validación fiscal externa ni una nueva regla para habilitar la emisión; otro país/tipo requeriría ampliar el contrato, sin campos reservados para esa ampliación.

La coincidencia exacta propuesta es la tupla:

`(tenantId, companyId, fiscalIssuerCuit, documentKind, invoiceLetter, punto de venta normalizado, número normalizado)`.

El importe, la fecha, el proyecto, el archivo y el canal no forman esa tupla. Un cambio de importe en una segunda carga debe poder advertir la misma referencia. Dos empresas receptoras no comparten el universo de coincidencias. La confirmación fiscal requiere todos los componentes y una letra explícitamente revisada; si falta alguno, la UI dice **«Referencia incompleta: no se pudo comprobar coincidencia fiscal»**, permitiendo continuar con el alta habitual.

Una discrepancia entre CUIT del original y contacto seleccionado se muestra para revisión; no cambia el contacto, no elige otro proveedor ni reemplaza el identificador leído. Modificar en DRAFT cualquiera de los componentes, incluida la letra, invalida la confirmación anterior y exige volver a confirmar la referencia para que sea comparable. Después de ISSUED/CANCELLED no se habilita una nueva edición por esta propuesta. El control fiscal opcional no sustituye los campos y controles obligatorios que ya tiene AP.

### 3.2 Conducta y privacidad

- Mostrar coincidencias accesibles antes del guardado y volver a comprobar en la transacción final. `DRAFT` e `ISSUED` producen «Posible duplicado»; `CANCELLED` se muestra con su estado como antecedente, sin afirmar doble deuda.
- Permitir guardar con coincidencias. Nunca fusionar, borrar, anular, adjuntar al comprobante previo ni recuperar su ID como si fuera un replay de la misma operación. Una segunda clave de ingreso representa una segunda intención, aunque coincida fiscalmente.
- Si aparece una coincidencia concurrente después de la revisión, el alta sigue siendo válida y la respuesta muestra el aviso actualizado. No hay una garantía de unicidad fiscal escondida detrás del aviso.
- Cada resultado y enlace necesita el permiso de lectura actual sobre esa factura y sus relaciones. No revelar existencia, cantidad, número, proveedor, importe o proyecto de resultados inaccesibles. Para un actor con alcance restringido, mostrar siempre «Comprobación limitada a documentos que podés consultar», sin variar ese texto según existan coincidencias ocultas.
- Una búsqueda sin resultados dice «No se encontraron coincidencias en las referencias disponibles»; no certifica que el documento sea único. El historial sin referencia revisada no participa. La primera versión no hace backfill ni abre edición de comprobantes emitidos para completarlo.
- Una huella SHA-256 idéntica es otra señal: «Ya se cargó este mismo archivo». No demuestra identidad fiscal y un archivo reescaneado puede producir otra huella. No bloquear, compartir objetos entre empresas ni aplicar dedupe a los bytes por esa coincidencia.

## 4. Q-094 y A1: una raíz durable para cada ingreso

Se propone una sola raíz nueva, **`DocumentIntakeItem`**, acotada a preparar el alta manual AP `INVOICE` ARS descrita en §1. También representa un intento manual sin archivo dentro de ese mismo corte; no es una factura ni una obligación. No se propone un framework genérico de intake, una segunda tabla de «trabajos AI», una tabla de lotes ni una excepción al catálogo de hijos sin tenant de ADR-018.

| Campo / cambio | Nuevo o reutilizado | Función y restricción propuesta |
|---|---|---|
| `DocumentIntakeItem.id` | Nuevo UUID | Identidad estable del ingreso; no otorga acceso por conocerlo |
| `tenantId`, `companyId`, `projectId` | Nuevos en la raíz; referencias existentes | Tenant/empresa obligatorios, proyecto nullable. Alcance fijado al crear y comprobado contra todos los padres en cada operación |
| `idempotencyKey` | Nuevo UUID en esta raíz | Índice único `(tenantId, idempotencyKey)`; identifica el ingreso y su única creación DRAFT. No se escribe en `SupplierInvoice.idempotencyKey` |
| `batchKey` | Nuevo UUID nullable | Agrupa entradas de una selección web. No es autorización ni garantía transaccional de las facturas; queda fijado al crear |
| `sourceDocumentId` | Nuevo UUID nullable, único | Un original por ingreso. FK compuesta tenant/documento. Null sólo para carga manual sin archivo; se asigna al preparar la entrada con archivo |
| `declaredSourceSha256` | Nuevo SHA-256 nullable | Huella calculada por el navegador antes de preparar una entrada con archivo; fija qué bytes se intenta subir/reanudar. El servidor comprueba la coincidencia contra los bytes reales y sólo ese hash verificado se usa como señal de archivo idéntico |
| `reviewPayload` | Nuevo JSON nullable | Versión tipada y acotada de los campos manuales de AP más la referencia fiscal propuesta. Sólo datos guardados explícitamente por una persona; no respuesta AI cruda, archivos, credenciales, instrucciones ni URLs |
| `reviewVersion` | Nuevo entero, inicial 0 | Control optimista de edición. Guardar revisión compara la versión esperada y aumenta exactamente una vez |
| `submittedPayloadHash` | Nuevo SHA-256 nullable | Huella inmutable de la solicitud normalizada realmente creada. Se escribe junto con el resultado, nunca se recalcula desde una factura posteriormente editada |
| `resultInvoiceId`, `finalizedAt` | Nuevos UUID/fecha nullable | Se escriben en la misma transacción que la factura y el vínculo del original. FK tenant/factura y unicidad del resultado; agregar `@@unique([tenantId, id])` a SupplierInvoice para esa FK si se aprueba |
| `discardedAt` | Nueva fecha nullable | Oculta una entrada pendiente por acción explícita; no borra el original ni libera su clave. Reabrir conserva el mismo ingreso |
| `createdBy`, `updatedBy`, `createdAt`, `updatedAt` | Nuevos en la raíz; patrón existente | Autor inicial, última edición y fechas del servidor. Se mantiene auditoría por actor |
| `DocumentAttachment` y sus campos de archivo | Reutilizados | Bytes en R2, clave de upload separada de la clave del ingreso, metadatos, estado y SHA. La empresa se fija desde el ingreso; no se acepta scope del modelo AI |
| `LinkedEntityType.DOCUMENT_INTAKE_ITEM` | Nuevo valor propuesto | Padre autorizado antes de que exista la factura; requiere cobertura explícita en repositorios, permisos, módulo, descarga, confirmación, limpieza y enlaces. No usar `OTHER` como bypass |
| Adopción del original por la factura | Nuevo comportamiento propuesto | Tras crear el DRAFT se cambia sólo su enlace operativo a `SUPPLIER_INVOICE`, dentro de la misma transacción. Mismo ID, bytes, hash, autor y clave R2. El ingreso retiene `sourceDocumentId` como trazabilidad |

`reviewPayload` usa claves cerradas y un máximo de 256 KiB serializado. Guarda los decimales como strings. La versión 1 corresponde al gasto directo y a la OC de cabecera. La versión 2 para varias OC de obra admite un par `purchaseOrderId` / `purchaseOrderLineId` por renglón y `orderAllocations` con la percepción por orden. Al guardar, el servicio comprueba el alcance y la imputación de cada vínculo. Se puede guardar una revisión incompleta. Crear el borrador exige cubrir todos los renglones con al menos dos OC, disponibilidad recibida y coincidencia exacta de la percepción distribuida con la cabecera.

El hash incluye la versión, defaults efectivos, fechas y decimales normalizados por el servicio, líneas en el orden revisado, alcance, referencia fiscal e identidad y hash del original. Para la versión 2 también incluye los importes confirmados ordenados por ID de OC. El alta, la adopción del mismo original y el registro del resultado se confirman en una transacción. [Contrato de factura para varias OC](./SUPPLIER_INVOICE_MULTI_PO_PROPOSAL.md)

No se propone un nuevo enum de estado. La UI proyecta estados de trabajo desde hechos: «Original pendiente» si la subida no terminó; «Pendiente de revisión» si falta una revisión guardada; «Revisión guardada» si existe una versión; «Borrador creado» si existe `resultInvoiceId`; «Descartado» si está marcado y no tiene resultado. Un error AI no agrega un estado persistido ni bloquea la carga manual.

### 4.1 Secuencia de alta y resultado incierto

1. **Preparar ingreso.** Con una UUID estable, crear/recuperar el ingreso y, si hay archivo, la metadata de su original en una transacción. Un replay debe coincidir en empresa, proyecto, lote, metadatos iniciales y huella declarada del archivo. Otra intención con la misma clave produce `CONFLICT`, sin devolver datos de otro alcance. No se crea factura aquí.
2. **Conservar original.** Usar PUT/confirmación actuales, ampliados para el nuevo padre y un original de hasta 3 MiB. El carril de bandeja debe calcular en servidor el SHA-256 de los bytes reales y compararlo con la huella declarada antes de declararlo listo. Un estado ACTIVE aislado sin esa comprobación no habilita crear desde la entrada. Un mismatch permite recuperar la subida del original esperado, sin guardar una factura ni cambiar la huella del ingreso. No confiar en el hash enviado por el cliente como prueba de contenido. No descargar de URLs del documento ni llamar a AI dentro de una transacción.
3. **Revisar.** Leer con AI sólo por acción explícita, o completar manualmente. La salida AI sigue siendo efímera. «Guardar revisión» persiste únicamente los valores que la persona decide conservar, con versión esperada. Mostrar cuándo se guardó y distinguir cambios locales pendientes. Una respuesta AI tardía nunca reemplaza edición humana ni una revisión más nueva.
4. **Crear borrador.** El comando estricto recibe ingreso y versión de revisión esperada; no un segundo payload distinto en paralelo. Valida permisos actuales y original listo si la entrada tiene archivo. En una transacción bloquea proyecto cuando corresponde, empresa, ingreso y documento, en ese orden compatible con los servicios existentes; verifica versión/alcance/estado y usa `createSupplierInvoice(..., { tx })` sin bypass. Crea factura, líneas, totales y auditoría actuales; incorpora la referencia revisada; adopta el original; guarda hash y resultado. No hay red dentro de esa transacción.
5. **Responder/repetir.** Un replay del mismo ingreso y versión devuelve el mismo ID/resultados actuales permitidos. No recalcula la solicitud original desde campos mutables de la factura. Otra versión/payload contra un ingreso ya finalizado da conflicto y enlaza al resultado sólo si se puede leer. Editar el borrador utiliza después el flujo de edición habitual.
6. **Recuperar.** Ante timeout/cierre, consultar el ingreso por ID/clave o desde la bandeja de la empresa. Con resultado, abrir ese DRAFT aunque luego haya cambiado de estado; sin resultado, el servidor puede repetir la misma versión bajo los mismos bloqueos. Si la primera transacción sigue en curso, la segunda espera o termina con error recuperable: no concluye por una lectura previa que debe crear otra factura.

La clave identifica un ingreso que puede tener revisiones **antes** de una creación exitosa, mediante cambios explícitos con control de versión. Un fallo validado y revertido permite corregir esa revisión y volver a intentar. Una vez creado el resultado, su solicitud queda sellada para siempre. No se genera otra clave automáticamente después de un timeout ni se descarta el resultado al perder permisos. La recuperación exige autorización actual; el conocimiento de la clave no la reemplaza.

Si falla la transacción, no queda una factura aislada del resultado/original. Si falla sólo la respuesta después del commit, la consulta recupera el ID. Los adjuntos adicionales cargados después del alta conservan el patrón actual de reintento contra el ID confirmado, sin recrear factura. El original de una entrada documental se conserva **antes** del alta; no se promete rescatar un archivo que sólo existía en el dispositivo.

## 5. Aislamiento, colaboración y concurrencia

- Reutilizar permisos AP y autorización documental actuales en cada listado, detalle, edición, lectura AI, subida, descarga, finalización y recuperación. Tenant activo, empresa activa, módulos, proyecto y relaciones deben seguir siendo válidos. Una entrada de otra empresa no se mueve silenciosamente al cambiar el selector.
- La bandeja es compartida por quienes ya pueden realizar la operación AP en ese alcance. Otro usuario autorizado puede reanudar una entrada; no se agrega un rol. Esa reanudación necesita una operación propia con auditoría de su actor: el replay actual de `initiateDocumentUpload` compara `uploadedBy` y no debe relajarse globalmente para todos los documentos.
- Mantener FK tenant/documento y tenant/factura, verificar empresa/proyecto/proveedor/OC y permisos dentro de la transacción final. La nueva raíz lleva `tenantId` obligatorio; ninguna relación polimórfica recibida del cliente sustituye esa validación.
- Clave de ingreso y de upload son distintas. Al finalizar, un retry de la operación de bandeja reconoce `resultInvoiceId` y devuelve la asociación actual; no vuelve a llamar al uploader con el antiguo padre de ingreso ni crea una segunda metadata para el mismo objeto.
- Dos editores con la misma versión: sólo uno guarda; el otro recibe conflicto y conserva su edición local para comparar. Dos creaciones de la misma entrada: un solo resultado. Dos entradas distintas con igual referencia/archivo: pueden crear dos DRAFT y reciben advertencias, porque la política fiscal no es unicidad.
- La adopción del original sólo se admite en esta transición inicial y si no tiene cadena de revisiones. Una vez vinculado a la factura, nuevas revisiones siguen D-146, con nuevo archivo y mismo padre operativo; no se permite reutilizar la adopción como movimiento general entre entidades.
- Para recuperar un resultado ya creado basta el permiso actual de consulta del resultado; para crear o modificar revisión se requiere mutación. Un permiso revocado no borra ni recrea el intento y nunca habilita una URL firmada o un enlace que el actor no pueda consultar.

## 6. Lotes, continuidad y límites

Se propone seleccionar **hasta 20 archivos por lote**, cada uno PDF/JPEG/PNG/WebP de hasta **3 MiB**, reutilizando tipos y verificación de contenido del lector de facturas. Son límites iniciales de producto de esta propuesta; el límite general de documentos de 50 MiB no cambia. Un PDF representa una entrada y un comprobante; no se divide automáticamente un PDF con varias facturas ni se interpretan archivos ZIP.

El lote se agrupa por `batchKey`, dentro de una empresa y un actor inicial; cada entrada mantiene su propio alcance autorizado, clave, original y resultado. La preparación de entradas y sus errores se muestran individualmente. El progreso se calcula desde las entradas recuperadas, no desde un contador local presentado como persistencia. Las facturas no se crean en una transacción global: un archivo incorrecto no revierte los borradores válidos de otras entradas.

La web sube como máximo dos originales simultáneamente y hace a lo sumo una lectura AI simultánea por sesión. «Leer seleccionados» equivale a peticiones explícitas por entrada; no introduce un worker, un cron ni reintentos AI automáticos. Cerrar la pestaña detiene el trabajo local; originales confirmados y revisiones guardadas quedan disponibles. Archivos que aún no se subieron requieren seleccionarse de nuevo y coincidir con metadatos y huella declarada; no se identifica un original sólo por nombre. Si el archivo cambió, se inicia otra entrada por acción explícita.

«Crear borrador» sigue siendo una acción por entrada revisada. No hay «Emitir lote» ni creación automática al seleccionar o leer. La bandeja permite filtrar por lote, entradas pendientes y resultados, con paginación estable por fecha e ID y sin exponer claves R2. Una carga manual `INVOICE` ARS sin archivo puede usar la misma raíz al guardar su primera revisión; las facturas automáticas y las demás monedas/tipos de otros servicios no se migran a este flujo por analogía.

## 7. Original, retención y auditoría

| Material | Retención propuesta | Recuperación / eliminación |
|---|---|---|
| Original confirmado | Conservación con las políticas documentales existentes; sin TTL nuevo | Descarga autorizada y revisiones D-146. Descartar la entrada no borra el archivo |
| Subida incompleta | Mantener limpieza administrativa existente de `UPLOADING` | Si pasó a `DELETED`, se informa que el original no quedó disponible y se inicia una nueva entrada por acción explícita. No se resucita el objeto ni se recicla la clave |
| Revisión guardada pendiente | Sin caducidad automática en este primer corte; visible para los mismos autorizados | Descartar/reabrir conserva trazabilidad. No prometer guardar cambios locales todavía no enviados |
| Revisión finalizada | Limpiar el JSON de trabajo al finalizar; conservar hash, versión, alcance, resultado y auditoría | La factura pasa a ser la fuente operativa; sus ediciones no cambian la huella de creación |
| Clave/resultado final | Sin TTL ni reciclado mientras se conserve la factura | La misma clave nunca vuelve a habilitar otra creación; eventual purga de tenant sigue su política global |
| Respuesta AI, errores crudos y archivo local | No se guardan como payload de la bandeja | No loguear contenido completo, tokens, URLs firmadas ni datos leídos fuera de los campos revisados |

No se introduce borrado físico automático, legal hold ni una promesa sobre plazos fiscales obligatorios. Una política futura de caducidad/purga exige decisión explícita; no se usa la limpieza de uploads abandonados para borrar entradas ACTIVE. Si falta el objeto en R2, la bandeja informa el fallo y conserva el resultado; nunca crea otra factura para repararlo.

Se proponen nuevos eventos auditables `document_intake.created`, `document_intake.review_saved`, `document_intake.discarded`, `document_intake.reopened`, `document_intake.finalized` y `document.intake_original_linked`. Necesitan aprobación e incorporación al catálogo antes de código. Registrar IDs, alcance, actor, versión, hash y resultado/indicadores de advertencia; no payload financiero duplicado ni contenido AI. La factura mantiene `supplier_invoice.created` y documentos mantienen sus eventos actuales de subida. Un replay sin mutación no genera otra alta ni repite notificaciones.

## 8. Verificación requerida después de aprobación

| Caso | Resultado esperado |
|---|---|
| Misma clave/versión en dos peticiones simultáneas, con timeout después del commit | Una factura, un original y un resultado recuperable; numeración consumida una vez |
| Misma clave contra otra empresa/proyecto/archivo, otra versión ya finalizada o payload alterado | Conflicto o acceso denegado sin filtrar datos ni crear otra factura |
| Guardado, edición posterior de la factura y replay de la creación | Devuelve el mismo resultado autorizado; compara el intento original, no la factura editada |
| Dos revisores; respuesta AI tardía; cierre y reanudación en otro dispositivo | Conflicto de versión visible, sin sobrescribir; sólo se recupera lo realmente guardado |
| Fallo de PUT, respuesta de confirmación perdida, R2 ausente, limpieza de UPLOADING | Reintento correcto del archivo/confirmación; ninguna creación o éxito documental ficticio |
| Fallo dentro de la transacción de alta/adopción | Rollback de factura, resultado y enlace; original previo conservado |
| Duplicados fiscales con montos distintos, ceros iniciales, contactos editados y archivo reescaneado | Coincidencia según referencia revisada; hash de archivo tratado como señal separada |
| Referencia parcial, tipos no soportados, registros históricos y documento anulado | Mensaje preciso sobre alcance; no bloqueo ni falsa garantía de unicidad |
| Mismo comprobante en dos proyectos/empresas/tenants y actor con permisos parciales | Alcance fiscal por empresa; nunca fuga de datos o de existencia entre ámbitos no autorizados |
| Lote parcialmente subido, uno inválido, una creación exitosa y otra fallida | Progreso por entrada y continuidad independiente; ninguna emisión/pago/stock |
| Revocación de permisos/cierre de proyecto antes de finalizar o recuperar | Revalidación actual; resultado preservado sin permitir nueva creación ni descarga no autorizada |
| Adopción repetida y revisiones posteriores | Un enlace inicial; sin metadata duplicada ni sobrescritura, D-146 intacto |

Además de pruebas de servicio/concurrencia/aislamiento, verificar en CI el flujo real con DB desechable y storage/AI simulados, y smoke desktop/tablet/mobile de revisión, advertencias, cierre y recuperación. Eso no acredita piloto real ni habilita flags. No hacen falta nuevas dependencias npm para este diseño.

## 9. Decisiones concretas que se pide revisar

1. **Referencia fiscal opcional y revisada**, con los campos de §3, comparación inicial AR/CUIT y advertencia sin bloquear ni fusionar; sin backfill y con privacidad por permisos.
2. **Una raíz durable `DocumentIntakeItem`**, sus campos/índices/relaciones y los eventos de §§4 y 7, manteniendo intacta la semántica de `registerApExpense` y de `SupplierInvoice.idempotencyKey`.
3. **Original antes del alta, adopción atómica y bandeja compartida por permisos AP**, con revisiones guardadas explícitas y reanudación desde otro dispositivo; sin persistir respuestas AI crudas ni automatizar escrituras financieras.
4. **Lotes web de hasta 20 originales de 3 MiB y retención sin TTL nuevo**, con trabajo independiente por entrada y sin conexiones de email/WhatsApp en este corte.

La aprobación de esta propuesta requeriría registrar Q-093/Q-094, ADR, modelo/estados/relaciones, eventos, permisos y migración, además de módulos, Guía y ayuda in-app antes de implementar el cambio visible. Este archivo no modifica esos documentos ni considera aprobados sus cambios. Una implementación se dividiría en: referencia/advertencias; raíz e idempotencia DRAFT; originales/reanudación; bandeja/lotes y validación. Cada entrega debe conservar el flujo manual vigente hasta que su reemplazo completo esté verificado.

## Referencias

- [ADR-018 / ADR-019](./ARCHITECTURE_DECISION_RECORDS.md), [aislamiento tenant](./TENANT_ISOLATION_MODEL.md) y [service layer](./SERVICE_LAYER.md).
- [AP](../02-modules/EXPENSES_AND_PAYMENTS.md), [documentos](../02-modules/DOCUMENTS.md), [modelo documental](./DOCUMENT_STORAGE_DATA_MODEL.md) y [almacenamiento](./FILE_STORAGE_ARCHITECTURE.md).
- [Plan A1–J4](../PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md) y [preguntas abiertas](../00-product/OPEN_QUESTIONS.md).
