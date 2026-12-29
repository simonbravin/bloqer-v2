# AG-08 · Certificaciones de obra y circuito de cobro

## 1. Encargo y base

El 28/12/2026, Codex revisó y corrigió el cambio de Certificaciones antes del commit. Rama `main`, HEAD `b4f6eb1f`. El inventario de `git diff --name-only c6b527ea..b4f6eb1f` abarcó 147 archivos de cinco commits. Se siguieron los recorridos de certificación y sus consumidores, sin auditar cada funcionalidad de esos commits ni toda la plataforma.

La revisión final corresponde al árbol local sobre ese HEAD. Las modificaciones de esta corrida se concentran en los recorridos de las secciones 3 a 5, sus pruebas y este registro. El archivo sin seguimiento `packages/ai/src/document-extraction/contract-certificate-production.live.test.ts` ya existía y quedó fuera de la intervención y de la ejecución.

## 2. Fuentes y alcance

- [Certificaciones, secciones 2 a 14](../../02-modules/CERTIFICATIONS.md), [contratos y adendas](../../02-modules/CONTRACTS_AND_ADDENDUMS.md) y [decisiones D-168 y D-169](../../00-product/DECISION_LOG.md). Modalidad por obra, importes adjudicados y mediciones históricas.
- [Modelo monetario D-053](../../03-finance/MONEY_MODEL.md), [estados](../../01-domain/STATE_MACHINES.md), [ERD técnico](../TECHNICAL_ERD.md) y [reportes](../../02-modules/REPORTING.md). Topes BR-CERT-002 y BR-CERT-002b, pendientes, facturación y caja.
- [Antecedente AG-08](./2026-11-05-ag-08-certifications-subcontracts.md). Se volvieron a probar permisos, pertenencia, topes y conexiones financieras. Se excluyeron los recorridos independientes de subcontratos y de chat general.

Se inspeccionaron el contrato de la interfaz con las acciones, las validaciones, el esquema y la lectura posterior. La integración cubrió obra, empresa, tenant, rol y módulo habilitado, incluidos intentos sin permiso y vínculos entre obras. La modalidad queda reservada a propietarios y administradores. El muestreo de permisos no equivale a probar cada combinación de rol y pantalla.

## 3. Evidencia de recorridos

| Recorrido | Implementación y control | Evidencia local |
| --- | --- | --- |
| Presupuesto de Bloqer o planilla oficial en `/proyectos/[id]/certificaciones` | `ContractSheetDialog`, revisión del XLSX en `contract-sheet-import-source.ts` y publicación de planilla e ítems. Se comprobó la elección de base, la separación por obra y la publicación concurrente. | [Importación](../../../../packages/services/src/certification/contract-sheet-import.test.ts) y [conexiones SQL](../../../../packages/services/src/certification/certification-connections-audit.live.test.ts) |
| Crear, medir y emitir en el detalle de certificación | `actions.ts` valida fecha y revisión. `updateCertification` y `saveContractMeasurement` bloquean el borrador, verifican la base y actualizan cabecera o líneas. `validateContractIssue` vuelve a verificar antecedentes y adendas al emitir. Las acciones revalidan listado y detalle mediante `revalidateCertificationPaths`. | [Interacciones](../../../../apps/web/features/certifications/lib/certification-interactions.test.ts), [validación](../../../../packages/validators/src/certification-inputs.test.ts) y conexiones SQL |
| Facturar desde el detalle o `/proyectos/[id]/facturas/nueva`, cobrar y consultar caja | `createInvoiceFromCertification` controla origen y total en la transacción. La lectura de pendientes distingue certificado, factura, cuenta por cobrar y cobro. Se comprobaron proyecciones por proyecto y consolidadas, moneda, permisos y ausencia de duplicación. | [Circuito completo](../../../../packages/services/src/certification/certification-flow.live.test.ts) y [caja consolidada](../../../../packages/services/src/reports/consolidated-cash-projection.live.test.ts) |

## 4. Hallazgos confirmados

La gravedad para el usuario refleja el efecto operativo. La prioridad técnica sigue el [procedimiento](../PLATFORM_AUDIT_RUNBOOK.md). El riesgo de magnificar una medición es alto en pruebas sintéticas. No se comprobó pérdida real ni se identificó un P0.

