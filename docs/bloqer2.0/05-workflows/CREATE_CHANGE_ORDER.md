# Workflow: Crear orden de cambio

## 1. Objetivo
Documentar cambio de alcance/precio en obra con aprobación ([`CHANGE_ORDERS.md`](../02-modules/CHANGE_ORDERS.md)).

## 2. Actor
PM.

## 3. Precondiciones
- Proyecto `ACTIVE`.
- Identificación de ítems WBS afectados.

## 4. Pasos
1. En la obra, abrir una consulta técnica formal y elegir **Preparar orden de cambio**. El expediente de origen conserva la pregunta, respuesta y originales.
2. Describir motivo e impacto. Identificar el contrato cuando se modifiquen condiciones acordadas con el cliente.
3. Cargar las partidas afectadas y la variación por línea. Cotejar el total estimado en la moneda del presupuesto antes de enviar.
4. Enviar a `SUBMITTED`.
5. Un Administrador o Propietario distinto de quienes prepararon la orden registra su decisión. El requisito se aplica a los cambios internos y contractuales. [D-164](../00-product/DECISION_LOG.md#d-164--aprobación-independiente-de-toda-orden-de-cambio)
6. Si el cambio es contractual, preparar la adenda desde la orden aprobada. Registrar sus condiciones comerciales y tramitar su aprobación y firma. La orden conserva el vínculo al cerrar el trámite interno como `APPLIED`. La ficha de la adenda conserva el enlace de vuelta. El presupuesto complementario sigue su flujo independiente. [Adenda y fase](./ADD_PHASE_OR_ADDENDUM.md)

## 5. Postcondiciones
- Cambio operativo trazado; impacto contractual/económico reflejado solo tras **Adenda** cuando corresponda.

## 6. Eventos
- `change_order.*`

## Referencias
- [`APPROVAL_WORKFLOWS.md`](../01-domain/APPROVAL_WORKFLOWS.md) § Change Order
