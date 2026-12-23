# Nueva factura de obra y Compras · 15/12/2026

**Estado al cierre.** Los siete hallazgos se corrigieron y verificaron en local. Pasaron 1.037 pruebas, incluidas 143 de integración con PostgreSQL descartable. El diagnóstico inicial se conserva en las secciones 1 a 4. [Correcciones, evidencia y límites](#5-correcciones-y-verificación-local). Sin publicación.

## 1. Encargo y base

Diagnóstico local de AG-09 y su conexión con AG-06 en `main`, HEAD `1995294ac2b8e3f898f1dc55257264cc6d417baa`. Se incluyeron las modificaciones y archivos nuevos de Compras y Facturas ya presentes al iniciar, según `git diff HEAD` y `git status`. Se contrastó la base con `git show`. Antecedentes del [tablero de Compras](./2026-12-15-ag-06-tablero-compras.md), [factura consolidada](./2026-12-02-factura-multi-oc.md) y [alcance de empresa](./2026-11-05-ag-09-ar-ap-payments.md#ga-ag-09-001--ámbito-de-empresa-obra-y-acceso-corporativo).

## 2. Alcance y recorrido

Se contrastaron [facturas y pagos](../../02-modules/EXPENSES_AND_PAYMENTS.md), [órdenes y recepciones](../../02-modules/PURCHASE_ORDERS_AND_RECEIPTS.md), [Q-062](../SUPPLIER_INVOICE_MULTI_PO_PROPOSAL.md), [alcance por empresa](../TENANT_COMPANY_SCOPING.md) y D-067, D-092, D-102, D-108 y D-112. Las rutas de código parten de la raíz.

- **Selección.** [Nueva factura](<../../../../apps/web/app/(app)/proyectos/[id]/facturas-proveedor/page.tsx#L133>) comprueba permisos, módulos y empresa de sesión u obra. [El servicio](../../../../packages/services/src/procurement/purchase-order.service.ts#L297) consulta las órdenes autorizadas. El formulario restringe ARS y proveedor, descarta respuestas tardías y reinicia el reparto al cambiar cantidades.
- **Guardado.** Las [acciones](<../../../../apps/web/app/(app)/proyectos/[id]/facturas-proveedor/actions.ts#L158>) reconstruyen la sesión y pasan por los [validadores](../../../../packages/validators/src/ap.ts). Una OC usa la cabecera de la factura. Con varias, [el servicio](../../../../packages/services/src/ap/project-order-invoice.service.ts#L59) vuelve a obtener las líneas dentro del alcance y controla el total. Se verifican partidas, [recepciones y reservas](../../../../packages/services/src/ap/invoice-order-allocations.ts#L90) antes de escribir [factura, líneas y reparto](../../../../packages/database/prisma/schema.prisma#L2156). La emisión genera una cuenta por pagar común.
- **Retorno a Compras.** Las acciones revalidan las [rutas de obra](../../../../apps/web/lib/revalidate-project-paths.ts#L5). El seguimiento y el selector comparten el [resumen por orden](../../../../packages/services/src/ap/supplier-invoice-from-po.service.ts#L222), que separa recibido, facturado y reservado en borradores.

## 3. Hallazgos y correcciones recomendadas en el diagnóstico inicial

### Prioridad para publicar

1. **GA-AG-09-031 · P0 · Alcance por obra.** El [listado](../../../../packages/services/src/ap/supplier-invoice.service.ts#L541) incorpora al final el [filtro de clase](../../../../packages/services/src/finance/document-class.service.ts#L96). «Costo directo de obra» sustituye la obra exacta por cualquier obra. Una persona autorizada sólo en A puede recibir resúmenes de B de la misma empresa. [El control posterior](../../../../packages/services/src/ap/ap-integrity.ts#L90) revisa las relaciones del comprobante, pero no su coincidencia con la obra solicitada. La [exportación](../../../../packages/services/src/report-exports/operational-list-export.service.ts#L116) reutiliza esa consulta. La clase corporativa también cambia el alcance y «Compra comprometida» puede reemplazar la búsqueda por proveedor o código. Usar condiciones independientes con AND y limitar las clases válidas para cada pantalla. Confirmado por código previo al rediseño. Sin evidencia de accesos reales en producción.
2. **GA-AG-09-001 · P1 · Empresa en obra compartida.** Se reabre el alcance de proveedores. [Facturas y conteos](../../../../packages/services/src/ap/supplier-invoice.service.ts#L523), [cuentas por pagar](../../../../packages/services/src/ap/payable.service.ts#L137) y [pagos](../../../../packages/services/src/ap/payment.service.ts#L103) consultan la obra y organización sin filtrar la empresa antes de paginar. Si una fila de B cae en la página de A, el control la rechaza y [la pantalla](<../../../../apps/web/app/(app)/proyectos/[id]/facturas-proveedor/page.tsx#L98>) puede devolver 404 antes del alta. Si queda en otra página, infla el conteo. Con acceso global autorizado, las facturas de igual número y proveedor carecen de razón social en el listado. Filtrar antes de contar, mantener los controles por fila e identificar la sociedad en el consolidado como en Compras. Confirmado por código previo al cambio.
3. **GA-AG-09-032 · P1 · Se reemplaza la carga manual.** Reproducido en la vista local de Codex con datos ficticios. En OC-012 se cargaron a mano 2 bolsas a $9.000, IVA 21 % e IIBB 3 %. Total $22.320. Al agregar OC-009, esperar la carga y quitarla, quedaron 10 bolsas y $111.600 con Guardar habilitado. No se pulsó «Traer líneas pendientes» ni se guardó. [La transición nueva](../../../../apps/web/features/ap/components/supplier-invoice-form.tsx#L369) termina importando el pendiente al volver a una OC. Preservar la edición original o pedir conformidad antes de reemplazarla.

### Consistencia entre Compras y Facturas

4. **GA-AG-09-033 · P2 · Cantidades sin conciliar.** Con una orden, el [selector](../../../../apps/web/features/ap/components/received-order-line-picker.tsx#L115) omite el aviso de [Compras](../../../../apps/web/features/procurement/components/po-billing-next-step-panel.tsx#L71) sobre facturas sin vínculo por línea. Con 10 unidades recibidas a $100, sin impuestos, y $400 facturados sólo por cabecera, quedan $600 por importe pero [se pueden sugerir 10 unidades](../../../../packages/services/src/ap/supplier-invoice-from-po-pure.ts#L153). Advertir antes de importar y conservar la revisión manual. Caso deducido del cálculo existente.
5. **GA-AG-09-034 · P2 · Remanente de una consolidada.** Tras reservar 3 de 10 unidades en una factura de varias órdenes, el alta de una OC permite escribir el saldo a mano. [El servidor](../../../../packages/services/src/ap/invoice-order-allocations.ts#L79) exige en ese caso identificar el ítem y su partida. Informarlo al elegir la OC y guiar a «Traer líneas pendientes». Contrato previo comprobado en código.
6. **GA-AG-06-045 · P2 · Pago compartido.** En una consolidada saldada, el resumen evita duplicar el pago común. La [prueba SQL](../../../../packages/services/src/procurement/procurement-orders-audit.live.test.ts#L1341) comprueba una OC saldada con importe pagado individual cero. El [panel](../../../../apps/web/features/procurement/components/po-billing-next-step-panel.tsx#L54) y el [selector](../../../../apps/web/features/ap/components/received-order-line-picker.tsx#L141) pueden inducir a interpretar que falta pagar. Indicar que el pago corresponde a la factura compartida y vincular su cuenta según permisos. Mantener el cálculo.
7. **GA-AG-06-046 · P2 · Acción sobre borrador.** En una OC con saldo y sólo un borrador manual o consolidado parcial, [Actualizar borrador](../../../../apps/web/features/procurement/components/po-billing-next-step-panel.tsx#L117) puede crear otro por el remanente. El resumen encuentra cualquier borrador y [el comando](../../../../packages/services/src/ap/supplier-invoice-from-po.service.ts#L677) actualiza únicamente uno automático de esa OC. Distinguir «Registrar saldo pendiente» de la actualización. Evidencia de código previo. No se observó doble reserva.

**Riesgo por comprobar.** Con más de cinco órdenes, probar Enter en el [buscador](../../../../apps/web/features/ap/components/received-order-line-picker.tsx#L82) con una factura válida y las acciones simuladas. El campo pertenece al formulario de guardado. Comprobar que buscar nunca lo envíe. No se contó como incidente confirmado.

## 4. Verificación y límites del diagnóstico inicial

Se ejecutaron **954 pruebas locales distintas**, sin fallos ni omisiones del ejecutor. Los casos que ya pasan no cubren todos los hallazgos.

| Entorno | Aprobadas | Selección con Node, TypeScript y `--test` |
|---|---:|---|
| Web | 314 | Compras, facturas, finanzas, documentos, ayuda y contexto de obra. Incluye selección, respuestas tardías, vínculos, reparto y permisos. |
| Servicios | 513 | 505 de AP, Compras, acceso a proyectos y membresías sin SQL, más 8 de exportación de listados con servicios simulados. |
| PostgreSQL 16.16 local descartable | 127 | `ap-platform-audit`, `procurement-platform-audit` y `procurement-orders-audit` con sufijo `.live.test.ts`, en serie. Empresas A/B, global y organización ajena, alta ambigua, OC con igual número, rechazos cruzados, reserva por línea, reintentos, pago común y reversión por fondos insuficientes. |

Se verificó la identidad de la instancia temporal antes de probar. Se usaron el esquema existente y datos sintéticos. La instancia se detuvo y retiró. La [prueba de alta compartida](../../../../packages/services/src/ap/ap-platform-audit.live.test.ts#L562) comprueba la escritura y carece de comprobaciones de paginación posterior. La reproducción en navegador usó el formulario local con acciones simuladas, sin guardar ni pagar. No se ejecutaron CI, portal autenticado, integraciones externas o pruebas con clientes.

Revisiones separadas de contratos, datos, experiencia y verificación independiente. Se contrastaron los hallazgos con los servicios y la interfaz. Sólo se agregan este diagnóstico y su entrada en el registro. Sin correcciones, cambios de ERD, publicación ni efecto en guía, ayuda o IA.

**Próximo cierre verificable.** Repetir listado, búsqueda, conteos y exportación de dos obras con membresías distintas y de una obra compartida con dos empresas, mismo proveedor y números repetidos. Verificar que los importes manuales sobrevivan al cambio de selección. Después, comprobar el remanente, el borrador y el pago compartido desde ambas OC.

## 5. Correcciones y verificación local

Segundo corte del 15/12/2026 a pedido del usuario sobre la misma revisión base y el árbol local. Sin cambios al modelo de datos ni a las migraciones. No se publicó ni se accedió a bases de clientes.

| Hallazgo | Resultado y evidencia |
|---|---|
| GA-AG-09-031 | La clase se combina con la búsqueda mediante AND sin sustituir la obra autorizada. En la prueba de [lecturas y exportaciones](../../../../packages/services/src/ap/ap-platform-audit.live.test.ts), un usuario de Compras con membresía limitada ve sólo su obra. Se verificaron el código, proveedor, clases incompatibles, lectura de Excel y exclusión de facturas corporativas. |
| GA-AG-09-001 | [El alcance de lectura](../../../../packages/services/src/ap/ap-integrity.ts) se resuelve antes de paginar y contar facturas, cuentas por pagar y pagos. Una obra compartida con dos empresas y el mismo número de factura dio dos filas en el consolidado, identificadas por razón social. Cada acceso individual vio sólo su comprobante para ese código. Los saldos pendientes fueron 60 y 160, y 220 para el acceso global. Se verificaron también el tablero móvil de cuentas, la presentación en tabla y tarjetas y los [archivos consolidados](../../../../packages/report-pdf/src/operational-list-pdf-layout.test.tsx). |
| GA-AG-09-032 | El [formulario](../../../../apps/web/features/ap/components/supplier-invoice-form.tsx) conserva la edición manual al volver a la misma OC y evita duplicar conceptos al desvincular una partida. En la vista local de Codex, las 2 bolsas a $9.000 conservaron su total de $22.320 tras marcar y quitar otra orden. La [regresión del envío](../../../../apps/web/features/ap/lib/supplier-invoice-document-ui.test.ts) comprueba también los datos entregados a la acción simulada. |
| GA-AG-09-033 | El [selector](../../../../apps/web/features/ap/components/received-order-line-picker.tsx) avisa antes de importar si quedan importes sin conciliar por renglón. Con seis órdenes, se verificó además que Enter en el buscador mantiene la selección y no envía el formulario. |
| GA-AG-09-034 | Para facturar el saldo de una orden de una consolidada activa, el formulario guía a **Traer líneas pendientes** y comprueba vínculo, partida y cantidad acumulada antes de enviar. En navegador, 3 de 10 unidades ya facturadas dejaron 7 disponibles. Se rechazaron 8 y se habilitó guardar con 5. |
| GA-AG-06-045 | [Compras y Facturas](../../../../apps/web/features/procurement/components/order-payment-summary.tsx) identifican el pago común sin duplicar el importe. Los enlaces a la cuenta por pagar dependen de los permisos. Se probó la reserva de dos órdenes, una única obligación y la liberación al anular en [integración SQL](../../../../packages/services/src/procurement/procurement-orders-audit.live.test.ts). |
| GA-AG-06-046 | **Registrar saldo pendiente** prepara un borrador separado. **Actualizar borrador** requiere el automático compatible, sin edición guardada. Si el destino cambió se detiene la operación. [Regresiones del panel y actualización concurrente](../../../../packages/services/src/procurement/procurement-platform-audit.live.test.ts). |

Se intentó combinar dos OC del mismo proveedor de empresas diferentes en una obra compartida y de obras diferentes en una empresa. Ambas operaciones se rechazaron sin factura, reserva, cuenta por pagar, pago ni movimiento de caja. Con la misma clave y dos órdenes válidas se reservaron únicamente las cantidades solicitadas.

### Pruebas finales

Ejecución local con Node, cargador TypeScript y `--test`. El recuento excluye las repeticiones de desarrollo, la revisión independiente y las pruebas del diagnóstico inicial. Cero fallos y cero omisiones en los lotes finales.

| Ámbito | Casos | Selección |
|---|---:|---|
| Web | 329 | Compras, AP, Finanzas, documentos, ayuda, contexto de obra y rutas de exportación operativa. |
| Servicios sin SQL | 555 | AP y Compras, aislamiento de proyecto, sesión, notas de empresa, listados y filtros de exportación. |
| PostgreSQL 16.16 descartable | 143 | `ap-platform-audit`, `procurement-orders-audit`, `procurement-platform-audit` y `operational-reports-audit` con sufijo `.live.test.ts`. Se verificó la identidad local antes de cada ejecución y se retiró la instancia al terminar. |
| PDF | 10 | Diseño de listados, filtros y documentos de OC. |

TypeScript sin emisión en web, servicios y PDF, ESLint y comprobación del índice de ayuda aprobados. Se actualizaron la [Guía Operativa](../../GUIA_OPERATIVA_BLOQER_V2.md), la ayuda de [Compras](../../../../apps/web/features/help/lib/articles/planning-procurement.ts) y [Finanzas](../../../../apps/web/features/help/lib/articles/finance.ts), y el índice de Bloqer AI. La revisión independiente repitió 110 pruebas sin bloqueantes en los siete puntos.

La verificación en el navegador de Codex usó el formulario local con datos ficticios y acciones simuladas. La persistencia y el aislamiento se comprobaron por separado en PostgreSQL local. Quedan fuera de esta corrida la sesión autenticada de punta a punta, los proveedores externos, CI y producción.
