# Technical ERD — Bloqer 2.0 (PostgreSQL / Prisma)

> **Propuesta** de modelo físico de alto nivel. **No** es schema Prisma final.  
> Fuente funcional: [`../01-domain/ENTITY_RELATIONSHIPS.md`](../01-domain/ENTITY_RELATIONSHIPS.md), [`../01-domain/CORE_ENTITIES.md`](../01-domain/CORE_ENTITIES.md).

## Decisión

**D-115 — NC/ND en Oficina y obra:** `SalesInvoice` y `SupplierInvoice` conservan `companyId` obligatorio y `projectId` nullable: null identifica un comprobante de empresa. `documentKind` y `referencedSalesInvoiceId` / `referencedSupplierInvoiceId` ya permiten operar los tres tipos en ambos ámbitos. Se reutilizan los servicios AR/AP y la migración `20260914120000_d115_fiscal_credit_debit_notes`; habilitar los accesos de Oficina no requiere nuevas tablas, campos ni migración. La nota hereda empresa, proyecto, contacto y moneda de la factura emitida de origen. `companyId = null` no se usa para este circuito.

**D-127 — identificación de recepciones:** `PurchaseReceipt.number` es entero nullable con índice único `(tenantId, companyId, number)`. El service layer asigna correlativo por empresa bajo bloqueo de Company dentro de la transacción; no se reutiliza al anular. Los registros anteriores mantienen NULL/UUID, sin backfill. Migración aditiva `20261104183000_purchase_receipt_company_number`; aplicar antes del cliente nuevo. No cambia el modelo de aislamiento ni introduce una entidad.

**D-146 — revisiones de documentos:** el versionado reutiliza `DocumentAttachment`, con `tenantId` obligatorio y `replacesAttachmentId` nullable. Cada revisión conserva su fila y objeto; no existe una tabla `DocumentVersion` paralela. La FK compuesta `(tenantId, replacesAttachmentId) → (tenantId, id)` impide referencias a otro tenant; CHECK contra autorreferencia e índice único parcial limitan a una sucesora confirmada (`ACTIVE`/`ARCHIVED`), sin impedir intentos `UPLOADING`. Los servicios validan empresa, obra y entidad y archivan la predecesora al confirmar la sucesora en la misma transacción. Restaurar un archivado no altera esa relación. Migración `20261121000000_document_revisions`, sin backfill; detalle en [Document storage data model](./DOCUMENT_STORAGE_DATA_MODEL.md).

**D-118 — renglones de cotización:** `procurement_quote_lines.offerKind` es nullable, enum `QuoteLineOfferKind` (`QUOTED`, `NOT_QUOTED`, `BONIFIED`), sin default/backfill. Conserva PK/FK y la unicidad cotización/ítem; no agrega una entidad operativa. Históricos quedan null. Aplicar la migración aditiva antes del cliente nuevo; un rollback de código conserva columna/enum. Revisar ceros pendientes en el servicio, sin revalidar adjudicaciones existentes.

Representar el dominio como **modelo relacional multitenant** con **UUIDs**, **decimales para dinero**, **polimorfismos** como `(entity_type, entity_id)`, y **ledger** (`account_movement`) como núcleo de tesorería. El ERD técnico **respeta** modular monolith, service layer y aislamiento por `tenant_id` ([`ARCHITECTURE_OVERVIEW.md`](./ARCHITECTURE_OVERVIEW.md), [`MULTITENANCY_ARCHITECTURE.md`](./MULTITENANCY_ARCHITECTURE.md)).

## Diagrama ERD técnico (alto nivel)

> Convención: toda entidad operativa pertenece a un tenant. Las raíces conservan `tenant_id` propio; los hijos del catálogo cerrado de [ADR-018](./ARCHITECTURE_DECISION_RECORDS.md) lo heredan por su padre dueño obligatorio, conforme a [`TENANT_ISOLATION_MODEL.md`](./TENANT_ISOLATION_MODEL.md). Los casos de identidad/raíz/plataforma se describen separadamente allí. En el diagrama se omiten campos de auditoría y algunos atributos no estructurales; no amplía excepciones físicas.

