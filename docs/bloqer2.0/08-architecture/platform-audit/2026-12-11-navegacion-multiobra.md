# Auditoría de accesos y operaciones entre obras · 11 de diciembre de 2026

## Encargo y base

Codex revisó y corrigió el recorrido **Empresa → Proyectos → obra**, el cambio entre obras y los accesos desde Campo, Finanzas, Documentos y Ayuda. Se trabajó sobre `codex/pruebas` en `35c560136eee64adfdfec000a41a923cebc738ed`, con árbol inicial limpio. Al comparar con `origin/main` en `7efe2249`, la única diferencia inicial era `AGENTS.md`. Los hallazgos se constataron en la base de trabajo. No se atribuye su origen a un PR específico.

La [auditoría del 4 de diciembre](./2026-12-04-navegacion-multiobra.md) cubrió NAV-01 a NAV-19. Esta revisión conserva esos identificadores y agrega **17 correcciones locales**, con **4 críticas, 10 medias y 3 leves**. La evidencia de navegador y SQL de la revisión anterior corresponde a otra versión.

## Alcance y contratos

- **Empresa y obra.** Se siguieron el alta de proyecto, el listado, la respuesta de `/api/projects/[id]/shell`, el menú de obra y la elección desde Registrar. Aplican [Proyectos](../../02-modules/PROJECTS.md), [Crear proyecto](../../05-workflows/CREATE_PROJECT.md), D-111 y la [matriz de navegación](../NAVEGACION_MULTIOBRA_MATRIZ_ACCESOS.md).
- **Finanzas.** Se compararon los enlaces de Resumen y Finanzas con las lecturas de caja, el selector de órdenes para anticipos y la selección de deuda y cuenta para cobrar. Se usaron [Reportes](../../02-modules/REPORTING.md), [Gastos y pagos](../../02-modules/EXPENSES_AND_PAYMENTS.md), [Ventas y cobranzas](../../02-modules/SALES_AND_COLLECTIONS.md), [Tesorería](../../02-modules/TREASURY.md) y D-157. Se mantuvieron los controles de las operaciones al confirmar, los estados, la precisión y las reglas de moneda.
- **Documentos y Ayuda.** Se contrastaron los accesos con las condiciones de [Documentos](../../02-modules/DOCUMENTS.md), el estado de la obra, las carpetas habilitadas, el almacenamiento y los destinos del [Centro de ayuda](../HELP_CENTER.md). El control de acceso de cada destino sigue en el servidor.

Se revisaron las consultas y los datos devueltos por los servicios con dobles de Prisma, incluidas pertenencia al tenant, empresa, asignación, combinaciones de roles y módulos deshabilitados. Se inspeccionaron la actualización de la cabecera, las respuestas demoradas, el estado del formulario y la navegación de escritorio y Campo. No se cambiaron el ERD, las migraciones, el esquema de Prisma, las definiciones de roles ni las reglas financieras.

## Críticas

P0 identifica exposición de datos demostrada en pruebas. P1 identifica un flujo central bloqueado o riesgo de confirmar una operación sobre el comprobante equivocado.

| ID | Reproducción e impacto | Corrección y prueba |
| --- | --- | --- |
| NAV-20 · P0 | Con Cobros y Pagos habilitados, el cálculo acumulado incluía pagos para Ventas y cobranzas para Compras. Con movimientos en distintas monedas se podía inferir la fuente restringida por el saldo, la moneda y la primera fecha. | `getProjectAttributedCashBalance` valida cada fuente antes de leer fechas e importes. El resumen financiero descarta precargas incompatibles. Los tableros identifican saldos parciales y evitan advertir un déficit sobre datos incompletos. [Lecturas por rol](../../../../packages/services/src/project-finance/project-cash-access.test.ts) · [Tableros](../../../../apps/web/features/projects/lib/project-dashboard-access.test.ts) |
| NAV-21 · P1 | Jefe de obra podía crear proyectos. Al abrir `/proyectos/nuevo`, el selector pedía el Directorio completo y bloqueaba el alta. | `listProjectCreationClients` requiere edición de Proyectos y devuelve solo identificador y nombres de clientes activos con rol activo en el tenant. La lectura general sigue denegada. [Servicio](../../../../packages/services/src/security/project-access-isolation.test.ts) · [Formulario](../../../../apps/web/features/projects/lib/project-create-controls.test.ts) |
| NAV-22 · P1 | Con Tesorería, permiso de pago y una obra activa asignada, abrir Anticipos a proveedores fallaba al solicitar el listado general de Compras. | `listSupplierAdvanceOrders` limita los campos y valida permiso de pago, acceso a Cuentas por pagar, los tres módulos requeridos, obra, empresa, proveedor y estados de la orden. Se probaron la denegación del listado general, otra empresa, falta de asignación y obra pausada. [Aislamiento](../../../../packages/services/src/security/project-access-isolation.test.ts) · [Pantalla](../../../../apps/web/features/finance/lib/financial-interactions.test.ts) |
| NAV-23 · P1 | Un enlace de Nueva cobranza con una deuda saldada, desconocida, vacía o repetida seleccionaba otra deuda. Cambiar de comprobante podía conservar el importe anterior. El riesgo se concretaba si el operador confirmaba. | Con un identificador explícito inválido se pide elegir otra cuenta y no se monta el formulario. Al elegir, se reinicia por comprobante y se filtran cuentas por empresa. Se conserva la selección inicial al entrar sin parámetro. [Regresión del formulario](../../../../apps/web/features/projects/lib/project-dashboard-access.test.ts) |

