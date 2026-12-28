# Certificaciones de avance

## 1. Objetivo
Emitir al cliente el documento que reconoce **avance físico** y **avance económico** por ítem del presupuesto, habilitando facturación y generando deuda (`Receivable`) cuando corresponda ([D-003], [D-004]).

## 2. Usuarios y roles que lo usan
- **PM**, **FINANCE**, **ADMIN**, **OWNER**, **SALES** (emisión factura posterior).

## 3. Problema que resuelve
Es el vínculo formal entre obra ejecutada y cobro; sin certificación ordenada no hay control de sobrecertificación ni histórico.

## 4. Datos que consume (inputs)
- **Project** tipo público/privado.
- **Budget** aprobado/cerrado y una única base. Según D-168, cada línea corresponde a una partida operativa con **CostItem** o a una **ContractSheetItem** del contrato de cliente.
- Período medido (`periodStart` y `periodEnd`) y fecha de emisión del certificado (`issueDate`).

## 5. Datos que produce (outputs)
- **Certification** + **CertificationLine** con `% físico` del periodo y `$ económico`.
- `status` documental y **`payment_status` financiero derivado** (AR / cobranzas; [BR-CERT-PAYMENT-001]).
- Eventos hacia facturación y AR (sin estado de ciclo `PAID` en la certificación).
- Acumulados por ítem para validar techos.

## 6. Entidades principales
- **Certification**, **CertificationLine**, **ContractSheet**, **ContractSheetItem**, **ContractSheetLink**. Ver [ERD técnico](../08-architecture/TECHNICAL_ERD.md).

## 7. Estados y transiciones
Ver [`STATE_MACHINES.md`](../01-domain/STATE_MACHINES.md) § Certification.

## 8. Acciones disponibles
- Definir la modalidad de toda la obra (D-169). La elección se mantiene para presupuestos adicionales y adendas.
- Crear borrador con líneas por ítem.
- Eliminar un borrador vacío nunca emitido con importe cero, sin partidas, documentos ni facturas, previa confirmación de notas. La auditoría se conserva.
- Emitir con la fecha que figura en el certificado original. La fecha queda fija desde `ISSUED`.
- Marcar aprobación o rechazo del cliente (`APPROVED` / `REJECTED`).
- **Facturar:** emite **`SalesInvoice`** vinculada; **`Certification.status` no incluye `INVOICED`** ([BR-CERT-007]) — “¿facturada?” = existe factura/AR vinculada; impacto financiero AR + recálculo de `payment_status` (eventos `receivable.payment_status_recalculated` / flujo en [`EVENTS_AND_AUTOMATIONS.md`](../01-domain/EVENTS_AND_AUTOMATIONS.md)).
- Anular con motivo (`CANCELLED`).

## 9. Pantallas y vistas necesarias
- En **Certificaciones de cliente**, **Planilla contractual** permite revisar el XLSX y confirmar la adjudicación o una versión completa por adenda. La modalidad se define una vez por proyecto. El fin de período determina la versión contractual. En **Medición contractual** se revisan partidas, sugerencias comparables del libro y actas XLSX. La consulta de un PDF sólo aporta evidencia. El operador confirma cada selección por separado de la emisión.
- Los controles de EDT, compras y recepciones siguientes corresponden a la base operativa.
- Planilla compacta con una fila por partida, padres EDT desplegables (no medibles), búsqueda por código/nombre y totales/acciones sobre la tabla. La búsqueda conserva los ancestros y abre las coincidencias. El encabezado (período y notas) se edita en diálogo.
- **Medir** propone el avance físico aprobado hasta el fin del período pendiente de certificar. Se muestran anteriores, este certificado, acumulado y saldo. La sugerencia y el importe se pueden revisar y modificar mediante la cantidad; abrir el diálogo no guarda ni incluye una partida. Una medición existente conserva sus valores y su precio de venta snapshot.
- **Compras** y **Recepciones** son alternativas explícitas: porcentaje de costo comprado/recibido sobre costo presupuestado, convertido a cantidad contractual pendiente y valorizado al PU de venta. No se copian costos como ingresos ni se modifica automáticamente el % físico al elegir estas alternativas. Fuente, fecha de corte y ausencia de datos se muestran al usuario. Físico y económico siguen independientes (D-003).
- Recorrido de solo lectura: medir, emitir, aprobar, emitir factura, cobrar. Aprobar no elige caja, banco ni cuenta contable. La factura abre Clientes / Ingresos por obras; la cobranza debita la cuenta de tesorería elegida y acredita Clientes.
- Editor de líneas ya emitidas con columnas: ítem, % periodo, % acumulado, $ periodo, $ acumulado, techo presupuesto; indicador de **`status`** y de **`payment_status`** (derivado, solo lectura en flujo normal).
- Alertas y bloqueo de exceso acumulado de cantidad o físico en cualquier tipo de obra (D-119).
- Histórico por proyecto.

### Fechas de certificados anteriores

El borrador admite períodos anteriores. El fin del período determina la versión de la planilla contractual, el corte del libro de obra y el mes del importe certificado en R-012. Al emitir, **Fecha de emisión del certificado** propone el día actual en la zona horaria de la organización. Se puede elegir una fecha anterior. El servicio rechaza fechas inexistentes o futuras. Guarda la fecha documental en `Certification.issueDate` y en el evento `certification.issued`. Los campos de creación y el instante de auditoría conservan la fecha y hora de la operación en Bloqer.

Para reconstruir varios meses conviene cargar y emitir primero el más antiguo. Cada medición toma como anterior lo emitido y aprobado en los demás certificados. La numeración interna sigue el orden de alta. Si hay certificados posteriores, revisá los antecedentes antes de seguir. El circuito mantiene los límites acumulados y la verificación de adendas vigentes.