```mermaid
erDiagram
  TENANT ||--o{ COMPANY : "1..N legal entities"
  TENANT ||--o{ USER : "members"
  TENANT ||--o{ ROLE : "tenant roles"
  USER ||--o{ USER_MEMBERSHIP : "belongs"
  COMPANY ||--o{ USER_MEMBERSHIP : "scoped optional"
  TENANT ||--o{ PROJECT : "owns"
  COMPANY ||--o{ PROJECT : "operates optional FK"
  PROJECT ||--o{ PROJECT_TEAM_MEMBER : "notification roster D-091"
  USER ||--o{ PROJECT_TEAM_MEMBER : "assigned"

  PROJECT ||--o{ CONTRACT : "has"
  PROJECT ||--o{ BUDGET : "has"
  PROJECT ||--o{ CERTIFICATION : "has"
  BUDGET ||--o{ WBS_NODE : "tree"
  WBS_NODE ||--o{ COST_ITEM : "leaves"
  CERTIFICATION ||--o{ CERTIFICATION_LINE : "lines"
  CERTIFICATION_LINE }o--|| COST_ITEM : "FK"

  PROJECT ||--o{ PURCHASE_ORDER : "optional"
  PURCHASE_ORDER ||--o{ RECEIPT : "1..N"
  PURCHASE_ORDER ||--o{ PURCHASE_INVOICE : "0..N"
  PURCHASE_INVOICE ||--o| PAYABLE : "INVOICE o ND emitida"
  PURCHASE_INVOICE }o--o| PURCHASE_INVOICE : "factura origen NC o ND"
  PURCHASE_INVOICE ||--o| PAYABLE_CREDIT_APPLICATION : "NC emitida"
  PAYABLE ||--o{ PAYABLE_CREDIT_APPLICATION : "credito sin caja"
  PURCHASE_INVOICE }o--|| COMPANY : "empresa obligatoria"
  PURCHASE_INVOICE }o--o| PROJECT : "null en Oficina"

  PROJECT ||--o{ SUBCONTRACT : "has"
  SUBCONTRACT ||--o{ SUBCONTRACT_CERTIFICATION : "has"
  SUBCONTRACT_CERTIFICATION }o--o| PAYABLE : "on APPROVED"
  SUBCONTRACT_CERTIFICATION }o--o| SUBCONTRACT_CERTIFICATION : "replaces"

  WAREHOUSE ||--o{ STOCK_MOVEMENT : "ledger qty"
  PRODUCT ||--o{ STOCK_MOVEMENT : "moves"
  STOCK_RESERVATION }o--|| WAREHOUSE : "in"
  STOCK_RESERVATION }o--|| PRODUCT : "SKU"

  CONTACT ||--o{ CONTACT_ROLE : "N roles"
  PROJECT }o--|| CONTACT : "client"
  PURCHASE_ORDER }o--|| CONTACT : "supplier"
  SUBCONTRACT }o--|| CONTACT : "subcontractor"

  ACCOUNT ||--o{ ACCOUNT_MOVEMENT : "ledger cash"
  ACCOUNT_MOVEMENT }o--o| PROJECT : "alloc optional"
  INTERNAL_TRANSFER ||--|{ ACCOUNT_MOVEMENT : "pair transfer_id"

  SALES_INVOICE ||--o| RECEIVABLE : "INVOICE o ND emitida"
  SALES_INVOICE }o--o| SALES_INVOICE : "factura origen NC o ND"
  SALES_INVOICE ||--o| RECEIVABLE_CREDIT_APPLICATION : "NC emitida"
  RECEIVABLE ||--o{ RECEIVABLE_CREDIT_APPLICATION : "credito sin caja"
  SALES_INVOICE }o--|| COMPANY : "empresa obligatoria"
  SALES_INVOICE }o--o| PROJECT : "null en Oficina"
  SALES_INVOICE }o--o| CERTIFICATION : "link"
  RECEIVABLE ||--o{ COLLECTION : "parciales D-010 D-081"
  COLLECTION }o--|| ACCOUNT_MOVEMENT : "INFLOW"

  PAYABLE ||--o{ PAYMENT : "parciales D-010 D-081"
  PAYMENT }o--|| ACCOUNT_MOVEMENT : "OUTFLOW"

  BANK_RECONCILIATION ||--o{ BANK_RECONCILIATION_MATCH : "session"
  BANK_RECONCILIATION_MATCH }o--|| ACCOUNT_MOVEMENT : "reconciles"

  DOCUMENT_ATTACHMENT }o--|| TENANT : "tenant obligatorio"
  DOCUMENT_ATTACHMENT |o--o{ DOCUMENT_ATTACHMENT : "predecesora e intentos D-146"
  AUDIT_LOG }o--|| TENANT : "scoped"
  NOTIFICATION }o--|| USER : "recipient"

  TENANT {
    uuid id PK
    string name
    string status
  }
  COMPANY {
    uuid id PK
    uuid tenant_id FK
    string legal_name
    string tax_id "unique per tenant"
  }
  PROJECT {
    uuid id PK
    uuid tenant_id FK
    uuid company_id FK "nullable see Q-001"
    uuid client_contact_id FK
    string code
    string project_type
  }
  BUDGET {
    uuid id PK
    uuid tenant_id FK
    uuid project_id FK
    string status "DRAFT..CLOSED"
    uuid parent_budget_id FK "optional"
  }
  CERTIFICATION {
    uuid id PK
    uuid tenant_id FK
    uuid budget_id FK
    string status "no INVOICED D-026"
  }
  ACCOUNT_MOVEMENT {
    uuid id PK
    uuid tenant_id FK
    uuid account_id FK
    string type "INFLOW OUTFLOW"
    decimal amount
    string currency
    decimal fx_rate
    decimal amount_ars
    string status
    uuid transfer_id "internal transfer pair"
  }
  RECEIVABLE {
    uuid id PK
    uuid tenant_id FK
    decimal original_amount
    decimal paid_amount
    decimal credited_amount "solo NC aplicadas"
    decimal balance_due "derivado, no columna"
  }
  PAYABLE {
    uuid id PK
    uuid tenant_id FK
    decimal original_amount
    decimal paid_amount
    decimal credited_amount "solo NC aplicadas"
    decimal balance_due "derivado, no columna"
  }
```

