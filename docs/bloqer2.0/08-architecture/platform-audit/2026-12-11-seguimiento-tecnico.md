# Auditoría de Seguimiento técnico · 11 de diciembre de 2026

## Encargo y punto de partida

Codex revisó **Consultas técnicas → Órdenes de cambio → Adendas** y corrigió los defectos confirmados. La rama era `codex/pruebas`, sobre `35c560136eee64adfdfec000a41a923cebc738ed`. El árbol ya contenía los 69 archivos de la [primera revisión de navegación multiobra](./2026-12-11-navegacion-multiobra.md). Se conservaron sus cambios. Los diez hallazgos siguientes corresponden a esta segunda revisión y no vuelven a contar NAV-20 a NAV-36.

Se siguieron las pantallas de Seguimiento técnico y las acciones de alta y edición hasta la validación, las consultas y la escritura transaccional de la cabecera y sus partidas. Se incluyeron los consumidores de las mismas autorizaciones en el historial CSV, los adjuntos, las bandejas y la preparación de adendas. Las referencias funcionales son [Consultas técnicas](../../02-modules/RFIS.md), [Órdenes de cambio](../../02-modules/CHANGE_ORDERS.md), [Crear una orden](../../05-workflows/CREATE_CHANGE_ORDER.md), [Contratos y adendas](../../02-modules/CONTRACTS_AND_ADDENDUMS.md), [Documentos](../../02-modules/DOCUMENTS.md) y [D-164](../../00-product/DECISION_LOG.md#d-164--aprobación-independiente-de-toda-orden-de-cambio).

## Críticas

| ID | Reproducción e impacto | Corrección y evidencia |
| --- | --- | --- |
| NAV-37 · P0 | En una obra compartida, una sesión que aún figuraba como global podía consultar registros de la empresa A aunque la membresía vigente ya estuviera limitada a B. La lectura del historial y la autorización de archivos tenían el mismo problema. | Se comprueba la membresía actual además del contexto de sesión. La lista, la ficha, la exportación y los documentos respetan el alcance resultante. La biblioteca excluye el adjunto restringido y conserva las demás filas permitidas. [Acceso a consultas](../../../../packages/services/src/rfis/rfi-access.ts) · [Documentos](../../../../packages/services/src/documents/document-link-scope.ts) · [Regresión](../../../../packages/services/src/change-orders/change-order-scope.test.ts) |
| NAV-38 · P1 | Con dos empresas activas, una obra compartida y un usuario global, Preparar orden y Editar borrador estaban disponibles pero las opciones fallaban por falta de empresa. Editar una consulta en ese contexto también podía dejar vacío el selector de destinatarios. | Se obtiene la empresa de la consulta o la orden guardada y se comprueba nuevamente al escribir. La consulta en edición carga sus destinatarios en ese mismo ámbito. Sin un origen ni una empresa inequívoca no se elige una al azar. [Resolución de empresa](../../../../packages/services/src/change-orders/change-order-access.ts) · [Lectura de consultas](../../../../packages/services/src/rfis/rfi-read.ts) · [Prueba de opciones y escritura](../../../../packages/services/src/change-orders/change-order-scope.test.ts) |
| NAV-39 · P1 | Si el formulario enviaba un impacto ausente o desconocido, se interpretaba como interno y podía quitarse la obligación de adenda de un borrador. Un número desigual de partidas, cantidades y costos podía asociar valores a otra línea o descartar datos. | Las acciones rechazan impactos ambiguos, referencias repetidas, archivos en campos de texto y columnas desalineadas antes de escribir. Se conservan cantidades con signo y cuatro decimales. [Acciones](../../../../apps/web/app/(app)/proyectos/[id]/ordenes-cambio/actions.ts) · [Prueba de altas y ediciones](../../../../apps/web/features/change-orders/lib/change-order-navigation.test.ts) |

La exposición se reprodujo a nivel de servicio con registros sintéticos. No se inspeccionaron datos ni actividad de producción. La prueba de adjuntos comprueba la autorización previa a la descarga y no accede al almacenamiento real. Los formularios malformados se probaron con un doble del servicio de escritura.

## Medias

| ID | Reproducción e impacto | Corrección y evidencia |
| --- | --- | --- |
| NAV-40 · P2 | Al cambiar solo la consulta o la orden de origen en la URL, React podía conservar los campos y el identificador de un intento anterior al preparar una orden o adenda. | El formulario se reinicia cuando cambia el expediente. Un reintento con el mismo origen conserva su identidad. [Prueba de identidad de los dos formularios](../../../../apps/web/features/change-orders/lib/change-order-navigation.test.ts) |
| NAV-41 · P2 | Con Consultas técnicas deshabilitado se ofrecía Nueva orden de cambio. El formulario exigía una consulta que el usuario no podía elegir. | El listado y las opciones de alta comprueban ese permiso. Se respeta el contrato existente de borradores sin origen en servicios y la exigencia de respaldo al enviar. [Prueba por módulo](../../../../packages/services/src/change-orders/change-order-scope.test.ts) |
| NAV-42 · P2 | Al volver desde una ficha se perdía la bandeja de origen en Pendientes de aprobación, Entrada, Salida y Agenda de vencimientos. | Los enlaces conservan la vista entre listado y ficha. Solo se aceptan vistas conocidas y las entradas directas vuelven a Todas. [Pruebas de navegación](../../../../apps/web/features/change-orders/lib/change-order-navigation.test.ts) |
| NAV-43 · P2 | Al preparar una orden, dos consultas con igual asunto eran indistinguibles. La referencia queda fija al guardar. | El selector distingue las consultas por referencia y ofrece revisar el expediente en otra pestaña. [Formulario de orden](../../../../apps/web/features/change-orders/components/change-order-form.tsx) |
| NAV-44 · P2 | Un contrato vencido se mostraba como válido y el guardado fallaba. Si el último contrato opcional dejaba de estar disponible durante la edición, se podía perder el control para desvincularlo. | El formulario señala el vínculo no disponible, exige reemplazarlo o quitarlo explícitamente si el cambio es interno y distingue la falta de permiso. [Prueba de actualización de opciones](../../../../apps/web/features/change-orders/lib/change-order-navigation.test.ts) |

## Leves

| ID | Reproducción e impacto | Corrección y evidencia |
| --- | --- | --- |
| NAV-45 · P3 | La ficha indicaba a un lector que preparara una adenda sin disponer de esa acción. Una lista con todas las adendas canceladas no explicaba el requisito pendiente. | El texto respeta el permiso y explica qué falta para registrar la aplicación. [Prueba de la ficha](../../../../apps/web/features/change-orders/lib/change-order-navigation.test.ts) |
| NAV-46 · P3 | La guía pedía comprobar las cantidades resultantes y el total antes de guardar, cuando esos datos aparecen en la ficha. | Se corrigió el orden de los pasos en la [Guía operativa, §6.5 y §8.6](../../GUIA_OPERATIVA_BLOQER_V2.md), la [ayuda de órdenes](../../../../apps/web/features/help/lib/articles/concepts-reports.ts) y la [ayuda de consultas](../../../../apps/web/features/help/lib/articles/planning-procurement.ts). |

## Controles conservados y alcance de la revisión

Se conservan la aprobación independiente de D-164, el bloqueo de obra, la detección de versiones desactualizadas y reenvíos, la estimación decimal del servicio y la separación entre costo estimado y precio de la adenda. Se inspeccionaron los contratos de lectura y escritura y se probaron las consultas y efectos con dobles de Prisma. La autorización colectiva de adjuntos se comprueba por tipo de original y por lote. Se compartió el soporte de pruebas de páginas y se eliminó la segunda carga de la obra al editar una consulta.

Se revisaron por separado permisos y datos, formularios y efectos, y experiencia de uso. La verificación independiente repitió siete pruebas intermedias e identificó dos casos todavía sin cubrir, los adjuntos de consultas y el contrato opcional que desaparece. Se corrigieron y se incorporaron a NAV-37 y NAV-44. Las repeticiones no se suman al total.

## Verificación local

| Comprobación | Resultado |
| --- | --- |
| Web con Node y tsx, `--test --test-concurrency=4` sobre components, features, hooks y lib | 758 pruebas aprobadas, incluidas las seis de órdenes de cambio y la matriz de 60 destinos para 12 roles y 66 pares. |
| Web con `node --conditions react-server --test "features/**/*.test.mjs"` | 3 pruebas aprobadas. |
| Servicios con `node --import tsx --test --test-concurrency=4` | 231 pruebas aprobadas en 26 archivos. Se repitió la selección de la primera revisión y se agregaron alcance de órdenes, bajas de documentos, índice de entrega, autorización de subida y recuperación de archivos. |
| Conocimiento con `node --import tsx --test "src/knowledge/*.test.ts"` | 28 pruebas aprobadas. Se regeneró el índice con `index-docs.ts` y se verificaron 800 fragmentos con `check-docs-index.ts`. |
| TypeScript sin emisión en web y servicios, ESLint sin advertencias en web y los archivos de servicios modificados | Aprobados. |

**1.020 pruebas aprobadas, ninguna fallida ni omitida en la selección final.** El total incluye la regresión de la primera revisión. Antes de corregir, fallaron las pruebas de alcance por empresa, autorización de adjuntos, alta sin acceso a Consultas, validación de formularios, identidad de origen y regreso a la bandeja. También se corrigió el tipo de una comparación de UUID en una prueba nueva y se repitió TypeScript.

## Límites

La prueba de integración [sobre PostgreSQL descartable](../../../../packages/services/src/change-orders/change-order-access.live.test.ts) se amplió para cubrir el usuario global y la empresa hermana. También se actualizaron los recorridos autenticados de [consulta](../../../../apps/web/e2e/authenticated-smoke/project-rfi.spec.ts) y [orden](../../../../apps/web/e2e/authenticated-smoke/project-change-order.spec.ts). Quedan sin ejecutar en esta revisión. No había una base aislada de auditoría configurada. La comprobación de componentes no acredita la presentación visual en navegador, teclado, dispositivos ni temas.

No se ejecutaron la compilación de producción, la CI ni operaciones en producción. Tampoco se midieron latencias o concurrencia real. No se modificaron el ERD, el esquema, las migraciones, las dependencias ni las reglas financieras. El alcance se limita a los recorridos indicados. Los cambios están en el árbol de trabajo, pendientes de commit y publicación.
