# Workflow: Agregar fase / adenda presupuestaria

## 1. Objetivo
Incorporar **nuevo alcance** vía **Addendum** contractual y **Budget** hijo que complementa el vigente ([D-002], [D-005]).

## 2. Actor
ADMIN / PM con permiso.

## 3. Precondiciones
- Contrato base activo o política interna que habilita adenda.
- Cambio que afecta **precio vendido, alcance contractual o WBS contractual** (típicamente con base en `CLOSED` o contrato vigente) — vehículo **Adenda**, no solo Change Order ([BR-CO-003], [D-005]).
- Un **Change Order** aprobado puede ser el **origen documental** del pedido de adenda, pero la adenda es quien formaliza el impacto contractual.

## 4. Pasos
1. En **Operación → Contratos**, abrir el contrato activo del cliente y preparar la adenda con el motivo, la diferencia de monto y/o el nuevo fin y la fecha de efecto. Otro usuario con rol Administrador o Propietario la aprueba. Registrar el PDF firmado por las partes para que el cambio tenga efecto desde la fecha pactada. [Contratos y adendas](../02-modules/CONTRACTS_AND_ADDENDUMS.md)
2. Crear **nuevo Budget** con `parent_budget_id` apuntando al activo (`CLOSED` o cadena vigente). La UI prellena **BudgetSettings** (% GG / financiero / utilidad / impuesto) y moneda del padre.
3. Construir WBS/EDT incremental (solo ítems nuevos o ajustes contractuales) — no se copia automáticamente el árbol del padre.
4. Aprobar nuevo budget complementario.
5. Marcar como **fase activa** conjunta: sistema interpreta presupuesto proyecto = suma versiones activas ([D-002]).

## 5. Postcondiciones
- Certificaciones pueden usar nuevos topes por ítem.

## 6. Eventos
- `contract.addendum_added`, `budget.addendum_added`.

## Referencias
- [`DECISION_LOG.md`](../00-product/DECISION_LOG.md) D-002, D-005
