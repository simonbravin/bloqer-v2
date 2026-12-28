# Entity Relationships — Bloqer 2.0

> ERD **funcional** del dominio. Muestra **cómo se vinculan** las entidades. No es schema técnico.  
> El catálogo conceptual de entidades está en [`CORE_ENTITIES.md`](./CORE_ENTITIES.md).

---

## 1. ERD por bloques (5 diagramas)

Para que el ERD sea legible, lo dividimos en 5 vistas funcionales. Toda entidad operativa pertenece a un tenant (omitido visualmente). La columna física y el catálogo cerrado de hijos que heredan por su padre obligatorio se definen en [ADR-018](../08-architecture/ARCHITECTURE_DECISION_RECORDS.md) y [TENANT_ISOLATION_MODEL](../08-architecture/TENANT_ISOLATION_MODEL.md); el diagrama funcional no amplía esas excepciones.

---

## 2. Bloque A — Multitenancy, usuarios, roles, auditoría

```mermaid
erDiagram
  TENANT ||--o{ COMPANY : "contiene"
  TENANT ||--o{ USER : "tiene"
  TENANT ||--o{ ROLE : "define"
  USER ||--o{ USER_ROLE_ASSIGNMENT : "asume"
  ROLE ||--o{ USER_ROLE_ASSIGNMENT : "asignado a"
  USER ||--o{ AUDIT_LOG : "genera"
  USER ||--o{ NOTIFICATION : "recibe"
  TENANT ||--o{ PERIOD : "controla"

  TENANT {
    uuid id PK
    string name
    string fiscal_id
    string base_currency
    string default_stock_method
  }
  USER {
    uuid id PK
    uuid tenant_id FK
    string email
    string status
  }
  ROLE {
    string code PK
    string scope
  }
  USER_ROLE_ASSIGNMENT {
    uuid user_id FK
    string role_code FK
    uuid project_id "opcional"
  }
  PERIOD {
    uuid id PK
    date start_date
    date end_date
    string status
  }
```

---

## 3. Bloque B — Directorio (contactos y roles)

```mermaid
erDiagram
  CONTACT ||--o{ CONTACT_ROLE : "puede tener"
  CONTACT ||--o| CLIENT_PROFILE : "como cliente"
  CONTACT ||--o| SUPPLIER_PROFILE : "como proveedor"
  CONTACT ||--o| SUBCONTRACTOR_PROFILE : "como subcontratista"

  CONTACT {
    uuid id PK
    string legal_name
    string fantasy_name
    string tax_id
    string email
    string phone
    string address
  }
  CONTACT_ROLE {
    uuid contact_id FK
    string role "CLIENT|SUPPLIER|SUBCONTRACTOR|EMPLOYEE|OTHER"
  }
  CLIENT_PROFILE {
    uuid contact_id PK
    decimal credit_limit
    int payment_terms_days
    string default_currency
  }
  SUPPLIER_PROFILE {
    uuid contact_id PK
    int payment_terms_days
    string default_currency
    string bank_account
  }
  SUBCONTRACTOR_PROFILE {
    uuid contact_id PK
    string specialty
    int payment_terms_days
  }
```

---

## 4. Bloque C — Proyectos, contratos, presupuestos, certificaciones

