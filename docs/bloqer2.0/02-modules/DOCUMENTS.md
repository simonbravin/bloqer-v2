# Documentos adjuntos

## Conservación y trazabilidad de cargas (2026-11-20)

Las cargas de archivos requieren R2 disponible: `uploadDocument` e `initiateDocumentUpload` rechazan la operación antes de crear metadata si no puede conservarse el original. El cliente solo acepta un documento R2 confirmado; un registro PLACEHOLDER nunca equivale a una carga exitosa. Los registros históricos y la API explícita de metadata conservan su semántica, sin archivo recuperable.

`uploadedBy`, `createdAt` y `updatedAt` ya existentes respaldan autor, fecha/hora de registro y última modificación. El nombre del autor se resuelve en lote, después de autorizar documentos y dentro del tenant; no se publican claves de almacenamiento. Las listas, tarjetas, adjuntos móviles y detalle muestran esos datos. La fecha de registro no es la fecha EXIF de captura de una foto. Los eventos de inicio, confirmación y archivo permanecen en auditoría; archivar evidencia operativa conserva sus bytes y no concede permisos adicionales.

Se mantienen permisos por tenant, empresa, proyecto y entidad asociada, incluyendo los alcances compartidos documentados. Descarga y preview requieren autorización y usan URLs temporales. La entrega inicial no incorporó versionado; D-146 agrega el versionado simple descrito abajo. Antivirus, retención inmutable y backup independiente siguen separados.

> Ver [D-113](../00-product/DECISION_LOG.md) — carpetas SYSTEM + USER por proyecto; auto-filing operativo.

## 1. Objetivo
Almacenar archivos (PDF, imágenes, Office, **DWG/DXF**) **vinculados polimórficamente** a entidades del sistema (proyecto, OC, certificación, contrato, parte de obra) con trazabilidad, **organización en carpetas por obra** y exportación ([`PRODUCT_SCOPE.md`](../00-product/PRODUCT_SCOPE.md)).

## 2. Usuarios y roles que lo usan
- Todos los roles con permiso de edición en el módulo destino; **ADMIN** gestiona políticas de tamaño/tipo.

## 3. Problema que resuelve
Pérdida de respaldo contractual y fiscal disperso en carpetas locales; biblioteca de obra sin estructura (planos, evidencia, compras).

## 4. Datos que consume (inputs)
- Archivo binario, metadatos, `entity_type` + `entity_id`.
- Carpeta destino (biblioteca) o auto-filing por entidad ([D-113]).
- Límite tamaño tenant ([`MASTER_DATA.md`](../01-domain/MASTER_DATA.md) `documents_max_size_mb`).

## 5. Datos que produce (outputs)
- Filas **DocumentAttachment**: cada revisión conserva metadata y original propios y enlaza su predecesora mediante `replacesAttachmentId` ([D-146], Q-008 resuelta).
- Filas `DocumentFolder` (SYSTEM / USER) por proyecto.
- URLs firmadas para descarga segura.

## 6. Entidades principales
- **DocumentAttachment**, **DocumentFolder** ([D-113]). El versionado simple reutiliza `DocumentAttachment`; no crea una entidad o tabla `DocumentVersion` paralela ([D-146]).

## 7. Estados y transiciones
**`DocumentAttachment.status` (`DocumentStatus`):** `UPLOADING` → `ACTIVE` al confirmar una carga presignada; la carga directa confirmada y la API explícita de metadata crean `ACTIVE`. Un intento incompleto puede pasar a `DELETED`. Los archivos confirmados admiten `ACTIVE` ↔ `ARCHIVED`; la baja lógica a `DELETED` conserva los límites D-111/D-146. Confirmar una nueva revisión archiva su predecesora en la misma transacción, sin estado `SUPERSEDED` ni lifecycle separado. Restaurar un archivado no modifica la cadena ni impone una única fila `ACTIVE` en ella. Ver [`STATE_MACHINES.md`](../01-domain/STATE_MACHINES.md) §26. Carpetas SYSTEM no tienen lifecycle; USER se crean/renombran/borran (vacías).

