# Cuotas compartidas de IA — contrato aprobado D-156

**Estado: APROBADO por el Owner el 01/12/2026: «apruebo el contrato. procede con los proximos pasos sugeridos».**
Referencias: D-156, P-AI-QUOTA-01, Q-101 y ADR-026 aceptado. Quedan aprobadas persistencia, política de fallos, UX y pruebas. La implementación y publicación se acreditan en PR #56.

## 1. Decisión aprobada

Usar el PostgreSQL/Neon existente para un contador atómico compartido. Conservar los límites actuales por defecto: **20 solicitudes por minuto por usuario dentro de un tenant y 200 por hora por tenant**, configurables mediante las dos variables existentes. El límite del tenant incluye sus empresas y todos los canales de IA.

Si no se puede confirmar el contador, no iniciar una nueva operación de IA y ofrecer continuar manualmente. Una admisión confirmada consume una unidad aunque luego falle o se interrumpa la IA. No liberar automáticamente una admisión cuyo resultado sea incierto. Esto limita solicitudes admitidas; no constituye un presupuesto de dinero, tokens, minutos de audio ni llamadas internas al proveedor.

## 2. Situación comprobada y alcance

Actualmente seis rutas comparten mapas en memoria únicamente dentro de cada instancia:

| Entrada | Operación |
|---|---|
| /api/ai/chat | Consulta al asistente |
| /api/ai/supplier-invoice-preview | Lectura de comprobante |
| /api/ai/procurement-quote-preview | Lectura de cotización |
| /api/ai/purchase-receipt-preview | Lectura de remito |
| /api/ai/purchase-request-audio | Transcripción o preparación de solicitud |
| /api/ai/jobsite-log-preview | Transcripción o preparación de parte |

Un reinicio borra los mapas; varias instancias multiplican el límite efectivo. El ingreso documental que reutiliza estas entradas debe usar el mismo servicio. La implementación debe inventariar también llamadas directas a los servicios de IA para evitar vías alternativas sin control.

Autenticación, origen, banderas, formato/tamaño del archivo, pertenencia de empresa/obra/documento y permiso específico se verifican antes de consumir cupo y antes de contactar al proveedor. Las rutas actuales de extracción consumen antes de validar completamente el cuerpo; el nuevo contrato cambia ese orden. El cuerpo se sigue leyendo con sus límites de tamaño existentes.

Una transcripción y la preparación posterior son dos solicitudes explícitas y consumen dos unidades, como actualmente. Los pasos internos de una consulta admitida conservan los límites del orquestador. No se habilitan banderas apagadas ni operaciones WRITE del asistente.

## 3. Persistencia aprobada

Dos tablas técnicas de cardinalidad limitada, sin historial de mensajes:

| Modelo / tabla | Clave y campos propuestos | Relaciones e integridad |
|---|---|---|
| AiTenantQuotaBucket / ai_tenant_quota_buckets | tenantId como PK; count entero no negativo; resetAt timestamptz(3) | tenantId obligatorio, FK a Tenant |
| AiUserQuotaBucket / ai_user_quota_buckets | PK compuesta tenantId + userId; count entero no negativo; resetAt timestamptz(3) | tenantId obligatorio, FK a Tenant; FK compuesta userId + tenantId a UserMembership |

Las relaciones usan cascada sólo al borrar físicamente su propietario: una baja/suspensión normal de membresía no reinicia el contador. No se persisten documentos, prompts, respuestas, importes, motivos ni secretos. No hay nuevos enums, estados operativos o eventos de negocio.

Una fila por tenant y una por membresía que haya usado IA; al expirar se reutilizan. No crece una fila por solicitud, no hace falta otro cron y no se agregan Redis/KV, colas ni dependencias npm. Las FK y restricciones se verificarán en la migración y en el chequeo SQL mantenido del despliegue. Se actualizarán ERD, catálogo de aislamiento y descripción de modelos como parte de la implementación aprobada, sin incorporar hijos sin tenant por analogía.

## 4. Ventanas y admisión atómica

Ventanas fijas iniciadas por la primera admisión de cada ámbito, como el comportamiento actual: 60 segundos para usuario y 3.600 para tenant. No son ventanas móviles ni horas del calendario. Se utiliza hora de PostgreSQL después de adquirir el bloqueo; no el reloj del navegador ni relojes distintos por instancia.

El servicio en packages/services coordina, mediante repositorio en packages/database, una transacción corta:

1. Verificar contexto y permisos vigentes del canal. Preparar y validar los datos antes de reservar.
2. Crear si falta y bloquear la fila del tenant; después crear/bloquear la fila del usuario. Orden único en todas las entradas para evitar bloqueos cruzados.
3. Evaluar ambos contadores con una única hora de referencia. Un contador expirado equivale a cero; sólo inicia otra ventana si la solicitud es admitida.
4. Si se supera cualquiera, no incrementar ninguno ni extender sus ventanas. Responder 429 con Retry-After calculado según el mayor tiempo de espera entre los ámbitos que bloquean.
5. Si ambos permiten, incrementar ambos y confirmar la transacción antes de iniciar IA. No mantener una conexión bloqueada durante streaming, transcripción o extracción.

