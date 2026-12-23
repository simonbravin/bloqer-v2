# AG-06 · Solicitudes, cotizaciones y adjudicación · 15/12/2026

## 1. Encargo y base

Simplificar la carga en obra y la decisión de Compras sin perder los controles ni las alternativas existentes. Verificación local sobre `main` en `1995294a` y el árbol de trabajo con cambios previos. Sin commit, push, cambios de ERD ni despliegue.

## 2. Fuentes y alcance

[Solicitudes de compra](../../02-modules/PURCHASE_REQUESTS.md), [estados](../../01-domain/STATE_MACHINES.md), [reglas](../../01-domain/BUSINESS_RULES.md) BR-PUR-007/010/011/024/025, [procedimiento](../../GUIA_OPERATIVA_BLOQER_V2.md) §9.1 y [Nueva OC](./2026-12-15-ag-06-nueva-oc.md). Se respetan D-053, D-118, D-125, D-126 y D-130, la revisión asistida D-148 y los enlaces D-149.

## 3. Recorridos comprobados

[Alta y detalle](../../../../apps/web/app/(app)/proyectos/[id]/solicitudes-compra) → [acciones](../../../../apps/web/app/(app)/proyectos/[id]/solicitudes-compra/actions.ts) → [validadores](../../../../packages/validators/src/purchase-request.ts) → [solicitudes](../../../../packages/services/src/procurement/purchase-request.service.ts), [cotizaciones](../../../../packages/services/src/procurement/procurement-quote.service.ts) y [adjudicación](../../../../packages/services/src/procurement/purchase-request-to-po.service.ts) → PostgreSQL → lista, ficha, ofertas y órdenes. Las acciones existentes validan el proyecto y revalidan las rutas de SC, Compras y OC. La comparación conserva el mínimo por ítem y la elección explícita de bonificados. La selección genera borradores, sin aprobar ni confirmar.

| Ejemplo ficticio en el navegador de Codex | Evidencia |
| --- | --- |
| SC-904 desde presupuesto | Se agregaron faltantes, se retiró un ítem y se conservaron dos al cambiar de ancho. Se guardó el borrador y se envió a Compras en una acción separada. |
| Primera oferta | Con mínimo dos, ambos renglones indicaron «Falta 1 oferta». Un descuento de 110 % impidió registrar la oferta. Volver de No cotizado a Cotizado recuperó el IVA. |
| Segunda oferta | Se excluyó al primer proveedor del selector. Se probó el atajo y se canceló antes de crear la orden. Se repartieron dos ítems, se abrió y canceló la edición sin perder la selección y se dejó uno pendiente antes de volver a incluirlo. |
| Generación efectiva | La ficha recargada mostró cobertura 2/2 y las OC-1085 y OC-1086 en borrador. Se abrieron ambas. Hormigón H21 por ARS 8.280.720 y bomba por ARS 476.160. El listado mostró ARS 8.756.880. |
| SC-905 manual | Desde el alta móvil a 390 px se guardaron 20 codos y 12 uniones, se enviaron a Compras y se registraron dos ofertas. Quedó disponible para comparar sin generar OC. |

## 4. Hallazgos y cambios verificados

| ID | Prioridad | Caso y solución |
| --- | --- | --- |
| GA-AG-06-055 | P1 | Alta normal sin empresa esperada y catálogo de edición global en obra compartida. Se fija empresa al abrir y se coteja al guardar. La edición usa la empresa del documento autorizado. |
| GA-AG-06-056 | P1 | El acceso desde Materiales podía incluir un identificador de producto ajeno en la fila y su clave. La respuesta oculta ambos cuando no están en el alcance visible. Se conserva el cálculo interno del faltante. |
| GA-AG-06-057 | P2 | La carga manual se perdía al cambiar partida o al cruzar el ancho de escritorio. Se conservan datos escritos y se desvinculan referencias anteriores. El estimado exige referencias completas y unidades compatibles y se redondea al final como en el listado. |
| GA-AG-06-058 | P2 | La oferta permitía volver de No cotizado con IVA cero o mostrar importes parciales. Se recupera la tasa, se puede corregir por ítem y los datos inválidos se marcan por completar. Se avisa si el IIBB impediría la adjudicación, sin cambiar la regla de registro de cotizaciones ni reescribir históricos. |
| GA-AG-06-059 | P2 | Se proponían proveedores repetidos y adjudicaciones no disponibles. Se usa el ID de proveedor, el máximo de la empresa, el mínimo por ítem y el día argentino para la vigencia. La decisión definitiva sigue en el servidor. |
| GA-AG-06-060 | P2 | Cotizaciones duplicadas entre vistas, sin edición en celular. Se comparte la misma lista de tarjetas, se mantiene el detalle y se habilitan las acciones según rol, actividad, historial y OC vinculada. Se distinguen los importes de la oferta completa y de la OC. |
| GA-AG-06-061 | P2 | La alerta de vencimiento y el menú de recursos podían producir diferencias de renderizado inicial. Se corrigió el marcado y se agrupó el menú en un componente cliente. Se comprobó la recarga y el filtro por estado. |

## 5. Verificación y límites

Pasaron **776 pruebas locales**, sin fallos ni omisiones en los lotes finales. Se cuentan 245 de web, 360 de servicios y 171 de integración en PostgreSQL. Se excluyen repeticiones. TypeScript sin emitir, ESLint en el alcance e índice de conocimiento verificados.

- [Interacciones](../../../../apps/web/features/procurement/lib/procurement-interactions.test.ts), [vistas](../../../../apps/web/features/procurement/lib/procurement-read-views.test.ts), [renglones](../../../../apps/web/features/procurement/lib/purchase-request-form-lines.test.ts) y [adjudicación](../../../../apps/web/features/procurement/lib/purchase-request-award-selection.test.ts).
- SQL de solicitudes, órdenes, enlaces de proveedor, políticas y planificación de recursos. Se incluyen separación por tenant, empresa y obra, capataz sin permiso de OC, moneda de la adjudicación parcial, concurrencia y reversión atómica. [Pruebas de solicitudes](../../../../packages/services/src/procurement/purchase-requests-audit.live.test.ts) y [Materiales](../../../../packages/services/src/materials/planning-boards-audit.live.test.ts).
- Dos bases locales distintas en una instancia PostgreSQL temporal de loopback. Una para pruebas y otra para demostración autenticada. Se reprodujo el esquema vigente únicamente en esas bases nuevas. El piloto queda activo para revisión.
- Se verificaron el ancho móvil, el cambio de tamaño, la tabla de escritorio y la conservación de la selección al pasar por 768 px. Se actualizaron [guía](../../GUIA_OPERATIVA_BLOQER_V2.md), [ayuda](../../../../apps/web/features/help/lib/articles/planning-procurement.ts) e índice de IA.
- No se ejecutaron CI ni las suites completas de Playwright. La verificación en navegador fue manual asistida con datos ficticios, sin correo, almacenamiento externo, enlaces públicos activos, transcripción ni lectura mediante proveedor de IA. No se operó en producción.

## 6. Revisión independiente y continuación

Contratos, datos y experiencia revisaron el recorrido. Verificación señaló la conservación de selección, los adjuntos y enlaces, la unidad escrita, la clasificación de bonificados y el redondeo. Se incorporaron ajustes y regresiones. La revisión de enlace se mantiene abierta si ya hay invitaciones.

Sigue Recepciones, después cuenta corriente del proveedor y finalmente carga inteligente con revisión, permisos y confirmación.