```mermaid
erDiagram
  PROJECT ||--|| CONTACT : "cliente"
  PROJECT ||--o{ CONTRACT : "tiene"
  PROJECT ||--o| SCHEDULE : "tiene"
  PROJECT ||--o{ BUDGET : "tiene"
  PROJECT ||--o{ CHANGE_ORDER : "registra"
  PROJECT ||--o{ RFI : "registra"
  PROJECT ||--o{ JOBSITE_LOG_ENTRY : "registra"
  PROJECT ||--o{ CERTIFICATION : "emite"

  CONTRACT ||--o{ ADDENDUM : "extendido por"
  CONTRACT }o--|| CONTACT : "con (cliente o proveedor)"

  BUDGET ||--o{ WBS_NODE : "agrupa"
  BUDGET ||--|| BUDGET_SETTINGS : "parametrizado"
  BUDGET }o--o| BUDGET : "fase complementaria"
  BUDGET }o--o| CONTRACT : "respaldado por"

  WBS_NODE ||--o{ WBS_NODE : "subnivel"
  WBS_NODE ||--o{ COST_ITEM : "contiene"
  COST_ITEM ||--o{ COST_ANALYSIS_LINE : "se descompone en"

  SCHEDULE ||--o{ SCHEDULE_ITEM : "contiene"
  SCHEDULE_ITEM ||--o{ SCHEDULE_ITEM : "hijo (parent_id)"
  SCHEDULE_ITEM }o--o{ WBS_NODE : "ScheduleItemWbsLink N:M"

  CONTRACT ||--o{ CONTRACT_SHEET : "versiones de oferta"
  ADDENDUM o|--o| CONTRACT_SHEET : "respalda versión"
  BUDGET ||--o{ CONTRACT_SHEET : "delimita alcance"
  CONTRACT_SHEET ||--|{ CONTRACT_SHEET_ITEM : "desglosa"
  CONTRACT_SHEET_ITEM ||--o{ CONTRACT_SHEET_LINK : "vincula"
  WBS_NODE ||--o{ CONTRACT_SHEET_LINK : "referencia operativa"
  CONTRACT_SHEET o|--o{ CERTIFICATION : "fuente contractual"
  CERTIFICATION ||--o{ CERTIFICATION_LINE : "tiene"
  CERTIFICATION_LINE }o--o| WBS_NODE : "partida operativa"
  CERTIFICATION_LINE }o--o| CONTRACT_SHEET_ITEM : "partida contractual"
  CERTIFICATION }o--|| BUDGET : "respaldada por"

  CONTRACT_SHEET {
    uuid id PK
    uuid tenant_id FK
    uuid company_id FK
    uuid project_id FK
    uuid budget_id FK
    uuid contract_id FK
    uuid addendum_id FK "opcional"
    date effective_date
    decimal amount
    string source_name
    uuid created_by FK
    datetime created_at
  }
  CONTRACT_SHEET_ITEM {
    uuid id PK
    uuid tenant_id FK
    uuid sheet_id FK
    string code "único en planilla"
    string name
    string group_code
    string group_name
    string unit
    decimal quantity
    decimal incidence_pct
    decimal amount
    int source_row
    int sort_order
  }
  CONTRACT_SHEET_LINK {
    uuid tenant_id FK
    uuid item_id PK,FK
    uuid wbs_node_id PK,FK
  }

  CHANGE_ORDER }o--o| CONTRACT : "ajusta"
  RFI |o--o{ CHANGE_ORDER : "origina"
  CHANGE_ORDER |o--o{ ADDENDUM : "da origen a"
  CHANGE_ORDER ||--o{ COST_ITEM : "afecta"

  PROJECT {
    uuid id PK
    string code
    string name
    uuid client_id FK
    string project_type "PUBLIC|PRIVATE"
    string status
    string currency
    date start_date
    date end_date
  }
  BUDGET {
    uuid id PK
    uuid project_id FK
    int version
    string status
    decimal total_cost
    decimal total_sale_price
    uuid parent_budget_id "opcional"
  }
  CERTIFICATION {
    uuid id PK
    uuid project_id FK
    uuid budget_id FK
    uuid contract_sheet_id FK "opcional"
    int number
    date period_start
    date period_end
    decimal total_amount
    string status
  }
  CERTIFICATION_LINE {
    uuid id PK
    uuid certification_id FK
    uuid wbs_node_id FK "excluyente con contract_item_id"
    uuid contract_item_id FK "excluyente con wbs_node_id"
    decimal contract_period_pct "sólo contractual"
    decimal physical_progress_pct
    decimal economic_amount
  }
```

---

## 5. Bloque D — Compras, recepciones, facturas, subcontratos, inventario

