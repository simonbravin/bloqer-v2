# AG-01 · Gestión de acceso desde plataforma · 23/12/2026

## 1. Encargo y base

Auditoría del cambio local con correcciones, a pedido del Owner. Rama `main`, HEAD y base `236b1d5610dfedd0054e8521ccec6b5fdce38f3e`. Se revisaron `git diff HEAD`, `git status --short` y los archivos nuevos. Al comenzar había 17 archivos modificados y 9 nuevos del cambio de acceso. Revisión final en el árbol local, pendiente de commit. Los hallazgos corresponden a la primera implementación local, sin atribuirlos a la versión publicada.

## 2. Fuentes y alcance

- [Usuarios y permisos §20 y §22](../../02-modules/USERS_AND_PERMISSIONS.md), [arquitectura de autenticación](../AUTH_ARCHITECTURE.md), [guía §2.1.1](../../GUIA_OPERATIVA_BLOQER_V2.md#211-corregir-el-correo-de-acceso-o-enviar-un-restablecimiento), [procedimiento de auditoría](../PLATFORM_AUDIT_RUNBOOK.md) y [antecedente de cambio de cuenta](./2026-12-22-ag-01-cambio-de-cuenta.md).
- Organizaciones → Usuarios → Gestionar acceso. Superadministración de plataforma, usuario global, organización y membresía de origen. La modificación de roles de Equipo queda fuera de estas acciones.
- Confirmación de la persona, ingreso, salida, correo transaccional, enlaces de recuperación y registro de actividad. Se incluyó la verificación de identidad de WhatsApp porque comparte componente y política de ingreso reciente.

## 3. Recorridos revisados

| Recorrido | Implementación y efectos | Evidencia local |
|---|---|---|
| Solicitud | `listPlatformTenantUsers` → diálogo → `requestAccountAccessAction` → validación Zod → `requestPlatformAccountAccess` → `VerificationToken` y `PlatformAuditLog` → proveedor | Pruebas de opciones, espera, falla de auditoría, rechazo e incertidumbre de entrega. |
| Confirmación | Middleware → inicio o cambio de sesión → `/confirmar-cambio-email` → `confirmAccountEmailChange` → actualización de la misma fila de `User` y avisos. | Pruebas de redirección, sesión, vencimiento, consumo único, destinatario y campos escritos. El listado requiere actualizar la página para ver el nuevo correo. |
| Recuperación | `requestPasswordReset` y panel comparten emisión y plantilla. `resetPasswordWithToken` invalida enlaces y sesiones y notifica después de confirmar. | Pruebas unitarias del ciclo de credenciales, registro y avisos simulados. |
| Lectura | `/platform/registro` y detalle de la organización consumen las etiquetas de auditoría. | Filtros y presentación de datos anteriores y nuevos. |

## 4. Hallazgos y causas

Todos corregidos en el árbol local. Sin críticos P0 o P1 confirmados. Seis correcciones medias y cuatro leves, incluida una mejora preventiva de presentación. Las adaptaciones de las pruebas no se cuentan como defectos de producto adicionales.

| ID | Prioridad | Condición, causa y corrección |
|---|---|---|
| GA-AG-01-028 | Media P2 | Una respuesta sin identificador del proveedor anulaba un enlace potencialmente entregado. `dispatchAuthEmail` conserva la clasificación del proveedor. El panel mantiene el enlace ante incertidumbre y elimina únicamente el envío afectado si hubo rechazo definitivo o falta configuración. |
| GA-AG-01-029 | Media P2 | Repetir un restablecimiento antes de 90 segundos registraba una segunda solicitud sin emitir enlace. Se separaban validación, registro y emisión en dos transacciones. Ahora comparten una transacción y se informa la espera. |
| GA-AG-01-030 | Media P2 | Usuarios ofrecía acciones que la organización, la verificación, la administración global o el proveedor impedían. `platform-account-options.ts` unifica opciones de lectura y ejecución. Para cuentas vinculadas queda solo el restablecimiento si corresponde. |
| GA-AG-01-031 | Media P2 | El ingreso para confirmar permitía crear otra cuenta o vincular Google antes de corregir la dirección. `LoginForm` muestra solo credenciales en este retorno, sin alterar el ingreso normal. |
| GA-AG-01-032 | Media P2 | Una sesión de otra persona dejaba al destinatario sin opción de cambiar de cuenta en la confirmación. La salida conserva el retorno a la página de cambio y permite ingresar con la cuenta original. |
| GA-AG-01-033 | Media P2 | Faltaban tres acciones en el selector de actividad y el resumen truncaba los correos. Se agregaron las etiquetas y la presentación de las dos direcciones en la confirmación. |
| GA-AG-01-034 | Leve P3 | Al completar un restablecimiento quedaba una solicitud de cambio ya inválida y su espera residual. Se limpia el prefijo del usuario en la misma transacción. |
| GA-AG-01-035 | Leve P3 | Antes de volver a identificarse, el operador solo veía el correo de la persona gestionada. El diálogo identifica explícitamente la cuenta administradora. |
| GA-AG-01-036 | Leve P3 | Al vencer el ingreso reciente con el formulario abierto, el retorno indicaba enlace inválido aun después de identificarse. La acción vuelve a la página sin error y conserva la solicitud. |
| GA-AG-01-037 | Leve P3 | El botón de restablecimiento heredaba texto sin salto dentro de un diálogo estrecho. Se habilitó el ajuste de línea. Corrección preventiva de presentación, sin comprobación visual. |

## 5. Cambios aplicados

En servicios se separó la emisión transaccional en `auth-token-store.ts` de la entrega en `auth-delivery.ts`. Se simplificó el restablecimiento público y se mantuvo su respuesta genérica. Se actualizaron el DTO, los formularios, el retorno de sesión, la lectura de actividad, la [guía](../../GUIA_OPERATIVA_BLOQER_V2.md) y la ficha de ingreso en `setup-treasury.ts`. Se corrigieron las dependencias simuladas en las pruebas de ingreso y WhatsApp, cargando el componente de reautenticación compartido. Sin cambios de esquema, migraciones, dependencias ni herramientas de IA. La operación de consola no se expone como herramienta de Bloqer AI y no se encontraron instrucciones específicas incompatibles en su conocimiento.

## 6. Verificación

En la primera ejecución dirigida fallaron cinco pruebas de enlaces y filtros. Al ampliar el alcance fallaron una prueba de sesión activa y dos de WhatsApp por las nuevas importaciones de los módulos. Las pruebas de regresión se conservaron.

Resultado final local sobre la base indicada y las correcciones sin commit. **1.074 pruebas aprobadas, 0 fallidas y 0 omitidas dentro de las suites ejecutadas.** No se sumaron las repeticiones.

| Procedimiento | Resultado |
|---|---|
| Desde `apps/web`, Node con el cargador de tsx del repo, `--test --test-concurrency=4` sobre los patrones `**/*.test.ts` de components, features, hooks y lib | 1.007 aprobadas. Incluye representación estática del login, sesión, WhatsApp, filtros y Ayuda. |
| Desde `apps/web`, `node --conditions react-server --test "features/**/*.test.mjs"` | 3 aprobadas. Completa el script de pruebas web. |
| Node con tsx y `--conditions react-server --test` sobre `platform-account.test.mts`, `platform-operations.test.ts`, `credentials-auth.service.test.mts`, `credentials-auth.pure.test.ts` | 29 aprobadas. Incluye rechazo, entrega sin acuse, espera, reversión de transacción simulada, opciones del listado, avisos y limpieza. |
| Node con tsx y `--test` sobre `packages/auth/src/*.test.ts`, `packages/validators/src/credentials-auth.test.ts` y `packages/email/src/templates/notification-email.test.ts` | 35 aprobadas. |
| `tsc --noEmit` de web y servicios, ESLint con `--max-warnings 0` de los archivos web afectados y `git diff --check` | Aprobados. |

## 7. Revisión independiente

Se contrastaron lecturas separadas de contratos, persistencia y experiencia. La verificación independiente repitió 42 casos de credenciales, plataforma, middleware, sesión y actividad. Señaló GA-AG-01-036, corregido luego con prueba específica. Los casos repetidos no se suman al total.

## 8. Cierre y límites

Solo evidencia local. Se usaron datos en memoria y respuestas de proveedor simuladas. No se ejecutaron pruebas en PostgreSQL aislado, correo real, OAuth real, navegador, dispositivos ni portal. No se abrió localhost. La representación estática no verifica el diseño visual. No hubo cambios en cuentas reales, commit, push ni despliegue. Al integrar, revalidar con base descartable y comprobar la entrega y el recorrido de confirmación en un entorno de prueba autorizado.