### Notas sobre el diagrama

- **NC/ND ([D-115]):** `PURCHASE_INVOICE` representa `SupplierInvoice` en Prisma. Una factura o ND emitida crea su obligación 1:1; un borrador o NC no tiene obligación propia. La NC crea `ReceivableCreditApplication` / `PayableCreditApplication`, con tenant y empresa propios, contra la deuda de su factura origen. Saldo = original − caja aplicada − crédito aplicado. Emitir/anular una NC no genera caja; anularla revierte el crédito. La FK de referencia es opcional físicamente para facturas y obligatoria en los servicios para NC/ND del mismo ámbito. La numeración es única por tenant, empresa, tipo y número.
- **`user_membership` (Prisma `UserMembership`):** **una fila por `(user_id, tenant_id)`**; `company_id` opcional. Pertenencia simultánea del mismo usuario a **dos** `company` bajo el mismo tenant (**Q-001** variante 0B) **no** está modelada en Phase 1 — [D-036](../00-product/DECISION_LOG.md), [ADR-Phase1-06](./ARCHITECTURE_DECISION_RECORDS.md).
- **Cobranzas/pagos ([D-081]):** cada `Collection` / `Payment` se aplica a una sola `Receivable` / `Payable`; la parcialidad de D-010 se representa con varios registros. No hay tablas `CollectionApplication` / `PaymentApplication`. Las aplicaciones de crédito NC de D-115 sí son tablas propias y no registran caja.
- **`Certification`**: **no** persiste `payment_status` como verdad maestra; si se materializa, es **derivado** de `Receivable` + aplicaciones ([D-026](../00-product/DECISION_LOG.md), [BR-CERT-PAYMENT-001](../01-domain/BUSINESS_RULES.md)).
- **`SubcontractCertification`**: **`settlement_status`** derivado de `Payable` + `Payment` ([D-027](../00-product/DECISION_LOG.md)).
- **Conciliación**: `BANK_RECONCILIATION_MATCH` es entidad técnica sugerida para no editar matches en sesión `CLOSED` sin reapertura ([D-032](../00-product/DECISION_LOG.md)).

