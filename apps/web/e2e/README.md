# E2E mínimo (Phase 5 / P-REP-03)

## Navegación de empresa y obra

`workspace-navigation.spec.ts` y `workspace-role-tasks.spec.ts` utilizan la aplicación compilada y dos obras de la fixture `seedD111ScopedFixtures`. Definí `E2E_BASE_URL` con un puerto libre de loopback, por ejemplo `http://127.0.0.1:3187`, y `BLOQER_NAV_E2E=1`. Playwright arranca su propio servidor y lo detiene al terminar. Antes de cargar la fixture y ejecutar los recorridos, definí la misma contraseña de ensayo en `BLOQER_AI_E2E_PASSWORD`. Para usar Chrome instalado se admite `PLAYWRIGHT_CHANNEL=chrome`.

Exportá al proceso de Playwright las `DATABASE_URL` y `DIRECT_URL` del PostgreSQL descartable de loopback, junto con `CI=true` y `BLOQER_AUDIT_TEST_DATABASE=bloqer_audit_documents_ci`. La suite comprueba el nombre efectivo de la base antes de abrir las sesiones. El proceso web recibe esas mismas conexiones. La prueba de Depósito prepara sus existencias en un depósito exclusivo de A1. [Guardas del entorno de prueba](../../../packages/services/src/testing/audit-fixture.ts)

```sh
pnpm --filter @bloqer/web exec playwright test e2e/workspace-navigation.spec.ts e2e/workspace-role-tasks.spec.ts
```

El propietario cambia de obra en tarjetas y tabla. Se comprueban la búsqueda al cambiar de vista, una página guardada que deja de existir y el alta de una orden de cambio. Desde Equipo, el propietario asigna temporalmente la segunda obra a un jefe y restituye su acceso. Otra cuenta comprueba el listado vacío.

El visor usa el menú de campo y comprueba los enlaces de Ayuda después de perder acceso a su última obra. En tablet táctil se miden los controles de cabecera y filtros. Para verificar Registrar se demora una consulta de obras y se devuelve un error en el primer intento. El reintento usa el servidor real y abre el formulario de la obra validada.

Las tareas cubren Libro de obra con Capataz, recepciones y consumos con Depósito, facturas emitidas y deuda de proveedor con Finanzas de obra, facturas de proveedor con Tesorería y cuentas por cobrar de empresa con Solo lectura. Los cambios de rol se restauran en la misma fixture. Las capturas quedan en la carpeta de resultados de Playwright.

## Factura asistida A2 — revisión y recuperación

`authenticated-smoke/supplier-invoice-assistant.spec.ts` usa la sesión, el formulario, la creación AP y el inicio de adjunto reales en Postgres descartable de CI, en escritorio/tablet/celular. Comprueba datos ausentes sin ceros implícitos, confirmación invalidada tras editar y restaurar un dato, un solo POST de creación, reintento con el mismo borrador/payload/ID documental y reapertura del DRAFT después del fallo de almacenamiento. También conserva la salida manual ante tamaño excesivo, NC y moneda desconocida.

Solo se interceptan la capacidad/respuesta de IA y los PUT a R2 (se interrumpen). No se simula una confirmación de archivo exitosa: el borrador queda con su carga pendiente. `document-access-audit.live.test.ts` verifica por separado con servicios y SQL reales que la confirmación/repetición conserva un original recuperable byte a byte, autor, empresa, un solo adjunto y ningún pago/CxP/movimiento de caja. El transporte de almacenamiento de esa suite es sintético.

Estos tests no acreditan el proveedor IA, CORS o almacenamiento remoto en el entorno desplegado. La aceptación integral con esos servicios sigue el procedimiento de `docs/bloqer2.0/guides/DOCUMENT_PILOT_EXECUTION.md`. No requieren claves externas ni habilitan flags del portal.

Ubicación canónica: `apps/web/e2e` ([`PENDING_ARCHITECTURE_ITEMS.md`](../../../docs/bloqer2.0/08-architecture/PENDING_ARCHITECTURE_ITEMS.md) P-REP-03).

