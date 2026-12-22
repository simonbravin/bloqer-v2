# AG-01 · Ingreso con Google y cambio de cuenta · 22/12/2026

## 1. Encargo y base

Codex revisó y corrigió el circuito de identidad. Base local `main` en `1995294ac2b8e3f898f1dc55257264cc6d417baa`. Se contrastó HEAD con el árbol de trabajo mediante `git diff` y `git status --short`. Al iniciar esta pasada había 552 entradas locales, incluidas la protección parcial T38 y las primeras correcciones de este incidente. El resto de los módulos queda fuera de esta revisión. La revisión inicial fue previa a la separación del commit de autenticación.

## 2. Fuentes y alcance

[Usuarios y permisos §20](../../02-modules/USERS_AND_PERMISSIONS.md), [arquitectura de autenticación](../AUTH_ARCHITECTURE.md), [regresión AG-01](../TESTING_STRATEGY.md), antecedente local T38 y [auditoría anterior](./2026-11-03-ag-01-identity-access.md). Se revisaron los consumidores de sesión de la aplicación, plataforma, campo, invitaciones, reautenticación y Mi perfil. Alcance técnico limitado a identidad, salida y recuperación.

## 3. Evidencia de recorridos

- Producción, observación previa en Neon, proyecto del portal y rama `production`. Tres perfiles activos. Los dos con Google tenían un vínculo cada uno y coincidían el identificador y el correo verificado al vincularlos. El perfil que reapareció al cambiar de usuario no tenía vínculos de Google. Consulta de solo lectura. No se reasignaron cuentas.
- La captura del operador muestra el menú de un usuario anterior. El encabezado recibe la sesión del layout. Mi perfil busca el usuario por identificador de sesión. La captura y los datos históricos no identifican qué petición prevaleció en ese navegador.
- En local se siguió la secuencia de Auth.js 5 beta 32 y core 0.41.3 desde la elección de Google hasta la resolución del usuario, el vínculo y la emisión de sesión. Se contrastaron respuestas del middleware y del handler, incluyendo solicitudes que no atraviesan el middleware.

## 4. Hallazgos

Las prioridades son del [runbook](../PLATFORM_AUDIT_RUNBOOK.md). Los tres críticos corresponden a P1 por la posibilidad de operar con otra cuenta. No se comprobó una exposición entre terceros ni una mutación equivocada en producción.

| ID | Gravedad | Condición y efecto comprobado | Origen |
|---|---|---|---|
| GA-AG-01-022 | Crítica P1 | Una lectura de sesión anterior que termina tras una salida puede restaurar o borrar la sesión posterior. La prueba del handler falló antes del cambio. | Previo a HEAD. Amplía T38, que cubría parte del middleware. |
| GA-AG-01-023 | Crítica P1 | Con A todavía activa, elegir B ya vinculada puede devolver `OAuthAccountNotLinked`. El login redirigía al panel de A antes de mostrar el error. | Previo a HEAD. La primera corrección solo contemplaba la discrepancia de correo. |
| GA-AG-01-024 | Crítica P1 | Al cambiar de cuenta en otra pestaña, el layout podía conservar los datos de A. El formulario de A enviaba solo el nombre y la acción podía guardar sobre el actor actual B. | Previo a HEAD. |
| GA-AG-01-025 | Media P2 | Con una sesión distinta, un perfil invitado o pendiente podía activarse antes del rechazo del vínculo. Verificar únicamente el indicador de correo verificado tampoco garantizaba la coincidencia del perfil. | Previo a HEAD. No se detectaron vínculos cruzados en las cuentas consultadas. |
| GA-AG-01-026 | Media P2 | Si falla la salida o continúa la sesión, faltaba una recuperación explícita. Una cookie revocada que todavía ve Auth.js podía causar reintentos sin opción de salida. | Salida previa y caso residual de la primera corrección local. |
| GA-AG-01-027 | Leve P3 | El menú recortaba correos largos y ocultaba parte del dominio que distingue las cuentas. | Previo a HEAD. |

## 5. Cambios aplicados