La prueba de caja utilizó movimientos sintéticos en ARS y USD. La de cobranzas reprodujo la selección incorrecta antes de la corrección y pasó después. No se generaron movimientos financieros ni se investigaron datos de clientes en producción.

## Medias

Los casos P2 afectan una acción, una vista o una combinación concreta de permisos y contexto.

| ID | Reproducción e impacto | Corrección y prueba |
| --- | --- | --- |
| NAV-24 | Al volver de B a A se reutilizaba información vieja si otra sesión había cambiado el nombre o estado de A. | La cabecera comparte solicitudes en curso, vuelve a consultar al regresar y descarta respuestas obsoletas o inválidas. [Cabecera y sesión](../../../../apps/web/lib/project-shell-context.test.ts) |
| NAV-25 | Proyectos con igual fecha de alta quedaban sin orden determinista al paginar. | `listProjects` desempata por identificador antes de aplicar la página. [Consulta de ambas páginas](../../../../packages/services/src/project/project-audit.test.ts) |
| NAV-26 | Con una preferencia guardada y almacenamiento de solo lectura, Tarjetas o Tabla volvía a la vista anterior. | Se conserva la elección en memoria por ruta y tamaño mientras falle el guardado. La URL explícita mantiene prioridad. [Preferencias](../../../../apps/web/lib/list-view-mode.test.ts) |
| NAV-27 | Con obra preferida y sin acceso al listado de Proyectos, un especialista de Campo no podía elegir otra obra desde Registrar. | Cambiar de obra permite elegir entre obras accesibles. La preferencia se escribe al iniciar la acción, por lo que cancelar no la modifica. [Selector de Campo](../../../../apps/web/features/field/components/field-navigation.test.ts) |
| NAV-28 | Documentos ofrecía agregar archivos a lectores o en estados que impedían la carga. | Se comprueban edición de Proyectos, módulo, obra activa o en borrador y carpeta habilitada. Se conserva la lectura. [Biblioteca](../../../../apps/web/features/documents/lib/project-document-library.test.ts) |
| NAV-29 | Sin almacenamiento configurado, Inicio y Registrar ofrecían subir archivos. La biblioteca anunciaba que guardaría los metadatos. | Los tres accesos respetan la disponibilidad real y la biblioteca indica conservar el original. [Inicio](../../../../packages/services/src/field/field-isolation.test.ts) · [Registrar](../../../../apps/web/lib/field-nav.test.ts) |
| NAV-30 | En Documentos, repetir un filtro en la URL podía pasar una lista como búsqueda o perder la carpeta seleccionada. | La página toma el primer valor de cada filtro y valida carpeta, estado y categoría. [Filtros repetidos](../../../../apps/web/features/documents/lib/project-document-library.test.ts) |
| NAV-31 | El Resumen ofrecía Directorio y Flujo de caja sin acceso al destino. Finanzas hacía lo mismo con Control de costos cuando no había composición. | Los accesos se basan en permisos efectivos y destinos provistos por el servicio. El nombre del cliente se conserva sin enlace cuando corresponde. [Estados vacíos y accesos](../../../../apps/web/features/projects/lib/project-dashboard-access.test.ts) |
| NAV-32 | Cobranzas y Cuentas por cobrar permitían iniciar un cobro sin Tesorería habilitada o con obra inactiva. | El listado, el detalle de Campo y las entradas directas comprueban las condiciones de la operación. Se mantiene el historial. [Acceso directo y consulta](../../../../apps/web/features/projects/lib/project-dashboard-access.test.ts) |
| NAV-33 | Ayuda ofrecía acciones restringidas, por ejemplo Reportes programados a un visor. No identificaba con claridad la obra de destino. | El servidor filtra atajos por rol, módulos y estado, valida la última obra y comunica su código y nombre. El contenido sigue disponible. [Catálogo y permisos](../../../../apps/web/features/help/lib/help-navigation.test.ts) |