## Tesorería y acceso sin sesión

`treasury-smoke.spec.ts` comprueba que el usuario de prueba inicia sesión, llega al panel y puede abrir Tesorería. En otro contexto sin sesión, comprueba que entrar a `/dashboard` abre el formulario de ingreso.

En cada corrida de GitHub Actions, el paso **Treasury E2E with disposable app and Postgres** de `quality` ejecuta ambos casos en Chromium. Usa `playwright-treasury.config.ts`, el build aislado, una nueva copia de la plantilla de Postgres y el usuario sintético con contraseña generada para esa corrida. La URL de la aplicación se fija en `http://127.0.0.1:3101`. El informe queda en el subdirectorio `treasury` del reporte autenticado. No requiere secretos del repositorio.

### Staging externo opcional

Para una segunda ejecución contra una instalación de prueba desplegada, configurá los tres secretos de Actions `E2E_BASE_URL`, `E2E_USER_EMAIL` y `E2E_USER_PASSWORD`. El job `e2e` usa la configuración general y una cuenta de prueba con acceso a Tesorería. Si falta algún secreto se omite únicamente esa ejecución externa. La prueba aislada no acredita el despliegue externo.

Para ejecutar sobre una aplicación de prueba ya levantada, proporcioná esas variables en el entorno del proceso y corré desde la raíz

```bash
pnpm --filter @bloqer/web test:e2e treasury-smoke.spec.ts --trace=off
```

Sin esas variables, la configuración general omite los dos casos. La configuración aislada de CI falla si falta la cuenta de prueba o si la URL es distinta de la esperada.

## Smoke público obligatorio, sin credenciales

El job `quality` ahora compila la aplicación con servicios aislados y ejecuta `pnpm --filter @bloqer/web test:e2e:public`. Usa `playwright-smoke.config.ts`, Chromium headless y un proceso propio del artefacto compilado. No reutiliza el navegador del usuario ni un servidor ya abierto. Para repetirlo localmente hace falta un build previo aislado y un pedido explícito de verificación local; no se abre el browser MCP/IDE.

Se ejecutan tres casos en cada tamaño: escritorio 1280 px, tablet 768 px y teléfono 360 px. Comprueban render/fuentes/ausencia de desborde, el control de contraseña por teclado y las barreras de sesión en pantallas y endpoints de comprobantes/PDF. El middleware actual redirige solicitudes anónimas a login antes de los handlers privados; las pruebas de ruta unitarias cubren además sus respuestas 401. No se registra ni emite una factura, no se sube un archivo, no se envían mensajes y no se llama a IA o DB operativa.

Capturas de login, reporte HTML y trazas de fallos se conservan siete días en el artefacto `public-smoke-<sha>` de CI. El smoke autenticado anterior mantiene sus requisitos y no se cuenta como ejecutado si el job fue omitido. Este smoke público no acredita el recorrido AP autenticado, el PDF con datos reales ni la calidad del extractor; esos controles siguen en el piloto del primer paquete.

## Smoke autenticado con base descartable

`pnpm --filter @bloqer/web test:e2e:authenticated` usa `playwright-authenticated.config.ts` exclusivamente en CI. Reutiliza el build anterior, los tres tamaños de pantalla y los seeds existentes `seed.ts`/`seedDocsGuideDataset`. El job crea Postgres 16 vacío en loopback, aplica las migraciones versionadas y carga usuarios/documentos sintéticos; al terminar se descarta el contenedor. No accede a Neon ni reutiliza cuentas, contraseñas o cookies de personas reales.

