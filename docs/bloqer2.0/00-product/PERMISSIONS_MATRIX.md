# Permissions Matrix — Bloqer 2.0

> Matriz **rol × módulo × acción**. Decisión lockeada: el modelo es **simple** — `ver / crear-editar / aprobar`. Sin permisos a nivel campo.

---

## 1. Modelo de permisos

### Acciones posibles (universales)

| Acción | Significado |
|---|---|
| `VIEW` | Ver el módulo y sus registros |
| `EDIT` | Crear y editar registros (incluye borrado de borradores) |
| `APPROVE` | Confirmar / aprobar / cerrar registros que pasan a estado terminal |

### Reglas de implicación

- `APPROVE` **implica** `EDIT` **implica** `VIEW`.
- Pero `APPROVE` puede asignarse sin `EDIT` para casos donde el aprobador es distinto del creador (ej. flujo de 4 ojos en compras grandes).
- `EDIT` siempre implica permiso de **anular borradores propios**.
- `EDIT` **no implica** anular registros confirmados — eso requiere `APPROVE` + autoría o `ADMIN`.

---

## 2. Matriz global por módulo

Lectura: ✅ = permitido, ⛔ = no permitido, ⚙️ = configurable por Admin.

### 2.1 Operativos

| Módulo | OWNER | ADMIN | PM | PROJECT_FINANCE | FINANCE | TREASURER | PROCUREMENT | WAREHOUSE | SALES | VIEWER |
|---|---|---|---|---|---|---|---|---|---|---|
| Directorio | A | A | V | ⛔ | V | V | E (proveedores) | ⛔ | E (clientes) | V |
| Clientes | A | A | V | ⛔ | V | V | ⛔ | ⛔ | E | V |
| Proveedores | A | A | V | ⛔ | V | V | E | V | ⛔ | V |
| Subcontratistas | A | A | E (su proyecto) | ⛔ | V | V | E | ⛔ | ⛔ | V |
| Proyectos | A | A | E (su proyecto) | V | V | V | V | V | V | V |
| Cronograma | A | A | E (su proyecto) | ⛔ | V | V | ⛔ | ⛔ | ⛔ | V |
| Presupuestos | A | A | E (su proyecto) | V | V | V | ⛔ | ⛔ | V | V |
| WBS / Cómputos | A | A | E (su proyecto) | V | V | ⛔ | ⛔ | ⛔ | ⛔ | V |
| Contratos / Adendas | A | A | E (su proyecto) | V | V | V | ⛔ | ⛔ | E (cliente) | V |
| Change Orders | A | A | E (su proyecto) | ⛔ | V | ⛔ | ⛔ | ⛔ | ⛔ | V |
| RFIs | A | A | E (su proyecto) | ⛔ | V | ⛔ | ⛔ | ⛔ | ⛔ | V |
| Libro de Obra | A | A | E (su proyecto) | ⛔ | V | ⛔ | ⛔ | ⛔ | ⛔ | V |
| Certificaciones | A | A | E (su proyecto) | V | V | V | ⛔ | ⛔ | V | V |
| Solicitudes de compra (`PURCHASE_REQUESTS`) | A | A | E (su proyecto) | ⛔ | V | ⛔ | A | V | ⛔ | V |
| Compras / cotizaciones (`PROCUREMENT`) | A | A | E (su proyecto) | ⛔ | V | ⛔ | A | V | ⛔ | V |
| OC y Recepción (`PURCHASE_ORDERS`) | A | A | E (su proyecto) | ⛔ | V | ⛔ | A | E (recepción) | ⛔ | V |
| Subcontratos | A | A | E (su proyecto) | ⛔ | V | ⛔ | E | ⛔ | ⛔ | V |
| Inventario | A | A | V (su proyecto) | ⛔ | V | ⛔ | V | A | ⛔ | V |
| Depósitos | A | A | V | ⛔ | V | ⛔ | V | A | ⛔ | V |
| Documentos | A | A | E (su proyecto) | E | E | E | E | V | E | V |
| Notificaciones | A | A | V | V | V | V | V | V | V | V |

> Capataz (`SITE_FOREMAN`) y `PROJECT_VIEWER`: techos en `packages/domain/src/permissions/matrix.ts` y columnas en `/configuracion/permisos` (ver también [`USER_ROLES.md`](./USER_ROLES.md) §3).