```mermaid
erDiagram
  PURCHASE_ORDER ||--o{ PURCHASE_ORDER_LINE : "contiene"
  PURCHASE_ORDER ||--o{ RECEIPT : "se recibe en"
  PURCHASE_ORDER ||--o{ PURCHASE_INVOICE : "se factura en"
  PURCHASE_ORDER }o--|| CONTACT : "proveedor"
  PURCHASE_ORDER }o--o| PROJECT : "imputable"

  RECEIPT ||--o{ RECEIPT_LINE : "contiene"
  RECEIPT_LINE }o--|| PURCHASE_ORDER_LINE : "cumple"
  RECEIPT }o--o| WAREHOUSE : "ingresa a"
  RECEIPT_LINE ||--o{ STOCK_MOVEMENT : "genera"

  PURCHASE_INVOICE ||--o{ PURCHASE_INVOICE_LINE : "contiene"
  PURCHASE_INVOICE_LINE }o--o| PURCHASE_ORDER_LINE : "factura (opcional)"
  PURCHASE_INVOICE_LINE }o--o| RECEIPT_LINE : "factura (opcional)"
  PURCHASE_INVOICE_LINE }o--o| WBS_NODE : "imputado a"
  PURCHASE_INVOICE ||--o| PAYABLE : "factura o ND emitida"
  PURCHASE_INVOICE }o--o| PURCHASE_INVOICE : "factura origen de NC o ND"
  PURCHASE_INVOICE }o--|| COMPANY : "empresa"
  PURCHASE_INVOICE }o--o| PROJECT : "null en Oficina"

  SUBCONTRACT ||--|| CONTACT : "con subcontratista"
  SUBCONTRACT ||--o| CONTRACT : "respaldado por"
  SUBCONTRACT ||--o{ SUBCONTRACT_CERTIFICATION : "tiene avances"
  SUBCONTRACT_CERTIFICATION }o--o| PAYABLE : "genera al APPROVED"
  SUBCONTRACT_CERTIFICATION }o--o| SUBCONTRACT_CERTIFICATION : "replaces tras REJECTED"

  WAREHOUSE ||--o{ STOCK_MOVEMENT : "registra"
  PRODUCT ||--o{ STOCK_MOVEMENT : "moviliza"
  PRODUCT }o--o| CONTACT : "proveedor habitual"

  STOCK_RESERVATION }o--|| WAREHOUSE : "reserva en"
  STOCK_RESERVATION }o--|| PRODUCT : "reserva de"
  STOCK_RESERVATION }o--|| PROJECT : "para obra"

  PURCHASE_ORDER {
    uuid id PK
    uuid supplier_id FK
    uuid project_id FK "opcional"
    string number
    string status
    decimal total
    string currency
  }
  PURCHASE_INVOICE {
    uuid id PK
    uuid supplier_id FK
    uuid po_id FK "opcional"
    string number
    decimal total
    string status
  }
  STOCK_MOVEMENT {
    uuid id PK
    uuid product_id FK
    uuid warehouse_id FK
    string type "IN|OUT|ADJUSTMENT|TRANSFER_OUT|TRANSFER_IN"
    decimal quantity
    decimal unit_cost
    string source_doc_type
    uuid source_doc_id
    uuid transfer_id "opcional"
    date date
  }
```

---

## 6. Bloque E — Tesorería, AR, AP, impuestos, ventas

