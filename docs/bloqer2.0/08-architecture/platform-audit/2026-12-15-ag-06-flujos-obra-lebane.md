# De la compra al certificado · Qué simplificar en Bloqer

**Auditoría de recorridos · 15 de diciembre de 2026** · [Corrección local de GA-AG-12-012](#8-corrección-local-de-ga-ag-12-012)

**Las 50 bolsas de cemento.** El equipo tiene que poder explicar qué llegó, qué dejó de esperar, qué compró en otro lado y qué sigue debiendo. El diagnóstico detectó que la obra y el consolidado daban respuestas distintas. La corrección local concilia los dos reportes. Las propuestas de simplificación siguen pendientes de evaluación.

**En paralelo estudiaría la planilla de obra pública.** Es el problema con más potencial para eliminar la doble carga mensual. La demo mostró distintas formas de medir un contrato. Quedó sin demostrar la conciliación entre dos listados de partidas con cantidades, agrupaciones o ponderaciones distintas.

[Compra parcial](#pedí-50-llegaron-10-y-el-proveedor-no-trae-más) · [Compra menor](#ya-compré-un-martillo-y-tengo-la-factura) · [Saldo del proveedor](#me-llama-el-proveedor-y-quiero-explicarle-el-saldo) · [Certificado público](#cierro-el-mes-y-tengo-que-presentar-el-certificado) · [Prioridades y validación](#4-qué-tomaría-como-prueba-de-mejora) · [Evidencia técnica](#5-hallazgos-para-reproducir-en-bloqer)

## 1. Por qué la demo se sintió más simple

En el minuto **27:09** la conversación identifica la facilidad de uso mientras todavía se está completando una orden de compra (OC). La pantalla tiene bastantes campos. Lo que ayuda es el orden de las decisiones. Primero se eligen los pedidos, después el proveedor y sus condiciones. La persona ya sabe para qué sirve cada dato cuando llega a él. A los **47:56** aparece el costo de perder esa continuidad en el trabajo real. Después de cargar en el sistema y en Excel, alguien tiene que cotejar ambos.

| Momento de la reunión | Qué se vio o se explicó | Lectura para Bloqer |
|---|---|---|
| 16:35–17:38 | El selector reúne General y las obras. Al entrar a una obra, el expositor empieza por el presupuesto base. | Mantener empresa y obra visibles. Al cambiar de obra, ofrecer la consulta equivalente si está habilitada. Nunca trasladar un borrador a otra obra. |
| 19:47–21:56 | Se ven el cronograma, la caja proyectada y la comparación con la real. El expositor distingue el plan cargado de los pagos y cobros registrados. | Desde un desvío, mostrar período, base de comparación y documentos que lo explican. |
| 23:06–27:09 | Se describe el pedido por WhatsApp. En el formulario de OC se ve la selección de pedidos previos, proveedor y condiciones. | Aprovechar lo ya pedido y avisar temprano si se exige cotizar. La edición libre de una OC recibida y la historia de cada cambio quedaron sin comprobar. A las 23:54 se pregunta por historial y se responde sobre permisos. |
| 29:19–31:52 | Se explica la factura directa para una compra menor. Se ve la ficha de un proveedor con actividad, moneda y accesos relacionados. | Dar entrada por lo que ya tiene la persona. Si tiene factura, que la registre. Si conoce al proveedor, que pueda seguir desde el saldo. |
| 33:28–37:43 | Del contrato se abre la medición. La cuenta del cliente repite el esquema de resumen, actividad y acciones. | Reutilizar el orden visual para pagar y cobrar, con los documentos y permisos de cada lado. |
| 39:12–39:27 y 44:03–44:43 | Se ven operaciones, disponibilidades por tipo y moneda y un asistente que pide obra, contrato y avance. | Dar un próximo paso concreto y una instancia de revisión. La carga masiva sin errores y el ahorro de personal fueron argumentos comerciales sin medición. |

La [presentación pública de Lebane](https://www.lebane.app/) también conecta pedidos, órdenes y entregas. Se consultó como referencia comercial regional. Los ejemplos y tiempos de este informe provienen de la reunión.

## 2. Las cuatro tareas que probaría primero

### Pedí 50, llegaron 10 y el proveedor no trae más

**Dos preguntas cambian el recorrido.** ¿Todavía espero las otras 40 de este proveedor? ¿La obra sigue necesitando esas 40? Son decisiones distintas.

| Situación | Paso que corresponde en Bloqer | Mejora propuesta |
|---|---|---|
| Llegaron 10 y el resto viene mañana | Confirmar la recepción por 10. La OC sigue parcial. | Mostrar lo recibido y lo pendiente al lado de la próxima entrega. Evitar sugerir una compra repetida. |
| El proveedor no entrega más | El Propietario o Administrador habilitado revisa y cierra todo el remanente con motivo. Se conserva la orden original, lo recibido y las obligaciones. | Al terminar, ofrecer **Revisar faltante** con la partida y la unidad. Si hay otra compra en curso, mostrarla antes de pedir. |
| Sigue faltando material | Materiales ya recalcula la cobertura y puede ofrecer **Pedir resto**. El cierre conserva la adjudicación original. | Llevar a esa acción desde la OC y revisar cantidad, proveedor y precio antes de generar otro pedido. Si la asociación es ambigua, pedir que se elija. |
| Se sabía desde el inicio que se comprarían 10 a un proveedor y 40 a otro | Una solicitud puede dar varias OC por renglones completos. La cantidad de un mismo renglón no se divide entre adjudicatarios. | Distinguir en pantalla renglones adjudicados de unidades cubiertas. Cambiar el reparto de una línea requeriría revisar [BR-PUR-024](../../01-domain/BUSINESS_RULES.md#br-pur-024--adjudicación-multi-oc-por-línea-completa). |

Tampoco es igual corregir un borrador, devolver una orden enviada con motivo y cambiar una orden ya confirmada. Si se agregan insumos después de confirmar, conviene facilitar el acceso a una compra complementaria con el contexto de la obra. El documento confirmado y los comprobantes posteriores tienen que poder reconstruirse.

**Compromiso por las 50 bolsas.** El ejemplo usa ARS 100 netos por bolsa, mismo período y moneda, sin descuentos. Se suma el compromiso de las OC incluidas, aun si son de dos proveedores. La columna anterior a la corrección se dedujo del código inicial. Las demás se comprobaron con datos de prueba.

| Momento | Proveedores de la obra | Multi-obra antes | Multi-obra corregido |
|---|---:|---:|---:|
| OC por 50, con 10 recibidas y 40 aún esperadas | ARS 5.000 | ARS 5.000 | ARS 5.000 |
| Se cierra el saldo de 40 | ARS 1.000 | ARS 5.000 | ARS 1.000 |
| Otra OC confirmada cubre las 40 al mismo precio | ARS 5.000 | ARS 9.000 | ARS 5.000 |

La diferencia de ARS 4.000 afectaba la lectura del compromiso. Los documentos de deuda y pago conservan sus importes. La OC inicial deja de aparecer entre las abiertas y la de reposición queda visible.

### Ya compré un martillo y tengo la factura

**Hoy.** El Tablero de compras ofrece Nueva solicitud y Nueva OC. Para la compra ya hecha existe **Finanzas de obra → Proveedores → Facturas de proveedor → Nueva factura → Costo directo**. En la carga manual en pesos, con los permisos y la cuenta correspondientes, existe **Emitir y pagar ahora**. La lectura asistida deja una revisión y un borrador.

**Propuesta.** Al entrar a Compras, ofrecer las acciones habilitadas según el punto de partida.

| Lo que necesito | Destino |
|---|---|
| Pedir materiales | Solicitud con obra y partida si ya se conocen. Aprovechar el dictado si está habilitado. |
| Comprar con proveedor elegido | OC directa cuando la política lo permite. Si exige solicitud o se alcanza el umbral, explicar el motivo antes de repetir la carga. |
| Registrar una factura que ya llegó | Abrir el alta de la obra. Revisar si corresponde a una o varias órdenes o a un costo directo. Mostrar cómo continúa al guardar. |

Las reglas de factura directa y de OC directa son distintas. El acceso rápido conserva los controles de proveedor, imputación, duplicados, monto y pago que correspondan a cada camino.

**Algo para evaluar sin desarrollo.** En **Configuración → Políticas → Compras → Atajos operativos** ya existen [opciones de la empresa](../../../../apps/web/features/procurement/components/company-procurement-settings-form.tsx#L318) para unir autorización y compromiso, confirmar al aprobar en los casos permitidos o preparar un borrador de factura al recibir. Vienen apagadas por defecto. Compararía una compra habitual con y sin el atajo pertinente en un entorno de prueba. El borrador requiere revisión y emisión para generar deuda. No se consultó ni cambió la configuración real.

### Me llama el proveedor y quiero explicarle el saldo

**Hoy.** El reporte de obra muestra el saldo y permite abrir OC desde el detalle de entregas. Tocar el nombre lleva al Directorio. En **Cuentas por pagar**, el bloque de antigüedad desglosa facturas y aplicaciones, pero el número es texto. Hay que localizar la obligación en la lista, donde sí se puede abrir.

**Propuesta.** Proveedor y obra → saldo por moneda → documentos abiertos → factura, nota, anticipo aplicado o pago → volver a la misma consulta. Ofrecer **Ver movimientos** por período y **Ver datos del contacto** como acciones distintas. Mostrar por separado el anticipo disponible y el aplicado. El saldo abierto de hoy puede incluir facturas anteriores al período consultado.

Un ejemplo de pérdida de contexto aparece en [Compras multi-obra](<../../../../apps/web/app/(app)/reportes/compras-multi-obra/page.tsx#L149>). La OC puede estar en USD, pero el número es texto y el enlace de la obra abre Proveedores sin moneda. Si también hay pesos, [el informe arranca en ARS](../../../../packages/services/src/reports/project-supplier-report.service.ts#L192). El salto más corto sería abrir la OC exacta, con permiso para verla, y volver a la misma fila.

Para negociar, la siguiente pregunta es cuánto se pagó por el mismo insumo. El análisis de desvíos ya muestra líneas de OC y su referencia presupuestaria. Un historial útil tendría que distinguir precio cotizado, acordado y facturado, fecha, unidad, impuestos y moneda. Evitar comparar presentaciones distintas o inferir que un contacto con dos roles tiene un único saldo. El reporte de proveedores excluye comprobantes de certificaciones de subcontrato.

### Cierro el mes y tengo que presentar el certificado

**Lo que se puede simplificar ahora.** En Avances del proyecto, **Por certificar** muestra una partida y su cantidad sugerida. Al abrirla se llega al listado general. Una partida de adenda puede obligar a buscar otra vez el presupuesto correcto. En el borrador se abre **Medir** por partida. El servicio ya permite guardar varias mediciones revisadas juntas.

**Recorrido propuesto.** Pendiente → elegir o retomar el borrador de ese presupuesto → confirmar período → revisar las partidas con avance y sus fuentes → guardar las elegidas → emitir por separado. Conservar las mediciones existentes que quedaron fuera de la selección. Mantener separados el avance físico, el importe certificado, los costos y la cobranza. El ejemplo del 20 % de avance de la reunión ilustra por qué uno solo de esos valores no alcanza.

**Lo que exige una prueba distinta.** Costo y venta comparten el árbol de partidas. La importación visible de Excel toma jerarquía y descripción. Una certificación se apoya en un presupuesto y sus partidas. No se identificó una correspondencia reutilizable con otra planilla contractual. Un segundo presupuesto aprobado para representar lo mismo alteraría la base de la obra.

1. Tomar de una obra pública cerrada el presupuesto interno, el pliego y dos certificados consecutivos aceptados. Trabajar con copias sin datos personales.
2. En el primer mes, distinguir cambios de nombre u orden de agrupaciones, divisiones, unidades o ponderaciones diferentes. Separar las equivalencias comprobables de las que requieren criterio del responsable.
3. En el segundo, reutilizar lo comprobado y revisar solo cambios, partidas nuevas, duplicadas o sin destino. Comparar anterior, período, acumulado y saldo por renglón y total en cada moneda con el certificado aceptado.
4. Si coinciden las mediciones y solo cambia la presentación, estudiar una salida con el formato oficial. Si cambia la valuación, resolver [Q-103](../../00-product/OPEN_QUESTIONS.md#q-103--correspondencia-entre-partidas-internas-y-planilla-del-comitente) antes de definir cálculos. La IA puede proponer coincidencias para revisar. La aceptación de la planilla sigue siendo una prueba humana.

## 3. Otras mejoras, en orden de dependencia

| Recorrido | Base disponible en Bloqer | Siguiente paso que probaría |
|---|---|---|
| Empresa → obra → aprobaciones | Resumen y Pendientes por rol, con accesos para cotizar, recibir y facturar. Cambiar de obra regresa al listado. | Conservar la selección de obra, búsqueda y orden al volver de aprobar o devolver. Mostrar el siguiente pendiente permitido. En celular distinguir la cola de la obra de la de empresa. |
| Presupuesto → cronograma → compra → caja | EDT y costos permite abrir documentos desde la partida. Cronograma muestra pedidos y entregas. Flujo de caja combina movimientos reales con proyecciones por vencimiento y permite simular atrasos. | Desde una tarea atrasada llegar a la OC y desde una cifra de caja a los vencimientos del mismo corte y moneda. Separar el plan original entregado al comitente, la proyección actual y lo pagado o cobrado. Para comparar meses contra el plan hace falta identificar qué versión fue aprobada. |
| Contratista → medir → pagar | El subcontrato muestra saldo a certificar. Aprobar el certificado genera factura en borrador. Emitirla genera la obligación. | Mostrar la liquidación y el próximo paso desde la fila del certificado. Del lado cliente, enlazar a certificaciones **de la obra** desde el contrato, sin atribuirle importes de otros contratos. |
| Foto, audio o Excel → revisión | Existen ingreso documental por lote, propuestas de lectura, recuperación de revisión y pedido por audio según configuración. El chat consulta datos y ofrece enlaces. | Empezar por una factura con un dato dudoso. Resaltar el dato, mostrar el original y llevar al borrador ya creado si se reintenta. Medir correcciones. Un pedido libre por WhatsApp y el envío de una OC por el canal son capacidades diferentes. |
| Tesorería → disponible → detalle | Hay cuentas, saldos por moneda, extractos y anticipo por OC. Cheque es un medio de pago. La transferencia interna exige la misma moneda. | Distinguir caja disponible, cheques en cartera y vencimientos. Validar el arranque desde saldos existentes en la razón social correcta. La cartera de cheques, cambio de divisas y operaciones entre sociedades requieren definiciones propias. |

**Dejaría para otra etapa** el ajuste automático por CAC, la cotización predeterminada del día y el acopio contra una lista de precios. En la conversación se explica que hay contratos a precio fijo y que el proveedor puede mantener su precio. Resulta más útil poder explicar un desvío que actualizar un importe sin pacto. El anticipo por OC tampoco define cómo descontar cantidades de una lista. Las menciones a contabilidades A/B y a una billetera quedaron fuera de las recomendaciones.

## 4. Qué tomaría como prueba de mejora

| Orden sugerido | Quién y caso | Resultado verificable |
|---|---|---|
| Primero · coherencia y acceso | Compras y Administración siguen las 50 bolsas antes del cierre, después, al reponer y, en una prueba separada, al reabrir. Jefe de obra abre sus órdenes con solo ese rol. | La obra, la empresa y sus descargas coinciden por proveedor y moneda. La entrega cerrada deja de reclamarse. El jefe consulta sin necesitar acceso al Directorio completo. |
| Después · trabajo diario | En una obra privada chica, Administración registra una factura sin OC, otra con OC y responde al proveedor que tiene un anticipo y una nota de crédito. | Una sola imputación por comprobante, saldo explicable hasta su origen y vuelta al mismo recorte. Registrar tiempos, búsquedas repetidas y veces que se pidió ayuda. |
| En paralelo · obra pública | El residente y Administración repiten dos cierres mensuales históricos. Incluir una adenda, una partida sin correspondencia y una que cambia de agrupación. | Se detecta lo ambiguo antes de emitir. El segundo mes permite conciliar cada renglón sin reconstruir la tabla ni trasladar automáticamente avance físico a pesos. |
| Luego · automatización | Una persona que no conoce los menús revisa un comprobante ambiguo, interrumpe y retoma. | Identifica qué falta, recupera el mismo borrador y puede explicar qué se guardó y qué todavía no tuvo efecto financiero. |

Usaría el mismo caso antes y después de cada mejora. Medir desde que llega el pedido o documento hasta obtener una respuesta verificable. Registrar si se recurrió a Excel para volver a cargar, conciliar o solo entregar el formato exigido. Una exportación obligatoria puede seguir siendo necesaria aunque se elimine la carga doble. No se midieron tiempos ni tasas de éxito en esta revisión.

## 5. Hallazgos para reproducir en Bloqer

Las prioridades siguientes miden el impacto del defecto. Las propuestas de las secciones anteriores expresan orden de producto. Solo GA-AG-12-012 recibió una corrección local. Los otros cuatro hallazgos siguen abiertos.

### GA-AG-12-012 · P1 · Compromiso de una OC con saldo cerrado en Compras multi-obra

Con el ejemplo de las 50 bolsas y acceso a las mismas obras, comparar los informes por obra y empresa. El hallazgo afecta un dato usado para decidir cuánto falta comprar. La [acción de cierre](<../../../../apps/web/app/(app)/proyectos/[id]/ordenes-compra/actions.ts#L343>) valida el contexto y solicita actualizar las lecturas. El [servicio](../../../../packages/services/src/procurement/purchase-order-closure.service.ts#L114) valida la revisión, guarda el [cierre y sus líneas](../../../../packages/database/prisma/schema.prisma#L4234) y conserva estado físico e importes originales.

- [Tablero](../../../../packages/services/src/procurement/project-procurement-hub.service.ts#L89) deja de contar esa entrega. [Proveedores de la obra](../../../../packages/services/src/reports/project-supplier-report.service.ts#L198) y [Análisis de compras](../../../../packages/services/src/reports/procurement-deviation.service.ts#L200) descuentan el cierre vigente.
- Antes de la corrección, [Compras multi-obra](../../../../packages/services/src/reports/procurement-deviation.service.ts#L519) sumaba el subtotal original y [OC abiertas](../../../../packages/services/src/reports/procurement-deviation.service.ts#L587) filtraba solo por estado físico. [Pantalla](<../../../../apps/web/app/(app)/reportes/compras-multi-obra/page.tsx#L114>), [CSV y Excel](../../../../packages/services/src/report-exports/report-export.service.ts#L2060) y [PDF](../../../../packages/report-pdf/src/report-pdf-export.service.tsx#L1472) comparten la fuente.
- Criterio de comparación en [D-155, consumidores](../PURCHASE_ORDER_PARTIAL_CLOSE_CONTRACT.md#9-concurrencia-recuperación-y-consumidores) y [fórmulas §§2–4](../../04-formulas/PURCHASE_ORDER_CLOSURE_FORMULAS.md). Ver la [verificación de esta corrección](#8-corrección-local-de-ga-ag-12-012).

### GA-AG-06-037 · P1 · Un selector puede impedir que el jefe consulte las órdenes

Con una obra accesible, Compras habilitado y solo el rol Jefe de obra, entrar en **Compras → Órdenes de compra**. La [matriz](../../../../packages/domain/src/permissions/matrix.ts#L163) y el [acceso de Compras](../../../../packages/services/src/procurement/procurement-access.ts#L9) permiten consultar. El [listado](<../../../../apps/web/app/(app)/proyectos/[id]/ordenes-compra/page.tsx#L74>) también prepara el alta. El [selector](../../../../packages/services/src/contact/contact.service.ts#L246) exige consultar Directorio y su rechazo deriva al tablero general. Revisar la misma dependencia en [Nueva OC](<../../../../apps/web/app/(app)/proyectos/[id]/ordenes-compra/nueva/page.tsx#L48>) y [solicitud enviada](<../../../../apps/web/app/(app)/proyectos/[id]/solicitudes-compra/[prId]/page.tsx#L122>). Separar lectura y alta, y evaluar un selector acotado como en [NAV-21](./2026-12-11-navegacion-multiobra.md). Comprobar también que otras obras y datos del Directorio sigan restringidos.

### GA-AG-12-013 · P2 · El enlace de proveedor puede terminar en página no encontrada

**Actualización del 16/12/2026.** [Corregido y revalidado en local con la cuenta corriente del proveedor](./2026-12-16-ag-09-cuenta-proveedor.md). Se conserva a continuación el diagnóstico original.

En Proveedores de la obra, Jefe de obra o Depósito con solo ese rol pueden [leer el informe](../../../../packages/services/src/reports/project-supplier-report.service.ts#L65). El [nombre siempre enlaza](../../../../apps/web/features/reports/project-supplier-table.tsx#L168) a una [ficha restringida](<../../../../apps/web/app/(app)/directorio/[id]/page.tsx#L38>). Mantener el nombre sin enlace cuando falta permiso o módulo, como en NAV-31. La [apertura de órdenes desde Entregas](../../../../apps/web/features/reports/supplier-delivery-evidence.tsx#L39) es independiente. Verificar también el caso autorizado. No se observó exposición de información restringida.

### GA-AG-06-038 · P2 · La política puede rechazar una OC recién al guardar

[Corregido y verificado en local con Nueva OC](./2026-12-15-ag-06-nueva-oc.md#9-corrección-y-verificación-local). Se conserva el diagnóstico original.

Con permiso de edición, fuentes habilitadas y OC directa desactivada, probar una compra bajo el umbral sin excepción. El [tablero](<../../../../apps/web/app/(app)/proyectos/[id]/compras/page.tsx#L121>) y el [alta](<../../../../apps/web/app/(app)/proyectos/[id]/ordenes-compra/page.tsx#L122>) ofrecen crearla. El [servicio](../../../../packages/services/src/procurement/purchase-order.service.ts#L725) aplica la [política](../../../../packages/services/src/procurement/procurement-policy.service.ts#L13) al guardar. Orientar a solicitud al inicio y preservar renglones revisables si cambia el importe. Probar por debajo, en el umbral y con emergencia habilitada y autorizada.

### GA-AG-06-039 · P2 · Indicaciones contradictorias sobre el cierre

[Guía §§9.2.1 y 9.4](../../GUIA_OPERATIVA_BLOQER_V2.md#921-cerrar-el-saldo-y-reabrir-una-oc), [BR-PUR-013](../../01-domain/BUSINESS_RULES.md#br-pur-013--cierre-parcial-de-oc), [estados §7](../../01-domain/STATE_MACHINES.md#purchaseorderclosure--cierre-independiente-del-estado-físico-d-155) e [índice](../../README.md) conservan referencias a la postergación D-128. La decisión posterior D-155 y la [ayuda](../../../../apps/web/features/help/lib/articles/planning-procurement.ts#L10) distinguen cerrar todo el remanente de elegir solo una parte. Se registra la diferencia documental. Para cerrar el hallazgo, cotejar la consulta de un operador y la respuesta del asistente con la ficha real.

## 6. Evidencia de las oportunidades

| Comparación | Referencias de la revisión local |
|---|---|
| Empresa, obra y próximas acciones | [Menú por rol](../../../../packages/services/src/project/project-workspace-nav.ts#L97) · [Cambiar de obra](../../../../apps/web/components/layout/project-workspace-sidebar.tsx#L110) · [Pendientes](../../../../packages/services/src/field/field-pending.service.ts#L731) · [filtros](../../../../apps/web/features/field/components/field-pending-inbox.tsx#L66) · [aprobar o devolver](../../../../apps/web/features/procurement/components/purchase-order-approval-actions.tsx#L65). D-087 y D-094 mantienen los pagos en Finanzas y sus avisos. |
| Compra parcial | [Adjudicación y edición](../../../../packages/services/src/procurement/purchase-request-to-po.service.ts#L528) · [cobertura por renglón](<../../../../apps/web/app/(app)/proyectos/[id]/solicitudes-compra/[prId]/page.tsx#L230>) · [cálculo de Materiales](../../../../packages/services/src/materials/project-materials-board.service.ts#L483) · [Pedir resto](../../../../packages/services/src/materials/materials-field.ts#L338). Comprobar que no haya otra cobertura. Un borrador de recepción o factura compartida activa puede bloquear el cierre. |
| Factura sin OC | [Destino de Nueva factura](<../../../../apps/web/app/(app)/proyectos/[id]/facturas-proveedor/page.tsx#L232>) · [permisos de origen](../../../../apps/web/features/ap/lib/project-invoice-sources.ts#L4) · [pago manual](../../../../apps/web/features/ap/components/supplier-invoice-form.tsx#L398) · [acción](<../../../../apps/web/app/(app)/proyectos/[id]/facturas-proveedor/actions.ts#L170>) · [emisión y efecto financiero](../../../../packages/services/src/ap/register-ap-expense.service.ts#L448). Mantener separada la revisión documental. |
| Proveedor y deuda | [Alcance del saldo](../../../../packages/services/src/reports/project-supplier-report.service.ts#L160) · [antigüedad](../../../../apps/web/features/aging/components/aging-table.tsx#L61) · [obligación](<../../../../apps/web/app/(app)/proyectos/[id]/cuentas-por-pagar/[payableId]/page.tsx#L130>) · [precios en desvíos](../../../../apps/web/features/reports/components/purchase-order-variance-table.tsx#L36). Los filtros de antigüedad no recortan la lista completa. [Estado de cuenta por proveedor](<../../../../apps/web/app/(app)/proyectos/[id]/anticipos-proveedor/page.tsx#L26>) abre solo anticipos. |
| Cliente y subcontratista | [Contrato y adendas](<../../../../apps/web/app/(app)/proyectos/[id]/contratos/[contractId]/page.tsx#L63>) · [certificado a cobro](<../../../../apps/web/app/(app)/proyectos/[id]/certificaciones/[certId]/page.tsx#L119>) · [subcontrato](<../../../../apps/web/app/(app)/proyectos/[id]/subcontratos/[subcontractId]/page.tsx#L162>) · [liquidación](<../../../../apps/web/app/(app)/proyectos/[id]/subcontratos/[subcontractId]/certificaciones/[certId]/page.tsx#L214>). Ver [Compra hasta pago §7](../../05-workflows/PURCHASE_TO_PAY.md) y [Certificar a cobrar](../../05-workflows/CERTIFY_TO_COLLECT.md). |
| Medición y pliego | [Por certificar](../../../../packages/services/src/reports/project-progress.service.ts#L818) → [listado](<../../../../apps/web/app/(app)/proyectos/[id]/certificaciones/page.tsx#L54>) → [Medir](../../../../apps/web/features/certifications/components/certification-measure-form.tsx#L84) → [acción](<../../../../apps/web/app/(app)/proyectos/[id]/certificaciones/actions.ts#L200>) → [validación](../../../../packages/validators/src/certification.ts#L53) → [guardado transaccional](../../../../packages/services/src/certification/certification-measurement.ts#L398). Una fila excluida expresamente puede quitar una medición existente. [Modelo](../../../../packages/database/prisma/schema.prisma#L1567) · [importación](<../../../../apps/web/app/(app)/proyectos/[id]/presupuestos/actions.ts#L260>) · [topes y dimensiones](../../02-modules/CERTIFICATIONS.md#10-reglas-de-negocio). |
| Control y caja | [Partida y documentos](../../../../apps/web/features/cost-control/components/wbs-item-drilldown.tsx#L320) · [abastecimiento por tarea](../../../../apps/web/features/schedule/components/schedule-procurement-details.tsx#L26) · [proyección y atraso](../../../../apps/web/features/project-cash-flow/components/project-cash-position-projection-panel.tsx#L72) · [fuentes y permisos](../../../../packages/services/src/project-cash-flow/project-cash-position-projection.service.ts#L154) · [transferencias](../../../../packages/services/src/treasury/internal-transfer.service.ts#L269) · [medios](../../../../packages/database/prisma/schema.prisma#L452). D-008 conserva la cotización manual. Una OC sin facturar no equivale a un vencimiento. |
| Asistencia | [Audio de pedido](../../../../apps/web/features/procurement/components/purchase-request-audio-assistant.tsx#L82) · [documentos por lote](../../../../apps/web/features/ap/components/document-intake-inbox.tsx#L98) · [consulta del chat](../../../../packages/services/src/ai/create-default-registry.ts#L30) · [alcance de WhatsApp](../../GUIA_OPERATIVA_BLOQER_V2.md#22-whatsapp-de-la-empresa). Las capacidades opcionales requieren configuración. |

## 7. Alcance y límites del diagnóstico inicial

Revisión selectiva de producto sobre `main` en `c34a9b71cfcc03aef8d8ddc41b6a271cd46c1b5b`, con árbol inicial limpio. Se cruzaron flujos de Compras, Directorio, contratos, finanzas y reportes. Codex coordinó el análisis de la reunión, el código, las pruebas y este informe. Hubo revisiones independientes de recorridos, datos y experiencia, más una segunda comprobación de los casos de compras, permisos y certificación. Antecedentes de alcance distinto en [navegación](./2026-12-11-navegacion-multiobra.md) y [factura para varias órdenes](./2026-12-02-factura-multi-oc.md).

**Reunión.** Notas y resumen aportados, transcripción de la sesión de Fathom de 63 minutos y revisión de pantallas seleccionadas. Los minutos de las secciones anteriores son de Fathom. En el audio local completo de 35:35 se distinguen la factura y el proveedor (00:00–04:25), contratos y diferencia entre avance y pesos (04:25–10:20), tesorería y permisos (10:20–13:40), asistencia y doble carga (13:40–21:10) y adopción y condiciones comerciales al final. La conversación sobre las bolsas (08:58) y las dos estructuras de presupuesto (09:56 en adelante) figura antes del inicio del archivo local. No se adjuntan datos privados, grabaciones ni enlaces de acceso a la reunión.

**Bloqer.** Inspección estática de rutas de escritorio y celular, componentes, permisos, acciones, validaciones, servicios, esquema y consumidores seleccionados. Se ejecutaron ocho archivos de pruebas locales con Node 22.23.2. Pasaron **65 casos**, sin fallos, cancelaciones ni omisiones.

| Desde | Comando reproducible |
|---|---|
| `packages/services` · 57 casos | `node --import tsx --test --test-reporter=spec src/procurement/purchase-order-closure-calc.test.ts src/procurement/procurement-policy.test.ts src/certification/certification-measurement-pure.test.ts src/reports/project-supplier-report-pure.test.ts src/project-cash-flow/project-cash-position-projection-pure.test.ts src/schedule/schedule-procurement.test.ts src/finance/obligation-balance.test.ts` |
| `apps/web` · 8 casos | `node --import ../../packages/services/node_modules/tsx/dist/loader.mjs --test --test-reporter=spec features/procurement/lib/purchase-request-award-selection.test.ts` |

Las pruebas cubren fórmulas de cierre, política de compras, adjudicación, saldos, sugerencias de medición, proveedores, abastecimiento y proyección. No reproducen el consolidado con cierre ni el recorrido con sesión de Jefe de obra. No se ejecutaron integración con base de datos, pruebas en navegador de Bloqer, CI, despliegue, auditoría de accesibilidad ni validación con operadores. La revisión de Lebane corresponde a una demo guiada. No permite concluir qué producto requiere menos clics ni estimar ahorro mensual.

El diagnóstico inicial solo registró el informe, las referencias, la pregunta de producto y las notas del hallazgo documental. La prueba del acceso con el rol mínimo y la aceptación del formato oficial con dos períodos históricos siguen pendientes.

## 8. Corrección local de GA-AG-12-012

**15/12/2026 · Base `main c34a9b71` · Cambio local sin publicar.** Se corrigió únicamente el compromiso de Compras multi-obra y la actualización de los reportes afectados. Las pantallas y los otros cuatro hallazgos quedan fuera de esta intervención.

**Reproducción.** Con un pedido neto de ARS 1.000 y una recepción por ARS 600, el consolidado conservaba ARS 1.000 después de cerrar el remanente. La prueba de integración falló por esos ARS 400. Una segunda prueba detectó que la acción de cierre omitía actualizar el reporte de empresa.

**Corrección.** El [cálculo compartido](../../../../packages/services/src/reports/procurement-deviation.service.ts#L74) toma el subtotal neto retenido de cada línea con cierre activo. Al reabrir recupera el subtotal original. El [listado de abiertas](../../../../packages/services/src/reports/procurement-deviation.service.ts#L587) descarta cierres activos antes de limitar las filas. [Compras actualiza los tres reportes](../../../../apps/web/features/procurement/lib/revalidate-procurement-paths.ts#L9). Se actualizaron la guía §13.2, la ayuda de Reportes de empresa y el índice de conocimiento.

| Comprobación | Resultado |
|---|---|
| [Cierre y reapertura con deuda emitida](../../../../packages/services/src/procurement/purchase-order-closure.live.test.ts#L101) | Compromiso de ARS 1.000 → 600 → 1.000 y órdenes abiertas 1 → 0 → 1. Factura por ARS 800, pago en cero y recepción intactos. |
| [50 bolsas en una obra](../../../../packages/services/src/procurement/purchase-order-closure.live.test.ts#L136) | Dos renglones con IVA y dos proveedores. Con el rol Depósito, obra y empresa concuerdan por proveedor. Solo queda abierta la reposición. CSV y Excel coinciden fila por fila y mantienen ocultos los importes sin permiso. |
| [Límite de 200](../../../../packages/services/src/procurement/purchase-order-closure.live.test.ts#L187) | Una OC cerrada sin recepciones aporta cero. Las otras 200 siguen visibles, sin aviso de recorte. Compromisos de ARS 199 y USD 1 separados. |
| [Acciones web](../../../../apps/web/features/procurement/lib/procurement-actions.test.ts#L118) y [PDF](../../../../packages/report-pdf/src/report-valuation.test.tsx#L145) | Se verificaron las rutas actualizadas al cerrar y reabrir. Se generó un PDF local con datos simulados del reporte y se comprobaron las filas entregadas al generador, incluida la única OC abierta. |

**Verificación de la corrección.** Pasaron 75 casos locales y 6 de integración distintos, sin fallos ni omisiones en la verificación final. Se cuentan por separado de la auditoría inicial. El entorno SQL de desarrollo se preparó con las migraciones del repositorio. Al terminar se comprobaron cero organizaciones y cero órdenes, se retiró la base descartable y se confirmó su ausencia.

- En `packages/services` pasaron 24 casos de cierre, acceso de Compras, proveedores, permisos de reportes, CSV y valuación de exportaciones. En SQL se seleccionaron `closes only the unreceived` y `GA-AG-12-012` en `purchase-order-closure.live.test.ts`, más `groups multi-project procurement`, `applies the purchase date filter` y `keeps the supplier slice` en [operational-reports-audit.live.test.ts](../../../../packages/services/src/reports/operational-reports-audit.live.test.ts#L268).
- En `apps/web` pasaron 10 pruebas de acciones de Compras y 36 de ayuda. En `packages/report-pdf` pasaron las 5 de `report-valuation.test.tsx`. Los tres paquetes pasaron `tsc --noEmit --incremental false`. El índice de ayuda pasó `check-docs-index`.
- El revisor independiente de verificación inspeccionó el cálculo, los permisos, la invalidación y las regresiones iniciales de cierre y reposición. Sin observaciones bloqueantes. La prueba del límite y la generación del PDF se comprobaron por separado. Quedan sin verificar el navegador, los envíos programados, la aceptación de operadores, CI y producción.