## Leves

Los casos P3 afectan la identificación o presentación de opciones.

| ID | Reproducción e impacto | Corrección y prueba |
| --- | --- | --- |
| NAV-34 | Configuración de obra enviaba al Resumen en obras completadas o canceladas. | El menú y Ayuda omiten ese acceso en ambos estados. [Navegación de obra](../../../../packages/services/src/project/project-workspace-nav.test.ts) |
| NAV-35 | La tabla ordenaba Estado por el código interno en inglés. El buscador omitía la ciudad entre los criterios anunciados. | Tarjetas, tabla, filtros y exportación comparten etiquetas en español. Se ordena por el texto visible y se aclara la búsqueda. [Orden y filtros](../../../../apps/web/features/projects/lib/list-filter-navigation.test.ts) |
| NAV-36 | Campo identificaba notas de débito como facturas. Comprobantes por igual importe del mismo cliente eran difíciles de distinguir al cobrar. | Un formato compartido distingue FAC, NC y ND y el selector identifica el comprobante junto al cliente y saldo. [Códigos de venta](../../../../packages/services/src/ar/receivables-field.test.ts) · [Selector](../../../../apps/web/features/projects/lib/project-dashboard-access.test.ts) |

## Limpieza, documentación y verificación local

Se retiraron la caché indefinida de cabeceras, las etiquetas duplicadas y el cálculo duplicado de permisos del libro de obra. Se reutilizan controles del menú, códigos de venta y el neto calculado por el servicio. Se actualizaron la [Guía operativa](../../GUIA_OPERATIVA_BLOQER_V2.md), las fichas de [alta y tesorería](../../../../apps/web/features/help/lib/articles/setup-treasury.ts), [operación y compras](../../../../apps/web/features/help/lib/articles/planning-procurement.ts), [finanzas](../../../../apps/web/features/help/lib/articles/finance.ts) y [reportes](../../../../apps/web/features/help/lib/articles/concepts-reports.ts). Se regeneró el índice de conocimiento sin modificar herramientas de IA.

| Verificación sobre el árbol local | Resultado final |
| --- | --- |
| Web con Node, cargador de tsx y `--test` en components, features, hooks y lib | 752 aprobadas. Incluye paridad para 60 destinos, 12 roles, 66 pares de roles y 25 configuraciones históricas de módulos. |
| Componentes de servidor con `node --conditions react-server --test "features/**/*.test.mjs"` en web | 3 aprobadas. |
| Servicios con `node --import tsx --test --test-concurrency=4` sobre los 20 archivos seleccionados | 211 aprobadas. Cubren Proyectos, membresías, anticipos, documentos, Campo, reportes, caja y cuentas por cobrar. |
| Conocimiento con `node --import tsx --test "src/knowledge/*.test.ts"` e indexación con `index-docs.ts` y `check-docs-index.ts` | 28 aprobadas e índice verificado con 799 fragmentos. |
| TypeScript sin emisión en web y servicios, ESLint sin advertencias en web y en los archivos modificados de servicios | Aprobados. |

**994 pruebas aprobadas, ninguna fallida u omitida en la selección final.** Se repusieron dependencias del lockfile y se regeneró el cliente Prisma local para resolver una dependencia ausente y tipos desactualizados. ESLint detectó un parámetro sin uso en la nueva prueba de paginación. Se corrigió la captura de consultas y se repitieron el análisis estático y las pruebas de servicios. No cambiaron las dependencias declaradas.

## Revisión independiente y límites

La revisión se repartió entre accesos y datos de obra, contratos de Campo y experiencia de uso. La verificación independiente repitió 63 pruebas de una revisión intermedia y detectó el atajo de carga sin almacenamiento en Registrar. Se incorporó la corrección en NAV-29 y se volvió a ejecutar la selección final. Las repeticiones no se suman al total.

Los 17 hallazgos quedaron corregidos en el árbol local. No se ejecutaron el build de producción, la CI, las pruebas con PostgreSQL ni la navegación autenticada. El [recorrido automatizado](../../../../apps/web/e2e/workspace-navigation.spec.ts) incluye una nueva comprobación de Ayuda pendiente de ejecución. Para validar visualmente el cambio hace falta recorrer Empresa → Proyectos → A → B con sesión de prueba, repetir en Campo, revisar teclado y tamaños de pantalla y contrastar los selectores con datos descartables. No se evaluaron latencias, servicios externos ni actividad de producción. Quedan pendientes el commit y la publicación.
