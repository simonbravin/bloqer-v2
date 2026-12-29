# Registro maestro de auditoría de plataforma

Este registro permite retomar la auditoría global de Bloqer o revisar un área después de un cambio. El alcance y las dependencias están en el [plan de auditoría](../PLATFORM_AUDIT_PLAN.md); la ejecución y los criterios de cierre, en el [procedimiento](../PLATFORM_AUDIT_RUNBOOK.md). Cada corrida debe usar la [plantilla de informe](./REPORT_TEMPLATE.md).

## Estado vigente al 05/11/2026

**AG-00 a AG-13 publicadas.** [Publicación AG-13](./2026-11-05-ag-13-publication.md), PR #11 y Production `f3b76b37`. [AG-14 cerrada localmente](./2026-11-05-ag-14-cross-regression.md). La revisión integral de UX/UI queda pendiente.

## AG-08 · Certificaciones y cobros del 28/12/2026

[Auditoría previa al commit de certificaciones](./2026-12-28-ag-08-certificaciones.md) sobre `b4f6eb1f`. Se corrigieron diez defectos en la carga de porcentajes, el trabajo con borradores, la facturación y los reportes. Pasaron 352 pruebas locales, 81 de ellas con PostgreSQL descartable. Verificación visual local en escritorio y móvil emulado. Publicación pendiente al corte del informe.

## Identidad · gestión de acceso del 23/12/2026

[Revisión previa al commit de Gestión de acceso](./2026-12-23-ag-01-gestion-acceso.md) sobre `236b1d56`. Incluye correo, restablecimiento, ingreso y acciones de auditoría. Seis correcciones medias y cuatro leves. Pasaron 1.074 pruebas locales. Sin publicación.

## Integración de Compras, Finanzas y WhatsApp del 22/12/2026

[Revisión de los 538 archivos pendientes](./2026-12-22-integracion-compras-facturas.md) sobre `41bef9ff`. Incluye las pruebas de reintentos y selección en Ingreso documental, renglones de solicitudes, anticipos y recuperación en el chat. En PostgreSQL descartable se aplicaron las 90 migraciones y la comparación con Prisma quedó sin diferencias.

## Identidad · cambio de cuenta del 22/12/2026

[Ingreso con Google, salida y pestañas abiertas](./2026-12-22-ag-01-cambio-de-cuenta.md). GA-AG-01-022 a 027 corregidos sobre `1995294a`. Pasaron 64 pruebas locales. Integrado en `0013fad7` y publicado con la prueba del menú de campo en `4c368d9c`. El operador confirmó el cambio de cuenta en el portal. El aviso visual se publicó en `41bef9ff`.

## Compras e IA · revisión local del 19/12/2026

[Revisión previa al commit](./2026-12-19-ag-06-revision-previa-commit.md) sobre `main 1995294a` y el árbol local. Se corrigieron seis hallazgos críticos, cinco medios y uno leve en autorizaciones durante esperas, reintentos, avisos, chat, WhatsApp e interfaz. Pasaron 4.486 pruebas locales y 206 evaluaciones estructurales de IA por separado. Sin cambios nuevos en el ERD ni publicación.

## Compras e IA · revalidación local del 17/12/2026

[Punto 4 y verificación previa a publicar](./2026-12-17-ag-06-revalidacion-compras-ia.md) sobre `main 1995294a` y los cambios locales. Se resolvió Q-106 con el detalle comercial de los pagos, se repitieron los escenarios T20–T39 y se cubrieron los reintentos de notas y las revocaciones durante la anulación de pagos, las cotizaciones y las órdenes (T40–T42). Pasaron 4.468 pruebas locales, incluidas 781 de integración SQL y ocho recorridos en Chrome, más 206 evaluaciones estructurales de IA por separado. Queda la aceptación en un teléfono físico y la verificación de las migraciones ya aprobadas en el destino antes de publicar. Sin cambios de ERD, migraciones, commit, push ni despliegue.

## Compras e IA · consistencia operativa del 17/12/2026

[Cierre local del punto 3](./2026-12-17-ag-06-consistencia-operativa.md) sobre `main 1995294a` y los cambios previos. Se corrigieron las reservas y su liberación, la revisión de ofertas al adjudicar, las exportaciones, los enlaces del asistente, la limpieza de WhatsApp y los filtros móviles de cuentas por pagar (T23, T24, T25, T34, T36 y T37). Pasaron 4.430 pruebas locales, incluidas 767 de integración SQL y dos recorridos en Chrome, más 206 evaluaciones estructurales de IA por separado. Sin cambios de ERD, migraciones ni publicación. Sigue la revisión previa a publicación con dos sesiones y teléfono físico.

## Compras e IA · reintentos y saldo revisado del 17/12/2026

[Cierre local del punto 2](./2026-12-17-ag-06-reintentos-y-saldo-revisado.md) sobre `main 1995294a` y los cambios previos. T26, T27, T30 y T39 cubren anticipos y devoluciones, ingreso documental, recuperación de respuestas perdidas y cambios en el saldo al pagar. Pasaron 4.378 pruebas locales, incluidas 733 de integración SQL, más 206 evaluaciones estructurales de IA por separado. Sin cambios de ERD, migraciones ni publicación. Sigue consistencia operativa y luego la revisión de salida.

## Compras e IA · permisos durante una operación del 17/12/2026

[Cierre local del punto 1](./2026-12-17-ag-06-accesos-durante-operaciones.md) en `main 1995294a` y el árbol local. Se corrigieron T20, T21, T22, T28, T29, T31, T33, T35 y T38. Pasaron 4.309 casos locales, incluidos 682 de integración SQL y dos de cambio entre cuentas en Chrome, más 206 evaluaciones estructurales de IA por separado. El piloto de 3178 carece de la tabla de recepción privada de WhatsApp. Se probó la app compilada en 3187 contra la base aislada con el esquema existente. Sin cambios de ERD, migración ni publicación. Siguen caja y reintentos, consistencia operativa y revalidación.

## Compras e IA · auditoría integral final del 17/12/2026

[Diagnóstico del punto 5](./2026-12-17-ag-06-auditoria-final-compras-ia.md) y [pruebas reproducibles](./2026-12-17-ag-06-auditoria-final-compras-ia-pruebas.md) sobre `main 1995294a` y el rediseño local. Pasaron 4.271 de 4.272 pruebas existentes, incluidas las 663 de integración SQL. Falló la simulación del filtro de Materiales. Los casos adicionales T20 a T39 detectaron operaciones tras cambios de permisos, reintentos que duplican movimientos, desajustes de importes, archivos, avisos y reportes. El cruce de archivo idéntico entre web y WhatsApp pasó las regresiones. Mantener en local hasta corregir y repetir los casos abiertos. Sin cambios de producto, ERD ni publicación.