## Entidades principales (lista técnica)

| Área | Entidades propuestas |
|---|---|
| Identity / tenancy | `tenant`, `company`, `user`, `user_membership`, `role`, `session` (si aplica Auth.js) |
| Directory | `contact`, `contact_role`, perfiles (`client_profile`, `supplier_profile`, `subcontractor_profile`) |
| Projects | `project`, `schedule`, `schedule_item` |
| Budgets | `budget`, `budget_settings`, `wbs_node`, `cost_item`, `cost_analysis_line` |
| Contracts | `contracts`, `addenda`, `change_orders`, `change_order_lines` |
| Certifications | `certification`, `certification_line`, `contract_sheets`, `contract_sheet_items`, `contract_sheet_links` (D-168) |
| Procurement | `purchase_order`, `purchase_order_line`, `receipt`, `receipt_line`, `purchase_invoice`, `purchase_invoice_line` |
| Subcontracting | `subcontract`, `subcontract_certification`, `subcontract_certification_line` |
| Inventory | `warehouse`, `product`, `stock_movement`, `stock_reservation` |
| Treasury / AR / AP | `account`, `account_movement`, `internal_transfer`, `sales_invoice`, `receivable`, `collection`, `receivable_credit_application`, `payable`, `payment`, `payable_credit_application`, `tax_line`, `movement_category`, `period`, `bank_reconciliation`, `bank_reconciliation_match` |
| Documents | `document_attachment` (metadata), blob en R2 |
| Notifications | `notification`, `notification_preference` (futuro) |
| Audit | `audit_log` |

## Relaciones críticas (integridad de negocio)

| Relación | Regla |
|---|---|
| `sales_invoice` → `receivable` | 0..1; 1:1 al emitir INVOICE/ND, sin obligación propia para NC ([D-115]) |
| `purchase_invoice` → `payable` | 0..1; 1:1 al emitir INVOICE/ND, sin obligación propia para NC ([D-115]) |
| NC → aplicación de crédito → obligación origen | Una aplicación por NC; mismo tenant, empresa, contacto, moneda y proyecto (incluido null). Monto positivo ≤ saldo al emitir; anulación revierte crédito, sin caja |
| `subcontract_certification` → `payable` | Solo si `status = APPROVED` ([BR-SUB-003](../01-domain/BUSINESS_RULES.md)) |
| `internal_transfer` → `account_movement` | Exactamente **2** movimientos, mismo `transfer_id` ([R-INT-007](../01-domain/ENTITY_RELATIONSHIPS.md)) |
| `stock_transfer` | 2× `stock_movement` con `transfer_id` ([R-INT-013](../01-domain/ENTITY_RELATIONSHIPS.md)) |
| `budget` `CLOSED` | Sin mutación de WBS/cost items; solo whitelist metadata ([D-030](../00-product/DECISION_LOG.md)) |
| `period` cerrado | Bloqueo de mutación de movimientos en rango ([R-INT-009](../01-domain/ENTITY_RELATIONSHIPS.md)) |
| `document_attachment` → predecesora | 0..1 predecesora del mismo tenant; una sola sucesora confirmada y varios intentos pendientes posibles. Empresa, obra y entidad coherentes; las revisiones confirmadas se conservan mediante archivo ([D-146]) |

## Entidades a revisar antes del Prisma final

