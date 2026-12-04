# Matriz de accesos de empresa y obra

Referencia para comparar la navegación antes y después de la reorganización. La base es `main` del 4 de diciembre de 2026, revisión `fb0a5cbd2d4559f2571cbdec4c8addb991db9591`. La aplicación declara hasta 30 destinos en cada barra. Para el jefe de obra aparecen 30 de proyecto y 7 de empresa. El capataz recibe 20 y 7, respectivamente. [Menú de obra](https://github.com/simonbravin/bloqer-v2/blob/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/packages/services/src/project/project-workspace-nav.ts#L30) · [Menú de empresa](https://github.com/simonbravin/bloqer-v2/blob/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/apps/web/lib/global-workspace-nav.ts#L138)

## Lectura y totales por rol

**Sí** indica que el constructor expone el enlace. **—** indica que lo omite. Cada columna corresponde a un usuario con ese único rol y todos los módulos habilitados. En la tabla de obra se presupone acceso efectivo al proyecto seleccionado. Una misma ruta con permisos de lectura puede ofrecer acciones distintas a dos usuarios. Las tareas de la última columna son escenarios propuestos para la validación con operadores. [Roles y nombres de la interfaz](https://github.com/simonbravin/bloqer-v2/blob/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/packages/domain/src/permissions/roles.ts#L4) · [Matriz de permisos](https://github.com/simonbravin/bloqer-v2/blob/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/packages/domain/src/permissions/matrix.ts#L65)

| Columna | Rol de Bloqer | Identificador | Empresa | Obra | Tarea para validar en el piloto |
| --- | --- | --- | --- | --- | --- |
| Prop | Propietario | `OWNER` | 30 | 30 | Comparar la rentabilidad de las obras. |
| Adm | Administrador | `ADMIN` | 30 | 30 | Invitar a un integrante del equipo. |
| Fin | Finanzas | `FINANCE` | 23 | 29 | Contabilizar un asiento. |
| Tes | Tesorería | `TREASURER` | 22 | 21 | Conciliar un extracto bancario. |
| FinOb | Finanzas de obra | `PROJECT_FINANCE` | 6 | 21 | Consultar la deuda a proveedores de su obra. |
| Com | Compras | `PROCUREMENT` | 8 | 24 | Comparar cotizaciones para gestionar una orden de compra. |
| Dep | Depósito | `WAREHOUSE` | 7 | 20 | Registrar una recepción contra una orden de compra. |
| Ven | Ventas | `SALES` | 7 | 19 | Consultar una factura emitida de su obra. |
| Lec | Solo lectura | `VIEWER` | 19 | 29 | Consultar las cuentas por cobrar de la empresa. |
| Jefe | Jefe de obra | `PROJECT_MANAGER` | 7 | 30 | Actualizar el cronograma de la obra. |
| Cap | Capataz | `SITE_FOREMAN` | 7 | 20 | Cargar un parte de obra y una solicitud de compra. |
| VisOb | Visor de proyecto | `PROJECT_VIEWER` | 6 | 16 | Consultar el cronograma y los documentos de una obra asignada. |

## Empresa

En el máximo hay 6 destinos de General, 7 de Finanzas, 4 de Tesorería, 5 de Contabilidad y 8 de Configuración. Ayuda está en el pie fijo y queda fuera de estos 30. La campana abre la bandeja del usuario. La fila Configuración · Notificaciones abre sus preferencias de email. [Secciones de empresa](https://github.com/simonbravin/bloqer-v2/blob/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/apps/web/lib/global-workspace-nav.ts#L38) · [Ayuda y contador de pendientes](https://github.com/simonbravin/bloqer-v2/blob/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/apps/web/components/layout/sidebar.tsx#L93) · [Preferencias de email](https://github.com/simonbravin/bloqer-v2/blob/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/apps/web/app/(app)/configuracion/notificaciones/page.tsx#L45)

| Acceso actual | Ruta | Prop | Adm | Fin | Tes | FinOb | Com | Dep | Ven | Lec | Jefe | Cap | VisOb |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| General · Inicio | `/dashboard` | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí |
| General · Pendientes | `/pendientes` | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí |
| General · Proyectos | `/proyectos` | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí |
| General · Reportes | `/reportes` | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí |
| General · Directorio | `/directorio` | Sí | Sí | Sí | Sí | — | Sí | — | Sí | Sí | — | — | — |
| General · Inventario | `/inventario` | Sí | Sí | Sí | — | — | Sí | Sí | — | Sí | Sí | Sí | — |
| Finanzas · Tablero | `/finanzas` | Sí | Sí | Sí | Sí | — | — | — | — | Sí | — | — | — |
| Finanzas · Transacciones | `/finanzas/transacciones` | Sí | Sí | Sí | Sí | — | — | — | — | Sí | — | — | — |
| Finanzas · Facturas y gastos | `/finanzas/facturas-proveedor` | Sí | Sí | Sí | Sí | — | — | — | — | Sí | — | — | — |
| Finanzas · Comprobantes de venta | `/finanzas/facturas` | Sí | Sí | Sí | Sí | — | — | — | — | Sí | — | — | — |
| Finanzas · Cuentas por cobrar | `/finanzas/cuentas-por-cobrar` | Sí | Sí | Sí | Sí | — | — | — | — | Sí | — | — | — |
| Finanzas · Cuentas por pagar | `/finanzas/cuentas-por-pagar` | Sí | Sí | Sí | Sí | — | — | — | — | Sí | — | — | — |
| Finanzas · Imputación GG | `/finanzas/gastos-generales` | Sí | Sí | Sí | Sí | — | — | — | — | Sí | — | — | — |
| Tesorería · Resumen | `/tesoreria` | Sí | Sí | Sí | Sí | — | — | — | — | — | — | — | — |
| Tesorería · Cuentas | `/tesoreria/cuentas` | Sí | Sí | Sí | Sí | — | — | — | — | — | — | — | — |
| Tesorería · Flujo de caja | `/tesoreria/flujo-caja` | Sí | Sí | Sí | Sí | — | — | — | — | — | — | — | — |
| Tesorería · Conciliación | `/tesoreria/conciliacion` | Sí | Sí | Sí | Sí | — | — | — | — | — | — | — | — |
| Contabilidad · Resumen | `/contabilidad` | Sí | Sí | Sí | Sí | — | — | — | — | Sí | — | — | — |
| Contabilidad · Plan de cuentas | `/contabilidad/cuentas` | Sí | Sí | Sí | Sí | — | — | — | — | Sí | — | — | — |
| Contabilidad · Asientos | `/contabilidad/asientos` | Sí | Sí | Sí | Sí | — | — | — | — | Sí | — | — | — |
| Contabilidad · Cierres | `/contabilidad/cierres` | Sí | Sí | — | — | — | — | — | — | — | — | — | — |
| Contabilidad · Reglas | `/contabilidad/reglas` | Sí | Sí | Sí | Sí | — | — | — | — | Sí | — | — | — |
| Configuración · General | `/configuracion` | Sí | Sí | — | — | — | — | — | — | — | — | — | — |
| Configuración · Mi perfil | `/configuracion/perfil` | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí |
| Configuración · Notificaciones | `/configuracion/notificaciones` | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí |
| Configuración · Equipo | `/configuracion/equipo` | Sí | Sí | — | — | — | — | — | — | — | — | — | — |
| Configuración · Permisos | `/configuracion/permisos` | Sí | Sí | — | — | — | — | — | — | — | — | — | — |
| Configuración · Políticas | `/configuracion/politicas` | Sí | Sí | — | — | — | — | — | — | — | — | — | — |
| Configuración · Reportes programados | `/configuracion/reportes` | Sí | Sí | — | — | — | — | — | — | — | — | — | — |
| Configuración · Registro | `/configuracion/registro` | Sí | Sí | — | — | — | — | — | — | — | — | — | — |

## Proyecto

En el máximo hay 2 destinos de Resumen, 4 de Planificación, 12 de Operación, 5 de Compras, 6 de Finanzas del proyecto y 1 de Administración. `[id]` representa la obra en la URL. Las secciones reflejan la revisión fijada y sirven para rastrear el origen de cada acceso al cambiarlo de lugar. [Secciones de proyecto](https://github.com/simonbravin/bloqer-v2/blob/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/packages/services/src/project/project-workspace-nav.ts#L35)

| Acceso actual | Ruta | Prop | Adm | Fin | Tes | FinOb | Com | Dep | Ven | Lec | Jefe | Cap | VisOb |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Resumen · Resumen | `/proyectos/[id]` | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí |
| Resumen · Pendientes | `/proyectos/[id]/pendientes` | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí |
| Planificación · Presupuesto | `/proyectos/[id]/presupuestos` | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí |
| Planificación · Cronograma | `/proyectos/[id]/cronograma` | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí |
| Planificación · EDT y costos | `/proyectos/[id]/control-costos` | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí |
| Planificación · Reportes | `/proyectos/[id]/reportes` | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí |
| Operación · Libro de obra | `/proyectos/[id]/libro-obra` | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí |
| Operación · Observaciones | `/proyectos/[id]/observaciones` | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí |
| Operación · Consultas técnicas | `/proyectos/[id]/consultas-tecnicas` | Sí | Sí | Sí | — | — | — | — | — | Sí | Sí | Sí | Sí |
| Operación · Órdenes de cambio | `/proyectos/[id]/ordenes-cambio` | Sí | Sí | Sí | — | — | — | — | — | Sí | Sí | — | — |
| Operación · Contratos | `/proyectos/[id]/contratos` | Sí | Sí | Sí | Sí | Sí | — | — | Sí | Sí | Sí | — | — |
| Operación · Certificaciones | `/proyectos/[id]/certificaciones` | Sí | Sí | Sí | Sí | Sí | Sí | — | Sí | Sí | Sí | Sí | Sí |
| Operación · Materiales | `/proyectos/[id]/materiales` | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí |
| Operación · Mano de obra | `/proyectos/[id]/mano-obra` | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí |
| Operación · Equipos | `/proyectos/[id]/equipos` | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí |
| Operación · Inventario | `/proyectos/[id]/inventario` | Sí | Sí | Sí | — | — | Sí | Sí | — | Sí | Sí | Sí | — |
| Operación · Consumos | `/proyectos/[id]/consumos` | Sí | Sí | Sí | — | — | Sí | Sí | — | Sí | Sí | Sí | — |
| Operación · Documentos | `/proyectos/[id]/documentos` | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí |
| Compras · Tablero de compras | `/proyectos/[id]/compras` | Sí | Sí | Sí | — | — | Sí | Sí | — | Sí | Sí | Sí | — |
| Compras · Solicitudes de compra | `/proyectos/[id]/solicitudes-compra` | Sí | Sí | Sí | — | — | Sí | Sí | — | Sí | Sí | Sí | — |
| Compras · Órdenes de compra | `/proyectos/[id]/ordenes-compra` | Sí | Sí | Sí | — | — | Sí | Sí | — | Sí | Sí | — | — |
| Compras · Recepciones | `/proyectos/[id]/recepciones` | Sí | Sí | Sí | — | — | Sí | Sí | — | Sí | Sí | — | — |
| Compras · Subcontratos | `/proyectos/[id]/subcontratos` | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí |
| Finanzas del proyecto · Tablero de finanzas | `/proyectos/[id]/finanzas` | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí |
| Finanzas del proyecto · Flujo de caja | `/proyectos/[id]/flujo-caja` | Sí | Sí | Sí | Sí | Sí | Sí | — | Sí | Sí | Sí | — | — |
| Finanzas del proyecto · Cuentas por pagar | `/proyectos/[id]/cuentas-por-pagar` | Sí | Sí | Sí | Sí | Sí | Sí | — | — | Sí | Sí | — | — |
| Finanzas del proyecto · Cuentas por cobrar | `/proyectos/[id]/cuentas-por-cobrar` | Sí | Sí | Sí | Sí | Sí | — | — | Sí | Sí | Sí | — | — |
| Finanzas del proyecto · Facturas proveedor | `/proyectos/[id]/facturas-proveedor` | Sí | Sí | Sí | Sí | Sí | Sí | — | — | Sí | Sí | — | — |
| Finanzas del proyecto · Facturas emitidas | `/proyectos/[id]/facturas` | Sí | Sí | Sí | Sí | Sí | — | — | Sí | Sí | Sí | — | — |
| Administración · Configuración | `/proyectos/[id]/editar` | Sí | Sí | — | — | — | — | — | — | — | Sí | — | — |

Ya existen secciones con una sola opción autorizada, incluso con todos los módulos activos.

- **Administración → Configuración** para Propietario, Administrador y Jefe de obra.
- **Compras → Subcontratos** para Tesorería, Finanzas de obra, Ventas y Visor de proyecto.
- **Finanzas del proyecto → Tablero de finanzas** para Depósito, Capataz y Visor de proyecto.

## Combinaciones de dos roles

Cada celda muestra la cantidad de destinos como **empresa/obra**. Se comparó el conjunto de rutas de cada par con la unión de los conjuntos individuales en el mismo ámbito. Con todos los módulos activos y una obra accesible, los 66 pares dieron igualdad en ambas barras, 132 comparaciones en total. El punto marca los pares ya representados o las combinaciones de un rol consigo mismo. [Resolución de permisos efectivos](https://github.com/simonbravin/bloqer-v2/blob/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/packages/domain/src/permissions/matrix.ts#L218)

| Rol | Adm | Fin | Tes | FinOb | Com | Dep | Ven | Lec | Jefe | Cap | VisOb |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Prop | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 |
| Adm | · | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 |
| Fin | · | · | 23/29 | 23/29 | 23/29 | 23/29 | 23/29 | 23/29 | 23/30 | 23/29 | 23/29 |
| Tes | · | · | · | 22/21 | 23/27 | 23/27 | 22/21 | 23/29 | 23/30 | 23/26 | 22/22 |
| FinOb | · | · | · | · | 8/27 | 7/27 | 7/21 | 19/29 | 7/30 | 7/26 | 6/22 |
| Com | · | · | · | · | · | 8/24 | 8/27 | 19/29 | 8/30 | 8/25 | 8/25 |
| Dep | · | · | · | · | · | · | 8/25 | 19/29 | 7/30 | 7/22 | 7/22 |
| Ven | · | · | · | · | · | · | · | 19/29 | 8/30 | 8/24 | 7/20 |
| Lec | · | · | · | · | · | · | · | · | 19/30 | 19/29 | 19/29 |
| Jefe | · | · | · | · | · | · | · | · | · | 7/30 | 7/30 |
| Cap | · | · | · | · | · | · | · | · | · | · | 7/20 |

Solo lectura y Jefe de obra juntos reciben 19 destinos de empresa y 30 de obra. Solo lectura tiene acceso corporativo a CxC, CxP y Contabilidad, mientras que Tesorería exige un permiso adicional que ese par de roles no tiene. En modo de asignación, la obra debe pertenecer al ámbito autorizado y el usuario debe tener una membresía de proyecto o acceso global. En los presets actuales, Propietario y Administrador alcanzan ese permiso global. El equipo que recibe avisos de la obra cumple otra función. [Roles de finanzas corporativas](https://github.com/simonbravin/bloqer-v2/blob/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/packages/domain/src/permissions/roles.ts#L18) · [Acceso global](https://github.com/simonbravin/bloqer-v2/blob/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/packages/services/src/security/access.ts#L75) · [Comprobación de membresía](https://github.com/simonbravin/bloqer-v2/blob/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/packages/services/src/security/access.ts#L230) · [Equipo de avisos y acceso](https://github.com/simonbravin/bloqer-v2/blob/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/docs/bloqer2.0/02-modules/PROJECTS.md#L19)

## Comprobaciones con módulos deshabilitados

Se ejecutaron 25 configuraciones adicionales con Propietario, una obra accesible y los módulos indicados en cada fila deshabilitados. Cada fila se compara con 30 destinos en su ámbito. **—** en la última columna significa que el conjunto de rutas coincide con el de referencia. Las cifras miden los enlaces devueltos por los constructores. [Resolución de módulos](https://github.com/simonbravin/bloqer-v2/blob/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/packages/services/src/tenant-modules/tenant-module-gate.ts#L7)

### Empresa

| Módulos deshabilitados | Destinos visibles | Accesos que se ocultan |
| --- | --- | --- |
| `AP` | 27 | Facturas y gastos, Cuentas por pagar, Imputación GG |
| `AR` | 28 | Comprobantes de venta, Cuentas por cobrar |
| `TREASURY` | 26 | Resumen, Cuentas, Flujo de caja, Conciliación |
| `ACCOUNTING` | 25 | Resumen, Plan de cuentas, Asientos, Cierres, Reglas |
| `BANK_ACCOUNTS` | 29 | Cuentas |
| `BANK_RECONCILIATION` | 29 | Conciliación |
| `PERIOD_CLOSE` | 29 | Cierres |
| `AUDIT` | 29 | Registro |
| `TENANT_SETTINGS` | 30 | — |
| `USERS_PERMISSIONS` | 30 | — |
| `TENANT_SETTINGS` y `USERS_PERMISSIONS` | 26 | General, Equipo, Permisos, Políticas |

Configuración General, Equipo, Permisos y Políticas admiten dos permisos de consulta alternativos. Desactivar ambas ramas quita esos cuatro accesos. Los controles de Tesorería y Contabilidad comprueban primero su módulo principal y después los requisitos de cada destino. [Consulta de configuración](https://github.com/simonbravin/bloqer-v2/blob/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/apps/web/lib/configuracion-subnav.ts#L12) · [Condiciones del menú de empresa](https://github.com/simonbravin/bloqer-v2/blob/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/apps/web/lib/global-workspace-nav.ts#L145)

### Proyecto

| Módulos deshabilitados | Destinos visibles | Accesos que se ocultan |
| --- | --- | --- |
| `PROJECTS` | 20 | Resumen, EDT y costos, Reportes, Materiales, Mano de obra, Equipos, Documentos, Tablero de finanzas, Flujo de caja, Configuración |
| `BUDGETS` | 24 | Presupuesto, EDT y costos, Reportes, Materiales, Mano de obra, Equipos |
| `SCHEDULE` | 29 | Cronograma |
| `JOBSITE_LOG` | 28 | Libro de obra, Observaciones |
| `RFIS` | 29 | Consultas técnicas |
| `CHANGE_ORDERS` | 29 | Órdenes de cambio |
| `CONTRACTS` | 29 | Contratos |
| `CERTIFICATIONS` | 29 | Certificaciones |
| `PROCUREMENT` | 26 | Tablero de compras, Solicitudes de compra, Órdenes de compra, Recepciones |
| `SUBCONTRACTS` | 29 | Subcontratos |
| `INVENTORY` | 28 | Inventario, Consumos |
| `AP` | 28 | Cuentas por pagar, Facturas proveedor |
| `AR` | 28 | Cuentas por cobrar, Facturas emitidas |
| `TREASURY` | 30 | — |

En obra, al apagar Compras queda Subcontratos si está habilitado su propio módulo. Desactivar Subcontratos conserva el circuito de compras. Desactivar Presupuestos deja Cronograma dentro de Planificación. Desactivar Proyectos puede dejar módulos operativos alcanzables en el constructor, entre ellos los autorizados por AP o AR. La apertura efectiva del espacio exige el control de acceso al proyecto. [Guardas de navegación de obra](https://github.com/simonbravin/bloqer-v2/blob/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/packages/services/src/project/project-workspace-nav.ts#L45) · [Comprobaciones del acceso al espacio de obra](https://github.com/simonbravin/bloqer-v2/blob/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/packages/services/src/security/project-access-isolation.test.ts)

## Comparación al implementar

1. Para cada rol y combinación, comparar por separado los conjuntos de **ámbito y ruta de destino**. Sumar los accesos de barra, las pestañas y los enlaces contextuales acordados. Si un enlace cambia de lugar o de etiqueta debe seguir llevando a la misma ruta autorizada dentro de la misma empresa y obra. Verificar también que las rutas ausentes para ese caso sigan excluidas. Un total idéntico por sí solo no detecta que se perdió una ruta y se agregó otra.
2. Con cero hijas autorizadas, ocultar el grupo. Con una, abrir directamente esa hija. Si un tablero es opcional, entrar por la primera hija autorizada cuando ese tablero no esté disponible. Probar Subcontratos al apagar Compras, y Cronograma al apagar Presupuestos. Conservar los requisitos de los módulos principales que sí controlan toda la sección, como Tesorería y Contabilidad corporativas.
3. Recorrer **Pagos** en `/proyectos/[id]/pagos` y **Cobranzas** en `/proyectos/[id]/cobranzas` desde las pantallas financieras. Hoy sus rutas activan Facturas proveedor y Facturas emitidas, respectivamente, y quedan fuera de las 30 hojas del proyecto. En empresa **Mi perfil** ya es una de las 30 rutas y también tiene acceso desde el menú del usuario. Si pasa al avatar, contarla una sola vez y comprobar que todos los roles puedan llegar a ella. Verificar por separado las preferencias de notificaciones y la bandeja de la campana. [Rutas activas en obra](https://github.com/simonbravin/bloqer-v2/blob/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/packages/services/src/project/project-workspace-nav.ts#L126) · [Menú del usuario](https://github.com/simonbravin/bloqer-v2/blob/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/apps/web/components/layout/header.tsx#L97)
4. Probar una obra asignada y otra sin asignación en `MEMBERSHIP_SCOPED`, una obra de otra empresa y el caso global autorizado. Verificar acceso directo por URL, modos de solo lectura, entradas de Field y retorno al proyecto al pasar a un detalle. En el piloto confirmar por separado la primera elección del operador, la tarea completada y el ámbito visible.

## Reproducción y alcance de la evidencia

Se leyeron desde GitHub por SHA la matriz de permisos, los roles, los dos constructores y sus dependencias puras. Se transpilaron en memoria con TypeScript 5.9.3 y se llamaron `buildGlobalNavSections(roles, gate.isEnabled)` y `buildProjectWorkspaceNavSections(id, gate, roles)` con el mismo conjunto de roles y la misma configuración en ambos ámbitos. Para repetir el cotejo, usar `createTenantModuleGate(new Map())` como referencia, introducir las claves en `false` para los casos de módulos y comparar los `href` únicos de cada conjunto. Las cifras corresponden a 12 roles individuales por ámbito, 66 pares por ámbito y las 25 configuraciones de las tablas anteriores.

Esta comprobación cubre la navegación declarada por la versión fijada. La comprobación visual, la autorización efectiva de lecturas y mutaciones con datos reales, el despliegue y la aceptación de operadores requieren evidencia propia en la implementación. Las suites de regresión existentes se identificaron para esa etapa. [Navegación de proyecto](https://github.com/simonbravin/bloqer-v2/blob/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/packages/services/src/project/project-workspace-nav.test.ts) · [Navegación de empresa](https://github.com/simonbravin/bloqer-v2/blob/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/apps/web/lib/shell-navigation.test.ts) · [Roles corporativos D-056](https://github.com/simonbravin/bloqer-v2/blob/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/packages/domain/src/permissions/matrix-d056.test.ts) · [Asignación D-111](https://github.com/simonbravin/bloqer-v2/blob/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/packages/services/src/project/project-membership.d111.test.ts) · [Acciones de Field](https://github.com/simonbravin/bloqer-v2/blob/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/apps/web/lib/field-nav.test.ts) · [Acceso por proyecto en navegador](https://github.com/simonbravin/bloqer-v2/blob/fb0a5cbd2d4559f2571cbdec4c8addb991db9591/apps/web/e2e/d111-project-access.spec.ts)