La configuración fija servidor y DB de prueba, exige credenciales de fixture explícitas y conserva IA, R2, correo y cron deshabilitados. CI genera contraseñas aleatorias por ejecución, las enmascara en los logs y las transmite por el entorno del job; no hay contraseñas fijas en los archivos. El puerto de Postgres se publica únicamente en `127.0.0.1` y un paso de cierre detiene el contenedor incluso tras fallos. Los nueve casos comprueban login real, capacidad de extracción apagada, apertura/cancelación de factura manual, PDF preparado/descargado mediante la UI y rechazo del mismo PDF tras quitar la sesión. Reporte, capturas y PDF sintético quedan siete días en `authenticated-smoke-<sha>`.

Esto verifica Auth.js, middleware, servicios, Prisma y renderer juntos; no acredita OCR real, guardado de factura/adjunto en R2, envío a proveedores, aislamiento cruzado integral ni un piloto humano. El job `e2e` externo conserva sus secretos y su alcance independiente.

## Ensayo controlado E2 — enlace de proveedor

El Owner eligió el 28/11/2026 probar el enlace de proveedores en un entorno aislado, sin mensajes a terceros. Se reutiliza `authenticated-smoke/supplier-quote-link.spec.ts` y la base descartable del job `quality`; no requiere cuentas, claves ni flags del portal. La selección focal, dentro de ese entorno preparado por CI, es `pnpm --filter @bloqer/web test:e2e:authenticated supplier-quote-link.spec.ts`. El CI normal conserva también la regresión completa.

El recorrido comprueba creación, acceso sin cuenta, revisión, envío, recarga, incorporación única, evidencia original, dos empresas en el mismo navegador externo, token intercambiado, ausencia de token y revocación. Agrega pérdida de la confirmación **después** de que el servidor guardó la respuesta: `route.fetch()` llega al handler y SQL reales; se corta únicamente la respuesta al navegador. Una lectura independiente comprueba que quedó recibida, el formulario conserva el precio y el segundo POST debe repetir exactamente el cuerpo revisado. No se simulan la autenticación, el guardado ni la incorporación.

La suite SQL `supplier-quote-invitation.live.test.ts` complementa los tres tamaños de pantalla con vencimiento, cambio de SC, permisos revocados, carreras y rollback. La importación concurrente debe producir exactamente una cotización, mantener la SC `SUBMITTED` y no crear OC. No se corre contra Neon ni se habilitan llamadas a proveedores.

Al aprobar el recorrido se adjunta `supplier-link-pilot` (JSON) al reporte: SHA ejecutado, entorno, viewport, fecha, duración técnica y controles comprobados. No incluye enlaces, tokens, cookies ni datos de clientes. El spec desactiva trazas de red y capturas automáticas; conserva únicamente sus capturas explícitas de revisión, después de limpiar el enlace compartible. El reporte de CI conserva su retención de siete días. La duración no mide el tiempo de una persona ni una mejora comercial.

Este ensayo cierra la comprobación funcional aislada cuando el CI correspondiente aprueba; no acredita un uso por un proveedor real, accesibilidad desde su dispositivo/red ni habilitación productiva. Esos límites se registran junto con el resultado en el PR y en el plan competitivo.

## Parte diario con voz y sugerencia de IA

El piloto usa Chromium y una grabación sintética en castellano. El proceso local necesita el build de la app, las credenciales de los perfiles de la demo y la base `bloqer_ci_pilot` sembrada como en la CI autenticada. `DATABASE_URL` y `DIRECT_URL` deben identificar esa base local en el proceso que ejecuta Playwright. Con el proveedor del proyecto configurado y `OPENAI_API_KEY` en el entorno, definir `BLOQER_RUN_LIVE_JOBSITE_PILOT=1` y ejecutar `pnpm --filter @bloqer/web test:e2e:authenticated --project=desktop`. El servidor de prueba escucha en `127.0.0.1:3101`.

El capataz escucha y transcribe el relato, revisa la propuesta y completa las partidas. En otra sesión el jefe localiza el borrador por fecha y comprueba las dos tareas en el mismo ID. El reporte guarda el relato sintético, la transcripción, la propuesta y el resultado del cotejo. La CI habitual omite este piloto externo. La aceptación de campo requiere que los operadores lo repitan con su dispositivo.