```mermaid
erDiagram
  ACCOUNT ||--o{ ACCOUNT_MOVEMENT : "registra"
  ACCOUNT_MOVEMENT }o--o| CONTACT : "contraparte"
  ACCOUNT_MOVEMENT }o--o| PROJECT : "imputable"
  ACCOUNT_MOVEMENT }o--o| MOVEMENT_CATEGORY : "categorizado por"
  ACCOUNT_MOVEMENT }o--o| PERIOD : "afecta"

  INTERNAL_TRANSFER ||--|{ ACCOUNT_MOVEMENT : "compone (par)"

  ACCOUNT_MOVEMENT ||--o{ TAX_LINE : "tiene impuestos"

  RECEIVABLE }o--|| CONTACT : "cliente"
  RECEIVABLE }o--o| PROJECT : "imputable"
  PAYABLE }o--|| CONTACT : "proveedor"
  PAYABLE }o--o| PROJECT : "imputable"

  RECEIVABLE ||--o{ COLLECTION : "se cobra con"
  PAYABLE ||--o{ PAYMENT : "se paga con"

  COLLECTION ||--|| ACCOUNT_MOVEMENT : "ingreso"
  PAYMENT ||--|| ACCOUNT_MOVEMENT : "egreso"

  COLLECTION ||--o{ TAX_LINE : "retenciones"
  PAYMENT ||--o{ TAX_LINE : "retenciones"

  SALES_INVOICE ||--o| RECEIVABLE : "factura o ND emitida"
  SALES_INVOICE }o--o| SALES_INVOICE : "factura origen de NC o ND"
  SALES_INVOICE }o--|| COMPANY : "empresa"
  SALES_INVOICE ||--o| RECEIVABLE_CREDIT_APPLICATION : "NC emitida"
  RECEIVABLE ||--o{ RECEIVABLE_CREDIT_APPLICATION : "credito aplicado sin caja"
  PURCHASE_INVOICE ||--o| PAYABLE_CREDIT_APPLICATION : "NC emitida"
  PAYABLE ||--o{ PAYABLE_CREDIT_APPLICATION : "credito aplicado sin caja"
  SALES_INVOICE }o--|| CONTACT : "cliente"
  SALES_INVOICE }o--o| PROJECT : "imputable"
  SALES_INVOICE }o--o| CERTIFICATION : "respaldada por"
  SALES_INVOICE ||--o{ TAX_LINE : "tiene impuestos"

  DIRECT_SALE ||--|| SALES_INVOICE : "genera"

  BANK_RECONCILIATION ||--|{ ACCOUNT_MOVEMENT : "concilia"

  ACCOUNT {
    uuid id PK
    string type "BANK|CASH|WALLET"
    string name
    string currency
    string status
  }
  ACCOUNT_MOVEMENT {
    uuid id PK
    uuid account_id FK
    string type "INFLOW|OUTFLOW"
    decimal amount
    string currency
    decimal fx_rate
    decimal amount_ars
    date date_accounting
    date date_value
    string status "DRAFT|CONFIRMED|RECONCILED|CANCELLED"
    uuid counterparty_id FK
    uuid project_id FK "opcional"
    string source_doc_type
    uuid source_doc_id
    uuid transfer_id "opcional"
  }
  RECEIVABLE {
    uuid id PK
    uuid client_id FK
    uuid project_id FK "opcional"
    decimal original_amount
    decimal paid_amount
    decimal credited_amount
    decimal balance_due "derivado"
    date due_date
    string status
  }
  PAYABLE {
    uuid id PK
    uuid supplier_id FK
    uuid project_id FK "opcional"
    decimal original_amount
    decimal paid_amount
    decimal credited_amount
    decimal balance_due "derivado"
    date due_date
    string status
  }
```

---

## 7. Vínculos transversales (todo lo de arriba se cruza con esto)

```mermaid
flowchart LR
  Doc[Document]
  Audit[AuditLog]
  Notif[Notification]
  Period[Period]

  AnyEntity[Cualquier entidad operativa] --> Doc
  AnyEntity --> Audit
  AnyEntity --> Notif
  ConfirmableEntity[Movimientos con fecha] --> Period
```

- Toda entidad puede tener **adjuntos** (Document) por relación polimórfica (`entity_type` + `entity_id`).
- Toda creación/edición/anulación crítica genera un `AuditLog`.
- Eventos de negocio generan `Notification` para roles afectados.
- Movimientos con fecha contable validan contra `Period` (no se puede tocar periodo cerrado).

---

## 8. Cardinalidades clave a tener presentes

