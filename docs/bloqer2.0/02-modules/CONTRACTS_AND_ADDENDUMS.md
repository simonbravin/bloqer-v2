# Contratos y Adendas

## 1. Objetivo
Registrar el **marco legal y económico** del acuerdo con cliente o proveedor/subcontratista: montos, plazos, alcance; y gestionar **adendas** que modifican el contrato sin perder trazabilidad ([D-019]).

## 2. Usuarios y roles que lo usan
- **ADMIN**, **OWNER**, **PM**, **FINANCE**, **PROCUREMENT** (contratos proveedor).

### Alcance de H2 — contrato de cliente por obra

Desde **Contratos y certificaciones → Contratos**, el jefe de obra prepara el contrato de cliente y las adendas. Administración o el Propietario registra el original firmado del contrato para activarlo. Cada adenda identifica el motivo, la diferencia en la misma moneda, el nuevo fin si cambia y la fecha de efecto pactada. Un Administrador o Propietario con acceso a la obra, distinto de quien preparó la adenda, revisa y aprueba. Una vez registrado el PDF firmado por las partes, la ficha muestra las condiciones antes y después y aplica el cambio desde la fecha pactada. El original queda consultable junto a cada instrumento firmado. Un presupuesto complementario se crea y se aprueba por separado. [D-163](../00-product/DECISION_LOG.md#d-163--adenda-al-contrato-de-cliente-por-obra)

Una adenda puede originarse en una orden de cambio aprobada del mismo contrato. El expediente permite volver a la orden y desde allí a la consulta técnica que la originó. El monto y la fecha se deciden en la adenda. Los contratos con proveedores o subcontratistas siguen pendientes de alcance. [Orden de cambio](./CHANGE_ORDERS.md) · [Q-057](../00-product/OPEN_QUESTIONS.md#q-057--módulo-contract--addendum--changeorder-entidades-legales)

## 3. Problema que resuelve
Las certificaciones y pagos grandes necesitan respaldo contractual explícito; las adendas deben quedar auditadas.

## 4. Datos que consume (inputs)
- **Contact** con rol apropiado.
- **Project** (contrato cliente).
- Documentos PDF firmados ([`DOCUMENTS.md`](./DOCUMENTS.md)).

## 5. Datos que produce (outputs)
- **Contract** con tipo `CLIENT` | `SUPPLIER` | `SUBCONTRACTOR`.
- **Addendum** asociado a contrato con delta de monto y alcance.
- El jefe puede tramitar un **Budget** complementario por el flujo de Presupuestos cuando cambia el alcance vendido.

## 6. Entidades principales
- **Contract**, **Addendum**.

## 7. Estados y transiciones
**Contract:** [`STATE_MACHINES.md`](../01-domain/STATE_MACHINES.md) §4. **Addendum:** §4.2 ([BR-ADD-001]: solo `SIGNED` impacta base contractual).

## 8. Acciones disponibles
- Crear contrato borrador → activar.
- Registrar una adenda con su propio PDF firmado y consultar su efecto en las condiciones del contrato.
- Vincular contrato a proyecto y/o subcontrato.

## 9. Pantallas y vistas necesarias
- Lista contratos por contra parte y por proyecto.
- Ficha contrato: datos, adendas en timeline, documentos.
- Wizard “nueva adenda” que propone crear Budget complementario.

## 10. Reglas de negocio
- **Adenda** es el instrumento **contractual/económico** que modifica monto, alcance vendido, condiciones o **WBS contractual**; puede originarse a partir de un **Change Order** aprobado, pero el CO **solo** no alcanza para ese efecto ([BR-CO-002], [BR-CO-003], [D-005]).
- Adenda es el vehículo formal para ampliar alcance sin sobrecertificar una partida, en obras públicas y privadas ([D-119]).
- En alcances con planilla contractual ([D-168]), la firma de una reducción controla lo emitido y aprobado. Si cambia el monto, se publica una planilla completa por adenda y el cierre del período determina la versión aplicable. Si cambia sólo el plazo se conserva la misma planilla.
- Contrato cliente suele condicionar forma de certificación y plazos de pago.

### Change Order vs Adenda (resumen)

| | Change Order | Adenda |
|---|---|---|
| Naturaleza | Operativo / solicitud | Contractual / económico |
| Altera `CLOSED` o precio vendido | No por sí solo | Sí (vía budget hijo) |
| Origen | Obra, RFI, cliente, interno | Negociación; puede venir de un CO |

Tabla extendida: [`BUSINESS_RULES.md`](../01-domain/BUSINESS_RULES.md) §17.

## 11. Validaciones
- Fechas `start_date` / `end_date` coherentes.
- Monto contrato ≥ suma presupuestos vinculados o explícita variación.
- En D-168 la planilla adjudicada identifica explícitamente una valuación independiente del presupuesto de costos. Se concilia contra el monto firmado y no se suma como una nueva venta del presupuesto.

## 12. Fórmulas relacionadas
_No propias_; impactan totales en [`BUDGET_FORMULAS.md`](../04-formulas/BUDGET_FORMULAS.md).

## 13. Casos borde
- Contrato marco + varias obras: varios `project_id` o contrato padre (definir en [Q-001] grupos).

## 14. Reportes relacionados
- Contratos por vencer, adendas por año.

## 15. Relación con otros módulos
- **Proyectos**, **Presupuestos**, **Certificaciones**, **Subcontratos**.

## 16. Permisos
Solo ADMIN/OWNER activan contratos sensibles; PM puede proponer borradores.

## 17. Eventos disparados / consumidos
- `contract.*`; `addendum.submitted_for_review`, `addendum.approved`, `addendum.signed`, `addendum.cancelled`, etc. ([`EVENTS_AND_AUTOMATIONS.md`](../01-domain/EVENTS_AND_AUTOMATIONS.md) §2.3b; [BR-ADD-001]).

## 18. Fase de implementación
**Fase 1**.

## 19. Preguntas abiertas
- Multi-empresa legal por tenant ([Q-001]).