1. **`company` vs `tenant`**: ver [`DATA_MODEL_OVERVIEW.md`](./DATA_MODEL_OVERVIEW.md) § Tenant / Company / Legal entity.  
2. **Cobranza/pago (resuelto D-081):** una deuda por registro; no hay puente de aplicaciones de caja.
3. **Saldo AR/AP (resuelto D-081/D-115):** `balanceDue` se deriva de `originalAmount − paidAmount − creditedAmount`; no se agrega una columna editable.
4. **Polimorfismos**: lista cerrada de `entity_type` ([`../01-domain/ENTITY_RELATIONSHIPS.md`](../01-domain/ENTITY_RELATIONSHIPS.md) §10) — enum en app + check DB opcional.  
5. **`tax_line`**: normalización vs duplicación por documento; impacto en reportes fiscales Fase 1 manual.  
6. **`direct_sale`**: tabla explícita vs `sales_invoice` sin `certification_id` únicamente.  
7. **Numeración correlativa** ([Q-002](../00-product/OPEN_QUESTIONS.md)): tablas `number_sequence` o bloqueo por tenant+tipo.

## Qué NO hacer

- No modelar `INVOICED` en `certification.status`.  
- No usar `float`/`double` para importes.  
- No borrar físicamente `account_movement` / `stock_movement` confirmados sin compensación ([`LEDGER_TABLES_STRATEGY.md`](./LEDGER_TABLES_STRATEGY.md)).  
- No fijar aún **todos** los índices — ver [`INDEXING_STRATEGY.md`](./INDEXING_STRATEGY.md).

## Hallazgo — NC/ND de empresa y relaciones financieras

La revisión del 11/11/2026 detectó que el diagrama histórico todavía atribuía una obligación propia a todo comprobante y mostraba puentes de aplicaciones de caja ya descartados. Se alinea con D-081/D-115 y el schema vigente: empresa obligatoria, proyecto opcional, deuda propia solo para factura/ND emitida y aplicación separada de crédito para NC. La ampliación de accesos en Oficina reutiliza ese modelo sin nueva arquitectura ni migración. En producción se verificaron la migración D-115 aplicada, las columnas de ambos comprobantes y de crédito, las tablas de aplicaciones y los índices únicos por tipo.

## Referencias

- [`DATA_MODEL_OVERVIEW.md`](./DATA_MODEL_OVERVIEW.md)
- [`DATABASE_CONVENTIONS.md`](./DATABASE_CONVENTIONS.md)
- [`REPORTING_DATA_MODEL.md`](./REPORTING_DATA_MODEL.md)
- Pendientes técnicos de cierre: [`PENDING_ARCHITECTURE_ITEMS.md`](./PENDING_ARCHITECTURE_ITEMS.md)
## D-149 — ProcurementQuoteInvitation

Tabla `procurement_quote_invitations`: PK UUID; FKs obligatorias `tenantId`, `companyId`, `projectId`, `purchaseRequestId`, `supplierContactId`. `tokenHash` SHA-256 único VARCHAR(64); `expiresAt`, `revokedAt/revokedBy`; `requestSnapshot` JSONB y `requestFingerprint` VARCHAR(64); `responsePayload` JSONB, `responseHash` VARCHAR(64), `respondedAt`; `importedQuoteId` FK única nullable con SET NULL, `importedAt/importedBy`; `createdBy/updatedBy`, timestamps. Referencias de actor escalares conservan trazabilidad histórica.

Índices de listado `(tenantId,purchaseRequestId)` y `(tenantId,companyId,projectId)`. La migración define el índice único parcial `quote_invitation_one_pending` **para invitaciones pendientes**, sobre `(tenantId,purchaseRequestId,supplierContactId)` con `revokedAt IS NULL AND respondedAt IS NULL`. CHECK de completitud de respuesta y de incorporación con respuesta/revisor. Las FKs simples no sustituyen las comprobaciones cruzadas del servicio. Bloqueos Project → PurchaseRequest → Invitation; incorporación y creación de cotización en una transacción. Migración aditiva `20261123180000_supplier_quote_invitations`, sin backfill. La definición en el repositorio no acredita por sí sola su aplicación a una base desplegada.