| Origen | Destino | Cardinalidad | Notas |
|---|---|---|---|
| Tenant | cualquier entidad | 1:N | aislamiento total |
| Contact | ContactRole | 1:N | un contacto N roles |
| Contact | Project (cliente) | 1:N | un cliente N obras |
| Project | Budget | 1:N | versión activa + adendas/fases |
| Budget | WbsNode | 1:N | jerárquico |
| WbsNode | CostItem | 1:N | hojas |
| Project | Certification | 1:N | múltiples certificaciones |
| Contract | ContractSheet | 1:N | una original y versiones completas por adenda firmada |
| ContractSheet | ContractSheetItem | 1:N | partidas con código textual único por planilla |
| ContractSheetItem | WbsNode | N:M | vínculo informativo por ContractSheetLink |
| ContractSheet | Certification | 1:N | sólo en modalidad contractual |
| Certification | CertificationLine | 1:N | una por ítem |
| PurchaseRequest | PurchaseOrder | 1:N | N OC por adjudicación de líneas ([BR-PUR-024]) |
| PurchaseRequestLine | PurchaseOrder | N:1 | `awardedPurchaseOrderId` (cobertura activa) |
| PurchaseRequestLine | PurchaseOrderLine | 1:1 activa | `purchaseRequestLineId` + `isActiveAward` |
| ProcurementQuoteLine | PurchaseOrderLine | 1:N hist. | procedencia de precio; award activo 1:1 práctico |
| ProcurementQuote | ProcurementQuoteLine | 1:N | un renglón por ítem SC; `offerKind` opcional QUOTED/NOT_QUOTED/BONIFIED; null histórico, sin backfill ([D-118]) |
| PurchaseOrder | Receipt | 1:N | recepciones parciales |
| PurchaseOrder | PurchaseInvoice | 1:N | múltiples facturas posibles |
| PurchaseInvoice | PurchaseInvoiceLine | 1:N | imputaciones |
| PurchaseInvoice | Payable | 0..1 | factura/ND emitida = una CxP; NC/borrador sin obligación propia (D-115) |
| SalesInvoice | Receivable | 0..1 | factura/ND emitida = una CxC; NC/borrador sin obligación propia (D-115) |
| SalesInvoice / PurchaseInvoice | factura origen | N:1 | NC/ND con referencia obligatoria al emitir, misma empresa, contacto, moneda y proyecto, incluido null (Oficina) |
| NC | ReceivableCreditApplication / PayableCreditApplication | 0..1 | al emitir aplica crédito a la obligación origen sin caja; anular revierte crédito |
| Receivable | Collection | 1:N | parciales (D-010) |
| Payable | Payment | 1:N | parciales (D-010) |
| InternalTransfer | AccountMovement | 1:2 | par origen+destino (D-023) |
| Account | AccountMovement | 1:N | extracto |
| Warehouse | StockMovement | 1:N | inventario por depósito |
| Product | StockMovement | 1:N | movimientos por producto |
| BankReconciliation | AccountMovement | 1:N | conciliados |

> **Clase financiera ([D-102]):** no es entidad ni columna. `SalesInvoice` / `SupplierInvoice` (en código; el ERD histórico dice `PurchaseInvoice` en sitios) y `AccountMovement` exponen `classCode`/`classLabel` derivados en el service layer. Recibo = Collection/Payment, no clase de factura.

> **Oficina y obra ([D-115]):** los mismos comprobantes y aplicaciones se usan a nivel empresa (`projectId = null`) y proyecto. La empresa es obligatoria. Una NC no aparece como una deuda nueva en CxC/CxP: se consulta en los listados documentales y en las notas vinculadas de su factura. Saldo = original − cobrado/pagado − créditos aplicados.

---

## 9. Reglas de integridad funcional

### Integridad multi-tenant

- **R-INT-001**: ninguna FK puede apuntar a una entidad de otro tenant.
- **R-INT-002**: la pertenencia al tenant de una entidad hija se deriva de su padre autorizado al crearla. El servicio comprueba ese padre y la coherencia de las relaciones; no se presupone inyección automática del cliente Prisma. La persistencia física sigue el catálogo cerrado de ADR-018.

### Integridad de comprobantes

- **R-INT-003**: una `Certification` solo puede emitirse si el `Budget` referenciado está `APPROVED` o `CLOSED`.
- **R-INT-004**: una `PurchaseInvoice` con `po_id` debe tener líneas que correspondan a líneas del PO referenciado (validación blanda en Fase 1).
- **R-INT-005**: un `Receipt` solo puede confirmarse si la `PurchaseOrder` está `CONFIRMED`.
- **R-INT-006**: un `Payment` no puede aplicarse a una `Payable` de otro `Tenant` o de otro `Contact` distinto al supplier del payment.

### Integridad de tesorería

- **R-INT-007**: una `InternalTransfer` debe generar **exactamente 2** `AccountMovement` con el mismo `transfer_id` (uno OUTCOME en origen, uno INCOME en destino).
- **R-INT-008**: un `AccountMovement` con `status = RECONCILED` no se puede modificar.
- **R-INT-009**: ningún `AccountMovement` con `date_accounting` dentro de un `Period` cerrado puede crearse, editarse o anularse. Se requiere reapertura.

### Integridad de presupuestos

- **R-INT-010**: un `Budget` con status `CLOSED` no admite edición de `WbsNode`, `CostItem` ni `CostAnalysisLine`. Solo a través de adendas.
- **R-INT-011**: `parent_budget_id` siempre apunta a un Budget del **mismo proyecto**.

