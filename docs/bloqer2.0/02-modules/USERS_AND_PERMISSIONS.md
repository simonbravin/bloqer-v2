# Usuarios y permisos

## 1. Objetivo
Administrar **usuarios del tenant**, **roles globales y por proyecto**, y permisos simples `VIEW / EDIT / APPROVE` por módulo ([D-012]).

## 2. Usuarios y roles que lo usan
- **ADMIN**, **OWNER** exclusivamente para cambios de permisos.

## 3. Problema que resuelve
Filtraciones entre empresas y acceso no controlado a datos financieros sensibles.

## 4. Datos que consume (inputs)
- Lista usuarios, roles definidos en [`USER_ROLES.md`](../00-product/USER_ROLES.md).
- Asignación proyecto ↔ usuario.

## 5. Datos que produce (outputs)
- **User**, **UserRoleAssignment**.
- Invitaciones ([Q-015]).

## 6. Entidades principales
- **User**, **Role**, **UserRoleAssignment**.

## 7. Estados y transiciones
Ver [`STATE_MACHINES.md`](../01-domain/STATE_MACHINES.md) § User.

## 8. Acciones disponibles
- Invitar / crear usuario.
- Asignar/quitar roles globales y por proyecto.
- Suspender / archivar usuario.
- Reset password / 2FA ([Q-016]).

## 9. Pantallas y vistas necesarias
- Lista usuarios con roles efectivos.
- Editor matriz simplificada (no por campo).
- **Referencia de techo RBAC** en `/configuracion/permisos`: matriz agrupada + notas internas por módulo (JSON en `Tenant`), sin sustituir la asignación real de roles por usuario (sigue en equipo / invitaciones).

## 10. Reglas de negocio
- **BR-MT-001**: aislamiento tenant ([BR-MT-001]).
- Rentabilidad neta solo OWNER/ADMIN por defecto ([D-013]).

## 11. Validaciones
- Email único por tenant.
- No último OWNER sin transferencia ([R-USR-002]).

## 12. Fórmulas relacionadas
_No aplica._

## 13. Casos borde
- Usuario en múltiples proyectos con roles distintos: permiso = unión ([PERMISSIONS_MATRIX.md](../00-product/PERMISSIONS_MATRIX.md) §4).

## 14. Reportes relacionados
- Auditoría de cambios permisos.

## 15. Relación con otros módulos
- Transversal a todo el sistema.

## 16. Permisos
Solo ADMIN/OWNER gestionan usuarios ([PERM §2.4]).

## 17. Eventos disparados / consumidos
- `user.*`, `user.role_assigned`.

## 18. Fase de implementación
**Fase 1**.

## 19. Preguntas abiertas
- Invitación email ([Q-015]); 2FA ([Q-016]); roles custom ([Q-024]).

## 20. Implementación vigente y revalidación AG-01 (03/11/2026)

- Invitación por email implementada según [D-064]. La cuenta global `User` y la membresía `UserMembership` son distintas; Equipo cambia membresía/roles, no suspende todas las organizaciones del usuario.
- Los roles fijos viven en `UserMembership.roles`; no existe una entidad persistida `Role`/`UserRoleAssignment` separada en el schema actual. `ProjectMembership` implementa el ACL [D-111]; `ProjectTeamMember` es el roster de avisos [D-091].
- Ingreso: cuenta, tenant y membresía activos, al menos un rol y anclaje de empresa válido. Una empresa explícita inválida no se convierte en acceso global. [D-092] solo completa un anclaje originalmente nulo.
- El último propietario elegible para operar exige cuenta y membresía activas. Roles/estado, asignaciones e invitaciones comparten bloqueo por tenant, lectura y auditoría dentro de transacción; se verificaron cambios simultáneos sobre SQL aislado.
- Gates de configuración y permisos se aplican en servidor y formularios. Consola de plataforma usa una autoridad distinta; un OWNER del tenant no obtiene acceso a `/platform`.
- El ciclo funcional general de User conserva estados objetivo no implementados; ver el **Hallazgo AG-01** en [STATE_MACHINES §21](../01-domain/STATE_MACHINES.md#21-user-usuario). No se agregó un flujo de archivado ni nuevos estados en esta auditoría.

Evidencia, correcciones y límites de ejecución: [informe AG-01](../08-architecture/platform-audit/2026-11-03-ag-01-identity-access.md).

## 21. WhatsApp personal · D-165

Desde Mi perfil cada titular con cuenta y membresía activas puede solicitar el alta o cambio para una empresa autorizada. Una membresía global elige explícitamente entre las empresas disponibles. La verificación requiere ingreso reciente y un código ligado a la misma sesión. Solamente otro ADMIN u OWNER activo de la misma empresa y con gestión de usuarios habilitada puede resolver el pedido verificado. No puede sustituir el número solicitado. El titular y el administrador autorizado pueden bloquear el acceso de inmediato. Desactivar al usuario o la membresía revoca los vínculos respectivos. Los datos de contacto del Directorio y los avisos no confieren acceso. Ver [guía §22.2](../GUIA_OPERATIVA_BLOQER_V2.md#222-mi-whatsapp).

## 22. Acceso de usuarios desde la consola de plataforma

El ingreso a la plataforma requiere cuenta activa y correo verificado. El registro con contraseña requiere confirmar el correo. Con Google se acepta la verificación explícita del mismo correo por el proveedor.

Al crear una cuenta por cualquiera de los dos métodos, Bloqer envía un correo individual a cada superadministrador de plataforma activo con correo verificado. El aviso incluye nombre, correo, método, fecha y estado de verificación al registrarse. Se envía una vez por alta, sin claves ni enlaces de acceso. La confirmación, los reenvíos y los ingresos posteriores no generan avisos de alta. Un error de entrega del aviso se registra sin impedir el alta.

La consola de plataforma permite a un superadministrador con sesión vigente, sin volver a identificarse, solicitar la corrección del email de una cuenta activa de Bloqer o enviar el enlace de restablecimiento al correo vigente. El alcance es global. La membresía y el tenant de origen deben estar activos. Los roles de empresa se administran por separado en Equipo. No se gestionan aquí las cuentas de superadministración.

La titular confirma desde el correo nuevo con un ingreso reciente a su cuenta actual. No necesita recibir correo en la dirección anterior. El cambio conserva el ID, el historial y todas las membresías, invalida enlaces y sesiones anteriores y avisa a ambas direcciones. Las cuentas vinculadas a Google quedan fuera de la corrección de email para preservar su identidad externa. El restablecimiento se realiza por enlace de un solo uso y genera un aviso al completar el cambio. La consola registra las solicitudes y la confirmación en la auditoría de plataforma sin claves ni enlaces.
