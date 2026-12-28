# State Machines — Bloqer 2.0

> Cada **entidad importante** tiene una máquina de estados explícita.  
> Estados se nombran en `UPPER_SNAKE_CASE` en **inglés** (ver [`AGENTS.md`](../AGENTS.md) §8).  
> La transición se hace via **eventos** (acciones del usuario o del sistema).

---

## Canonical naming and language rules

- Los **nodos de estado** en los diagramas y las tablas de este archivo son **valores canónicos** (inglés) tal como deben persistirse en código y API.
- Las **etiquetas en español** sobre las flechas Mermaid (p. ej. *emitir*, *anular*, *aprobar*) describen la **acción de negocio / copy de UI**, no el literal del enum.
- **Tabla enum ↔ label (es-AR)** y principios completos: [`AGENTS.md`](../AGENTS.md#3-canonical-naming-and-language-rules) §3, [`GLOSSARY.md`](../00-product/GLOSSARY.md#canonical-naming-and-language-rules).

---

## 1. Convenciones

**Clasificación de oferta (D-118):** `ProcurementQuoteLine.offerKind` usa `QUOTED` (Cotizado), `NOT_QUOTED` (No cotizado) y `BONIFIED` (Bonificado); null = histórico sin clasificar. Es un atributo del renglón, no un estado de workflow. No modifica las máquinas de SC, cotización u OC ni reabre documentos procesados.

- **Estado inicial** se marca con `( )`.
- **Estado terminal** se marca con `[X]`.
- Las flechas indican **transiciones permitidas**. Cualquier transición no listada es **prohibida**.
- Acciones especiales: `cancel`, `reopen`, `archive` cuando aplican.

---

## 2. Project (Proyecto)

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> ACTIVE : activar
  DRAFT --> CANCELLED : cancelar
  ACTIVE --> ON_HOLD : pausar
  ON_HOLD --> ACTIVE : reanudar
  ACTIVE --> COMPLETED : finalizar
  ACTIVE --> CANCELLED : cancelar
  ON_HOLD --> CANCELLED : cancelar
  CANCELLED --> DRAFT : reactivar
  CANCELLED --> ACTIVE : reactivar
  CANCELLED --> ON_HOLD : reactivar
  COMPLETED --> [*]
  CANCELLED --> [*]
```

### Reglas

- `DRAFT` no admite operaciones financieras ni operativas de obra (OC, certificaciones, facturas, pagos, cobros, stock imputado, subcontratos, libro de obra). **Sí** admite presupuesto/WBS en planificación ([BR-PROJ-004], [D-042]).
- `ACTIVE` admite todas las operaciones.
- `ON_HOLD` permite ver pero **no** nuevos movimientos operativos ni financieros ([BR-PROJ-003]).
- `COMPLETED` solo lectura (no nuevas certificaciones, OCs, movimientos).
- `CANCELLED` solo lectura permanente; **no** elimina presupuestos ni documentos financieros existentes ([BR-PROJ-004]).
- Cancelar desde `ACTIVE`/`ON_HOLD`: solo **OWNER** o **ADMIN**; motivo obligatorio; bloqueo si hay documentos operativos abiertos ([BR-PROJ-005], [PERM-007]).
- Cancelar desde `DRAFT`: roles con `EDIT PROJECTS` (p. ej. PM).
- Reactivar `CANCELLED` → estado previo (`status_before_cancellation`); solo **OWNER** o **ADMIN**; motivo obligatorio ([BR-PROJ-006], [PERM-007]).

---

## 3. Budget (Presupuesto)

### 3.1 `status` — ciclo de vida

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> IN_REVIEW : enviar a revision
  IN_REVIEW --> APPROVED : aprobar
  IN_REVIEW --> RETURNED_FOR_CHANGES : devolver para cambios
  RETURNED_FOR_CHANGES --> IN_REVIEW : reenviar a revision
  RETURNED_FOR_CHANGES --> DRAFT : descartar revision
  APPROVED --> CLOSED : cerrar
  DRAFT --> CANCELLED : cancelar
  IN_REVIEW --> CANCELLED : cancelar antes de aprobar
  RETURNED_FOR_CHANGES --> CANCELLED : cancelar antes de aprobar
  APPROVED --> SUPERSEDED : reemplazado por nueva version
  CLOSED --> SUPERSEDED : reemplazado por nueva version
  SUPERSEDED --> [*]
  CLOSED --> [*]
  CANCELLED --> [*]
```

### 3.2 Tabla — estado del presupuesto vs ediciones permitidas

| Estado | ¿Aprobado? | Edición económica / WBS / estructura vendida | Metadata / notas permitidas |
|---|---|---|---|
| `DRAFT` | No | **Sí**, completa | Sí |
| `IN_REVIEW` | **No** | **No** cambios estructurales (WBS, cantidades, PU, fórmulas, márgenes, impuestos, moneda, alcance vendido, condiciones contractuales, plazos de pago frente a cliente). Solo **comentarios de revisión**, **adjuntos de revisión** y metadata no económica si el workflow lo permite ([BR-BUD-007]) | Notas/comentarios revisión |
| `RETURNED_FOR_CHANGES` | No | **Sí** (el responsable corrige; luego debe **`IN_REVIEW`** de nuevo) | Sí |
| `APPROVED` | Sí (interno) | **No** por defecto ([BR-BUD-006]). **Excepción [D-088]:** editable por completo (partidas + economía) solo si kill-switch de tenant **y** flag de obra están ON; `CLOSED` no aplica | **Sí** según whitelist metadata ([BR-BUD-006]) |
| `CLOSED` | Sí (base contractual/comercial) | **No**; cambios vendidos solo **Adenda** + budget hijo ([BR-BUD-002], [D-005]) | **Solo** whitelist [BR-BUD-008]: `internal_notes`, `attachments`, `tags`, `display_order`, `non_contractual_reference_code`, `assigned_internal_responsible`. **Prohibido** todo lo usado por certificaciones, contratos, adendas, reportes o rentabilidad (WBS, cantidades, PU, costo, márgenes, impuestos, precio venta, moneda, alcance cliente, términos contractuales, plazos de pago, etc.) |

`SUPERSEDED` y `CANCELLED`: solo lectura salvo procesos excepcionales auditados.

### Reglas — resumen

- `DRAFT`: edición económica completa.
- `IN_REVIEW`: **no** aprobado; **sin** mutación estructural; solo revisión ([BR-BUD-007]).
- `RETURNED_FOR_CHANGES`: editable; reentrada a aprobación vía `IN_REVIEW` (`budget.returned_for_changes` / `budget.submitted_for_review`).
- `APPROVED`: bloqueo económico estructural por defecto; metadata según [BR-BUD-006]. Excepción controlada [D-088] (ambos flags ON).
- `CLOSED`: base contractual; solo metadata [BR-BUD-008] ([BR-BUD-002]); **sin** excepción de toggle.
- `SUPERSEDED`: histórico.
- `CANCELLED`: nunca vigente como aprobado.
- Cancelación previa a aprobación ([D-121]): `DRAFT`, `IN_REVIEW` o `RETURNED_FOR_CHANGES` → `CANCELLED`, con `EDIT BUDGETS` y acceso a la obra; no se cancela desde `APPROVED`/`CLOSED`.

## Hallazgo — AG-04: diagrama de cancelación del presupuesto

El diagrama omitía los orígenes de revisión que el código ya permitía. Q-068 fue resuelta explícitamente por el Owner en D-121: se conservan los tres orígenes actuales y se excluyen presupuestos aprobados/cerrados. No se agrega un estado ni un evento.

**Change Order vs Adenda:** un **Change Order** aprobado **no** sustituye una **Adenda** cuando cambia precio vendido, alcance contractual o WBS contractual cerrada ([BR-CO-003]).

---

## 4. Contract (Contrato)

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> ACTIVE : firmar / activar
  ACTIVE --> EXPIRED : vencer
  ACTIVE --> CANCELLED : cancelar
  DRAFT --> CANCELLED : cancelar
  EXPIRED --> [*]
  CANCELLED --> [*]
```

### Reglas

- Adendas se crean con contrato en `ACTIVE`.
- `EXPIRED` ocurre por fecha `end_date`; sigue siendo consultable.
- Renovación = nuevo Contract referenciando el anterior.

### 4.2 Addendum (Adenda)

> Instrumento contractual/económico ligado a un `Contract`. Módulo: [`02-modules/CONTRACTS_AND_ADDENDUMS.md`](../02-modules/CONTRACTS_AND_ADDENDUMS.md).

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> IN_REVIEW : enviar a revision
  DRAFT --> CANCELLED : cancelar
  IN_REVIEW --> APPROVED : aprobar internamente
  IN_REVIEW --> DRAFT : devolver con observaciones
  IN_REVIEW --> CANCELLED : cancelar tramite
  APPROVED --> SIGNED : registrar firma
  APPROVED --> CANCELLED : cancelar antes de firmar
  SIGNED --> CANCELLED : anular firmada excepcional
  SIGNED --> [*]
  CANCELLED --> [*]
```

#### Tabla — transiciones permitidas (Addendum)

| Desde | Hacia | Acción / notas |
|---|---|---|
| `DRAFT` | `IN_REVIEW` | Envío a revisión legal/comercial |
| `DRAFT` | `CANCELLED` | Descarte |
| `IN_REVIEW` | `APPROVED` | Aprobación interna |
| `IN_REVIEW` | `DRAFT` | Devolución con observaciones |
| `IN_REVIEW` | `CANCELLED` | Cancelación del trámite |
| `APPROVED` | `SIGNED` | Firma de partes registrada en sistema |
| `APPROVED` | `CANCELLED` | Antes de firmar |
| `SIGNED` | `CANCELLED` | Solo proceso excepcional auditado |

#### Eventos (Addendum)

| Evento | Transición típica |
|---|---|
| `addendum.submitted_for_review` | `DRAFT` → `IN_REVIEW` |
| `addendum.approved` | `IN_REVIEW` → `APPROVED` |
| `addendum.returned_to_draft` | `IN_REVIEW` → `DRAFT` |
| `addendum.signed` | `APPROVED` → `SIGNED` |
| `addendum.cancelled` | → `CANCELLED` (desde estados permitidos en tabla) |

#### Reglas críticas (Addendum)

- **Solo `SIGNED`** habilita impacto sobre **base contractual/comercial** (p. ej. creación/aplicación de `Budget` complementario, referencias de contrato vigente) ([BR-CO-003]).
- `APPROVED` sin `SIGNED` **no** altera la base cerrada ni reemplaza una adenda firmada en reporting legal.
- Un **Change Order aprobado** puede originar una adenda, pero **no** sustituye el flujo `SIGNED` para efectos contractuales.

---

## 5. Certification (Certificación)

### 5.1 `status` — ciclo de vida documental / operativo

Valores canónicos: `DRAFT`, `ISSUED`, `APPROVED`, `REJECTED`, `CANCELLED`.  
**No** incluye `INVOICED` ni `PAID` ([BR-CERT-007], [BR-CERT-PAYMENT-001]): la facturación y el cobro viven en `SalesInvoice`, `Receivable` y `Collection`. Saber si una certificación **fue facturada** = existe **`SalesInvoice` / `Receivable` vinculada** (p. ej. `certification_id`), **no** un estado `INVOICED` en `Certification.status`.

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> ISSUED : emitir
  DRAFT --> CANCELLED : cancelar
  ISSUED --> APPROVED : cliente aprueba
  ISSUED --> REJECTED : cliente rechaza
  ISSUED --> CANCELLED : anular
  APPROVED --> CANCELLED : anular
  REJECTED --> [*]
  CANCELLED --> [*]
```

### Reglas — `status`

- `DRAFT` admite edición en la modalidad de la obra. Según D-169, solo ADMIN u OWNER puede eliminar un borrador nunca emitido si tiene importe cero, sin partidas, sin factura y sin documentos vinculados, previa confirmación de notas. La eliminación deja auditoría y libera el último número disponible. La cancelación conserva el registro y su número.
- `ISSUED`: bloquea edición ([BR-CERT-004]).
- `APPROVED`: cliente aceptó; habilita facturación **sin** cambiar este `status` al emitir factura.
- `REJECTED`: cliente rechazó; terminal (no se factura salvo nuevo ciclo de certificación).
- `CANCELLED`: anulación con motivo; ver impacto en facturas/AR ([BR-CERT-005]).

### 5.2 `payment_status` — derivado financiero (no ciclo de vida)

Atributo **derivado** (solo lectura en operación normal): `UNPAID` | `PARTIALLY_PAID` | `PAID` | `OVERDUE`.

- Se **calcula** a partir de las **`Receivable` activas** vinculadas a la certificación (típicamente vía `SalesInvoice.certification_id` y líneas de aplicación de **`Collection`**). **No** es una transición de `Certification.status` y **no** se fija manualmente salvo **ajuste financiero excepcional** auditado (misma categoría que correcciones de AR; no es flujo estándar).
- **Prioridad de lectura sugerida:** si alguna receivable vinculada está vencida con saldo > 0 → `OVERDUE` (aunque haya cobro parcial); si no, y saldo total > 0 con cobros aplicados → `PARTIALLY_PAID`; si todas las receivables vinculadas están saldadas → `PAID`; si no hay deuda registrada o saldo total pendiente sin cobros → `UNPAID`.
- Al **confirmar/anular cobranzas** o **emitir/anular facturas** que afecten AR, el sistema **recalcula** `payment_status` (eventos de AR/cobranza, no un evento de “pago de certificación” como cambio de estado).

`SubcontractCertification` usa **`settlement_status`** derivado (AP/pagos), no `payment_status` de cliente — ver §19.

---

## 6. SalesInvoice (Factura de venta) / NC / ND

> Comprobante fiscal operativo con `documentKind` ∈ {`INVOICE`, `CREDIT_NOTE`, `DEBIT_NOTE`} ([D-115]).
> Lifecycle del **documento**: solo `DRAFT` → `ISSUED` | `CANCELLED`.
> `PAID` / `PARTIAL` / `OVERDUE` viven en la `Receivable` (si aplica), no en el comprobante.

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> ISSUED : emitir
  DRAFT --> CANCELLED : cancelar
  ISSUED --> CANCELLED : anular
  CANCELLED --> [*]
```

### Reglas

- Montos siempre positivos; el signo lo define `documentKind`.
- **`INVOICE` / `DEBIT_NOTE`:** al emitir crean `Receivable` 1:1. ND exige `referencedSalesInvoiceId` (factura `ISSUED`).
- **`CREDIT_NOTE`:** al emitir no crea `Receivable`; aplica `creditedAmount` vía `ReceivableCreditApplication` sobre la obligación del referenciado. Sin tesorería.
- Anular `INVOICE`/`DEBIT_NOTE` requiere revertir cobranzas y no tener NC/ND `ISSUED` que lo referencien ([BR-NC-005]).
- Anular `CREDIT_NOTE` revierte la aplicación de crédito.
- Unique “una activa por certificación” solo para `documentKind = INVOICE`.

---

## 7. PurchaseOrder (Orden de compra)

> Ver [D-044](../00-product/DECISION_LOG.md#d-044--solicitud-de-compra-cotizaciones-y-flujo-de-oc), [D-050](../00-product/DECISION_LOG.md#d-050--procedimientos-de-oc-wbs-obligatorio-cotizaciones-comparables-notificaciones-y-rechazo).

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> SUBMITTED : enviar a aprobacion
  DRAFT --> CANCELLED : cancelar
  SUBMITTED --> APPROVED : aprobar
  SUBMITTED --> DRAFT : rechazar / devolver con motivo
  APPROVED --> CONFIRMED : confirmar al proveedor
  APPROVED --> CANCELLED : cancelar
  CONFIRMED --> PARTIALLY_RECEIVED : recepcion parcial
  CONFIRMED --> RECEIVED : recepcion completa
  CONFIRMED --> CANCELLED : cancelar (sin recepciones/facturas)
  PARTIALLY_RECEIVED --> RECEIVED : recepcion completa
  %% Con recepción confirmada no hay transición a CANCELLED; cierre del saldo independiente según D-155.
  RECEIVED --> [*]
  CANCELLED --> [*]
```

> **Atajo [D-105]/[D-106]:** con `allowAuthorizeAndCommit`, `DRAFT`/`SUBMITTED` pueden llegar a `CONFIRMED` en un acto (**Autorizar y comprometer**). Bajo umbral: EDIT OC; alto nivel: OWNER/ADMIN. Internamente APPROVED+CONFIRMED en la misma TX.
>
> **Auto-confirmar [D-107]:** con `autoConfirmOnApprove`, aprobar OC no alto nivel pasa `SUBMITTED`→`CONFIRMED` en un acto.

### Tabla — transiciones (PurchaseOrder)

| Desde | Hacia | Acción | Quién |
|---|---|---|---|
| `DRAFT` | `SUBMITTED` / `APPROVED` / `CONFIRMED` | Enviar; auto-`APPROVED` si aprobador estándar; auto-`CONFIRMED` si además `autoConfirmOnApprove` ([D-107]) | PROCUREMENT / PM / ADMIN con EDIT |
| `DRAFT` / `SUBMITTED` | `CONFIRMED` | **Autorizar y comprometer** ([D-105]/[D-106]): política ON; bajo umbral EDIT OC; alto nivel OWNER/ADMIN. Un write a `CONFIRMED` con sellos de aprobación | EDIT OC o OWNER/ADMIN + segregación |
| `SUBMITTED` | `APPROVED` | Aprobar (sin auto-confirm) | Estándar: PROCUREMENT/ADMIN/OWNER; alto monto o `EXTRA_APPROVAL`: solo OWNER/ADMIN |
| `SUBMITTED` | `CONFIRMED` | Aprobar con `autoConfirmOnApprove` ([D-107], no alto nivel) o atajo D-105 | Según política / roles |
| `SUBMITTED` | `DRAFT` | Rechazar / devolver con motivo ([BR-PUR-016]) | Mismos roles que pueden aprobar |
| `APPROVED` | `CONFIRMED` | Confirmar al proveedor → compromiso ([BR-PUR-001]); con cambio de FX, renovar aprobación en la misma TX (D-129) | EDIT OC; si cambia FX, también aprobación habilitada para nuevo importe/varianza + segregación |
| `CONFIRMED`+ | `PARTIALLY_RECEIVED` / `RECEIVED` | Por recepciones | WAREHOUSE / PROCUREMENT |
| `*` (sin recepciones/facturas activas) | `CANCELLED` | Anular | Según permisos EDIT |
| `CONFIRMED` o `PARTIALLY_RECEIVED` | Mismo estado físico | Cierre de todo el remanente o reapertura completa en `PurchaseOrderClosure` ([BR-PUR-013], D-155) | OWNER/ADMIN según permisos, módulos y política aplicables |

### Reglas

- Toda línea tiene `wbs_node_id` obligatorio en compras de proyecto ([BR-PUR-007], [D-050]).
- `APPROVED` **no** compromete costo; solo habilita confirmar al proveedor.
- `CONFIRMED` impacta costo comprometido en proyecto ([BR-PUR-001], [D-006]).
- Atajo [D-105]/[D-106]: bajo umbral = EDIT OC; alto nivel (umbral o `EXTRA_APPROVAL`) = OWNER/ADMIN. Persistencia: un write a `CONFIRMED` (con `approvedAt`/`confirmedAt`), no queda en `APPROVED`. Auto-approve al Enviar respeta `autoConfirmOnApprove` ([D-107]).
- [D-107] `autoConfirmOnApprove`: aprobar (o auto-aprobar al Enviar) OC no alto nivel → `CONFIRMED` + notificación de confirmado (nunca “pendiente confirmar”).
- Recepciones avanzan el estado; factura y pago son documentos separados ([D-020]). [D-108] puede crear borrador CxP post-recepción (no emite / no crea deuda hasta ISSUED).
- Cancelación con recepción confirmada o factura activa: bloqueada. El [cierre del saldo](#purchaseorderclosure--cierre-independiente-del-estado-físico-d-155) conserva el estado físico. Con saldo cerrado se exige reapertura antes de otra recepción o de anular una confirmada.
- El cierre financiero vigente bloquea los efectos de tesorería/GL por fecha (D-078); el bloqueo cruzado de documentos operativos sigue diferido ([BR-PUR-014]).

---

## 7b. PurchaseRequest (Solicitud de compra)

> Ver [`02-modules/PURCHASE_REQUESTS.md`](../02-modules/PURCHASE_REQUESTS.md), [D-044], [D-050].

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> SUBMITTED : enviar
  DRAFT --> CANCELLED : anular
  SUBMITTED --> DRAFT : devolver sin cotizaciones ni OC
  SUBMITTED --> SUBMITTED : adjudicar subset (genera OC DRAFT)
  SUBMITTED --> QUOTE_SELECTED : cobertura 100 pct lineas
  SUBMITTED --> CANCELLED : anular
  QUOTE_SELECTED --> COMPLETED : todas OC cobertura CONFIRMED+
  QUOTE_SELECTED --> SUBMITTED : anular OC y cobertura incompleta
  QUOTE_SELECTED --> CANCELLED : anular (sin OC activas)
  COMPLETED --> QUOTE_SELECTED : anular OC confirmada; sigue cobertura 100
  COMPLETED --> SUBMITTED : anular OC; cobertura incompleta
  COMPLETED --> [*]
  CANCELLED --> [*]
```

### Tabla — transiciones relevantes (PurchaseRequest)

| Desde | Hacia | Acción | Quién |
|---|---|---|---|
| `DRAFT` | `SUBMITTED` | Enviar (snapshot presupuesto) | `EDIT PURCHASE_REQUESTS` |
| `DRAFT` | `CANCELLED` | Anular | `EDIT PURCHASE_REQUESTS` |
| `SUBMITTED` | `DRAFT` | Devolver a borrador con motivo ([BR-PUR-025]): **0 cotizaciones de cualquier estado**, **0 OC no anuladas**, sin líneas adjudicadas | `EDIT PURCHASE_REQUESTS` |
| `SUBMITTED` | `QUOTE_SELECTED` | Cobertura 100 % de líneas | Adjudicación |
| `SUBMITTED` / `QUOTE_SELECTED` | `CANCELLED` | Anular (sin OC activas) | `EDIT PURCHASE_REQUESTS` |

### Reglas

- Al enviar (`SUBMITTED`): snapshot de costo unitario presupuestario por línea WBS.
- Cotizaciones mínimas antes de adjudicar ([BR-PUR-010]); cada cotización incluye plazo de entrega ([D-050]).
- **N OC activas** por solicitud; cada `PurchaseRequestLine` se adjudica entera a como máximo una OC no anulada ([BR-PUR-024], [D-044]).
- `SUBMITTED` incluye cobertura parcial; `QUOTE_SELECTED` = 100 % líneas adjudicadas (UI: *Adjudicada*); `COMPLETED` solo cuando todas las OC de cobertura están `CONFIRMED`+.
- WBS obligatorio en cada línea ([BR-PUR-007]).
- Edición de cabecera/líneas solo en `DRAFT`. Devolver a borrador limpia `submittedAt` y snapshots; el próximo envío los regenera ([BR-PUR-025]).

---

## 8. Receipt (Recepción)

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> CONFIRMED : confirmar
  DRAFT --> CANCELLED : cancelar
  CONFIRMED --> CANCELLED : anular
  CONFIRMED --> [*]
  CANCELLED --> [*]
```

### Reglas

- En `DRAFT` se pueden editar fecha, cantidades, notas y depósito; hay **como máximo un borrador activo por OC** (reanudar / anular antes de crear otro).
- `CONFIRMED` genera uno o más `StockMovement` ([BR-INV-005]); **por defecto** pasan a `CONFIRMED` en la **misma transacción** que la recepción. Si el tenant usa borradores de movimiento, quedan en `DRAFT` hasta confirmación explícita en depósito.
- Anular `CONFIRMED` sigue [BR-INV-007]: reversión por movimiento compensatorio o regla explícita — **no** borrado silencioso.

---

## 9. StockMovement (Movimiento de inventario)

> Módulo: [`02-modules/INVENTORY.md`](../02-modules/INVENTORY.md). El **tipo** de movimiento (`IN` / `OUT` / `ADJUSTMENT` / `TRANSFER_OUT` / `TRANSFER_IN`) es independiente del **`status`** de ciclo de vida.

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> CONFIRMED : confirmar
  DRAFT --> CANCELLED : descartar borrador
  CONFIRMED --> CANCELLED : anular con reversión
  CONFIRMED --> [*]
  CANCELLED --> [*]
```

### Tabla — transiciones permitidas (StockMovement)

| Desde | Hacia | Acción |
|---|---|---|
| `DRAFT` | `CONFIRMED` | Confirmar — impacta stock ([BR-INV-002]) |
| `DRAFT` | `CANCELLED` | Descartar sin tocar saldos |
| `CONFIRMED` | `CANCELLED` | Anular con **movimiento compensatorio** vinculado o procedimiento explícito ([BR-INV-007]) |

### Eventos (StockMovement)

| Evento | Cuándo |
|---|---|
| `stock_movement.confirmed` | `DRAFT` → `CONFIRMED` |
| `stock_movement.cancelled` | A `CANCELLED` (borrador o cierre de anulación con reversión) |

### Reglas críticas (StockMovement)

- Solo **`CONFIRMED`** altera existencias y costo de stock.
- **Prohibido** eliminar físicamente un movimiento que llegó a `CONFIRMED` sin dejar trazabilidad de reversión.
- Reversión: **movimiento compensatorio** (cantidades opuestas) con referencia al original, u otra política tenant documentada — nunca “delete” silencioso ([BR-INV-007]).

---

## 10. PurchaseInvoice / SupplierInvoice (Factura de compra) / NC / ND

> En código: `SupplierInvoice` con el mismo `documentKind` que ventas ([D-115]).
> Lifecycle del documento: `DRAFT` → `ISSUED` | `CANCELLED` (no hay `APPROVED` en schema).

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> ISSUED : emitir
  DRAFT --> CANCELLED : cancelar
  ISSUED --> CANCELLED : anular
  CANCELLED --> [*]
```

### Reglas

- **`INVOICE` / `DEBIT_NOTE`:** al emitir crean `Payable` 1:1. ND exige `referencedSupplierInvoiceId`.
- **`CREDIT_NOTE`:** aplica crédito a la `Payable` del referenciado (`PayableCreditApplication` + `creditedAmount`). Sin egreso de caja.
- `PAID` / `PARTIAL` / `OVERDUE` viven en `Payable`.
- Mismas reglas de anulación espejo AR ([BR-NC-005]).

---

## 11. Receivable (Cuenta por Cobrar)

```mermaid
stateDiagram-v2
  [*] --> OPEN
  OPEN --> PARTIAL : cobranza parcial
  OPEN --> PAID : cobranza completa
  OPEN --> OVERDUE : vencida
  PARTIAL --> PAID : cobranza completa
  PARTIAL --> OVERDUE : vencida
  OVERDUE --> PARTIAL : cobranza parcial
  OVERDUE --> PAID : cobranza completa
  OPEN --> CANCELLED : anular
  PARTIAL --> CANCELLED : anular
  OVERDUE --> CANCELLED : anular
  PAID --> [*]
  CANCELLED --> [*]
```

### Reglas

- Estado se **deriva del saldo** ([BR-AR-002], [D-115]):
  `balanceDue = originalAmount − paidAmount − creditedAmount` (dust [D-053]).
- `paidAmount` = solo cobranzas de tesorería; `creditedAmount` = NC aplicadas.
- `PAID` cuando `balanceDue = 0` (tras dust).
- `OVERDUE` cuando vencida y `balanceDue > 0`.
- `CANCELLED` requiere motivo.
- Puede existir **sin proyecto** (`projectId` null) — AR corporativo ([D-051], [BR-AR-003]).
- Solo nace de `SalesInvoice` con `documentKind` ∈ {`INVOICE`, `DEBIT_NOTE`} emitida.

---

## 12. Payable (Cuenta por Pagar)

La CxP deriva su saldo del importe original menos pagos, créditos de NC y anticipos de la compra aplicados al emitir (D-157). La cancelación y la antigüedad conservan los estados del modelo de obligaciones.

```mermaid
stateDiagram-v2
  [*] --> OPEN
  OPEN --> PARTIAL : pago parcial
  OPEN --> PAID : pago completo
  OPEN --> OVERDUE : vencida
  PARTIAL --> PAID : pago completo
  PARTIAL --> OVERDUE : vencida
  OVERDUE --> PARTIAL : pago parcial
  OVERDUE --> PAID : pago completo
  OPEN --> CANCELLED : anular
  PARTIAL --> CANCELLED : anular
  OVERDUE --> CANCELLED : anular
  PAID --> [*]
  CANCELLED --> [*]
```

---

## 13. AccountMovement (Movimiento de tesorería)

```mermaid
stateDiagram-v2
  [*] --> CONFIRMED : registrar movimiento
  CONFIRMED --> RECONCILED : conciliar
  CONFIRMED --> CANCELLED : anular
  RECONCILED --> CONFIRMED : desconciliar
  CONFIRMED --> [*]
  CANCELLED --> [*]
```

### Reglas

- `CONFIRMED` y `RECONCILED` afectan saldos y reportes. El movimiento de tesorería nace confirmado. Los borradores contables tienen un estado propio en GL.
- `RECONCILED` significa cotejado con extracto bancario, no editable ([BR-TRZ-002]).
- Anular `CONFIRMED` revierte saldos y, si tiene `transfer_id`, también la contraparte.
- No se puede modificar/anular si `date_accounting` está en periodo cerrado ([BR-TRZ-003]).

---

## 14. Payment (Pago) y Collection (Cobranza)

> Implementación vigente: **create-as-CONFIRMED** (no existe estado `DRAFT` ni servicio `confirm*`). Prisma: `CONFIRMED | CANCELLED`.

```mermaid
stateDiagram-v2
  [*] --> CONFIRMED : createCollection / createPayment
  CONFIRMED --> CANCELLED : cancel
  CANCELLED --> [*]
```

### Reglas

- Al crear: genera `AccountMovement` y actualiza Payable/Receivable.
- Al cancelar: revierte movimiento y obligación; sync GL [D-061] (cancela DRAFT; bloquea si hay POSTED sin reverse).
- No hay estado `PARTIAL` propio — el parcial vive en Payable/Receivable.

---

## 14b. JournalEntry (Asiento contable)

> Módulo: [`02-modules/ACCOUNTING.md`](../02-modules/ACCOUNTING.md). [D-061].

```mermaid
stateDiagram-v2
  [*] --> DRAFT : create / auto-draft
  DRAFT --> POSTED : post
  DRAFT --> CANCELLED : cancel
  POSTED --> [*] : reverse crea nuevo POSTED
  CANCELLED --> [*]
```

| Desde | Hacia | Notas |
|---|---|---|
| (create) | `DRAFT` | Manual, sugerencia UI o `ensureDraftJournal*` |
| `DRAFT` | `POSTED` | Contabilizar; entra al mayor |
| `DRAFT` | `CANCELLED` | Anular borrador (también al cancelar origen) |
| `POSTED` | — | No se anula; se crea asiento de reversa (`reversesEntryId`) |

---

## 15. ChangeOrder (Orden de cambio)

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> SUBMITTED : enviar a aprobacion
  DRAFT --> CANCELLED : cancelar
  SUBMITTED --> APPROVED : aprobar
  SUBMITTED --> REJECTED : rechazar
  REJECTED --> DRAFT : revisar
  APPROVED --> APPLIED : registrar cierre operativo
  APPROVED --> CANCELLED : cancelar antes de aplicar
  APPLIED --> [*]
  CANCELLED --> [*]
```

### Reglas

- `APPLIED` deja constancia del cierre operativo. La orden aplicada es inmutable. Si afecta lo vendido, la ficha debe identificar la adenda derivada para seguir su trámite y vigencia.
- Al aprobar, el jefe puede preparar la adenda del contrato de esa obra. El instrumento y el presupuesto complementario siguen sus respectivos circuitos de revisión. [BR-CO-002 y BR-CO-003](./BUSINESS_RULES.md#br-co-002--change-order-aprobado-trazabilidad-operativa-no-sustituto-de-adenda)

#### Hallazgo — efecto de aplicar una orden

La redacción histórica de esta sección atribuía a la orden cambios automáticos de presupuesto. D-005 y BR-CO-002/003 reservan el cambio de condiciones vendidas a la adenda y el cambio presupuestario al presupuesto complementario.

---

## 16. Rfi (Request for Information)

> Módulo: [`02-modules/RFIS.md`](../02-modules/RFIS.md).

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> SUBMITTED : enviar
  DRAFT --> CANCELLED : cancelar
  SUBMITTED --> ANSWERED : registrar respuesta
  SUBMITTED --> CLOSED : cerrar
  SUBMITTED --> CANCELLED : cancelar
  ANSWERED --> CLOSED : cerrar
  CLOSED --> [*]
  CANCELLED --> [*]
```

### Tabla — transiciones permitidas (Rfi)

| Desde | Hacia | Notas |
|---|---|---|
| `DRAFT` | `SUBMITTED` | Consulta formalizada |
| `DRAFT` | `CANCELLED` | Descarte |
| `SUBMITTED` | `ANSWERED` | Respuesta registrada (`rfi.answered`) |
| `SUBMITTED` | `CLOSED` | Cierre **solo** con `closure_without_response_reason` obligatorio ([BR-RFI-001]) |
| `SUBMITTED` | `CANCELLED` | Anulación del trámite |
| `ANSWERED` | `CLOSED` | Cierre estándar (`rfi.closed`) |

### Eventos (Rfi)

| Evento | Transición |
|---|---|
| `rfi.created` | creación en `DRAFT` |
| `rfi.submitted` | `DRAFT` → `SUBMITTED` |
| `rfi.answered` | `SUBMITTED` → `ANSWERED` |
| `rfi.closed` | → `CLOSED` |
| `rfi.cancelled` | → `CANCELLED` |
| `rfi.overdue` | **no cambia `status`** — ver abajo |

### Reglas críticas (Rfi)

- **`is_overdue` (derivado):** si `status = SUBMITTED`, `due_date < hoy` y no está `CLOSED`/`CANCELLED`, el job `recompute_overdue_rfis` marca bandera / emite `rfi.overdue` ([BR-RFI-002]). **No** es un valor de `status`.
- Cierre con respuesta: transición típica `ANSWERED` → `CLOSED`.

---

## 17. JobsiteLogEntry (Parte diario)

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> SUBMITTED : enviar
  SUBMITTED --> APPROVED : aprobar
  SUBMITTED --> DRAFT : devolver con observaciones
  DRAFT --> CANCELLED : cancelar
  APPROVED --> [*]
  CANCELLED --> [*]
```

### Reglas

- `APPROVED` por PM o Owner es el estado de cierre.
- Aprobación de inspector externo en Fase 2/3 ([Q-005]).

---

## 18. Subcontract (Subcontrato)

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> ACTIVE : firmar
  DRAFT --> CANCELLED : cancelar
  ACTIVE --> COMPLETED : completar
  ACTIVE --> CANCELLED : cancelar
  COMPLETED --> [*]
  CANCELLED --> [*]
```

### Reglas

- Solo `ACTIVE` permite registrar `SubcontractCertification` y `Payment`.

---

## 19. SubcontractCertification

> Módulo: [`02-modules/SUBCONTRACTS.md`](../02-modules/SUBCONTRACTS.md).

**`status`:** ciclo documental/operativo (**sin** `INVOICED` / `PAID`). **`settlement_status`** (no `payment_status`): liquidación respecto de **AP/pagos**, análogo en papel al `payment_status` de **certificación a cliente** pero con vocabulario distinto para evitar confusiones ([BR-SUB-004]).

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> ISSUED : enviar
  DRAFT --> CANCELLED : cancelar
  ISSUED --> APPROVED : aprobar
  ISSUED --> REJECTED : rechazar
  ISSUED --> CANCELLED : anular
  APPROVED --> CANCELLED : anular
  REJECTED --> [*]
  CANCELLED --> [*]
```

### Tabla — transiciones permitidas (SubcontractCertification)

| Desde | Hacia | Notas |
|---|---|---|
| `DRAFT` | `ISSUED` | Listo para revisión/aprobación interna |
| `DRAFT` | `CANCELLED` | Descarte |
| `ISSUED` | `APPROVED` | Habilita reconocimiento de obligación según [BR-SUB-003] |
| `ISSUED` | `REJECTED` | **Terminal** para esta versión ([BR-SUB-005]): corrección = **nuevo** `SubcontractCertification` con `replaces_certification_id` → rechazado |
| `ISSUED` | `CANCELLED` | Anulación |
| `APPROVED` | `CANCELLED` | Anulación con impacto en `Payable` según reglas de anulación |

### Eventos (SubcontractCertification)

| Evento | Transición |
|---|---|
| `subcontract_certification.issued` | `DRAFT` → `ISSUED` |
| `subcontract_certification.approved` | `ISSUED` → `APPROVED` |
| `subcontract_certification.rejected` | `ISSUED` → `REJECTED` |
| `subcontract_certification.cancelled` | → `CANCELLED` |

## Hallazgo — AG-08: estado previo del certificado de subcontrato

Contradicción resuelta por el Owner en D-131/Q-078: se conserva ISSUED del modelo, servicios y UI. Se armonizan los textos anteriores que decían SUBMITTED. D-089 precisa la frontera financiera: factura AP borrador al aprobar; CxP al emitir esa factura. Sin cambios de estados persistidos o históricos.

### 19.1 `settlement_status` — derivado (liquidación subcontrato)

Atributo **derivado** (solo lectura en flujo normal): `UNSETTLED` | `PARTIALLY_SETTLED` | `SETTLED` | `OVERDUE`.

- Se **calcula** desde **`Payable`** vinculadas al certificado y aplicaciones de **`Payment`** (misma separación documento vs finanzas que certificación cliente, [BR-SUB-004]).
- **No** es editable manualmente como ciclo principal.
- Prioridad sugerida (alineada a AR): saldo vencido en AP ligada → `OVERDUE`; pagos parciales → `PARTIALLY_SETTLED`; saldado → `SETTLED`; sin obligación registrada → `UNSETTLED`.

### Reglas críticas (SubcontractCertification)

- **Solo APPROVED** habilita/genera la factura AP en borrador; emitir esa factura crea Payable (D-089/D-131). ISSUED no genera obligación. No nace deuda al aprobar sin emitir la factura.
- **`REJECTED`:** no se reabre el mismo documento a `DRAFT`; la corrección es un **nuevo** certificado con vínculo al rechazado ([BR-SUB-005]).
- **`CANCELLED`:** si ya existía `Payable`, reversión por mecanismo **compensatorio** auditado (anulación NC / contrapartida), no borrado silencioso.
- Liquidación: solo vía AP/pagos; reflejada en **`settlement_status`**, no como `status`.

---

## 20. Period (Cierre de periodo)

```mermaid
stateDiagram-v2
  [*] --> OPEN
  OPEN --> CLOSED : cerrar (Admin/Owner)
  CLOSED --> OPEN : reabrir (Admin/Owner)
  CLOSED --> [*]
```

### Reglas

- Solo Admin/Owner cambian de estado ([BR-PER-001]).
- Cerrar bloquea movimientos en el rango.
- Reabrir queda auditado con motivo.

---

## 21. User (Usuario)

```mermaid
stateDiagram-v2
  [*] --> INVITED
  INVITED --> ACTIVE : activar cuenta
  INVITED --> CANCELLED : cancelar invitacion
  ACTIVE --> SUSPENDED : suspender
  SUSPENDED --> ACTIVE : reactivar
  ACTIVE --> ARCHIVED : eliminar
  SUSPENDED --> ARCHIVED : eliminar
  ARCHIVED --> [*]
  CANCELLED --> [*]
```

### Reglas

- `INVITED` no puede iniciar sesión hasta activar.
- `SUSPENDED` no puede operar pero queda histórico.
- `ARCHIVED` no se borra; se preserva para auditoría.

---

## Hallazgo AG-01 — alcance funcional frente al estado implementado (03/11/2026)

El diagrama de **User** anterior conserva el ciclo funcional objetivo. En la implementación actual el enum `UserStatus` contiene `INVITED`, `ACTIVE`, `SUSPENDED`, `INACTIVE`: `INACTIVE` y `SUSPENDED` impiden ingresar. `CANCELLED` es un estado de **TenantInvitation**, no una columna/valor de User; el archivado `ARCHIVED` del usuario no tiene hoy implementación ni pantalla. La pantalla Equipo modifica **MembershipStatus** (`ACTIVE`/`INACTIVE`) y roles del tenant, no el estado global de la cuenta. Esta aclaración no agrega estados ni equipara reactivación de membresía con reactivación de cuenta. Implementar el ciclo funcional pendiente requiere una decisión explícita y su correspondiente cambio de schema/contratos; AG-01 verifica el comportamiento existente, no incorpora ese flujo.

## 22. Contact (Contacto)

```mermaid
stateDiagram-v2
  [*] --> ACTIVE
  ACTIVE --> ARCHIVED : archivar
  ARCHIVED --> ACTIVE : reactivar
  ARCHIVED --> [*]
```

### Reglas

- `ARCHIVED` no aparece en selectores nuevos pero queda referenciable en histórico.

---

## 23. Account (Cuenta de tesorería)

```mermaid
stateDiagram-v2
  [*] --> ACTIVE
  ACTIVE --> INACTIVE : pausar
  INACTIVE --> ACTIVE : reactivar
  ACTIVE --> CLOSED : cerrar
  INACTIVE --> CLOSED : cerrar
  CLOSED --> [*]
```

### Reglas

- `INACTIVE` no permite nuevos movimientos pero queda en reportes.
- `CLOSED` requiere saldo cero.

---

## 24. BankReconciliation (Sesión de conciliación)

> Módulo: [`02-modules/BANK_RECONCILIATION.md`](../02-modules/BANK_RECONCILIATION.md). Agrupa el trabajo de emparejar extracto vs `AccountMovement` de una cuenta en un rango.

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> IN_PROGRESS : iniciar trabajo
  DRAFT --> CANCELLED : cancelar
  IN_PROGRESS --> CLOSED : cerrar sesion
  IN_PROGRESS --> CANCELLED : anular
  CLOSED --> IN_PROGRESS : reabrir con motivo
  CLOSED --> CANCELLED : anular sesion cerrada excepcional
  CLOSED --> [*]
  CANCELLED --> [*]
```

### Tabla — transiciones (BankReconciliation)

| Desde | Hacia | Notas |
|---|---|---|
| `DRAFT` | `IN_PROGRESS` | Operador comienza a matchear |
| `DRAFT` | `CANCELLED` | Sin efecto contable |
| `IN_PROGRESS` | `CLOSED` | Cuadre aceptado; matches finales |
| `IN_PROGRESS` | `CANCELLED` | Abandono auditado |
| `CLOSED` | `IN_PROGRESS` | **Reapertura formal** con motivo obligatorio ([D-080]); matches/`RECONCILED` se conservan |
| `CLOSED` | `CANCELLED` | Solo excepción excepcional |

### Eventos

| Evento | Transición |
|---|---|
| `bank_reconciliation.started` | `DRAFT` → `IN_PROGRESS` |
| `bank_reconciliation.closed` | → `CLOSED` |
| `bank_reconciliation.reopened` | `CLOSED` → `IN_PROGRESS` |
| `bank_reconciliation.cancelled` | → `CANCELLED` |

### Reglas críticas

- En **`CLOSED`**, no se editan **matches** manuales sin **reapertura formal** (`CLOSED` → `IN_PROGRESS` con motivo, [D-080]) o **nueva sesión** (si no hay otra abierta en la cuenta); evita romper trazabilidad de `RECONCILED` ([BR-TRZ-002]).
- Los **`AccountMovement`** pasan a `RECONCILED` por el flujo de match, no por el estado `CLOSED` de la sesión solo.

---

## 25. StockReservation (Reserva de stock)

> Módulo: [`02-modules/INVENTORY.md`](../02-modules/INVENTORY.md). Reserva **disponible**, no **físico** ([BR-INV-006], [BR-INV-008]).

```mermaid
stateDiagram-v2
  [*] --> ACTIVE
  ACTIVE --> PARTIALLY_RELEASED : liberar parte
  ACTIVE --> RELEASED : liberar todo
  ACTIVE --> CONSUMED : consumir en movimiento
  ACTIVE --> CANCELLED : anular
  PARTIALLY_RELEASED --> RELEASED : liberar resto
  PARTIALLY_RELEASED --> CONSUMED : consumir resto
  PARTIALLY_RELEASED --> CANCELLED : anular
  RELEASED --> [*]
  CONSUMED --> [*]
  CANCELLED --> [*]
```

### Tabla — transiciones (StockReservation)

| Desde | Hacia | Notas |
|---|---|---|
| `ACTIVE` | `PARTIALLY_RELEASED` | Libera parte de la cantidad |
| `ACTIVE` | `RELEASED` | Libera toda la reserva sin consumo |
| `ACTIVE` | `CONSUMED` | Aplicada a egreso; debe **vincular** `StockMovement` ([BR-INV-008]) |
| `ACTIVE` | `CANCELLED` | Anulación |
| `PARTIALLY_RELEASED` | `RELEASED` / `CONSUMED` / `CANCELLED` | Según operación |

### Eventos

`stock_reservation.created`, `stock_reservation.partially_released`, `stock_reservation.released`, `stock_reservation.consumed`, `stock_reservation.cancelled`.

### Reglas críticas

- Stock reservado **no** cuenta como libre disponible.
- **`CONSUMED`** exige enlace al **`StockMovement`** que materializa el consumo.

---

## 26. DocumentAttachment — documentos y revisiones

> Módulo: [`02-modules/DOCUMENTS.md`](../02-modules/DOCUMENTS.md). **D-146** resuelve Q-008 reutilizando `DocumentAttachment`: cada revisión tiene metadata y original propios y enlaza su predecesora mediante `replacesAttachmentId`. No existe una tabla `DocumentVersion` ni un enum de estados de versión separado. El diseño previo se conserva únicamente como histórico en §26.3.

### 26.1 `DocumentAttachment.status` (`DocumentStatus`)

```mermaid
stateDiagram-v2
  [*] --> UPLOADING : iniciar carga presignada
  [*] --> ACTIVE : carga directa o metadata
  UPLOADING --> ACTIVE : verificar y confirmar
  UPLOADING --> DELETED : cancelar intento o limpieza interna
  ACTIVE --> ARCHIVED : archivar
  ARCHIVED --> ACTIVE : reactivar
  ACTIVE --> DELETED : biblioteca sin revisiones
  ARCHIVED --> DELETED : biblioteca sin revisiones
  DELETED --> [*]
```

#### Tabla — DocumentAttachment

| Desde | Hacia | Evento |
|---|---|---|
| Sin registro | `UPLOADING` | `document.upload_initiated` |
| Sin registro | `ACTIVE` | `document.uploaded` (carga directa) o `document.created` (API explícita de metadata) |
| `UPLOADING` | `ACTIVE` | `document.upload_confirmed` |
| `UPLOADING` | `DELETED` | `document.deleted` al cancelar el intento; `document.stale_upload_batch_cleaned` en la limpieza interna de intentos abandonados |
| `ACTIVE` | `ARCHIVED` | `document.archived` |
| `ARCHIVED` | `ACTIVE` | `document.reactivated` |
| `ACTIVE` | `DELETED` | `document.deleted` (soft-delete) |
| `ARCHIVED` | `DELETED` | `document.deleted` |

#### Reglas críticas (DocumentAttachment)

- `DELETED` conserva trazabilidad; el binario puede mantenerse por retención legal.
- Los adjuntos confirmados ligados a comprobantes fiscales se archivan (`ARCHIVED`); no se eliminan.
- `UPLOADING` no acredita un archivo confirmado; el flujo presignado verifica los bytes antes de pasar a `ACTIVE`. `ACTIVE` por sí solo tampoco acredita un original: la API explícita de metadata conserva registros `PLACEHOLDER` sin bytes.
- Baja lógica de archivos confirmados: solo biblioteca de obra (`linkedEntityType = PROJECT` o enlace nulo heredado) sin cadena de revisiones confirmadas. Los adjuntos de entidades operativas y los originales de una cadena se archivan ([D-111](../00-product/DECISION_LOG.md#d-111--eliminar-solo-documentos-de-biblioteca-no-adjuntos-operativos), [D-146](../00-product/DECISION_LOG.md#d-146--versionado-simple-de-adjuntos-conservando-cada-original)). Cancelar un intento `UPLOADING` no elimina una revisión confirmada.
- La limpieza de intentos abandonados es un servicio interno autorizado, sin ruta HTTP ni cron expuesto en este alcance; no elimina objetos R2.

### 26.2 Revisiones — D-146

- Iniciar la carga de una revisión mantiene activa la predecesora. Confirmar la nueva revisión y archivar la anterior es una operación atómica; la carga directa realiza el mismo archivo de la predecesora junto con la creación confirmada.
- Una fila puede tener como máximo una sucesora confirmada (`ACTIVE` o `ARCHIVED`); puede haber varios intentos `UPLOADING` que todavía no la sustituyen. FK compuesta por tenant, CHECK contra autorreferencia e índice único parcial respaldan esta relación; los servicios comprueban además empresa, obra y entidad.
- Restaurar una fila `ARCHIVED` conserva su semántica y sus vínculos. No se impone una sola fila `ACTIVE` en toda la cadena: una predecesora restaurada no pierde su sucesora ni habilita otra rama. Para continuar la cadena se requiere la última revisión confirmada activa.
- Se reutilizan `document.uploaded` o `document.upload_confirmed` y `document.archived`. No se escribe `SUPERSEDED` ni se emiten eventos `document_version.*`. Detalle físico en [Document storage data model](../08-architecture/DOCUMENT_STORAGE_DATA_MODEL.md).

### 26.3 Diseño anterior de DocumentVersion — histórico, sustituido por D-146

El siguiente diseño conceptual se conserva como antecedente. **No describe la implementación vigente ni autoriza crear una tabla, estados o eventos de versión paralelos.** D-146 lo sustituyó por §26.1–26.2.

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> ACTIVE : publicar version
  DRAFT --> ARCHIVED : descartar borrador
  ACTIVE --> SUPERSEDED : nueva version pasa a activa
  ACTIVE --> ARCHIVED : archivar version
  SUPERSEDED --> ARCHIVED : archivar historico
  ARCHIVED --> [*]
```

#### Tabla histórica — DocumentVersion

| Desde | Hacia | Evento |
|---|---|---|
| `DRAFT` | `ACTIVE` | `document_version.published` |
| `DRAFT` | `ARCHIVED` | `document_version.discarded` |
| `ACTIVE` | `SUPERSEDED` | `document_version.superseded` |
| `ACTIVE` | `ARCHIVED` | `document_version.archived` |
| `SUPERSEDED` | `ARCHIVED` | `document_version.archived` |

#### Reglas del diseño histórico (sin vigencia)

- Una sola versión **`ACTIVE`** por documento cuando el versionado está activo.
- Sustitución publica la nueva como `ACTIVE` y marca la anterior `SUPERSEDED`.

---

## 27. Schedule y ScheduleItem

> Módulo: [`02-modules/PROJECT_SCHEDULING.md`](../02-modules/PROJECT_SCHEDULING.md). Por [BR-SCH-001] hay un **cronograma operativo** por proyecto; el contenedor **`Schedule`** no tiene máquina de estados separada en Fase 1 más allá de su existencia junto al proyecto. La **ejecución** se modela en **`ScheduleItem`**.

### 27.1 `ScheduleItem.status`

```mermaid
stateDiagram-v2
  [*] --> PLANNED
  PLANNED --> IN_PROGRESS : iniciar
  PLANNED --> BLOCKED : bloquear
  PLANNED --> CANCELLED : cancelar
  PLANNED --> COMPLETED : completar hito / avance 100%
  IN_PROGRESS --> COMPLETED : completar
  IN_PROGRESS --> BLOCKED : bloquear
  IN_PROGRESS --> CANCELLED : cancelar
  BLOCKED --> IN_PROGRESS : desbloquear
  BLOCKED --> COMPLETED : desbloquear con Real 100%
  BLOCKED --> CANCELLED : cancelar
  COMPLETED --> [*]
  CANCELLED --> [*]
```

> Nota: el botón **Completar** / recepción de OC hace `PLANNED → COMPLETED` **solo** en `MILESTONE` ([D-104]). Por **avance real al 100 %** (libro aprobado o % manual en hoja), una `TASK` en `PLANNED` o `IN_PROGRESS` también pasa a `COMPLETED` ([D-045] / [BR-SCH-004]). Si el libro llegó a 100 % mientras la tarea estaba `BLOCKED`, **Desbloquear** / **Iniciar** la completa ([D-045]).

#### Tabla — ScheduleItem

| Desde | Hacia | Evento |
|---|---|---|
| `PLANNED` | `IN_PROGRESS` | `schedule_item.started` |
| `PLANNED` | `BLOCKED` | `schedule_item.blocked` |
| `PLANNED` | `CANCELLED` | `schedule_item.cancelled` |
| `PLANNED` | `COMPLETED` | `schedule_item.completed` (`MILESTONE` por botón/recepción — [D-104]; `TASK` por avance real 100 % — [D-045]) |
| `IN_PROGRESS` | `COMPLETED` | `schedule_item.completed` |
| `IN_PROGRESS` | `BLOCKED` | `schedule_item.blocked` |
| `IN_PROGRESS` | `CANCELLED` | `schedule_item.cancelled` |
| `BLOCKED` | `IN_PROGRESS` | `schedule_item.unblocked` |
| `BLOCKED` | `COMPLETED` | `schedule_item.completed` (Real ya al 100 % al desbloquear / iniciar — [D-045]) |
| `BLOCKED` | `CANCELLED` | `schedule_item.cancelled` |

#### Reglas críticas (ScheduleItem)

- Ítems `CANCELLED` quedan en histórico; reportes de avance pueden excluirlos por defecto ([BR-SCH-002]).
- `BLOCKED` requiere **`block_reason`** no vacío ([BR-SCH-003]).
- Botón **Completar** / Kanban / recepción: `PLANNED → COMPLETED` solo para hitos (`MILESTONE`) ([D-104] / [BR-SCH-005]). Las tareas usan **Completar** desde `IN_PROGRESS`, **o** quedan `COMPLETED` automáticamente al alcanzar 100 % de avance real ([D-045]). Si el Real ya está en 100 % y la tarea está `BLOCKED`, **Desbloquear** completa.

---

## 28. Tabla resumen — todas las máquinas

| Entidad | Estados |
|---|---|
| Project | DRAFT, ACTIVE, ON_HOLD, COMPLETED, CANCELLED |
| Budget | DRAFT, IN_REVIEW, RETURNED_FOR_CHANGES, APPROVED, CLOSED, SUPERSEDED, CANCELLED |
| Contract | DRAFT, ACTIVE, EXPIRED, CANCELLED |
| Addendum | DRAFT, IN_REVIEW, APPROVED, SIGNED, CANCELLED |
| Certification | DRAFT, ISSUED, APPROVED, REJECTED, CANCELLED (+ `payment_status` derivado) |
| SalesInvoice | DRAFT, ISSUED, CANCELLED (+ documentKind INVOICE/CREDIT_NOTE/DEBIT_NOTE) |
| PurchaseOrder | DRAFT, SUBMITTED, APPROVED, CONFIRMED, PARTIALLY_RECEIVED, RECEIVED, CANCELLED |
| PurchaseRequest | DRAFT, SUBMITTED, QUOTE_SELECTED, COMPLETED, CANCELLED |
| ProcurementQuote | DRAFT, RECEIVED, SELECTED, REJECTED, SUPERSEDED |
| Receipt | DRAFT, CONFIRMED, CANCELLED |
| StockMovement | DRAFT, CONFIRMED, CANCELLED |
| PurchaseInvoice / SupplierInvoice | DRAFT, ISSUED, CANCELLED (+ documentKind INVOICE/CREDIT_NOTE/DEBIT_NOTE) |
| Receivable | OPEN, PARTIAL, PAID, OVERDUE, CANCELLED |
| Payable | OPEN, PARTIAL, PAID, OVERDUE, CANCELLED |
| AccountMovement | CONFIRMED, RECONCILED, CANCELLED |
| Collection / Payment | CONFIRMED, CANCELLED (create-as-CONFIRMED) |
| JournalEntry | DRAFT, POSTED, CANCELLED (+ reverse = nuevo POSTED) |
| ChangeOrder | DRAFT, SUBMITTED, APPROVED, REJECTED, APPLIED, CANCELLED |
| Rfi | DRAFT, SUBMITTED, ANSWERED, CLOSED, CANCELLED (+ `is_overdue` derivado) |
| JobsiteLogEntry | DRAFT, SUBMITTED, APPROVED, CANCELLED |
| Subcontract | DRAFT, ACTIVE, COMPLETED, CANCELLED |
| SubcontractCertification | DRAFT, ISSUED, APPROVED, REJECTED, CANCELLED (+ `settlement_status` derivado AP/pagos) |
| BankReconciliation | DRAFT, IN_PROGRESS, CLOSED, CANCELLED |
| StockReservation | ACTIVE, PARTIALLY_RELEASED, RELEASED, CONSUMED, CANCELLED |
| Period | OPEN, CLOSED |
| User | INVITED, ACTIVE, SUSPENDED, ARCHIVED, CANCELLED |
| Contact | ACTIVE, ARCHIVED |
| Account | ACTIVE, INACTIVE, CLOSED |
| DocumentAttachment | UPLOADING, ACTIVE, ARCHIVED, DELETED |
| ScheduleItem | PLANNED, IN_PROGRESS, BLOCKED, COMPLETED, CANCELLED |

`DocumentVersion` no forma parte de las máquinas vigentes; su propuesta anterior a D-146 se conserva en §26.3.

---

## 29. Reglas globales sobre máquinas de estado

- **R-SM-001**: ningún estado se "saltea" — toda transición debe estar listada explícitamente.
- **R-SM-002**: la transición a estado terminal (`CANCELLED`, `PAID`, `CLOSED`, `ARCHIVED`) requiere motivo en algunos casos.
- **R-SM-003**: la transición se ejecuta de forma atómica con la generación de eventos / cambios derivados.
- **R-SM-004**: ningún estado se reescribe a mano sin pasar por la transición correspondiente.
- **R-SM-005**: estados derivados (`OVERDUE`) se calculan, no se escriben (salvo materialización por performance).

---

## 30. Cómo agregar un estado

1. Justificar por qué los estados existentes no alcanzan.
2. Diagrama mermaid actualizado.
3. Listar todas las transiciones permitidas.
4. Documentar eventos que disparan la transición.
5. Documentar derivaciones (cómo afecta a otras entidades).
6. Actualizar [`EVENTS_AND_AUTOMATIONS.md`](./EVENTS_AND_AUTOMATIONS.md).
7. Anotar en `CHANGELOG` interno.

## 29. Invitación de cotización — etiquetas derivadas (D-149)

`ProcurementQuoteInvitation` no incorpora enum de estado ni cambia la máquina de `ProcurementQuote`. Acceso externo: revocada (`revokedAt`), vencida (`expiresAt <= now`), respondida (`respondedAt`) o disponible, en ese orden. Revisión interna independiente: sin respuesta, pendiente de incorporar o incorporada (`importedAt`). Revocar/vencer no elimina la evidencia recibida. Crear otro enlace revoca el anterior pendiente del mismo proveedor/SC; responder es definitivo y el mismo payload se puede reintentar sin duplicación. Incorporación atómica produce `ProcurementQuote.RECEIVED` mediante actor interno. Si esa cotización se elimina por el procedimiento existente, `importedQuoteId` pasa a null pero `importedAt` impide una nueva incorporación del mismo original.

```mermaid
flowchart TD
  A["Enlace disponible"] -->|Respuesta única| B["Respuesta para revisión"]
  A -->|Revocar o vencer| C["Acceso cerrado"]
  B -->|Revisión interna| D["Cotización recibida"]
  B -->|Revocar o vencer| E["Acceso cerrado; evidencia conservada"]
  E -->|Revisión interna| D
```

No se envía, aprueba ni adjudica una compra por recibir la respuesta. Guards, campos y eventos: ADR-021. Todos los eventos nuevos son auditoría transaccional; no implican mensajes externos.

## Hallazgo — estados documentales alineados con D-146 (28/11/2026)

La antigua sección de `DocumentVersion` y la tabla resumen presentaban como vigentes estados de un diseño sustituido. §26.1–26.2 y el resumen se alinean con `DocumentStatus` y los servicios actuales; §26.3 conserva el antecedente histórico. Esta corrección no cambia transiciones ni impone una única fila `ACTIVE` en toda la cadena de revisiones.

## WhatsApp — D-151 / ADR-022

| Entidad | Transición | Condición y efecto |
|---|---|---|
| WhatsAppConnection | creación → ACTIVE | Administrador autorizado; token verificado contra WABA/número, cifrado autenticado |
| WhatsAppConnection | ACTIVE → DISABLED | Desconectar; destruir secreto, conservar historia; identidad no se reutiliza |
| WhatsAppDeliveryAttempt | creación → PREPARED | Intención y snapshot durables, autorización y consentimiento |
| WhatsAppDeliveryAttempt | PREPARED → DISPATCHING | Lease vigente y revalidación inmediatamente antes del único POST |
| WhatsAppDeliveryAttempt | DISPATCHING → ACCEPTED | Un wamid confirmado; aún no acredita entrega |
| WhatsAppDeliveryAttempt | DISPATCHING → REJECTED | Rechazo explícito Graph 4xx |
| WhatsAppDeliveryAttempt | DISPATCHING → UNKNOWN | Timeout, respuesta incierta o lease vencido; nunca reenvío ciego |
| WhatsAppDeliveryAttempt | UNKNOWN/DISPATCHING → ACCEPTED | Callback firmado concordante; conservar fallos externos como eventos |
| WhatsAppDeliveryAttempt | REJECTED → nuevo PREPARED | Nuevo intento manual, no reescribir el rechazado; revalidar contenido y autoridad |

PREPARED con lease vencido puede reclamarse porque no se inició el envío. `cancelledAt` cancela intención pendiente sin inventar un estado de OC. Baja de destinatario usa `optedOutAt`; conexión deshabilitada permite callbacks históricos. `sent/delivered/read/failed/played` son estados externos en WhatsAppDeliveryEvent, no de negocio. Un read sin delivered no fabrica fecha de entrega; hechos tardíos no rebajan avance. El intento conserva aceptación aunque llegue failed.

### WhatsAppInboundMessage — D-152 / ADR-023

| Estado / transición | Condición y efecto |
|---|---|
| creación → `PENDING_REVIEW` | Webhook firmado, conexión comprobada, mensaje válido e ID único; texto inmutable |
| `PENDING_REVIEW`, `REVIEWED` o `DISMISSED` → `REVIEWED` o `DISMISSED` | Actor autorizado y versión vigente; registra `reviewedAt` / `reviewedBy` |
| `REVIEWED` o `DISMISSED` → `PENDING_REVIEW` | Reabrir revisión; limpia fecha/autor de revisión, conserva auditoría |
| vínculo nuevo o modificado → `PENDING_REVIEW` | Entrega/destino/conexión concordantes y actor administrador; limpia revisión anterior |

`REVIEWED` = «Revisada», `DISMISSED` = «Descartada», `PENDING_REVIEW` = «Por revisar». Marcar/descartar/reabrir no revierte una baja ni cambia una OC. Toda mutación exige `updatedAt` esperado y guarda auditoría. Resumen de lifecycle: `WhatsAppInboundMessage` usa estos tres estados; `optOutAppliedAt` registra el efecto separado de baja, no un estado de revisión.

### EmailDeliveryLog / NOTIFICATION_DIGEST — D-153

PENDING con aceptación conocida pasa a SENT mediante escritura condicional local. PENDING sin certeza permanece PENDING independientemente de su edad. Sólo un rechazo comprobado pasa a FAILED (`provider_rejected: `). FAILED histórico sin evidencia no se transforma, pero bloquea otra reserva para esa identidad diaria. SKIPPED conserva los motivos existentes. «Sin confirmar» y «Pendiente de registro» son etiquetas de presentación, no enums nuevos. SENT no acredita entrega ni lectura.

### Ciclo derivado de DocumentIntakeItem — D-154 / ADR-024

Contrato de campos, relaciones, permisos, límites y concurrencia: [ingreso documental AP](../08-architecture/DOCUMENT_INTAKE_RECOVERY_CONTRACT.md). DocumentIntakeItem conserva tenantId/companyId obligatorios, projectId opcional, idempotencyKey único por tenant, batchKey opcional, sourceDocumentId único, declaredSourceSha256, reviewPayload v1, reviewVersion, submittedPayloadHash, resultInvoiceId único, finalizedAt/discardedAt y auditoría. SupplierInvoice agrega referencia literal/CUIT/punto/número y fecha/actor de revisión, opcionales sin backfill. DOCUMENT_INTAKE_ITEM se incorpora a LinkedEntityType con permisos AP del padre.

No crea estados de factura nuevos. Etiquetas derivadas: Original pendiente, Pendiente de revisión, Revisión guardada, Borrador creado y Descartado. Descartar/reabrir solo antes de finalizar; crear DRAFT exige revisión vigente y original verificado si existe. Eventos: document_intake.created, document_intake.review_saved, document_intake.discarded, document_intake.reopened, document_intake.finalized, document.intake_original_linked; reanudar original usa document.upload_initiated con motivo de reanudación y autor vigente. Ningún evento emite, paga ni envía mensajes. La implementación/publicación se registra en el plan.

## PurchaseOrderClosure — cierre independiente del estado físico (D-155)

Lifecycle derivado, sin enum nuevo: **activo** (`reopenedAt IS NULL`) → **reabierto** (grupo completo de reapertura). Crear genera `purchase_order.balance_closed`; reabrir genera `purchase_order.balance_reopened`. Cada nuevo cierre crea otro antecedente. Snapshot y líneas no se editan. Un único activo por OC/tenant; reintentos recuperan el antecedente por clave sin reiterar efectos.

```mermaid
stateDiagram-v2
  [*] --> Activo: Cerrar todo el saldo
  Activo --> Reabierto: Reabrir con motivo
  Reabierto --> [*]
```

PurchaseOrder conserva CONFIRMED/PARTIALLY_RECEIVED y cantidades originales/recibidas; no se agrega CLOSED. Guards, permisos y transiciones: [contrato aprobado](../08-architecture/PURCHASE_ORDER_PARTIAL_CLOSE_CONTRACT.md).

## Anticipo a proveedor y aplicación por OC (Q-063)

Finanzas o Tesorería registra un anticipo confirmado asociado a una OC. Conserva el egreso, proveedor, empresa, obra, moneda y cuenta. El saldo disponible se calcula como importe original menos aplicaciones vigentes y devoluciones efectivas. Al emitir la factura de la misma compra se aplica hasta el menor entre el saldo del anticipo y la deuda atribuible a esa OC. La aplicación conserva la CxP y la fecha. Una factura de otra compra deja disponible el anticipo. La devolución registra un ingreso en la cuenta de origen y disminuye el saldo disponible. La consulta del proveedor agrupa por moneda y permite identificar cada OC.

Una aplicación revertida conserva importe, autor, fecha y motivo. Anular un anticipo registrado por error requiere deshacer antes sus aplicaciones y devoluciones. Los controles de período, conciliación y asiento contabilizado rigen la reversión del movimiento. Una devolución efectiva tiene su propio ingreso bancario. El saldo cero se deriva de los importes registrados.

## Observación de obra (G4)

El capataz o jefe registra una observación abierta con descripción y responsable. En la obra activa, el responsable aporta una o más fotos o PDF y puede escribir una nota. El jefe revisa los archivos confirmados y cierra la observación. Si hay cambios desde la lectura, debe revisarlos primero. La fecha de cierre distingue abierta de cerrada. La observación cerrada conserva los originales revisados y queda disponible para consulta. [D-161](../00-product/DECISION_LOG.md#d-161--cierre-de-observaciones-de-obra-con-evidencia)

## Hallazgo — Cierre de OC y estado físico · 15/12/2026

Las referencias históricas de §7 a D-128 se actualizaron el 16/12/2026 según el [cierre independiente de la OC](#purchaseorderclosure--cierre-independiente-del-estado-físico-d-155). Una orden puede conservar `PARTIALLY_RECEIVED` y tener el saldo cerrado. Consultar únicamente el estado físico no permite decidir si aún se esperan entregas.

## WhatsAppLinkRequest y WhatsAppUserLink · D-165

El titular inicia `VERIFYING` tras reautenticarse. La verificación web de un código consumible y la entrega firmada del mismo envío, en cualquier orden, permiten pasar a `PENDING_APPROVAL` sólo tras corroborar el ID externo. El código vence en cinco minutos, con cinco intentos. `LOCKED` agota los intentos y `FAILED` denota rechazo del envío o evidencia contradictoria. El resultado de red desconocido no dispara otro envío. La aprobación vence en 24 horas. Ambos estados abiertos admiten `CANCELLED` o `EXPIRED`. Un ADMIN u OWNER distinto del titular resuelve `PENDING_APPROVAL` en `APPROVED` o `REJECTED`. Los resultados terminales no se reabren.

Una aprobación crea una sola WhatsAppUserLink activa (`revokedAt` nulo). El reemplazo revoca la anterior y activa la nueva en la misma transacción. Bloqueo, cambio comprobado de identidad, desconexión o pérdida de membresía invalidan el acceso y pedidos afectados. La revocación es definitiva. Auditoría de inicio, prueba, decisión y revocación por identificador interno, sin teléfono completo, código ni secretos.

## WhatsAppInvoiceReceipt · D-166

Una reserva identificada por conexión y mensaje permite descargar de nuevo tras un corte. La verificación en almacenamiento privado establece storedAt y tamaño. Antes de elegir destino el titular puede descartar el original. Archivo rechazado o descartado conserva la identidad del mensaje con discardedAt para no volver a procesarlo. La elección web establece intakeId y projectId inmutables, con projectId nulo sólo para la selección explícita sin obra. El ingreso admite reintentos, revisión, descarte y recuperación conforme D-154. finalizedAt se registra en la misma transacción del borrador. Sólo se permite una confirmación por empresa, destino y huella exacta. Auditoría de recepción, asociación, descarte y cierre sin texto, identificadores de proveedor, códigos, URL ni originales.