### Referencias UX evaluadas (2026-10-22)

- [Procore: owner invoice](https://support.procore.com/products/online/user-guide/project-level/prime-contracts/tutorials/create-an-owner-invoice): separación de valores anteriores, período y acumulado; sugerencias revisables sobre la planilla contractual.
- [Autodesk Build: payment application variables](https://help.autodesk.com/cloudhelp/ENG/Build-Cost/files/setup-cost/manage-documents-in-cost/variables/Cost_Payment_Application_Variables.html): distinguir monto previo, actual y acumulado en mediciones periódicas.
- [Odoo: analytic accounting](https://www.odoo.com/documentation/19.0/applications/finance/accounting/reporting/analytic_accounting.html): conservar atribución analítica al proyecto aun cuando tesorería sea de la empresa.

Se adoptan esos criterios de presentación y trazabilidad con las entidades y reglas de Bloqer. No se agregan retenciones, valuación automática de acopios ni conversión entre monedas: requieren sus decisiones de producto correspondientes.

## 10. Reglas de negocio
- **D-168** mantiene el importe adjudicado de cada partida por el porcentaje económico del período. Se señalan diferencias de redondeo sin distribuirlas. Se verifican el anterior y los saldos por código al guardar y emitir.
- **BR-CERT-007**: sin estado `INVOICED` en `Certification.status`; facturación = vínculo a `SalesInvoice`/`Receivable` ([`BUSINESS_RULES.md`](../01-domain/BUSINESS_RULES.md)).
- **BR-CERT-PAYMENT-001**: `payment_status` derivado de receivables y cobranzas; no es parte del `status` de ciclo; recálculo vía `receivable.payment_status_recalculated` / `receivable.overdue_detected` según [`EVENTS_AND_AUTOMATIONS.md`](../01-domain/EVENTS_AND_AUTOMATIONS.md).
- **BR-CERT-002**: guardar y emitir bloquean cantidad acumulada superior al presupuesto vigente en **PUBLIC y PRIVATE** ([D-119]).
- **BR-CERT-002b**: guardar y emitir bloquean físico acumulado superior a 100%, sin excepción por nota ([D-119]).
- **BR-CERT-003**: físico y económico independientes por línea ([D-003]).

## 11. Validaciones
- Certificación solo si existe budget `APPROVED`/`CLOSED` ([BR-CERT-001]).
- Número correlativo según política ([Q-002]).

## 12. Fórmulas relacionadas
- [`../04-formulas/CERTIFICATION_FORMULAS.md`](../04-formulas/CERTIFICATION_FORMULAS.md), [`PROGRESS_FORMULAS.md`](../04-formulas/PROGRESS_FORMULAS.md).

## 13. Casos borde
- Rectificación de lo certificado: no hay un procedimiento de certificación negativa habilitado. Se conserva el contrato de cantidades no negativas; cualquier excepción requiere diseño y aprobación previos fuera de AG-08 (D-132).
- Anticipos financieros vs certificación física: documentar en notas.

## 14. Reportes relacionados
- Hub proyecto → **Certificaciones**: R-012 (serie mensual certificado / facturado / cobrado), R-002 (curvas de avance), R-CERT-01/02/03; `payment_status` **derivado** de AR/cobranzas ([BR-CERT-007]); export CSV `certificaciones.csv`.
- Aging AR (R-007) en finanzas / cuentas por cobrar del proyecto.

### Baseline venta vs certificado

En modalidad oficial la base de venta es la planilla vigente. Cada presupuesto sin planilla aporta costos y ejecución física, sin sumar su cotización a la venta. En la modalidad Bloqer se usa la venta por ítem operativo. El acumulado viene de `CertificationLine`. R-012 compara por código contractual entre vigencias o por partida WBS. R-002 mantiene la referencia operativa para el avance físico. El control de costos incorpora los certificados contractuales al total del presupuesto sin repartir ingresos por los vínculos informativos.

## 15. Relación con otros módulos
- **Presupuestos**, **Ventas/Facturación**, **Tesorería/Cobranzas**, **Contratos**.

## 16. Permisos
Solo ADMIN y OWNER definen o modifican la modalidad y eliminan borradores vacíos. La primera publicación o emisión fija la modalidad. Los antecedentes mixtos requieren revisión. Para publicar se requiere administración o propiedad con aprobación de Contratos, edición de Certificaciones y consulta de Presupuestos. Medir contra el contrato requiere consultar Contratos y editar Certificaciones en la obra y empresa habilitadas.
PM emite; FINANCE factura; ADMIN anula.

## 17. Eventos disparados / consumidos
- `certification.*` ([`EVENTS_AND_AUTOMATIONS.md`](../01-domain/EVENTS_AND_AUTOMATIONS.md)).

## 18. Fase de implementación
**Fase 1**.

## 19. Preguntas abiertas
- [Q-103](../00-product/OPEN_QUESTIONS.md#q-103--correspondencia-entre-partidas-internas-y-planilla-del-comitente) para antecedentes de Oficina, recuperos y cambios de cómputo de partidas ya medidas.
- Retenciones acumuladas fondo de reparo ([Q-023]).

## Hallazgo — AG-08: negativos sin procedimiento autorizado

Contradicción resuelta por D-132/Q-079: el Owner aprobó conservar el flujo no negativo y tratar cualquier rectificación con diseño previo separado. La frase original no constituía un procedimiento autorizado. No se habilitan negativos, se prometen nuevas funciones ni se alteran históricos por inferencia. Corregir el bypass de validación del servicio forma parte del lote actual.
