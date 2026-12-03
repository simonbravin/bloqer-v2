# Libro de obra (Jobsite Log)

> Ver [D-101](../00-product/DECISION_LOG.md) para el formato de **Notas generales**.

## 1. Objetivo
Registrar **diariamente** lo ocurrido en obra: clima, cuadrillas, tareas, materiales recibidos, incidencias y fotos — como evidencia operativa y soporte a certificaciones y reclamos.

## 2. Usuarios y roles que lo usan
- **SITE_FOREMAN**, **PM**, **ADMIN**; lectura **VIEWER** según asignación.

## 3. Problema que resuelve
Falta de registro formal impide demostrar avance físico o causas de demora.

## 4. Datos que consume (inputs)
- **Project**, fecha, usuarios presentes.
- Fotos/documentos ([`DOCUMENTS.md`](./DOCUMENTS.md)).

## 5. Datos que produce (outputs)
- **JobsiteLogEntry** con estado `DRAFT | SUBMITTED | APPROVED | CANCELLED`.

## 6. Entidades principales
- **JobsiteLogEntry**.

## 7. Estados y transiciones
Ver [`STATE_MACHINES.md`](../01-domain/STATE_MACHINES.md) § JobsiteLogEntry.

## 8. Acciones disponibles
- Crear, editar o anular un borrador en una obra activa.
- Enviar a revisión. Un supervisor puede devolverlo con observaciones o aprobarlo.
- Anexar fotos y observaciones. **Notas generales** admiten negrita, viñetas y numeración ([D-101]); el resto de notas del parte es texto plano.

## 9. Pantallas y vistas necesarias
- Calendario de partes por proyecto.
- Entrada rápida móvil (Fase 2).
- Export PDF semanal del libro.

## 10. Reglas de negocio
- **BR-JL-001**: recomendación una entrada por día; no obligatorio hard ([BR-JL-001]).
- **BR-JL-003**: materiales con producto y depósito generan consumo de inventario al aprobar el parte ([BR-JL-003]).
- Los adjuntos se archivan desde la ficha o Documentos y heredan el acceso de la obra y la empresa del parte, también cuando un adjunto histórico no tiene empresa propia.
- **Unidad (D-130):** un material vinculado fija la unidad maestra del producto desde esa referencia, incluso en borrador. El material del parte no tiene un campo de unidad propio: su cantidad usa la del producto, que se revalida bajo bloqueo antes del consumo al aprobar. No se compara contra la unidad de la partida ni se convierten cantidades. Los históricos y reintentos ya realizados conservan sus efectos previos.
- Partes aprobados son lectura para certificación como evidencia complementaria.
- **BR-SCH-004 / [D-045]:** al aprobar, sincroniza `ScheduleItem.progressPct` en ítems de cronograma con WBS primario enlazado (ver [`../05-workflows/PROGRESS_AND_SCHEDULE_PROCEDURE.md`](../05-workflows/PROGRESS_AND_SCHEDULE_PROCEDURE.md)).
- El tope del avance incremental se controla a la precisión de los partes por obra y partida, incluidas las partidas compartidas. El Real persistido del cronograma conserva su precisión de dos decimales.

## 11. Validaciones
- Fecha no futura para parte “ejecutado”.
- Al menos un campo descriptivo no vacío.
- `generalNotes`: HTML restringido o texto plano legado; vacío (`<p></p>`, solo `<br>`) no cuenta como contenido ([D-101]).

## 12. Fórmulas relacionadas
_No directas_; cruza con avance físico en [`../04-formulas/PROGRESS_FORMULAS.md`](../04-formulas/PROGRESS_FORMULAS.md).

## 13. Casos borde
- Turnos nocturnos: permitir fecha + turno.
- Multiples frentes mismo día: varias entradas o campo “frente”.

## 14. Reportes relacionados
- Libro de obra PDF, línea de tiempo obra.
- **Avances del proyecto** R-002 (D-120): acumula partes actualmente APPROVED por fecha de ejecución hasta el corte, con físico ponderado por costo y cobertura; porcentajes legacy anteriores a junio de 2026 se advierten como ambiguos, sin reescribirlos.

## 15. Relación con otros módulos
- **Proyectos**, **Cronograma**, **Certificaciones**, **Inventario** (recepciones).

## 16. Permisos
FOREMAN crea; PM aprueba.

## 17. Eventos disparados / consumidos
- `jobsite_log.submitted`, `jobsite_log.approved`, `jobsite_log.returned` ([D-091] notifica in-app + email).

## 18. Fase de implementación
**Fase 1** web; **Fase 2** móvil offline.

## 19. Preguntas abiertas
- Firma digital / inspector externo ([Q-005]).