- **022.** [Middleware](../../../../apps/web/middleware.ts) y [filtro de cookies](../../../../apps/web/lib/session-response.ts) limitan la renovación automática a navegaciones de documento identificadas. `GET /api/auth/session` omite cookies de sesión. Se conservan las demás cookies y la respuesta del ingreso de Google.
- **023 y 025.** [Verificación de Google](../../../../packages/auth/src/google-email-verification.ts) por solicitud antes de activar, al vincular y al emitir sesión. Se admite reautenticación del mismo correo. La pantalla de ingreso muestra la cuenta activa y permite salir si el cambio no se completó.
- **024.** [WorkspaceSession](../../../../apps/web/components/layout/workspace-session.tsx) desmonta la interfaz al detectar otro actor o una salida explícita. Una lectura fallida aislada no descarta borradores. Mi perfil compara el usuario mostrado con el actor del servidor. El servicio sigue autorizando y auditando al actor vigente. El nombre se obtiene en la lectura ya existente del perfil de sesión, sin actualizar la sesión posterior desde el cliente.
- **026 y 027.** [Salida compartida](../../../../apps/web/lib/sign-out-of-workspace.ts) con aviso ante fallo y comprobación al volver al ingreso. Se conserva la salida aunque falle la limpieza de preferencias. Correos completos en los menús de aplicación y plataforma.
- [Guía §1.1](../../GUIA_OPERATIVA_BLOQER_V2.md), [ayuda de acceso](../../../../apps/web/features/help/lib/articles/setup-treasury.ts), arquitectura e índice de conocimiento actualizados. Sin cambios de herramientas de IA, permisos, schema ni reglas financieras.

## 6. Verificación

Pruebas locales de Node con el cargador de tsx del repositorio, `--test --test-concurrency=2`. En el árbol completo pasaron 64 casos, con cero fallidos, cancelados u omitidos. La tabla indica la selección original con rutas relativas a cada paquete.

| Paquete | Archivos de prueba |
|---|---|
| packages/auth | `src/**/*.test.ts` |
| packages/services | `src/auth/credentials-auth.pure.test.ts`, `src/membership/membership-session.test.ts` |
| packages/validators | `src/credentials-auth.test.ts` |
| apps/web | `lib/{active-tenant,auth-callback-url,middleware-session}.test.ts`, `features/bloqer-ai/lib/use-chat-session-guard.test.ts`, `features/ap/lib/{document-intake-session,supplier-advance-attempt}.test.ts` |

Pasaron `tsc --noEmit` para auth, services y web, ESLint con `--max-warnings 0` sobre 22 archivos web y `git diff --check` sobre los cambios revisados. Se regeneró y verificó el índice local de IA con 861 fragmentos.

En el árbol aislado de autenticación pasaron 46 pruebas, sin fallos ni omisiones. Se repitió la selección sin las tres suites locales de `features/` que pertenecen a otros cambios. ESLint pasó sobre 23 archivos web, incluido el menú de campo. El índice de la guía aislada se regeneró y verificó con 802 fragmentos.

Se usaron dobles de prueba para el proveedor, el navegador y la persistencia de perfiles. No se ejecutaron suites con escritura en base, inicio real de Google tras el cambio, CI, compilación de despliegue ni smoke de navegador. La revisión visual se limita a la captura previa del operador. No se verificaron dispositivos, temas ni accesibilidad con lector de pantalla.

## 7. Revisión independiente

Contratos revisó el orden real del callback y la activación. Experiencia revisó el encabezado, la salida y los formularios. Verificación contrastó la renovación con Next 16.4.5 y Auth.js. La segunda lectura señaló la recuperación de una cookie revocada y la secuencia A → B → lectura nula. Se corrigieron y se incluyeron en [las pruebas de sesión](../../../../apps/web/lib/active-tenant.test.ts). La comprobación final de esos dos ajustes corresponde al responsable del cambio.

## 8. Cierre y continuación

Los seis puntos quedaron corregidos en el árbol local. La causa exacta del incidente en el navegador original sigue sin confirmación. La rama de autenticación se preparó sobre la base indicada, excluyendo el resto del trabajo local. Después de publicar, verificar con dos cuentas de prueba y dos pestañas. Salir de A, elegir B y comprobar correo y empresa tanto en el menú como en Mi perfil. La pestaña anterior debe impedir operar con A. Repetir en sentido inverso y comprobar la reautenticación de la misma cuenta. No guardar operaciones de negocio durante esta verificación.
