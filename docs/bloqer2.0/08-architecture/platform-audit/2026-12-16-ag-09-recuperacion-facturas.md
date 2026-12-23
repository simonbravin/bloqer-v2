# AG-09 · Lectura real y recuperación de originales · 16/12/2026

## 1. Encargo y base

Codex implementó y verificó en local la recuperación tras cerrar la aplicación a partir de [la primera entrega de captura](./2026-12-16-ag-09-factura-asistida.md). Base y cierre en `main 1995294a`, con 219 entradas previas en el estado del árbol. El diff completo respecto de HEAD incluye los circuitos anteriores. Se preservaron esos cambios. El Owner aprobó la copia cifrada en el dispositivo y dos consultas al lector configurado con muestras ficticias. Sin cambios del ERD, esquema, migraciones o dependencias. Sin commit, push ni publicación.

## 2. Fuentes y alcance

[ADR-032](../ARCHITECTURE_DECISION_RECORDS.md#L486) amplía la captura individual de ADR-019. [Gastos y pagos](../../02-modules/EXPENSES_AND_PAYMENTS.md), [guía operativa](../../GUIA_OPERATIVA_BLOQER_V2.md#L1699), [ayuda](../../../../apps/web/features/help/lib/articles/finance.ts) e índice de Bloqer AI actualizados. La bandeja durable de ADR-024, el chat, WhatsApp, los pagos, la emisión y los reportes mantienen sus contratos. Se revisaron acceso, sesión, recuperación, errores, concurrencia y presentación a ancho móvil. La evaluación real se separó de la demo.

## 3. Recorridos comprobados

| Recorrido | Resultado y referencia |
| --- | --- |
| PDF C y JPEG A | [Evaluación del lector](../../../../packages/services/evals/supplier-invoice-files.live.test.ts) con dos solicitudes a OpenAI sin reintentos. Se comprobaron los bytes, la extracción estructurada y el cotejo de importes del servicio de AP. Coincidieron 21 controles por muestra, incluidos ARS 200,00 y ARS 45.375,00. El adaptador sólo modifica su política de reintentos por opción explícita de la prueba. [Resultados y límites](../../guides/DOCUMENT_PILOT_EXECUTION.md). |
| Captura desde Nueva factura | [Formulario](../../../../apps/web/features/ap/components/supplier-invoice-form.tsx), ambos diálogos, [acceso](../../../../apps/web/app/api/documents/invoice-capture-key/route.ts) y [cifrado en el navegador](../../../../apps/web/features/ap/lib/invoice-device-vault.ts). La preparación requiere conexión. El aviso de cierre seguro espera la confirmación de escritura en IndexedDB. El mecanismo alternativo de descarga compara los bytes del archivo seleccionado y no infiere éxito por nombre o tamaño. |
| Recuperación | [Sesión y copias](../../../../apps/web/features/ap/lib/use-invoice-device.ts) y [lista del dispositivo](../../../../apps/web/features/ap/components/invoice-device-list.tsx). En Codex, desconexión simulada, cierre real de la pestaña y apertura de una nueva. Se recuperaron el PDF y el JPEG y un ejemplo PNG. El alta sin obra de la misma empresa no mostró las copias de la obra. No se reenvió ningún original al reconectar. |
| Reintento | La copia se reserva en una transacción local antes de crear la factura. Un resultado sin confirmar deriva al listado y un ID conocido conserva la clave para reintentar el adjunto. La protección se limita a esa copia y dispositivo. No sustituye la detección de duplicados fiscales. |

## 4. Hallazgos y correcciones locales

- **GA-AG-09-045 · P1.** En una obra privada sin selección de empresa, la verificación preliminar necesitaba comprobar que la empresa efectiva seguía activa y pertenecía al tenant. Corregido en [el servicio](../../../../packages/services/src/ap/supplier-invoice-capture.ts) y revalidado en [SQL](../../../../packages/services/src/ap/ap-platform-audit.live.test.ts).
- **GA-AG-09-046 · P1.** El cierre perdía el archivo que sólo residía en memoria. Se protege el original por usuario, tenant, empresa y obra, sin persistir claves, HTML, propuesta o formulario. La compilación inicial en desarrollo superó el tiempo de espera. Se incorporó una indicación de preparación y un reintento de acceso. [Pruebas de aislamiento](../../../../apps/web/features/ap/lib/supplier-invoice-device-route.test.ts).
- **GA-AG-09-047 · P1.** Recuperar un envío sin distinguir si hubo alta podía repetirlo. Se incorporó control de versión y del resultado en la copia cifrada. [Pruebas de cifrado y concurrencia](../../../../apps/web/features/ap/lib/invoice-device-vault.test.ts) y [formulario](../../../../apps/web/features/ap/lib/supplier-invoice-document-ui.test.ts).

## 5. Verificación y límites

Pasaron **514 pruebas locales** sin omisiones en la selección. Se contaron una vez 407 de web y áreas relacionadas, 44 de AP y documentos, 42 de AP e ingreso en PostgreSQL local descartable, 19 de adaptador y contrato con datos ficticios y 2 de formatos y reconocimiento local. Pasó además una evaluación externa de dos archivos sintéticos. Sin datos de clientes, R2 ni registros comerciales en esa evaluación. Pasaron tipos de web, servicios y AI, lint focalizado e índice. La comprobación local con OCR de Windows fue de legibilidad y omitió dos porcentajes que el lector real sí reconoció.

La prueba visual usó el servidor de desarrollo, incluido un ancho de 390 px. La primera pestaña perdió conexión y un cambio de código en caliente requirió recargar. La repetición con una pestaña nueva permitió verificar almacenamiento y recuperación. La demo sigue sin IA ni almacenamiento externo. La competencia entre pestañas se simuló en pruebas de transacciones. Se actualizó el [escenario de navegador](../../../../apps/web/e2e/authenticated-smoke/supplier-invoice-assistant.spec.ts) para CI, sin ejecutarlo aquí. No hubo prueba con cámara o red física, cierre forzado del sistema operativo, reinicio del teléfono, auditoría completa de accesibilidad, prueba de volumen, CI, producción ni aceptación de operadores.

## 6. Revisión independiente y continuación

Se revisaron de manera independiente las pruebas del adaptador, el aislamiento y el contrato de recuperación. Se atendieron la empresa inactiva, la reserva de la copia y los reintentos de transporte. Próximo cierre verificable en un celular real con un comprobante de prueba, corte de red, cierre completo, recuperación y subida confirmada en almacenamiento de prueba. Recién después conviene reutilizar la revisión humana en chat y en WhatsApp con permisos acotados.