## Hallazgo — relación documental y D-146 (28/11/2026)

El diagrama anterior marcaba como opcional el tenant de `DocumentAttachment`, en contradicción con su FK obligatoria y las reglas de aislamiento. Se corrige esa cardinalidad y se hace explícita la relación de revisiones existente. La propuesta histórica de `DocumentVersion`, sustituida por D-146, no requiere ni autoriza una tabla adicional; se conserva como antecedente en `STATE_MACHINES.md` §26.3. Esta alineación documental no modifica schema, migraciones ni datos.


## WhatsApp — D-151 / ADR-022

Cinco tablas aditivas `whatsapp_connections`, `whatsapp_recipients`, `whatsapp_deliveries`, `whatsapp_delivery_attempts`, `whatsapp_delivery_events`, cada una con tenantId/companyId obligatorios. Company `(tenantId,id)` → Connection; Connection `(tenantId,companyId,id)` → Recipient/Delivery/Event; Recipient `(tenantId,companyId,connectionId,id)` → Delivery; Delivery `(tenantId,companyId,id)` → Attempt; Attempt `(tenantId,companyId,id)` → Event. Restrict al borrar, sin cascada que elimine evidencia. Un número global, una conexión ACTIVE por empresa (parcial), una requestKey por empresa, callbackToken/providerMessageId únicos y un intento PREPARED/DISPATCHING por entrega (parcial). XOR Contact/User y OC/Notification en SQL. FK a fuentes existentes más validación tenant/empresa/obra en transacción. Campos completos en [contrato aprobado](./WHATSAPP_DELIVERY_CONTRACT.md).

D-152 añade `whatsapp_inbound_messages`. Company `(tenantId,id)` y Connection `(tenantId,companyId,id)` son obligatorias; Delivery `(tenantId,companyId,connectionId,id)` es opcional y debe conservar la misma conexión. Único `(connectionId,providerMessageId)`, al menos una identidad de remitente, revisión final con fecha/autor y pendiente sin ellos. Índices por scope/revisión y conexión/ID facilitan bandeja, dedupe y recuperación. Borrado restringido; no cascada ni purgado inicial. Texto y hash inmutables en el servicio, actualización de vínculo/revisión con versión esperada. [Contrato de campos y concurrencia](./WHATSAPP_INBOUND_CONTRACT.md).

### Relaciones de ingreso documental — D-154 / ADR-024

Contrato de campos, relaciones, permisos, límites y concurrencia: [ingreso documental AP](./DOCUMENT_INTAKE_RECOVERY_CONTRACT.md). DocumentIntakeItem conserva tenantId/companyId obligatorios, projectId opcional, idempotencyKey único por tenant, batchKey opcional, sourceDocumentId único, declaredSourceSha256, reviewPayload v1, reviewVersion, submittedPayloadHash, resultInvoiceId único, finalizedAt/discardedAt y auditoría. SupplierInvoice agrega referencia literal/CUIT/punto/número y fecha/actor de revisión, opcionales sin backfill. DOCUMENT_INTAKE_ITEM se incorpora a LinkedEntityType con permisos AP del padre.

No crea estados de factura nuevos. Etiquetas derivadas: Original pendiente, Pendiente de revisión, Revisión guardada, Borrador creado y Descartado. Descartar/reabrir solo antes de finalizar; crear DRAFT exige revisión vigente y original verificado si existe. Eventos: document_intake.created, document_intake.review_saved, document_intake.discarded, document_intake.reopened, document_intake.finalized, document.intake_original_linked; reanudar original usa document.upload_initiated con motivo de reanudación y autor vigente. Ningún evento emite, paga ni envía mensajes. La implementación/publicación se registra en el plan.


## Contadores técnicos de IA — D-156 / ADR-026

