# Plan de implementación de la navegación de empresa y obra

**4 de diciembre de 2026 · Implementación y verificación local.** El ingreso habitual abre el espacio de la empresa. Desde **Proyectos** se elige una de las obras autorizadas. La barra de obra aparece después de esa elección o al seguir un enlace autorizado a una obra concreta. El nombre y el código identifican en qué obra se está trabajando. El cierre de la implementación se registra en §9.

La revisión de referencia incluía hasta 30 destinos en cada barra. En obra había 12 en Operación y podían quedar desplegados 19 al abrir el Resumen. Con todos los permisos, el menú nuevo reúne **10 accesos principales de empresa y 15 de obra**. Los conteos incluyen Configuración y excluyen Ayuda, el avatar y los controles para cambiar de ámbito. [Revisión original](https://github.com/simonbravin/bloqer-v2/commit/fb0a5cbd2d4559f2571cbdec4c8addb991db9591) · [Barra de empresa](../../../apps/web/lib/global-workspace-nav.ts) · [Barra de obra](../../../packages/services/src/project/project-workspace-nav.ts) · [Matriz de los 60 destinos para los 12 roles](./NAVEGACION_MULTIOBRA_MATRIZ_ACCESOS.md)

## 1. Elegir una obra, cambiarla y volver a la empresa

| Situación | Comportamiento previsto |
|---|---|
| Ingreso habitual | **Inicio de empresa** en `/dashboard`, con su menú y Pendientes de empresa. La variante de campo para teléfono también pertenece a ese ámbito. Quien tenga acceso al listado puede elegir **Proyectos**. |
| Listado | `/proyectos` y `/proyectos/nuevo` usan la barra de empresa. Se reutilizan búsqueda por nombre o código, filtro de estado, paginación y vistas Tarjetas/Tabla. El botón de alta conserva su permiso propio. |
| Cero, una o varias obras | Con cero se muestra el vacío vigente y los filtros. Con una se ofrece esa obra en el listado. Con varias se muestran las autorizadas del alcance vigente, incluidas las que correspondan por asignación. En Tarjetas se elige la tarjeta. En Tabla se elige código, nombre o **Ver**. |
| Obra seleccionada | La selección abre `/proyectos/[id]`. La barra de la empresa se sustituye por la de esa obra y presenta nombre, código y estado. **Pendientes** muestra el contador de esa obra. |
| Cambio A → B | En la identificación de la obra, ofrecer el enlace **Cambiar de obra** a `/proyectos` a quien pueda abrir el listado. Se elige B y se abre su Resumen. El identificador del proyecto, el nombre, los contadores, los datos y las acciones pasan juntos a B. Un documento abierto en A pertenece a A. |
| Volver a empresa | El logo y la miga de empresa llevan a `/dashboard`. La miga **Proyectos** y, en móvil, **Más → General → Proyectos**, llevan al listado según acceso. Al volver se recupera la barra de empresa. Se conserva el funcionamiento del historial del navegador. |
| Acceso directo | Un marcador, una notificación, un correo o un enlace desde otra pantalla abre su página concreta y valida la sesión, el módulo y el acceso a esa obra. El ingreso tras autenticación respeta la ruta y la consulta originales. Los especialistas con una pantalla autorizada pueden llegar a ella aunque no tengan disponible el listado o el Resumen. |
| Teléfono | La barra inferior conserva **Inicio · Obra · Registrar · Pendientes · Más**. **Obra** abre la lista desde empresa y el Resumen desde una obra. **Registrar** conserva su verificación de la obra activa o la última válida y el selector cuando corresponde. La preferencia de campo sirve para registrar y se limpia según el comportamiento vigente al salir o cambiar de empresa. |

El proyecto se obtiene del segmento de URL que ya valida la aplicación. La obra más reciente, una coincidencia de nombre o la existencia de una sola obra nunca eligen el ámbito al iniciar sesión. Los accesos desde proyectos recientes y los enlaces directos siguen expresando una elección concreta. La consola SaaS y los portales externos tienen navegación propia. [Selección del menú](https://github.com/simonbravin/bloqer-v2/blob/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/apps/web/components/layout/app-nav-column.tsx) · [Acceso al espacio de una obra](https://github.com/simonbravin/bloqer-v2/blob/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/packages/services/src/project/project.service.ts#L81)

## 2. Mapa de la obra

Los títulos del lateral son rótulos fijos. Cada fila es un enlace. En esta tabla las rutas son relativas a `/proyectos/[id]`. En un área con varias vistas se entra en la primera autorizada, siguiendo el orden indicado. Si la persona abre un enlace directo, manda el destino del enlace.

| Grupo | Enlace lateral | Pantallas y rutas existentes |
|---|---|---|
| Arriba | Resumen | Raíz de la obra. |
| Arriba | Pendientes | `/pendientes`, con contador de la obra. |
| Planificación | Presupuesto y costos | **Presupuesto** `/presupuestos` · **EDT y costos** `/control-costos`. |
| Planificación | Cronograma | `/cronograma`, acceso directo al cronograma y sus vistas existentes. |
| Ejecución de obra | Libro de obra | `/libro-obra`, acceso directo al listado y desde allí a **Nuevo parte**. |
| Ejecución de obra | Seguimiento técnico | **Observaciones** `/observaciones` · **Consultas técnicas** `/consultas-tecnicas` · **Órdenes de cambio** `/ordenes-cambio`. Cada una conserva su bandeja, responsable y proceso. |
| Ejecución de obra | Recursos de obra | **Materiales** `/materiales` · **Mano de obra** `/mano-obra` · **Equipos** `/equipos`. Cada tablero conserva su vista operativa, su varianza y sus acciones. |
| Abastecimiento | Compras | **Tablero de compras** `/compras` · **Solicitudes de compra** `/solicitudes-compra` · **Órdenes de compra** `/ordenes-compra` · **Recepciones** `/recepciones`. Las cotizaciones siguen en la solicitud. |
| Abastecimiento | Subcontratos | `/subcontratos`, con las certificaciones del subcontratista dentro de su ficha. Su permiso es independiente del de Compras. |
| Abastecimiento | Inventario y consumos | **Inventario** `/inventario` · **Consumos** `/consumos`. El primero muestra movimientos y el segundo permite consultar y registrar uso de materiales. |
| Contratos y finanzas | Contratos y certificaciones | **Contratos** `/contratos` · **Certificaciones de cliente** `/certificaciones`. Las adendas firmadas siguen en la ficha del contrato. |
| Contratos y finanzas | Finanzas de obra | **Panorama** da acceso a `/finanzas` y `/flujo-caja`. **Clientes** a `/facturas`, `/cuentas-por-cobrar` y `/cobranzas`. **Proveedores** a `/facturas-proveedor`, `/cuentas-por-pagar` y `/pagos`. Las dos últimas familias incluyen historiales que ya son accesibles desde las facturas. |
| Documentación y reportes | Documentos | `/documentos`, con las carpetas, documentos y vínculos existentes. |
| Documentación y reportes | Reportes | `/reportes`, con informes operativos y financieros de la obra. |
| Pie | Configuración de obra | `/editar`, datos generales y equipo, solo para quien puede editar. Ayuda tiene su enlace independiente. |

Una observación puede registrarse por sí sola. Una consulta puede originar una orden de cambio. Si el cambio requiere formalizar lo pactado con el cliente, la ficha enlaza con la adenda correspondiente. El menú acompaña estos recorridos sin convertirlos en pasos obligatorios. La certificación al cliente y la certificación de un subcontratista abren sus instrumentos actuales.

## 3. Mapa de la empresa

| Lugar | Enlace lateral | Destinos y alcance |
|---|---|---|
| Arriba | Inicio · Pendientes | `/dashboard` · `/pendientes`. La bandeja reúne las tareas de la persona en su alcance autorizado y mantiene el contador de empresa. |
| Empresa | Proyectos · Directorio · Inventario · Reportes | `/proyectos` · `/directorio` · `/inventario` · `/reportes`. Inventario conserva Productos, Depósitos, Movimientos, Transferencias y Reportes internos. Desde Reportes ofrecer un atajo a la programación existente si la persona puede administrarla. |
| Gestión económica | Finanzas | `/finanzas` y su navegación existente a Transacciones, Facturas y gastos, Comprobantes de venta, Cuentas por cobrar, Cuentas por pagar e Imputación de gastos generales. Unificar el nombre **Resumen** para la portada. El acceso a Transacciones considera AP, AR y Tesorería según la guarda vigente. |
| Gestión económica | Tesorería | `/tesoreria`, Cuentas, Flujo de caja y Conciliación. Transferencias y extractos se alcanzan por Cuentas y conservan su selección activa. |
| Gestión económica | Contabilidad | `/contabilidad`, Plan de cuentas, Asientos, Cierres, Reglas, libros e informes. Se conserva el permiso específico de Cierres. |
| Pie | Configuración | General, Equipo, Permisos, Políticas, Reportes programados, WhatsApp y Registro según permisos. Si General está restringido, abrir el primer destino administrativo permitido, incluido Registro cuando sea el único. |
| Utilidades | Menú del usuario · Campana · Ayuda | El avatar conserva **Mi perfil** y suma **Preferencias de notificaciones** (`/configuracion/perfil`, `/configuracion/notificaciones`), disponibles según su acceso personal. La campana abre avisos recibidos (`/notificaciones`). Ayuda permanece en el pie. |

Perfil y preferencias seguirán disponibles aunque el usuario carezca de opciones administrativas. **Reportes programados** conserva el acceso desde Configuración aun cuando el atajo en Reportes no resulte visible. Las finanzas de empresa mantienen el alcance de cada pantalla. Por ejemplo, los comprobantes de venta corporativos y la C×P corporativa corresponden a operaciones sin obra. El portafolio y Compras multiobra muestran sus consultas autorizadas. Los pagos a terceros se registran por el flujo financiero vigente y las transferencias entre cuentas propias por Tesorería.

## 4. Cómo se navegan las áreas nuevas

**Seguimiento técnico es una nueva agrupación visual.** Se compone de un enlace lateral y una barra local de hasta tres enlaces a pantallas existentes. Se resuelve igual para Recursos de obra, Presupuesto y costos, Inventario y consumos y Contratos y certificaciones. No hace falta crear una portada vacía, cambiar carpetas de páginas ni publicar una URL `/seguimiento-tecnico`. Los enlaces abren URL reales, admiten copiar dirección, abrir otra pestaña, recargar y usar Atrás/Adelante.

| Elemento en pantalla | Contrato de interacción |
|---|---|
| Identificación | Nombre y código de la obra en la barra. **Cambiar de obra** es un enlace al listado autorizado. La miga conserva los padres reales y el nombre de la obra. Si se añade el nombre de un grupo visual a la miga, se presenta como texto. |
| Selección del área | Un clic en el lateral abre el tablero existente o la primera vista permitida. Con acceso completo, **Seguimiento técnico** abre Observaciones. Con acceso exclusivo a consultas abre directamente Consultas técnicas. Con cero destinos se oculta el grupo. Con uno se abre la pantalla y se omite una fila de navegación redundante. |
| Selección de la subpágina | Encima del contenido, un `nav` rotulado con enlaces de aspecto de pestaña. Al elegir **Consultas técnicas** se abre su bandeja y se marca activa. Debajo queda el encabezado de la página y **Nueva consulta** solo si ya se puede crear. **Todas, Entrada, Salida y Agenda** conservan su función como vistas propias de la bandeja. |
| Finanzas de obra | Dos niveles locales y compactos. La primera fila muestra las familias permitidas **Panorama**, **Clientes**, **Proveedores**. Al elegir una familia abre la primera de sus vistas permitidas. La segunda fila muestra solo las 2–3 pantallas de esa familia, con sus nombres de negocio. Si queda una sola opción en una fila, se omite ese selector. Pagos y Cobranzas conservan la guarda de su página y sus detalles en la familia correspondiente. |
| Detalles y formularios | En una ficha permanece identificada su área y su subpágina. En alta o edición se conservan el encabezado, las acciones, las confirmaciones de salida existentes y el retorno al listado de origen. Un enlace externo a un detalle jamás se redirige a la primera pestaña del grupo. En rutas especializadas como el Gantt se respeta su modo inmersivo. |
| Estado, controles y teclado | Los enlaces cambian de página. Los botones siguen reservados para Nueva consulta, Registrar, Guardar, filtros o abrir/cerrar el panel. Cada región de navegación tiene nombre propio y un solo elemento actual. La selección se distingue en claro y oscuro, además del color, mediante el estilo activo y su nombre accesible. Tab, Enter, foco visible, Escape y retorno de foco del panel móvil deben seguir siendo utilizables. |
| Móvil | Reusar ajuste de líneas de la navegación local y áreas táctiles de al menos 44 px en controles táctiles. Priorizar el título y la acción principal al angostarse la pantalla. El nombre actual de la obra y **Cambiar de obra** siguen disponibles al abrir el lateral aunque las migas se acorten. |

**Ejemplo de extremo a extremo.** Desde Empresa → Proyectos se elige la obra A. Dentro de Seguimiento técnico, **Consultas técnicas → Agenda** abre su vista de vencimientos. Desde **Cambiar de obra** se elige B. El Resumen de B muestra su nombre y sus pendientes. Volver a la consulta de A mediante el historial recupera la URL original y vuelve a comprobar el acceso a A.

## 5. Permisos y controles de alcance

La [matriz de accesos](./NAVEGACION_MULTIOBRA_MATRIZ_ACCESOS.md) es el punto de comparación. Para cada ámbito, rol, combinación de roles y configuración de módulos, comparar el **conjunto exacto de destinos autorizados** antes y después. El segundo conjunto comprende lateral, navegación interna y menú personal. Además comprobar los enlaces contextuales, botones de edición/aprobación y accesos directos contra las guardas reales de página y servicio. Un conteo igual puede ocultar una pantalla perdida y otra concedida por error.

**Qué vería cada rol en el lateral.** Se aplicó el mapa de §2–3 a la matriz vigente, con todos los módulos habilitados y la obra autorizada. Las dos columnas muestran enlaces laterales actuales → propuestos. Por ejemplo, el capataz pasaría de 20 a 14 enlaces de obra y conservaría acceso a sus 20 destinos anteriores. Mi perfil y Preferencias siguen contando como destinos al comprobar permisos, aunque se alcancen desde el avatar.

| Rol | Empresa | Obra |
|---|---:|---:|
| Propietario | 30 → 10 | 30 → 15 |
| Administrador | 30 → 10 | 30 → 15 |
| Finanzas | 23 → 9 | 29 → 14 |
| Tesorería | 22 → 8 | 21 → 12 |
| Finanzas de obra | 6 → 4 | 21 → 12 |
| Compras | 8 → 6 | 24 → 14 |
| Depósito | 7 → 5 | 20 → 13 |
| Ventas | 7 → 5 | 19 → 12 |
| Solo lectura | 19 → 8 | 29 → 14 |
| Jefe de obra | 7 → 5 | 30 → 15 |
| Capataz | 7 → 5 | 20 → 14 |
| Visor de proyecto | 6 → 4 | 16 → 12 |

- Reutilizar la resolución vigente de roles, organización, empresa y `projectId`. El modo por asignación exige la membresía de proyecto cuando corresponde. El equipo de avisos y la última obra usada por el celular no acreditan acceso.
- Construir el grupo **después** de filtrar sus destinos. Compartir título, icono o barra no concede permisos. En particular, Observaciones usa el acceso de Libro de obra, Consultas técnicas el de RFIS y Órdenes de cambio el de CHANGE_ORDERS. Contratos y Certificaciones conservan permisos distintos.
- Mantener Finanzas, Tesorería y Contabilidad corporativas bajo su rol y módulos vigentes (D-056). Las consultas AP/AR de obra siguen siendo de obra. En una empresa con Compras apagado y Subcontratos activo, **Subcontratos** sigue disponible. Con Presupuestos apagado y Cronograma habilitado, **Cronograma** conserva su entrada.
- Mantener las dos bandejas de pendientes y su accesibilidad (D-087). Los padres visuales nunca añaden una exigencia global de `VIEW PROJECTS` a un acceso directo de especialista. La ruta de listado, el Resumen y la pantalla interna autorizan cosas distintas. [Modelo de acceso a obras](https://github.com/simonbravin/bloqer-v2/blob/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/packages/services/src/security/access.ts#L230)
- Si una asignación cambia durante la sesión, la pantalla respeta la respuesta vigente del servidor. Al pasar de A a B, descartar respuestas tardías de A para nombre, estado y contadores. Un vínculo con un identificador ajeno se resuelve con el tratamiento de acceso actual.

## 6. Reutilización y límites técnicos

| Trabajo | Implementación prevista |
|---|---|
| Fuente de destinos | Partir de `buildProjectWorkspaceNavSections` y `buildGlobalNavSections`. Extraer del armado visual únicamente lo necesario para consultar los destinos autorizados de cada ámbito. Derivar de ahí lateral, navegación local y lista permitida de **Más**. Conservar los helpers de autorización actuales. |
| Identidad y página activa | Usar claves estables para identificar grupos y hojas. Hoy algunas excepciones de permiso corporativo, aperturas iniciales e iconos dependen de títulos o etiquetas. Desacoplarlas antes de renombrar. Usar la ruta más específica y sus alias para marcar lateral y navegación local. Como `isNavLinkActive` ignora la consulta, las vistas que comparten ruta (`?vista=`, `?tab=`) conservan su criterio local. |
| Componentes | Reutilizar `AppNavColumn`, `Sidebar`, `ProjectWorkspaceSidebar`, `NavItem`, `HelpSidebarFooter`, `ModuleSubnav`, `SectionSubnavLayout`, `PageShell` y `ProjectPageHeader`. Renderizar una sola subnavegación compartida en las rutas de obra que correspondan, dentro del espacio de proyecto ya autorizado. Las barras internas de empresa ya existen. No duplicar la fila de Finanzas o Configuración por montar dos layouts. |
| Estilos | Reusar clases y tokens actuales de `apps/web/app/globals.css` y Tailwind. Superficies de barra, panel y texto con `bg-sidebar`, `bg-card`, `text-foreground`, `text-muted-foreground`, `border-sidebar-border` y `ring-ring`. Respetar el ancho, logo del tenant, iconos Lucide existentes, tipografía, tema claro/oscuro y patrón responsive. La maqueta del chat ilustra el recorrido. La aplicación toma los estilos del sistema de diseño del repo. |
| Enlaces externos al menú | Revisar **Más**, **Registrar**, migas, tarjetas del dashboard, Pendientes, campana, Ayuda, enlaces de Bloqer AI, notificaciones por email y enlaces entre fichas. Comprobar la URL y los parámetros con `/consumos?create=1`, `/consultas-tecnicas?vista=agenda`, `/materiales?tab=varianza` y un detalle de OC. Al cambiar de pestaña o de obra, descartar las instrucciones de alta, filtros e identificadores que solo correspondían a la pantalla de origen. |

La entrega abarca navegación, presentación, textos, pruebas de regresión y limpieza de sus consumidores. **ERD, Prisma, migraciones, datos, endpoints de negocio, estados financieros, roles y reglas de aprobación quedan fuera de la implementación.** No se necesitan dependencias, preferencias persistidas ni servicios nuevos. [Componentes de referencia](https://github.com/simonbravin/bloqer-v2/tree/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/apps/web/components/layout) · [Ejemplos visuales vigentes](./platform-audit/AG02_VISUAL_REFERENCE.md)

## 7. Guía, ayuda y Bloqer AI

**Contenido vigente preparado en esta revisión.** La guía operativa (§1.1, §1.2, §5 y §5.2) y la ficha `navegar-entre-empresa-y-obra` describen cómo elegir entre las obras disponibles, volver al listado y distinguir Pendientes de empresa y de obra. La ficha conserva su slug y gana búsquedas como «cambiar de obra» y «volver al listado de proyectos». [Guía operativa](../GUIA_OPERATIVA_BLOQER_V2.md) · [Ficha de ayuda](../../../apps/web/features/help/lib/articles/setup-treasury.ts)

**Textos y tareas de edición para la entrega del nuevo menú.** Publicar los pasos nuevos junto con las pantallas que los hagan utilizables (D-090). Reemplazar sección, etiqueta y enlaces de cada receta afectada conservando slugs y rutas de las acciones. Usar el mapa de §2–3 como tabla de sustitución, incluidas menciones en `where.menu`, pasos, figuras, búsquedas, fichas relacionadas y referencias a la guía.

| Destino editorial | Texto previsto o ajuste |
|---|---|
| Guía §1.1, §1.2 y §5.2 · Ayuda `navegar-entre-empresa-y-obra` | «En Empresa, abrí **Proyectos** y elegí la obra por nombre o código. El encabezado identifica la obra abierta. Usá **Cambiar de obra** para volver al listado y elegir otra». Aclarar acceso por rol y acceso directo a enlaces autorizados. |
| Seguimiento técnico | «En la obra, abrí **Ejecución de obra → Seguimiento técnico**. Elegí **Observaciones**, **Consultas técnicas** u **Órdenes de cambio** según la tarea. Para iniciar una consulta, entrá a **Consultas técnicas → Nueva consulta**». Actualizar `cerrar-observacion-de-obra`, `gestionar-consulta-tecnica` y `orden-de-cambio-desde-consulta`. |
| Recursos e inventario | «Para saber cuánto falta pedir, entrá a **Recursos de obra → Materiales**. Para registrar lo que se usó, entrá a **Abastecimiento → Inventario y consumos → Consumos**». Actualizar los tres artículos de tableros, `pedir-material-desde-faltante` y `registrar-consumo-materiales`. |
| Compras y contratos | Actualizar `solicitud-de-compra`, `orden-de-compra-y-afectar-edt`, `recibir-una-oc`, `crear-un-subcontrato`, `certificar-y-pagar-subcontrato`, `registrar-contrato-y-adenda` y `emitir-y-aprobar-certificacion`. Mantener los nombres distintos de OC, orden de cambio, adenda de contrato y adenda de presupuesto. |
| Finanzas, reportes y configuración | «Para cobrar en esta obra, abrí **Finanzas de obra → Clientes → Cuentas por cobrar**». Para una factura de proveedor usar la familia **Proveedores**. Revisar los recorridos de ambas bandejas, tesorería, auditoría, permisos, cuenta personal, programación de reportes, documentos y reportes de obra/empresa. |
| Decisiones y conocimiento | Registrar el ajuste **de presentación** de D-109 al aprobar este diseño. La secuencia Materiales, Mano de obra, Equipos sigue dentro de Recursos de obra y Subcontratos conserva su ubicación en abastecimiento. Revisar guía, fichas y fuentes de respuesta de Bloqer AI en el mismo cambio. Regenerar y verificar el índice. Probar las preguntas «¿cómo cambio de obra?», «¿dónde respondo una consulta?» y «¿dónde registro el consumo?». El plan de diseño se mantiene fuera del índice operativo. |

## 8. Orden de implementación y criterios de aceptación

| Etapa | Trabajo | Cierre verificable |
|---|---|---|
| 1. Congelar la referencia | Antes de modificar el menú, comparar la rama de implementación con esta revisión, actualizar el anexo si aparecieron nuevas páginas y guardar expectativas independientes de los constructores actuales. Identificar páginas, enlaces contextuales y estados activos heredados. | Inventario reconciliado, fixtures de roles y módulos, y escenarios con dos obras autorizadas y una tercera restringida. |
| 2. Preparar la navegación compartida | Derivar grupos de las hojas autorizadas, introducir las claves estables y resolver primera pantalla y selección activa. Mantener ambas barras visibles tal como estén hasta tener listas sus subpáginas. | Pruebas puras de igualdad de conjuntos y de orden. Los consumidores de Field siguen recibiendo los mismos destinos. |
| 3. Empresa y elección de obra | Compactar la barra de empresa, conectar el enlace **Cambiar de obra** y el menú personal, reutilizar las barras internas y conservar las rutas del listado. | Empresa → A → listado → B → empresa. Cero, una y varias obras, accesos sin listado, perfil sin administración y bandejas por ámbito comprobados. |
| 4. Obra y navegación local | Montar las áreas de §2–4 junto con sus rutas existentes. Migrar las filas antiguas solo cuando esas páginas sean alcanzables. Completar guía, Ayuda y conocimiento en el cambio visible correspondiente. | Todas las hojas iniciales y los historiales autorizados accesibles. Enlace profundo, recarga, filtros y retorno a formulario/detalle funcionan. |
| 5. Verificación y limpieza | Ejecutar la matriz, los recorridos de abajo y las suites relevantes. Buscar consumidores antes de eliminar código. | Evidencia de comparación por rol, navegación real en entorno de prueba y revisión de etiquetas huérfanas. La aceptación de operadores se registra por separado. |

**Casos de aceptación de la implementación**

1. Comparar las 60 hojas del anexo para los 12 roles individuales y los 66 pares con todos los módulos activos. Repetir casos con módulos deshabilitados individualmente y combinaciones de rol con asignación de obra. Verificar por separado el acceso directo y las facultades de lectura, alta y aprobación. El objetivo es cero destinos perdidos y cero concesiones nuevas.
2. Probar A y B autorizadas, C sin asignación y un proyecto de otra empresa. Revisar cambio rápido, recarga en detalle, atrás/adelante, nueva pestaña, enlace tras login y una asignación revocada. El título, las acciones y los pendientes deben corresponder al mismo proyecto.
3. Con un capataz, registrar un parte y entrar a la vista permitida de Seguimiento técnico. Con Depósito, seguir una OC a recepción y registrar un consumo. Con Finanzas de obra, abrir su C×P y comprobar las acciones efectivamente concedidas. Con Solo lectura, revisar C×C de empresa y verificar las restricciones de Tesorería. Usar datos de prueba al operar formularios.
4. Abrir por URL un pago, una cobranza, una consulta en Agenda, una orden y sus recepciones. Verificar específicamente el activo de cada nivel, la URL con parámetros y el regreso desde el detalle. Una ruta anidada de recepción corresponde al contexto de su orden. Una recepción abierta desde el listado mantiene su ruta y su contexto propios.
5. Revisar 390 y 430 px en teléfono, 768 px en tablet y 1440 px en escritorio, con temas claro/oscuro, zoom al 200 %, teclado y foco del panel. Cruzar los umbrales de 768/1024 px. Verificar **Más**, **Registrar**, contador de Pendientes, Ayuda y acceso a **Cambiar de obra** cuando las migas se acortan.
6. Reutilizar las suites de navegación de proyecto, shell, migas, Field, selección y caché de obra, permisos D-056 y aislamiento D-111. Añadir los casos de paridad, subpágina y cambio multiobra que las pruebas actuales no cubren. Ejecutar integridad y búsqueda de Ayuda, comprobación del índice, tipos y lint del alcance. Registrar por separado pruebas locales, CI y aceptación de operadores.

**Limpieza y reversión.** Buscar usos por ruta, texto, función exportada e icono. Migrar primero **Más**, migas, navegación interna, vistas financieras, accesos de cabecera y pruebas que dependen de los nombres actuales. Retirar después las ramas de apertura por título, listas de enlaces duplicadas, imports e iconos que hayan quedado sin consumidor. El panel SaaS todavía usa navegación plegable. Preservar los componentes compartidos que siga usando, las URL históricas, enlaces enviados y parámetros admitidos. Para revertir, restaurar la presentación anterior con su documentación e índice de la misma entrega. La operación no requiere reversión de datos.

**Evidencia de esta preparación.** Sobre el código de la revisión se evaluaron en memoria ambos constructores para los 12 roles, los 66 pares y 25 escenarios de módulos del anexo. Por separado, se aplicó el mapa propuesto a las rutas vigentes de cada rol y par. Coincidieron los conjuntos de los 60 destinos de referencia en los dos ámbitos. Pagos y Cobranzas están documentados adicionalmente como historiales existentes. Esta comprobación cubre el diseño. Las pruebas de navegación de la interfaz futura, CI de esa implementación y la validación de operadores corresponden a las etapas 3–5. [Pruebas actuales de proyecto](https://github.com/simonbravin/bloqer-v2/blob/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/packages/services/src/project/project-workspace-nav.test.ts) · [Pruebas del menú de empresa](https://github.com/simonbravin/bloqer-v2/blob/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/apps/web/lib/shell-navigation.test.ts) · [Prueba de acceso por obra](https://github.com/simonbravin/bloqer-v2/blob/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/apps/web/e2e/d111-project-access.spec.ts)

En local pasaron las 31 pruebas del catálogo y búsqueda de Ayuda y la comprobación del índice documental. La maqueta se recorrió en Chrome sin conexión con dos obras de ejemplo. Se probó entrar a A, abrir Seguimiento técnico, elegir B y volver a la empresa, también con teclado. Se comprobaron seis anchos entre 320 y 1024 px. La maqueta utiliza datos de ejemplo y carece de sesión de Bloqer.

## 9. Verificación de la implementación

| Área | Evidencia local |
|---|---|
| Permisos y módulos | Los 60 destinos del anexo coinciden con los que se pueden alcanzar desde el menú y sus vistas para los 12 roles individuales y sus 66 pares. Se verificaron los 25 escenarios de módulos del anexo. Pagos y Cobranzas de obra conservan sus accesos directos. [Prueba de paridad](../../../apps/web/lib/workspace-navigation-parity.test.ts) |
| Empresa y obras | En Chrome se recorrieron tarjetas y tabla, obras A y B, lista vacía, asignación y revocación de la obra B y regreso al listado. Una sesión iniciada desde un enlace guardado volvió a Cobranzas de la obra indicada. Desde otra pestaña se abrió el alta de proyecto y Reportes programados de empresa. También se verificaron atrás, adelante y recarga en Agenda. [Recorridos de navegación](../../../apps/web/e2e/workspace-navigation.spec.ts) |
| Tareas por rol | Capataz guardó un parte en borrador y lo reabrió. Depósito siguió una OC hasta sus recepciones y comprobó la salida confirmada de 1 kg después de recargar Consumos. Finanzas de obra abrió la deuda del proveedor y vio el saldo y el aviso de quién puede pagar. Solo lectura consultó la cartera a cobrar de empresa y al abrir Tesorería volvió a Inicio. Se verificó la restauración de los roles y asignaciones que se modificaron en la prueba. [Pruebas de tareas](../../../apps/web/e2e/workspace-role-tasks.spec.ts) |
| Presentación | Se comprobaron los anchos de 390, 430, 767, 768, 1023, 1024 y 1440 px. La verificación cubre el centrado de las vistas respecto del contenido, el ajuste de las etiquetas, el área de toque y los temas claro y oscuro. El caso de reflujo usa 720 × 450 píxeles CSS, equivalentes al espacio disponible al 200 % en 1440 × 900, y comprueba apertura con Enter y devolución del foco con Escape. |
| Contexto y limpieza | El contador descarta el valor y las respuestas tardías de la obra anterior. El lateral de empresa y el de obra comparten los controles visuales. Se retiraron las etiquetas, iconos, propiedades y ramas de los menús viejos que quedaron sin consumidores. El panel plegable sigue sirviendo a la consola SaaS. [Regresión de Pendientes](../../../apps/web/lib/pending-inbox-count-context.test.ts) |
| Guía y Ayuda | Se actualizaron las recetas operativas, las fichas buscables, sus palabras clave y ocho láminas. El índice de Bloqer AI se regeneró con 792 fragmentos y se verificaron consultas sobre cambio de obra, seguimiento técnico y consumos. [Guía operativa](../GUIA_OPERATIVA_BLOQER_V2.md) · [Prueba de búsqueda](../../../apps/web/features/help/lib/search-probe.test.ts) |

Los 11 recorridos pasaron en Chrome contra la compilación optimizada, con siete roles y un PostgreSQL descartable. También pasaron las 702 pruebas de la suite web, las tres de componentes de servidor, las pruebas de navegación y acceso de servicios, la comprobación de tipos y ESLint. La evidencia corresponde a pruebas locales. El despliegue, la CI remota y la aceptación de operadores se registran por separado. [Instrucciones para repetir los recorridos](../../../apps/web/e2e/README.md)

La auditoría posterior verificó las combinaciones de módulos, las facturas con permisos parciales, la navegación táctil, la búsqueda y los enlaces a una obra cuya asignación cambió. El nuevo corte incluye 15 recorridos en Chrome con ocho roles y una prueba SQL del borrador de proveedor. [Hallazgos y evidencia de la auditoría](./platform-audit/2026-12-04-navegacion-multiobra.md)
