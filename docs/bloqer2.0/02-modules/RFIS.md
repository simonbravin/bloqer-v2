# RFIs — Requests for Information

## 1. Objetivo
Formalizar consultas del contratista al **cliente**, **dirección de obra** u otros actores durante la ejecución, con trazabilidad, respuesta y cierre ([`PRODUCT_SCOPE.md`](../00-product/PRODUCT_SCOPE.md)).

## Entrega H1

La obra dispone de una bandeja de consultas técnicas, agenda de vencimientos, originales e historial exportable. El circuito formal tiene una pregunta, un destinatario y una respuesta registrada. La decisión sobre el plazo y el aviso interno quedó aprobada el 03/12/2026. [D-162](../00-product/DECISION_LOG.md#d-162--plazo-de-respuesta-y-aviso-interno-de-una-consulta-técnica) · [Guía operativa §8.6](../GUIA_OPERATIVA_BLOQER_V2.md#86-enviar-responder-y-cerrar-una-consulta-técnica)

## 2. Usuarios y roles que lo usan
- **PM**, **SITE_FOREMAN**, **ADMIN**, **OWNER**; eventualmente **PROJECT_VIEWER** cliente (Fase 2).

## 3. Problema que resuelve
Consultas por WhatsApp sin registro generan disputas sobre plazos y decisiones.

## 4. Datos que consume (inputs)
- **Project**.
- Destinatario (`Contact` o usuario interno).
- Prioridad, fecha límite (`due_date`), adjuntos.

## 5. Datos que produce (outputs)
- **Rfi** con ciclo `DRAFT → SUBMITTED → ANSWERED → CLOSED` o cierre excepcional sin respuesta; bandera **`is_overdue`** cuando vence sin cerrar ([`STATE_MACHINES.md`](../01-domain/STATE_MACHINES.md) §16).
- Histórico consultable en auditoría y exportación.

## 6. Entidades principales
- **Rfi**.

## 7. Estados y transiciones
Ver [`STATE_MACHINES.md`](../01-domain/STATE_MACHINES.md) §16 Rfi ([BR-RFI-001], [BR-RFI-002]).

## 8. Acciones disponibles
- Crear RFI (`DRAFT`).
- Enviar (`SUBMITTED`).
- Registrar respuesta (`ANSWERED`).
- Cerrar (`CLOSED`); cierre sin respuesta solo con motivo obligatorio ([BR-RFI-001]).
- Cancelar (`CANCELLED`).
- Al detectar el vencimiento, el control diario de alertas deja un único aviso interno por consulta para el jefe y Administración con acceso vigente a esa obra.

## 9. Pantallas y vistas necesarias
- Bandeja entrada/salida por proyecto.
- Detalle RFI con hilo de comunicación.
- Calendario de vencimientos.

## 10. Reglas de negocio
- **BR-RFI-001**: cierre estándar con respuesta; cierre sin respuesta solo con `closure_without_response_reason` ([BR-RFI-001]).
- **BR-RFI-002**: vencimiento = **`is_overdue`** / evento `rfi.overdue`, no estado ([BR-RFI-002]).

## 11. Validaciones
- El jefe configura el plazo en días corridos. Enviar requiere un plazo definido. El vencimiento se calcula desde el día local del envío y se conserva aunque luego cambie la configuración. Cero días vence ese mismo día.

## 12. Fórmulas relacionadas
_No monetarias._

## 13. Casos borde
- Una consulta enviada, respondida o cerrada puede ser el origen de una orden de cambio. El operador puede volver al expediente original desde la orden y consultar los cambios vinculados desde la pregunta cuando tiene acceso al módulo correspondiente. [Órdenes de cambio](./CHANGE_ORDERS.md)

## 14. Reportes relacionados
- RFIs abiertos por proyecto, tiempo medio de respuesta (Fase 2).

## 15. Relación con otros módulos
- **Proyectos**, **Documentos**, **Change Orders**.

## 16. Permisos
La lectura requiere acceso a la obra y al módulo RFIS. El capataz puede originar consultas. La configuración del plazo y el cierre corresponden a supervisión. El destinatario interno puede responder y supervisión puede registrar la respuesta recibida de un contacto. La designación como destinatario externo conserva el vínculo con el contacto en la ficha. El acceso del cliente por portal sigue en H3.

## 17. Eventos disparados / consumidos
- `rfi.created`, `rfi.submitted`, `rfi.answered`, `rfi.closed`, `rfi.cancelled`, `rfi.overdue` (alerta); job `recompute_overdue_rfis`.

## 18. Fase de implementación
**Fase 1** núcleo; SLA avanzado según [Q-006].

## 19. Preguntas abiertas
- Q-006 resuelta en D-162. El portal del cliente corresponde a Q-014.