Persistencia aprobada en [AI_SHARED_QUOTA_CONTRACT.md](../08-architecture/AI_SHARED_QUOTA_CONTRACT.md): dos raíces con tenant propio, sin estados operativos ni datos de documentos.

| Modelo | Identidad y relaciones | Datos |
|---|---|---|
| AiTenantQuotaBucket | PK tenantId; FK obligatoria Tenant | count Int no negativo, resetAt timestamptz(3) |
| AiUserQuotaBucket | PK tenantId+userId; FK Tenant y FK userId+tenantId a UserMembership | count Int no negativo, resetAt timestamptz(3) |

La unicidad inversa userId+tenantId representa la relación 1:1 de Prisma; equivale a la unicidad de la PK y no admite otra fila por membresía. Cascada sólo en borrado físico del propietario. No aumenta el catálogo de 22 hijos sin tenant, no guarda un historial por solicitud y reutiliza filas expiradas. La autorización de cada canal precede la admisión, que además verifica tenant/cuenta/membresía activos.

### Anticipo asociado a la compra (D-157)

`SupplierAdvance` conserva tenant, empresa, obra, OC, proveedor, cuenta, moneda y FX. La referencia a la OC incluye el tenant. `SupplierAdvanceApplication` lleva tenant propio y referencias compuestas al anticipo y la CxP. Cada par anticipo/obligación es único. El movimiento de Tesorería apunta al anticipo con `sourceType = SUPPLIER_ADVANCE`. La aplicación tiene su propia fuente de asiento y guarda el motivo y el actor de una reversión. La base limita las aplicaciones y devoluciones al monto entregado.

### Regularización de facturas de compra Q-061

