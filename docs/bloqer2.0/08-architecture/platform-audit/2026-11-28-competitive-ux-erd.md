# Revisión incremental del plan competitivo — 28/11/2026

## 1. Encargo y base

El Owner autorizó continuar el plan, corregir UX/UI y revisar reutilización e integridad del modelo. Esta corrida revisa las funciones competitivas y sus consumidores inmediatos; no certifica toda la plataforma ni los datos históricos.

- Base remota: `main 970cb79a770423ba2f2f4512e0145fcc0c0f6906`, árbol `8d41502f365affd68c248e29118ab4a83dda6856` (PR #41).
- Copia de trabajo aislada contrastada con los 2.918 blobs de esa base. Se preservaron los 303 caminos con cambios previos del checkout original, incluidos 120 sin seguimiento.
- Rama de entrega: `codex/competitive-quality-20261128`. El diff del PR registra los archivos finales y la revisión; sus checks registran CI e integración. Este informe registra las comprobaciones realizadas antes de publicar.
- Tres agentes: UX y componentes; persistencia y ERD; estado del plan. Un escritor por archivo, coordinación y revisión cruzada posterior. El coordinador actualizó guía, ayuda, índice y este registro.

## 2. Fuentes y alcance

Se contrastaron [plan competitivo §26](../../PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md#26-estado-vigente-y-continuidad--28112026), D-146/D-147/D-149/D-150 en [DECISION_LOG](../../00-product/DECISION_LOG.md), [Documentos](../../02-modules/DOCUMENTS.md), [cronograma](../../02-modules/PROJECT_SCHEDULING.md), [conciliación](../../02-modules/BANK_RECONCILIATION.md), schema/migraciones, [ERD técnico](../TECHNICAL_ERD.md) y [modelo documental](../DOCUMENT_STORAGE_DATA_MODEL.md).

| Recorrido | Inspección y resultado | Límite |
|---|---|---|
| F4, escenario de caja | Servicio de proyección consulta obligaciones, cobranzas y pagos existentes; el escenario no se persiste | No se cambia D-150 ni se auditan saldos reales |
| G1, abastecimiento | Servicios de cronograma/abastecimiento leen OC y recepciones, deduplican vínculos por ID y mantienen cantidades por unidad; chips compartidos por detalle y Campo | No se cambian cantidades, fuentes ni estados |
| H4, índice de entrega | Página → `getProjectDocumentDeliveryIndex` → repositorios existentes; índice y exportación consultan adjuntos autorizados | Exportar un índice no guarda copias ni comprueba bytes en R2 |
| E1/E2, cotizaciones | Extracción transitoria, asignación manual y guardado canónico; E2 usa transacción, bloqueo e incorporación idempotente | Snapshot y respuesta son evidencia intencional D-149; índices efectivos de producción no comprobados |
| F2, conciliación | Campos de archivos conservan handlers y servicios; se corrige identificación accesible | No se cambian emparejamientos, saldos ni condiciones de cierre |

Tenant, permisos y efectos financieros se inspeccionaron en los recorridos indicados, sin modificar sus contratos. No se ejecutó un análisis global de rendimiento, roles, temas ni todos los flujos. El schema y las migraciones quedan sin cambios.

## 3. Hallazgos y correcciones

| ID | Tipo / prioridad | Evidencia previa y corrección |
|---|---|---|
| GA-AG-05-031 | Desviación confirmada, P3 | Dos consumidores intentaban aumentar texto con `[&_span]:text-xs`, pero `Badge` renderiza `div`. `ScheduleProcurementChips` define ahora `text-xs`; ambos consumidores reutilizan ese estilo y eliminan selectores ineficaces |
| GA-AG-10-032 | Desviación confirmada, P2 | Inputs de importación CSV/OFX sin etiqueta asociada. Se vinculan `Label`/ID e instrucciones con `aria-describedby`, conservando componentes compartidos y objetivos de 44 px |
| GA-AG-10-033 | Bloqueo observado en CI, P2 | Al desconciliar, desktop/tablet conservaron 11 pendientes y controles bloqueados tras un POST 200 abortado; teléfono pasó. Match/unmatch invalidaban layouts financieros completos aunque solo alteran vínculo y estado del movimiento. Se acota la invalidación a los consumidores de ese cambio, usando la sesión autorizada devuelta por el servicio. La relación causal con el bloqueo se valida con la siguiente CI; no se amplían tiempos ni se relajan aserciones |
| GA-AG-13-008 | Contradicción documental confirmada, P2 | Documentos/estados/eventos aún describían `DocumentVersion` y `SUPERSEDED`; el ERD marcaba tenant opcional. Se alinean con D-146: un `DocumentAttachment` por revisión, tenant obligatorio y relación autorreferente. Diseño sustituido conservado como histórico. Restaurar no impone una única revisión ACTIVE por cadena |
| GA-AG-13-009 | Mejora aplicada, P3 | H4 usaba un mensaje vacío propio y enlaces repetidos sin distinguir archivo. Reutiliza `ListEmptyState`, ofrece limpiar filtros cuando corresponde y añade nombres accesibles por archivo |
| GA-AG-13-010 | Seguimiento desactualizado, P3 | Q-095, horario del digest y E2 figuraban pendientes de decisiones ya resueltas. Plan, pendientes técnicos y smoke distinguen implementación, cinco pilotos, recepción de avisos y decisiones aún abiertas |

Los hallazgos estaban presentes en la base revisada. No se agregan tablas, columnas, dependencias, estados ni reglas de negocio. Los cambios de H4 preservan navegación GET completa, permisos, exportaciones y paginación; no se sustituye por un paginador con transición cliente, por el fallo de navegación ya documentado en PR #41.

La [Guía §8.4](../../GUIA_OPERATIVA_BLOQER_V2.md), las fichas `preparar-indice-de-entrega` y `conciliar-el-banco`, y el índice de Bloqer AI reflejan los controles vigentes. El ajuste tipográfico no cambia el procedimiento operativo. Las contradicciones llevan `## Hallazgo` en los cuatro documentos afectados.

## 4. Verificación

- **Tipos:** `tsc -p tsconfig.local-validation.json --pretty false`, exit 0. Configuración local externa al producto: fuentes de la copia aislada y dependencias instaladas existentes; no reemplaza el CI canónico.
- **Lint:** los siete archivos de UI/E2E y dos artículos modificados, exit 0 con `--max-warnings 0`. El entorno aislado mostró un aviso del detector de versión React; no hubo errores ni advertencias de reglas.
- **Ayuda:** las cinco suites existentes `features/help/lib/*.test.ts`, 31 casos aprobados, cero fallos/omisiones.
- **Conocimiento:** generador existente `packages/ai/scripts/index-docs.ts` y verificador `check-docs-index.ts`, ambos exit 0; 656 fragmentos, prefijo de sourceHash `715dbe87dad3`.
- **E2E actualizado:** escenarios existentes de conciliación y entrega conservan aserciones operativas y suman nombres/descripciones accesibles, ausencia de resultados y restablecimiento de los tres filtros. Su ejecución completa corresponde al CI del PR, junto con compilación, SQL aislado y regresión. No se presentan como ejecutados localmente.
- **Documentación:** se conservan las 26 secciones y los 40 identificadores únicos del plan; destinos locales de nuevos enlaces y codificación comprobados.

### Primera ejecución de CI y corrección posterior

[CI #586](https://github.com/simonbravin/bloqer-v2/actions/runs/46167311123), head `ca2162fe80922c848ca5260ecdfdd2de77dc72b7`: SQL aislado, restauración, lint, tipos, unitarias, índice y build aprobados; 15 recorridos públicos y 75 autenticados aprobados, dos autenticados fallidos y uno omitido por su condición previa. Los dos fallos son el mismo recorrido F2 al desconciliar, en escritorio y tablet. H4 y sus comprobaciones nuevas pasaron en los tres viewports. La primera corrida no autoriza publicar.

Los diagnósticos muestran POST 200 seguido de `ERR_ABORTED` unos 40 ms después, varios segundos antes del timeout; sin requests pendientes y con la interfaz bloqueada. Eso descarta atribuir el aborto al cierre del test, pero no demuestra por sí solo la causa interna del router. La corrección GA-AG-10-033 conserva las mutaciones y el hook compartido, y reduce invalidaciones a las lecturas afectadas. La CI del nuevo head es necesaria para validar el resultado; no se reejecuta sin cambios para buscar una corrida favorable.

La revisión independiente de consumidores confirmó que dashboard, saldos y reportes agrupan `CONFIRMED` y `RECONCILED`. Se conservan lista/detalles de conciliación, cuenta autorizada y Transacciones. El patrón de páginas de conciliación también cubre candidatos visibles en sesiones canceladas con períodos solapados, sin invalidar el layout financiero. Tipos y lint focal aprobaron después del cambio de acciones; la siguiente CI comprobará el conjunto.

Los primeros comandos de ayuda/índice fallaron antes de ejecutar por usar una ruta Windows como URL ESM. Al usar `file:///` se ejecutaron y aprobaron; no se cambió código para sortearlo. La instalación offline no pudo resolver el ejecutable de pnpm en el registro; se usaron las dependencias existentes para los controles locales.

### Datos de producción y verificación operativa

El conector Neon no mostró el proyecto conocido y la conexión PostgreSQL al host de producción devolvió `P1001` antes de ejecutar la transacción de solo lectura. **No se ejecutaron consultas productivas ni se comprobó ausencia de duplicados históricos o instalación de índices.** La inspección estática solo confirma reutilización de entidades y restricciones declaradas. Queda pendiente acceso efectivo para contrastar constraints, migraciones y agregados de duplicación; no se autoriza fusionar ni borrar registros automáticamente.

No se abrió navegador local ni se hizo un smoke autenticado del portal. No hay una validación visual propia de esta corrida en dispositivo real. Micrófono, archivos en R2, proveedor AI, recepción de correo y respuestas de proveedores requieren los pilotos enumerados en el plan. La CI sintética de PR #41 es evidencia de la entrega anterior y no se atribuye a este diff.

## 5. Revisión independiente y continuación

El coordinador revisó los cambios de los tres agentes. En el cruce independiente, UX contrastó documentación con schema, migraciones y servicios: detectó una frase residual que recomendaba archivar comprobantes cuando D-111 ya prohíbe eliminar esos adjuntos confirmados; quedó corregida. Datos revisó UI/E2E y normalización de filtros sin detectar defectos nuevos. El fixture H4 cubre ausencia de descarga para filas sin original, pero no el nombre accesible de una descarga disponible. Ambos cruces fueron estáticos. CI y estado de despliegue se registran en el PR de la rama de entrega.

El siguiente trabajo operativo es registrar los cinco pilotos A2/B1/D1/E1/E2 y la entrega efectiva C2/C4 con alcance acordado, más completar las consultas de producción cuando haya conexión. Outbox/aceptación incierta, cuota compartida, Q-093/Q-094 y backup independiente conservan sus decisiones/infraestructura pendientes. Las oportunidades no seleccionadas permanecen como backlog; este lote no las convierte en requisitos ni en completadas.