## 8. Acciones disponibles
- Subir, renombrar, archivar.
- Crear / renombrar / borrar carpetas USER bajo Planos o General; mover documentos de biblioteca entre destinos permitidos ([D-113]).
- Subir una nueva revisión conservando el original anterior ([D-146], Q-008 resuelta).
- **Ver** (icono de ojo; PDF e imágenes): abre en **pestaña nueva** con URL firmada `Content-Disposition: inline` (no reemplaza la sesión de Bloqer).
- **Descargar** (icono de descarga): URL firmada con `Content-Disposition: attachment` (desktop y celular). HEIC/HEIF no tiene preview garantizado en todos los browsers; siempre se puede descargar.
- **Eliminar** archivos confirmados (soft-delete, [D-111](../00-product/DECISION_LOG.md#d-111--eliminar-solo-documentos-de-biblioteca-no-adjuntos-operativos)): solo documentos de la **biblioteca de la obra** (`linkedEntityType = PROJECT` o enlace nulo heredado) que no formen parte de una cadena de revisiones confirmadas ([D-146]). Los originales de una cadena se conservan mediante archivo. No se eliminan adjuntos confirmados de factura, libro de obra, cotización, OC, certificación, presupuesto ni subcontrato — ahí solo se archiva.

## 9. Pantallas y vistas necesarias
- **Índice de entrega** (`/proyectos/[id]/documentos/indice-entrega`), desde Documentos: consulta de archivos activos/archivados autorizados, con búsqueda por nombre/descripción, categoría y estado. Muestra 25 por página, responsable, fecha/hora de registro, original registrado y vínculos a revisión anterior/siguiente. No numera revisiones ni equipara el estado activo con vigencia contractual. Los vínculos revalidan tenant, empresa efectiva, obra y entidad; solo se exponen extremos autorizados y coherentes. `R2` confirmado indica original registrado, no una comprobación física actual; esta se hace desde Historial → Verificar archivo guardado. No incluye `UPLOADING` ni `DELETED`. CSV, Excel y PDF exportan todas las filas de los filtros, sin truncado; máximo 10.000, con error explícito que pide acotar filtros. Incluyen trazabilidad, contexto de obra/empresa y fecha UTC; CSV/Excel conservan rutas autenticadas, sin URLs firmadas ni claves de almacenamiento. El índice no contiene los originales, no es un backup y no acredita completitud contractual, garantías, aprobación ni cierre de obra. Consulta sin cambios de metadata o carpetas.
- **Recuperación de cargas:** el formulario conserva el mismo archivo y metadata del intento al reintentar; bloquea su edición para no cambiar el payload de una clave idempotente. En registros R2 `UPLOADING` autorizados, **Completar carga → Verificar y confirmar** reutiliza la confirmación existente y sus controles de bytes, tenant, empresa, obra y entidad. No inicia otra carga ni reconstruye originales ausentes. Una revisión solo archiva su predecesora cuando la confirmación es válida. No amplía la visibilidad temporal de intentos abandonados.
- **Revisiones**: icono en biblioteca y adjuntos activos/archivados. Muestra el archivo consultado, su autor y fecha; permite navegar a la revisión anterior/siguiente, descargarla y consultar su historial. **Subir nueva revisión** está disponible en la última revisión confirmada activa, con permiso de edición del módulo padre. El archivo previo se archiva únicamente al confirmar la nueva carga; una interrupción no lo sustituye. Las revisiones confirmadas se archivan, no se eliminan; restaurar un archivado no cambia los vínculos de revisión. No hay check-in/check-out ni sobrescritura de originales ([D-146]).
- **Exportar historial CSV**, dentro del Historial del archivo: descarga todos los movimientos autorizados del documento (hasta 5.000; si supera el límite se informa y no se entrega una exportación parcial). Incluye identificadores de documento, empresa, proyecto y entidad, nombre del archivo, evento, responsable y fecha/hora ISO en UTC. Usa el mismo aislamiento que el historial, sin payloads internos, IP ni localizadores de almacenamiento; neutraliza fórmulas de planilla. No exporta los bytes ni representa un backup.
- **Verificar archivo guardado**, dentro del historial de un archivo R2 activo o archivado: lectura autorizada a demanda, compara tamaño y, si existe `contentSha256`, huella SHA-256. Informa la hora de comprobación y distingue registros antiguos sin huella. Un fallo no modifica ni reemplaza el archivo; la respuesta no revela datos del proveedor. La misma comprobación protege la lectura de bytes para incorporar archivos en PDF. Restaurar un archivado sigue usando la acción existente y conserva autor, fecha y objeto; no recupera archivos eliminados ni originales que nunca se guardaron.
- **Historial del archivo** desde el icono Historial en biblioteca, detalle y adjuntos corporativos/de proyecto: eventos existentes de auditoría, actor y fecha/hora, paginados de 50 en 50 con **Ver anteriores**. La consulta verifica permisos en cada página, no devuelve payloads internos, IP ni claves/URLs de almacenamiento, y no genera eventos sintéticos para llenar huecos históricos. Disponible también para registros PLACEHOLDER y UPLOADING autorizados. Una carga iniciada se distingue de una confirmada.
- Pestaña “Documentos” en cada ficha entidad.
- Biblioteca de obra con **árbol de carpetas** + listado ([D-113]).
- Acciones Ver / Descargar como **iconos** (ojo / descarga) en lista, cards, panel de adjuntos de entidad y ficha del documento; en la biblioteca, Archivar y Eliminar (tacho) si el archivo no está ligado a un comprobante ([D-111]); preview in-page solo jpeg/png/webp en la ficha (nunca PDF embebido).
- Buscador global por nombre/tags (Fase 2).

## 10. Reglas de negocio
- Comprobantes legales emitidos deben conservar PDF original ([trazabilidad]).
- Borrado físico prohibido si entidad padre operativa existe — solo archivar el adjunto ([D-111]).
- Baja lógica (`DELETED`) permitida en archivos confirmados de biblioteca sin cadena de revisiones (documentos no ligados a un comprobante u operación). Una revisión confirmada y sus predecesoras se conservan mediante archivo ([D-146]).
- Auto-filing y destinos de biblioteca según [D-113]; aislamiento `tenantId` + `projectId` en carpetas y asserts de `folderId`.

## 11. Validaciones
- Tipos MIME permitidos ([Q-020]): PDF, imágenes (jpeg/png/webp/heic), Word, Excel, CSV, texto, **DWG/DXF** (`image/vnd.dwg` / `image/vnd.dxf`; resolución por extensión si el browser manda vacío/`octet-stream`). CAD sin preview in-app.
- Tamaño máximo.
- `folderId` debe pertenecer al mismo tenant/proyecto; uploads operativos ignoran `folderId` del cliente.

## 12. Fórmulas relacionadas
_No aplica._

## 13. Casos borde
- Documento que cubre múltiples entidades: elegir primaria + enlaces secundarios (Fase 2).
- Adjuntos corporativos sin `projectId`: sin carpeta de obra (`folderId` null).

## 14. Reportes relacionados
- Paquete documental por proyecto (export ZIP Fase 2).

## 15. Relación con otros módulos
- Transversal a todos los módulos operativos.

## 16. Permisos
La biblioteca, el enlace directo y la descarga comprueban tenant, empresa, acceso a la obra y permiso de lectura del módulo padre. Archivar o adjuntar también requiere el permiso de la operación de origen. Mutar carpetas exige editar documentos del proyecto.

## 17. Eventos disparados / consumidos
- `document.created` (metadata), `document.uploaded` (carga directa), `document.upload_initiated` / `document.upload_confirmed` (carga presignada), `document.archived`, `document.reactivated` y `document.deleted`, según [`EVENTS_AND_AUTOMATIONS.md`](../01-domain/EVENTS_AND_AUTOMATIONS.md) §2.14c. Las revisiones reutilizan esos eventos; no se emiten `document_version.*`.
- `document_folder.created` / `renamed` / `deleted` / `moved` (auditoría).

## 18. Fase de implementación
**Fase 1** almacenamiento básico + carpetas ([D-113]); OCR/indexación general **Fase 3**. El primer paquete autorizado agrega un piloto de lectura efímera de una factura manual en ARS ([ADR-019](../08-architecture/ARCHITECTURE_DECISION_RECORDS.md)): PDF/JPEG/PNG/WebP hasta 3 MiB, original local hasta guardar, adjunto al borrador y revisión humana. No es una bandeja persistente, procesamiento por lote ni búsqueda del contenido de documentos.

## 19. Preguntas abiertas
- Q-008 resuelta: versionado simple según D-146; despliegue/migración acreditados en el PR correspondiente. Tipos archivo: Q-020.

## Hallazgo — alineación con D-146 (28/11/2026)

Las referencias anteriores a una entidad `DocumentVersion` y a `SUPERSEDED` pertenecían al diseño conceptual previo a D-146. Se alinean entidades, estados y eventos con `DocumentAttachment` y la implementación vigente, sin crear otra tabla ni cambiar reglas. El diseño sustituido se conserva como histórico en `STATE_MACHINES.md` §26.3; la relación física y sus restricciones están en [Document storage data model](../08-architecture/DOCUMENT_STORAGE_DATA_MODEL.md).

### Ingreso documental y original durable — D-154 / ADR-024

En el piloto I1 de demo, cada adjunto admitido llega a la bandeja corporativa con el alcance de la empresa y la cuenta técnica identificados por su dirección receptora. El operador puede abrir el original y continuar la revisión fiscal habitual. [Guía §12.3](../GUIA_OPERATIVA_BLOQER_V2.md#123-ingreso-documental-por-lotes-y-revisión-recuperable--d-154) · [D-165](../00-product/DECISION_LOG.md#d-165--recepción-documental-por-correo-en-demo)

Contrato de campos, relaciones, permisos, límites y concurrencia: [ingreso documental AP](../08-architecture/DOCUMENT_INTAKE_RECOVERY_CONTRACT.md). DocumentIntakeItem conserva tenantId/companyId obligatorios, projectId opcional, idempotencyKey único por tenant, batchKey opcional, sourceDocumentId único, declaredSourceSha256, reviewPayload v1, reviewVersion, submittedPayloadHash, resultInvoiceId único, finalizedAt/discardedAt y auditoría. SupplierInvoice agrega referencia literal/CUIT/punto/número y fecha/actor de revisión, opcionales sin backfill. DOCUMENT_INTAKE_ITEM se incorpora a LinkedEntityType con permisos AP del padre.

No crea estados de factura nuevos. Etiquetas derivadas: Original pendiente, Pendiente de revisión, Revisión guardada, Borrador creado y Descartado. Descartar/reabrir solo antes de finalizar; crear DRAFT exige revisión vigente y original verificado si existe. Eventos: document_intake.created, document_intake.review_saved, document_intake.discarded, document_intake.reopened, document_intake.finalized, document.intake_original_linked; reanudar original usa document.upload_initiated con motivo de reanudación y autor vigente. Ningún evento emite, paga ni envía mensajes. La implementación/publicación se registra en el plan.

### Consulta privada de pliegos por versión y página

En el detalle de un PDF confirmado, quien puede editarlo decide su inclusión. Cada página se vincula al tenant y a esa revisión inmutable. El buscador devuelve un pasaje de la página y la referencia que abre el original. La búsqueda y la apertura comprueban el acceso actual a empresa, proyecto y entidad de origen. Se puede consultar la revisión archivada con el filtro del buscador. Retirar una revisión elimina sus páginas del índice. [Guía operativa §8.4](../GUIA_OPERATIVA_BLOQER_V2.md) · [ADR-028](../08-architecture/ARCHITECTURE_DECISION_RECORDS.md#adr-028--búsqueda-privada-por-página-de-pdf)