La regularización histórica D-158 vincula el borrador de reemplazo con la factura anulada mediante la FK compuesta `SupplierInvoice(tenantId, replacesSupplierInvoiceId)`. La unicidad por organización y documento de origen garantiza un sucesor por eslabón. El motivo y la referencia documental son obligatorios junto con ese vínculo. Las líneas, archivos y CxP permanecen asociados a sus comprobantes correspondientes. [Guía operativa, §9.1.1](../GUIA_OPERATIVA_BLOQER_V2.md#911-oferta-vencida-compra-ya-pagada-o-unidad-incorrecta)

### Factura consolidada del piloto Q-062

`SupplierInvoiceOrderAllocation` relaciona la factura con cada OC de origen. La clave primaria es `(tenantId, invoiceId, purchaseOrderId)`. Ambas referencias compuestas incluyen el tenant y `perceptionAmount` guarda la percepción asignada a dos decimales. Los renglones y las recepciones conservan sus referencias originales. `Payable.supplierInvoiceId` sigue siendo único. [ADR-027](./ARCHITECTURE_DECISION_RECORDS.md#adr-027--orígenes-y-percepción-de-una-factura-consolidada-en-el-piloto-q-062)

### Consultas técnicas de obra (H1)

`Project.rfiResponseDays` conserva el plazo de respuesta en días corridos. `Rfi` tiene tenant, empresa y obra obligatorios y guarda la fecha de vencimiento comprometida al enviar. Las relaciones con empresa, obra, autor y destinatario incluyen el tenant. La base exige un único destinatario, una membresía interna o un contacto. Cerrar requiere una respuesta o un motivo excepcional. Los originales usan `DocumentAttachment.linkedEntityType = RFI`. El historial, las campanas de vencimiento y la ficha aplican el mismo alcance de autorización. [ADR-030](./ARCHITECTURE_DECISION_RECORDS.md#adr-030--consulta-técnica-y-vencimiento-por-obra)

### Contratos y adendas de cliente por obra

`Contract` conserva cliente, monto, moneda y fechas del acuerdo original. `Addendum` pertenece al mismo tenant, empresa y obra que su contrato. Registra autor, aprobación, firma, fecha pactada y los valores anteriores y posteriores. Los documentos firmados quedan vinculados a la versión de evidencia de cada instrumento. La consulta de condiciones filtra por fecha de efecto. [ADR-031](./ARCHITECTURE_DECISION_RECORDS.md#adr-031--contrato-original-y-adendas-firmadas-de-cliente)

### Orden de cambio y consulta de origen

`ChangeOrder.sourceRfiId` vincula la consulta mediante tenant, empresa y obra. `ChangeOrderLine` guarda esos tres identificadores y la partida de su presupuesto con clave compuesta. Congela código, nombre, unidad, cantidad base, variación y costo unitario estimado. El servicio calcula cada diferencia monetaria con el redondeo de D-053 y suma los importes de las líneas.

`Addendum.sourceChangeOrderId` identifica la orden dentro del mismo tenant, empresa, obra y contrato. Una consulta puede originar varias órdenes y una orden puede respaldar varias adendas. Al abrir un expediente relacionado se comprueban los permisos de su propio módulo. La versión del original pertenece a la consulta o al instrumento firmado. [Orden de cambio desde la obra](../02-modules/CHANGE_ORDERS.md)

## D-165 / ADR-033 · Identidad de WhatsApp

`whatsapp_link_requests` y `whatsapp_user_links` son raíces con tenant y empresa obligatorios. FK compuestas a membresías y conexión, de vínculo a solicitud y de solicitud de cambio a vínculo anterior. Índices parciales para un único pedido abierto por miembro y empresa, un vínculo activo por titular y empresa y un titular por teléfono o BSUID dentro de una conexión. Sólo se persisten huellas de identidad y terminación. La [migración](../../../packages/database/prisma/migrations/20261216120000_whatsapp_user_links/migration.sql) impide autoaprobación y exige evidencia de entrega y prueba de código para habilitar la revisión administrativa.

## D-166 / ADR-034 · Original de factura por WhatsApp

WhatsAppUserLink 1 → N WhatsAppInvoiceReceipt. Cada recepción puede referenciar un Project del tenant y un único DocumentIntakeItem. Sólo la asociación al ingreso distingue el gasto sin obra del original aún sin destino. La FK compuesta del vínculo fija usuario, organización, empresa y conexión. [Claves y ciclo](./WHATSAPP_INVOICE_INTAKE.md).

## Planilla contractual de certificación

D-169 / ADR-036. `Project.certificationMode` admite `BLOQER`, `OFFICIAL` o ausencia de elección explícita. Abarca todos los presupuestos de la obra. La lectura conserva la fuente de antecedentes emitidos y planillas publicadas. Los borradores sin emisión no determinan la modalidad.

D-168 / ADR-035. `ContractSheet` identifica tenant, empresa, proyecto, contrato, presupuesto, adenda opcional, fecha de efecto, monto, nombre de fuente, autor y creación. `ContractSheetItem` guarda tenant, planilla, código, descripción, rubro opcional, unidad, cantidad, incidencia en porcentaje, importe de partida, fila de origen y orden. `ContractSheetLink` identifica tenant, partida y nodo EDT. `CertificationLine.contractPeriodPct` conserva la proporción económica de cada línea contractual, independiente del físico y de la cantidad redondeada. La referencia al ítem y la referencia EDT se excluyen mutuamente.

```mermaid
erDiagram
    Project {
        string id PK
        CertificationMode certificationMode "opcional, BLOQER u OFFICIAL"
    }
    Project ||--o{ Certification : agrupa
    Project ||--o{ ContractSheet : delimita
    Contract ||--o{ ContractSheet : distribuye
    Budget ||--o{ ContractSheet : delimita
    Addendum o|--o| ContractSheet : respalda
    ContractSheet ||--|{ ContractSheetItem : contiene
    ContractSheetItem ||--o{ ContractSheetLink : vincula
    WbsNode ||--o{ ContractSheetLink : referencia
    ContractSheet o|--o{ Certification : origina
    Certification ||--o{ CertificationLine : mide
    ContractSheetItem o|--o{ CertificationLine : contractual
    WbsNode o|--o{ CertificationLine : operativa
```
