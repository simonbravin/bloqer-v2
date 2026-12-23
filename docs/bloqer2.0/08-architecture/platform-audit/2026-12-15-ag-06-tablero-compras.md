# Tablero de Compras · Revisión previa a publicación · 15/12/2026

**Estado al cierre.** Los seis hallazgos se corrigieron en local. Pasaron 757 pruebas, incluidas 155 de integración SQL. Quedan pendientes el recorrido visual autenticado y la publicación. [Ver resultados y límites](#9-corrección-y-verificación-local).

## 1. Encargo y base

Codex revisó el cambio local de AG-06 en `main` sobre `1995294ac2b8e3f898f1dc55257264cc6d417baa`. Diagnóstico de los nueve archivos modificados y cuatro nuevos del tablero según `git diff HEAD` y `git ls-files --others --exclude-standard`. Se comparó el comportamiento anterior con `git show HEAD:<ruta>`. Sin despliegue.

## 2. Fuentes y alcance

[Compras y recepciones](../../02-modules/PURCHASE_ORDERS_AND_RECEIPTS.md), [alcance por empresa](../TENANT_COMPANY_SCOPING.md), [decisiones D-020, D-050, D-092 y D-155](../../00-product/DECISION_LOG.md) y [antecedente de diciembre](./2026-12-15-ag-06-flujos-obra-lebane.md). Las rutas de código se indican desde la raíz. Los servicios de Compras están en `packages/services/src/procurement/`.

## 3. Recorrido comprobado

- `/proyectos/[id]/compras` toma la organización, empresa y roles de la sesión. `requireProjectAccess` valida organización, empresa y acceso a la obra. La URL selecciona vista y página. Las consultas controlan los módulos y permisos en servidor.
- [Filtros del tablero](../../../../packages/services/src/procurement/procurement-hub-filters.ts#L5) comparte criterios entre los ocho indicadores y sus listas. Con empresa asignada se filtra por las tres dimensiones. «Sin cotización» es parte de «Enviadas». «Por recibir» excluye cierres vigentes y órdenes recibidas. Los documentos se abren por ID.
- [Seguimiento](../../../../packages/services/src/procurement/project-procurement-follow-up.service.ts#L41) separa recepción de facturación. El resumen valida correspondencia entre OC, factura, proveedor, moneda y cuenta por pagar. Las acciones de solicitudes, OC, recepción y facturas revalidan [la ruta de Compras](../../../../apps/web/lib/revalidate-project-paths.ts#L23).

## 4. Hallazgos del diagnóstico inicial

Los comportamientos y números de línea de esta tabla corresponden al corte anterior a las correcciones.

| ID y prioridad | Caso y evidencia | Corrección propuesta |
|---|---|---|
| GA-AG-06-040 · P1 | **Nueva OC directa.** Usuario global, dos empresas activas, obra y partida compartidas. Si la política y los datos permiten el alta, [resolveCompanyId](../../../../packages/services/src/procurement/purchase-order.service.ts#L261) toma la primera empresa por fecha de creación. [createPurchaseOrder](../../../../packages/services/src/procurement/purchase-order.service.ts#L694) usa esa empresa para política, número y persistencia. Es previo al cambio y contraría D-092. El antecedente GA-AG-06-005 trató la numeración concurrente. | Rechazar el alta ambigua en servidor antes de numerar, como hace [la solicitud](../../../../packages/services/src/procurement/purchase-request.service.ts#L111). Avisar al abrir el formulario. |
| GA-AG-06-041 · P2 | **Consolidado sin identificar.** Una membresía global puede ver ambas sociedades en una obra compartida. El número es único por empresa (`schema.prisma` 2556 y 2753). Dos OC-001 del mismo proveedor se ven iguales. Afecta el seguimiento previo y [las nuevas filas](../../../../apps/web/features/procurement/components/procurement-dashboard.tsx#L96). | Identificar el consolidado y mostrar la razón social en cada documento. Conservar el alcance autorizado. |
| [GA-AG-06-037](./2026-12-15-ag-06-flujos-obra-lebane.md#5-hallazgos-para-reproducir-en-bloqer) · P1 | **Jefe de obra.** Con solo `PROJECT_MANAGER`, «Ver todas» en órdenes y «Nueva OC» pasan por `ordenes-compra/page.tsx` 81–118. El selector usa [listAllContacts](../../../../packages/services/src/contact/contact.service.ts#L246), que exige Directorio. Persiste el desvío al inicio. | Separar la consulta del listado de la carga de opciones. Limitar el selector a los proveedores permitidos. |
| GA-AG-06-042 · P2 | **Depósito.** Con solo `WAREHOUSE` y AP habilitado, el resumen admite Compras. [Abrir borrador](../../../../apps/web/features/procurement/components/procurement-follow-up.tsx#L48) dirige a una [factura que exige acceso a AP](../../../../packages/services/src/ap/supplier-invoice.service.ts#L417) y termina en 404. El enlace previo pasa a ser principal si hay un único borrador. | Ofrecer el enlace de factura solo con permiso de lectura de AP. Mantener la consulta autorizada de la OC. |
| GA-AG-06-043 · P2 | **Cobertura por importe.** Con factura emitida por el total y líneas sin vínculo, [el resumen](../../../../packages/services/src/ap/supplier-invoice-from-po.service.ts#L370) admite cobertura monetaria. La nueva etiqueta verde «Cubierta» convive con el aviso de que no se pueden verificar cantidades. | Mostrar «Importe cubierto · Revisar cantidades» cuando corresponda. Mantener los cálculos actuales. |
| GA-AG-06-044 · P2 | **Recepciones en 14 días.** La [consulta previa](../../../../packages/services/src/procurement/project-procurement-hub.service.ts#L127) solo tiene límite inferior. Una recepción confirmada con fecha de mañana también cuenta. | Acotar el intervalo hasta hoy y probar los límites con fechas de calendario. |

**Pendiente de probar bajo concurrencia.** En `project-procurement-hub.service.ts` 116–134 el conteo y las filas se leen por separado. Una edición simultánea podría desalinearlos transitoriamente. No se reprodujo.

## 5. Cambios del diagnóstico inicial

Solo este informe y el registro de auditoría. Sin cambios de aplicación, ERD, datos, guía, ayuda ni IA por este diagnóstico.

## 6. Verificación del diagnóstico inicial

- **131 aprobadas** en `apps/web` con `features/procurement/**/*.test.ts` y `lib/project-shell-context.test.ts`.
- **118 aprobadas** en `packages/services/src` con `procurement/{procurement-search,procurement-order-scope,procurement-access,assert-company-project-scope,purchase-order-closure-calc}`, `security/project-access-isolation`, `membership/membership-session` y `ap/supplier-invoice-from-po-pure`, todos con sufijo `.test.ts`.
- Cero fallidas y cero omitidas en esas suites. TypeScript sin emisión en web y servicios y `git diff --check` aprobados. Se usaron pruebas locales con dependencias simuladas. Sin integración SQL, sesión autenticada, CI ni verificación de producción en esta corrida. La vista previa anterior usa datos de ejemplo.

## 7. Revisión independiente inicial

Tres revisiones de solo lectura cubrieron datos y permisos, contratos y destinos, y presentación. Codex contrastó los hallazgos con el código y ejecutó las pruebas. No se evaluaron pagos, exportaciones ni rendimiento bajo carga.

## 8. Criterio de salida acordado para la revisión

En un entorno aislado, usar dos empresas de una organización con OC del mismo número y proveedor en una obra compartida. Contrastar cuentas de A, de B y global, y una cuenta ajena a la obra. Verificar conteo, fila, destino y vuelta al tablero. Comprobar que un alta ambigua no cree documentos ni consuma numeración. Repetir los casos de Jefe de obra, Depósito, factura sin vínculos y fechas límite antes de publicar.

## 9. Corrección y verificación local

Segundo corte del 15/12/2026 sobre `main 1995294a` y los cambios locales, incluidos los archivos nuevos. Sin cambios al ERD, migraciones nuevas, datos de clientes ni despliegue.

| Hallazgo | Cambio y evidencia |
|---|---|
| GA-AG-06-040 | La OC directa toma la empresa de la sesión o de la obra autorizada. Si ambas faltan, el servidor la rechaza antes de aplicar la política o numerar y la interfaz avisa al usuario. Se vuelve a validar al bloquear la obra y la empresa. [Pruebas de asignación y numeración](../../../../packages/services/src/procurement/purchase-order-company.test.ts). |
| GA-AG-06-041 | [Alcance de documentos](../../../../packages/services/src/procurement/procurement-company.ts) por organización, obra y empresa en indicadores, seguimiento y listados. Los accesos globales a obras compartidas ven el consolidado identificado y la razón social o nombre junto a los documentos, incluso en fichas. [Pruebas SQL del tablero](../../../../packages/services/src/procurement/procurement-platform-audit.live.test.ts). |
| GA-AG-06-037 | El listado de OC carga separado de las opciones de alta. El [selector de proveedores](../../../../packages/services/src/procurement/procurement-supplier-options.service.ts) comprueba módulos, permiso de edición, obra y organización. Jefe de obra puede consultar los datos mínimos de proveedores activos al crear, editar o cotizar sin acceso general al Directorio. [Regresión web](../../../../apps/web/features/procurement/lib/purchase-order-entry.test.ts). |
| GA-AG-06-042 | [Resumen de facturación](../../../../packages/services/src/ap/supplier-invoice-from-po.service.ts) y seguimiento ocultan el ID y enlace al borrador sin acceso a facturas. Depósito conserva la consulta de la OC. Probado con Depósito y Jefe de obra en SQL y con vistas web. |
| GA-AG-06-043 | [Seguimiento de OC](../../../../apps/web/features/procurement/components/procurement-follow-up.tsx) muestra «Importe cubierto · Revisar cantidades» ante facturas emitidas con líneas sin vínculo cuando cubren el importe recibido. Se conservan las fórmulas. [Regresión de presentación](../../../../apps/web/features/procurement/lib/procurement-read-views.test.ts). |
| GA-AG-06-044 | El [tablero](../../../../packages/services/src/procurement/project-procurement-hub.service.ts) incluye hoy y las 13 fechas anteriores del calendario argentino. Se probaron los días −14, −13, 0 y +1 y una recepción de otra empresa. |

Se actualizaron la [Guía Operativa, sección 9](../../GUIA_OPERATIVA_BLOQER_V2.md), la [ayuda de Compras](../../../../apps/web/features/help/lib/articles/planning-procurement.ts) y el índice de Bloqer AI. Regeneración y verificación de 803 fragmentos aprobadas.

### Pruebas de aislamiento

- En una obra compartida, dos empresas del mismo grupo usaron el mismo proveedor y 11 pares de OC con idéntica numeración. Se agregó una OC a otra obra. Se compararon los identificadores de todas las páginas y el indicador. A vio sus 11, B sus 11 y el usuario global las 22, sin documentos de otra obra, repetidos ni faltantes.
- Con solicitudes y órdenes del mismo número, se comprobaron filas, etiquetas, recepciones e importes facturados por empresa. El acceso directo a la solicitud, orden o recepción de la otra empresa fue rechazado, al igual que el acceso al tablero desde otra organización o sin acceso a la obra.
- El alta directa ambigua devolvió conflicto con cero OC guardadas en SQL. La prueba de servicio confirmó que el rechazo precede a la numeración y que si cambia la empresa de la obra o queda inactiva se cancela el alta.

### Ejecución y límites

Resultados finales de `node --test` con cargador de TypeScript, 757 aprobadas, cero fallidas y cero omitidas. El conteo excluye las repeticiones y el diagnóstico inicial.

| Entorno local | Aprobadas | Selección |
|---|---:|---|
| Web | 207 | `features/{procurement,ap}/**/*.test.ts`, `features/help/lib/*.test.ts`, `lib/project-shell-context.test.ts`. |
| Servicios | 395 | Pruebas sin SQL de Compras y pruebas de aislamiento de proyectos, sesión, facturación desde OC y exportación de listados operativos. |
| PostgreSQL 16 descartable | 155 | Ejecución en serie de `procurement-platform-audit`, `procurement-orders-audit`, `purchase-requests-audit`, `purchase-order-closure` y `operational-reports-audit` con sufijo `.live.test.ts`, migraciones existentes y datos sintéticos. |

En una corrida previa, dos pruebas de archivos se detuvieron por la protección contra credenciales de almacenamiento. Se vaciaron esas variables solo en el proceso de prueba y se repitieron las cinco suites con almacenamiento simulado. Se detuvo y retiró la instancia temporal al finalizar. TypeScript sin emisión en web y servicios, lint de los archivos de código afectados y `git diff --check` aprobados.

La revisión independiente del cambio completo repitió 38 pruebas web y 19 de servicios con resultado favorable. Sin bloqueos nuevos en estos seis puntos. Queda por verificar en una sesión autenticada la navegación de ida y vuelta entre indicadores, listados y fichas en escritorio y celular. La vista estática de ejemplo anterior no acredita ese recorrido. Tampoco se ejecutaron CI, pruebas de edición simultánea de indicadores y filas ni verificación en producción.