| ID | Gravedad y prioridad | Reproducción, causa y corrección verificada | Origen |
| --- | --- | --- | --- |
| CHG-CERT-01 | Crítica · P1 | En carga manual o XLSX, el separador de miles podía convertir `0.050%` en 50 %. Sobre $50,01 daba $25,01 en vez de $0,03. Además, un signo literal en el formato numérico de Excel multiplicaba el porcentaje por 100. La lectura específica de porcentajes respeta coma, punto y escala, y rechaza formatos ambiguos. | Importación nueva y análisis decimal compartido previo |
| CHG-CERT-02 | Media · P2 | Tras elegir un archivo, cambiar de contrato o adenda conservaba archivo y hoja. `ContractSheetDialog` reinicia esos controles al cambiar el destino. | Incorporado con la planilla |
| CHG-CERT-03 | Media · P2 | Dos pestañas podían guardar las notas en orden inverso. La emisión con base Bloqer tampoco enviaba la revisión vista. Las dos modalidades comparan la versión al editar y emitir bajo bloqueo. La segunda escritura obsoleta se rechaza y se conserva la primera. | Cabecera previa y cobertura parcial de la revisión en el cambio |
| CHG-CERT-04 | Media · P2 | Al anular un antecedente de 0,0040 % o reemplazar 10,0000 % por 10,0040 % sobre una unidad, la cantidad redondeada podía quedar igual. `contractHistory` detecta el cambio por partida y exige revisar la medición antes de emitir. Los anulados y rechazados no suman al saldo. | Incorporado con la medición contractual |
| CHG-CERT-05 | Media · P2 | Si otra emisión desactualizaba dos partidas, quitar cualquiera fallaba por la restante. `saveContractMeasurement` permite una eliminación sin altas ni ediciones, informa el conflicto restante y mantiene bloqueada la emisión hasta corregirlo. | Incorporado con la medición contractual |
| CHG-CERT-06 | Media · P2 | Un avance aprobado que redondeaba a $0,00 podía originar una factura imposible de emitir. Se conserva el avance y se excluye de facturación, pendientes, alertas y proyección. $0,01 sigue siendo facturable. | Reproducido con la base oficial, origen completo sin determinar |
| CHG-CERT-07 | Media · P2 | El año 0000 superaba el control de período y podía fallar al persistir. Inicio, fin y emisión comparten la validación de calendario. Las fechas históricas válidas siguen disponibles. | Previo en los esquemas de período |
| CHG-CERT-08 | Media · P2 | Al superar 2.000 caracteres, el formulario rechazaba notas sin indicar la causa. Alta y edición asocian el mensaje de error al campo afectado con atributos de accesibilidad. | Previo en formularios |
| CHG-CERT-09 | Leve · P2 | El contador de Evolución omitía un pendiente de $0,01 en la base Bloqer, aunque la fila y el saldo eran correctos. Se usa el mismo criterio de importe positivo para ambas bases. | Previo en `getCertificationEvolutionReport` |
| CHG-CERT-10 | Media · P2 | En la revisión visual un porcentaje guardado de 0,0010 % aparecía como 0 % fuera del editor. El formato de medición conserva hasta cuatro decimales en la consulta, el ingreso y el acta. La moneda mantiene dos. | Formato genérico previo aplicado también a la nueva modalidad |

## 5. Cambios aplicados

- CHG-CERT-01 y 02. Se acotó el análisis de porcentajes a las mediciones y a la incidencia de la planilla. Se conservaron las convenciones de cantidades y dinero de `DecimalInput`. Se agregaron pruebas con celdas de texto, numéricas, signos literales y conciliación de la propuesta.
- CHG-CERT-03 a 05. Se quitó un bloqueo redundante de la cabecera y se consolidó el control de revisión en `_lockEditableCertification`. Las regresiones SQL incluyen guardar, fallar por conflicto, corregir y volver a emitir.
- CHG-CERT-06 y 09. Se combinó la comprobación del servicio de facturas con los controles de pantalla, avance, evolución, alertas operativas y certificados pendientes. [Prueba del límite monetario](../../../../packages/services/src/ar/certification-money.test.ts).
- CHG-CERT-07 y 08. Se reutilizaron validaciones en `packages/validators/src/certification.ts` y se completaron los dos formularios de cabecera.
- CHG-CERT-10. Se agregó un formato específico de medición y una regresión para valores pequeños y cercanos a 100 %. La [prueba de cambio de contrato](../../../../apps/web/e2e/authenticated-smoke/certification-contract.spec.ts) usa dos contratos sintéticos de la base descartable de CI. No carga archivos externos ni adjunta originales reales.
- Se actualizaron [Guía Operativa](../../GUIA_OPERATIVA_BLOQER_V2.md), [Ayuda de Finanzas](../../../../apps/web/features/help/lib/articles/finance.ts) y Reportes. Se regeneraron la guía local y el índice de Bloqer AI. Sin cambios de modelo, esquema, dependencias, migraciones o fórmula de adjudicación.