Códigos: `V`=VIEW, `E`=EDIT (incluye VIEW), `A`=APPROVE (incluye EDIT y VIEW), `⛔`=sin acceso.

### 2.2 Financieros

> **Company vs project ([D-056](./DECISION_LOG.md) + [D-111](./DECISION_LOG.md#d-111--project-membership-acl-procurement--view-projects-treasury-sin-viewer)):** hub `/finanzas`, CxC/CxP corporativos y GL: `OWNER` / `ADMIN` / `FINANCE` / `TREASURER` / `VIEWER` (lectura). **Tesorería / bancos / caja / transferencias:** `OWNER` / `ADMIN` / `FINANCE` / `TREASURER` solamente (`VIEWER` sin `VIEW TREASURY`). PM / `PROJECT_FINANCE` / PROCUREMENT / SALES = project tools (sin caja empresa).

| Módulo | OWNER | ADMIN | PM | PROJECT_FINANCE | FINANCE | TREASURER | PROCUREMENT | SALES | VIEWER |
|---|---|---|---|---|---|---|---|---|---|
| Tesorería | A | A | ⛔ | ⛔ | A | A | ⛔ | ⛔ | V |
| Cuentas Bancarias | A | A | ⛔ | ⛔ | A | A | ⛔ | ⛔ | V |
| Conciliación Bancaria | A | A | ⛔ | ⛔ | A | A | ⛔ | ⛔ | V |
| Ventas / Cobranzas | A | A | E (su proyecto) | E (su proyecto) | A | E | ⛔ | E (su proyecto) | V |
| Gastos / Pagos | A | A | E (su proyecto) | E (su proyecto) | A | A | E (compras / su proyecto) | ⛔ | V |
| Transferencias internas | A | A | ⛔ | ⛔ | A | A | ⛔ | ⛔ | V |
| Cuentas por Cobrar | A | A | E (su proyecto) | E (su proyecto) | A | E | ⛔ | E (su proyecto) | V |
| Cuentas por Pagar | A | A | V (su proyecto) | V (su proyecto) | A | E | E (su proyecto / compras) | ⛔ | V |
| Impuestos / Retenciones | A | A | V (su proyecto) | V (su proyecto) | A | V | E | E | V |
| Contabilidad (libro mayor) | A | A | ⛔ | ⛔ | A | V | ⛔ | ⛔ | V |
| Cierre de Periodo | A | A | ⛔ | ⛔ | ⛔ | ⛔ | ⛔ | ⛔ | ⛔ |
| Hub `/finanzas` empresa | ✅ | ✅ | ⛔ | ⛔ | ✅ | ✅ | ⛔ | ⛔ | ✅ (lectura) |

### 2.2.1 `PermissionModule` en código (Phase 7C; audit Phase 12A)

En `packages/domain/src/permissions/matrix.ts`, las claves son las únicas strings válidas para `can(roles, acción, módulo)`.

- **ACCOUNTING:** plan de cuentas y asientos del libro mayor (debe/haber); lectura `VIEW ACCOUNTING`; mutaciones `EDIT ACCOUNTING` (OWNER/ADMIN/FINANCE `APPROVE` ⇒ también EDIT). Sin atajo `VIEW PROJECTS` en rutas globales de contabilidad (Phase 11A).
- **AR:** facturas de venta, cuentas por cobrar, cobranzas (mutación `EDIT AR` en servicios; lectura en proyecto también con `VIEW PROJECTS` donde aplica — ver `PERMISSIONS_ROUTE_MATRIX.md`).
- **Removido:** `SALES_COLLECTIONS` — no se usaba en gates de servicios; capacidad unificada en `AR`.
- Otros módulos financieros siguen en la unión `PermissionModule` aunque algunos aún no tengan `can()` en cada servicio (p. ej. `EXPENSES_PAYMENTS`, `BANK_RECONCILIATION`): la matriz documental §2.2 sigue siendo la guía de producto; el código agrega gates de a poco. **Huecos documentados** en §9 *Remaining RBAC decisions*.

### 2.2.2 Pantalla `/configuracion/permisos` (referencia RBAC)

- Matriz **solo lectura** (techo por rol × módulo) generada desde `buildPermissionMatrixGrid()`; la UI agrupa columnas por categoría y permite **notas internas por módulo** persistidas en `Tenant.permissionMatrixNotes` — ver [ADR-Phase1-05](../08-architecture/ARCHITECTURE_DECISION_RECORDS.md) y [`PERMISSIONS_ROUTE_MATRIX.md`](../08-architecture/PERMISSIONS_ROUTE_MATRIX.md).

### 2.3 Reportes

| Reporte | OWNER | ADMIN | PM | PROJECT_FINANCE | FINANCE | TREASURER | PROCUREMENT | WAREHOUSE | SALES | VIEWER |
|---|---|---|---|---|---|---|---|---|---|---|
| Rentabilidad bruta del proyecto | V | V | V (su proyecto) | V (su proyecto) | V | V | ⛔ | ⛔ | ⛔ | V |
| Rentabilidad neta del proyecto | V | V | ⚙️ | ⚙️ | ⚙️ | ⚙️ | ⛔ | ⛔ | ⛔ | ⚙️ |
| Rentabilidad neta consolidada | V | V | ⛔ | ⛔ | ⚙️ | ⚙️ | ⛔ | ⛔ | ⛔ | ⚙️ |
| Presupuesto vs Real | V | V | V (su proyecto) | V (su proyecto) | V | V | V (su área) | ⛔ | V (su área) | V |
| Avance vs Costo | V | V | V (su proyecto) | V (su proyecto) | V | V | V | ⛔ | ⛔ | V |
| Cashflow Real | V | V | V (su proyecto) | V (su proyecto) | V | V | ⛔ | ⛔ | ⛔ | V |
| Proyección de Caja | V | V | V (su proyecto) | ⛔ | V | V | ⛔ | ⛔ | ⛔ | V |
| AR (aging) | V | V | V (su proyecto) | V (su proyecto) | V | V | ⛔ | ⛔ | V | V |
| AP (aging) | V | V | V (su proyecto) | V (su proyecto) | V | V | V | ⛔ | ⛔ | V |
| Stock / Valorización | V | V | V (su proyecto) | ⛔ | V | ⛔ | V | V | ⛔ | V |
| Compras por proveedor | V | V | V (su proyecto) | ⛔ | V | ⛔ | V | V | ⛔ | V |
| Compras multi-proyecto | V | V | ⛔ | ⛔ | V | ⛔ | V | V | ⛔ | V |
| Materiales más caros | V | V | V (su proyecto) | ⛔ | V | ⛔ | V | V | ⛔ | V |
| Evolución de certificaciones | V | V | V (su proyecto) | V (su proyecto) | V | V | ⛔ | ⛔ | V | V |
| Auditoría | V | V | ⛔ | ⛔ | ⛔ | ⛔ | ⛔ | ⛔ | ⛔ | ⛔ |
| Query Builder | V | V | V (su proyecto) | V (su proyecto) | V | V | V (su área) | V (su área) | V (su área) | V |
| Dashboard ejecutivo | V | V | V (su proyecto, recortado) | V (su proyecto, recortado) | V | V | ⛔ | ⛔ | ⛔ | V |

### 2.4 Administración

| Módulo | OWNER | ADMIN | otros |
|---|---|---|---|
| Usuarios y Roles | A | A | ⛔ |
| Configuración del Tenant | A | A | ⛔ |
| Master Data (catálogos) | A | A | V |
| Auditoría | V | V | ⛔ |
| Multi-empresa (si aplica) | A | A | ⛔ |
| Facturación del SaaS | A | ⛔ | ⛔ |

---

## 3. Permisos especiales por contexto

Más allá de la matriz, hay permisos atados a **contextos específicos**:

| Permiso especial | Quién lo tiene | Cuándo aplica |
|---|---|---|
| Anular movimiento `CONFIRMED` | OWNER, ADMIN | Siempre |
| Anular certificación `ISSUED` | OWNER, ADMIN, PM (si está en periodo abierto) | Periodo abierto |
| Reabrir periodo cerrado | OWNER, ADMIN | Cualquier momento (queda auditado) |
| Cancelar obra `ACTIVE`/`ON_HOLD` | OWNER, ADMIN | Motivo obligatorio; sin documentos operativos abiertos ([BR-PROJ-005], [PERM-007]) |
| Reactivar obra `CANCELLED` | OWNER, ADMIN | Motivo obligatorio; restaura estado previo ([BR-PROJ-006], [PERM-007]) |
| Editar comprobante con valor legal emitido | _nadie_ | Nunca; se anula y se reemite |
| Ver `PROJECT_MANAGER` en obra ajena | OWNER, ADMIN | Siempre |
| Cambiar tenant de un usuario | OWNER (origen y destino) | Casos excepcionales |
| Forzar tipo de cambio histórico | OWNER, ADMIN | Cierre de periodo |
| Aprobar OC sobre cierto monto | Configurable: OWNER, ADMIN, o PM con habilitación | Si Admin define umbral |
| Encender/apagar edición excepcional de presupuesto `APPROVED` (tenant y/o obra) ([D-088]) | OWNER, ADMIN | Default OFF; ambos flags ON para editar partidas + economía; `CLOSED` nunca |

---

## 4. Reglas de combinación de roles

- Si una persona tiene múltiples roles, sus permisos son la **unión** de los permisos de cada rol.
- Un permiso `⚙️` (configurable) requiere que **algún rol que la persona tenga** lo habilite explícitamente.
- Permisos por proyecto **se suman** a los globales en el contexto del proyecto.
- Si un usuario es `FINANCE` global y `VIEWER` en un proyecto: en ese proyecto sigue viendo lo financiero del proyecto, pero no puede editar lo operativo.

---

## 5. Reglas que NO se pueden quebrar (hardcoded)

- **PERM-001**: ningún rol distinto a `OWNER` o `ADMIN` puede cerrar periodos.
- **PERM-002**: ningún rol puede editar un comprobante legal emitido.
- **PERM-003**: ningún rol puede ver datos de **otro tenant**.
- **PERM-004**: ningún rol distinto a `OWNER` puede transferir la propiedad del tenant.
- **PERM-005**: ningún rol distinto a `ADMIN` u `OWNER` puede modificar permisos de otros usuarios.
- **PERM-006**: la rentabilidad neta consolidada está bloqueada para roles fuera de `OWNER` y `ADMIN` salvo habilitación explícita.
- **PERM-007**: cancelar obra `ACTIVE`/`ON_HOLD` y reactivar obra `CANCELLED` solo **OWNER** o **ADMIN** ([D-042]).

---

## 6. Cómo se resuelve un permiso (algoritmo conceptual)

```
function can(usuario, accion, modulo, contexto):
    if accion in PERMISOS_HARDCODED:
        return PERMISOS_HARDCODED[accion](usuario)
    permisos_efectivos = union(roles_globales(usuario)) + union(roles_proyecto(usuario, contexto.proyecto))
    return accion in permisos_efectivos[modulo]
```

Detalle: un módulo "ve" datos de su tenant solamente; si la acción cruza tenants, se rechaza siempre.

---

## 7. Auditoría de permisos

Toda acción de cambio de permisos queda registrada con:

- Usuario que cambió.
- Usuario afectado.
- Permiso anterior / nuevo.
- Timestamp.
- Motivo (campo de texto opcional).

Esto se almacena en el log de auditoría general (ver [`02-modules/AUDIT_LOG.md`](../02-modules/AUDIT_LOG.md) — Fase B).

---

## 8. Preguntas abiertas

- ¿Hay umbral de monto para aprobación obligatoria de OCs (ej. mayores a X requieren aprobación de Admin)?
- ¿El `PROJECT_VIEWER` para cliente externo en Fase 1 o Fase 2/3?
- ¿Dos usuarios distintos pueden tener `OWNER` simultáneamente o es uno único?
- ¿Roles personalizables por tenant (ej. tenant define "Coordinador") o solo los predefinidos?

---

## 9. Remaining RBAC decisions (Phase 12A)

Esta sección **no** cambia reglas de código; documenta huecos entre matriz documental, union `PermissionModule` y gates actuales en servicios.

### 9.1 Módulos matriz vs cables en servicios

- Varios `PermissionModule` existen para **paridad** con la matriz papel §2.1–2.4 y para expansiones futuras; **no** todos aparecen en `can()` dentro de `packages/services` todavía. Los gates operativos suelen usar el módulo **agregado** (ej. `PROCUREMENT` para OC/recepciones; `TREASURY` para cuentas/movimientos/transferencias; `DIRECTORY` para contactos).
- **`DOCUMENTS`:** presente en la union; las reglas efectivas de adjuntos pasan por `document.service` y combinan `linkedEntityType` + `VIEW`/`EDIT` del módulo enlazado (`PROJECTS`, `JOBSITE_LOG`, …), no por un único `can(…, DOCUMENTS)` global.

### 9.2 Inbox y `NOTIFICATIONS`

- La matriz otorga `VIEW NOTIFICATIONS` a roles típicos; la ruta **`/notificaciones`** permanece accesible a **cualquier** usuario con membresía activa en el tenant (**sin** exigir `VIEW NOTIFICATIONS`) para bandeja personal. Acceso por **campana** ([D-054]/[D-087]), no por sidebar de empresa ni de obra. Alertas operativas (`/notificaciones/alertas`) y log de emails siguen restringidas a **OWNER**/**ADMIN**. Si en el futuro se exige el permiso para la bandeja, es cambio de producto explícito.

### 9.3 Aging global y `PROJECT_MANAGER` — cerrado [D-056]

- **Antes:** PM con `EDIT AR` ⇒ `VIEW AR` ⇒ aging CxC tenant-wide.
- **Ahora:** listados/hub company AR/AP requieren rol de company finance (`OWNER`/`ADMIN`/`FINANCE`/`TREASURER`/`VIEWER`). PM y `PROJECT_FINANCE` usan rutas de proyecto.

### 9.3b Pagos AP / débito de tesorería — [D-069]

- Emitir factura / abrir CxP: sigue `EDIT AP` (proyecto) o company-finance + `EDIT AP` (corporativo).
- **Registrar o cancelar Payment** (elige cuenta bancaria): `canRegisterApPayment` = company-finance + `EDIT AP`, **o** `EDIT TREASURY`. PROCUREMENT/PM no debitan caja.
- Notificaciones: `PAYABLE_READY_TO_PAY` (finanzas/tesorería + OWNER/ADMIN) y `PAYMENT_CONFIRMED` (compras + OWNER/ADMIN). Canal por empresa `apPaymentNotificationChannel` ([D-070]): `IN_APP` o `IN_APP_AND_EMAIL` (default). UI en `/configuracion/politicas`.
- **Cobranza CxC ([D-072]):** solo `Collection` acredita banco. Al emitir factura de venta de **proyecto** con saldo pendiente → `RECEIVABLE_READY_TO_COLLECT` a OWNER/ADMIN/FINANCE/TREASURER. PM/`PROJECT_FINANCE` **pueden** seguir cobrando (`EDIT AR`); no se les notifica como audiencia de “aplicar cobro”.

### 9.4 Certificaciones vs atajo `VIEW PROJECTS`

- **`certification.service`** valida `CERTIFICATIONS` sin combinar `VIEW PROJECTS` en el mismo guard que libro de obra/documentos. Es coherente con tratar certificaciones como módulo fuerte; roles solo-proyecto sin `CERTIFICATIONS` no acceden (p. ej. **`WAREHOUSE`** no tiene `CERTIFICATIONS` en la matriz).

### 9.5 Módulos habilitados por tenant (Phase 12B foundation)

- **Modelo:** tabla **`tenant_module_settings`** (`TenantModuleSetting`): `tenantId`, `moduleKey` (string validado contra `PermissionModule` / lista `OVERVIEW_MODULES`), `isEnabled`, `internalNotes`; único `(tenantId, moduleKey)`.
- **Regla de producto:** **rol (`can`) ≠ módulo disponible.** El usuario efectivo requiere **ambos** para la navegación principal que ya combina checks (Phase 12B). Los roles definen **capacidad**; el flag de tenant define que el módulo esté **habilitado/contratado** para esa organización.
- **Default:** si **no** hay fila para un `moduleKey`, el módulo se considera **habilitado** (compatibilidad con datos existentes).
- **Quién edita:** solo **superadmin de plataforma** (`/platform/tenants/[tenantId]/modules`), nunca `OWNER`/`ADMIN` del tenant en 12B.
- **Qué falta (Phase 12C recomendado):** aplicar el mismo criterio en **servicios** para rutas profundas y APIs, no solo en el sidebar. **Phase 13G:** cubierto para **`jobsite-log.service`** (`JOBSITE_LOG`) — ver `PERMISSIONS_ROUTE_MATRIX.md`.

### 9.6 Phase 13F — auditoría final (sin cambiar poderes de rol)

Decisiones **confirmadas** como coherentes con docs existentes (no se modificó `matrix.ts`):

| Tema | Resultado |
|------|-----------|
| **PM + aging CxC/CxP global** | **Cerrado [D-056]:** company AR/AP requieren rol company-finance; PM/`PROJECT_FINANCE` solo project tools. |
| **`/notificaciones` sin `VIEW NOTIFICATIONS`** | Se mantiene: bandeja personal para cualquier miembro activo; §9.2. |
| **Certificaciones vs `VIEW PROJECTS`** | Se mantiene módulo fuerte `CERTIFICATIONS` en `certification.service`; sin atajo `VIEW PROJECTS` en el mismo guard. |
| **Platform vs tenant OWNER/ADMIN** | Independientes: `/platform` vía `isPlatformSuperadmin`; tenant RBAC no otorga plataforma ni al revés. |
| **Nav principal vs módulo tenant** | Cada ítem con `require` combina `can()` **y** `isTenantModuleEnabled` para cada hoja del árbol `require` (Phase 12B). `/dashboard` sin gate de módulo. |

**Código tocado en 13F:** ninguno en `matrix.ts` — solo documentación cruzada.

### 9.7 Prisma / ERD (Phase 13E)

Resumen ejecutivo en [`08-architecture/PRISMA_ERD_AUDIT.md`](../08-architecture/PRISMA_ERD_AUDIT.md) (ledger único, adjuntos, soft-FKs aceptados, advertencias de migración).
## Respuestas externas de proveedores — D-149

Este flujo no agrega un rol ni una membresía. Crear/revocar/listar/revisar/incorporar invitaciones requiere `canManageProcurementQuotes`, módulo Compras habilitado y el alcance vigente de tenant/empresa/proyecto de la SC. Crear e incorporar requieren SC Enviada y obra activa. Revocar no elimina evidencia recibida.

El visitante sin cuenta sólo puede consultar el snapshot mínimo y enviar una respuesta para la invitación cuyo token posee. El permiso se deriva del registro, nunca de IDs de empresa/tenant indicados por el visitante. Se revalida la autoridad actual del emisor, proveedor, SC, vencimiento y revocación en cada acceso. No puede consultar ERP, archivos, presupuesto, otras ofertas, chat ni crear una cotización operativa. La auditoría de respuesta identifica «Proveedor por enlace (identidad no verificada)». Ver ADR-021; capacidad apagada por defecto.

## WhatsApp oficial — D-151

Configurar/rotar/desconectar, registrar consentimiento/baja y consultar diagnósticos: OWNER/ADMIN vigente de la empresa activa. Las consultas nunca devuelven token ni ciphertext. Enviar OC: EDIT PURCHASE_ORDERS + módulo PROCUREMENT + acceso actual a obra/empresa, OC APPROVED/CONFIRMED/PARTIALLY_RECEIVED/RECEIVED y destinatario proveedor de esa OC. Avisos internos: destinatario de la notificación con membresía activa y permiso de aprobación vigente; el enlace exige sesión normal. No agrega permiso para confirmar, aprobar, recibir o pagar desde WhatsApp. Historial limitado al alcance autorizado; UNKNOWN no ofrece reenvío.

### Respuestas B4 — D-152

| Operación | Autoridad vigente |
|---|---|
| Bandeja completa, sin vínculo, asociación manual y recuperación | OWNER/ADMIN de la empresa activa; entrega y remitente de la misma conexión/empresa |
| Leer/revisar respuestas vinculadas a una OC | EDIT PURCHASE_ORDERS, PROCUREMENT habilitado y acceso actual a empresa/obra; la consulta de OC no expone respuestas de otras compras |
| Abrir una OC desde administración | Revalidar acceso a la OC; administrar el canal no elude permisos de la operación |
| Recepción / baja exacta | Proveedor autenticado por firma y conexión; baja sólo sobre identidad conocida y consentimiento no posterior al mensaje |

Todas las mutaciones humanas revalidan membresía y versión; la respuesta no concede acceso ni consentimiento. Contenido privado fuera de Bloqer AI.

### Ingreso documental AP — D-154 / ADR-024

DocumentIntakeItem es una raíz tenant/empresa con proyecto opcional y referencias compuestas por tenant a empresa, proyecto, original y factura resultante. Un original y un resultado pertenecen como máximo a un ingreso. Leer exige VIEW AP y alcance de empresa/obra; modificar exige EDIT AP con el guard corporativo vigente para filas sin obra. Finalizar conserva los controles del alta SupplierInvoice; recuperar un resultado finalizado requiere lectura actual de la factura. El enlace DOCUMENT_INTAKE_ITEM aplica los mismos permisos al original. No amplía el acceso por conocer un UUID ni cambia la matriz de roles. Contrato: ../08-architecture/DOCUMENT_INTAKE_RECOVERY_CONTRACT.md.