## Compras e IA · experiencia móvil y recuperación del 17/12/2026

[Corrección y verificación del punto 4](./2026-12-17-ag-06-compras-movil-y-recuperacion.md) sobre `main 1995294a` y el árbol local. Se simplificaron las acciones del tablero, los accesos según permisos, la cantidad sugerida y la elección entre varios borradores. Se probó recuperar el original cifrado al reabrir el navegador con señal. Pasaron 3.008 casos locales, incluidos 356 de SQL y seis de navegador con pantallas emuladas. Sin cambios al ERD ni publicación. Siguen la auditoría integral y la validación en teléfonos físicos.

## Compras e IA · saldos, facturas consolidadas, exportaciones y stock del 17/12/2026

[Corrección y verificación del punto 3](./2026-12-17-ag-06-saldos-exportaciones-stock.md) en `main 1995294a` y el árbol local. La ficha, el tablero, Pendientes, Campo y el asistente distinguen cantidades e importes por OC. Las descargas identifican empresas con códigos repetidos. Se verificó el cambio de insumo hasta la recepción y reversión del stock. Pasaron 3.346 pruebas locales, incluidas 590 de integración SQL. Sin cambios al ERD ni publicación. Quedan la revisión de UX/UI, la prueba en teléfono físico y la auditoría final.

## Compras e IA · reintentos y recuperación del 17/12/2026

[Corrección y verificación del punto 2](./2026-12-17-ag-06-reintentos-y-recuperacion.md) sobre `main 1995294a` y el trabajo local. Se verificaron la recuperación de solicitudes, órdenes, facturas y pagos, el control de archivos idénticos entre web y WhatsApp y la eliminación de copias temporales tras una interrupción. Pasaron 3.264 pruebas, incluidas 579 de integración SQL con PostgreSQL descartable. Sin cambios de ERD en esta entrega ni publicación. Quedan la consistencia de pendientes, exportaciones y stock, la prueba en dispositivo físico y la nueva auditoría.

## Compras e IA · permisos y aprobaciones del 16/12/2026

[Corrección y revalidación del punto 1](./2026-12-16-ag-06-permisos-y-aprobaciones.md) sobre `main 1995294a` y los cambios locales. Se verificaron los seis hallazgos de autorización y confirmación del diagnóstico, la privacidad del aviso personal de WhatsApp y la consulta de Campo por obra. Pasaron 3.217 pruebas locales, incluidas 558 de integración en PostgreSQL descartable y una comprobación del esquema local. Sin cambios al ERD en esta entrega, validación visual nueva ni publicación. El siguiente cierre es reintentos y recuperación de archivos.

## Compras e IA · auditoría integral del 16/12/2026

[Diagnóstico local y orden de corrección](./2026-12-16-ag-06-compras-ia.md) sobre `main 1995294a` y el rediseño en curso. Pasaron 3.124 pruebas existentes. Las [19 comprobaciones adicionales](./2026-12-16-ag-06-compras-ia-pruebas.md) reprodujeron diferencias en permisos, versiones, reintentos, archivos y lecturas de empresa y obra. El primer cierre pendiente abarca la autorización de pagos y órdenes, la privacidad de ofertas y la vigencia de permisos y políticas al guardar. Se identificaron además regresiones en Editar OC y Nueva solicitud. Sin correcciones de producto, publicación ni verificación visual nueva.

## Facturas desde el chat web · 16/12/2026

[Auditoría local del paso 2](./2026-12-16-ag-09-chat-facturas.md) en `main 1995294a`. Corregidos GA-AG-09-051 a 053 y GA-AG-13-011, con ampliación de GA-AG-09-047. Se verificaron las revocaciones de permisos durante una operación, el alcance de empresa y obra y la recuperación de la misma confirmación. Pasaron 340 pruebas locales, incluidas 97 en PostgreSQL descartable. Pendientes la prueba en teléfono y la auditoría integral. Sin publicación.

## Auditoría de Compras y selección del proveedor · 16/12/2026