## Preparación asistida de borrador — D2, 30/11/2026

Cuando está habilitada la preparación asistida, **Nuevo parte** permite preparar una propuesta antes del formulario habitual o elegir **Continuar manualmente**. Admite un relato escrito, audio WebM/MP4/WAV o una foto JPEG/PNG/WebP de anotaciones legibles; cada archivo tiene un límite de 3 MiB. El audio se transcribe a texto corregible antes de preparar la propuesta. Continuar manualmente conserva el relato escrito o corregido como notas generales para completar el resto del formulario. La foto no se usa para estimar cantidades, porcentajes, personas ni condiciones de seguridad.

**Grabar relato** permite usar el micrófono del dispositivo con el mismo grabador local de solicitudes de compra: WebM o MP4 según soporte, hasta 60 segundos y 3 MiB. **Detener grabación** deja el audio disponible para escucharlo; sólo **Transcribir audio** lo envía al proveedor configurado. Cancelar la preparación, continuar manualmente o salir libera el micrófono y descarta eventos tardíos. Si el navegador no permite grabar o se deniega el acceso, se puede subir un archivo o escribir el relato. No se almacena la grabación.

La propuesta efímera sugiere únicamente campos existentes: fecha explícita, título, frente, turno, clima y notas generales. Los datos ausentes quedan vacíos; una fecha no explícita no se reemplaza por hoy ni por EXIF. Tareas, cuadrillas, materiales e incidencias se conservan como relato en las notas: las filas de avance, mano de obra, materiales e incidencias se completan manualmente en el formulario habitual. No se asignan EDT, productos, depósitos, contactos ni subcontratos desde la IA.

**Usar propuesta** abre ese formulario para revisar y corregir. La foto original permanece disponible mediante **Agregar foto original a los adjuntos**: sólo esa acción explícita la incorpora a la carga de evidencia al crear el parte. Si falla la subida, el parte ya creado conserva su identidad y el panel existente reintenta únicamente las fotos pendientes. Audio y propuestas no se almacenan por la preparación.

**Crear parte** sigue siendo la única acción de guardado y crea `DRAFT` con la idempotencia y los permisos actuales. Preparar o usar una propuesta no envía a revisión, aprueba, consume inventario ni actualiza cronograma. Se revalida módulo, rol, empresa y obra activa antes de consultar al proveedor; el guardado mantiene las validaciones habituales. Cancelar o cambiar el contenido descarta respuestas tardías, y la propuesta no reemplaza un formulario ya iniciado.

La función requiere el flag propio `BLOQER_AI_JOBSITE_LOG_PREVIEW_ENABLED`, además de las habilitaciones generales de IA/producción y un proveedor compatible. Sin disponibilidad se conserva el formulario manual. La transcripción y la preparación con IA requieren conexión.

## Recuperación del parte en la misma pestaña — G2

El Owner eligió conservar la copia local durante la vida de la pestaña. En el alta y la edición se recuperan el relato revisado o el encabezado y los cuatro listados del formulario. La copia usa `sessionStorage` por usuario, tenant, empresa, obra y parte. Cerrar la pestaña o cerrar sesión termina la copia. Los archivos originales pendientes de subir se vuelven a seleccionar.

El formulario abierto se puede editar sin señal. Una recarga sin conexión permite consultar la copia de esa entrada y volver al portal al reconectar. Sólo la página pública de recuperación se guarda en caché. Para escribir en la obra hay que guardar explícitamente con permisos vigentes. Un alta que perdió la respuesta conserva el contenido y la clave del envío original hasta recuperar el resultado.

Una edición pendiente conserva la versión con que comenzó. Si alguien ya modificó el borrador, se muestran los valores guardados y locales. El operador elige qué campos o listados completos recuperar. La siguiente escritura vuelve a comprobar la versión, los permisos y el estado del parte. [Guía operativa, §8.1](../GUIA_OPERATIVA_BLOQER_V2.md)

## Observaciones con responsable y evidencia (G4)

**Operación → Observaciones** abre las fichas de seguimiento de la obra. El capataz o el jefe registra la descripción y asigna a una persona con permiso vigente de carga. El responsable aporta la evidencia en la obra activa. El jefe coteja al menos una foto o PDF original confirmado, revisa la nota opcional y registra el cierre. La consulta posterior conserva los originales, el responsable y quién cerró la observación y cuándo. [Guía operativa §8.5](../GUIA_OPERATIVA_BLOQER_V2.md#85-registrar-y-cerrar-una-observación-de-obra) · [ADR-029](../08-architecture/ARCHITECTURE_DECISION_RECORDS.md#adr-029--observaciones-de-obra-y-evidencia-de-resolución)
