# Auth architecture — Bloqer 2.0

## Decisión

Usar **Auth.js / NextAuth** como **primera opción** para autenticación en Next.js App Router: sesión segura, integración con proveedores si se requiere, y hooks del lado servidor para resolver **usuario → roles → permisos**. La **autorización de negocio** (qué módulos y acciones) se alinea a [`../00-product/PERMISSIONS_MATRIX.md`](../00-product/PERMISSIONS_MATRIX.md) y [`../00-product/USER_ROLES.md`](../00-product/USER_ROLES.md).

### Proveedores (ADR-Auth-Credentials-01)

- **Google OAuth** (primario histórico).
- En el primer registro, el adaptador guarda `emailVerified` y `ACTIVE` en la misma inserción solo si la solicitud actual acreditó `email_verified === true` para esa dirección. Las cuentas anteriores sin fecha deben acreditar su correo al volver a ingresar.
- El correo verificado por Google debe coincidir con el del perfil de Bloqer al autorizar el ingreso, vincular la cuenta y emitir la sesión. Se normalizan espacios exteriores y mayúsculas. Una discrepancia bloquea el ingreso y requiere revisar la vinculación existente, sin reasignarla automáticamente.
- Si hay otra cuenta abierta, el ingreso se detiene antes de activar el perfil elegido. La página de acceso ofrece cerrar la sesión anterior ante un error o una salida incompleta. La reautenticación de la misma cuenta sigue disponible.
- **Credentials** email + password con verificación de cuenta vía Resend; `passwordHash` en `User` (bcryptjs); sin username-login.
- Magic link como método de login: **diferido**.
- Credentials/`authorize` solo en runtime Node (`packages/auth/src/auth.ts`); middleware edge sin Prisma.
- Unirse a tenant: solo invitación ([D-064](../00-product/DECISION_LOG.md#d-064--invitación-por-email-al-tenant-q-015)); primer tenant vía `/onboarding` (Phase 14A).

### Corrección del correo de acceso

La consola de plataforma inicia el pedido para una membresía activa. El enlace llega a la dirección nueva. El middleware lo traslada a una cookie HttpOnly limitada a `/confirmar-cambio-email` antes de redirigir al login. Solo se aplica mediante confirmación explícita de la cuenta original. La solicitud requiere sesión vigente del mismo operador y autorización de superadministración comprobada en el servidor. Solo la persona que confirma el cambio debe acreditar un ingreso reciente. Ver [Usuarios y permisos §22](../02-modules/USERS_AND_PERMISSIONS.md#22-acceso-de-usuarios-desde-la-consola-de-plataforma).

Se reutiliza `VerificationToken` con un prefijo independiente `email-change:<userId>:`. El identificador vincula usuario, organización, membresía, operador, ambas direcciones y versión de contraseña. Solo se guarda el hash del secreto. Vigencia de una hora y espera de 90 segundos entre solicitudes. Al confirmar, se toman los locks de identidad de los dos correos en orden estable y se vuelven a validar los accesos y la disponibilidad. El consumo, la actualización del mismo usuario, la revocación de enlaces anteriores y la auditoría de plataforma comparten transacción. El cambio avanza `passwordUpdatedAt` para invalidar sesiones JWT. El hash de contraseña se conserva. Los avisos de cambio se envían después de confirmar la transacción y un error del proveedor no revierte la operación.

### Duración de sesión

El control de sesión en el servidor (`getSession`) exige `User.status = ACTIVE` y `User.emailVerified` presente en la base para acceder a las rutas privadas, incluso con un JWT ya emitido.

- Estrategia: **JWT** (`session.strategy = "jwt"` en `packages/auth`).
- La navegación de documento renueva la sesión. El middleware omite la renovación para solicitudes en segundo plano y Server Actions. También se omite en `GET /api/auth/session`. Así, una respuesta tardía no restaura la cuenta anterior tras salir o cambiar de cuenta. Se conservan la validación y los cambios de sesión explícitos de Auth.js.
- La interfaz privada se desmonta al recibir el aviso de salida o detectar otro usuario. Mi perfil compara el usuario de la pantalla con el actor actual antes de guardar. El nombre y el correo se leen al validar la sesión en el servidor.
- **Idle `maxAge`:** **7 días** (`SESSION_IDLE_MAX_AGE_SEC`). Mientras el usuario navega, el middleware re-emite la cookie y extiende el `exp`; sin uso durante 7 días, expira. No es un tope duro desde el login.
- **Tope absoluto:** **30 días** desde `authTime` en el JWT (`SESSION_ABSOLUTE_MAX_AGE_SEC`), aunque el idle se renueve. El callback `jwt` devuelve `null` al vencer.
- Invalidación post-reset / suspend: claim `pwdAt` vs `User.passwordUpdatedAt` y status en Node (`getSession` → usado por `getCurrentUser`); el middleware Edge no valida contra DB (ADR-Auth-Credentials-01). Si `signOut` no puede borrar cookies en RSC, la request igual se niega (`null`).
- Credentials conserva en el JWT el `passwordUpdatedAt` de la contraseña que autenticó: no lo reemplaza con una lectura posterior que pudiera corresponder a un reset concurrente. Google exige `email_verified === true` antes de activar/vincular una cuenta. Verificación, reset y takeover actualizan mediante condiciones de estado; no sobrescriben una suspensión concurrente.
- No hay “remember me” aparte: UX larga = idle + absoluto arriba (o, a futuro, MFA / logout remoto).
- `updateAge` de Auth.js **no aplica** a estrategia JWT; no usarlo como control de lifetime.

Emisión y consumo de tokens de ambos propósitos se serializan por email normalizado con advisory transaction lock `824014002`. El cooldown se comprueba dentro de la transacción, los enlaces son de un solo uso y su vencimiento se vuelve a comprobar después de esperar el lock. Los hashes nunca se devuelven en DTO de perfil. El límite de nuevas contraseñas de bcrypt se valida sobre los bytes UTF-8 reales (72), preservando compatibilidad del login existente. Regresiones unitarias y SQL aisladas: [AG-01](./platform-audit/2026-11-03-ag-01-identity-access.md); no sustituyen una prueba del proveedor OAuth o del email real.

## Justificación para Bloqer 2.0

- Modelo de permisos **simple** en producto (VIEW / EDIT / APPROVE por módulo, [D-012](../00-product/DECISION_LOG.md)) mapea bien a **guards** en servidor.
- ERP necesita **sesión fuerte** y trazabilidad de **quién** aprueba o anula ([`../02-modules/AUDIT_LOG.md`](../02-modules/AUDIT_LOG.md)).
- Auth.js reduce tiempo de arranque frente a auth custom.

## Problemas que evita

- **JWT mal usado** en cliente con claims de permisos que envejecen mal.
- **Autorización solo en UI** (botones ocultos pero API abierta).

## Qué NO hacer

- No poner **roles finos por campo** en código (el producto los rechaza en Fase 1, [D-012](../00-product/DECISION_LOG.md)).
- No usar la **sesión** como única fuente de `tenant_id` sin validar membresía en base.
- No bloquear **2FA / políticas** aquí sin revisar [`../00-product/OPEN_QUESTIONS.md`](../00-product/OPEN_QUESTIONS.md) Q-016 — la arquitectura debe permitir proveedor MFA o reglas por rol más adelante.
- No documentar **secrets** ni flujos OAuth concretos en esta carpeta.

## Integración con multitenancy

- Tras autenticar, resolver **tenant activo** (selector en UI si aplica).
- Las mutaciones internas llevan **actor** (`user_id`) para auditoría. D-149/ADR-021 define la respuesta externa de proveedor como una capacidad acotada: `actorUserId=null`, `source=supplier_link` y vínculo a la invitación, sin atribuir identidad al emisor ni al visitante.

### Respuesta externa de cotizaciones (D-149)

No crea sesión Auth.js, cuenta, membresía ni rol de proveedor. La allowlist pública admite únicamente `/cotizar/<uuid>` y sus handlers `access`/`response`; todo handler comprueba el flag, origen y permiso delegado vigente. El bearer de 32 bytes llega en fragmento, se elimina de la URL en el cliente y se intercambia por cookie HttpOnly/Secure en HTTPS/SameSiteStrict con nombre y path por invitación. DB conserva sólo SHA-256; expira en siete días y es revocable. No-store, no-referrer, noindex y bloqueo de framing. ID, token y contexto quedan vinculados, incluso con varias empresas abiertas en pestañas simultáneas.

Crear/revocar/revisar/incorporar siguen requiriendo autenticación interna y permisos actuales de cotizaciones, empresa y obra. La respuesta pública no construye un ServiceContext ni invoca alta/adjudicación. Ver ADR-021 y TENANT_ISOLATION_MODEL.

## Referencias funcionales

- [`../02-modules/USERS_AND_PERMISSIONS.md`](../02-modules/USERS_AND_PERMISSIONS.md)
- [`../00-product/PERMISSIONS_MATRIX.md`](../00-product/PERMISSIONS_MATRIX.md)
- [`../00-product/USER_ROLES.md`](../00-product/USER_ROLES.md)
- [`../07-non-functional/SECURITY_AND_COMPLIANCE.md`](../07-non-functional/SECURITY_AND_COMPLIANCE.md)

## Documentos técnicos relacionados

- [`MULTITENANCY_ARCHITECTURE.md`](./MULTITENANCY_ARCHITECTURE.md)
- [`SECURITY_ARCHITECTURE.md`](./SECURITY_ARCHITECTURE.md)
- [`FRONTEND_ARCHITECTURE.md`](./FRONTEND_ARCHITECTURE.md)