### Integridad de inventario

- **R-INT-012**: el saldo de stock por (producto, depósito) nunca puede ser negativo en estado confirmado (excepción: ajustes manuales con motivo).
- **R-INT-013**: una `TRANSFER` genera **exactamente 2** `StockMovement` con el mismo `transfer_id`.

### Integridad de certificación

- **R-INT-014**: la suma de `physical_progress_pct` de certificaciones ISSUED/APPROVED por partida más el período no puede exceder 100%, tanto PUBLIC como PRIVATE (D-119).
- **R-INT-015**: la cantidad económica acumulada por partida no supera la cantidad contractual vigente (D-119); el importe de cada período usa su PU de venta snapshot, sin revalorizar históricos. Borradores no reservan saldo. La invariante agregada se verifica en services bajo bloqueo transaccional, sin duplicar acumulados en nuevas tablas.

### Integridad de adendas y documentos de obra

- **R-INT-016**: un `Addendum` solo dispara efectos sobre **base contractual/comercial** (p. ej. aplicación de `Budget` complementario) cuando `status = SIGNED` ([BR-ADD-001]).
- **R-INT-017**: la anulación de un `StockMovement` `CONFIRMED` cumple [BR-INV-007] (compensación o procedimiento explícito); no se borra el registro sin trazabilidad.

### Integridad de certificaciones de subcontrato

- **R-INT-018**: `replaces_certification_id` (o equivalente) solo referencia un `SubcontractCertification` **`REJECTED`** del **mismo** `subcontract_id`; el sucesor no reabre el rechazado ([BR-SUB-005]).

---

## 10. Polimorfismos del modelo

Algunas relaciones son **polimorfas** (apuntan a varios tipos de entidad). Esto se documenta así:

| Entidad polimorfa | Tipos posibles de destino |
|---|---|
| `Document.entity` | Project, Contract, Certification, PurchaseOrder, PurchaseInvoice, SalesInvoice, JobsiteLogEntry, Rfi, ChangeOrder, Subcontract |
| `AccountMovement.source_doc` | Collection, Payment, InternalTransfer, manual |
| `Receivable.source_doc` | SalesInvoice, manual |
| `Payable.source_doc` | PurchaseInvoice, SubcontractCertification, manual |
| `TaxLine.parent_doc` | SalesInvoice, PurchaseInvoice, Payment, Collection, Certification |
| `AuditLog.entity` | cualquier entidad operativa |

Implementación física: pareja `entity_type` + `entity_id` (no enforce a nivel FK clásica).

---

## 11. Lo que el ERD NO muestra (intencionalmente)

- **Soft-delete** de cada entidad: implícito por convención.
- **Auditoría técnica** (`created_at`, `updated_at`, `created_by`, `updated_by`): asumida en toda entidad.
- **Cachés de saldo** (ej. `Account.balance_cached`): se asumen pero su definición técnica viene en la fase de modelo de datos.
- **Índices, constraints físicas**: técnicos, no funcionales.

---

## 12. Próximos pasos del modelo

Cuando se pase a la fase de modelo de datos técnico:

1. Decidir motor de DB y estilo (relacional puro, multi-tenant strategy: schema por tenant, columna por tenant, etc.).
2. Definir convenciones físicas (snake_case, plurales, soft-delete, timestamps).
3. Resolver polimorfismos físicamente (tabla pivote vs tipo+id).
4. Definir generadores de número (numeración de comprobantes — Q-002).
5. Caches y materialized views para reportes.
6. Estrategia de migrations.
## Respuesta externa de cotizaciones (D-149)

`ProcurementQuoteInvitation` pertenece obligatoriamente a Tenant, Company, Project, PurchaseRequest y Contact SUPPLIER. El servicio comprueba que todas las relaciones son coherentes con la SC autorizada. Una SC tiene múltiples invitaciones; como máximo una pendiente sin revocar por proveedor. Una invitación puede vincularse con una única ProcurementQuote incorporada (FK única nullable, borrado SET NULL); `importedAt` conserva el consumo aunque se elimine esa cotización. La respuesta original no se reemplaza con la revisión interna. Ver ADR-021.


## WhatsApp — D-151