La serialización por tenant es apropiada para el límite inicial; se medirá la contención. Un timeout o fallo de transacción devuelve indisponibilidad y no llama al proveedor. No se reintenta automáticamente una transacción con resultado de commit incierto.

No se reutiliza AuditLog, metadata de otra entidad ni un estado de factura como almacén de cuotas.

## 5. Fallos, reintentos y recuperación

| Caso | Contador y comportamiento propuestos |
|---|---|
| Sesión/permisos/bandera/entrada inválidos | Sin admisión; proveedor no llamado |
| Usuario o tenant agotado | Ninguno se incrementa; 429 con espera |
| Error conocido antes del commit | Rollback; 503; alternativa manual |
| Commit incierto | No llamar al proveedor ni repetir automáticamente; podría haber consumido una unidad |
| Proveedor rechaza, falla o corta después de admitir | Conservar la unidad hasta la expiración |
| Usuario cancela después de admitir | Conservar la unidad; cancelar el trabajo cuando sea posible |
| Respuesta perdida después de ejecutar IA | No repetir automáticamente; un nuevo intento explícito cuenta otra unidad |
| Reinicio o segunda instancia | Leer los mismos contadores persistidos |
| Contador indisponible | 503; sin fallback al contador local ni acceso sin límite |

No se introduce una reserva con posterior liberación: la admisión es el consumo. Así se evita devolver cupo ante una ejecución que pudo haber ocurrido. La contrapartida es que una falla puede consumir una solicitud sin producir resultado.

## 6. UX/UI, guía y ayuda

Todas las entradas deben conservar el texto, audio, archivo y edición disponible durante un 429 o 503, según el alcance actual de cada formulario. No se guarda una factura, recepción, solicitud ni parte por un rechazo de cuota.

- En 429: mensaje de límite temporal y tiempo de espera obtenido del servidor. Deshabilitar sólo la acción de IA durante esa espera. Sin reenvío automático al terminar.
- En 503 del contador: informar que no se pudo verificar disponibilidad, con acción explícita de reintento y opción manual. No mostrar un saldo monetario ni asegurar cuándo se recuperará.
- Chat conserva el mensaje para reintentar; los formularios conservan la carga y el camino manual. Las respuestas tardías no pisan cambios.
- Comportamiento accesible en escritorio, tablet y teléfono; avisos anunciados sin robar el foco.
- Guía operativa, Help e índice AI se actualizan en el mismo PR de implementación. No se agrega un panel de facturación, gestión de planes o configuración por tenant.

## 7. Migración y publicación

Migración aditiva con contadores inicialmente vacíos. Los mapas actuales no se pueden importar de todas las instancias; la primera admisión del nuevo código inicia las ventanas nuevas. El despliegue debe registrar esa transición y no afirmar una continuidad de medición que hoy no existe.

La garantía compartida empieza cuando todas las solicitudes de producción usan el nuevo código; retirar el tráfico de versiones anteriores. Un rollback a la versión anterior recupera su limitación local y pierde temporalmente esa garantía, aunque las tablas permanezcan. No borrar datos operativos ni usar scripts de corrección manual.

Verificar migración en la rama Neon **production** del portal mediante el build y su verificador SQL mantenido; migrar sólo dev no acredita producción. Pruebas funcionales y de concurrencia contra base descartable, sin gasto real en proveedores.

## 8. Pruebas de aceptación

1. Dos clientes/procesos independientes compiten por el último cupo: sólo uno lo obtiene.
2. Se comparte el cupo entre los seis canales y entre empresas del mismo tenant.
3. Tenant distinto no comparte cupo; permisos denegados no consumen ni consultan al proveedor.
4. Denegación de tenant no consume usuario y viceversa, comprobando el mismo ámbito cuando se libera el otro.
5. Expiración exacta, ventanas independientes, reinicio del proceso y Retry-After correcto si ambos límites bloquean.
6. Fallos de DB antes de commit y resultado incierto: cero llamadas nuevas al proveedor; ningún fallback permisivo.
7. Error/cancelación del proveedor conserva admisión; nuevo intento explícito consume otra unidad.
8. Atomicidad: ningún fallo deja incrementado sólo un contador. Tipos enteros/configuración validada y constraints SQL.
9. Formularios y chat conservan datos ante 429/503; espera y reintento manual; regresión responsive y accesible.
10. Migración/restore/verificación SQL, tipos, lint, suites e índice de ayuda; CI y despliegue de la revisión aprobada.

Estas pruebas están previstas, no ejecutadas por existir este documento.

## 9. Decisión y alternativas consideradas

**Recomendada:** Neon existente, 20/minuto por usuario y 200/hora por tenant, admisión sin devolución y bloqueo exclusivo de IA cuando no se puede verificar. Conserva las capacidades manuales y evita un nuevo servicio.

**Alternativa:** contador compartido pero permitir IA si falla. Conserva disponibilidad de IA durante una incidencia del contador, a cambio de no garantizar el límite precisamente durante esa incidencia. Requiere aceptación explícita; no recomendada.

Redis/KV o presupuesto monetario serían ampliaciones separadas con infraestructura o reglas de consumo propias. No se necesita decidirlas para este alcance.

El Owner aprobó íntegramente la opción recomendada y ambos modelos. No se reabre esa decisión al continuar el desarrollo. La autorización vigente de Node, desarrollo y GitHub no se vuelve a solicitar.