## 6. Verificación

Se ejecutó `node --test` con el cargador de TypeScript y selección explícita de suites. El recuento toma una sola ejecución de cada grupo, sin sumar repeticiones.

| Grupo | Aprobadas | Fallidas | Omitidas |
| --- | ---: | ---: | ---: |
| Servicios de certificación, importación, IA simulada, facturación, reportes y saldos | 111 | 0 | 0 |
| Validadores de certificación | 5 | 0 | 0 |
| Interacciones, entrada decimal y ayuda web | 123 | 0 | 0 |
| Recuperación de conocimiento de Bloqer AI | 32 | 0 | 0 |
| PostgreSQL local, cuatro suites en serie | 81 | 0 | 0 |
| **Total** | **352** | **0** | **0** |

Se aplicaron las migraciones existentes en PostgreSQL descartable con identidad y dirección local verificadas. Se ejecutaron `certification-audit`, `certification-connections-audit`, `certification-flow` y `consolidated-cash-projection` en sus versiones `.live.test.ts`. Se retiraron la instancia y la credencial temporal al terminar.

Los casos de escala decimal, pestañas en conflicto, anulación y eliminación parcial fallaron durante la reproducción y pasaron tras las correcciones. Pasaron TypeScript sin emisión para utils, validators, services, database y web, ESLint de los archivos TypeScript modificados, generación de la guía y `check-docs-index` con 890 fragmentos.

### Verificación visual local con el navegador de Codex

Se usó un propietario demo en PostgreSQL descartable y tema oscuro, con escritorio de 1366 × 850 y móvil emulado de 390 × 844. La vista de alta conservó el período y mostró los errores de las dos notas. La edición identificó el campo inválido. En la obra con cotización de Bloqer, se emitió y aprobó un certificado de noviembre por $810 con fecha 02/12/2026 y se comprobó la acción de facturar.

En la segunda obra se eligió modalidad oficial. Se usaron contratos sintéticos ya activos, sin probar la carga de originales. Cambiar el contrato limpió el archivo y la hoja. Se rechazó una fila incompleta y se publicó el Excel corregido de $100,02 con códigos 1.1 y 1.10. Al aprobar octubre con avance económico de 0,001 % y físico de 1 %, se conservó la medición de $0,00 y no apareció la acción de facturar. Tras corregir CHG-CERT-10, el detalle mostró 0,001 % y noviembre recuperó ese anterior con 99,999 % restante. El 0,050 % de $50,01 dio $0,03.

El importe y la fecha se verificaron en la interfaz. La llegada al cobro y la ausencia de duplicaciones se comprobaron en SQL. El recuento local excluye la nueva prueba de navegador para CI. El ajuste del índice recuperó la guía de PDF histórico en las pruebas de búsqueda. Quedan fuera del control local los dispositivos físicos, lector de pantalla, envío de notificaciones, proveedor real de IA, exportaciones y rendimiento. No se utilizaron datos de clientes.

## 7. Revisión independiente

Se dividió el trabajo entre revisión financiera, medición e interfaz. La revisión independiente de verificación repitió 105 casos sobre el árbol intermedio y señaló el riesgo de reemplazar una medición manteniendo la cantidad redondeada. La revisión principal incorporó ese escenario a CHG-CERT-04 y lo ejecutó en la última corrida SQL. Los 105 casos no se suman al total.

## 8. Cierre y continuación

CHG-CERT-01 a 10 corregidos en el árbol local. Sin preguntas de negocio abiertas para estas correcciones. Quedan para la publicación la verificación de CI y del despliegue. Se probó el cambio de contrato. El cambio entre adendas firmadas usa el mismo reinicio de controles y no se recorrió visualmente. Repetir las suites afectadas si cambian los flujos de medición, emisión, cobro o proyección.
