# AG-09 · Factura desde PDF o foto y captura sin señal · 16/12/2026

## 1. Encargo y base

Codex realizó una revisión por cambio con implementación local para Nueva factura de empresa y obra. Base y cierre en `main 1995294a` con trabajo previo sin publicar de Compras, Facturas, OC, Solicitudes, Recepciones y [Cuenta corriente](./2026-12-16-ag-09-cuenta-proveedor.md). Se contrastaron el estado inicial, los archivos modificados y nuevos, el diff y las pruebas locales. La comparación completa con HEAD incluye los cambios anteriores. No se publicaron cambios ni se modificaron el ERD, Prisma, migraciones o dependencias.

## 2. Fuentes y alcance

- [Gastos y pagos](../../02-modules/EXPENSES_AND_PAYMENTS.md), [ADR-019 y ADR-024](../ARCHITECTURE_DECISION_RECORDS.md#L54) y [recuperación de ingreso documental](../DOCUMENT_INTAKE_RECOVERY_CONTRACT.md). La lectura individual es efímera. La bandeja conserva su mecanismo separado de persistencia.
- [Guía operativa](../../GUIA_OPERATIVA_BLOQER_V2.md#L1699) y ayuda de [Facturas](../../../../apps/web/features/help/lib/articles/finance.ts) e [Ingreso documental](../../../../apps/web/features/help/lib/articles/document-intake.ts). Se regeneró el índice de ayuda de IA.
- Se revisaron ambos diálogos de alta y sus acciones, el formulario, el asistente, los selectores, las rutas de lectura y adjunto, el servicio de alcance y las pruebas. La creación conserva las validaciones financieras vigentes. La propuesta no crea estados, elige contactos o partidas, emite, paga ni modifica stock. Quedan fuera el chat, WhatsApp, los cambios contables, los reportes y la sincronización en segundo plano.

## 3. Recorridos comprobados

| Recorrido | Implementación y comprobación local |
| --- | --- |
| Empresa y obra, factura normal en ARS sin OC | [Formulario](../../../../apps/web/features/ap/components/supplier-invoice-form.tsx) y [lector](../../../../apps/web/features/ap/components/supplier-invoice-document-assistant.tsx). PDF, JPEG, PNG o WebP de hasta 3 MiB. Selección, lectura solicitada, comparación, aplicación y confirmación final. Los faltantes requieren revisión. El circuito con una o varias OC conserva sus líneas y el adjunto manual. |
| Señal intermitente | [Conexión](../../../../apps/web/features/ap/lib/use-invoice-connection.ts) y [cierre](../../../../apps/web/features/ap/lib/use-invoice-capture-guard.ts). Archivo en memoria de la pestaña y descarga voluntaria. La reconexión consulta disponibilidad y acceso, sin repetir envíos. Si el dispositivo descarta la pestaña, se necesita el original. |
| Sesión y guardado | [Alcance](../../../../packages/services/src/ap/supplier-invoice-capture.ts), [lectura](../../../../apps/web/app/api/ai/supplier-invoice-preview/route.ts) y [subida](../../../../apps/web/features/documents/lib/client-upload-document.ts). Se contrasta la sesión al leer, crear y adjuntar, con control de AP y de obra operativa. Si falla el adjunto se reutiliza el borrador. Si la respuesta del alta es incierta se deriva al listado. |
| Revisión de un ingreso existente | [Detalle](<../../../../apps/web/app/(app)/ingreso-documental/[intakeId]/page.tsx>) y [revisión](../../../../apps/web/features/ap/components/document-intake-review.tsx). Se conserva la consulta autorizada y se evita leer catálogos restringidos. |

## 4. Hallazgos y correcciones locales

| ID | Impacto y corrección | Evidencia |
| --- | --- | --- |
| GA-AG-09-040 · P1 | Cambiar de sesión o empresa con el formulario abierto podía dirigir el alta al contexto nuevo. Se verifica usuario, tenant, empresa activa y efectiva y obra respecto del contexto autorizado. | [Integración SQL](../../../../packages/services/src/ap/ap-platform-audit.live.test.ts) y [ruta HTTP](../../../../apps/web/features/ap/lib/supplier-invoice-document-route.test.ts) |
| GA-AG-09-041 · P2 | Sin señal se podía perder la oportunidad de capturar. Con la pantalla abierta se conserva el original local, se bloquean lectura y guardado y se permite descargar una copia. | [Interacciones](../../../../apps/web/features/ap/lib/supplier-invoice-document-ui.test.ts) y vista móvil |
| GA-AG-09-042 · P1 | Podían quedar datos o una confirmación previa al aplicar una lectura o modificar notas. Se limpia la selección de pago, se exige revisión del original y se invalida la confirmación al editar. | [Revisión](../../../../apps/web/features/ap/lib/supplier-invoice-document-review.test.ts) e interacciones |
| GA-AG-09-043 · P2 | El cierre y un reemplazo inválido podían descartar el archivo. Se advierte al salir, se protege el original y se ignoran respuestas obsoletas. | Interacciones y [selector](../../../../apps/web/features/documents/components/document-upload-zone.tsx) |
| GA-AG-09-044 · P2 | El detalle recuperable podía fallar al consultar Directorio o Compras sin acceso. Se limita la carga de selectores y se mantiene la revisión guardada con las acciones autorizadas del original. | [Perfiles y módulos](../../../../apps/web/features/finance/lib/financial-interactions.test.ts) |

## 5. Verificación y límites

Pasaron **1.213 pruebas locales** sin omisiones en la selección. Se cuentan una vez 397 de web y áreas relacionadas, 766 de servicios, 41 de AP e ingreso documental con PostgreSQL local descartable y 9 del contrato del lector con proveedor simulado. Las pruebas de componentes cubren reintento de adjunto. SQL cubre, entre otros casos, cambio de contexto y recuperación del ingreso durable. Se corrigieron dependencias de prueba y se repitieron las suites. Se comprobaron tipos de web y servicios, ESLint de los archivos revisados e índice de ayuda.

En el navegador de Codex se usó la obra de demostración con un PNG ficticio de ARS 121.000. A 390 × 844 se simuló el corte, se comprobó la descarga disponible y la espera de una acción al reconectar. A 750 y 1366 px se revisaron el original y la propuesta. Se completaron proveedor, partida y costo, y editar la nota quitó la confirmación. El [ejemplo local](../../../../apps/web/features/ap/lib/invoice-example-available.ts) está restringido al piloto descartable. No se envió ni creó una factura.

El intento de abrir la cámara se interrumpió. No se comprobó cámara física, corte real de red, calidad de extracción con archivos propios, almacenamiento externo, aceptación de usuarios, accesibilidad con lector de pantalla, rendimiento, CI ni producción. El [escenario de navegador autenticado](../../../../apps/web/e2e/authenticated-smoke/supplier-invoice-assistant.spec.ts) para desconexión quedó preparado para CI aislada, sin ejecución en esta corrida.

## 6. Revisión independiente y continuación

Se separaron las lecturas de permisos y datos, contratos, interfaz y verificación. Se atendieron los riesgos de contexto, confirmación, recuperación y permisos auxiliares. Antes de habilitar el recorrido conviene probar un PDF y una foto autorizados con lector y almacenamiento de prueba, en teléfono físico con pérdida de señal y reintento del mismo adjunto. Después siguen el chat de Bloqer y WhatsApp con control de acceso y confirmación humana.