[Recorrido desde la solicitud hasta la cuenta corriente y el pago](./2026-12-16-ag-06-circuito-compras.md) en `main 1995294a` con los cambios locales. Se corrigieron GA-AG-06-069 a 073 y GA-AG-09-048 a 050, y se ampliaron las protecciones de GA-AG-06-055 y GA-AG-09-044/047. Pasaron 2.172 pruebas, incluidas 437 en PostgreSQL descartable. Se revisó en Codex con datos de prueba y lectura simulada. GA-AG-06-039 se alineó con D-155 en documentación y búsqueda local, pendiente de contraste con operador. [GA-AG-06-074 y 075 se implementaron y verificaron en una segunda entrega local](./2026-12-16-ag-06-circuito-compras.md#9-cierre-de-los-ajustes-de-experiencia-de-uso--16122026). Sin publicación.

## Lectura real y recuperación de facturas · 16/12/2026

[Lectura de dos comprobantes sintéticos y copia cifrada por dispositivo](./2026-12-16-ag-09-recuperacion-facturas.md) en `main 1995294a` y el árbol local. GA-AG-09-045 a 047 corregidos. Pasaron 514 pruebas locales y una evaluación externa de dos muestras autorizadas. En Codex se recuperaron los archivos al cerrar la pestaña y abrir una nueva. Queda la verificación en teléfono físico con almacenamiento de prueba. Sin publicación.

## Factura desde PDF o foto · 16/12/2026

[Captura sin señal, lectura, revisión y confirmación](./2026-12-16-ag-09-factura-asistida.md) en `main 1995294a` y el árbol de trabajo. GA-AG-09-040 a 044 corregidos localmente. Pasaron 1.213 pruebas, incluidas 41 sobre PostgreSQL descartable. El navegador de Codex mostró la revisión con una imagen de ejemplo y desconexión simulada. Quedan pendientes el teléfono físico y la integración con el lector y el almacenamiento externos. Sin publicación.

## Cuenta corriente del proveedor · 16/12/2026

[Consulta, anticipos y verificación local](./2026-12-16-ag-09-cuenta-proveedor.md) sobre `main 1995294a` y el árbol de trabajo. Se corrigieron GA-AG-09-035 a 039 y se revalidó la corrección de GA-AG-12-013. Pasaron 1.260 pruebas locales, incluidas 105 en PostgreSQL descartable. En Codex se verificaron búsquedas, pendientes, historial, la vuelta al comprobante y la apertura de Pagar sin confirmar pagos. Sin publicación.

## Recepciones de compra · 15/12/2026

[Entrega parcial, ingreso a stock y verificación local](./2026-12-15-ag-06-recepciones.md) sobre `main 1995294a` y el árbol de trabajo. GA-AG-06-062 a 068 corregidos. Pasaron 826 pruebas locales, incluidas 193 sobre PostgreSQL descartable. En Codex se verificaron el borrador, la entrega parcial, el saldo completo y las vistas móvil y de escritorio con datos ficticios. Sin publicación.

## Solicitudes de compra, cotizaciones y adjudicación · 15/12/2026

[Simplificación y verificación local](./2026-12-15-ag-06-solicitudes-cotizaciones.md) sobre `main 1995294a` y el árbol de trabajo. GA-AG-06-055 a 061 corregidos. Pasaron 776 pruebas, incluidas 171 en PostgreSQL descartable. En el navegador de Codex se verificaron dos solicitudes ficticias, la comparación y la generación de dos OC en borrador. Sin publicación.

## Nueva orden de compra · 15/12/2026

[Corrección de Nueva OC y verificación local](./2026-12-15-ag-06-nueva-oc.md#9-corrección-y-verificación-local) sobre `main 1995294a` y el árbol de trabajo. GA-AG-06-038 y 047 a 054 corregidos. Pasaron 1.223 pruebas, incluidas 229 con PostgreSQL descartable. Se comprobó el aislamiento del producto en la lectura y escritura, el saldo por partida y el paso a solicitud. Navegador con datos ficticios. Pendientes el recorrido autenticado y la publicación.

## Nueva factura de obra y Compras · 15/12/2026

[Corrección y verificación local de una o varias OC](./2026-12-15-ag-09-nueva-factura.md#5-correcciones-y-verificación-local) sobre `main 1995294a` y cambios locales. GA-AG-09-001 en el alcance de proveedores, GA-AG-09-031 a 034 y GA-AG-06-045 a 046 corregidos. Pasaron 1.037 pruebas, incluidas 143 con SQL descartable. Formulario verificado en Codex con datos ficticios. Pendientes el recorrido autenticado y la publicación.

## Tablero de Compras · 15/12/2026

[Corrección y verificación local](./2026-12-15-ag-06-tablero-compras.md#9-corrección-y-verificación-local) sobre `main 1995294a` y el cambio local. GA-AG-06-037 y GA-AG-06-040 a 044 corregidos. Se aprobaron 757 pruebas, incluidas 155 sobre PostgreSQL descartable. Cada empresa vio sus 11 órdenes y el consolidado las 22 con numeración repetida entre empresas. Quedan pendientes la revisión visual autenticada y la publicación.

## Recorridos de obra y referencia de Lebane · 15/12/2026

[Auditoría de Compras, proveedores, certificación y caja](./2026-12-15-ag-06-flujos-obra-lebane.md) por Codex sobre `main c34a9b71`. El diagnóstico de AG-06 y AG-12 incluyó 65 pruebas locales. [GA-AG-12-012 corregido y verificado localmente](./2026-12-15-ag-06-flujos-obra-lebane.md#8-corrección-local-de-ga-ag-12-012) en una segunda etapa con 75 casos locales y 6 de integración sobre SQL descartable. Sin publicación ni verificación visual. GA-AG-06-037 se corrigió después en el tablero. [GA-AG-06-038 se corrigió en Nueva OC](./2026-12-15-ag-06-nueva-oc.md#9-corrección-y-verificación-local). GA-AG-06-039 y GA-AG-12-013 siguen abiertos.

## Seguimiento técnico · 11/12/2026

La [segunda revisión de navegación](./2026-12-11-seguimiento-tecnico.md) registra NAV-37 a NAV-46. Se corrigieron tres hallazgos críticos, cinco medios y dos leves en consultas técnicas, órdenes de cambio, adjuntos y preparación de adendas. Los cambios son locales.

## Accesos y operaciones entre obras · 11/12/2026

La [revisión de navegación multiobra](./2026-12-11-navegacion-multiobra.md) registra NAV-20 a NAV-36. Se corrigieron localmente cuatro hallazgos críticos, diez medios y tres leves. Incluye el aislamiento de caja por rol, el alta de obra, los anticipos y la selección de deuda al cobrar.

## Navegación entre empresa y obra · 04/12/2026

La [auditoría de navegación multiobra](./2026-12-04-navegacion-multiobra.md) registra las correcciones de permisos, reportes, selector de obras, Campo y ayuda sobre la revisión local `5f225f10`.

## Cierre del plan prioritario · 04/12/2026

La [auditoría de Gantt, R-002 y la recepción por correo en demo](./2026-12-04-cierre-prioritario.md) registra las correcciones y el entorno en el que se verificó cada recorrido. El [plan](../../PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md#cierre-semanal-gantt-r002) conserva el seguimiento operativo.

## Revisión del parte diario por voz — 03/12/2026

El PR #75 llegó a producción. La auditoría posterior corrigió localmente diez defectos de edición, guardado y grabación. El caso más grave permitía reemplazar el trabajo ya guardado por otro operador. [Informe de la auditoría](./2026-12-03-parte-diario-voz.md) · [Cierre del piloto y pendientes](../../PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md#cierre-parte-voz)

## Revisión de Compras y Finanzas — 02/12/2026

La [auditoría de la factura de proveedor con varias OC](./2026-12-02-factura-multi-oc.md) abarca servicios financieros, informes y pantallas que consumen el piloto. Las correcciones están en la rama de trabajo. El [plan de continuidad](../../PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md#57-auditoría-de-la-factura-para-varias-oc--02122026) registra el próximo cierre de desarrollo.

## Revisión incremental competitiva — 28/11/2026

**Continuidad integral de automatización:** [conciliación del alcance y del checkout](./2026-11-28-automation-scope-reconciliation.md), sobre `main 7cd5140`. Se verificaron los 2.919 blobs de la copia base y se clasificaron 318 archivos de fuente locales; no se identificó funcionalidad inédita pendiente de publicar en ese conjunto. WhatsApp oficial y otras capacidades siguen por desarrollar. El [plan integral A–J](../../PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md#cierre-integral) organiza la terminación; esta revisión es estática/de planificación y no acredita una auditoría funcional global.

[Informe UX/UI, reutilización y ERD](./2026-11-28-competitive-ux-erd.md): correcciones en abastecimiento, importación bancaria e índice de entrega; documentación de revisiones alineada con D-146 y plan actualizado. Tipos, lint, 31 pruebas de ayuda e índice AI comprobados localmente. La CI y publicación se registran en la entrega de la rama `codex/competitive-quality-20261128`. La conexión productiva no respondió: no se certifican datos históricos ni se cierra una auditoría global.

## Corte inicial: 03/11/2026

**Actualización de publicación, 04/11/2026:** AG-00 a AG-04 y los cambios previos pendientes se integraron en [PR #3](https://github.com/simonbravin/bloqer-v2/pull/3) y Vercel confirmó Production para `3407c023`. [Registro de publicación](./2026-11-04-ag-00-ag-04-publication.md): CI, build y 2.129 pruebas aprobadas; 70 migraciones productivas existentes verificadas solo en lectura, sin pendientes. Smoke público de acceso/recuperación aprobado; workflows autenticados del portal no ejecutados. Los cierres locales siguientes se conservan como evidencia de su momento.

Se realizó una preparación por lectura de documentación, estructura, recursos de auditoría y configuración de pruebas. Se dejó organizado el kit de trabajo reutilizable por etapas.

**Durante la preparación no se ejecutaron suites ni se auditó funcionalmente toda la plataforma.** Esa preparación es un antecedente; la primera corrida real se registra a continuación. La existencia de documentación o pruebas no acredita por sí sola que un módulo esté verificado en el despliegue actual.

## Corrida AG-00: 03/11/2026

**Estado de la corrida AG-00: corregida y verificada localmente.** [Informe de remediación](./2026-11-03-ag-00-remediation.md) y [evidencia de cierre](./2026-11-03-ag-00-remediation.json). Los seis hallazgos GA-AG-00-001 a 006 están resueltos en su alcance; tipos, lint completo y pruebas conjuntos aprobados. Runner: **1.579 casos aprobados, cero fallos**, con **226/226 archivos unitarios descubiertos** y siete suites live omitidas. La decisión documental de aislamiento fue aprobada explícitamente y formalizada en ADR-018. Esa corrida no publicó ni verificó DB efectiva; su continuación autorizada AG-01 se registra más abajo.

### Diagnóstico previo conservado

[Diagnóstico y baseline local](./2026-11-03-ag-00-baseline.md), con [mapa de los 31 módulos](./2026-11-03-ag-00-coverage.md), [arquitectura](./2026-11-03-ag-00-architecture.md) e [inventario de evidencia](./2026-11-03-ag-00-inventory.json).

- Base: `3b5ae7a038465ad6b3d60cde19c278a31019e165`, rama `codex/pruebas`, con trabajo local previo preservado.
- Comprobaciones aprobadas: 13 typechecks, lint web, Prisma validate offline e índice AI.
- Runner unitario: 1.578 casos reportados; 1.576 aprobados y 2 fallidos. Siete suites de integración omitidas y un caso de aislamiento que retorna sin aserción, aunque el contador del runner lo apruebe.
- Lint manual de packages: 48 incidencias en 34 archivos; CI no estaba invocando ese alcance.
- En ese diagnóstico, los seis hallazgos **GA-AG-00-001 a 006 quedaron abiertos** y no se modificaron código ni tests. La remediación posterior enlazada arriba conserva y resuelve esos IDs. Integración DB, E2E, visual y producción no ejecutados.
- El sublote de higiene y la reconciliación P-AG00-01/02 se completaron en AG-00; la ejecución siguiente AG-01 se registra a continuación.

## Corrida AG-01: 03/11/2026

**Estado vigente: AG-01 corregida y verificada en código local y PostgreSQL aislado.** [Informe y 21 grupos de hallazgos resueltos](./2026-11-03-ag-01-identity-access.md), con evidencia en `output/platform-audit/ag-01-2026-11-03/`. Se corrigieron identidad/tokens, contexto, ACL/empresa, último propietario, invitaciones, configuración/policies, administración SaaS, logos y controles visibles. Revisión cruzada por tres especialistas y coordinador.

- Tipos: **13 tareas** aprobadas. Lint completo packages/web sin warnings. Pruebas: **9 tareas, 1.725 casos aprobados**, 249/249 archivos descubiertos; 13 suites live omitidas en ese comando, informadas por separado.
- SQL aislado: **91 casos distintos aprobados** (67 principales + 1 de propietario/cuenta + 23 de regresión D-111/AI), cero fallos/omisiones en esas selecciones. Base nueva vacía de desarrollo con 70 migraciones existentes y datos sintéticos; identidad efectiva verificada antes de escribir.
- Guía, ayuda e índice AI actualizados (510 chunks). No se agregó schema, estados, dependencias ni migraciones de producto.
- Sin navegador/smoke, OAuth/email/R2 reales, build/deploy ni comprobación del portal. `.env` no se cambió. El ciclo funcional de archivado de User no implementado quedó distinguido del enum técnico; no se inventó un flujo para cerrarlo.
- Al cerrar AG-01 se esperó indicación del usuario. La continuación autorizada AG-02 se registra a continuación.

## Corrida AG-02: 03/11/2026

**Estado vigente: corregida y verificada en código local y navegador aislado.** [Informe de 21 grupos resueltos](./2026-11-03-ag-02-navigation-visual-system.md), [registro estructurado](./2026-11-03-ag-02-navigation-visual-system.json) y [referencia visual reutilizable](./AG02_VISUAL_REFERENCE.md).

- Navegación empresa/proyecto/Field/plataforma, gates, breadcrumbs, foco/teclado, preferencias y caché de obra; controles compartidos, confirmación/reintento, formularios, tablas, contraste y recuperación de pantallas.
- Tipos: **13 tareas aprobadas**. Lint completo sin errores/advertencias. Pruebas: **9 tareas, 1.754 casos aprobados**, cero fallos; **13 suites live omitidas**, sin contarlas como casos ejecutados. Guía, ayuda e índice AI vigentes (513 chunks).
- Smoke explícitamente autorizado en localhost, con la DB sintética aislada de AG-01 y externos deshabilitados. OWNER y VIEWER, teléfono/tablet/escritorio, ambos temas; mediciones de 26 pares de contraste con mínimo 4,625:1 en esos pares. La muestra no certifica todas las rutas ni WCAG completo. Límites y logs en el informe.
- Sin despliegue, migraciones, operación financiera real o cambio de producción. Árbol previo preservado; cambios atribuibles fijados por hashes.
- Al cerrar AG-02 se esperó indicación del usuario. La continuación autorizada AG-03 se registra a continuación.

## Corrida AG-03: 03/11/2026

**Estado vigente: corregida y verificada localmente, con SQL y navegador aislados.** [Informe de 20 grupos resueltos](./2026-11-03-ag-03-directory-projects.md) y [registro estructurado](./2026-11-03-ag-03-directory-projects.json).

- Directorio, perfiles, selectores, proyectos, fechas, equipo, transiciones, filtros rápidos, acceso e invalidación; coordinación de lifecycle con los escritores afectados de compras, presupuestos, certificación y finanzas.
- **1.972 pruebas generales**, 13 typechecks y lint completo aprobados. **45 casos SQL distintos** aprobados en cuatro suites; se registra el `40P01` reproducido y el timeout corregido, sin sumar repeticiones. El runner unitario omite 17 suites live; cuatro se ejecutan separadamente en este lote y las otras 13 no se repiten.
- Q-067 aprobada e implementada: creador con acceso exclusivamente a su obra nueva cuando requiere asignación, sin conceder roles ni otras obras. La [simplificación de roles](./2026-11-03-role-simplification-proposal.md) conserva el carácter de propuesta.
- Guía, ayuda, fuentes funcionales y knowledge actualizados (517 chunks). Smoke sintético de formularios, datos, listados y disposiciones de escritorio/móvil. Sin publicación, migración, nuevo schema/dependencias o servicios externos reales.
- La continuación autorizada AG-04 se registra a continuación.

## Corrida AG-04: 03–04/11/2026

**Estado vigente: corregida y verificada en código local, SQL y navegador aislados.** [Informe de 28 grupos resueltos](./2026-11-03-ag-04-budgets-wbs-apu.md) y [registro estructurado](./2026-11-03-ag-04-budgets-wbs-apu.json).

- Presupuestos, adendas operativas, EDT/APU, parámetros, precisión, importación/exportación, metadata, permisos y estado de obra; vínculo transaccional del presupuesto con el cronograma. Sin construir contratos legales diferidos por Q-057.
- **2.129 pruebas generales**, **13 typechecks** y lint completo aprobados; **34 casos SQL distintos** aprobados (17 Budget/policies, 8 WBS/APU/import/export y 9 de cronograma). El runner general omite 20 suites live; las tres AG-04 se ejecutan aparte y las otras 17 no se repiten por rutina.
- La cancelación actual desde Borrador/En revisión/Con observaciones fue aprobada expresamente: Q-068 resuelta en D-121. Roles actuales conservados. Guía, ayuda e índice AI actualizados: 521 chunks.
- Smoke OWNER con datos sintéticos, escritorio oscuro y APU móvil claro/oscuro; costos mostrados y guardados, revisión/devolución/reenvío/aprobación, adenda y teclado. La descarga del navegador quedó limitada por el transporte; CSV/XLSX reales se comprobaron alternativamente mediante su servicio y suite SQL mantenida.
- Sin publicación, migración, nuevos campos/dependencias o efectos externos reales. Límites, evidencia y atribución por hashes en el informe.
- Al terminar AG-04 se esperó indicación del usuario. La continuación autorizada AG-05 se registra a continuación.

## Corrida AG-05: 04/11/2026

**Estado vigente: AG-05 corregida y verificada localmente, en el alcance aprobado.** [Informe de cierre](./2026-11-04-ag-05-closure.md) y [registro estructurado](./2026-11-04-ag-05-closure.json); [corte parcial histórico](./2026-11-04-ag-05-planning-costs.md). Comenzó después de publicar AG-00–04, sobre `3407c023` y árbol limpio. A los 26 grupos iniciales de cronograma/Gantt/Field, materiales/recursos, costos, exportaciones y escritores D-045/D-104 se sumó la resolución de las tres propuestas aprobadas: D-122 comparabilidad monetaria y alcance, D-123 cantidades netas y D-124 consumo sin valuación. Se conserva la numeración 001–030; RFIs se difieren explícitamente, sin construir entidades ni resolver Q-006/Q-057.

- Pruebas generales finales: **2.197 aprobadas**, cero fallos/cancelados; **26 suites live omitidas**, sin contarlas como casos ejecutados. Tipos: **13/13** tareas; lint completo y compilación con DB deshabilitada aprobados. Los **13 PDF**, incluidos tres smoke de cronograma y dos de valuación `.tsx`, forman parte del contador general; se corrige la exclusión descrita en el corte histórico.
- SQL aislado de la continuación: **97 casos distintos aprobados** (55 nuevos, 42 anteriores repetidos), con guard efectivo antes de fixtures y limpieza final comprobada en lectura. La selección inicial canceló 30 por un nombre duplicado del fixture: se corrigió y repitió 30/30; no se cuentan los cancelados como aprobados. El historial anterior tiene 81 casos, incluidos nueve de AG-04; el conjunto deduplicado es 136, sin afirmar que los 136 se repitieron ahora. XLSX público real generado y reabierto.
- Guía, ayuda e índice AI actualizados: **533 chunks**. Muestra visual local autorizada de OWNER y PROJECT_VIEWER, escritorio claro/oscuro y móvil 390 px: cero comprobado frente a costo desconocido, advertencias y detalle. Consumo positivo, notas netas y conflicto de moneda tienen SQL real; no se les atribuye una navegación con esos datos. Límites y observación de memoria del entorno de desarrollo conservados en el cierre.
- **AG-05 — Publicada tras corrección y verificación.** [Cierre](./2026-11-04-ag-05-closure.md) y [publicación PR4](./2026-11-04-ag-05-ag-06-publication.md). D-122/123/124 implementadas; RFIs y contratos formales conservan sus diferimientos.

## Corrida AG-06: 04/11/2026

**Estado vigente: corregida y verificada localmente, en el alcance aprobado.** [Informe de cierre](./2026-11-04-ag-06-procurement.md) y [registro estructurado](./2026-11-04-ag-06-procurement.json). Base `3407c023`, con 149 rutas previas de AG-05 preservadas; atribución por hashes desde el inicio de AG-06.

- SC, cotizaciones, adjudicación por ítem, OC, aprobaciones, recepciones y fronteras con AP/stock, políticas, avisos, hub e invalidación. **35 grupos corregidos y verificados**. D-125: moneda comparable; D-126: historial de ofertas; D-127: correlativo propio de recepción; D-129: nueva aprobación si cambia el FX. D-128 deja el cierre parcial formal como desarrollo separado con diseño previo, registrado en P-AG06-01.
- **2.335 pruebas generales aprobadas**, cero fallos; 29 suites live omitidas por separado. **100 casos SQL distintos aprobados**: SC 24, OC/recepciones 43, plataforma/frontera AP 30 y regresión recepción/cronograma 3. Tipos: **13 tareas**; lint completo y compilación raíz completa aprobados. Los 13 PDF y los subconjuntos del revisor ya están incluidos, sin duplicar contadores. Fallos iniciales corregidos y límites registrados en el informe.
- Guía, ayuda e índice AI actualizados: **542 chunks** y siete pruebas de recuperación sobre el índice distribuido, sin LLM remoto. Revisión independiente cerrada. Muestra Owner sintética de escritorio/móvil y claro/oscuro: SC/cotización multimoneda, OC, aprobación y dos recepciones con códigos distintos; la build raíz final se comprobó confirmando RC-002 y leyendo las dos recepciones y etiquetas fiscales.
- Migración D-127 aplicada únicamente a la DB aislada de auditoría, con históricos sin renumerar. Dev normal y producción no migrados; sin publicación, proveedores reales ni cambios de dependencias o `.env`. La instancia local y sesión temporal se cerraron al terminar.
- **AG-05 y AG-06 permanecen locales. AG-07 no iniciada; esperar indicación del Owner.** Las etapas completas de Inventario/AP/reportes y servicios transversales conservan su alcance pendiente.

## Publicación AG-05/06: 04/11/2026

[Registro de publicación](./2026-11-04-ag-05-ag-06-publication.md): PR4, commit de entrega4a9af281, merge Production74bb2c9d. CI PR/main verdes (2.335pruebas,13tipos,lint); E2E omitido. VercelProduction exitoso y SQLproductivo solo lectura verificó71migraciones, D-127/columna/índice/checksum. Acceso/recuperación públicos200; sin workflows autenticados productivos. No se incluyó AG-07. La aprobación explícita del destino público quedó registrada tras la revisión automática inicial.

## Corrida AG-07: 04–05/11/2026

**Cerrada: corregida y verificada localmente.** [Informe](./2026-11-04-ag-07-inventory.md) y [JSON](./2026-11-04-ag-07-inventory.json). 38 grupos resueltos, incluidos dos defectos transitorios de auditoría reparados. Q-077 resuelta en D-130: unidad protegida y compatibilidad sin conversiones. Selector de partes con alcance y gates corregidos.

- 2.388 pruebas generales, cero fallos; 33 suites live omitidas. Tipos 13 tareas, lint y compilación raíz aprobados.
- 111 SQL distintos: inventario26, reportes9, compras/recepciones51, recepción/cronograma3, unidades/partes/APU15 y selector7; replays/carreras/rollback/históricos verificados.
- UI Owner aislada, escritorio/celular; unidad fija y edición de otros campos, aviso móvil legible. Guía/ayuda/549 chunks actualizados; revisión independiente sin hallazgos residuales.
- AG-07 local, sin publicar ni migrar. Logout/viewport/servidor comprobados; pestaña temporal con autocierre al terminar. D-083/D-124 y D-128 conservados. AG-08 espera indicación.

## Etapas y seguimiento

Los identificadores, las etapas y sus estados son convenciones de seguimiento documental. No agregan entidades, estados de negocio ni configuración persistida al producto.

- **AG-00 — Corregida y verificada localmente.** Inventario, baseline histórico y cierre de seis hallazgos en la remediación enlazada. Esa corrida no acreditó DB efectiva ni despliegue.
- **AG-01 — Corregida y verificada local/SQL aislado.** [Cierre](./2026-11-03-ag-01-identity-access.md): autenticación, contexto tenant/empresa/proyecto, membresías, roles, gates y administración SaaS; 21 grupos resueltos, 91 comprobaciones SQL aprobadas. Despliegue y verificación visual separados.
- **AG-02 — Corregida y verificada local/navegador aislado.** [Cierre](./2026-11-03-ag-02-navigation-visual-system.md): 21 grupos, 1.754 pruebas aprobadas y [criterios visuales de referencia](./AG02_VISUAL_REFERENCE.md). Publicación y cobertura completa de módulos separadas.
- **AG-03 — Corregida y verificada local/SQL/navegador aislado.** [Cierre](./2026-11-03-ag-03-directory-projects.md): 20 grupos resueltos, 1.972 pruebas generales y 45 casos SQL aprobados; contactos, perfiles, proyectos, equipo, fechas, acceso del creador aprobado (Q-067), filtros, disposición móvil y coordinación de lifecycle con consumidores. Simplificación general de roles propuesta por separado; publicación y auditoría completa de módulos vecinos no incluidas.
- **AG-04 — Corregida y verificada local/SQL/navegador aislado.** [Cierre](./2026-11-03-ag-04-budgets-wbs-apu.md): 28 grupos resueltos; presupuestos, EDT, APU, versiones, adendas operativas y vínculo con cronograma. Contratos/adendas legales requieren resolver Q-057, que sigue diferida.
- **AG-05 — Corregida y verificada local/SQL/navegador aislado.** [Cierre](./2026-11-04-ag-05-closure.md): propuestas aprobadas implementadas en D-122/123/124; 2.197 pruebas generales, 97 casos SQL de la continuación y compilación aprobados. RFIs y contratos formales diferidos por alcance explícito. AG-05 continúa sin publicar; la continuación autorizada AG-06 tiene su propio cierre.
- **AG-06 — Publicada tras corrección y verificación.** [Cierre](./2026-11-04-ag-06-procurement.md) y [publicación PR4](./2026-11-04-ag-05-ag-06-publication.md). D-125/126/127/129 implementadas; cierre parcial formal separado D-128. D-127 productiva comprobada.
  - [Revisión del 15/12](./2026-12-15-ag-06-flujos-obra-lebane.md#5-hallazgos-para-reproducir-en-bloqer) sobre el acceso a las OC, el aviso de política y las referencias de cierre tras D-155.
- **AG-07 — Publicada.** [Cierre](./2026-11-04-ag-07-inventory.md), [publicación](./2026-11-05-ag-07-publication.md): PR #5, Production d897aa7f, CI y acceso público comprobados.
- **AG-08 — Corregida y verificada localmente, sin publicar.** [Cierre](./2026-11-05-ag-08-certifications-subcontracts.md), [JSON](./2026-11-05-ag-08-certifications-subcontracts.json): 30 grupos, D-131/D-132, 2.528 pruebas/90 SQL, tipos/lint/compilación/visual e independencia. AG-09 espera indicación.
- **AG-09 — Ventas y obligaciones. Corregida y verificada localmente.** [Cierre](./2026-11-05-ag-09-ar-ap-payments.md), [JSON](./2026-11-05-ag-09-ar-ap-payments.json).
- **AG-10 — Tesorería y contabilidad. Publicada.** [Cierre](./2026-11-05-ag-10-treasury-accounting.md) y [publicación](./2026-11-05-ag-10-publication.md).
- **AG-11 — Operación de campo. Publicada.** [Informe](./2026-11-05-ag-11-field-jobsite.md), [registro estructurado](./2026-11-05-ag-11-field-jobsite.json) y [publicación](./2026-11-05-ag-11-publication.md).
- **AG-12 — Información y exportaciones. Publicada.** [Informe](./2026-11-05-ag-12-reporting.md), [registro estructurado](./2026-11-05-ag-12-reporting.json) y [publicación](./2026-11-05-ag-12-publication.md).
  - [Revisión del 15/12](./2026-12-15-ag-06-flujos-obra-lebane.md#5-hallazgos-para-reproducir-en-bloqer) sobre cierres en Compras multi-obra, descargas y enlaces de Proveedores. [GA-AG-12-012](./2026-12-15-ag-06-flujos-obra-lebane.md#8-corrección-local-de-ga-ag-12-012) tiene corrección local posterior a la publicación de noviembre.
- **AG-13 — Servicios transversales e interfaces de ayuda. Publicada.** Documentos, Registro, avisos, email, crons, Centro de Ayuda y Bloqer AI. [Informe](./2026-11-05-ag-13-cross-cutting.md), [registro estructurado](./2026-11-05-ag-13-cross-cutting.json) y [publicación](./2026-11-05-ag-13-publication.md).
- **AG-14 — Regresión y preparación de publicación. Cerrada localmente.** Flujos cruzados, rendimiento, dependencias, observabilidad y despliegue. [Informe](./2026-11-05-ag-14-cross-regression.md) y [registro estructurado](./2026-11-05-ag-14-cross-regression.json).

El orden operativo y los casos que deben reabrirse al cambiar una dependencia se resuelven con el plan y el procedimiento. Una etapa puede requerir varias corridas acotadas; un informe parcial no cierra toda la etapa.

## Evidencias de descubrimiento para AG-00

La preparación del kit incluyó validación de metadata YAML y enlaces locales de la skill/documentos, parseo de los cuatro perfiles TOML y comprobación de tipos de la vista interactiva del plan. Una simulación independiente comprobó pedidos de Compras acotado, cambio en control decimal compartido y planificación sin ejecución. Estas comprobaciones validan el kit, no reemplazan las pruebas de producto de AG-00.

Estas observaciones provienen de lectura de archivos al corte inicial. Son entradas para preparar verificaciones, no resultados de suites ejecutadas:

- El comando `test` del `package.json` raíz selecciona varios paquetes, pero no incluye `@bloqer/report-pdf`, que tiene pruebas propias. Una ejecución del comando raíz no demuestra por sí sola la cobertura de PDF.
- El comando `test` de `apps/web/package.json` enumera un subconjunto de archivos de pruebas presentes en features y componentes. AG-00 debe contrastar el inventario con lo que realmente se ejecuta y registrar exclusiones.
- Hay suites live omitidas por flags y E2E condicionado por credenciales, fixtures y configuración de CI. Separar pruebas aprobadas, fallidas, omitidas y no ejecutadas; una omisión no cuenta como validación del comportamiento.
- El build raíz y el build de database pueden alcanzar el migrador de Vercel. El helper aplica `migrate deploy` cuando `VERCEL=1`; antes de usar estos comandos como verificación, inspeccionar el entorno y los efectos que tendrían.
- Queda por verificar la distribución real de lecturas entre UI, services y repositorios contra los límites de arquitectura documentados. La ubicación de un archivo, una búsqueda textual o una diferencia de organización no prueban por sí solas un defecto ni justifican imponer un refactor.

## Antecedentes y trabajos relacionados

Las auditorías previas conservan evidencia y decisiones de su momento. Al reutilizar un hallazgo, comprobar su estado en las decisiones vigentes, el código, las pruebas y el entorno actual; no importar un resumen histórico como diagnóstico presente.

- [Auditoría técnica de código](../../AUDITORIA_TECNICA_CODIGO_BLOQER_V2.md): categorías de revisión, hallazgos históricos, estabilización y límites de las verificaciones de ese release.
- [Auditoría final de calidad](../../AUDITORIA_FINAL_CALIDAD_BLOQER_V2.md): pasadas por categoría, triage y correcciones posteriores. Los resúmenes iniciales y el cierre corresponden a distintos momentos.
- [Auditoría mobile](../../AUDITORIA_MOBILE_BLOQER_V2.md): cobertura responsive, capturas y resultados Field por lote; distinguir evaluación inicial de implementaciones posteriores.
- [Auditoría Prisma/ERD](../PRISMA_ERD_AUDIT.md): modelos, relaciones y criterios históricos de integridad. Contrastar cada conclusión con decisiones y schema vigentes.
- [Plan INDARI / Casa Hogar](../INDARI_CASA_HOGAR_IMPROVEMENT_PLAN.md): trabajo específico ajeno a este registro y en curso. Este kit no modifica ese plan ni diagnostica los cambios locales o archivos sin seguimiento de ese trabajo. Si una futura corrida comparte alcance, debe coordinarse y enlazar su evidencia para evitar duplicar o pisar cambios.

## Cómo registrar una corrida

Crear el informe dentro de esta carpeta con nombre `AAAA-MM-DD-ag-XX-descripcion.md`, por ejemplo `2026-11-03-ag-06-compras.md`. El nombre es una convención para futuros informes; no acredita una corrida existente. Si hay más de una corrida del mismo tema y fecha, agregar un sufijo descriptivo que las distinga.

Asignar a cada hallazgo nuevo una ID estable con formato `GA-AG-XX-NNN`, por ejemplo `GA-AG-06-001`. Antes de crearla, buscar hallazgos del mismo defecto o causa en el registro y sus informes. Si reaparece, mantener la misma ID y enlazar tanto el informe original como la nueva evidencia. Si ya existía con una ID histórica como `BUG-014`, conservar también ese vínculo y evitar contabilizarlo como dos defectos.

Al incorporar cada informe:

1. Enlazarlo desde la etapa correspondiente y anotar su alcance exacto, fecha y responsable de la corrida.
2. Registrar la referencia de código, los cambios locales relevantes y el entorno verificado que delimitan la evidencia, sin publicar credenciales ni datos sensibles.
3. Resumir hallazgos, decisiones pendientes, correcciones verificadas y limitaciones. Mantener diferenciadas la corrección en código, la validación con pruebas y la verificación del despliegue.
4. Actualizar el seguimiento de la etapa únicamente por el alcance demostrado. Un requisito sin ambiente, datos o decisión disponible permanece pendiente con motivo y próximo paso.
5. Dejar explícitos los consumidores o flujos que deben revalidarse por la corrección y enlazar las corridas de regresión correspondientes.

## Vigencia de la evidencia

Una conclusión vale para la base y el entorno registrados en su informe. Al cambiar código, schema, permisos, componentes compartidos o contratos que sostienen esa conclusión, marcar como pendiente de revalidación el alcance afectado y sus consumidores según el procedimiento. Conservar el informe anterior como historial; no sobrescribir su resultado como si correspondiera a la nueva base.

La auditoría global se cierra con cobertura y evidencia de las etapas aplicables y sus regresiones. Este registro inicial organiza ese trabajo; no declara a la plataforma libre de errores.

## Corrida AG-08: 05/11/2026

Base limpia b05fa722, posterior a la entrega AG-07. [Informe](./2026-11-05-ag-08-certifications-subcontracts.md) y [registro estructurado](./2026-11-05-ag-08-certifications-subcontracts.json).

- 30 grupos corregidos, cero hallazgos confirmados pendientes en el alcance; D-131 conserva Emitido y AP borrador antes de CxP, D-132 mantiene no negativos.
- 2.528 pruebas generales aprobadas y 90 SQL distintos aislados; 36 suites live omitidas en el runner general se distinguen de esa selección. Tipos/lint/compilación final correctos, índice/5 recuperaciones sin LLM.
- Revisión independiente y adendas, estados/fuentes/saldos/numeración, dos temas y viewports 1280×720/390×844. Capturas y fixtures sintéticos identificados; logout/tema/viewport/pestaña/servidor comprobados.
- AG-08 permanece sin publicar. AG-09 no iniciada; esperar indicación del Owner. La rectificación eventual conserva diseño previo separado.

## Corrida AG-09: 05/11/2026

- [Informe](./2026-11-05-ag-09-ar-ap-payments.md) y [registro estructurado](./2026-11-05-ag-09-ar-ap-payments.json). 30 grupos corregidos en ventas, CxC, cobranzas, CxP y pagos.
- 2.650 pruebas generales y 75 casos SQL distintos aprobados: 49 propios y 26 regresiones AG-08. Tipos, lint, compilación, muestra visual aislada y revisión independiente aprobadas.
- Cierre local, sin publicación ni migraciones. AG-10 espera indicación del Owner.

## Corrida AG-10 del 05/11/2026

- [Informe](./2026-11-05-ag-10-treasury-accounting.md) y [registro estructurado](./2026-11-05-ag-10-treasury-accounting.json). 31 grupos en Tesorería, conciliación, períodos y Contabilidad.
- D-134 a D-139 aprobadas. Dos migraciones aditivas probadas en base aislada. 2.678 pruebas generales y 21 casos SQL distintos aprobados, tipos, lint, compilación y revisión independiente.
- Muestra de escritorio, tablet y teléfono. Cierre local. AG-11 espera indicación del Owner.
- [Publicación AG-10](./2026-11-05-ag-10-publication.md) posterior al cierre local. PR #8, Production `77c9596c`, 73 migraciones terminadas, cuatro columnas nuevas comprobadas y acceso público aprobado.

## Corrida AG-11 del 05/11/2026

- [Informe](./2026-11-05-ag-11-field-jobsite.md) y [registro estructurado](./2026-11-05-ag-11-field-jobsite.json). 20 grupos corregidos en Libro de obra, Field, inventario, cronograma, evidencia, R-002 y reporte diario D-100.
- 2.706 pruebas generales, 49 casos SQL distintos, tipos en 13 tareas, lint, compilación y revisión independiente. Guía, Ayuda e índice AI actualizados con 587 fragmentos.
- Muestra aislada de OWNER y PROJECT_VIEWER en escritorio, tablet y teléfono. [AG-11 publicada](./2026-11-05-ag-11-publication.md) después del cierre local.

## Corrida AG-12 del 05/11/2026

- [Informe](./2026-11-05-ag-12-reporting.md) y [registro estructurado](./2026-11-05-ag-12-reporting.json). Once grupos corregidos en tableros, reportes de obra y empresa, exportaciones y entrega.
- D-140 a D-142 aprobadas. Pasaron 2.733 pruebas generales, 32 casos SQL distintos, chequeo de tipos, lint, compilación y revisión independiente. Muestra aislada de escritorio, tablet y teléfono con PDF y CSV descargados.
- [Publicación AG-12](./2026-11-05-ag-12-publication.md) posterior al cierre local. PR #10, Production `8c18f331` y acceso público verificado.

## Corrida AG-13 del 05/11/2026

- [Informe](./2026-11-05-ag-13-cross-cutting.md) y [registro estructurado](./2026-11-05-ag-13-cross-cutting.json). Correcciones en Documentos, Registro, alcance de Equipo, alertas, notificaciones, correo programado, Centro de Ayuda y Bloqer AI.
- D-143 aprobada para entregas sin confirmar. D-144 aprobada para históricos del Registro.
- Pasaron 2.756 pruebas generales, 10 casos SQL aislados, 202 casos estructurales de Bloqer AI, tipos, lint y compilación. [Publicación AG-13](./2026-11-05-ag-13-publication.md) verificada después del cierre local.

## Corrida AG-14 del 05/11/2026

- [Informe](./2026-11-05-ag-14-cross-regression.md) y [registro estructurado](./2026-11-05-ag-14-cross-regression.json). Diez grupos corregidos en compras y ventas, Campo, reportes, caja y contabilidad, dependencias, observabilidad y despliegue.
- D-145 aprobada para conservar borradores de proveedor con edición guardada. Dependencias de producción con cero avisos críticos, altos o moderados y un aviso bajo documentado.
- 2.776 pruebas generales, 49 casos SQL aislados, 202 casos estructurales de Bloqer AI, tipos, lint, compilación y cinco escenarios de sesión en Edge compilado. [Publicación AG-14](./2026-11-05-ag-14-publication.md) verificada en Production después del cierre local.

## Auditoría integral de UX/UI del 05/11/2026

La revisión posterior del circuito de observaciones de obra, con su migración, permisos, casos SQL y recorrido de escritorio y móvil, está en el [cierre G4 del plan de automatización](../../PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md#observaciones-de-obra).

- [Informe](./2026-11-05-ux-ui-integral.md) y [registro estructurado](./2026-11-05-ux-ui-integral.json). Diez grupos corregidos en navegación, formularios, tablas, reportes y accesibilidad.
- La matriz amplia incluyó 65 escenarios y 227 visitas en escritorio, tablet y teléfono. Pasaron 42 comprobaciones de interacción, 2.793 pruebas generales, tipos, lint y compilación. El lote de UX/UI queda verificado localmente.

## Contratos de cliente y primera adenda — 03/12/2026

La revisión de H2 cubre la separación entre autor y aprobador también al editar, la concurrencia de firmas, las condiciones efectivas por fecha y la lectura de originales después de un cambio de empresa o rol. Las pruebas de PostgreSQL usan bases locales independientes. El recorrido de obra y el estado de publicación figuran en el [cierre H2](../../PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md#contrato-y-primera-adenda).

## Orden de cambio desde una consulta técnica

La revisión detectó que la eliminación o subdivisión de una partida referenciada podía terminar en un error de integridad y que agregar los vínculos a una ficha histórica podía impedir su lectura si la empresa estaba inactiva. Se corrigieron la protección de la partida y la lectura independiente de la ficha. La orden conserva las referencias y se vuelven a verificar los permisos de la consulta y de la adenda al abrirlas. [Prueba de alcance y trazabilidad](../../../../packages/services/src/change-orders/change-order-access.live.test.ts) · [Prueba de mutaciones de la EDT](../../../../packages/services/src/budget/budget-wbs-mutations.test.ts) · [Corte del plan](../../PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md#orden-de-cambio-desde-consulta)

En el formulario, reemplazar un costo precargado podía concatenar cifras al cambiar el formato al recibir foco. Se corrigió la selección en el campo decimal y la validación de agrupaciones de miles mal formadas. El recorrido cotejó el costo unitario en pantalla y el cálculo por partida después de guardar. [Campo decimal](../../../../apps/web/components/ui/decimal-input.tsx) · [Regresión del cálculo](../../../../packages/utils/src/money.test.ts)