Company posee conexiones; cada conexión tiene destinatarios y entregas. Una entrega pertenece a un destinatario de la misma conexión/tenant/empresa, referencia exactamente una OC o Notification, y opcionalmente el PDF privado DocumentAttachment. Cada intento pertenece a una entrega. Cada evento pertenece a una conexión y opcionalmente a un intento concordante; se admiten huérfanos pendientes de correlación. Todas las raíces tienen tenant propio; no son excepciones ADR-018. Contact/User y fuentes existentes se validan en servicios además de las FK. [Contrato y cardinalidades](../08-architecture/WHATSAPP_DELIVERY_CONTRACT.md).

B4 / D-152 agrega `Company` → `WhatsAppInboundMessage` y `WhatsAppConnection` → `WhatsAppInboundMessage` (ambas 1:N obligatorias); `WhatsAppDelivery` → `WhatsAppInboundMessage` (1:N, vínculo opcional de la respuesta). FK compuestas comprueban tenant, empresa y conexión. La OC/obra se deriva de la entrega y se reautoriza al usarla. `reviewedBy` referencia al actor de revisión, sin atribuir la recepción de proveedor a ese usuario. La revisión/relación no altera el mensaje original.

### Ingreso documental AP — D-154 / ADR-024

DocumentIntakeItem es una raíz tenant/empresa con proyecto opcional y referencias compuestas por tenant a empresa, proyecto, original y factura resultante. Un original y un resultado pertenecen como máximo a un ingreso. Leer exige VIEW AP y alcance de empresa/obra; modificar exige EDIT AP con el guard corporativo vigente para filas sin obra. Finalizar conserva los controles del alta SupplierInvoice; recuperar un resultado finalizado requiere lectura actual de la factura. El enlace DOCUMENT_INTAKE_ITEM aplica los mismos permisos al original. No amplía el acceso por conocer un UUID ni cambia la matriz de roles. Contrato: ../08-architecture/DOCUMENT_INTAKE_RECOVERY_CONTRACT.md.


### Cierre de saldo de OC — D-155 / ADR-025

`PurchaseOrderClosure` y `PurchaseOrderClosureLine` tienen tenant propio y snapshot original/retenido/liberado inmutable. La raíz pertenece a tenant/empresa/obra/OC por FK compuesta; cada línea al mismo cierre y renglón de OC. Un solo cierre activo; reapertura completa con actor/motivo/clave recuperable y nuevo antecedente en cada cierre posterior. Campos, precisiones, relaciones y restricciones: [contrato aprobado](../08-architecture/PURCHASE_ORDER_PARTIAL_CLOSE_CONTRACT.md) §8.

Eventos auditados `purchase_order.balance_closed` y `purchase_order.balance_reopened`; afectan únicamente compromiso y pendiente físico. Sin nuevo estado físico de OC, movimiento contable, stock, ajuste AP ni comunicación automática. Fórmulas: [cierre](../04-formulas/PURCHASE_ORDER_CLOSURE_FORMULAS.md); lifecycle: [estados](./STATE_MACHINES.md).

## WhatsApp personal · D-165

Una UserMembership y una WhatsAppConnection delimitan cada WhatsAppLinkRequest. Otra membresía de la misma organización y con autoridad en la empresa la resuelve. Una solicitud aprobada origina una única WhatsAppUserLink. Un pedido de cambio identifica el vínculo anterior del mismo titular y conexión. Se conserva el historial revocado. [Diagrama](../08-architecture/WHATSAPP_USER_LINK_PROPOSAL.md#4-ampliación-propuesta-del-erd).

## WhatsAppInvoiceReceipt · D-166

Un vínculo verificado puede recibir varios originales privados. Cada original admite como máximo un ingreso documental y éste a lo sumo una recepción. La empresa se obtiene del canal y la obra se fija en la web. La factura se obtiene por el resultado del ingreso. No hay relación con la bandeja de respuestas de proveedores.

## Planilla contractual de certificación

D-168. Un contrato puede tener una planilla adjudicada original y versiones por adenda. La planilla desglosa el contrato en partidas medibles con correspondencia opcional muchos a muchos a la EDT. Una certificación conserva su presupuesto de referencia y usa exclusivamente la EDT o su planilla vigente. Cada línea contractual pertenece a un ítem de esa misma planilla. Ver [diagrama y restricciones](../08-architecture/TECHNICAL_ERD.md#planilla-contractual-de-certificación).
