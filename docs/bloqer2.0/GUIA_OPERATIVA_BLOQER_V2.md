# Guía operativa — Bloqer v2

> **Audiencia:** dueños/directores, Project Managers, jefes de obra, capataces, compras, administración, finanzas, tesorería y contabilidad.
> **Alcance:** operación de punta a punta a **nivel empresa** y **nivel proyecto**, desde la configuración inicial hasta el control de costos, la facturación, la cobranza y el pago.
> **Base de evidencia:** rutas implementadas en `apps/web`, servicios en `packages/services`, enums en `packages/database/prisma/schema.prisma` y la spec funcional de `docs/bloqer2.0/`.
> **Regla de prevalencia:** cuando el texto de una pantalla o de la documentación difiere del comportamiento del código, esta guía describe **lo que hace el sistema hoy**.
> **Relación con otros documentos:** visión ejecutiva [`PANORAMA_GENERAL_BLOQER_V2.md`](./PANORAMA_GENERAL_BLOQER_V2.md); estado técnico A–G [`RELEVAMIENTO_TECNICO_FUNCIONAL_BLOQER_V2.md`](./RELEVAMIENTO_TECNICO_FUNCIONAL_BLOQER_V2.md); smoke por rol [`08-architecture/OPERATIONAL_SMOKE_CHECKLIST_BY_ROLE.md`](./08-architecture/OPERATIONAL_SMOKE_CHECKLIST_BY_ROLE.md).
> **Archivo canónico:** `GUIA_OPERATIVA_BLOQER_V2.md` (único).
> **Entregable DOCX:** `guides/Guía_Operativa_Bloqer_v2.docx`, regenerado con `cd docs/bloqer2.0/guides && node build_guide.js` desde **esta** MD.
> **Mantenimiento obligatorio:** todo cambio de UX, rutas, etiquetas, flujos financieros/contables, presupuesto/EDT, notificaciones o reglas visibles al usuario **debe actualizar esta guía en el mismo PR** (y regenerar el DOCX si se entrega a cliente). Ver [D-050](./00-product/DECISION_LOG.md)–[D-064](./00-product/DECISION_LOG.md) y `AGENT_GUARDRAILS.md`.
> **Capturas:** los bloques `📷 Captura sugerida` indican dónde insertar pantallazos reales. No inventar UI: fotografiar el producto actual.
> **Cómo usar los procedimientos:** en §§5–15 los pasos numerados usan **etiquetas exactas de la UI** (botones, menús, diálogos). Los enums en inglés (`APPROVED`, `CONFIRMED`, …) son el estado técnico; en pantalla suelen verse en español (Aprobado, Confirmada, …).

---

## 0. Cómo leer esta guía

Bloqer v2 trabaja en **dos niveles**:

- **Nivel empresa (corporativo):** datos maestros y funciones transversales a todas las obras (directorio, usuarios, tesorería, finanzas corporativas, contabilidad, inventario, configuración).
- **Nivel proyecto (obra):** el corazón operativo; casi toda la actividad económica cuelga de un proyecto.

```mermaid
flowchart TB
  subgraph EMP["Nivel Empresa"]
    E1["Directorio"]
    E2["Usuarios / Roles / Permisos"]
    E3["Tesorería"]
    E4["Finanzas corporativas / Gastos generales"]
    E5["Contabilidad"]
    E6["Inventario"]
    E7["Configuración"]
  end
  subgraph PROJ["Nivel Proyecto"]
    R1["Presupuesto · EDT · APU"]
    R2["Cronograma"]
    R3["Libro de obra"]
    R4["Compras / Recepciones"]
    R5["Materiales"]
    R6["Subcontratos"]
    R7["Certificaciones"]
    R8["Facturas · Cobranzas · Pagos"]
    R9["EDT y costos"]
  end
  EMP --> PROJ
  PROJ --> E3
  PROJ --> E5
```

> Cada ítem de menú aparece **solo si** el usuario tiene el **permiso** correspondiente **y** el **módulo está habilitado** para la empresa.

### 0.1 Orden operativo recomendado (obra nueva)

Hacé esto **en orden** la primera vez; después cada módulo se usa en paralelo según el día a día.

| # | Qué | Dónde | Para qué |
|---|-----|-------|----------|
| 1 | Cliente, proveedores, subcontratistas **y empleados** en Directorio | `/directorio` | Sin **Cliente** no se crea la obra. Sin **Empleado** no se paga sueldo ni reintegro mapeado |
| 2 | Cuentas de tesorería (caja/banco) | `/tesoreria/cuentas` | Cobranzas y pagos |
| 3 | Contabilidad: **Aplicar plantilla AR** (si el plan está vacío) | `/contabilidad/cuentas` | Auto-borradores de asientos |
| 4 | Crear proyecto → **Activar obra** | `/proyectos/nuevo` | Estado `ACTIVE` |
| 5 | Presupuesto: EDT + APU → **Enviar a revisión** → **Aprobar** | Presupuesto y costos → Presupuesto | Baseline + certificaciones |
| 6 | Cronograma: **Importar desde presupuesto** + fechas | Planificación → Cronograma | Plan temporal alineado a EDT |
| 7 | Operar: libro de obra, materiales, SC/OC, recepciones, consumos | Ejecución de obra y Abastecimiento | Avance real + abastecimiento |
| 8 | Certificar → facturar → cobrar / pagar | Contratos y certificaciones y Finanzas de obra | AR/AP |
| 9 | Revisar **EDT y costos** + asientos DRAFT → **Contabilizar** | Planificación + Contabilidad | Control y libros |
| 10 | Conciliar banco (extracto vs movimientos) | Tesorería → **Conciliación** | Cuadrar caja con banco |
| 11 | Cerrar el mes (cuando el mes quedó cerrado operativamente) | Contabilidad → **Cierres** | Bloqueo de tesorería + asientos |

### 0.2 Qué significa “afectaciones” en Bloqer

No hay un menú llamado **Afectaciones**. En obra, “afectar” = **imputar** una operación a una **partida EDT** y ver el impacto en las capas de costo / avance:

| Operación | Afecta (capa / dimensión) |
|-----------|---------------------------|
| Confirmar OC | **Comprometido** en EDT y costos |
| Emitir factura proveedor (con o sin OC) | **Devengado** (+ CxP; auto-DRAFT contable) |
| Pagar CxP | **Pagado** (+ caja; auto-DRAFT) |
| Aprobar libro de obra | **Avance real** del cronograma (+ consumo stock si aplica) |
| Emitir/aprobar certificación cliente | **Avance certificado** (+ base para factura) |
| Consumo de stock | Stock + (si hay partida EDT) imputación a partida |

La pantalla **EDT y costos** (`/control-costos`) es el tablero de esas afectaciones por partida.

La línea no guarda un presupuesto aparte: guarda la **partida**, y la partida pertenece a un presupuesto. En OC, solicitudes, subcontratos, facturas de proveedor y consumos, el selector muestra `código — nombre (presupuesto vN)` para no mezclar la misma partida del principal con la de una adenda.

### 0.3 Preguntale a Bloqer (asistente)

Botón flotante **Preguntale a Bloqer** (esquina inferior derecha en el layout autenticado), cuando el entorno tiene Bloqer AI habilitado.

El botón es circular y compacto: muestra el ícono de destellos y despliega el texto al pasar el mouse o enfocarlo con el teclado. En pantallas táctiles, tocá el ícono para abrir el chat. Al retirar el mouse, vuelve a su tamaño compacto. Hay espacio libre al final de la página para desplazar los últimos resultados por encima del botón.

**Qué puede hacer (esta versión):**

- Explicar cómo usar Bloqer (Centro de Ayuda / Guía operativa).
- Consultar y resumir **datos autorizados** (OC, materiales, CxP/CxC, cronograma, etc.) según tus roles, permisos y módulos habilitados.
- Ofrecer **links internos** a pantallas (chips debajo de la respuesta); los href vienen de las tools del backend, no de URLs inventadas por el modelo.
- En preguntas abiertas («¿cómo viene esta obra?», «qué debería preocuparme?») prioriza **pocos insights** con explicación, acciones sugeridas y links — no un inventario de todos los KPIs.

Para revisar certificados anteriores con IA, abrí el borrador de cada período en **Certificaciones de cliente → Medición contractual → Consultar PDF**. Allí podés elegir la lectura local o autorizar una consulta con IA. La carga se hace desde el acta XLSX o con **Medir**. Ver [cómo cargar meses anteriores](#cargar-certificados-de-meses-anteriores).

#### Consultar Compras y preparar borradores

- Desde la obra, preguntá «¿Qué falta recibir de la OC-042?», «¿Qué cotizaciones tiene la SC-018?» o «¿Qué recepciones de la OC-042 se confirmaron?». También podés buscar órdenes por razón social o nombre de fantasía. Con acceso a facturas de proveedor, preguntá «¿Cuánto recibimos, facturamos y pagamos de la OC-042?». Los pagos compartidos se revisan en la cuenta por pagar común y los borradores reservados se muestran por separado. Revisá la empresa y obra de la respuesta. Para consultar otra obra, abrila primero. El acceso a solicitudes por sí solo no permite consultar precios de cotizaciones ni órdenes.
- Si pedís un resumen de Campo y la obra ya no está disponible, abrí otra obra autorizada y volvé a consultar. El asistente mantiene separados los pendientes y las tareas de cada obra.
- Abrí **Preguntale a Bloqer → Compras**. Si estás fuera de una obra, elegí empresa y obra entre las disponibles. Si la obra es compartida necesitás una empresa activa. Sólo aparecen las operaciones habilitadas para tus permisos.
- Para elegir partidas y confirmar una solicitud necesitás **Presupuestos** activo. Si se deshabilita, todavía podés usar **Recepción** cuando tengas permiso. Si cambió tu acceso durante la revisión, volvé a abrir Compras y verificá el listado antes de iniciar otro borrador.
- En **Solicitud**, escribí lo necesario y tocá **Interpretar pedido** o cargá los renglones a mano. También podés empezar con «Armá una solicitud de compra de 20 bolsas de cemento para el 18/12/2026». Revisá fecha, descripción, cantidad, unidad y tipo. Elegí la partida de cada renglón. La interpretación reemplaza los campos que aceptes volver a leer.
- En **Recepción**, elegí la OC y verificá proveedor y depósito. Si la orden ya tiene borrador, usá **Continuar recepción**. Ingresá únicamente las cantidades recibidas ahora o usá **Completar pendientes** para el saldo. El campo vacío excluye el renglón.
- **Revisar borrador** muestra los datos sin guardar. Volvé con **Editar** o elegí **Confirmar y guardar borrador**. Escribir «sí» en el chat no confirma operaciones. La solicitud queda pendiente de envío. El borrador de recepción reserva cantidades y el stock se actualiza al confirmar la recepción en su ficha.
- Ante una respuesta perdida, usá **Reintentar confirmación** con la misma revisión. La revisión vence a los 30 minutos. Si cerraste el chat o venció la revisión, verificá el listado de solicitudes o recepciones antes de repetir la carga. Los cambios sin guardar se pierden al salir.

#### Preparar una factura en el chat web

1. Tocá **Cargar factura** o escribí «Quiero cargar una factura». Elegí un destino autorizado. Si abrís el chat en una obra, verificá la obra y la razón social. **Sin obra** requiere permisos de Finanzas de empresa.
2. En celular usá **Sacar foto** para abrir la cámara. También podés elegir **Adjuntar PDF o foto** (PDF, JPEG, PNG o WebP de hasta 3 MiB). Cuando estés listo tocá **Leer comprobante**. La lectura requiere conexión y el servicio de IA habilitado. El archivo se procesa aparte del historial del chat. El chat intenta proteger el original con una copia cifrada en este dispositivo. Si perdés señal, esperá el aviso de copia cifrada o guardá el archivo por tu cuenta antes de cerrar. Solo se conserva el original hasta que guardes la revisión.
3. Compará el comprobante con el original. Si el CUIT del comprador difiere del de la empresa, revisá el destino. Cuando no se pueda verificar el CUIT, comprobá la razón social en el original y marcá la casilla para poder subirlo. Confirmá el proveedor cuando haya dudas. Para una factura en pesos sin OC, revisá los importes y las fechas, completá las partidas y controlá la **Referencia fiscal** para buscar coincidencias.
4. **Guardar revisión y continuar** sube el original y guarda la revisión en **Ingreso documental**. Otros usuarios con acceso a ese destino podrán verla. Para órdenes, notas u otra moneda, elegí **Continuar con una o varias OC** o **Continuar en revisión completa**, según corresponda. Estas opciones requieren una empresa activa.
5. Revisá el resumen y las posibles coincidencias. Elegí **Corregir datos** o **Confirmar y crear borrador**. Una modificación exige revisar otra vez. **Abrir borrador** lleva a la factura guardada.

**Si se corta la conexión**

- Si te quedás sin señal al volver de la cámara, esperá **Original guardado en este dispositivo**. Hasta verificar tu acceso se ocultan la obra, el proveedor y el archivo. Podés cerrar tras ese aviso. La copia cifrada conserva el original, sin los datos del formulario que todavía no guardaste. Si la copia falla o la foto no es compatible, guardá el original en el celular. Con señal usá **Reintentar acceso** si no aparecen las copias del dispositivo.
- Con el chat abierto, esperá a recuperar señal. Si se interrumpió el guardado, elegí **Reintentar la misma revisión**. Después de confirmar, elegí **Comprobar si ya se creó** o **Reintentar la misma confirmación**. Reconectar por sí solo no envía el archivo ni crea facturas.
- Si cerraste el chat, volvé con la misma cuenta, organización, empresa y obra. En **Cargar factura**, elegí la misma obra y tocá **Retomar** para una copia sin cargar o **Revisar** si falta comprobar el guardado. Abrí **Ingreso documental** si tenés empresa activa. También podés elegir el original o su copia en **En este dispositivo** y tocar **Leer comprobante**. Si ya lo usaste en ese destino, revisá el resultado antes de pedir otra lectura. Elegí **Abrir factura existente**, **Abrir ingreso pendiente** o **Leer y retomar este ingreso**. La última opción vuelve a consultar la IA y requiere el archivo con el nombre original.
- Si trabajás en una obra privada sin empresa activa, conservá el original hasta confirmar. La lectura vence a los 30 minutos. Una revisión guardada se puede retomar con el mismo archivo. Si ves **Guardado sin confirmar** y no aparece un ingreso, descargá la copia y revisá el listado de facturas antes de hacer otra carga.
- **Es otra carga** inicia un ingreso independiente. Usalo solamente si comprobaste que corresponde registrar otro comprobante. Las coincidencias, incluso anuladas, son avisos. Revisá su estado y alcance.

**Límites de las consultas**

- Escribir «sí» no confirma operaciones. La carga web no emite, aprueba, anula ni paga. WhatsApp no participa de esta carga.
- La conversación se conserva en memoria durante el contexto activo. El asistente usa los últimos mensajes para responder y empieza una conversación limpia al cambiar de cuenta, organización, empresa, permisos u obra (también al entrar o salir de una obra). La conversación se conserva al cambiar de sección dentro de la misma obra sin recargar la página. Al recargarla (por ejemplo, al aplicar una proyección de caja o recorrer el índice de entrega), el chat temporal se reinicia. Al cambiar de contexto se cancela la respuesta en curso; volvé a abrir el chat y preguntá de nuevo. Si ya no tenés acceso a la obra, la consulta se detiene: no se convierte en una consulta general de la empresa.
- No reemplaza el Centro de Ayuda (`/ayuda`); lo complementa.
- **No amplía permisos:** solo ve lo que tu usuario podría consultar en Bloqer. Tesorería / finanzas de empresa quedan ocultas si tu rol no las tiene (p. ej. Jefe de obra).

**Ejemplos de preguntas:** «¿Qué OC están pendientes?», «¿Qué materiales faltan en esta obra?», «¿Cómo creo una solicitud de compra?», «¿Qué debería preocuparme hoy?»

Ficha in-app: `/ayuda/preguntale-a-bloqer`.

**Límite compartido de IA (D-156):** el chat, la lectura de comprobantes/cotizaciones/remitos y la preparación de solicitudes/partes comparten el mismo cupo de la organización, incluidas sus empresas. Por defecto son 20 solicitudes por minuto por usuario y 200 por hora por organización; la configuración del entorno puede ajustar esos valores. Transcribir y preparar después son dos solicitudes. No es un presupuesto de dinero ni de tokens.

Al agotarlo, la pantalla muestra el tiempo de espera y deshabilita sólo la acción de IA. El texto, audio o archivo se conserva en la pantalla y la carga manual sigue disponible. Al terminar la espera, elegí nuevamente la acción: no se reenvía sola. Si aparece **No se pudo verificar la disponibilidad de IA**, podés reintentar explícitamente o continuar manualmente; no se inicia IA sin verificar. Una solicitud admitida consume cupo aunque después falle o se cancele. Recargar no restablece el contador compartido; la conservación local de archivos/texto no implica guardado entre dispositivos.

### 0.4 Índice de capturas (dónde pegar pantallazos)

En el Markdown y en el DOCX, cada bloque con este formato es un **hueco para imagen real**:

```text
> **📷 Captura sugerida — <título>**
> Ruta: /ruta · Mostrar … · Tip: …
```

**Cómo completarlas**

1. Entrar al producto con datos demo (sin CUIT/emails reales de clientes).
2. Abrir la **ruta** indicada, dejar la UI en el estado que pide el tip.
3. Capturar desktop (salvo que el tip diga lo contrario); recortar chrome innecesario.
4. En el DOCX regenerado, **reemplazar la caja gris** “📷 CAPTURA SUGERIDA …” por la imagen (el generador no inserta archivos de foto solos: la caja marca el lugar).

**Prioridad alta (módulos nuevos / agosto 2026) — completar primero**

| # | Título del bloque | Sección | Ruta |
|---|-------------------|---------|------|
| P1 | Listado de conciliaciones | §4.2 | `/tesoreria/conciliacion` |
| P2 | Nueva conciliación (alta) | §4.2 | `/tesoreria/conciliacion/nueva` |
| P3 | Workspace de empareje (dos columnas) | §4.2 | `/tesoreria/conciliacion/[id]` |
| P4 | Importar CSV / OFX | §4.2 | detalle de sesión |
| P5 | Cerrar conciliación | §4.2 | diálogo en detalle |
| P6 | Detalle de cuenta + CTA Ajuste manual | §4.3 | `/tesoreria/cuentas/[id]` |
| P7 | Ajuste manual de cuenta | §4.3 | `/tesoreria/cuentas/[id]/ajuste` |
| P8 | Ledger con columna Estado | §4.0 | `/tesoreria/cuentas/[id]` (extracto) |
| P9 | Tesorería subnav (incl. Conciliación) | §4.0 | `/tesoreria` |
| P10 | Cierres de período (listado) | §15.3 | `/contabilidad/cierres` |
| P11 | Diálogo Cerrar período | §15.3 | `/contabilidad/cierres` |
| P12 | Diálogo Reabrir con motivo | §15.3 | `/contabilidad/cierres` |
| P13 | Contabilidad hub (subnav con Cierres) | §15 | `/contabilidad` |
| P14 | Invitar usuario | §2.1 | `/configuracion/equipo/invitar` |
| P15 | Aceptar invitación (sin token en URL) | §2.1 | `/invitaciones/aceptar` |

El resto de bloques `📷` del documento (login, presupuesto, OC, certificaciones, etc.) siguen vigentes; completarlos cuando armes el entregable completo al cliente.

### 0.4 Mapas de proceso (guía visual)

Dos familias, misma marca. En la app: **Ayuda** → **Mapas de proceso** (primero caminitos, después láminas). Clic en el mapa para verlo a pantalla completa (X o Escape para cerrar); el título de la card abre el procedimiento.

| Carpeta | Qué es |
|---------|--------|
| [`guides/assets/flujos/`](./guides/assets/flujos/) | Caminitos si/si no (cómo se mueve el documento) |
| [`guides/assets/laminas/`](./guides/assets/laminas/) | Láminas con roles y detalle (las primeras que armamos) |
| [`guides/assets/screenshots/`](./guides/assets/screenshots/) | Capturas de pantalla de la guía |

**Caminitos** (`flujos/`)

| Mapa | Archivo | Guía |
|------|---------|------|
| Pagar un sueldo | [`flujos/mapa-flujo-sueldo-si-no.png`](./guides/assets/flujos/mapa-flujo-sueldo-si-no.png) | §12.2.1 |
| Costo de empresa | [`flujos/mapa-flujo-gasto-empresa-si-no.png`](./guides/assets/flujos/mapa-flujo-gasto-empresa-si-no.png) | §12.2 · §14 |
| Compra | [`flujos/mapa-flujo-compras-si-no.png`](./guides/assets/flujos/mapa-flujo-compras-si-no.png) | §9 |
| Mano de obra y equipos | [`flujos/mapa-flujo-mano-obra-equipos-si-no.png`](./guides/assets/flujos/mapa-flujo-mano-obra-equipos-si-no.png) | §9.0.1 · §9.0.2 |
| Egresos de obra (comparación) | [`flujos/mapa-flujo-egresos-obra-comparacion.png`](./guides/assets/flujos/mapa-flujo-egresos-obra-comparacion.png) | §9.0 · §10 · §12.2 |
| Desvío de OC | [`flujos/mapa-flujo-desvio-oc-si-no.png`](./guides/assets/flujos/mapa-flujo-desvio-oc-si-no.png) | §9.2 |
| Costo de obra | [`flujos/mapa-flujo-costo-obra-si-no.png`](./guides/assets/flujos/mapa-flujo-costo-obra-si-no.png) | §12.2 |
| Subcontrato | [`flujos/mapa-flujo-subcontrato-si-no.png`](./guides/assets/flujos/mapa-flujo-subcontrato-si-no.png) | §10 |
| Certificar y cobrar | [`flujos/mapa-flujo-certificar-cobrar-si-no.png`](./guides/assets/flujos/mapa-flujo-certificar-cobrar-si-no.png) | §11 · §12.1 |

**Láminas** (`laminas/`)

| Mapa | Archivo | Guía |
|------|---------|------|
| Puesta en marcha | [`laminas/mapa-puesta-en-marcha.png`](./guides/assets/laminas/mapa-puesta-en-marcha.png) | §0.1 · §5 |
| Pagar desde la empresa | [`laminas/mapa-pago-corporativo.png`](./guides/assets/laminas/mapa-pago-corporativo.png) | §12.2 |
| Tesorería y conciliación | [`laminas/mapa-tesoreria-conciliacion.png`](./guides/assets/laminas/mapa-tesoreria-conciliacion.png) | §4.2 |
| Cerrar el mes | [`laminas/mapa-cerrar-el-mes.png`](./guides/assets/laminas/mapa-cerrar-el-mes.png) | §15.3 |
| Presupuesto y EDT | [`laminas/mapa-presupuesto-edt.png`](./guides/assets/laminas/mapa-presupuesto-edt.png) | §6 |
| Circuito de compra | [`laminas/mapa-circuito-compra-sc-oc.png`](./guides/assets/laminas/mapa-circuito-compra-sc-oc.png) | §9 |
| Subcontrato hasta el pago | [`laminas/mapa-subcontrato.png`](./guides/assets/laminas/mapa-subcontrato.png) | §10 |
| Certificar, facturar y cobrar | [`laminas/mapa-certificar-cobrar.png`](./guides/assets/laminas/mapa-certificar-cobrar.png) | §11 · §12.1 |
| Cargar EDT y APU | [`laminas/mapa-cargar-edt-apu.png`](./guides/assets/laminas/mapa-cargar-edt-apu.png) | §6.1 |
| Armar el cronograma | [`laminas/mapa-armar-cronograma.png`](./guides/assets/laminas/mapa-armar-cronograma.png) | §7 |

Las láminas de empresa y de presupuesto:

![Bloqer — Puesta en marcha](./guides/assets/laminas/mapa-puesta-en-marcha.png)

*Puesta en marcha (empresa + primera obra).*

![Bloqer — Pagar desde la empresa](./guides/assets/laminas/mapa-pago-corporativo.png)

*Pagar desde la empresa.*

![Bloqer — Tesorería y conciliación](./guides/assets/laminas/mapa-tesoreria-conciliacion.png)

*Tesorería y conciliación.*

![Bloqer — Cerrar el mes](./guides/assets/laminas/mapa-cerrar-el-mes.png)

*Cerrar el mes.*

![Bloqer — Presupuesto y EDT](./guides/assets/laminas/mapa-presupuesto-edt.png)

*Presupuesto y EDT.*

Caminitos y láminas de compras, subcontrato, certificar, EDT/APU y cronograma están en su sección.

---

## 1. Configuración inicial de la empresa (nivel empresa)

### 1.1 Ingreso y navegación

- Para entrar al panel y al resto de la plataforma necesitás una cuenta activa con **correo verificado**, incluso si tenías una sesión abierta.
- **Email y contraseña**. Registrate en `/registro`, abrí el enlace que recibiste y elegí **Confirmar mi email**. Si no llega, revisá el correo no deseado y usá **Reenviar email de confirmación**. Después ingresá en `/login`. Para recuperar tu contraseña usá `/recuperar-contrasena`.
- **Google**. En `/login` elegí **Continuar con Google**. Bloqer acepta la verificación de Google para el mismo correo. Si tu sesión anterior quedó sin verificación, volvé a ingresar con esa cuenta.
- Cada cuenta nueva genera un aviso por email para los superadministradores activos con correo verificado. Incluye nombre si se informó, correo, fecha y hora de Argentina, método de registro y estado de verificación al crear la cuenta. Los reenvíos y los ingresos posteriores no repiten el aviso.
- Si sos superadministrador y no tenés un espacio de empresa disponible, **Inicio** abre directamente la **Consola de plataforma** (`/platform`). Si también tenés acceso a una empresa, **Inicio** abre su tablero y podés volver a él desde la consola con **Ir a la app**, en el encabezado o en el menú de cuenta.
- Para cambiar de cuenta, usá **Cerrar sesión** y después **Continuar con Google**. Elegí el correo de tu perfil de Bloqer. Si aparece un aviso de que los correos no coinciden y elegiste el correcto, pedile a soporte que revise la vinculación.
- Si ves **La sesión sigue abierta** o **No se cambió de cuenta**, comprobá qué correo figura como activo. Usá **Cerrar sesión** y volvé a elegir la cuenta. Si falla el cierre, revisá tu conexión y reintentá antes de compartir el dispositivo.
- Si otra pestaña avisa **Cambió la sesión**, usá **Revisar la sesión**. Confirmá el correo en el menú del usuario antes de trabajar. Para editar el nombre, volvé a abrir **Mi perfil** con la cuenta correcta. Un formulario abierto para otra cuenta no guarda el cambio.
- Al ingresar o cambiar la contraseña, podés usar **Mostrar contraseña** y **Ocultar contraseña**. Con teclado, llegá al botón con Tab y activalo con Enter o Espacio.
- Al registrar o restablecer una contraseña: mínimo **10 caracteres**, con una letra y un número. El máximo es **72 bytes UTF-8**: hasta 72 caracteres simples, menos si usás acentos o emojis. Restablecerla invalida las sesiones con la contraseña anterior; confirmar un email o entrar con Google no reactiva una cuenta suspendida.
- Si aparece **Acceso al espacio no disponible**, tu organización, empresa asignada o roles requieren revisión por un administrador. No crees otro espacio para resolverlo. Las invitaciones válidas a otras organizaciones siguen disponibles; **Cerrar sesión** permite entrar con otra cuenta.
- Al iniciar sesión entrás a la **empresa**. Elegí **Empresa → Proyectos** para ver tus obras. Abrí una tarjeta o usá el código, el nombre o **Ver** en la tabla. Recién entonces el menú muestra el nombre de esa obra y sus áreas.
- En **Proyectos** y **Directorio**, cambiar entre **Tarjetas** y **Tabla** conserva tu búsqueda y los filtros. Al cambiar un filtro volvés a la primera página. Si abrís un enlace guardado a una página que dejó de existir, el listado muestra la última disponible con esos criterios.
- Para pasar a otra obra, elegí **Cambiar de obra** debajo de la identificación del proyecto y seleccioná la siguiente en el listado. En escritorio también podés usar la miga **Proyectos**. El logo y la miga de la empresa llevan al **Inicio** de empresa.
- Cada área abre la primera vista que tengas habilitada. Si tenés varias, elegí una en la barra de vistas. Ver una pantalla y poder crear, aprobar o exportar dependen de tus permisos, los módulos habilitados y, dentro de una obra, de tu acceso a ella.
- Con teclado, el primer enlace es **Ir al contenido principal**. En teléfono, **Mostrar menú lateral** abre el menú; **Escape**, **Cerrar** o elegir una sección lo cierran. Al cerrar con Escape, el foco vuelve al botón del menú.
- La barra inferior de campo ofrece **Inicio · Obra · Registrar · Pendientes · Más**. **Obra** abre el listado desde la empresa y el resumen desde una obra. Para cambiar de obra en el teléfono, usá **Más → General → Proyectos** y elegí otra. Si Proyectos está deshabilitado, **Obra** queda deshabilitada. **Pendientes** en la barra inferior abre la bandeja de empresa. Dentro de una obra, **Más** también ofrece su bandeja y sus accesos autorizados.
- Al abrir **Registrar**, esperá a que termine **Cargando obras…**. Comprobá el código y nombre antes de elegir **Nuevo parte** o **Registrar consumo**. Si tenés varias obras activas, usá **Cambiar de obra → Seleccionar obra**. Volvés a **Registrar** y la nueva obra se recuerda al iniciar la acción. Cancelar conserva la preferencia anterior. Si todavía no hay una obra elegida, seleccioná primero la acción y después la obra.
- Podés usar las acciones de campo habilitadas aunque Proyectos esté desactivado. Si la consulta falla, tocá **Reintentar**. **No hay obras disponibles.** indica que no hay obras activas accesibles. Cerrar sesión o cambiar de empresa borra la preferencia.
- En **Pendientes** de empresa, el filtro **Obra** permite elegir entre tus obras accesibles, incluso las pausadas o terminadas. La bandeja que abrís desde una obra muestra su código y nombre.
- En **Ayuda** podés leer el procedimiento aunque tu rol no permita ejecutarlo. Los botones respetan tus permisos y los módulos habilitados. Revisá el código y el nombre junto a **Obra de los enlaces**. Se usa la última obra visitada si seguís teniendo acceso. Si necesitás elegir otra y podés entrar a Proyectos, usá **Elegí una obra**.
- Las migas del encabezado permiten volver a pantallas existentes. Los nombres que solo agrupan páginas se muestran como texto. En pantallas angostas se prioriza la ubicación actual y, cuando hay espacio, el nivel anterior. Usá el menú lateral para el resto de la jerarquía.

#### Carga y recuperación de pantallas

- **Cargando contenido…** indica que se está abriendo la sección.
- **No encontramos esta página**: revisá la dirección o elegí **Ir al inicio**. Si falta una sección, pedile a un administrador que revise tus permisos.
- **No pudimos cargar esta página**: usá **Volver a cargar** para reintentar o **Ir al inicio** para continuar. En la consola SaaS, ese inicio es el de la consola. Si el problema continúa, comunicate con el administrador.
- Los selectores con búsqueda permiten abrir con flechas, buscar y elegir con teclado; **Escape** cierra el selector. En los diálogos, **Cerrar** y **Cancelar** permiten volver sin confirmar. Durante una confirmación aparece **Procesando…** y se bloquea otro envío; si falla, podés corregir y reintentar. Si aparece **No se pudo completar la acción. Volvé a intentar.**, la acción quedó disponible para otro intento.

<!-- capture:01 login-email-google -->
![Bloqer — Login (email + Google)](./guides/assets/screenshots/01-login-email-google.png)

*Login (email + Google).*

### 1.2 Menú de empresa (rutas reales)

| Ubicación | Pantallas y rutas |
|-----------|-------------------|
| Arriba | Inicio → `/dashboard` · Pendientes → `/pendientes` |
| Empresa | Proyectos → `/proyectos` · Directorio → `/directorio` · Inventario → `/inventario` · Reportes → `/reportes` |
| Gestión económica → Finanzas | Resumen → `/finanzas` · Transacciones → `/finanzas/transacciones` · Facturas y gastos → `/finanzas/facturas-proveedor` · Comprobantes de venta → `/finanzas/facturas` (cada fila abre su detalle) · Cuentas por cobrar → `/finanzas/cuentas-por-cobrar` · Cuentas por pagar → `/finanzas/cuentas-por-pagar` · Imputación de gastos generales → `/finanzas/gastos-generales` |
| Gestión económica → Tesorería | Resumen → `/tesoreria` · Cuentas → `/tesoreria/cuentas` · Flujo de caja → `/tesoreria/flujo-caja` · Conciliación → `/tesoreria/conciliacion` |
| Gestión económica → Contabilidad | Resumen → `/contabilidad` · Plan de cuentas → `/contabilidad/cuentas` · Asientos → `/contabilidad/asientos` · Cierres → `/contabilidad/cierres` · Reglas → `/contabilidad/reglas` |
| Al pie → Configuración | General → `/configuracion` · Equipo → `/configuracion/equipo` · Permisos → `/configuracion/permisos` · Políticas → `/configuracion/politicas` · Reportes programados → `/configuracion/reportes` · WhatsApp → `/configuracion/whatsapp` · Registro → `/configuracion/registro` |
| Menú de cuenta | Mi perfil → `/configuracion/perfil` · Preferencias de notificaciones → `/configuracion/notificaciones` |

En **Empresa → Reportes** también podés abrir **Reportes programados** si tenés acceso a programaciones. La campana del encabezado abre los avisos recibidos.

> En **Contabilidad**, la barra incluye **Plan de cuentas** y los libros **Libro diario**, **Sumas y saldos**, **Situación** y **Resultados** (§15.1).

> **Visibilidad (D-056):** las secciones **Finanzas**, **Tesorería** y **Contabilidad** del menú de empresa solo aparecen para roles de **company finance**: `OWNER`, `ADMIN`, `FINANCE`, `TREASURER` y `VIEWER` (lectura). Roles operativos (`PROJECT_MANAGER`, `PROCUREMENT`, `SALES`, `PROJECT_FINANCE`, etc.) trabajan finanzas desde el **proyecto**, no desde el hub corporativo.

> **Pendientes (bandeja personal / portero, D-087 + D-094):** `/pendientes` lista cosas que **vos** todavía tenés que cerrar, filtradas por tu rol y por los módulos activos. Incluye **aprobaciones** (OC en Pend. aprobación, partes de libro de obra, certificaciones) y el **follow-through de compras** en etapas: Cotizar → **Aprobación** → Confirmar → Recibir → Facturar (SC enviada; OC a aprobar; OC aprobada a confirmar al proveedor = Comprometido; OC confirmada a recibir; OC recibida con cantidades pendientes de facturar — o **Completar factura** si ya hay borrador). Los botones coinciden con la acción (`Cotizar` / `Elegir cotización` / `Aprobar` o **Aprobar y comprometer** si la política [D-107] aplica / `Confirmar al proveedor` / `Recibir` / `Registrar factura` o `Completar factura`). **Recibir** abre el formulario (`…/recepciones/nueva`). **Registrar factura** abre la OC con el panel de facturación destacado (`?siguiente=facturar`). **No** mezcla CxP ni “Listo para pagar” (eso va por la **campana**, §1.4). **No** es un listado único de la empresa: un OWNER ve más fuentes que un PM; Depósito ve recepciones; un VIEWER ve cero. El **globo rojo** en el ítem Pendientes del menú (y en mobile en la barra inferior) muestra ese recuento. En el menú de una obra, **Pendientes** (`/proyectos/[id]/pendientes`) y su globo cuentan solo esa obra. El globo se refresca al entrar y cada 30 s con la pestaña visible. No confundir con la **campana** (§1.4): esa es el historial de avisos; Pendientes es la cola de acciones.
>
> **Organizar y exportar Pendientes:** **Buscar pendientes** encuentra documentos, proveedores/descripciones, obras y solicitantes (sin distinguir tildes). **Solo vencidos** usa el indicador de vencimiento existente. **Agrupar por → Etapa / tipo u Obra** reúne las acciones con contadores y permite **Plegar / Expandir**. **Ordenar por** conserva el orden operativo o muestra los más antiguos/recientes dentro de cada grupo. **Vista compacta / Vista detallada** cambia la densidad; **Anterior / Siguiente** recorre 25 acciones por página. Al cambiar de obra o categoría se reinician los filtros locales.
>
> **Exportar vista** permite descargar **CSV / Excel / PDF** de todos los resultados filtrados, incluidas otras páginas y grupos plegados. **Exportar todos** ignora categoría, búsqueda y vencidos, conservando la obra o empresa seleccionada. Ambos revalidan tus permisos y consultan el estado actual al descargar; los contadores pueden cambiar si alguien resuelve una acción. El archivo incluye documento, obra, tipo/etapa, descripción/proveedor, estado, acción, solicitante, fecha de referencia, indicador de vencimiento y monto/moneda. CSV y Excel agregan la ruta interna; Excel y PDF identifican generación y contexto. El PDF incluye todas las filas. Por encima de 10.000 acciones, la bandeja muestra una selección identificada con una advertencia y conserva los filtros para acotar por obra o tipo; la búsqueda y los indicadores se limitan a esa selección. Las exportaciones que exceden el límite se rechazan; no se entrega un archivo parcial. **Monto del documento no es saldo a pagar**: una OC puede aparecer como dos acciones (recibir y facturar); no sumes filas duplicadas ni monedas distintas como deuda.
>
> Las **notificaciones** se abren desde la **campana del encabezado** (no tienen ítem propio en el menú lateral). Ver §1.4.
>
> La **Ayuda** (centro de procedimientos / FAQ, [D-090](./00-product/DECISION_LOG.md)) está fija en el **pie del menú lateral** (empresa y obra), en el ícono `?` del encabezado y en mobile bajo **Más**. Ruta: `/ayuda`.

### 1.3 Datos de la empresa

- **Ruta:** `/configuracion` (Configuración → **General**). OWNER/ADMIN pueden editar.
- **Nombre a mostrar**, **moneda base** y **zona horaria** (preferencias de visualización).
- **Logo de la empresa** (opcional, [D-071]): PNG/JPEG/WebP; preferible versión **horizontal**. Reemplaza el logo Bloqer en el menú lateral de la empresa/obra y aparece en encabezados PDF. Sin logo → Bloqer en UI y solo texto en PDF.
- **Zona horaria:** desplegable con ciudades + offset **GMT** (ej. `Buenos Aires (GMT-3)`). No hay que escribir el id IANA a mano. Argentina (Buenos Aires) es **GMT-3 todo el año** (sin horario de verano).
- Esa zona se usa en el **Registro de actividad** (tabla, detalle y exports CSV/PDF). En **reportes programados**, cada envío tiene su propia zona: la **próxima / última ejecución** se muestra en la zona del envío (no en UTC del servidor).
- Razón social / CUIT son de solo lectura acá (datos fiscales de la empresa principal).
- Los datos de contacto corresponden a tu empresa asignada; una membresía global usa la empresa principal de la organización. Podés borrar **Sitio web** o dejar la **Condición frente al IVA** sin especificar y guardar: el valor se elimina. No se elige otra empresa si tu asignación dejó de estar activa.
- La plataforma puede deshabilitar módulos para la organización. Los formularios de General y de Equipo respetan esa disponibilidad además de tus permisos; deshabilitar la administración del equipo no quita el acceso a tu perfil personal.
- **Políticas:** `/configuracion/politicas` (Configuración → **Políticas**): bloque **Acceso a proyectos** (todas las obras vs solo asignadas, [D-111]); umbral de aprobación OC, SC requerida, min/max cotizaciones, OC directa, auto-aprobación, emergencia, % desvíos; bloque **Atajos operativos** (Un paso: autorizar y comprometer [D-105]/[D-106]; Al aprobar, confirmar [D-107]; Al recibir, crear borrador de factura [D-108]; apagados por defecto); bloque **Notificaciones** ([D-114]/[D-070]/[D-097]: alertas de vencimiento, canal CxP campana vs campana+email, CC email flujo diario a Propietario/Administrador, digest matutino); y política excepcional de presupuestos aprobados (partidas + economía; apagada por defecto; solo OWNER/ADMIN).

<!-- capture:02 configuracion-zona-horaria -->
![Bloqer — Configuración + zona horaria](./guides/assets/screenshots/02-configuracion-zona-horaria.png)

*Configuración + zona horaria.*

### 1.3a Registro de actividad

- **Ruta:** Configuración → **Registro** → `/configuracion/registro` (OWNER/ADMIN con Auditoría habilitada).
- Lista quién hizo qué, sobre qué entidad y cuándo.
- **Fechas y horas** en la zona de la empresa (§1.3), no en UTC del servidor ni en la zona del navegador. El detalle al hacer click debe coincidir con la columna Fecha.
- Exports CSV/PDF usan la misma zona (el encabezado CSV indica la zona, ej. `Fecha (Buenos Aires (GMT-3))`).
- **Desde** y **Hasta** también usan esa zona. Lista, detalle y exportaciones respetan empresa y obra. Los históricos cuyo alcance no se puede comprobar requieren una sesión con alcance global (D-144).

### 1.4 Notificaciones (campana, inbox, alertas y emails) — D-054 / D-091 / D-094 / D-114

**Listo para pagar** aparece para quienes pueden registrar el pago en esa obra. Si perdés ese permiso o la asignación a la obra, el aviso deja de figurar en la campana y en **Notificaciones**. Si la empresa elige sólo avisos en la aplicación, los correos de pago que aún no se enviaron quedan sin enviar.

**Pago confirmado para Compras.** En la campana, tocá **Ver aviso completo** si no tenés acceso a la factura. En **Notificaciones** revisá la empresa, la obra o **Sin obra**, proveedor, fecha, importe pagado y moneda. El aviso identifica el comprobante, su total y los ítems facturados con cantidades, unidad cuando proviene de una OC e importe por renglón. Por ejemplo, si se pagaron $40 de una factura de $100, los renglones describen la factura completa. El pago no se divide entre esos ítems.

Si tenés acceso al comprobante, podés abrirlo desde el aviso. La cuenta y la referencia bancaria quedan en Tesorería. Los avisos anteriores pueden tener menos detalle. La copia por correo depende del canal de la empresa y de tus preferencias.

Las notificaciones in-app se abren desde la **campana del encabezado** (no tienen ítem propio en el menú lateral de módulos).

La campana distingue entre **Cargando notificaciones…**, **No hay notificaciones recientes** y un error de carga. Si falla, usá **Reintentar** o **Ver todas**. Si se corta la conexión al marcar un aviso como leído, Bloqer vuelve a comprobar su destino antes de abrirlo. Si cambian la sesión, los permisos o la empresa, se retiran los avisos anteriores. Actualizá la página y comprobá la empresa activa.

**Avisos de aprobación de OC:** la campana y el inbox muestran el **Estado actual** de la orden, separado del **Aviso recibido**. **Revisar aprobación** aparece si la OC sigue pendiente y hoy tenés permiso para aprobarla según la política de compras. Si ya fue aprobada, confirmada, recibida, cancelada o devuelta, el acceso cambia a **Ver orden de compra**, siempre que conserves permiso para consultarla. Leer o archivar el aviso no aprueba la OC; un aviso leído puede seguir requiriendo aprobación. El historial y el contador de no leídas mantienen su función habitual.

**Preferencias personales de email ([D-114]):** Menú de cuenta → **Preferencias de notificaciones** → `/configuracion/notificaciones`. Cada usuario elige categorías de correo (compras flujo / escalamientos, CxP, CxC, libro de obra, etc.) según su rol. La **campana no se apaga**. Por defecto Propietario/Administrador **no** reciben el flujo diario SC/OC por email (sí ven la campana); Compras y Jefe de obra sí. Pueden prenderlo. Auth/invitación siempre se envían. Desde el inbox `/notificaciones` hay un enlace **Configurar emails**.

Las preferencias de correo no apagan la campana. Si la plataforma deshabilita el módulo **Notificaciones** de toda la organización, campana e inbox no muestran avisos ni contadores y no admiten cambios de estado hasta habilitarlo. El historial se conserva. Al quitar el acceso a una obra, sus avisos anteriores también dejan de verse; recibir un aviso no concede acceso a esa obra.

**Políticas de notificaciones (empresa):** Configuración → **Políticas** → sección **Notificaciones** (`/configuracion/politicas#notificaciones`): alertas de vencimiento y canal CxP (campana vs campana+email, [D-070]/[D-097]); más **Email a dirección** (solo Propietario/Administrador): CC del flujo diario y digest matutino on/off + hora local ([D-114]).

**Digest diario:** un mail a Propietario/Administrador con Pendientes y alertas críticas sin leer que puede consultar. La revisión automática ocurre una vez al día a las 10:05 UTC (07:05 en Argentina). El resumen puede salir si en la zona de la organización es la hora elegida o hasta tres horas después, dentro del mismo día.

En **Políticas → Notificaciones**, **Hora mínima del resumen** ofrece las horas compatibles con la próxima revisión prevista en la zona de la organización. En Argentina la pasada de 07:05 admite horas de 04 a 07: esas horas habilitan el resumen para la misma revisión diaria, no programan envíos separados. La hora de llegada puede variar. Si ya estaba guardada una hora incompatible (por ejemplo, 09), se conserva con advertencia: elegí una opción compatible y pulsá **Guardar política de email** para corregirla. Podés cambiar otras preferencias sin modificar esa hora histórica. El servidor vuelve a validar al guardar; si cambió la fecha o zona horaria, recargá para ver las opciones vigentes. No se cambian frecuencias ni se contratan servicios adicionales [D-147].

**Reportes de la empresa ([D-098]):** Empresa → **Reportes** → `/reportes`. Las cards están agrupadas en **Financieros** (rentabilidad multi-obra, aging CxC/CxP, flujo de caja, GG por proyecto) y **Operativos** (portafolio, compras multi-obra, inventario). Los reportes de una obra siguen en Documentación y reportes → Reportes dentro del proyecto.

| Superficie | Ruta / comportamiento |
|------------|------------------------|
| **Campana** | Dropdown con las **últimas 5** no archivadas; badge solo si hay no leídas; pie **Ver todas** → `/notificaciones`. Polling cada **30 s** (pestaña visible); al abrir el dropdown se refresca. |
| **Inbox** | `/notificaciones` — filtros Todas / No leídas / Leídas / Archivadas; **Marcar todas como leídas**; enlace **Configurar emails** → `/configuracion/notificaciones` (OA también: Políticas de notificaciones). |
| **Notificaciones (email personal)** | `/configuracion/notificaciones` — toggles por categoría de correo ([D-114]). |
| **Políticas de notificaciones** | `/configuracion/politicas#notificaciones` — alertas empresa, canal CxP, Email a dirección. |
| **Alertas operativas** | `/notificaciones/alertas` — solo `OWNER`/`ADMIN`: AR vencida, AP vencida, stock negativo, certificaciones aprobadas con importe positivo sin factura, uploads pendientes, compras demoradas (SLA), OC entrega vencida, SC fecha requerida vencida, OC recibida sin factura + card **Última actividad**. Cron diario **12:00 UTC**, dedup 7 días por tipo/entidad/recipient. Cada alerta genera **campana**; el **email** respeta preferencias ([D-114]). Los emails se loguean como `OPERATIONAL_ALERT` y aparecen en `/notificaciones/emails?emailType=OPERATIONAL_ALERT`. |
| **Emails enviados** | `/notificaciones/emails` — historial (NOTIFICATION, OPERATIONAL_ALERT, NOTIFICATION_DIGEST, REPORT_*). |

**Quién las recibe**

- Destinatarios primarios y/o por permiso del evento, con **CC in-app siempre a OWNER/ADMIN** activos (salvo exclusiones del actor) — [D-054].
- **Email:** misma audiencia filtrada por preferencia/categoría ([D-114]). Escalamiento (SLA, umbral alto OC, D-097) llega por email a dirección por default.
- **Excepción anti-ruido:** `CERTIFICATION_APPROVED` llega al creador ∪ OWNER/ADMIN (no se difunde a todo quien tenga VER certificaciones); solo in-app.
- **Libro de obra ([D-091]):** al **enviar** un parte → campana a OWNER/ADMIN y a miembros del **Equipo de obra** que puedan aprobar (PM); email según preferencia `JOBSITE_LOG`. Al **devolver** o **aprobar** → autor del parte ∪ OWNER/ADMIN (campana); email según preferencia. Ver §8.1.
- **Compras ([D-094]):** SC enviada → campana a quien **aprueba** SC/OC. Email del flujo diario a Compras/Jefe de obra/Depósito según rol; no a Propietario/Administrador salvo opt-in o política CC. CxP **Listo para pagar** sigue solo en campana (no en el globo de Pendientes); email vía categoría AP + canal D-070.
- Cada usuario tiene su propia fila: marcar leída **no** afecta la copia de otro.
- Compras (SC/OC), CxP/CxC, libro de obra y reportes: el **asunto** lleva `[organización]` y el cuerpo identifica proyecto, contraparte y actor cuando aplica. Invitaciones al equipo muestran organización, quién invitó y roles. Útil si el mismo usuario es OWNER/ADMIN de más de un workspace.

> **Montos en notificaciones:** saldos y montos se muestran a **2 decimales** (D-053), igual que en el resto de la UI.

<!-- capture:04 campana-abierta -->
![Bloqer — Campana abierta](./guides/assets/screenshots/04-campana-abierta.png)

*Campana abierta.*

---

**Resumen diario sin confirmar:** en `/notificaciones/emails`, **Sin confirmar** indica que no se conoce el resultado del proveedor; después de 15 minutos requiere revisión. Ese resumen no se repite, tampoco mediante la ejecución manual; el día siguiente mantiene su programación. **Pendiente de registro** indica una aceptación ya conocida que se conciliará localmente sin reenviar. **Enviado** no confirma entrega ni lectura. Un rechazo comprobado puede reintentarse con los controles vigentes; no existe desbloqueo ni reenvío forzado para los casos inciertos.
## 2. Usuarios, roles y permisos (nivel empresa)

### 2.1 Alta de usuarios

- **Ruta:** `/configuracion/equipo` → **Invitar** (`/configuracion/equipo/invitar`).
- El sistema envía un email con un enlace a **`/invitaciones/aceptar`**. El asunto va como `[organización] Invitación a Bloqer` y el cuerpo indica quién invitó y los roles. El token de invitación **no queda visible en la URL** de la pantalla de aceptación (se guarda en cookie httpOnly al hacer clic en el enlace); no hay que copiar/pegar tokens a mano.
- Si el invitado **aún no tiene cuenta**, primero se registra / inicia sesión; al volver a aceptar, la cookie sigue vigente hasta que acepte o expire.
- Tras aceptar, queda como miembro con uno o más roles, anclado a la empresa del tenant cuando hay una sola razón social (no hay que elegirla).
- Gestión de cada miembro: `/configuracion/equipo/[membershipId]`. Al trabajar con una empresa activa, el equipo incluye sus miembros y los compartidos de la organización.
- No podés quitar el rol de Propietario ni desactivar al último propietario que pueda ingresar. Primero debe quedar otro propietario con cuenta y membresía activas. La protección también se aplica a cambios simultáneos.
- Dos solicitudes de invitación simultáneas al mismo email dejan una sola invitación pendiente por organización. Una invitación vencida no se puede aceptar ni cancelar como pendiente; queda **Vencida**. Cancelarla mientras se acepta produce un solo resultado válido.
- **Tenant suspendido:** no se puede aceptar una invitación a una empresa inactiva; el mensaje lo indica en pantalla.

<!-- capture:05 invitar-usuario -->
![Bloqer — Invitar usuario](./guides/assets/screenshots/05-invitar-usuario.png)

*Invitar usuario.*

<!-- capture:06 aceptar-invitacion -->
![Bloqer — Aceptar invitación](./guides/assets/screenshots/06-aceptar-invitacion.png)

*Aceptar invitación.*

#### 2.1.1 Corregir el correo de acceso o enviar un restablecimiento

Desde la consola de plataforma, abrí **Organizaciones → elegí la organización → Usuarios → Gestionar acceso** (`/platform/tenants/[tenantId]/users`). Con tu sesión vigente de superadministrador podés enviar los enlaces directamente, sin volver a identificarte. La cuenta destinataria debe estar activa y verificada, con membresía y organización activas.

1. Para corregir una dirección, completá **Nuevo correo de acceso** y elegí **Enviar verificación**. El correo debe estar disponible. La cuenta mantiene su dirección anterior mientras la solicitud esté pendiente.
2. La persona abre **Revisar cambio de correo** desde el buzón nuevo. En `/confirmar-cambio-email` ingresa con su correo anterior y contraseña actual, escribe la dirección nueva y elige **Confirmar cambio de correo**. Si hay otra sesión abierta, puede elegir **Cerrar sesión y cambiar de cuenta**. No necesita recibir mensajes en el buzón anterior. Si no puede iniciar sesión, este enlace por sí solo no permite recuperar la cuenta.
3. Bloqer cierra las sesiones y envía un aviso a ambas direcciones. La persona vuelve a ingresar con la dirección nueva y su contraseña habitual. Conserva el historial, los proyectos y los roles en todas las organizaciones. Para modificar roles usá **Configuración → Equipo**.
4. Para restablecer la contraseña, actualizá la lista, comprobá la dirección vigente en **Gestionar acceso** y elegí **Enviar enlace de restablecimiento**. La persona elige su contraseña en `/restablecer-contrasena` y recibe un aviso cuando la cambia. El administrador no ve el enlace ni la contraseña.

Los enlaces duran una hora y son de un solo uso. Esperá 90 segundos entre envíos del mismo tipo. Un reenvío reemplaza el enlace anterior. Restablecer la contraseña invalida una corrección pendiente. Si no reconocés un aviso de cambio, contactá de inmediato a la administración de tu organización. Las cuentas de superadministración quedan fuera del panel de acceso y las vinculadas a Google no permiten corregir el correo desde aquí.

Si el proveedor no confirma el envío, revisá el buzón antes de pedir otro enlace. El primero sigue siendo válido si llegó. Si Bloqer muestra **Verificar mi identidad para continuar** durante la confirmación, volvé a identificarte con la cuenta actual.

En **Registro de actividad** (`/platform/registro`) podés filtrar por **Cambio de correo solicitado**, **Cambio de correo confirmado** y **Restablecimiento de contraseña solicitado**. El registro de solicitud acredita que se generó el enlace. La recepción depende del proveedor y del buzón.

### 2.2 Roles disponibles (enum `UserRole`)

| Ámbito | Roles |
|--------|-------|
| Empresa | `OWNER`, `ADMIN`, `FINANCE`, `TREASURER`, `PROJECT_FINANCE`, `PROCUREMENT`, `WAREHOUSE`, `SALES`, `VIEWER` |
| Proyecto | `PROJECT_MANAGER`, `SITE_FOREMAN`, `PROJECT_VIEWER` |

- **Los roles son fijos** (no se crean roles personalizados). En Equipo se muestran como `PROJECT_MANAGER (Jefe de obra)`.
- Un usuario puede tener **varios roles**; sus permisos efectivos son la **unión** de todos.

### 2.3 Modelo de permisos

Cuando una persona tiene varios roles, al menos uno debe habilitar la operación en ese ámbito. Por ejemplo, combinar **Compras** con **Lector** permite trabajar en Compras y consultar Finanzas de empresa. Para registrar o anular un pago, pagar en el momento o dar un anticipo hace falta permiso de pago de empresa. Las cobranzas corporativas también requieren permiso de empresa. Quienes pueden cobrar en una obra mantienen ese permiso dentro de las obras habilitadas.

- Acciones jerárquicas: **VER < EDITAR < APROBAR** sobre cada módulo.
- **Ruta:** `/configuracion/permisos` muestra la matriz de permisos. **Es una vista de solo lectura** (informativa); no se editan asignaciones desde ahí. Un banner lo aclara y remite a **Equipo** para asignar roles. Los grupos de módulos empiezan **replegados**; abrí el que quieras consultar.
- En la obra podés registrar contratos de cliente y adendas firmadas (§6.4), tramitar consultas técnicas (§8.6) y documentar un cambio de alcance desde su consulta (§6.5). El módulo dedicado de impuestos sigue pendiente. Para conciliación bancaria y cierre de períodos, ver §4.2 y §15.3.
- La autorización se aplica **también en el backend** (servicios), no solo en la interfaz.

<!-- capture:07 matriz-de-permisos-solo-lectura -->
![Bloqer — Matriz de permisos (solo lectura)](./guides/assets/screenshots/07-matriz-de-permisos-solo-lectura.png)

*Matriz de permisos (solo lectura).*

### 2.4 Reglas especiales

- Cierre de período y transferencia de empresa (tenant) están restringidos a `OWNER`/`ADMIN`.
- La **rentabilidad bruta** de obra está disponible para `OWNER`, `ADMIN`, `FINANCE` y `PROJECT_MANAGER` dentro de su alcance de obra. El **margen neto** y los gastos generales imputados que lo componen se muestran a `OWNER` y `ADMIN`.

### 2.5 Company tools vs project tools (finanzas) — D-056

Bloqer separa herramientas de **empresa** y de **proyecto** (estilo Procore):

| Ámbito | Roles típicos | Qué ven |
|--------|---------------|---------|
| **Company finance** | `OWNER`, `ADMIN`, `FINANCE`, `TREASURER`, `VIEWER` | Menú Finanzas / Tesorería / Contabilidad de empresa; CxC/CxP/GG corporativos; saldos de caja |
| **Project finance / operación** | `PROJECT_MANAGER`, `PROCUREMENT`, `SALES`, `PROJECT_FINANCE`, etc. | Finanzas **dentro de la obra** (tablero, CxC/CxP de proyecto, facturas, compras); **sin** hub `/finanzas`, tesorería ni GL de empresa |

- **`FINANCE`** = controller: caja + AR/AP + contabilidad/impuestos (`APPROVE` GL).
- **`TREASURER`** = caja/bancos/cobros/pagos (`APPROVE` tesorería; `EDIT` AR/AP; `VIEW` contabilidad; sin `APPROVE` GL).
- **`PROJECT_FINANCE`** = contador de obra: AR/AP/gastos del **proyecto**; sin company hub ni tesorería/GL de empresa.

> **Error a evitar:** dar a un PM o a Compras un rol de company finance “para que vean más”: verán saldos y hub corporativo. Si solo necesitan la obra, usá roles de proyecto / `PROJECT_FINANCE`.

### 2.6 Acceso a obras (asignación de proyectos) — D-111

**Permisos ≠ acceso a obras.** Los roles definen *qué* puede hacer el usuario. El acceso a obras define *en qué proyectos* puede hacerlo.

Esto también aplica a consultar pagos de una CxP y a cancelar pagos o cobranzas: tener un rol financiero no reemplaza el acceso a la obra. Los pagos corporativos requieren permisos de finanzas de empresa; no quedan habilitados por `PROJECT_FINANCE`.

| Modo (Políticas) | Nombre en UI | Comportamiento |
|------------------|--------------|----------------|
| `TENANT_WIDE` | **Todos los proyectos** | Quien tenga permisos de proyectos ve todas las obras de la empresa. |
| `MEMBERSHIP_SCOPED` | **Solo proyectos asignados** | Solo ve las obras con `ProjectMembership`, salvo usuarios con acceso global (OWNER/ADMIN vía RBAC). |

**Dónde se gestiona**

1. **Asignaciones por usuario:** Configuración → **Equipo** → miembro → sección **Acceso a obras** (`/configuracion/equipo/[membershipId]`).
2. **Modo de la empresa:** Configuración → **Políticas** → **Acceso a proyectos** (`/configuracion/politicas#acceso-obras`).

**Preparación bajo «Todos los proyectos»**

- Podés marcar obras y **Guardar acceso a obras** sin cambiar el acceso real.
- Mensaje: las asignaciones entran en vigencia cuando la empresa active el acceso por obra.
- Sirve para preparar el cambio a «Solo proyectos asignados» sin lockouts.

**Activar «Solo proyectos asignados»**

1. Prepará memberships en Equipo.
2. Políticas → **Solo proyectos asignados** → el sistema muestra un **preview** (usuarios activos, con obras, acceso global, posibles lockouts).
3. Si hay usuarios con permisos de proyecto sin ninguna obra: aviso + lista + enlace **Revisar asignaciones**; hay que confirmar «revisé las asignaciones».
4. CTA: **Activar acceso por obras**. El backend **recalcula** el preview al confirmar (no confía en datos viejos del browser).
5. Solo un usuario con **acceso global** a obras puede activar el modo restringido (evita auto-lockout del admin).

**Volver a «Todos los proyectos»**

- También pide confirmación (amplía acceso).
- **No borra** las memberships: quedan preparadas si más adelante se vuelve a restringir.

**Acceso global**

- **Acceso global dentro de su empresa** evita la necesidad de asignaciones por obra; conserva el alcance de empresa. Las obras compartidas de la organización siguen visibles. El listado, las URLs directas, Field, Pendientes, la campana y Bloqer AI respetan ese mismo alcance.
- El editor muestra la intersección de las obras administrables por vos y las que puede usar el miembro. **Guardar acceso a obras** conserva las asignaciones de otras empresas y de obras canceladas que no aparecen en la lista.
- Deshabilitar **Proyectos** bloquea sus datos y operaciones directas. Un área habilitada de una obra, como CxP, puede seguir usando el encabezado del proyecto si tu rol y tu acceso a la obra lo permiten; el encabezado por sí solo no habilita los datos de otras áreas.

**No confundir con Equipo de obra**

- **Equipo de obra** (en la obra → Configuración) = roster de **avisos** del libro de obra.
- **Acceso a obras** (en Equipo de la empresa) = **ACL** de quién entra a cada proyecto.

---

## 3. Directorio (nivel empresa)

- **Ruta:** `/directorio` (alta en `/directorio/nuevo`; se puede preseleccionar rol con `?role=CLIENT` / `SUPPLIER` / `EMPLOYEE` / etc.).
- Un **contacto único** puede tener **uno o varios roles**. No dar de alta la misma persona dos veces.
- Se debe crear el **cliente** antes de crear el proyecto que lo referencia.

| Rol en pantalla | Para qué | Cómo se le paga |
|-----------------|----------|-----------------|
| **Cliente** | Mandante de la obra | No se le paga; se le cobra (CxC) |
| **Proveedor** | Quien nos factura o vende (incluye monotributista) | OC y/o factura de proveedor |
| **Subcontratista** | Paquete de ejecución en una obra | **Subcontrato** → certificar → factura → CxP. **No** es una OC |
| **Empleado** | Personal interno | Gasto **sin OC**: sueldo como costo o reintegro ([D-089]) |
| **Otro** | Residuo / no operativo | No entra en OC ni en el desplegable de gasto |

**Selectores de contacto.** En alta de obra, OC, cotizaciones, facturas de venta, subcontratos, transacciones y mano de obra del parte, el buscador lista **todos** los contactos activos del rol que corresponde (no recorta a 20). Cada opción muestra **razón social** y, si es distinta, el **nombre fantasía** entre paréntesis. Se filtra por cualquiera de los dos nombres (sin CUIT). El listado de `/directorio` sigue paginado y tiene su propia búsqueda.

**Buscar y mantener contactos.** El listado abre con contactos **Activos**. Elegí **Todos los estados** para incluir los archivados, o **Archivados** para encontrarlos y **Reactivar** desde su ficha. **Exportar página CSV** descarga únicamente la página que ves, con los filtros actuales y los roles en español. El listado permite buscar por nombres o identificación fiscal; un CUIT/CUIL completo se encuentra con o sin guiones o espacios.

**Encontrar datos sin cargar.** Marcá **Sin email** o **Sin teléfono** en `/directorio` para encontrar contactos con ese campo vacío. Podés combinarlos con rol, estado y búsqueda; marcar ambos muestra únicamente contactos sin los dos datos. Cambiar un filtro vuelve a la primera página y **Exportar página CSV** conserva esa selección. Con permiso de edición, **Editar** en la tabla o tarjeta abre `/directorio/[id]/editar`: completá el dato y usá **Guardar cambios**. Los filtros no modifican la ficha ni vuelven obligatorios esos campos; un dato cargado no acredita su validez ni consentimiento para WhatsApp.

**Datos fiscales y perfiles.** Si elegís CUIT o CUIL, ingresá sus 11 dígitos; se aceptan guiones y espacios y se guarda sin separadores. Un número repetido dentro de la organización se rechaza, incluso si el contacto histórico lo tenía formateado. Los identificadores extranjeros conservan su formato. Desde la ficha, **+ Asignar rol**, **Quitar rol** y **Editar perfil** administran los roles del contacto y sus datos; esos roles describen la relación comercial y no son permisos de usuarios. Al editar el perfil podés vaciar notas, CBU/CVU, especialidad o límite de crédito para quitar ese dato; el límite admite cero y valores positivos. **Guardando...** evita otro envío; ante un error, corregí lo indicado y volvé a guardar.

**Acceso a Directorio.** La organización debe tener el módulo habilitado. Crear, editar, archivar, reactivar y administrar perfiles requiere permiso de edición de Directorio; con lectura podés consultar las fichas sin esas acciones. Archivar conserva las referencias históricas y lo retira de los selectores nuevos.

Para cambiar roles o perfiles de un contacto archivado, primero usá **Reactivar**. No se puede quitar **Cliente** si una obra en borrador, activa o en pausa todavía lo usa: reasigná el cliente de esa obra antes. Si solo quedan obras completadas o canceladas, podés quitar el rol y sus referencias y perfil comercial se conservan como historial.

**Convención Argentina**

- Relación de dependencia / reintegro → rol **Empleado**. No hace falta marcar **Proveedor** solo para pagarle.
- Monotributista que emite factura, aunque “parezca empleado” → rol **Proveedor** (y **Empleado** si también es de la casa).
- Quien vende materiales **y** ejecuta un paquete → **Proveedor** + **Subcontratista**.

<!-- capture:08 directorio-contacto-con-roles -->
![Bloqer — Directorio / contacto con roles](./guides/assets/screenshots/08-directorio-contacto-con-roles.png)

*Directorio / contacto con roles.*

---

## 4. Tesorería (nivel empresa)

Configurar tesorería **antes** de operar cobranzas y pagos.

### 4.0 Pantallas (subnav)

| Etiqueta | Ruta | Para qué |
|----------|------|----------|
| Resumen | `/tesoreria` | Saldos por cuenta y moneda, posición de caja y atajos |
| Cuentas | `/tesoreria/cuentas` · `/nueva` · `/[id]` | Alta de banco/caja/billetera; **extracto** (ledger con saldo corrido) en el detalle; CTAs **Transferir entre cuentas** e historial |
| Flujo de caja | `/tesoreria/flujo-caja` | Ingresos y egresos por período |
| **Conciliación** | `/tesoreria/conciliacion` | Emparejar extracto bancario vs movimientos del sistema (§4.2) |

Rutas auxiliares (sin ítem de menú; se llegan desde Cuentas):

| Ruta | Para qué |
|------|----------|
| `/tesoreria/transferencias` | Historial de transferencias internas (par origen/destino) |
| `/tesoreria/transferencias/nueva` | Alta de transferencia entre cuentas propias (`?fromAccountId=` prellena origen) |
| `/tesoreria/movimientos` | **Redirect** legacy → detalle de cuenta (si hay `accountId`) o listado de Cuentas |

- **Extracto = detalle de cuenta:** abrí **Tesorería → Cuentas → [cuenta]**. Ahí ves el ledger (Confirmado / Conciliado), export CSV/PDF y atajos a transferir / conciliar / ajuste manual. Columnas compactas: **Clase** (badge), estado, factura interna (`FP-#####` / `FAC-#####`) y descripción. Tipo y origen quedan en el **detalle** al clic en la descripción (también importe, proyecto, contraparte).
- **Transferencia ≠ pago:** **Transferir entre cuentas** mueve plata entre **cuentas propias** (banco ↔ caja ↔ otro banco). Un **pago a un proveedor** (aunque el método diga «Transferencia», [D-074]) se registra en Finanzas → **Transacciones** / CxP — no es una transferencia interna.
- **Fechas de transferencia:** completá **Fecha contable** y **Fecha valor**. La primera define el período contable. La segunda indica la acreditación y se usa al conciliar. En el extracto elegí el criterio de fecha para filtros y saldo corrido. Si un movimiento histórico no tiene fecha valor, el sistema indica que usa la fecha contable como referencia ([D-137]).
- **Apertura de cuenta:** un saldo inicial positivo o negativo queda en el extracto. Requiere un período abierto. Si es en moneda extranjera, ingresá la cotización de apertura. Un saldo inicial de cero no genera movimiento ([D-136]).
- **Cerrar cuenta:** en el detalle, con permiso de edición y saldo cero, elegí **Cerrar cuenta**. El cierre es definitivo. La cuenta queda **Cerrada** y podés consultar su extracto histórico.
- **Movimientos operativos:** se generan **automáticamente** al cobrar (`INFLOW`) y pagar (`OUTFLOW`); se pueden **anular** con traza (nunca se borran), salvo que estén **conciliados** (hay que desemparejar antes).
- **Transacciones vs extracto:** Finanzas → **Transacciones** es la caja operativa con **terceros** (sin transferencias internas, [D-048]) más el alta (**Registrar transacción**). Tesorería → **Cuentas → detalle** es el extracto por cuenta (incluye internas, saldo corrido, asiento, conciliación).
- En cobranzas y pagos podés indicar **método de liquidación** (Efectivo, Transferencia, Cheque, Tarjeta, Otro) y referencia opcional ([D-074]). Eso **no** crea un `InternalTransfer`.
- **Fondos insuficientes:** un **pago** no puede dejar la cuenta en saldo negativo (igual que transferencias). El sistema muestra el disponible y bloquea.

<!-- capture:09 tesoreria-con-subnav-incl-conciliacion -->
![Bloqer — Tesorería con subnav (incl. Conciliación)](./guides/assets/screenshots/09-tesoreria-con-subnav-incl-conciliacion.png)

*Tesorería con subnav (incl. Conciliación).*

<!-- capture:10 ledger-de-movimientos-con-estado -->
![Bloqer — Ledger de movimientos con Estado](./guides/assets/screenshots/10-ledger-de-movimientos-con-estado.png)

*Ledger de movimientos con Estado.*

> **Terminología correcta:** tipos de movimiento = `INFLOW` (ingreso), `OUTFLOW` (egreso), `TRANSFER_IN`, `TRANSFER_OUT`, `ADJUSTMENT` (ajuste). Estados de movimiento relevantes: **Confirmado** (`CONFIRMED`) y **Conciliado** (`RECONCILED`). Un movimiento conciliado **no** se anula ni se edita hasta desemparejarlo.

> **Tipo de cambio en Tesorería ([D-134]).** Cada cobro, pago o transferencia opera en una sola moneda. Para saldos iniciales, ingresos, ajustes y transferencias en moneda extranjera, ingresá **Tipo de cambio · ARS por 1 [moneda]** al registrar el movimiento. El saldo de la cuenta sigue en su moneda. El equivalente de la operación queda guardado para la posición en pesos. Si falta una cotización histórica, consultá los saldos por moneda y el aviso de total en pesos incompleto.

---

### 4.1 Montos y decimales (regla de trabajo diaria) — D-053

Para operadores: **no hace falta pensar en “escalas de base de datos”**. En pantalla y al cargar montos de dinero:

| Qué | Cómo se ve / se carga |
|-----|------------------------|
| **Dinero** (totales, saldos, pagos, cobros, caja) | Siempre **2 decimales** con miles (ej. `1.234,56` o `$ 1.200.000,00`). Redondeo comercial half-up. |
| **Tipo de cambio** | Hasta **6** decimales. |
| **Cantidades y precios unitarios** | En pantalla **2 decimales** con miles (ej. `1,00` / `1.200.000,00`). |
| **%** (IVA, descuento comercial) | En pantalla **2 decimales** (ej. `0,00` o `10,50`). |

- En SC, cotizaciones, OC y líneas de facturas/gastos, los campos de cantidad, precio unitario y descuento habilitados a 4 decimales muestran esa precisión al entrar a editar. Fuera del campo se muestran 2. Guardar sin cambiar el valor conserva su precisión; no copies el precio redondeado de una tabla para reemplazarlo.
- Al editar cotizaciones, OC o facturas en borrador, cambiar solo notas/descripción conserva los importes de las líneas identificadas. Cambiar cantidad, precio, IVA o descuento recalcula. Al cargar un precio con IVA incluido y sin descuento se respeta el total ingresado; no vuelvas a agregarle IVA. Los importes de comprobantes ya emitidos o pagados no se corrigen automáticamente ([D-117](./00-product/DECISION_LOG.md)).

- En **cualquier** formulario de dinero, cantidad, precio unitario o %, usá coma decimal y punto de miles (`1.200.000,00`). Enteros (días, cotizaciones, personas) se cargan sin decimales.
- Si un campo muestra **Ingresá un número válido**, corregí la edición antes de continuar. El campo conserva lo que escribiste para que puedas revisarlo. En cobros y pagos podés recuperar el importe con **Cobrar saldo total** o **Pagar saldo total**.
- Al **pagar o cobrar el total**, usá el saldo que muestra el sistema (o el default del formulario). El servidor aplica el saldo almacenado; no reescribás a mano un redondeo distinto.
- Si la cuenta no tiene fondos suficientes para el pago, la operación **se rechaza** con el disponible.

---

### 4.2 Procedimiento — Conciliación bancaria ([D-075] · [D-076] · [D-079] · [D-080])

Cuadrá el extracto del banco (o archivo CSV/OFX) con los movimientos que Bloqer ya tiene en la cuenta.

**Quién:** roles con permiso de conciliación (típicamente `FINANCE`, `TREASURER`, `OWNER`, `ADMIN`). Sin permiso de edición verás el listado / detalle en solo lectura.

**Estados de la sesión**

| Estado UI | Técnico | Significado |
|-----------|---------|-------------|
| Borrador | `DRAFT` | Sesión creada; aún no se empezó a emparejar en serio |
| En progreso | `IN_PROGRESS` | Se cargan líneas y se emparejan |
| Cerrada | `CLOSED` | Conciliación cerrada; matches congelados (reabrir con motivo) |
| Anulada | `CANCELLED` | Sesión descartada |

#### Pasos

1. Ir a **Tesorería → Conciliación** (`/tesoreria/conciliacion`).
2. **Nueva conciliación** (`/tesoreria/conciliacion/nueva`): elegir **cuenta**, rango de fechas y **saldos inicial/final del extracto**.
3. Abrir la sesión (`/tesoreria/conciliacion/[id]`). Si está en borrador, **Iniciar** (pasa a En progreso).
4. Cargar el extracto de una de estas formas:
   - **Importar CSV de extracto** (columnas típicas: fecha, descripción, monto, dirección CREDIT/DEBIT, referencia).
   - **Importar OFX / QFX** (archivo del home banking). Si declara una moneda distinta de la cuenta, elegí el extracto de esa cuenta y moneda. También podés importar archivos sin moneda declarada. Si una transferencia `XFER` llega sin `+` o `-` explícito, corregí esa fila o cargala manualmente con su dirección ([D-138]).
   - Agregar **líneas manuales** una a una.
5. En **Extracto**, elegí **Pendientes** o **Todas**. Podés buscar por descripción o referencia y recorrer páginas de diez líneas. Elegí una línea para ver movimientos del mismo importe y dirección en esa cuenta, moneda y período. En celular o tablet se abre el panel de coincidencias con la línea elegida a la vista.
   - En **Buscar movimiento**, escribí parte de la descripción o de la referencia registrada con el pago o la cobranza. El contador indica cuántas coincidencias hay en total.
   - Seleccioná un movimiento y revisá fecha e importe en **Par a confirmar**. Si están cargadas, cotejá **Referencia del extracto** y **Referencia del movimiento**. El banco puede usar un código distinto del que anotó Tesorería. Pulsá **Emparejar seleccionados** para confirmar ese par.
   - En **Todas** podés recuperar una línea conciliada por cualquiera de las dos referencias, incluso después del cierre. **Desconciliar** libera el movimiento para una nueva revisión. Los filtros se conservan y los pendientes se actualizan. Cambiar de línea, búsqueda o página descarta la selección correspondiente.
6. Si hay una línea de extracto sin movimiento en Bloqer: **Crear movimiento** desde la línea (ajuste operativo + empareje). En una cuenta extranjera se pide el tipo de cambio de la operación. Emparejar un movimiento que ya existe conserva su cotización.
7. Revisá **Saldo de libros al cierre** y **Diferencia banco − sistema**. Se calculan por fecha valor y se usa la fecha contable cuando falta. **Cerrar conciliación** comprueba que el extracto cuadra con los saldos declarados y que se emparejaron las líneas y los movimientos del período.
8. Si hace falta corregir después del cierre: **Reabrir sesión** (motivo obligatorio, queda auditado) → vuelve a En progreso; los matches se conservan.
9. Export CSV del listado: desde la pantalla de conciliación / reporte asociado.

> **Errores frecuentes**
> - Intentar **cancelar un pago o cobranza** cuyo movimiento está **Conciliado** → el sistema lo bloquea: primero desemparejá en la sesión abierta (o reabrí).
> - Dos sesiones abiertas a la vez sobre la misma cuenta → el sistema lo impide (una sesión abierta por cuenta).
> - Cerrar el mes contable (§15.3) **antes** de terminar la conciliación del mes → no podrás crear/anular movimientos de esas fechas hasta reabrir el período.

<!-- capture:11 listado-de-conciliaciones -->
![Bloqer — Listado de conciliaciones](./guides/assets/screenshots/11-listado-de-conciliaciones.png)

*Listado de conciliaciones.*

<!-- capture:12 nueva-conciliacion-alta -->
![Bloqer — Nueva conciliación (alta)](./guides/assets/screenshots/12-nueva-conciliacion-alta.png)

*Nueva conciliación (alta).*

<!-- capture:13 workspace-de-empareje-dos-columnas -->
![Bloqer — Workspace de empareje (dos columnas)](./guides/assets/screenshots/13-workspace-de-empareje-dos-columnas.png)

*Workspace de empareje (dos columnas).*

<!-- capture:14 importar-csv-ofx -->
![Bloqer — Importar CSV / OFX](./guides/assets/screenshots/14-importar-csv-ofx.png)

*Importar CSV / OFX.*

<!-- capture:15 cerrar-conciliacion -->
![Bloqer — Cerrar conciliación](./guides/assets/screenshots/15-cerrar-conciliacion.png)

*Cerrar conciliación.*

---

### 4.3 Procedimiento — Ajuste manual de cuenta

Para diferencias de caja/banco que no vienen de un cobro/pago (cargos bancarios, redondeos, correcciones operativas):

1. **Tesorería → Cuentas** → abrir la cuenta activa.
2. Pulsar **Ajuste manual** (`/tesoreria/cuentas/[accountId]/ajuste`).
3. Completar fecha, monto (2 decimales), sentido (ingreso/egreso de ajuste) y **motivo**.
4. **Registrar ajuste** → genera un movimiento `ADJUSTMENT` **Confirmado** (impacta saldo).

> El ajuste queda sujeto a **período abierto** (§15.3) y puede emparejarse luego en conciliación si aparece en el extracto.

<!-- capture:16 ajuste-manual-de-cuenta -->
![Bloqer — Ajuste manual de cuenta](./guides/assets/screenshots/16-ajuste-manual-de-cuenta.png)

*Ajuste manual de cuenta.*

<!-- capture:17 detalle-de-cuenta-con-cta-ajuste-manual -->
![Bloqer — Detalle de cuenta con CTA Ajuste manual](./guides/assets/screenshots/17-detalle-de-cuenta-con-cta-ajuste-manual.png)

*Detalle de cuenta con CTA Ajuste manual.*

---

## 5. Crear y operar un proyecto (nivel proyecto)

### Cambio de obra y tareas frecuentes

- **¿Cómo cambio de obra?** Elegí **Cambiar de obra** y abrí la siguiente desde **Proyectos**. En el teléfono también podés usar **Más → General → Proyectos**.
- **¿Dónde respondo una consulta?** En **Seguimiento técnico → Consultas técnicas**, abrí la ficha y elegí **Registrar respuesta**.
- **¿Dónde registro el consumo?** Abrí **Inventario y consumos → Consumos**. En campo también podés usar **Registrar → Registrar consumo**.

Desde **Empresa → Proyectos** (`/proyectos`) ves las obras que podés consultar en tu empresa, según tu rol y la política de asignación. Si no ves ninguna o te falta una, revisá los filtros del listado y consultá tu asignación con quien administra la empresa. Con una sola obra también la elegís en el listado. Con varias, identificá la que necesitás por su nombre o su código.

La vista inicial es **Tarjetas**. Toda la tarjeta abre la obra. En **Tabla**, usá **Ver**, el código o el nombre. En su **Resumen** comprobá el nombre y el código antes de registrar datos. Para trabajar en otra, elegí **Cambiar de obra** y volvé a seleccionarla. El alta de **Nuevo proyecto** sigue en el menú de empresa.

Buscá por nombre, código o ciudad. Al ordenar la tabla por **Estado**, se usan los nombres que ves en pantalla. Si el navegador bloquea el guardado de preferencias, podés seguir alternando entre **Tarjetas** y **Tabla** durante la sesión.

**Exportar página CSV** descarga solo los proyectos de la página actual, respetando los filtros. Para exportar otra página, abrila primero.

### 5.1 Procedimiento — Alta de proyecto

**Nuevo proyecto** y **Crear proyecto** aparecen solo si tenés permiso de edición de proyectos, también cuando el listado está vacío. Sin ese permiso, la dirección de alta vuelve al listado; con el módulo deshabilitado, vuelve a Inicio.

**Prerrequisitos**

1. Debe existir al menos un contacto activo con rol **Cliente** activo. Si podés crear obras, el selector te permite elegirlo por razón social o nombre de fantasía aunque no puedas abrir Directorio. Si falta, pedile el alta a quien administra el Directorio.
2. Permiso para crear proyectos (`EDIT` / alta en módulo Proyectos).

**Pasos**

1. En el menú lateral, elegí **Empresa → Proyectos** → `/proyectos` → **Nuevo proyecto** (o ir a `/proyectos/nuevo`).
2. Completar el formulario:
   - **Código \*** (ej. `PRY-2026-001`)
   - **Tipo \***: **Privado** (`PRIVATE`) o **Público** (`PUBLIC`)
     - Público: techo estricto **100%** en certificaciones.
     - Privado: también bloquea superar 100% acumulado de cantidad o físico; una nota no habilita excedentes (D-119).
   - **Nombre \***
   - **Cliente \*** (buscador de contactos Cliente: razón social o nombre fantasía)
   - Ubicación / país (default AR) y fechas contractuales si aplica (metadata; **no** reemplazan al cronograma)
   - Si informás inicio y fin previsto, el fin debe ser igual o posterior al inicio. Una fecha inválida muestra un error en el campo.
3. Pulsar **Crear proyecto**. El proyecto queda asociado a la empresa del tenant (si hay una sola razón social); no hay selector de empresa en el alta.
4. El sistema abre el **Resumen** de la obra (`/proyectos/[id]`). El estado inicial es `DRAFT`.
   Si la empresa usa **Solo proyectos asignados**, el creador recibe acceso únicamente a esa obra nueva cuando sus roles lo requieren. Conserva sus permisos actuales; la creación no le da acceso a otras obras ni cambia el equipo de avisos.
5. En el resumen / acciones de ciclo de vida, pulsar **Activar**, revisar el diálogo **Activar obra** y pulsar **Confirmar** → estado `ACTIVE`. Sin activar, la operación diaria queda limitada.

**Estados posteriores**

| Acción UI | Estado |
|-----------|--------|
| Pausar | `ON_HOLD` |
| Reanudar | `ACTIVE` desde una obra en pausa |
| Completar | `COMPLETED` |
| Cancelar | `CANCELLED` (no destructiva: conserva datos) |

**Editar y corregir datos.** En **Configuración de obra** podés vaciar fechas opcionales para quitarlas. Se valida el intervalo completo aunque cambies una sola fecha. Un código ya usado por otro proyecto de la organización se rechaza. Si el cliente histórico quedó inactivo, podés conservarlo al editar otros datos; para un alta o cambio de cliente necesitás uno activo. El tipo queda fijo cuando hay un presupuesto aprobado o cerrado. Una modificación simultánea pide recargar y reintentar para evitar pisar cambios.

**Confirmaciones de estado.** **Confirmar** muestra **Procesando…** y bloquea otro envío. Si falla, el diálogo conserva el intento para corregir o reintentar. Al cancelar una obra activa o en pausa, se verifica que no tenga documentos operativos abiertos y se exige un motivo; si la consulta falla, usá **Reintentar**. Solo OWNER/ADMIN pueden cancelar una obra en curso o usar **Reactivar proyecto** sobre una cancelada. La reactivación muestra el estado destino y exige motivo: restaura el estado previo guardado; en históricos sin ese dato vuelve a pausa si hubo actividad o fecha de inicio, y a borrador si no la hubo. Completar registra el fin real y rechaza un inicio posterior a ese fin.

<!-- capture:18 alta-de-proyecto -->
![Bloqer — Alta de proyecto](./guides/assets/screenshots/18-alta-de-proyecto.png)

*Alta de proyecto.*

### 5.2 Menú del proyecto (rutas reales)

Las rutas de la tabla parten de `/proyectos/[id]`, donde `[id]` identifica la obra abierta. Elegí un área en el lateral. Cuando tenés varias vistas habilitadas, la barra sobre el contenido permite cambiar de pantalla dentro de la misma obra.

| Ubicación en el lateral | Área | Vistas y rutas dentro de la obra |
|-------------------------|------|----------------------------------|
| Arriba | Resumen · Pendientes | Resumen de la obra → `/proyectos/[id]` · Pendientes de esta obra → `/proyectos/[id]/pendientes` |
| Planificación | Presupuesto y costos | Presupuesto → `/presupuestos` · EDT y costos → `/control-costos` |
| Planificación | Cronograma | `/cronograma` |
| Ejecución de obra | Libro de obra | `/libro-obra` |
| Ejecución de obra | Seguimiento técnico | Observaciones → `/observaciones` · Consultas técnicas → `/consultas-tecnicas` · Órdenes de cambio → `/ordenes-cambio` |
| Ejecución de obra | Recursos de obra | Materiales → `/materiales` · Mano de obra → `/mano-obra` · Equipos → `/equipos` |
| Abastecimiento | Compras | Tablero de compras → `/compras` · Solicitudes de compra → `/solicitudes-compra` · Órdenes de compra → `/ordenes-compra` · Recepciones → `/recepciones` |
| Abastecimiento | Subcontratos | `/subcontratos` |
| Abastecimiento | Inventario y consumos | Inventario → `/inventario` · Consumos → `/consumos` |
| Contratos y finanzas | Contratos y certificaciones | Contratos → `/contratos` · Certificaciones de cliente → `/certificaciones` |
| Contratos y finanzas | Finanzas de obra → Panorama | Tablero de finanzas → `/finanzas` · Flujo de caja → `/flujo-caja` |
| Contratos y finanzas | Finanzas de obra → Clientes | Facturas emitidas → `/facturas` · Cuentas por cobrar → `/cuentas-por-cobrar` · Cobranzas → `/cobranzas` |
| Contratos y finanzas | Finanzas de obra → Proveedores | Facturas de proveedor → `/facturas-proveedor` · Cuentas por pagar → `/cuentas-por-pagar` · Pagos → `/pagos` |
| Documentación y reportes | Documentos · Reportes | Documentos → `/documentos` · Reportes → `/reportes` |
| Al pie | Configuración de obra | `/editar` (datos del proyecto y **Equipo de obra**). Requiere edición y se oculta en obras completadas o canceladas. |

El **Resumen** muestra el nombre del cliente. Podés abrir su ficha si tenés acceso al Directorio. Los accesos a **Flujo de caja** y **Control de costos** dependen del permiso de consulta y de los módulos habilitados.

En **Finanzas de obra**, elegí primero **Panorama**, **Clientes** o **Proveedores** y después la vista que necesitás. Si solo tenés un destino autorizado en una barra, entrás a él directamente. Los enlaces recibidos desde un aviso o una ficha abren la pantalla correspondiente de esa obra con tus permisos habituales.

Si tenés acceso a **Compras** y el **Tablero de compras** está deshabilitado, la sección abre la primera vista que podés consultar, como **Solicitudes de compra** u **Órdenes de compra**. **Reportes** reúne las tarjetas disponibles en esa obra. Con Cuentas por cobrar o Cuentas por pagar habilitadas podés consultar su antigüedad de saldos aun con Presupuestos desactivado.

**EDT** significa Estructura de Desglose de Trabajo. **Comprometido** corresponde al importe de una orden de compra confirmada o de un subcontrato activo.

---

## 6. Presupuesto, EDT y APU (nivel proyecto)

> En código y modelo de datos la estructura sigue siendo **WBS** (`WbsNode`); en pantalla y en esta guía se dice **EDT**.

**Ruta base:** Presupuesto y costos → **Presupuesto** → `/proyectos/[id]/presupuestos`

Para crear o editar necesitás permiso de edición de presupuestos y acceso a la obra. La planificación se permite en obras **Borrador** o **Activo**; una obra pausada, finalizada o cancelada queda de consulta. Los usuarios de lectura pueden consultar historial y exportaciones; las acciones del ciclo de vida aparecen según sus permisos y el estado actual.

### 6.0 Procedimiento — Crear presupuesto

1. En el listado, **Nuevo presupuesto** → `/presupuestos/nuevo`.
2. Completar:
   - **Nombre del presupuesto \***
   - **Moneda** (default ARS)
   - **Parámetros económicos:** Gastos generales (%) · Costo financiero (%) · Utilidad (%) · Impuestos (%)
   - Opcional: precarga / **Importar EDT** en el mismo alta (sección de preload del formulario)
3. Guardar. Queda en `DRAFT` y abre el detalle `/presupuestos/[budgetId]`.

Si usás precarga, esperá a que termine de leerse el archivo antes de crear. **Quitar archivo** elimina esa precarga del formulario. Si el presupuesto se crea pero falla la importación, la pantalla informa que ya existe: **Reintentar importación EDT** usa ese mismo presupuesto y **Abrir presupuesto creado** permite continuar en su detalle. No vuelvas a darlo de alta para resolver ese error.

### 6.1 Estructura — capítulo vs partida vs insumo (D-057)

| Concepto | Tipo | Qué lleva | Para qué sirve |
|----------|------|-----------|----------------|
| **Capítulo** | `GROUP` | Solo rollup de totales (sin unidad/cantidad operativa) | Organizar el cómputo |
| **Partida certificable** | `ITEM` hoja | Unidad, cantidad, **APU** (`CostItem`) | Certificar, comprar e imputar costos |
| **Insumo** | Línea APU (`CostAnalysisLine`) | MAT / LAB / EQP / SUB / OTHER bajo la partida | Composición del costo; **nunca** hijo en el árbol EDT |

- **Anti-patrón:** hierros, mallas o cuadrillas como hijos EDT (`4.1.1`) bajo una partida medible. Los insumos van en el **APU de la partida** (`4.1`).
- Subdividir un `ITEM` convierte al padre en `GROUP`: sirve para partir **alcance de obra**, no para desglosar BOM.

### 6.1a Procedimiento — Cargar la EDT

**Opción A — Importar**

1. En el detalle del presupuesto (`DRAFT`), **Importar EDT**.
2. Diálogo **Importar estructura EDT**: subir Excel/CSV (columna A = numeración, B = nombre; multi-rubro si el archivo trae prefijos).
3. Confirmar **Importar**.

La importación de estructura crea partidas sin cómputo económico: completá unidad, cantidad mayor a cero y APU antes de aprobar. Reemplazar una EDT se bloquea si sus nodos o insumos ya están vinculados a documentos operativos; el mensaje conserva la estructura existente. La numeración manual respeta la jerarquía y el código del padre; al cambiar el código de un capítulo, sus descendientes se renumeran juntos.

**Opción B — Manual**

1. Agregar capítulos (`GROUP`) e ítems hoja (`ITEM`) desde el árbol (acciones del nodo: p. ej. **Agregar ítem**).
2. En cada partida hoja: unidad + cantidad + guardar (**Guardar** en el panel del ítem).
3. Código único por presupuesto.

![Bloqer — Cargar EDT y APU](./guides/assets/laminas/mapa-cargar-edt-apu.png)

*Cargar EDT (Excel o a mano), reordenar y completar el APU.*

### 6.1b Procedimiento — Completar el APU de una partida

1. En la tabla EDT, abrir la partida hoja (panel / click) → sección **Análisis de precio unitario (APU)** o modal **APU — Análisis de precio unitario**.
2. El modal muestra **solo costo** (D-058): no edita PU ni total de venta (eso va en la tabla EDT, base **Venta**).
3. Por categoría (Materiales / Mano de obra / Equipos / Subcontratos), agregar líneas con:
   - Descripción, unidad, cantidad/coeficiente, precio
   - Modo de carga: **Por unidad** o **Total partida** (default al agregar: Total partida — “necesito 500 un a $X”; Bloqer calcula el aporte unitario y guarda necesidad para Materiales)
   - **Importes sin compra:** unidad **Global** (`gl`) + cant. 1 (o N) + precio = monto; **no** genera necesidad en el tablero Materiales
4. **Guardar cambios**.
5. En la EDT, expandir la partida (chevron) para ver filas de detalle de solo lectura (`APU·MAT`, etc.) (D-059). Click en una fila detalle → reabre el APU de la **partida**. Esas filas **no** se certifican ni se compran: siempre contra la partida hoja.

Antes de guardar, pulsá **Agregar** para incorporar el insumo que estás cargando. Si quedó una línea en edición, el aviso **Agregá la línea APU que estás cargando antes de guardar los cambios** conserva el formulario. Durante el envío se bloquean los campos y el cierre del diálogo; un rechazo permite corregir y reintentar. Para quitar un insumo ya usado por compras o facturas necesitás conservar ese vínculo histórico; el sistema bloquea su eliminación.

Si existen **Líneas legacy (Otros), incluidas en el costo directo**, el modal conserva y muestra sus importes. No hay una pestaña nueva de alta de Otros ni una quinta columna en el desglose EDT.

Podés abrir una partida o capítulo con el botón de su nombre usando el teclado. Abrir un APU histórico conserva sus aportes; si una edición cambia el cálculo que quedará al guardar, aparece **Vista previa al guardar: aportes del APU recalculados a 2 decimales.** La vista previa usa el mismo cálculo que el servidor y no modifica la base por abrir el diálogo.

En **Configuración de márgenes**, el desglose de cálculo usa los mismos redondeos por unidad y partida que el servidor. **Guardar configuración** aplica esos parámetros y actualiza el precio de venta del presupuesto, el listado y las vistas de costos que lo consumen. La vista previa distingue **TOTAL DE VENTA (calc.)** de **Total venta en presupuesto** hasta guardar.

### 6.1c Vista EDT (toolbar) — D-058 · D-059 · D-060

- **KPIs de cabecera:** Costo directo total · Precio de venta total · Margen.
- **Toolbar:**
  - Base **Costo** | **Venta**
  - Escala **Compacto** | **Desglose** (desglose por categoría solo en Costo)
  - Toggle **Unitario** (agrega columnas `/u`; los totales siempre se muestran)
  - Toggle **Incidencia** `%` (peso de la fila sobre TOTAL GENERAL)
- **Exports** CSV/XLSX/PDF: solo filas EDT (sin filas APU); respetan el modo activo.

<!-- capture:20 edt-con-insumos-expandibles -->
![Bloqer — EDT con insumos expandibles](./guides/assets/screenshots/20-edt-con-insumos-expandibles.png)

*EDT con insumos expandibles.*

### 6.2 Procedimiento — Aprobar el presupuesto

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> IN_REVIEW: Enviar a revisión
  IN_REVIEW --> RETURNED_FOR_CHANGES: Devolver
  RETURNED_FOR_CHANGES --> IN_REVIEW: Reenviar
  IN_REVIEW --> APPROVED: Aprobar
  APPROVED --> CLOSED: Cerrar
  DRAFT --> CANCELLED
```

1. Con la EDT y APU listos en `DRAFT`, pulsar **Enviar a revisión** → `IN_REVIEW` (economía bloqueada).
2. Un aprobador revisa y pulsa **Aprobar presupuesto** → `APPROVED` (economía congelada).
3. Opcional: **Cerrar** → `CLOSED` (base contractual de presentación).
4. Si hacen falta correcciones en revisión: devolver → `RETURNED_FOR_CHANGES` → editar → reenviar.

| Estado | Qué permite |
|--------|-------------|
| `DRAFT` | Editar estructura EDT, APU y precios |
| `IN_REVIEW` | Solo revisión; economía bloqueada |
| `RETURNED_FOR_CHANGES` | Correcciones y reenvío |
| `APPROVED` | Congelado por defecto; habilita certificaciones, Materiales y baseline de EDT y costos |
| `CLOSED` | Base contractual |
| `CANCELLED` | Anulado |

> **Hito:** con `APPROVED` o `CLOSED` se habilitan certificaciones al cliente, tablero Materiales (líneas MAT) y baseline de control de costos.  
> Hay **un** presupuesto **Principal** `APPROVED` (sin padre). Las **adendas** son presupuestos hijos y también se pueden aprobar sin cerrar el principal.

**Excepción (OWNER/ADMIN):** si hace falta corregir un `APPROVED` (agregar partidas, APU, costos o venta), Configuración → **Políticas** → Presupuestos: habilitar el interruptor de la organización **y** el de la obra. Quien tenga permiso de editar presupuestos puede cambiar todo el presupuesto. Al terminar: **Congelar** en la obra (o deshabilitar el interruptor de la organización). Un `CLOSED` no entra: ahí se usa adenda.

**Cancelar presupuesto** está disponible con permiso de edición desde **Borrador**, **En revisión** o **Con observaciones** (D-121). Conserva el registro como cancelado; no elimina documentos. En **Aprobado** y **Cerrado** esa acción no está disponible.

**Datos del presupuesto**, al final del detalle, muestra el nombre y las notas internas. **Guardar datos** permite corregirlos según permiso y estado. En **Cerrado** se conserva el nombre contractual y solo se guardan notas; las obras bloqueadas y los usuarios de lectura ven esos datos sin edición.

<!-- capture:21 presupuesto-aprobado-edt -->
![Bloqer — Presupuesto aprobado / EDT](./guides/assets/screenshots/21-presupuesto-aprobado-edt.png)

*Presupuesto aprobado / EDT.*

### 6.3 Crear una adenda o fase del presupuesto

- Para presupuestar trabajo adicional, abrí el presupuesto aprobado o cerrado y elegí **Crear adenda / fase**. El nuevo presupuesto queda vinculado al principal. Cargá la EDT de la nueva fase.
- Al crear la adenda se **prellenan** los % económicos (GG, financiero, utilidad, IVA) y la moneda del presupuesto padre; son editables.
- El rótulo `v{n}` en UI es numeración de presentación, no versionado contractual.
- En el listado y en el detalle, el presupuesto sin padre se rotula **Principal** y el hijo **Adenda**.
- La adenda se aprueba con el principal todavía **Aprobado**. No hace falta cerrarlo. Un segundo presupuesto sin padre sigue bloqueado mientras el principal esté `APPROVED`.
- En el **Resumen** de la obra (`/proyectos/[id]`), el KPI **Presupuesto (venta)** es la suma del precio de venta de todos los presupuestos `APPROVED` y `CLOSED` de la misma moneda (principal + adendas). La fila **Presupuesto** (costo/venta, partida, capítulo, categoría) usa la misma base. Si hay más de una moneda, el monto dice **Multimoneda** y esa fila no mezcla cifras. Un borrador no entra hasta que se aprueba. En el inicio de la empresa, el monto de cada obra usa la misma suma; si las fases no comparten moneda, ese monto no se muestra. EDT y costos, cronograma, materiales, mano de obra, equipos, gastos generales y rentabilidad abren por defecto el **principal**. El filtro muestra `nombre · Principal|Adenda (estado)` para cambiar de fase.
- Si el trabajo cambia las condiciones pactadas con el cliente, registrá también la adenda contractual (§6.4).

### 6.4 Registrar el contrato de cliente y su primera adenda

1. Abrí **Contratos y certificaciones → Contratos** en la obra y elegí **Nuevo contrato**. Comprobá el **Cliente de la obra**, que viene de la ficha del proyecto. Completá **Moneda**, **Monto original**, **Fecha de inicio** y **Fecha de fin original**. Elegí **Guardar borrador**. Un Administrador o Propietario adjunta el PDF original firmado y elige **Activar contrato**.
2. Desde el contrato activo, el jefe abre **Preparar adenda**. Completá **Motivo de la adenda** y **Vigencia pactada**. En **Variación del monto**, ingresá una diferencia positiva para aumentar el monto o negativa para reducirlo. Si cambia el plazo, indicá la **Nueva fecha de fin**. Podés cambiar solo el monto, solo el plazo o ambos.
3. Elegí **Enviar a revisión**. Un Administrador o Propietario que no haya creado la adenda ni editado sus condiciones coteja el cambio y elige **Aprobar adenda**. Puede devolverla con observaciones para que el autor corrija y la vuelva a enviar. Después de aprobar, las condiciones vigentes siguen siendo las anteriores.
4. Cuando ambas partes hayan firmado, Administración o el Propietario adjunta el PDF de **esa adenda** y elige **Registrar firma**. Abrí el contrato para comparar los valores originales, los vigentes y el historial. Si la vigencia pactada es futura, el monto y el fin cambian al llegar esa fecha.
5. Para reconocer el alcance adicional en el presupuesto de la obra, seguí el procedimiento de §6.3. La aprobación de ese presupuesto tiene su propio historial.
6. Cuando la obra usa una planilla contractual, antes de firmar una reducción comprobá los certificados emitidos y aprobados. El sistema bloquea una reducción por debajo de lo certificado. Si cambia el monto, publicá la nueva planilla completa en **Certificaciones de cliente** según §11.1.

### 6.5 Tramitar una orden de cambio desde una consulta técnica

1. El jefe abre una consulta enviada, respondida o cerrada en **Seguimiento técnico → Consultas técnicas** y elige **Preparar orden de cambio**. En una obra compartida por varias empresas, empezá desde esa ficha para usar la empresa de la consulta. Si entrás por **Nueva orden de cambio** y hay asuntos repetidos, cotejá la referencia con **Revisar consulta** antes de guardar. La consulta de origen queda vinculada a la orden.
2. Describí el motivo. En **Impacto del cambio**, elegí **Interno de obra** o **Contractual · requiere adenda**. Para un cambio contractual necesitás acceso a Contratos y un contrato de cliente vigente. Si el contrato de un borrador dejó de estar disponible, elegí uno vigente. Para un cambio interno también podés elegir **Sin contrato vinculado**.
3. En **Partidas y estimación**, seleccioná las partidas e ingresá la variación de cantidad con su signo y el costo unitario estimado. Elegí **Guardar borrador**. En la ficha revisá la cantidad resultante y el costo estimado antes de elegir **Enviar a aprobación**.
4. Desde **Seguimiento técnico → Órdenes de cambio → Pendientes de aprobación**, un Administrador o Propietario distinto de quienes prepararon el contenido revisa las partidas y elige **Aprobar orden** o **Rechazar orden**. El motivo del rechazo queda en el historial y el jefe puede corregir la orden. **Volver a órdenes de cambio** conserva la bandeja desde la que abriste la ficha.
5. Si es un cambio interno aprobado, elegí **Registrar aplicación** para cerrar el trámite. Para un cambio contractual, abrí **Preparar adenda** desde la orden e ingresá la diferencia de precio acordada con el cliente o la nueva fecha de fin. La estimación de costo queda en la orden. Podés volver desde **Orden de cambio de origen** y consultar **Adendas vinculadas**. La firma y vigencia se tramitan según §6.4, y el presupuesto adicional según §6.3.

---

## 7. Planificación: Cronograma (nivel proyecto)

**Ruta:** Planificación → **Cronograma** → `/proyectos/[id]/cronograma`

### 7.0 Procedimiento — Armar el cronograma

El cronograma es independiente del presupuesto (D-039): podés crear tareas e hitos sin una base aprobada ni vínculo EDT. En ese caso se muestra **Sin presupuesto base**, se conservan las vistas temporales y no se presentan comparaciones económicas. Importar y vincular EDT requiere un presupuesto autorizado y el módulo Presupuestos habilitado. Una obra pausada, completada o anulada se consulta sin modificar su planificación; las obras borrador/activas admiten edición según permisos.

1. Abrir Cronograma. Vista por defecto: **Gantt** (`?view=gantt`). El eje de tiempo abre en **hoy** (no en el medio del rango); **Ir a hoy** vuelve a esa fecha. También: Calendario, Kanban, Tabla. Calendario muestra hasta tres ítems por celda; **+N más** indica otros ítems de ese día. Para revisar el listado completo, usá Tabla.
2. (Recomendado) **Importar desde presupuesto** → diálogo **Importar EDT al cronograma** → elegir presupuesto aprobado → **Importar**. Así las tareas nacen alineadas a la EDT.
   La base y las tareas se guardan juntas: si falla la importación, se conserva la planificación anterior. Repetir la misma importación incorpora solamente nodos que todavía no estén vinculados, sin duplicar tareas.
3. Completar fechas en ítems **hoja** (no en contenedores: sus fechas se derivan; usar **Recalcular contenedores** en el Gantt si hace falta). En Gantt: arrastrar/redimensionar barras y **hitos**.
4. Crear ítems adicionales con **+ Tarea / hito** (`TASK` o `MILESTONE`). En **Ubicación**: *Colocar bajo* (capítulo o raíz) e *Insertar después de* (hermano). Si vinculás una partida EDT que ya tiene una tarea hoja, el sistema propone poner el ítem **justo debajo** (hermano, no hijo). El vínculo EDT **no** mueve la fila.
5. Reordenar: el botón **⋮** de cada fila en Gantt, Tabla o detalle (Subir / Bajar / Sangrar / Disminuir sangría). Si sangrás bajo una hoja con fechas, esa hoja pasa a contenedor (fechas derivadas); el sistema pide confirmación.
6. Dependencias: solo **Finish‑to‑Start (FS)** en la pestaña **Dependencias** del detalle (o botón **FS** en el Gantt). Violaciones = advertencias al guardar fechas, no bloqueos. Las flechas del Gantt son de solo lectura.
7. En cada tarea crítica: vincular nodos EDT (uno **primario**) desde el detalle — sin vínculo aparece el chip **Sin EDT** (no hay sync Real ni métricas de costo/cert). Los **hitos** no reciben % Real del libro aunque tengan EDT ([D-103]); se completan a mano o al **confirmar una recepción** de la misma EDT ([D-104]).
8. Filtrá por **Tipo** (Todos / Tareas / Hitos), **Estado** y **Solo atrasados**. **Leyenda de avances** está en esa misma barra. Los hitos se ven con color fijo (diamante) en el Gantt; las barras de tarea **atrasadas** también se pintan en rojo. En el sidebar del Gantt, **▾** colapsa capítulos (estado local del navegador); **Sin EDT** va junto al nombre; a la derecha quedan alineados días, **⋮** y **FS**.
9. Con EDT vinculada: chips **Entrega OC** (primera fecha prometida de las OC abiertas) y **Última recepción**; aviso ámbar si la prometida es posterior al inicio de una tarea hermana con la misma EDT (D-104). En **Abastecimiento** del detalle ves cada OC/renglón con unidad, cantidad pedida, recibida y pendiente, fecha prevista y **Abrir OC**. Las cantidades no se suman entre unidades distintas. La última recepción puede ser parcial y no acredita abastecimiento completo. Los datos disponibles respetan tu acceso a Compras.
10. Revisar si aparece aviso de **baselineBudgetMismatch** (presupuesto base del cronograma ≠ el aprobado actual).
11. Las tareas **anuladas** están ocultas por defecto en las cuatro vistas; filtrá estado **Anulado** para verlas.
12. **Exportar:** en escritorio, botón **Exportar** abre un diálogo. Elegí **Tabla**, **Gantt** o **Ambos**, y un lapso opcional (**Desde** / **Hasta**, o atajos Todo / Este mes / Este trimestre / Este año). El archivo respeta también los filtros de la pantalla (tipo, estado, solo atrasados y presupuesto). Sin fechas, el Gantt usa el rango de los ítems filtrados; con lapso, entran ítems que se solapan con ese período **y sus capítulos padre**. El PDF es apaisado y se parte en hojas según el contenido elegido: tabla de **fechas**, tabla de **avance/costos**, y/o Gantt (eje de tiempo a lo ancho + filas a lo largo). Cada hoja lleva empresa y obra. El Excel trae hoja **Tabla** (fechas `dd/mm/aaaa` reales) y/o hoja **Gantt** con celdas pintadas del mismo color que las barras.

![Bloqer — Armar el cronograma](./guides/assets/laminas/mapa-armar-cronograma.png)

*Importar EDT, fechas, dependencias FS, hitos y reordenar.*

**Abastecimiento en celular y exportación:** las tarjetas y el detalle Field muestran las fechas y la advertencia de entrega; el detalle expone las cantidades autorizadas por renglón. **Exportar** también está disponible en celular: abre el cronograma completo y sus propios filtros de exportación; no hereda los filtros rápidos de las tarjetas. Al elegir **Tabla** o **Ambos**, PDF y Excel incorporan **Abastecimiento** con tarea, EDT, OC/renglón, unidad, cantidades y fechas del alcance exportado. Una misma línea vinculada a varias tareas se identifica por tarea; no representa compras adicionales ni debe sumarse de nuevo.

Si tu permiso alcanza a solicitudes pero no a órdenes, conservás las fechas disponibles y se informa que el detalle de cantidades no está disponible. No se muestran descripciones ni enlaces de OC restringidas. Si hay fuentes con relaciones o empresas incompatibles, no aportan fechas/cantidades y se informa **Información parcial**; esto no equivale a confirmar que no quedan cantidades pendientes.

**Límite técnico de exportación Gantt:** el rango efectivo admite hasta **120 meses calendario**, contando inicio y fin, también cuando se deriva de las tareas. Si lo supera, acotá Desde/Hasta o elegí **Tabla** sola. El límite evita archivos Gantt desmesurados; no recorta las fechas ni los ítems guardados.

**Estados de ítem (en pantalla):** Planificado · En curso · Bloqueado · Completado · Anulado. Al aprobar un parte (o cargar **Avance real %** en una hoja) que deja la tarea en **100 %**, el estado pasa a **Completado** aunque antes estuviera Planificado — así no figura como atrasada. El botón **Completar** del Kanban/detalle en tareas sigue siendo En curso → Completado; en hitos también Planificado → Completado ([D-104]).

**Kanban:** solo transiciones permitidas (ej. Planificado → En curso / Bloqueado; En curso → Completado / Bloqueado; hitos también Planificado → Completado — [D-104]). Soltar en Planificado o Anulado, o un salto inválido, muestra un mensaje y no cambia el estado. Para anular, usar el detalle de la tarea.

Elegí el nombre de la tarea para abrir el detalle. Si podés modificar su estado, usá **Mover** para arrastrarla. Con teclado, Espacio inicia el movimiento, las flechas cambian la posición, Espacio confirma y Escape lo cancela. Con permiso de solo lectura podés abrir el detalle.

**Montos** en sidebar/tabla/detalle (comprometido, presupuesto, certificado): moneda del presupuesto base del cronograma.

Al guardar, Bloqer vuelve a comprobar el estado actual de la obra y del ítem. Si otra persona cambió el documento, se informa el conflicto y se conserva lo ingresado para revisar y reintentar. Mientras se guarda no se duplica el envío ni se descarta el formulario. Fechas inválidas o invertidas se informan sin abandonar la pantalla; ante filtros incompatibles podés **Restablecer filtros**. El avance explícito de **0 %** en un parte aprobado también actualiza el Real de la tarea vinculada; los hitos conservan el circuito de recepción/manual.

Si las métricas económicas opcionales no pueden calcularse por una inconsistencia documental, aparece un aviso y los montos quedan **—**: las tareas, sus fechas y las vistas temporales siguen disponibles. Una base de otra empresa no se sustituye silenciosamente por un presupuesto distinto. El Real persistido de una WBS compartida se acumula por obra/WBS; no cambia según la empresa del usuario que apruebe el último parte.

<!-- capture:22 cronograma-gantt -->
![Bloqer — Cronograma Gantt](./guides/assets/screenshots/22-cronograma-gantt.png)

*Cronograma Gantt.*

### 7.1 Cuatro dimensiones de avance (no confundir)

En detalle de tarea / tabla / Gantt aparecen como **Real / plan t. / cant. / cert.** Pasá el mouse por el valor (o por el encabezado en la tabla) para ver qué significa cada uno. El detalle de la tarea abre con **Nombre**, **Planificación** y **EDT enlazado**; el avance y el presupuesto van debajo.

| Dimensión | Fuente | Quién la mueve |
|-----------|--------|----------------|
| **Real** | `ScheduleItem.progressPct` | Libro de obra **aprobado** en **tareas** con EDT primaria; en **hitos** ajuste manual del PM o **confirmación de recepción** de la misma EDT ([D-103]/[D-104]) |
| **Plan (tiempo)** | Fechas vs. hoy | Automático |
| **Cantidades** | Cantidades físicas vs. presupuesto | Libro de obra |
| **Certificado** | Certificaciones emitidas | Módulo Certificaciones (solo lectura en cronograma) |

En el Gantt: relleno oscuro de la barra = **Real**; franja/borde ámbar = **Cert.** Comprometido (compras / OC confirmadas) se ve en sidebar, tabla y bloque «Presupuesto vs real» del detalle cuando hay EDT vinculado.

---

## 8. Ejecución: Libro de obra, avances y consumos (nivel proyecto)

### 8.1 Procedimiento — Parte diario (libro de obra)

**Ruta:** Ejecución de obra → **Libro de obra** → `/proyectos/[id]/libro-obra`

**Cotejar un borrador con el jefe de obra.** El capataz revisa el relato, confirma la fecha y completa una fila por tarea en **Avance de obra**, con partida, descripción y cantidad. **Crear parte** lo guarda como **Borrador**. Desde **Libro de obra** de la misma obra, el jefe pone la fecha de ejecución en **Desde** y **Hasta**, elige **Borrador** en **Estado** y pulsa **Aplicar**. Abre el parte por su título y coteja la fecha de cabecera y los renglones de **Avance de obra**. Puede hacerlo antes del envío a revisión.

**Equipo de obra (avisos):** en **Configuración de obra** (`/editar`), al final, card **Equipo de obra**. Ahí se asignan usuarios con cuenta y membresía activas de la organización (etiqueta PM / Capataz / Otro). Eso **no** cambia permisos de acceso: solo define quién recibe campana + email cuando hay un parte pendiente. Pueden editar el roster quienes tienen permiso de **editar proyectos**, con el módulo habilitado y acceso a esa obra (OWNER, ADMIN y PM según el alcance vigente; no el capataz). En el **Resumen**, si no hay PM activo, aparece un aviso con enlace a Configuración. Sin PM activo, esos avisos van solo a OWNER/ADMIN. Un miembro del roster cuya cuenta o membresía está inactiva se muestra como **membresía inactiva** y no cuenta como supervisor. Si falla Agregar o Quitar, se muestra el error y podés reintentar. `/pendientes` muestra los partes que podés aprobar dentro de las obras accesibles por tu empresa y asignación (D-111).

1. **Nuevo parte** en una obra activa con permiso de edición. Elegí una fecha válida que no sea futura. Debajo del selector se lee la fecha con el mes escrito. Ingresá alguna descripción, por ejemplo clima, cuadrilla o tareas. En **Notas generales** podés usar **viñetas**, **numeración** y **negrita** ([D-101]). En **mano de obra**, el contacto se busca por razón social o nombre fantasía. Si editás un borrador, guardar o cancelar vuelve a su detalle.
2. Cargar **avance por partida EDT**: cada fila necesita **partida** y **cantidad** (el % del día y la cantidad sugerida se precargan al elegir partida). Si después editás el **% del día** o la **cantidad**, el otro campo se recalcula con el presupuesto de la partida (así el % del libro y el **% avance libro** de EDT coinciden). Si falta partida o cantidad, el parte **no se guarda** y se muestra el error. El **% avance libro** en EDT y costos suma el **% del día** de partes **APPROVED** (un parte enviado todavía no mueve esa columna). Si la partida nunca registró % en un parte aprobado, se usa cantidad/presupuesto. La vista *Financiero* no muestra %: usá *Cantidades* o *% Avance*.
3. Guardá el borrador y adjuntá las fotos en **Adjuntos**. Desde ahí podés **Ver**, **Descargar** y, con permiso, **Archivar** con confirmación. Los adjuntos operativos se conservan como respaldo y aparecen en Documentos según el acceso a la obra y la empresa del parte. En fotos **jpeg/png/webp**, el nombre, **Ver** o la miniatura abren el visor con las demás fotos del listado. Los PDF se abren en una pestaña nueva o desde el detalle.
4. **Enviar a revisión** → `SUBMITTED`. El PM y otros supervisores del **Equipo de obra** y OWNER/ADMIN con acceso reciben campana y email según sus preferencias.
5. El supervisor abre el parte desde campana, **Pendientes** o el listado. **Aprobar parte** cierra la edición del contenido. **Devolver con observaciones** lo vuelve a borrador y avisa al autor con el motivo. **Anular parte** está disponible para borradores con permiso en una obra activa.
6. **Exportar PDF** del parte: incluye tablas + **fotos jpeg/png/webp embebidas** (si hay adjuntos en R2). HEIC u otros tipos quedan listados sin embeber.
7. **Envío programado (empresa).** En Configuración → Reportes programados, elegí **Libro de obra — parte del día** y seleccioná obras activas autorizadas. Cada destinatario con membresía activa recibe los partes enviados o aprobados de ese día que puede consultar. El día se toma de la zona del envío. Si no hay partes autorizados, se omite la entrega.

```mermaid
flowchart LR
  N["Nuevo parte (DRAFT)"] --> S["Enviar a revisión (SUBMITTED)"]
  S --> A["Aprobar parte (APPROVED)"]
  S --> R["Devolver"]
  A --> SYNC["Actualiza % Real del cronograma"]
  A --> STK["Consumo de inventario (si aplica)"]
```

**Dictar en el formulario.** Al abrir **Nuevo parte** podés completar todos los campos de inmediato. Cuando el dictado está habilitado, arriba del encabezado aparecen **Grabar relato** y **Transcribir audio**. Grabá hasta 60 segundos y elegí **Detener grabación** para escuchar el audio. **Transcribir audio** lo envía al proveedor de IA y agrega el texto al final de **Notas generales**, donde podés corregirlo. Lo escrito y su formato se conservan. Cada audio se agrega una vez. Si supera el espacio disponible, podés acortar la transcripción antes de agregarla.

**Elegir audio o foto** admite WebM/MP4/WAV y JPEG/PNG/WebP de hasta 3 MiB. **Leer foto** propone campos desde anotaciones legibles. También podés elegir **Preparar propuesta** a partir de tus notas. Revisá la sugerencia y elegí **Usar propuesta** para completar el encabezado. Conservás los campos ingresados a mano y las filas de avance, cuadrillas, materiales e incidencias. **Agregar foto original a los adjuntos** incorpora la foto cuando vos lo decidís. Si falla su carga después de crear el parte, podés reintentarla desde el mismo borrador.

**Cancelar preparación** interrumpe la grabación o el procesamiento. Si el micrófono se interrumpe se conserva el audio anterior o, en una primera toma, el audio parcial disponible. Transcribir y preparar propuestas requieren conexión. **Crear parte** guarda el borrador.

El parte que abriste en una ventana de escritorio sigue abierto si girás la tablet o cambiás el ancho. Al elegir **Crear parte**, los campos quedan bloqueados mientras se confirma el guardado. Si se corta la conexión antes de conocer el resultado, elegí **Reintentar guardado** en esa misma pantalla. Bloqer recupera el borrador o lo crea una sola vez con los datos que enviaste. Si el servidor indica un dato para corregir, el formulario vuelve a quedar editable.

**Si perdés la señal**, podés seguir escribiendo en el formulario que ya tenés abierto. La pestaña conserva el relato revisado o los datos del formulario, incluida la fecha y las filas de avance, mano de obra, materiales e incidencias. Si recargás todavía sin señal, la vista de consulta muestra la fecha, el título, las notas y las tareas disponibles. Al reconectar, elegí **Recuperar borrador**, revisá los datos y pulsá **Crear parte** o **Guardar cambios**. Si se interrumpió la confirmación de un alta, **Reintentar guardado** retoma el mismo envío, incluso después de recargar. Los archivos que todavía no subiste se vuelven a seleccionar.

**Si el jefe o el capataz ya guardó otra edición**, elegí **Revisar versión en la obra**. Al recuperar el parte verás lo guardado en la obra junto a la copia de la pestaña. Marcá sólo los campos que querés recuperar. Cada listado, por ejemplo **Avance de obra**, se elige completo. Pulsá **Continuar con los campos elegidos**, revisá el resultado y guardá. Los campos sin marcar conservan lo que ya guardó la otra persona.

La copia corresponde a tu cuenta, empresa y obra en esa pestaña. Guardá los cambios que necesites antes de cerrar la pestaña o salir de la cuenta.

### 8.2 Efectos al aprobar el parte

- Actualiza el **% Real** de tareas con partida EDT primaria enlazada.
- Materiales del parte con producto + depósito pueden generar **consumo de inventario**.
- La disponibilidad mostrada en el formulario es orientativa. El saldo se vuelve a consultar al guardar, enviar y aprobar. El consumo se registra solo al aprobar.
- Si Inventario está deshabilitado, un parte con producto y depósito vinculados se conserva para revisar. Para continuar, habilitá Inventario o quitá los vínculos de stock del borrador y conservá la descripción.
- La cantidad del material del parte usa la unidad de su producto; el parte no tiene una unidad independiente. Vincular el producto fija su unidad desde ese uso, incluso en borrador (D-130). Al aprobar se revalida el producto antes de consumir; no se convierte ni se usa la unidad de la partida como equivalencia.
- Los productos, depósitos y subcontratos del parte respetan la empresa del documento y el acceso a la obra; los contactos mantienen el directorio compartido del tenant. Productos y depósitos aparecen únicamente con Inventario habilitado y permiso de consulta; para consumir se ofrecen depósitos generales o de esa misma obra, dentro del alcance autorizado.
- **Imputación EDT del consumo (D-055).** Elegí **Partida EDT del material** para definir a qué partida corresponde. Si cargaste avance en una sola partida, podés usar **Usar la única partida de avance**. Al enviar, el parte avisa si un material vinculado queda sin imputación porque hay varias partidas de avance o todavía no cargaste ninguna.

### 8.3 Procedimiento — Consumos de stock (manual)

**Ruta:** Inventario y consumos → **Consumos** → `/proyectos/[id]/consumos`

1. **Registrar consumo** (abre diálogo; también `?create=1`). La ruta `/consumos/nuevo` redirige al diálogo.
2. Completar: **Producto** · **Depósito** · cantidad · fecha · **Partida EDT (opcional)** · notas.
3. **Registrar consumo**.
4. Atajos: desde Inventario del proyecto o desde Materiales → enlace **Consumos**.

### 8.4 Procedimiento — Documentos de obra

Para usar **Agregar documento** necesitás permiso de edición de Proyectos, una obra activa o en borrador y almacenamiento configurado. Si aparece **Almacenamiento de archivos no configurado**, conservá el original hasta que puedas subirlo. En ese caso se ocultan los atajos de carga en **Inicio** y **Registrar**. Podés seguir consultando la biblioteca con tus permisos habituales.

**Consultar un pliego por su contenido.** Quien puede editar el archivo abre el detalle de la versión y elige **Incluir en la búsqueda**. Cuando aparece la cantidad de páginas, entrá en **Documentos → Buscar en documentos**, escribí tu pregunta y elegí **Buscar pasajes**. Dentro de una obra, **Preguntale a Bloqer → Consultar documentos de esta obra** lleva al mismo buscador.

Cada pasaje indica el archivo, la fecha de la versión y la página física, contando la carátula. Abrí la cita y elegí **Abrir página en el PDF original** para cotejarla. Para consultar una revisión anterior incluida, marcá **Incluir versiones archivadas**. Cada revisión requiere su propia inclusión. **Retirar de la búsqueda** quita sus páginas y desactiva sus citas. La biblioteca conserva el original. La obra, empresa y entidad vinculada determinan quién puede consultar cada fuente.

El PDF debe tener texto seleccionable. Si está protegido o contiene solo imágenes, quien edita la documentación puede subir una versión que se pueda leer e incluirla.

**Índice de entrega:** desde **Documentos → Índice de entrega** (`/proyectos/[id]/documentos/indice-entrega`) consultá los archivos autorizados de la obra. Filtrá por nombre/descripción, categoría y **Activos / Archivados / Activos y archivados**. La vista muestra 25 archivos por página, el autor, la fecha/hora de registro y las revisiones anterior/siguiente que podés consultar. **Abrir archivo** lleva al detalle; **Descargar original** está disponible cuando hay una carga confirmada registrada.

Si no hay resultados, cambiá la búsqueda o usá **Limpiar filtros**. Vuelve a la primera página de **Activos**, sin búsqueda ni categoría.

**Exportar** descarga **CSV, Excel o PDF** de todas las páginas del filtro, con identificación de obra y trazabilidad de documentos/revisiones. Las fechas del archivo exportado están en UTC. El límite es 10.000 archivos: al superarlo, acotá la búsqueda o categoría; nunca se entrega una lista recortada. **Original registrado** no acredita una comprobación actual de bytes: usá **Historial → Verificar archivo guardado** para esa comprobación. El índice no incluye los originales ni certifica cierre contractual, garantías o entrega completa al cliente.

**Historial del archivo:** en las acciones del documento o adjunto, usá el icono **Historial**. Muestra los movimientos registrados, del más reciente al más antiguo, con responsable, fecha y hora: registro, inicio de carga, carga registrada/confirmada, archivo, restauración y cambio de carpeta. **Ver anteriores** consulta la siguiente página; **Reintentar** vuelve a solicitar la página si falló la conexión. El historial también está disponible para cargas incompletas y registros antiguos sin original, siempre que tengas acceso al documento. Puede estar vacío si no existen eventos históricos; no se reconstruyen movimientos que nunca se registraron. **Carga iniciada** no acredita que el archivo se guardó. Para las cargas directas, comprobá **Carga confirmada**. Un movimiento histórico **Carga registrada** puede corresponder a un registro sin original; verificá el indicador de almacenamiento y la descarga. Ante una carga incompleta, **Reintentar carga** conserva el archivo, la categoría y la descripción del intento original; esos campos quedan bloqueados hasta resolverlo. Si cerraste el formulario y el documento todavía figura **Subiendo**, **Completar carga → Verificar y confirmar** comprueba el archivo ya recibido y confirma ese mismo registro. Está disponible en biblioteca, detalle y adjuntos con permiso de edición. Si los bytes no llegaron o son inválidos, informa el error; no crea otro documento ni reconstruye el archivo. Antes de cancelar o iniciar otra carga, revisá el listado. Recargar la página por sí solo no completa la transferencia.

**Adjuntos al crear una solicitud, recepción o parte diario:** si el registro se guardó y falló un archivo, **Reintentar pendientes** conserva ese registro y el original seleccionado. Durante el reintento, el panel muestra **Subiendo archivos pendientes.**; al terminar, **Archivos subidos.** hasta abrir el detalle. No vuelve a ofrecer el formulario de alta ni permite otro reintento mientras la carga sigue en curso. Conservá el original en tu equipo antes de cerrar o recargar la pestaña.

**Revisiones del archivo:** el icono **Revisiones** abre la revisión seleccionada, con autor y fecha propios. Usá **Revisión anterior** / **Revisión siguiente** para recorrerlas y **Descargar esta revisión** para obtener su original. Desde la última revisión confirmada activa, **Subir nueva revisión** guarda otro archivo sin sobrescribir el anterior; lo archiva solo al confirmar la nueva carga. Una carga fallida conserva el original y puede reintentarse. Las revisiones confirmadas no se eliminan: se archivan. **Restaurar** no modifica la cadena; para continuarla, usá la última revisión confirmada. No hay bloqueo exclusivo de edición ni backup implícito.

**Exportar historial CSV:** dentro del historial, descarga todos los movimientos autorizados del archivo, no solo la página visible. Incluye nombre e identificadores de documento, empresa, obra y entidad; evento, responsable y fecha/hora ISO en **UTC**. El límite es de 5.000 movimientos: si se supera se informa y no se descarga una lista incompleta. Los registros antiguos pueden tener historial vacío. El CSV no contiene los archivos originales ni reemplaza una copia de seguridad.

**Verificar archivo guardado:** disponible en Historial para archivos guardados activos o archivados. Lee el archivo y comprueba tamaño; si hay una huella SHA-256 original, también compara el contenido. Si no existe esa huella, el resultado lo aclara y no acredita identidad del contenido. Muestra la fecha/hora de la comprobación. Un fallo no altera el original: conservá tu copia y solicitá revisión si persiste. No restaura eliminados ni cambia el estado: **Restaurar** sigue siendo la acción para volver un archivado a activo con sus permisos, autor y fecha originales.

**Conservación y trazabilidad:** una nueva carga de archivo requiere almacenamiento disponible y confirmación antes de considerarse guardada. Si falla, conservá el original y reintentá; registrar solo el nombre no equivale a guardar el archivo. Los registros históricos con **Archivo no almacenado** requieren recuperar el original por fuera de Bloqer y cargarlo nuevamente.

En listas, tarjetas y adjuntos (también desde el celular), **Registrado por** muestra el autor y la fecha y hora de registro en Bloqer. No representa la fecha de captura de la foto. El detalle muestra además la última actualización. La descarga conserva el original; archivar adjuntos operativos conserva su evidencia. El acceso a lista, vista previa y descarga exige permisos para la empresa, la obra y el comprobante asociado. Los documentos compartidos dentro del tenant conservan su alcance documentado.

**Ruta:** Documentación y reportes → **Documentos** → `/proyectos/[id]/documentos`

1. A la izquierda ves el **árbol de carpetas** de la obra. Hay carpetas de **sistema** (Libro de Obra, Solicitudes de compra, Órdenes de compra, Cotizaciones, Recepciones, Facturas, Certificaciones, Subcontratos, Presupuestos, **Planos**, **General**) que se crean solas y **no se renombran ni borran**. Los adjuntos que subís desde un parte, SC, OC, factura, etc. **caen solos** en la carpeta correspondiente.
2. Bajo **Planos** o **General** podés crear **subcarpetas** (p. ej. Planos → Arq / Est / Elect), renombrarlas o borrarlas si están vacías.
3. **Agregar documento** (solo en Planos, General o sus subcarpetas, o en la vista **Todos**) sube el archivo a la biblioteca de la obra (hasta **50 MB**; PDF, imágenes, Word, Excel, CSV, texto, **DWG/DXF**). No hay preview in-app de CAD: Ver/Descargar baja el archivo. Al subir, elegí el **tipo**: Contrato, Plano, Permiso, Técnico, Foto / evidencia, Factura, Remito, Certificado, Informe, Evidencia obra, **Presupuesto**, **Cotización** u Otro. El listado se puede filtrar por el mismo tipo. En carpetas operativas (Libro, OC, …) no hay botón de subir: se completan desde la ficha de la entidad.
4. En la tabla, la columna **Acciones** no muestra texto: el icono de ojo **abre** el archivo. En fotos **jpeg/png/webp**, clic en el **nombre** o en **Ver** abre un **visor a pantalla completa** (si hay varias en el listado, flechas / teclado para pasar); los **PDF** (y HEIC según el navegador) se abren en una pestaña nueva o desde el detalle. El icono de descarga **baja** el archivo. En el detalle, clic en la preview también amplía la foto.
5. Si el archivo es de la biblioteca (un plano, un permiso, un PDF suelto — **no** un adjunto de factura, parte, cotización, OC, etc.), también ves **Archivar** (caja) y **Eliminar** (tacho). Eliminar pide confirmación y saca el archivo de la lista (queda de baja lógica). Sirve para borrar un plano viejo cuando subís la versión nueva.
6. En los adjuntos de una ficha (parte de libro de obra, OC, factura, cotización, etc.) hay iconos de **Archivar** (caja), pero **no** se pueden eliminar: son respaldo del comprobante. El mismo par Ver/Descargar (con el mismo visor de fotos) aparece en las tarjetas y en el detalle del documento. Esos archivos también aparecen en Documentos dentro de su carpeta de sistema.

La biblioteca, el detalle y los enlaces directos muestran archivos de la empresa, obra y comprobante que podés consultar. Si una subida llegó al almacenamiento y faltó confirmarla, reintentá para completar el proceso. Los intentos abandonados quedan fuera del listado habitual.

> Ver [D-113](./00-product/DECISION_LOG.md): carpetas SYSTEM + USER; auto-filing; adjuntos sin obra no entran al árbol.

<!-- capture:23 parte-de-obra-detalle -->
![Bloqer — Parte de obra (detalle)](./guides/assets/screenshots/23-parte-de-obra-detalle.png)

*Parte de obra (detalle).*

<!-- capture:24 listado-de-consumos -->
![Bloqer — Listado de consumos](./guides/assets/screenshots/24-listado-de-consumos.png)

*Listado de consumos.*

---

### 8.5 Registrar y cerrar una observación de obra

1. En la obra, entrá a **Seguimiento técnico → Observaciones → Nueva observación**. Describí qué encontraste, elegí el **Responsable** y presioná **Registrar observación**. El selector ofrece personas activas que pueden cargar información en esa obra y empresa.
2. El responsable abre la ficha, elige una **Foto o PDF de la resolución** y presiona **Adjuntar evidencia**. Esperá a que aparezca el nombre del archivo en **Evidencia de resolución**. Si hace falta explicar el trabajo, escribí la **Nota de resolución (opcional)** y usá **Guardar nota**.
3. El jefe abre la misma ficha desde **Observaciones**. Puede ver la foto o abrir el nombre del archivo para cotejar el original. Para cerrar debe haber al menos una foto o un PDF confirmado. Elegí **Cerrar observación**, revisá la evidencia y presioná **Confirmar cierre**. Si cambió durante la revisión, abrí la versión actual antes de confirmar.
4. Al volver a una observación **Cerrada** podés consultar el responsable, quién la cerró, la fecha y los originales revisados.

### 8.6 Enviar, responder y cerrar una consulta técnica

1. Entrá a **Seguimiento técnico → Consultas técnicas**. Antes del primer envío, el jefe abre **Plazo de respuesta**, indica los **Días corridos** y elige **Guardar plazo**. Cero días significa que vence el día del envío. Cambiar el plazo aplica a los envíos futuros.
2. En **Nueva consulta**, completá **Asunto**, **Pregunta** y **Destinatario**. Podés indicar la prioridad. Elegí **Guardar borrador** para conservar el trabajo. En la ficha podés editarlo, adjuntar el plano o documento de referencia y elegir **Enviar consulta**. Ahí queda registrada la fecha de vencimiento.
3. Buscá la consulta en **Entrada**, **Salida** o **Todas**. La **Agenda de vencimientos** permite revisar los compromisos de la obra. **Volver a consultas** te devuelve a la bandeja que estabas usando. Si una consulta enviada sigue sin respuesta después de su fecha, la revisión diaria genera un único aviso en la campana del jefe y de Administración con acceso a esa obra.
4. Si sos el destinatario interno, abrí la consulta, escribí la **Respuesta** y elegí **Registrar respuesta**. Para un contacto externo, el jefe registra la respuesta recibida por el canal acordado con ese contacto. El alta del destinatario en Bloqer registra a quién se dirigió la pregunta.
5. El jefe elige **Cerrar consulta** y **Confirmar cierre**. Si todavía espera respuesta y debe cerrar el trámite, usa **Cerrar sin respuesta**, consigna el **Motivo del cierre sin respuesta** y confirma. **Historial** y **Exportar historial** permiten cotejar la pregunta, el vencimiento y qué hizo cada persona.
6. Si la consulta da lugar a un cambio de obra, el jefe elige **Preparar orden de cambio**. Volvé a esta misma ficha para consultar las órdenes vinculadas y abrir su detalle (§6.5).

## 9. Compras, materiales y abastecimiento (nivel proyecto)

Antes de operar, verificá **empresa y obra**. Si la obra no está activa, podés consultar los documentos según tus permisos. Para continuar una compra necesitás una obra activa. Al confirmar una orden o recepción se vuelve a comprobar la política vigente de la empresa del documento, incluso si la orden se confirma al aprobarla.

En obra **no todo pasa por OC**. Tres caminos de egreso:

| Qué | Camino | Rol del contacto |
|-----|--------|------------------|
| Materiales, insumos, servicios de suministro | **OC** (esta sección) → recepción → factura → pago | **Proveedor** |
| Paquete de ejecución (albañil, electricista, etc.) | **Subcontrato** (§10) → certificar → factura → pago | **Subcontratista** |
| Reintegro al empleado, gasto chico sin compra formal | Factura de proveedor **sin OC** (§12.2), con partida EDT | **Empleado** o **Proveedor** |

En **Compras → Tablero de compras** elegí la acción que corresponde a la tarea. En el celular la navegación de la obra se acorta a **Tablero**, **Solicitudes**, **Órdenes** y **Recepciones**.

- **Nueva solicitud** (**Solicitud** en celular) permite pedir precios o iniciar un pedido. **Nueva OC** abre la carga de la orden. En escritorio se abre el diálogo del listado y en celular la página de alta. Para elegir partidas deben estar activos Compras, Proyectos y Presupuestos.
- **Recibir** abre **Elegí la orden de compra** si hay órdenes por recibir. Buscá por OC o proveedor, verificá la empresa y elegí **Recibir** o **Retomar borrador**. También podés usar **Recibir saldo** en una orden parcial del tablero.
- **Nueva factura** (**Factura** en celular) abre el formulario de esa obra con **Sin OC** y **Con OC**. Aparece con los permisos de carga, empresa definida y acceso a los datos de origen.
- Desplegá **Consultas y reportes** para abrir Materiales, EDT y costos, Facturas de proveedor, Historial de recepciones, Reporte de proveedores, Análisis de compras o Subcontratos según tus accesos. El historial sigue disponible cuando tu perfil permite consultar documentos y no permite el alta.

Elegí un indicador para ver sus documentos debajo, de mayor a menor número, hasta diez por página. **Quitar filtro** vuelve al tablero. **Ver todas** abre el listado completo del grupo con sus herramientas de búsqueda y exportación.

Si aparece **Consolidado de empresas**, estás consultando una obra compartida con acceso global. Las solicitudes, órdenes y recepciones pueden repetir número entre empresas. Verificá la razón social junto al código en el tablero, los listados y las fichas. Si falta la razón social, se muestra el nombre de la empresa. Para iniciar una solicitud o una OC directa en esa obra, ingresá con un acceso asociado a la empresa correspondiente. El tablero mantiene la consulta y oculta las altas cuando falta esa identificación.

- **Solicitudes** agrupa **Borradores**, **Enviadas**, **Sin cotización** y **Adjudicadas**. Las solicitudes sin cotización recibida o seleccionada ya están incluidas en **Enviadas**. No sumes esos dos contadores. Abrí una fila para consultar la solicitud.
- **Órdenes de compra** agrupa **Por enviar**, **Por aprobar**, **Por confirmar** y **Por recibir**. Este último muestra las OC confirmadas o parciales sin cierre de saldo vigente. **Historial de recepciones** abre el listado completo. Su contador incluye las recepciones confirmadas con fecha de hoy o de los 13 días anteriores, según el calendario de Argentina.

**Lectura y carga:** los formularios de solicitud, OC, cotización y recepción mantienen un ancho de lectura acotado, controles cómodos para tocar y acciones que se adaptan al espacio disponible. En las tablas de detalle de OC y **Adjudicar por ítem**, desplazá horizontalmente dentro del panel: la descripción del ítem permanece fija. En celular, la adjudicación conserva el selector de proveedor de cada ítem. Los totales se acomodan en varias filas cuando hace falta; no se cambian importes, permisos ni pasos de aprobación.

**Recepción y facturación por OC** reúne las órdenes confirmadas, parciales o recibidas de la empresa y obra accesibles. El contador indica el alcance de la lista. Usá **Anterior**, **Siguiente** y **Primera página** para recorrerla. Revisá por separado la recepción y la cobertura de lo recibido con facturas emitidas. Una entrega completa no acredita facturación ni pago. Los borradores reservan cantidades e importes hasta su revisión y emisión.

Cuando consultás una obra compartida con acceso global, **Consolidado de empresas** identifica el alcance. En Excel y PDF de solicitudes, órdenes, recepciones, facturas de proveedor y pagos, revisá la columna **Empresa** junto al código. Dos empresas pueden tener una OC con el mismo número. Si la consulta corresponde a una sola empresa, verificá su nombre en el encabezado. En **Pendientes** con acceso global, buscá por código o razón social. El CSV, Excel y PDF también identifican la empresa de cada acción de Compras.

**Detalle** despliega pedido, recibido y cantidad en facturas/borradores por ítem y su unidad. Los importes se conservan en la moneda de cada OC, neto + IVA sin percepciones: **Recibido**, **Facturas emitidas**, **Reservado en borradores** y **Pendiente sin reservar**. No se suman monedas ni unidades distintas. **Revisar documentos** reúne los avisos de cantidad existentes (no bloquean emitir) y las facturas históricas con ítems sin vínculo a una línea de OC; estas últimas cuentan por importe, pero no prueban toda la cobertura por cantidad. Las NC/ND no agregan cobertura física. Si facturación no está disponible por permisos/configuración, o sus relaciones/monedas no permiten comprobarla, se muestra el aviso y no un saldo cero.

**Importe cubierto · Revisar cantidades** indica que las facturas emitidas cubren el importe recibido y hay ítems sin vínculo con la OC. Compará las cantidades en **Detalle** antes de dar por completa la revisión.

**Cantidades cubiertas · Revisar importe** indica que ya se facturó todo lo recibido y queda una diferencia de importe. Si recibiste una unidad a $10 y te la facturaron a $9, revisá el precio y los descuentos. Esa diferencia de $1 no habilita otra factura por la misma unidad. Si la cantidad está reservada en un borrador, revisalo antes de emitir.

El código y el proveedor abren la OC. Si tenés permiso para consultar facturas de proveedor, podés usar **Abrir borrador** desde **Facturación** cuando hay uno. Si hay varios, abrí **Detalle** para elegir el número de factura. **Varias órdenes** identifica una factura compartida y **Automático** identifica en la ficha el borrador que se puede actualizar cuando corresponde. Con permiso de Compras solamente, podés consultar la información habilitada en la orden y las referencias a las facturas sin abrir sus fichas. En **Detalle** también podés usar **Revisar facturación**. Consultar el tablero no recibe, emite, paga, corrige vínculos ni aplica excepciones. En celular, la tabla de ítems se desplaza dentro del panel.

**Cómo se mueve el flujo** (si esto, entonces aquello). El caminito: [`guides/assets/flujos/mapa-flujo-compras-si-no.png`](./guides/assets/flujos/mapa-flujo-compras-si-no.png).

![Bloqer — Compra: si esto, entonces aquello](./guides/assets/flujos/mapa-flujo-compras-si-no.png)

*Caminito de compra: rombo = hay que decidir. Ámbar vuelve atrás. Rojo no sigue. El $ se reserva al confirmar, no al aprobar.*

**Lámina con roles y detalle** (para imprimir o compartir): [`guides/assets/laminas/mapa-circuito-compra-sc-oc.png`](./guides/assets/laminas/mapa-circuito-compra-sc-oc.png).

![Bloqer — Circuito de compra: de la SC al pago](./guides/assets/laminas/mapa-circuito-compra-sc-oc.png)

*Lámina: solicitud → cotización → OC → confirmar → recepción → factura → pago.*

### 9.0 Procedimiento — Materiales del proyecto

**Ruta:** Recursos de obra → **Materiales** → `/proyectos/[id]/materiales`

**Rol:** tablero de **cantidades** (necesidad APU vs pedido/recibido/consumido). El control de **$** por partida está en Presupuesto y costos → **EDT y costos** — no lo reemplaza.

**Prerrequisito:** presupuesto `APPROVED`/`CLOSED` con líneas **MATERIAL** en APU.

1. Abrir vista **Operativo** (default). Ventana temporal: Esta semana · **Próximos 14 días** (default) · Este mes · Todo.
2. Revisar KPIs: Presupuesto MAT · Filas con faltante · **Filas con recepción** · **Filas con consumo**. Se cuentan filas; las cantidades de cada material se leen con su unidad en la tabla o tarjeta, sin sumar kg, m³ y bolsas entre sí.
3. Columnas: EDT · Material · Necesidad · Presup. (moneda) · Pedido · Recibido · Consumido · Faltante. Tocá el **código EDT** para abrir el **detalle de la partida en un diálogo** (mismo que EDT y costos); cerrá para volver al tablero. Ctrl/Cmd+clic sigue abriendo la ruta `/control-costos/[wbsNodeId]`.
4. En una fila con **faltante** (necesidad − ya pedido), **Pedir** (o **Pedir resto** si ya hay SC/OC de esa línea) prellena una **solicitud de compra** con la cantidad restante. Si ya hay una solicitud u orden inequívoca, también aparece el atajo.
5. **Presup. (moneda)** identifica la moneda del presupuesto (por ejemplo ARS) y es el costo APU presupuestado de la línea (total); **no** baja con lo ya pedido. **Pedido** combina SC enviadas pendientes y OC, sin duplicar una línea adjudicada ni perder las líneas todavía sin adjudicar. Una OC vigente nacida de una adjudicación cuenta para cobertura aunque siga en borrador; eso no la convierte en compromiso financiero: el **Comprometido** nace al confirmar al proveedor. **Varianza ($)** es presupuesto MAT vs consumo de stock, no vs pedido.
6. Vista **Varianza ($)** (`?tab=varianza`): compara el costo de los materiales consumidos con el presupuesto de materiales del APU. **Exportar** (CSV/PDF) aparece en esa vista.
7. **Operativo** y **Varianza ($)** van a la izquierda, en la misma fila que los atajos a la derecha: **EDT y costos** · **Tablero de compras** · **Consumos**. No hay atajo **Solicitudes**: las SC se abren desde **Tablero de compras** (**Nueva solicitud** / **Todas las solicitudes**) o Compras → Solicitudes de compra. En celular o tablet chica Materiales muestra tarjetas de necesidad/faltante (sin Operativo/Varianza); los mismos atajos quedan en una franja que se desplaza de costado.

Las filas de un mismo material se mantienen separadas si sus unidades son incompatibles. El vínculo al insumo APU identifica la fila; no se convierten unidades por parecido de descripción. Si faltan permisos o un módulo fuente está deshabilitado, el tablero lo advierte: la fuente omitida no representa una compra, factura o consumo igual a cero. Las fechas son días de calendario de la obra; una tarea vinculada sin fechas no desaparece del grupo **Sin fecha**. **Pedir** y las altas de documentos se ofrecen solo en obras activas y con el permiso correspondiente.

Con **Faltante sin verificar**, consultá a Compras y elegí **Pedir manualmente** si tu perfil permite crear una solicitud. En teléfono el listado de materiales abre en **Todos** cuando faltan datos, con los pedidos visibles. En Materiales, Mano de obra y Equipos, **Cantidad a definir** pide completar la cantidad a mano. Al abrir una solicitud desde un enlace se comprueba nuevamente el faltante disponible.

**Sin valuación (D-124):** un consumo sin valor y moneda trazables conserva sus cantidades pero muestra **—** / **Sin valuación** en costo. Su varianza y los totales afectados son no calculables: no se presenta ahorro ni se reemplaza lo desconocido por cero. Esto también aplica si no se puede consultar Inventario. Si se comprobó que no hubo consumos en el alcance, cero sí es válido. CSV/PDF conservan el estado y la advertencia; no se cambian existencias ni costos históricos.

<!-- capture:25 materiales-operativo-pedir -->
![Bloqer — Materiales Operativo + Pedir](./guides/assets/screenshots/25-materiales-operativo-pedir.png)

*Materiales Operativo + Pedir.*

```mermaid
flowchart TD
  N[Necesidad] --> D1{¿OC directa permitida y bajo umbral?}
  D1 -->|Sí / emergencia OWNER| OCD[OC borrador]
  D1 -->|No| SC[SC → enviar → cotizar → elegir]
  SC --> OCD
  D1 -->|Sobre umbral sin emergencia| X1[Bloqer exige SC]
  OCD --> ENV[Enviar a aprobación]
  ENV --> D2{¿Aprueba la OC?}
  D2 -->|No| DEV[Devolver + motivo]
  DEV --> ENV
  D2 -->|Sí| APR[Aprobada — aún no reserva $]
  APR --> D3{¿Confirma al proveedor?}
  D3 -->|No| PARK[No hay comprometido]
  D3 -->|Sí| CONF[Confirmada = Comprometido]
  CONF --> REC[Recepción — stock, no CxP]
  REC --> D4{¿Hay qty recibida?}
  D4 -->|No| X2[No hay factura desde OC]
  D4 -->|Sí| FAC[Emitir factura = Devengado + CxP]
  FAC --> D5{¿Hay fondos?}
  D5 -->|No| X3[Bloqer bloquea el pago]
  D5 -->|Sí| PAY[Pagado]
```

> **Regla (D-050 / D-055):** toda línea de **solicitud/OC** y toda **factura de proveedor de proyecto** imputa a una **partida hoja**. Facturas desde OC **copian** la partida EDT de la OC. Facturas corporativas (sin obra) **sin** partida EDT.

### 9.0.1 Procedimiento — Mano de obra del proyecto

**Ruta:** Recursos de obra → **Mano de obra** → `/proyectos/[id]/mano-obra`

**Rol:** tablero de **cantidades** APU `LABOR` (necesidad vs pedido vs facturado). El **$** por tipo está en Presupuesto y costos → **EDT y costos** (filtro *Mano de obra*).

Los indicadores **Filas con pedido** y **Filas con facturación neta** cuentan filas con neto distinto de cero (también negativo); no suman horas con jornales u otras unidades. Los mismos controles de fuentes restringidas, adjudicación parcial, calendario y estado de obra de Materiales se aplican a Mano de obra y Equipos. La varianza monetaria suma facturas y notas de débito y resta notas de crédito emitidas (D-115), sobre importes netos sin IVA; no modifica los documentos ni los pagos.

**Prerrequisito:** presupuesto `APPROVED`/`CLOSED` con líneas **LABOR** en APU (no `gl` / lump sin necesidad física). Con **varios presupuestos** aprobados, el tablero abre el **principal**; el filtro permite pasar a una adenda. Al abrir una partida desde EDT, Bloqer resuelve el presupuesto dueño de ese nodo EDT.

1. Vista **Operativo** (default). Misma ventana de cronograma que Materiales. Si el módulo de cronograma está off o entrás desde EDT (drilldown), se muestra en ventana **todas** (solo cantidades).
2. Columnas: EDT · Insumo APU · Necesidad · Presup. (moneda) · Pedido · Facturado neto · Faltante. Tocá el **código EDT** → diálogo de detalle de partida (cerrar para volver); Ctrl/Cmd+clic = página completa.
3. **Faltante** = max(0, necesidad − max(pedido, facturado neto)). **Facturado neto** = factura + ND − NC en cantidades del mismo recurso y unidad compatibles (D-123). Ejemplo: 10 h − NC 2 h + ND 1 h = 9 h netas. El neto fiscal puede ser negativo; no implica avance físico ni movimiento de stock.
4. **Pedido** conserva cobertura por línea de SC/OC según §9.0, incluyendo OC vigentes de adjudicación aun en borrador; no equivale a Comprometido. **Facturado neto** cuenta facturas/ND y resta NC emitidas del recurso/unidad compatibles. El tipo explícito prevalece; después la APU propia, y luego la OC. No se atribuyen notas genéricas por parecido de descripción. Si AP no está disponible, se muestra una lectura parcial con aviso: el cero de esa fuente omitida no demuestra ausencia de facturación.
5. **Pedir** / **Pedir resto** abre SC prellenada: partida, cantidad faltante, insumo APU si la fila lo tiene, y **tipo Mano de obra** (`costType=LABOR`) aunque la línea sea texto libre. Camino SC → OC → factura tipada ([D-109]).
6. **Factura** / **Registrar factura** abre factura de proveedor en modo costo directo tipada **Mano de obra** (liquidación, jornal, empleado [D-089]). El prefill guarda el **insumo APU** en la línea (`costAnalysisLineId`) para que el tablero baje el facturado de **esa** fila; no se matchea solo por descripción ([D-110]). Si cambiás la partida EDT, se limpia el vínculo APU: revisá tipado e insumo.
7. Vista **Varianza ($)**: presupuesto APU LAB vs facturas/ND menos NC tipadas LAB (**montos netos sin IVA**, misma base que EDT). Usa la moneda original del presupuesto; una fuente contribuyente de otra moneda impide el resultado económico con aviso (D-122), sin FX implícito ni omisión. El tablero de cantidades sigue disponible. **Exportar** CSV en esa vista (rango de fechas inclusivo).
8. Atajos: **EDT y costos** · **Tablero de compras** · **Facturas proveedor**.

> **No es subcontrato.** Paquete con contrato + certificación → Abastecimiento → **Subcontratos** (§10). Cuadrilla/jornal/empleado facturado → este tablero + tipo LAB.

**Cómo se mueve el flujo** (si esto, entonces aquello). El caminito: [`guides/assets/flujos/mapa-flujo-mano-obra-equipos-si-no.png`](./guides/assets/flujos/mapa-flujo-mano-obra-equipos-si-no.png).

![Bloqer — Mano de obra y equipos: si esto, entonces aquello](./guides/assets/flujos/mapa-flujo-mano-obra-equipos-si-no.png)

### 9.0.2 Procedimiento — Equipos del proyecto

**Ruta:** Recursos de obra → **Equipos** → `/proyectos/[id]/equipos`

Igual que §9.0.1 con categoría APU **EQUIPMENT** (alquileres, andamios, baño químico, etc.). **Pedir** lleva `costType=EQUIPMENT`; **Factura** → AP tipada **Equipos** con vínculo APU ([D-110]). Varianza y export CSV: presupuesto EQP vs facturado **neto** (sin IVA). Sin log de horas de equipo en v1 ([D-099] · [D-109]). Mismo caminito que §9.0.1.

**Comparación de caminos** (Materiales / MO / Equipos / Subcontrato / gasto directo): [`guides/assets/flujos/mapa-flujo-egresos-obra-comparacion.png`](./guides/assets/flujos/mapa-flujo-egresos-obra-comparacion.png) · Ayuda → *Elegir el camino…*.

![Bloqer — Cinco caminos de egreso en obra](./guides/assets/flujos/mapa-flujo-egresos-obra-comparacion.png)

### 9.1 Procedimiento — Solicitud de compra (SC)

Antes de crear órdenes desde **Adjudicar cotizados** o **Adjudicar por ítem**, revisá precios y renglones por proveedor. Si cambia una oferta o el atajo ya no incluye los mismos renglones, se frena toda la adjudicación. Actualizá la solicitud, compará las ofertas y confirmá nuevamente.

En la obra, entrá en **Compras → Solicitudes de compra**. Los indicadores filtran por estado. El menú **Recursos de obra** reúne Materiales, Mano de obra y Equipos si tenés acceso.

**Exportar → Excel / PDF** descarga las solicitudes que coinciden con la búsqueda y el estado elegidos. **Activas** excluye las anuladas; para consultarlas elegí **Anulada**. Ver límites y detalle completo en §13.2.

1. **Nueva solicitud** (diálogo / `?create=1`) desde **Solicitudes de compra** o **Tablero de compras** (**Nueva solicitud** / **Todas las solicitudes**), o llegar prellenada desde Materiales / Mano de obra / Equipos → **Pedir** (`from=materiales|mano-obra|equipos` + `costType` + insumo APU si aplica).
2. Escribí la descripción, cantidad y unidad o elegí **Partida del presupuesto (EDT)** y usá **Completar desde el presupuesto**. Se proponen descripción, unidad y faltante. Sin faltante positivo, completá la cantidad. **+ Agregar insumo** suma otro renglón de la misma partida. **Agregar faltantes** incluye de una vez los materiales, mano de obra y equipos con faltante positivo verificable, sin repetir insumos APU. Si no se puede calcular el faltante de un insumo, agregalo por separado y completá la cantidad. La mano de obra y los equipos conservan su tipo de servicio. Si cambiás la partida, los renglones pasan a carga manual con sus cantidades y unidades. Revisalos antes de guardar. El estimado requiere referencias comparables para todos los ítems. Si elegiste un producto o cambiaste la cantidad de un renglón, completá su descripción o quitalo antes de guardar.
3. Elegí la partida y la **Fecha requerida** antes de guardar ([BR-PUR-017] y [D-096]). Es el día en que necesitás los insumos en obra. Podés sumar **Notas** y **Fotos y archivos**. Los archivos se suben al guardar el pedido.
4. **Guardar borrador** crea la SC. Revisá el **Pedido** y usá **Editar** para corregir renglones, fecha o notas. Los borradores con varias partidas conservan las líneas originales y permiten actualizar fecha y notas. **Enviar solicitud** guarda las referencias del presupuesto y avisa a Compras. La barra de progreso muestra Borrador → Enviada → Cotizando → Adjudicada → Completada.
5. **Devolver a borrador** ([BR-PUR-025], D-126) está disponible para quien puede editar una SC **Enviada / Cotizando** si nunca tuvo cotizaciones y sus OC o coberturas lo permiten. Ingresá el motivo obligatorio. Al volver a borrador se limpian las referencias presupuestarias capturadas y podés corregir y reenviar. Las ofertas rechazadas, reemplazadas o eliminadas con registro en auditoría forman parte del historial. Para cambiar ítems con antecedentes, usá una solicitud nueva y anulá la anterior solo si sus documentos lo permiten. En un borrador histórico con ofertas podés actualizar la fecha requerida y las notas. Al reenviar se conservan sus ítems y referencias originales.
6. En una SC **Enviada**, el primer formulario aparece abierto si tenés permiso de cotizar y hay proveedores disponibles. Usá **Cargar cotización** para sumar otra. Buscá por razón social o nombre de fantasía. Indicá **Entrega (días)**, **Vigencia hasta**, moneda y, si corresponde, tipo de cambio. Un proveedor con oferta activa ya no aparece en el selector. Al llegar al máximo de la empresa se indica el límite. Si faltan proveedores y tenés permiso de Directorio, usá **Agregar proveedor en otra pestaña** y actualizá la SC al volver.

   - Indicá si **El precio unitario incluye IVA**. Revisá **Alícuota IVA**, **IVA %** por ítem, **Desc. %** y la percepción IIBB, inicialmente 3 % del neto [D-112]. Con IIBB negativo la oferta no se puede adjudicar.
   - En **Oferta del ítem**, elegí **Cotizado** para un importe positivo, **No cotizado** si falta oferta o **Bonificado** si se entrega sin cargo. La cotización completa debe tener total positivo. **Por completar** indica que faltan datos válidos.
   - **Registrar cotización** guarda la oferta como **Recibida**. Compará el total con impuestos, el plazo y la vigencia. Abrí **Detalle de la oferta** para ver los renglones. En escritorio y celular podés **Editar** o **Eliminar** una oferta recibida sin OC activa mientras la SC siga enviada.

**Históricos ([D-118]):** las líneas existentes se muestran **Sin clasificar (histórico)** o **Cero sin clasificar · revisar**. No se cambian importes ni OC ya procesadas. Un cero pendiente requiere revisar el comprobante y clasificarlo al editar, si la cotización está Recibida y no tiene OC activa. Si está congelada, solicitar revisión del caso; no anular una compra real solo para cambiar una etiqueta. Guardar sin cambios conserva importes, moneda y clasificación histórica. La cabecera del formulario indica la moneda del documento.

7. En **Adjudicar por ítem** [BR-PUR-024], revisá el mínimo que fijó la empresa en `/configuracion/politicas`. Si dice **Falta 1 oferta** en un renglón, todavía podés adjudicar otros. Cuentan las ofertas recibidas o seleccionadas con ese ítem cotizado o bonificado. Los no cotizados y los ceros históricos sin clasificar quedan afuera. El vencimiento impide elegir esa oferta, aunque siga contando para el mínimo.

   - Para repartir el pedido, elegí un proveedor por ítem completo en la tabla o en el selector del celular. **Dejar pendiente** desmarca un renglón. **Limpiar selección** desmarca todos. Revisá cuántas órdenes se generarán y pulsá **Generar órdenes seleccionadas**. Se crea una OC en borrador por cotización elegida.
   - Si generaste una sola orden, se abre su ficha. Si generaste varias, la solicitud te lleva al aviso de cuántas se crearon en borrador y cuántos ítems quedan sin adjudicar. Tocá el código de cada OC para revisarla. Las nuevas aparecen primero y las demás quedan en **Órdenes anteriores**. La adjudicación no envía la orden al proveedor.
   - Para comprarle a un proveedor todos sus ítems pendientes con precio positivo, elegí **Adjudicar cotizados** en su tarjeta y confirmá **Generar OC en borrador**. El atajo aparece si todos esos renglones cumplen el mínimo. Los bonificados requieren elección expresa en la tabla.
   - Con cobertura parcial, la SC sigue **Enviada** y en Pendientes aparece **Adjudicar resto**. Con cobertura total pasa a **Adjudicada**. Queda **Completada** al confirmar todas las OC de cobertura. Solo podés anular la SC sin OC activas. Si anulás una OC cuando corresponde cancelar la compra, los ítems liberados se pueden readjudicar.

8. El listado muestra **Solicitud**, **Estado**, **Pedido y partida**, **Monto est.**, **Proveedor** y **Necesaria para**. Las solicitudes enviadas indican cuántas ofertas recibidas o seleccionadas hay. Ordená por solicitud o monto con las flechas. El monto indica si proviene del presupuesto, una cotización o las órdenes activas en ARS. El detalle identifica solicitante, fechas, notas y partidas.
9. **Buscador + filtro de estado** ([D-096]): arriba del listado hay un buscador (código, descripción, EDT, proveedor, solicitante) y botones **Activas / Borrador / Enviada / Adjudicada / Completada / Anulada** con contador por estado. **Activas** (por defecto) oculta las anuladas; el chip **Anulada** las muestra. Los deep-links históricos `?status=SUBMITTED` (por ejemplo desde el email de nueva SC) siguen abriendo el filtro pre-seleccionado; después, quitarlo o cambiarlo se hace desde los mismos botones.
10. **Fecha requerida vencida** ([BR-PUR-019] · [D-097]): mientras la SC esté `SUBMITTED` o `QUOTE_SELECTED`, si `neededByDate` pasó, en el listado y en **Pendientes** aparece el badge rojo **Vencida N d** junto a **Necesaria para**. La alerta sigue hasta que **todos** los ítems estén adjudicados y sus OC estén confirmadas (no alcanza con confirmar una sola OC parcial). Dedup 7 días; colchón y toggle en **Configuración → Políticas de compras**.
11. Notificaciones: envío a compras + recordatorio SLA si demora. Quienes pueden cotizar también ven la SC en **Pendientes** hasta adjudicar el resto / cubrir ítems ([D-094]). El email de nueva solicitud muestra organización, proyecto, solicitante e ítems; el asunto es `[organización] Nueva solicitud · SC-003`. Al **devolver a borrador** se notifica a la misma audiencia del envío con el motivo.

El **Unitario neto** es el precio anterior al descuento. **Con IVA** interpreta el unitario ingresado como precio final. Cambiar de modo reinterpreta lo escrito. En edición, el precio guardado se muestra neto. El total por ítem incluye descuento e IVA. La percepción IIBB se agrega al total de la oferta y se calcula sobre los ítems de cada OC al adjudicar.

Cada ítem conserva su IVA al editar. Si hay tasas distintas o fuera del selector, se muestra **Conservar IVA por ítem**. Elegir otra **Alícuota IVA** actualiza los ítems ofrecidos. Revisá cada **IVA %** antes de guardar. Cuando falta la vigencia, la tarjeta dice **Sin vigencia informada**.

**Acceso y antecedentes:** cotizaciones y adjudicaciones respetan la empresa activa y el acceso a la obra. La modificación requiere una obra activa; una obra pausada o cerrada conserva la consulta autorizada. Si una cotización está vinculada a una OC activa, solicitá revisión: no anules una compra real para desbloquear su edición. La anulación corresponde cuando efectivamente debe cancelarse la compra y se cumplen sus controles.

**Vigencia hasta** incluye el día indicado según el calendario de la plataforma (Argentina). La cotización vence al comenzar el día siguiente; no se altera su fecha guardada ni se prorroga una oferta vencida.

**Leer una cotización desde archivo (si está habilitado):** dentro de **Cargar cotización**, también disponible en celular, elegí **Leer cotización desde archivo**, seleccioná PDF/JPG/PNG/WebP de hasta 3 MiB y pulsá **Leer oferta**. El archivo se envía al proveedor IA configurado. Usá **Abrir original seleccionado** para cotejarlo. Vinculá cada renglón leído con un ítem de la solicitud o elegí **Excluir de este formulario**; confirmá correspondencias, exclusiones y ausencia de cargos adicionales. Cantidad y unidad deben coincidir: si difieren o no se identifican, usá carga manual, sin convertir bultos ni cambiar la solicitud. **Aplicar propuesta al formulario** reemplaza sus valores pero no guarda. Elegí el proveedor, completá los campos pendientes (no son ceros), clasificá los ítems sin vincular y revisá moneda/FX, precios con o sin IVA, IIBB, plazo, vigencia y total. Marcá la revisión final y usá **Registrar cotización**; cualquier edición exige revisar de nuevo. La oferta queda **Recibida** en la comparativa, sin adjudicar ni crear OC. La lectura no se aplica sobre cotizaciones existentes. El original no se adjunta automáticamente: agregalo después por **Adjuntos por cotización**. La capacidad está apagada por defecto; la carga manual sigue disponible.

Con acceso solo a Solicitudes, podés seguir las cantidades y el avance de cada ítem. Para consultar costos, precios, ofertas, archivos de cotizaciones y datos del proveedor de la OC necesitás los permisos de Compras correspondientes. Esto también se aplica al buscar o descargar archivos desde Documentos.

Si alguien cambió la solicitud mientras la tenías abierta, recargá la ficha y compará cantidades y partidas antes de guardar, enviar, devolver o anular. Para cotizar y adjudicar, la empresa de la solicitud y la obra deben seguir activas.

En el detalle de la SC, cada OC muestra los ítems asignados, su estado y el **Próximo paso**. Si tenés permiso de consulta de órdenes, también ves el proveedor, el importe de esa OC y el enlace a la ficha. **Oferta completa con impuestos** es el valor de todo lo cotizado por el proveedor, que puede superar lo adjudicado. **Enviada** indica envío a Compras, no una OC pendiente de aprobación. **Completada** no acredita facturación ni pago. En celular se ve también **Vigencia** y **Adjuntos por cotización**. Las ofertas y sus adjuntos continúan disponibles para consulta al completar la SC; esto no habilita edición ni nueva adjudicación.

### Preparar una solicitud por audio

Si está habilitado, **Nueva solicitud → Dictar solicitud** permite grabar hasta 60 segundos, elegir un audio WebM/MP4/WAV de hasta 3 MiB o escribir el pedido. **Transcribir audio** lo envía al proveedor de IA configurado; Bloqer no guarda el audio ni la transcripción. Podés escucharlo y corregir el texto. Confirmá **Revisé el texto: refleja mi pedido** y elegí **Preparar renglones**.

Revisá la propuesta: las cantidades y unidades desconocidas quedan pendientes; una fecha relativa, como «el viernes», requiere que elijas una fecha concreta. **Usar propuesta y completar** reemplaza los renglones, la fecha y las observaciones del formulario actual. Elegí la partida EDT, completá descripción, cantidad, unidad y fecha requerida y marcá la revisión final. Cualquier edición exige revisar de nuevo. **Guardar borrador** crea una SC en Borrador; **Enviar solicitud** a Compras sigue siendo una acción posterior. No se adjudica ni aprueba automáticamente.

Si falta permiso de micrófono o falla el procesamiento, podés elegir un archivo o escribir el pedido. **Cancelar procesamiento** descarta respuestas tardías; **Continuar manualmente** vuelve al formulario previo. Al cerrar el asistente se pierde la transcripción no guardada. La función puede estar deshabilitada; el formulario manual sigue disponible.

Si cancelás una nueva grabación o el dispositivo deniega el permiso, quedan disponibles el audio, el texto corregido y la propuesta que ya tenías en **Dictar solicitud**. Un corte del micrófono también conserva ese material. En una primera toma podés escuchar el fragmento recuperado antes de transcribirlo.

**Del capataz al jefe de obra.** Al guardar, el capataz anota el número **SC** que aparece en el título. El jefe de obra abre **Solicitudes de compra** en la misma obra con su usuario, elige **Borrador**, busca ese número y selecciona **Detalle** o **Ver solicitud**. En la ficha compara el número, el solicitante y, por cada renglón, la partida EDT, el material, la cantidad y la unidad. Un renglón histórico sin partida muestra **Sin partida registrada**. Para terminar la revisión alcanza con comprobar que la solicitud sigue en **Borrador**.

### 9.1.1 Oferta vencida, compra ya pagada o unidad incorrecta

En el detalle de la solicitud, desplegá **Oferta vencida, compra ya pagada o unidad incorrecta** y abrí **Consultar el procedimiento de Compras**. Primero confirmá con Obra si el material todavía se necesita, ya se recibió o ya se pagó.

| Situación | Cómo proceder | Qué cotejar antes de dar el caso por resuelto |
|---|---|---|
| Falta comprar y la oferta venció | Pedí al proveedor precio, condiciones y vigencia actuales por escrito. Si la cotización permite **Editar cotización**, cargá los datos reconfirmados, conservá el respaldo y volvé a comparar. Si está usada por una OC activa, revisá primero esa orden. | En la nueva OC verificá proveedor, renglones, moneda, precio y fecha de adjudicación. El vencimiento anterior o la fecha de la propuesta del proveedor no son la fecha de emisión de esa OC. |
| Ya recibieron o pagaron | Desde la SC seguí la OC, el remito o conformidad y las **Facturas vinculadas**. Buscá también en las facturas del proyecto por proveedor y número fiscal. Finanzas coteja renglones, moneda, total, fecha, cuenta por pagar y sus pagos o créditos aplicados. Tesorería coteja la transferencia con la cuenta y el débito del extracto. | Conservá las referencias de recepción, factura, pago y conciliación. El código FP es interno. Para acreditar pago hacen falta el monto aplicado y su respaldo bancario. Un saldo cero también puede provenir de una nota de crédito. |
| La unidad de una SC cotizada es incorrecta | Verificá qué cantidad y unidad necesita Obra y revisá las OC vinculadas. Si la necesidad continúa y la SC admite **Anular**, sin OC activas, anulá la original y cargá **Nueva solicitud** con la cantidad acreditada en la unidad correcta. Anotá el número anterior en las notas y pedí ofertas en la nueva unidad. | La SC original conserva sus líneas y cotizaciones. Una OC activa, incluso en borrador, bloquea la anulación. Si ya recibieron, facturaron o pagaron, reuní la cadena antes de decidir una corrección. Para barras y kg usá cantidad medida o equivalencia documentada del material. |

**Precio de referencia.** La SC y la comparación de ofertas muestran el precio presupuestado cuando pueden cotejar la unidad del renglón con la de su insumo o partida al enviar la solicitud. Si el presupuesto está por kg y la solicitud por barra, la referencia queda vacía. También queda vacía si una edición posterior del presupuesto impide comprobar la unidad original. El precio que informó el proveedor se conserva en su oferta.

**Pago hecho por fuera de Bloqer.** Con factura, remito o conformidad y constancia bancaria, Finanzas y Tesorería identifican qué registros existen y cuáles faltan. Si el circuito vigente admite registrar el comprobante faltante, usá su fecha real y cotejá el saldo y el extracto. Un débito aislado sin respaldo suficiente queda pendiente de identificar. Un ajuste de conciliación no aplica un pago a la cuenta por pagar.

**Regularizar una factura con documentos posteriores.** Desde **Finanzas de obra → Proveedores → Facturas de proveedor** abrí la factura original y desplegá **Regularizar esta compra**. Compras coteja OC, remito, unidad y cantidad real. Finanzas coteja comprobante, CxP, notas y pagos. Registrá el **Motivo de la corrección** y un **Documento de respaldo** identificable. Los archivos originales siguen disponibles en la ficha donde se cargaron.

1. Si hay un pago real, Tesorería verifica la cuenta y el extracto. Los pagos confirmados y las notas emitidas bloquean la anulación. Un apunte erróneo se revierte desde su ficha con motivo y permisos vigentes. Un movimiento conciliado requiere revisar la conciliación y un asiento contabilizado requiere la reversión contable correspondiente. Un débito sin acreditar queda pendiente de identificar.
2. Elegí **Anular y preparar reemplazo**. Si la factura ya se anuló, elegí **Preparar reemplazo**. En un período abierto, la operación conserva la FP original y prepara un borrador enlazado. Para usar un **Borrador de reemplazo existente** de la misma obra, empresa, proveedor y moneda, ingresá su FP, elegí **Revisar borrador** y cotejá fecha e importe. Una OC de origen que se sustituye requiere su reversión previa por Compras. Reintentar recupera el mismo reemplazo.
3. En el borrador elegí **Editar** o **Editar reparto**, cotejá las fechas reales, los renglones, la moneda y la referencia fiscal con el original. Adjuntá el respaldo nuevo cuando corresponda. **Emitir factura** genera su propia CxP. En **Regularización histórica**, ambos comprobantes tienen un enlace a su contraparte, con motivo y respaldo. Cotejá la CxP anulada, la deuda vigente y el saldo de la cuenta de Tesorería. El remito sigue confirmado si respalda las unidades facturadas. Si la unidad física era incorrecta, Compras y Depósito documentan la cantidad medida y revierten sólo los documentos incorrectos en orden inverso, respetando consumos de stock y documentos posteriores.

En una factura de varias OC, el desglose por renglón y la percepción de cada orden se revisan en **Editar reparto**. Conservá las entregas y los pagos que reflejan hechos reales.

### 9.1.1 Respuestas de proveedores por enlace (opcional)

Disponible sólo cuando se habilita esta capacidad; permanece apagada por defecto. En el detalle de una SC **Enviada**, abrí **Enlaces a proveedores → Respuestas por enlace**, elegí **Proveedor** y pulsá **Crear enlace**. Revisá **qué vas a compartir** y los ítems antes de **Copiar enlace**. Se comparte empresa, obra, código SC, proveedor y descripción/cantidad/unidad; no se comparten presupuesto, otras ofertas ni documentos internos.

Compartilo manualmente con el proveedor. **Quien tenga el enlace puede usarlo**, sin iniciar sesión: vence en siete días y se puede **Revocar enlace**. No se envían mensajes automáticamente. El enlace completo sólo se muestra al crearlo. Crear otro para ese proveedor/SC revoca el anterior pendiente; si ya respondió, la evidencia se conserva.

El proveedor abre `/cotizar/<invitación>`, completa moneda, precios con/sin IVA, percepción IIBB (0 si no corresponde), plazo, vigencia y todos los renglones. Puede indicar **Cotizado**, **No cotizado** o **Bonificado**, sin cambiar cantidades/unidades. Debe existir al menos un importe positivo. **Revisar respuesta** permite comprobar los datos; **Volver a editar** corrige; **Confirmar y enviar respuesta** guarda una única respuesta. Un reintento idéntico no la duplica. No hay adjuntos ni IA en este formulario.

Compras vuelve a la SC y pulsa **Revisar respuesta**. Puede ajustar los datos para la cotización y debe completar el tipo de cambio si la moneda no es ARS. Después de **Revisar respuesta**, **Incorporar cotización** genera una cotización recibida en la comparación existente. No adjudica ni crea una OC. La respuesta original y quién la incorporó se conservan. **Ver respuesta original** permite consultar la evidencia sin las correcciones de Compras, incluso después de incorporarla. Vencimiento/revocación no borran evidencia recibida; si cambió la solicitud, pedí una nueva respuesta. Si el enlace deja de estar disponible, verificá también permisos del emisor, acceso a la obra, estado del proveedor y que la SC siga Enviada.

### 9.2 Procedimiento — Orden de compra (OC)

Antes de enviar, aprobar, confirmar, devolver o anular, revisá el proveedor, la moneda y el total. Si cambió la versión de la orden o el paso ahora compromete un costo que antes no se indicaba, recargá la ficha y revisá el cambio antes de volver a actuar. **Enviar a aprobación** avisa cuando el envío también confirma la orden y compromete el costo.

El jefe de obra con permiso de edición de Compras puede usar **Nueva OC** y elegir un proveedor activo de la organización aunque no tenga acceso al Directorio completo. El selector también está disponible al editar un borrador y al cotizar una solicitud. Si falla la preparación de una orden nueva, el listado sigue disponible.

Al elegir **Producto** en una línea nueva, **Unidad** toma la del catálogo, por ejemplo «bolsa». Si ya habías indicado otra unidad, elegí la del producto en la lista y revisá la cantidad y el precio por unidad antes de guardar.

Desde el listado, **Exportar → Excel / PDF** conserva la búsqueda y el estado elegidos. **Activas** excluye las anuladas. Los importes identifican su moneda original; ver §13.2 para los límites de descarga.

**Próximo paso**, visible en escritorio y celular, explica qué revisar y qué área interviene según el estado de la OC. Un borrador todavía no fue enviado; una orden pendiente de aprobación requiere revisión de un aprobador habilitado; una aprobada requiere confirmar al proveedor. En recepción parcial se revisa el saldo físico y, en recibida, facturas y pagos: **Recibida no significa pagada**. Es orientación de lectura; no agrega acciones, permisos ni cambia las políticas.

La cabecera identifica código de OC y proveedor. **Ver solicitud de origen** lleva a la SC vinculada cuando existe; no se deduce la procedencia por el texto de las notas.

**Envío oficial individual:** **WhatsApp y seguimiento** abre preparación e historial de esta OC. Requiere permiso de edición, OC aprobada/confirmada/recibida, canal habilitado y consentimiento del proveedor. Consultá primero el historial. Completá nombre/idioma y **Consultar plantilla aprobada**; este corte admite encabezado Documento, variables numeradas y pie opcional, sin botones. Completá las variables y usá **Preparar PDF y revisar**. Se guarda una copia privada, todavía sin enviar.

En **Revisar entrega**, comprobá teléfono, mensaje y **Ver PDF guardado**. Marcá la confirmación y pulsá **Confirmar envío por WhatsApp**. **Actualizar seguimiento** distingue preparado, aceptado, entregado, leído, rechazo e incertidumbre. Solo un rechazo confirmado permite **Confirmar reintento**. Si está en proceso o incierto, no vuelvas a enviarlo: el administrador revisa estados pendientes (§22). **Volver al historial**, **Anteriores / Más entregas** y **Revisar entrega** permiten recuperar cada original e intento; la URL de revisión se conserva al recargar. Si la fuente cambió, revisá el historial antes de preparar otra entrega.

**Aviso a un aprobador:** para una OC pendiente, **Avisar aprobación por WhatsApp** abre `/proyectos/[id]/ordenes-compra/[poId]/whatsapp/aprobacion`. También se puede consultar después desde **WhatsApp y seguimiento → Avisos de aprobación e historial**. Elegí un **Aprobador** con consentimiento y acceso vigente; **Aprobadores anteriores / Más aprobadores** permite recorrer la audiencia. No alcanza tener teléfono ni haber recibido una notificación antigua: se comprueban membresía, obra, política de monto y segregación actuales.

Indicá nombre/idioma y **Consultar plantilla aprobada**. **Plantilla requerida en Meta** muestra el patrón de URL: cuerpo con variables numeradas, pie opcional y un único botón hacia Bloqer, sin encabezado. **Preparar aviso y revisar** todavía no envía. Comprobá teléfono, mensaje y enlace; marcá la confirmación y usá **Confirmar aviso por WhatsApp**. El destinatario inicia sesión y aprueba o devuelve desde la OC con sus permisos; ni abrir el enlace ni leer el aviso aprueba la compra.

**Historial de avisos de aprobación** conserva todos los intentos; **Actualizar historial**, **Revisar aviso** y **Actualizar seguimiento** recuperan el resultado. Una notificación con aviso vigente reutiliza su entrega incluso desde otro navegador. Una aprobación resuelta o revocación detectada antes del envío cancela el aviso. **Descartar aviso sin enviar** permite reemplazar una preparación sin actividad o un rechazo confirmado; nunca un envío aceptado, incierto o en proceso. Solo el rechazo ofrece **Confirmar reintento del aviso**. Este corte avisa aprobaciones de OC con confirmación explícita: no agrega automatismos al enviar la OC a aprobación ni cambia el correo/resumen diario.

**PDF individual para el proveedor:** en la ficha, **PDF para proveedor** abre la preparación del documento. **Preparando PDF…** cambia a **PDF listo para revisar**, con el nombre del archivo. Usá **Ver PDF** para revisar emisor/proveedor, obra, fechas, moneda, renglones, descuentos, impuestos y total. **Descargar PDF** guarda el archivo. **Mensaje para el proveedor** permite editar el texto sugerido antes de **Copiar mensaje** o **Compartir archivo**. El mensaje se prepara solo en este diálogo; no se guarda como comunicación enviada. Si el dispositivo admite compartir archivos, **Compartir archivo** abre sus opciones con PDF y texto: comprobá que la aplicación elegida incluya ambos, elegí el destinatario y completá allí el envío. Si no aparece esa opción, copiá el mensaje, descargá y adjuntá el PDF a tu correo o WhatsApp. Si copiar falla, podés seleccionar el texto manualmente. **Qué contiene el archivo** despliega su alcance. **Cerrar** vuelve a la ficha y, si todavía se preparaba el PDF, interrumpe la espera.

El PDF conserva el estado de la OC y advierte si es **BORRADOR**, **PENDIENTE DE APROBACIÓN**, **APROBADA INTERNAMENTE** pendiente de confirmación o **ANULADA**. No incluye notas, imputaciones EDT/APU, referencias presupuestarias, desvíos, FX ni aprobadores internos. Descargar o compartir no confirma la OC ni registra que el proveedor recibió o aceptó el pedido. **Confirmar al proveedor** sigue siendo la acción operativa que genera Comprometido; por sí sola tampoco acredita entrega de un mensaje. El PDF individual se prepara desde la ficha; **Exportar** en el listado descarga un listado.

**Ruta:** Compras → **Órdenes de compra**

**Estados en pantalla:** Borrador → Pend. aprobación → Aprobada → Confirmada → Recepción parcial / Recibida · Anulada.  
**Enum:** `DRAFT → SUBMITTED → APPROVED → CONFIRMED → PARTIALLY_RECEIVED / RECEIVED` (o `CANCELLED`).  
En el **detalle** de la OC, debajo del título, hay una **pista de proceso** (Borrador → Aprobar → Confirmar → Recibir → Facturar → Pagar) derivada del estado y de recepción/factura/CxP; el badge de estado se mantiene. Atajos (autorizar y comprometer / aprobar y confirmar) marcan los pasos salteados como hechos. Si ya hay factura emitida pero todavía queda monto por facturar, el paso actual sigue en **Facturar** (no salta a Pagar).

1. **Nueva OC** desde Compras o el listado de órdenes. En escritorio se abre una ventana (`?create=1`) y en celular la página `/proyectos/[id]/ordenes-compra/nueva`.
   - Verificá la **empresa y la obra** del encabezado. Si la empresa no admite órdenes directas, elegí **Nueva solicitud** con el permiso correspondiente. Buscá el **Proveedor** por razón social o nombre de fantasía. **Emisión** propone hoy y se puede corregir. Completá **Entrega prevista** si la conocés. Elegí **Moneda** antes de cargar precios. Para moneda extranjera ingresá el tipo de cambio manual.
   - Si la obra tiene insumos de análisis de precios unitarios (APU), abrí **Desde presupuesto**. Buscá por insumo o partida, marcá uno o varios y agregalos a la orden. La selección se mantiene al cambiar la búsqueda. Solo se asocian productos activos del catálogo que podés consultar en esa empresa. Revisá descripción, unidad, cantidad y precio. Se propone el faltante positivo y el precio de la misma moneda. En Mano de obra y Equipos se consideran también las cantidades facturadas netas de notas. Si no hay faltante positivo o aparece **Cantidad a definir** por información insuficiente, completá la cantidad. Usá **Cambiar** para revisar la partida, el insumo y el producto asociado. Agregar insumos conserva las líneas manuales. Si cambiás la partida de un insumo o lo quitás, revisá los datos antes de continuar. Se limpian las sugerencias del insumo y la justificación anterior. Se mantiene el tipo de costo elegido a mano.
   - Para cargar a mano, elegí una **Partida EDT** de último nivel. Para gastos generales usá la partida de indirectos. **Insumo APU** aparece cuando la partida tiene insumos. Si tenés catálogo, al elegir **Producto** se sugieren descripción y unidad. Completá los datos y usá **Agregar línea** para sumar otra. El botón **Ref.** permite copiar el precio del insumo cuando coinciden la moneda y la unidad. El total de una partida global (`gl`) no es un precio unitario.
   - En **Nueva OC** y **Editar**, al cambiar de insumo se reemplazan las referencias, el precio sugerido y la justificación del desvío anterior. Revisá el producto antes de guardar. Si el nuevo insumo no tiene producto asociado, su recepción no genera un ingreso de stock.
   - **Saldo para esta línea** ajusta la cantidad según el precio neto de descuento. Descuenta del presupuesto de la partida el costo devengado, los compromisos abiertos y los demás renglones de esa partida en la OC. Completá esos renglones primero. El redondeo puede dejar un remanente.
   - **Saldo proyectado** incluye también la línea que estás editando. Usa los importes netos de descuentos, sin IVA ni IIBB. Si queda negativo, revisá los costos. El aviso permite continuar [D-095]. Si faltan permisos o datos comparables, el sistema indica que el saldo no está disponible.
   - Abrí el renglón de **tipo de costo · IVA · Dto.** para corregir esos valores. Si corresponde, completá **Justificación desvío** antes de enviar a aprobación. En **Descuento general** ingresá el porcentaje y usá **Aplicar a todas**. Usá de 0 a 100 %. Cero quita los descuentos de las líneas. Si aparece **Revisar descuento**, corregí el renglón indicado para volver a ver el total. Revisá subtotal, IVA, percepción IIBB (alícuota editable, inicialmente 3% sobre el neto [D-112]) y total. La alícuota de IIBB admite cero o valores positivos. Si la cotización de origen tiene una tasa negativa, revisala antes de adjudicar.
   - Si el total con impuestos alcanza el umbral en pesos, elegí **Continuar como solicitud**. En moneda extranjera se usa la cotización ingresada. Revisá los ítems y la **Fecha requerida**, que toma la entrega prevista si la cargaste. El proveedor y los precios se definen al cotizar. **Volver a la orden** conserva la carga. **Crear solicitud en borrador** guarda únicamente la solicitud. Las emergencias dependen del permiso, la política y el motivo documentado.
   - Podés desplegar **Notas** y, si tenés permiso, **Motivo de emergencia**. **Crear orden de compra** genera un borrador. Cambiar el tamaño de la ventana conserva los datos del formulario abierto. Cerrarlo o recargar la página puede descartarlos. Si cambió la empresa desde que abriste la pantalla, volvé a abrir Nueva OC y verificá el encabezado antes de cargar de nuevo.
   - Una solicitud de compra (SC) adjudicada puede generar una o más órdenes por proveedor. En **Editar** se mantienen el proveedor y los ítems de la adjudicación. Podés ajustar cantidades y precios dentro del techo de la cotización. La alícuota IIBB se copia de la cotización.
2. **Varias OC desde una SC** ([BR-PUR-024]). Cada orden conserva sus recepciones y su seguimiento. Podés facturar y pagar por separado. Si el proveedor emite una sola factura en ARS por varias órdenes de la misma empresa y obra, usá **Nueva factura → Con OC** (§12). La factura genera una única cuenta por pagar. Anular una orden libera sólo sus ítems en la solicitud.
3. **Listado OC — buscador + filtro de estado** ([D-096]): arriba del listado hay un buscador (código, proveedor, aprobador) y botones **Activas / Borrador / Pend. aprobación / Aprobada / Confirmada / Recep. parcial / Recibida / Anulada** con contador por estado. **Activas** (por defecto) oculta las anuladas; el chip **Anulada** las muestra. En la tabla desktop, **Código** y **Total** se ordenan con el ícono ↑↓. Los deep-links históricos `?status=` siguen funcionando como estado inicial (por ejemplo desde **Pendientes** o el tablero).
4. **Enviar a aprobación** → `SUBMITTED` (aprobadores: Pendientes + campana). Si quien envía puede aprobar y la OC no es de alto nivel, puede auto-aprobarse; con política [D-107] ON esa auto-aprobación deja la OC **Confirmada**.
5. Aprobador: **Aprobar** → `APPROVED` (control interno; badge outline = todavía no reserva $), o **Devolver a borrador** con **motivo obligatorio**. Con política **Al aprobar, confirmar** ([D-107]) ON y OC no alto nivel, el botón dice **Aprobar y comprometer** y deja `CONFIRMED` (Comprometido). Quien puede confirmar la ve en **Pendientes** (etapa Confirmar) solo si quedó Aprobada; campana de “OC aprobada” llega a origen + quien confirma (si auto-confirmó, llega aviso de confirmada, no “pendiente confirmar”).
6. **Confirmar al proveedor** → `CONFIRMED` = **comprometido** en EDT y costos (badge primary = ya reserva $).
7. **Autorizar y comprometer** ([D-105]/[D-106]) se habilita en **Configuración → Políticas → Compras → Atajos operativos**. Para órdenes de nivel estándar pueden usarlo los perfiles habilitados, incluido el jefe de proyecto. Si la orden exige aprobación de alto nivel, interviene un propietario o administrador autorizado. Se mantiene la separación entre quien origina y quien aprueba cuando corresponde. Si **Aprobar y comprometer** ya resuelve ambos pasos, la ficha ofrece una sola acción equivalente.
8. **Al aprobar, confirmar** ([D-107]): política en **Atajos operativos** (apagada por defecto). Con ON, aprobar una OC **no** de alto nivel la deja Confirmada = Comprometido (sin card «Confirmar» en Pendientes). Alto nivel no auto-confirma.
9. **Al recibir, borrador de factura** ([D-108]): política en **Atajos operativos** (apagada por defecto). Al confirmar recepción se crea un **borrador** de factura (no CxP). Si falla, la recepción igual queda confirmada y se muestra aviso en pantalla. Emitir sigue creando Devengado + CxP.
10. **Registrar recepción** (parcial o total). Quien puede recibir (Compras / Depósito / PM) la ve en **Pendientes** con botón **Recibir** (abre `…/recepciones/nueva`, o el borrador existente). La campana de confirmación avisa “Ya se puede registrar la recepción” con CTA **Registrar recepción** a la misma ficha.
11. **Entrega prevista vencida sin recepción** ([BR-PUR-018] · [D-097]): mientras la OC esté `CONFIRMED` o `PARTIALLY_RECEIVED` con `expectedDeliveryDate` pasada, en el listado y en **Pendientes** aparece el badge rojo **Vencida N d** junto a **Entrega prevista**. Se envía notificación diaria a quien puede recepcionar con deep-link al form (CTA **Registrar recepción**), CC OWNER/ADMIN, dedup 7 días. Ajustable con `deliveryOverdueGraceDays` y toggle `deliveryAlertsEnabled` por empresa.
12. En **Facturación de la OC**, elegí **Registrar factura** para iniciar un borrador o **Completar factura** para abrir uno existente. Las cantidades vinculadas pueden seguir pendientes aunque la diferencia de importes sea cero.
    - **Actualizar borrador** incorpora lo pendiente a un borrador automático sin ediciones guardadas. Si sólo hay un borrador manual o de varias órdenes y aún queda saldo, **Registrar saldo pendiente** crea otro borrador sin volver a reservar lo incluido en el anterior. Si el borrador cambió mientras consultabas la pantalla, volvé a abrir la OC.
    - Si Finanzas ya guardó una edición del borrador automático, la recepción siguiente conserva el borrador y avisa que hay que completarlo manualmente desde su ficha. Los borradores automáticos sin ediciones guardadas pueden ampliarse con las nuevas cantidades ([D-145]).
    - Si aparece el aviso de **líneas sin vínculo a un ítem de esta OC**, los importes están incluidos, pero esas cantidades no se concilian por línea. Revisá los comprobantes antes de registrar o actualizar otra factura. Una OC que ya forma parte de una factura de varias órdenes en borrador o emitida exige vincular los renglones para facturar el remanente.
    - En una factura generada automáticamente desde OC, las líneas deben conservar su vínculo de origen para guardar o emitir. Si un borrador histórico lo perdió, requiere revisión: el sistema no infiere la relación por descripción o importe ni crea deuda hasta completar ese control.
13. **Pendientes → Compras → Facturar** cuenta las OC con cantidades recibidas pendientes de emisión. Requiere CxP habilitado y `EDIT AP`. **Registrar factura** abre la OC con el panel destacado (`?siguiente=facturar`). Cuando hay varios borradores, **Revisar borradores** lleva a la OC para que elijas la factura por código. Si un solo borrador agrupa varias OC, **Completar factura** abre ese mismo borrador desde cada una. Al emitir quedan pendientes sólo las órdenes con cantidades por facturar. Al anular se vuelven a evaluar las cantidades recibidas. **Campo** usa el mismo recuento. La **alerta diaria** ([BR-PUR-020] · [D-097]) se detiene con la primera factura emitida de la OC, aunque sea parcial. Usa `receiptToInvoiceSlaDays` desde la primera recepción confirmada (valor inicial **5**) y la configuración `receiptToInvoiceAlertsEnabled` de la empresa.
14. Desvíos de precio vs referencia: la ficha **siempre** muestra **Ref. presup.** y **Desvío** por línea (también en celular). Si el PU **supera** el referencial según los umbrales de políticas, pide **Justificación desvío** en **Editar**. El aviso **Justificación pendiente en** identifica cada línea y su causa: precio sobre referencia, unidad distinta o falta de referencia presupuestaria. Sin referencia no se puede calcular un porcentaje de desvío; revisá unidad e insumo APU y explicá el motivo en ese campo cuando corresponda. No cambies precios para evitar el control. Comprar por debajo no exige nota (el % sale en verde). Partida en **global** vs línea física: Ref. = —; **Partida global: su total no es un precio unitario**; no bloquea por desvío unitario. En **Editar** cada línea muestra PU · Ref · Desvío. Sin referencial comparable (APU y costo dir. /u en cero, unidad física) sí pide justificación. Un mensaje de falta de permisos requiere intervención de un usuario autorizado, no otra justificación. El caminito: [`guides/assets/flujos/mapa-flujo-desvio-oc-si-no.png`](./guides/assets/flujos/mapa-flujo-desvio-oc-si-no.png).

![Bloqer — Desvío de OC: si esto, entonces aquello](./guides/assets/flujos/mapa-flujo-desvio-oc-si-no.png)
15. **OC directa** (sin SC): solo si la política de compras lo habilita; umbrales altos pueden exigir motivo de emergencia (`OWNER`/`ADMIN`).

| Hito | Impacto |
|------|---------|
| APPROVED | Control interno / segregación |
| CONFIRMED | **Comprometido** |
| Recepción | Stock + cantidades recibidas (**no** crea CxP sola) |
| Factura proveedor **emitida** | **Devengado** + CxP (+ auto-DRAFT contable) |

<!-- capture:26 oc-confirmada-con-links -->
![Bloqer — OC confirmada con links](./guides/assets/screenshots/26-oc-confirmada-con-links.png)

*OC confirmada con links.*

### 9.2.1 Cerrar el saldo y reabrir una OC

En el detalle de una OC confirmada o parcialmente recibida, **Revisar cierre de saldo** permite a OWNER/ADMIN cerrar todo el saldo no recibido. Si todavía esperás una parte, mantené la OC abierta. Requiere Compras y AP habilitados, permisos vigentes, obra activa y la política de aprobación sobre el importe original. No permite cerrar una parte elegida del remanente.

1. Revisá cantidades originales, recibidas, retenidas y desistidas; importes original/vigente/liberado y facturas, notas y obligaciones. Si hay recepciones en borrador, confirmalas o anulalas por su circuito antes de continuar. Con una factura activa de varias órdenes, se muestran el importe de esta OC sin percepciones, el total de la factura y el saldo compartido. El cierre y la reapertura quedan bloqueados mientras siga activa. Contá la deuda una sola vez.
2. Escribí el **Motivo de cierre**, marcá que revisaste los importes y que la acción no elimina deuda y elegí **Cerrar todo el saldo**. Si cambió un documento o la política, actualizá la revisión.
3. **Saldo cerrado** es una condición independiente: no afirma recepción completa ni pago. Mantiene cantidades, precios, impuestos, FX y documento original, stock, facturas, notas y pagos. Reduce compromiso vigente y pendiente de entrega; los faltantes de materiales/recursos pueden volver a aparecer. Los pendientes de facturación y pago continúan. Mientras el saldo está cerrado, este panel reemplaza la barra de progreso que indica Recibir; al reabrir vuelve la barra habitual. La facturación y los pagos siguen en sus secciones.
4. Para una entrega tardía o anular una recepción confirmada: **Revisar reapertura**, motivo y **Reabrir todo el saldo**. Se restaura el compromiso original y se conserva lo recibido; después usá el circuito habitual de recepción. Una nueva vez que cierres crea otro antecedente.
5. Si falta respuesta, usá **Recuperar resultado**. Se conserva la clave de la operación durante la sesión de esa pestaña para comprobar el resultado sin duplicarlo. El **Historial de cierres y reaperturas** muestra autores, fechas y motivos.

La adjudicación de la SC permanece; si necesitás reemplazar la compra, creá una nueva SC u OC directa con los controles habituales. No se reabre automáticamente por una nota de crédito. El PDF mantiene el original y agrega una sección factual del cierre, sin motivos internos ni aceptación implícita del proveedor. Compartir sigue siendo una acción explícita.

Los reportes de situación vigente usan el compromiso retenido. Las curvas registran el ajuste en la fecha real del cierre/reapertura; un filtro por emisión sigue siendo una cohorte de documentos, no un corte histórico. La asignación de facturas conserva su grano y pesos originales.

### 9.3 Procedimiento — Recepciones

Cada borrador reserva cantidades de su orden, proveedor, empresa y obra. Si aparece **Revisá las recepciones**, elegí **Volver a Compras** y pedile a un administrador que coteje la orden con las recepciones. Esperá la revisión antes de cargar otro remito. El asistente también frena la consulta si no puede verificar las reservas.

Abrí **Compras → Recepciones** (`/proyectos/[id]/recepciones`). Para encontrar una entrega, buscá por recepción (RC), OC, proveedor, empresa visible o responsable. Elegí **Todas**, **Borradores**, **Confirmadas** o **Anuladas**. Los contadores corresponden a esa búsqueda. **Limpiar filtros** recupera el historial. **Tabla** y **Tarjetas** permiten abrir la recepción y la **OC de origen** por separado. **Exportar → Excel / PDF** conserva los filtros aplicados y muestra la empresa en el consolidado de una obra compartida. Ver §13.2.

1. En una obra activa y con permiso de recepción, elegí **Nueva recepción**. Buscá la OC por código o proveedor. En el consolidado también podés buscar por empresa. Verificá la empresa junto al número antes de usar **Recibir** o **Retomar borrador**. Se ofrecen órdenes confirmadas o parciales con saldo abierto.
2. También podés empezar en **Compras → Por recibir** con **Recibir** o **Recibir saldo**, en **Pendientes** con **Recibir**, en la campana con **Registrar recepción** o en la OC con **Registrar recepción** o **Continuar recepción**. Todos los caminos retoman el mismo borrador si existe. Si encontrás varios borradores históricos, cotejalos antes de anular los duplicados. El pendiente ya descuenta lo reservado por los demás borradores.
3. Revisá proveedor, obra, fecha y **¿Qué llegó?**. La carga manual nueva propone el saldo completo. En una entrega parcial, ajustá **Recibido ahora** o usá **Poner en cero** y completá solo lo que llegó. **Completar todo** vuelve a cargar los pendientes. En órdenes con varios ítems, **Omitir** pone una cantidad en cero y **Todo** la completa. Los renglones repetidos de un mismo ítem mantienen sus cantidades y observaciones por separado, comparten saldo y se editan individualmente.
4. **Queda** muestra el saldo por ítem y unidad con hasta cuatro decimales. Si pediste 10 bolsas y recibiste 4, quedan 6 para la próxima entrega. Un exceso se señala antes de guardar. Rige la tolerancia de la empresa. Al reabrir, las líneas omitidas siguen en cero.
5. Usá **Adjuntar foto o remito** y **Notas de la entrega** cuando corresponda. En el celular, revisá al pie de la carga la OC, el alcance de la entrega y el depósito si hay ingreso a stock. Con un solo ítem vas a ver cuánto recibís y cuánto queda en su unidad. Con varios, **Con saldo pendiente** cuenta los ítems que todavía esperan una entrega, incluidos los parciales. **Elegir depósito** te lleva al selector. **Guardar borrador** permite revisar la recepción y todavía no ingresa stock. Si alguien modificó la ficha, recargá y revisá la última versión antes de volver a guardar, confirmar o anular. Si perdés señal durante la carga, mantené abierta la pestaña y conservá la foto o el remito en tu dispositivo. Al reconectar revisá la cantidad y guardá el borrador. Cerrar la pestaña antes de guardar puede perder los datos y adjuntos de la recepción.
6. Al recibir productos de inventario, elegí **Depósito destino** de la empresa de la OC, general o de esa obra. Podés guardar sin depósito. Si no aparece uno habilitado, revisá Inventario o pedí acceso. **Confirmar recepción** actualiza la OC y registra el ingreso de productos. Las líneas sin producto asociado no generan stock, aunque el tipo de costo sea Materiales. La unidad del producto debe coincidir con la de la línea (D-130). Una diferencia requiere revisar el origen y no convierte cantidades ni altera históricos.
7. Si hay un hito del proyecto vinculado a la EDT de una línea recibida y está planificado o en curso, queda **Completado** ([D-104] / [BR-SCH-005]). Anular la recepción no reabre el hito. Con la política **Al recibir, crear borrador de factura** activa ([D-108]), se intenta crear el borrador de forma idempotente. **Actualizar borrador** contempla lo recibido pendiente de toda la OC. Hace falta emitir la factura para generar la cuenta por pagar.
8. Las recepciones nuevas conservan su código **RC-NNN** por empresa. Las históricas conservan su identificador. Ni el reintento ni la anulación reutilizan el número. **Anular recepción en borrador** pide confirmación. Para una confirmada, revisá el código, la OC y la reversión de stock antes de elegir **Sí, anular recepción**. **Volver** mantiene la entrega. Se requiere saldo abierto y stock suficiente para revertir el ingreso completo, sumando los renglones del mismo producto y depósito. También se controlan las facturas vinculadas ([D-158]). Si la cantidad, el producto o el depósito del ingreso difieren de la recepción, se bloquea la reversión. Revisá el movimiento y su renglón de origen antes de intentar anular de nuevo.

Para vincular productos nuevos a una solicitud o a una OC, comprobá que sigan activos en el catálogo de la empresa. Al confirmar una entrada a stock, Bloqer vuelve a verificar el acceso a Inventario. Si cambia tu acceso a la empresa o a la obra durante la confirmación o la anulación, volvé a abrir la recepción y comprobá su estado. Una entrega sin ingreso a stock puede continuar sin depósito.

**Leer un remito al crear una recepción**

Cuando esté habilitada la lectura, abrí **Leer remito desde archivo**, seleccioná **Archivo de remito** y usá **Leer remito**. **Abrir original seleccionado** permite cotejar los datos. Elegí **Vincular renglón N** o **Excluir de este formulario** para cada renglón. La lectura no asigna ítems ni convierte unidades automáticamente. Confirmá **Revisé el original, las unidades, correspondencias y exclusiones.** y elegí **Aplicar remito al formulario**.

La propuesta reemplaza fecha y cantidades. Completá la fecha si falta. Las líneas excluidas quedan en cero. Marcá **Revisé la fecha, las cantidades y el depósito contra el remito.** Los cambios posteriores en esos datos o quitar el original aplicado exigen otra revisión. Antes de guardar, resolvé la lectura abierta aplicando los datos, con **Usar carga manual y adjuntar original** o con **Cerrar lectura de remito** para descartar esa lectura.

El original aplicado figura en **Foto / remito**. Si falla la carga después de guardar, **Reintentar pendientes** vuelve a subir los archivos sobre la misma recepción. **Ver recepción** abre el borrador guardado. Conservá los archivos en tu equipo hasta verificar la carga. Volver a entrar a Nueva recepción abre ese mismo borrador.

### 9.4 Referencias, disponibilidad y recuperación en Compras

**Si se corta la conexión al guardar una solicitud u orden de compra**, volvé a la misma empresa y obra en ese navegador y usá **Verificar guardado**. Si ya se creó, abrí ese documento. Si no aparece, revisá el listado y reintentá con los mismos datos. Cuando haya adjuntos pendientes de la solicitud, conservá los archivos para completar la carga. Usá **Revisar listado** y después **Empezar otra solicitud** o **Empezar otra orden** sólo para una compra distinta.

El navegador recuerda el intento por cuenta, empresa, obra y tipo de documento. Al cerrar la pestaña se pueden perder los campos sin enviar y los archivos sin subir. Si borraste los datos del sitio, usás navegación privada o cambiaste de dispositivo, consultá el listado antes de volver a cargar.

- **Moneda de la OC** y **Moneda de la cotización** identifican los importes originales. Para moneda extranjera se ingresa el tipo de cambio manual de la operación; adjudicar conserva la moneda y el FX de la oferta. Los controles de monto continúan en ARS según ese FX.
- Si cambiás el tipo de cambio de una OC aprobada al **Confirmar OC**, necesitás poder aprobar el nuevo importe con la segregación vigente (D-129). Si no estás habilitado, el mensaje pide un aprobador y la OC queda intacta; se conserva el FX ingresado en el diálogo para revisar. Un aprobador habilitado puede ingresar ese FX y confirmarla. Con el FX aprobado sin cambios se mantiene el permiso habitual de confirmación.
- Si ya no esperás más entregas, **Revisar cierre de saldo** permite cerrar todo el remanente según §9.2.1 (D-155). Para registrar otra entrega o anular una confirmada, primero revisá la reapertura de la OC.
- **Ref. presup.** identifica moneda y unidad. Solo se compara con la compra si ambas coinciden. Ante moneda diferente o desconocida, el desvío muestra **sin referencia comparable** y pide la **Justificación desvío** vigente; no convierte un presupuesto con un FX supuesto. Esto también se aplica a partidas globales cuando la moneda no es comparable. El saldo queda no calculable con aviso si mezcla compromisos de otras monedas.
- El **Monto est.** de SC conserva la moneda de su base. El estimado presupuestario solo aparece si todos los ítems tienen precios y unidades comparables en una moneda; una base parcial o de monedas distintas no se presenta como total.
- El tablero distingue **Sin cotizaciones recibidas** (sin ofertas Recibidas/Seleccionadas) de la suficiencia por ítem: tener una oferta no demuestra que se alcanzó el mínimo. **Adjudicadas** representa cobertura completa. Las secciones de OC/recepciones y los accesos a informes solo aparecen con sus permisos y módulos.
- Si Facturación o Inventario no están disponibles, la pantalla lo informa: no muestra ceros como si se hubiera consultado ese módulo. Una factura de otra moneda puede seguir consultándose como documento original, pero el resumen monetario mezclado queda no calculable. Si hay una relación inconsistente entre documentos, se requiere revisar el origen antes de generar o emitir una factura.
- En **Facturación de la OC (D-112/D-115)**, recibido, facturado y pendiente se comparan en **neto + IVA**. El **saldo real** indica si la deuda está saldada. Una nota de crédito puede reducirlo sin salida de caja. **Pagado total** incluye pagos efectivos y puede incluir percepciones. Si hay una factura compartida, **Pagado sólo en esta OC** muestra los pagos individuales cuando existen. Consultá el pago común con **Ver C×P de FP-…** según tus permisos. El enlace abre otra pestaña.
- Un borrador reserva lo pendiente para evitar duplicar facturas ([D-108]). Solo las facturas emitidas cubren lo recibido y permiten completar la etapa **Facturar**. Aunque otra factura parcial ya esté saldada, el borrador sigue pendiente de emisión, corrección o anulación según corresponda.
- Para completar el paso de pago también se revisan las **notas de débito emitidas vinculadas** a la OC o a sus facturas: cada una puede tener una deuda propia. No suman cantidades ni cobertura de recepción. Las notas de crédito actúan sobre el saldo de la obligación original; no se presentan como pagos de caja.
- Durante una operación se impiden envíos repetidos. Si falla, el formulario conserva los datos y muestra el error para corregir o reintentar; el diálogo permanece abierto. **Confirmar al proveedor** abre el diálogo y **Confirmar OC** ejecuta la confirmación. Una aprobación que requiere otra persona se explica en la ficha; agregar una justificación no concede permisos.

<!-- capture:27 listado-recepciones -->
![Bloqer — Listado Recepciones](./guides/assets/screenshots/27-listado-recepciones.png)

*Listado Recepciones.*

---

## 10. Subcontratos (nivel proyecto)

**Ruta:** Abastecimiento → **Subcontratos** → `/proyectos/[id]/subcontratos`

### 10.1 Procedimiento

1. **Nuevo subcontrato** (`/proyectos/[id]/subcontratos/nuevo`): elegí subcontratista del directorio (rol **Subcontratista**; buscador por razón social o nombre fantasía), moneda, alcance e imputación a partidas con categoría **SUB** en APU cuando corresponda. **Cada línea del subcontrato debe tener partida EDT** antes de aprobar certificaciones (requerido para la factura AP, [D-055]). Cantidad y precio unitario admiten hasta cuatro decimales; el importe se redondea a dos después de multiplicarlos. **Crear subcontrato** abre su detalle en borrador. **Nuevo subcontrato** y **Editar** requieren permiso de edición.
2. Si aparecen **Ítems con subcontrato en presupuesto**, revisá la moneda de la referencia. **Usar** completa una línea sólo cuando coincide con la moneda del subcontrato. **Moneda no comparable con…** deshabilita esa aplicación: no convierte precios. Podés completar manualmente la línea con el precio pactado en la moneda elegida. En **Editar**, subcontratista y moneda conservan los valores originales y se muestran bloqueados.
3. En el detalle del borrador, **Activar** habilita **+ Certificación**. Completá período, fecha de certificación y cantidades de este período; dejá en cero las líneas que no se certifican. Las cantidades admiten cuatro decimales y el total se muestra en la moneda del subcontrato. Al guardar o editar se abre el detalle de esa certificación (`/proyectos/[id]/subcontratos/[subcontractId]/certificaciones/[certId]`).
4. Ciclo de la certificación: **Borrador** (`DRAFT`) → **Emitir** → **Emitida** (`ISSUED`) → **Aprobar** → **Aprobada** (`APPROVED`), o **Rechazar** → **Rechazada** (`REJECTED`). Se conserva **Emitir**, no hay un paso “Enviar” distinto ([D-131]). Si falta partida EDT en alguna línea del subcontrato, **Aprobar** se rechaza sin crear una factura incompleta. Emitir el certificado todavía no genera deuda.
5. Al **Aprobar**, se genera una **factura de proveedor en borrador**, con las partidas EDT del subcontrato y el subcontratista como destinatario del pago. En el detalle aparece **Revisar y emitir factura** si podés editar AP, o **Ver factura** para consulta. Hay que **emitir esa factura** para crear la CxP y poder pagar. **No** se paga el subcontrato creando una OC ni eligiendo al subcontratista en el gasto genérico. La disponibilidad de factura y CxP depende de permisos y del módulo Cuentas por pagar.
6. Para corregir una certificación **Rechazada**, abrí **Nueva versión**. El nuevo documento conserva la referencia a la rechazada; completá sus datos y cantidades. Si ya tiene una sucesora vigente, aparece **Ver nueva versión** y se abre la existente. La rechazada se conserva como historial.
7. **Anular** pide confirmación. En una certificación **Emitida** o **Aprobada** también exige **Motivo**; en **Borrador** no lo exige. Si la factura vinculada ya fue emitida, primero debe anularse por su circuito financiero. El error se muestra sin dar por anulada la certificación. La anulación del subcontrato también respeta sus certificaciones aprobadas vinculadas.

**Adjuntos:** en el alta, **Adjuntos (opcional)** permite arrastrar, **Seleccionar archivo** o **Tomar foto** (máx. 8 archivos y 45 MB en total). Si falla un adjunto, el subcontrato igual queda creado: reintentá desde el detalle → **Adjuntos**. En **Editar** usá el panel del detalle.

**Guardado y errores:** esperá el resultado mientras aparece **Guardando...** en el formulario o **Procesando…** en una acción. Los formularios conservan los datos ante un error. Si no se pudo comprobar el resultado por una falla de conexión, revisá el documento antes de volver a intentar; no supongas que se guardó ni que se anuló.

### 10.2 Leer la liquidación de la certificación

Una certificación aprobada muestra **Liquidación**: **Sin liquidar**, **Liquidado parcialmente**, **Sin saldo pendiente** o **Vencido**, según sus documentos financieros. **Sin saldo pendiente** también puede resultar de notas de crédito aplicadas; no confirma que haya salido dinero de caja. El pago efectivo se consulta en la factura y Cuentas por pagar.

**No disponible** muestra el motivo cuando no se puede consultar la fuente financiera. No significa saldo cero ni factura ausente. Revisá tus permisos y la disponibilidad de Cuentas por pagar antes de intentar continuar.

![Bloqer — Subcontrato: si esto, entonces aquello](./guides/assets/flujos/mapa-flujo-subcontrato-si-no.png)

*Caminito de subcontrato: no es OC. Si no se aprueba o no se emite la factura, no hay CxP.*

![Bloqer — Subcontrato hasta el pago](./guides/assets/laminas/mapa-subcontrato.png)

*Lámina: certificar el paquete → factura AP → CxP → pagar.*

<!-- capture:28 cert-subcontrato-con-factura -->
![Bloqer — Cert. subcontrato con factura](./guides/assets/screenshots/28-cert-subcontrato-con-factura.png)

*Cert. subcontrato con factura.*

> **Limitación:** retenciones y anticipos de subcontrato **no** están modelados como entidad separada.

---

## 11. Certificaciones al cliente (nivel proyecto)

**Ruta:** Contratos y certificaciones → **Certificaciones de cliente** → `/proyectos/[id]/certificaciones`

### 11.1 Elegir el presupuesto para certificar

En **Certificaciones de cliente**, un administrador o propietario de la obra activa elige la modalidad y pulsa **Confirmar modalidad**. La elección abarca todas las certificaciones de cliente del proyecto. También podés consultarla en la ficha de la obra, en **Datos del proyecto → Modalidad de certificación**.

- **Cotización de Bloqer** permite certificar con las partidas y precios de venta de presupuestos aprobados o cerrados, incluidos los adicionales. Continuá en §11.2.
- **Presupuesto oficial** permite certificar con la oferta adjudicada por el comitente. La obra conserva el presupuesto interno para costos, compras y avance físico. Un adicional del mismo contrato se certifica mediante su adenda firmada. No sumes el adicional operativo como otra venta.

Usá **Cambiar modalidad** antes de publicar la primera planilla oficial o emitir el primer certificado. Si hay borradores, resolvelos primero. Una vez publicada una planilla o emitido un certificado, la modalidad queda fija aunque luego se anule el certificado. El jefe de obra puede medir y emitir con la modalidad definida.

En obras anteriores, Bloqer conserva la fuente de las planillas publicadas o emisiones existentes. Si hay antecedentes de ambas modalidades, pedí a Administración que revise el historial. No vuelvas a cargar esas operaciones.

#### Eliminar un borrador vacío

Abrí la certificación y elegí **Eliminar borrador**. Solo administradores y propietarios pueden eliminar un borrador nunca emitido con importe cero, sin partidas, facturas ni documentos vinculados. Si tiene notas, leelas y marcá **Revisé las notas y acepto eliminarlas**. Confirmá **Eliminar borrador**. La eliminación es definitiva y queda registrada en Auditoría. Si era el único certificado, el próximo vuelve a ser **CERT-001**. Las demás certificaciones conservan su número.

Para mantener el registro y su número, usá **Cancelar certificación**. Si la obra tenía únicamente borradores anteriores sin modalidad, volvé al listado para definirla cuando estén resueltos.

#### Cargar y consultar el presupuesto oficial

Si cambiás el presupuesto, el contrato o la adenda después de elegir el Excel, seleccioná de nuevo el archivo y la hoja que correspondan a esa versión.

1. En la cabecera de **Certificaciones de cliente**, elegí **Cargar presupuesto oficial**. Después de publicar, el botón se llama **Presupuesto oficial**. Verificá el contrato activo con el cliente de la obra, la empresa, la moneda y el monto adjudicado. Para publicar necesitás aprobación de Contratos como administrador o propietario, edición de Certificaciones y lectura de Presupuestos.
2. Elegí **Presupuesto de la obra**, **Contrato de cliente** y **Versión contractual**. Para una adenda firmada con cambio de monto cargá la planilla completa actualizada. Conservá códigos, unidades y cantidades de partidas ya medidas. No vuelvas a sumar el adicional en el mismo alcance.
3. Seleccioná **Archivo XLSX** de hasta 3 MB. Indicá **Nombre de la hoja** si hay varias. Pulsá **Revisar planilla** y contrastá códigos, importes, incidencias y diferencias de redondeo. **Vincular EDT** permite elegir una partida operativa comparable para sugerir avances. Podés dejarla **Sin vínculo**. El vínculo nunca reparte dinero.
4. Marcá **Confirmo que revisé las partidas, los importes y las advertencias** y usá **Publicar planilla**. Esto fija la modalidad oficial para toda la obra. Los costos, las compras y el libro continúan en la EDT. No se puede sustituir la planilla publicada ni certificar ese mismo presupuesto otra vez por la EDT.
5. Publicar la planilla no crea un certificado. Abrí **Nueva certificación**. Completá las fechas y revisá la versión de la **Planilla contractual** vigente al **Fin del período**. Si una adenda cambia el monto, publicá la versión correspondiente al cierre antes de continuar. Una prórroga que sólo modifica el plazo mantiene la misma planilla. Pulsá **Crear certificación** para abrir el borrador.
6. Para consultar el detalle sin iniciar otra medición, abrí **Presupuesto oficial**, seleccioná el presupuesto y usá **Ver planilla publicada**.

Antes de publicar, verificá el cliente de la obra y las diferencias de redondeo. Una vez publicada la planilla, el cliente queda vinculado al contrato. Si la suma de las partidas supera la adjudicación, corregí el origen antes de publicar. Bloqer impide emitir por encima del límite aunque la diferencia sea de un centavo.

#### Medir una planilla contractual

La medición muestra hasta cuatro decimales en los porcentajes. **0,050 %** y **0.050 %** equivalen al mismo avance. Controlá la vista previa del acta. Si Excel usa un formato condicional ambiguo, pasá esa columna al formato de porcentaje estándar y verificá los valores antes de volver a importar.

1. Abrí el borrador en `/proyectos/[id]/certificaciones/[certId]`. En **Medición contractual** elegí **Medir** o **Editar**. Comprobá el anterior y el saldo. **Usar sugerencia** requiere partes aprobados, acceso al Libro y un vínculo uno a uno con la misma unidad y cantidad. El tiempo transcurrido no genera mediciones.
2. Indicá **% económico del período** y **% físico del período** de manera independiente. **Monto a certificar** aplica el porcentaje económico al total adjudicado de esa partida. Las diferencias de centavos se muestran sin distribuir. **Guardar medición** modifica sólo esa partida. Para retirarla del borrador usá **Quitar partida**.
3. Para trabajar desde un acta, abrí **Importar acta XLSX**. Seleccioná el archivo de hasta 3 MB y, si tiene varias hojas, indicá **Hoja del libro**. Pulsá **Leer períodos**, elegí **Período del acta** y usá **Comparar acta**. Comprobá el mes, la columna y el anterior de cada partida. Si faltan antecedentes, conciliá los certificados previos antes de continuar.
4. Elegí las filas con movimiento. Ingresá el físico a mano o pulsá **Usar sugerencia física** si hay datos compatibles del Libro de obra. Podés ajustar el valor sin modificar el porcentaje económico del acta. Pulsá **Revisar selección** y contrastá **Total seleccionado** con las partidas elegidas antes de **Guardar partidas confirmadas**. Las demás líneas del borrador se conservan. La lectura del XLSX es local en Bloqer.

5. Si tenés el certificado en PDF podés cotejarlo según el apartado siguiente. Cuando cierre la medición, continuá en el paso 3 de §11.2.

Las fechas de un borrador contractual con mediciones quedan bloqueadas. Para corregirlas, quitá las partidas medidas del borrador, ajustá el período y volvé a medir. Si se anula o reemplaza un certificado anterior, revisá el acumulado y volvé a guardar las partidas afectadas, incluso si la cantidad redondeada parece igual. Si hay varias mediciones desactualizadas, podés quitarlas de a una y volver a medirlas. Los avisos pendientes deben resolverse antes de emitir.

#### Consultar un certificado en PDF

Con **Presupuesto oficial**, elegí un certificado por vez. Necesitás consultar el contrato y editar las certificaciones de la obra. La revisión se hace dentro del borrador. Conservá el original a mano mientras trabajás.

1. En el borrador de **Medición contractual**, abrí **Consultar PDF** y elegí **Certificado PDF** de hasta 3 MB. **Leer certificado** busca texto en el archivo dentro de Bloqer, sin enviarlo a un proveedor de IA.
2. Para un escaneo o un formato difícil, si aparece **Lectura opcional con Bloqer AI**, podés consultar un PDF sin contraseña de hasta 100 páginas. La lectura admite hasta 100 partidas. El proveedor recibe el PDF completo con un nombre neutro. El contenido puede incluir firmas y datos personales. No se envían por separado la planilla ni el borrador de la obra.
3. Si corresponde compartir el archivo, marcá **Autorizo enviar este PDF al proveedor de IA para una consulta** y pulsá **Revisar PDF con IA**. Cada consulta admitida requiere una autorización y consume cupo de IA.
4. En **Lectura de IA para verificar** controlá **Período leído**, **Monto adjudicado** y **Bruto del certificado**. Revisá las páginas y los avisos. Bloqer contrasta localmente los códigos, la moneda, las fechas y la adjudicación. Por partida compara el anterior más el período con el acumulado leído y el porcentaje del período con el que guardaste en el borrador.
5. Si aparece **Posible acopio**, se ocultan los porcentajes de avance ordinario. Revisá la liquidación y los recuperos por separado. Si la lectura es parcial, verificá las filas faltantes en el original.

Bloqer no guarda la consulta, no adjunta el PDF ni cambia el borrador. Al cambiar el archivo o modificar el borrador, revisá los datos vigentes. Una nueva consulta con IA requiere otra autorización. Si la IA está deshabilitada o sin cupo, podés usar la lectura local, el acta XLSX o la medición manual.

| Qué ves en la lectura | Qué revisar antes de emitir |
|---|---|
| **Sin coincidencia contractual** o código repetido | Buscá el código en la página indicada y en la planilla vigente al cierre. Verificá los decimales del código. Por ejemplo, 13.1 y 13.10 pueden identificar dos partidas distintas. |
| El porcentaje difiere del borrador | Revisá la columna del mes en el acta y el porcentaje guardado. Si hay un error, volvé a **Medición contractual → Editar** y pulsá **Guardar medición**. |
| El acumulado difiere | Comprobá el anterior contra el último certificado vigente. Si falta un período, conciliá ese antecedente antes de continuar. |
| Lectura parcial o sin partidas | Revisá las páginas y filas faltantes en el original. Un dato ausente no significa avance cero. |
| **Posible acopio** | Mantené separados el acopio, sus recuperos y el avance ordinario. Consultá la liquidación con Administración antes de medir. |

#### Cargar certificados de meses anteriores

Con **Presupuesto oficial**, seguí este recorrido para cada certificado. En Ayuda buscá [Cargar certificaciones anteriores con acta o PDF](https://portal.bloqer.app/ayuda/cargar-certificaciones-anteriores).

1. Antes de cargar, revisá los certificados de la obra y las facturas, cobranzas y movimientos ya registrados en la empresa. Si un ingreso figura en **Oficina**, conciliá el antecedente con Administración. Volver a registrarlo en el proyecto duplicaría el ingreso.
2. Trabajá del período más antiguo al más reciente. Si el mismo XLSX reúne agosto, septiembre, octubre y noviembre, creá un borrador por período y compará el bloque del mes correspondiente. Emití cada certificado verificado antes de medir el siguiente. Otro borrador no aporta avance anterior.
3. Tomá las fechas de los documentos originales. Por ejemplo, para una medición del 1 al 31 de agosto con certificado emitido el 3 de septiembre, conservá agosto como período y el 3 de septiembre como **Fecha de emisión del certificado**. Si la factura se emitió el 6 de septiembre y el pago entró el 10 de octubre, esas fechas corresponden a la factura y al cobro, respectivamente.
4. Comprobá los cierres antes de registrar operaciones anteriores. Si el período está cerrado, consultá a Administración. No cambies la fecha para pasar el control. Para revisar el ejemplo, **Reportes → Certificaciones** agrupa la medición en agosto por fin de período. **Avances del proyecto** toma la emisión del certificado para el corte. La factura y la cobranza se reflejan según sus propias fechas.

**Cómo medir y revisar cada mes**

1. En **Nueva certificación**, cargá **Inicio del período** y **Fin del período**. Revisá la versión de **Planilla contractual** vigente al cierre y pulsá **Crear certificación**.
2. **Si tenés el acta y el PDF**, primero usá **Importar acta XLSX**. Elegí el período, compará el anterior, completá el avance físico y guardá las partidas confirmadas. Después abrí **Consultar PDF** y seguí [la revisión con IA](#consultar-un-certificado-en-pdf). Así podrás comparar los porcentajes leídos con los que guardaste.
3. **Si solo tenés el PDF**, revisalo en **Consultar PDF**. Anotá los códigos y avances verificados. Volvé a **Medir**, ingresá ambos porcentajes y pulsá **Guardar medición** por partida. El **% económico del período** y el **% físico del período** son independientes. Si falta el dato físico, consultá a la obra.
4. **Controlá el importe**. Para una partida adjudicada por $ 100.000, con 20 % anterior y 30 % acumulado, el avance económico del período es 10 % y corresponden $ 10.000. Verificá el bruto del certificado contra **Totales del período**. El neto depositado puede incluir descuentos y corresponde a la conciliación del cobro.
5. Corregí las diferencias antes de **Emitir certificación**. Verificá la **Fecha de emisión del certificado** y seguí §11.2. Elegí **Aprobar** únicamente si el cliente dio su conformidad. Al comenzar el período siguiente, verificá que su anterior coincida con el acumulado que acabás de emitir.

### 11.2 Procedimiento — Emitir y aprobar

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> ISSUED: Emitir (inmutable)
  ISSUED --> APPROVED: Cliente aprueba
  ISSUED --> REJECTED: Cliente rechaza
  APPROVED --> [*]
```

1. En **Nueva certificación** revisá la modalidad ya definida según §11.1. Si hay varios presupuestos habilitados, elegí el que corresponde. Usá **Completar mes** o ingresá **Inicio del período** y **Fin del período** a mano. Revisá las fechas y la **Base de certificación**. Pulsá **Crear certificación**. Si corresponde **Planilla contractual**, medí según §11.1 y continuá en el paso 3.
2. Cuando la base es **Presupuesto del proyecto**, en **Planilla de medición** cada partida ocupa una fila. Los rubros padres se despliegan y no se miden. **Buscar por código o nombre de partida** encuentra también dentro de rubros cerrados y muestra sus padres. **Expandir todo** / **Contraer todo** facilita recorrer la EDT. **Totales del período** y acciones aparecen sobre la tabla.
   - **Medir** y **Editar** están junto al nombre de la partida, en la primera columna. Al cerrar el diálogo con Escape, el foco vuelve al botón de la partida o a la búsqueda si la fila ya no se muestra.
   - **Medir** propone el avance físico aprobado hasta el cierre, descontando lo certificado en otros certificados emitidos/aprobados. Si el avance real es 37% y ya certificaste 12%, propone 25% adicionales. No toma partes posteriores al cierre ni reserva saldo por borradores.
   - **Compras** y **Recepciones** permiten aplicar otras referencias explícitamente: costo neto comprado/recibido dividido por presupuesto de costo, valorizado al precio de venta. No son avance físico. Sin base, permisos o moneda comparable no se propone un valor.
   - Ajustá **Cantidad de este período** y **% físico de este período** de forma independiente. El diálogo muestra **Monto a certificar**, **Certificado acumulado**, **Físico acumulado** y **Saldo luego de guardar**. **Guardar medición** incluye sólo esa partida; **Cancelar** no guarda. **Editar** conserva la medición y su precio de venta guardado. **Quitar partida** está disponible para una línea ya guardada.
   - **Físico período** muestra el porcentaje guardado, incluso en certificados emitidos; **Avance real** muestra la referencia del libro. Son datos distintos y pueden diferir.
   - Si Libro de obra, Compras, Recepciones o Costos no están disponibles por permisos o módulos, la planilla muestra un aviso y la referencia omitida aparece como **—** o sin sugerencia. No equivale a avance cero. Las mediciones ya guardadas mantienen su propia lectura.
   - Cantidad y porcentaje admiten hasta cuatro decimales; los importes se muestran a dos. Las cantidades son no negativas: no hay un flujo habilitado de certificaciones negativas ni de rectificación física mediante una NC ([D-132]).
   - **Ver libro y costos de referencia** despliega el detalle complementario. **Editar encabezado** abre período y notas sin cambiar de página. Cada campo de notas admite hasta 2.000 caracteres. Si otra persona guardó cambios mientras editabas, recargá el detalle y revisá los datos antes de guardar o emitir. Si otro usuario cambió el certificado, recargá para revisar los valores vigentes.
3. Validar techos: en obra **Pública y Privada** cantidad y físico acumulados no pueden superar 100%, considerando todos los certificados emitidos/aprobados de la partida. Se controla al guardar y al emitir. No cuentan borradores, rechazados ni cancelados. Una nota no permite exceder el techo; el alcance adicional se tramita por adenda.
4. En **Totales del período** verificá el monto y la **Fecha de emisión del certificado**. Para un documento anterior usá su fecha original. No se admiten fechas futuras. Pulsá **Emitir certificación** para dejarlo en estado `ISSUED` e inmutable. La cuenta se elige al cobrar.
5. Según respuesta del mandante: marcar **Aprobar** (`APPROVED`) o rechazar (`REJECTED`). Aprobar reconoce el avance y no elige caja, banco ni cuenta contable.
6. El detalle muestra el **recorrido** hasta la factura y la cobranza y una explicación desplegable **Cómo sigue hasta el cobro**. La deuda nace al emitir la factura (debe Clientes, haber Ingresos por obras, asiento en borrador). La caja se mueve al confirmar la cobranza, en la cuenta de tesorería elegida. Factura, CxC, cobranza y movimiento conservan el proyecto: cobrar en un banco de la empresa no convierte el ingreso de obra en ingreso corporativo.
7. **Cancelar certificación** pide confirmación; si está **Emitida** o **Aprobada**, exige **Motivo**. En **Borrador** no hay motivo obligatorio. El sistema verifica los documentos vinculados antes de cancelar. Durante el guardado o la confirmación, esperá el resultado: el diálogo permanece abierto y los errores conservan los datos. Si falla la conexión, revisá el estado del documento antes de reintentar.

### 11.3 Procedimiento — De la certificación a la factura de venta

Para iniciar una factura desde un certificado se necesitan los módulos y permisos de Certificaciones y Ventas y un importe positivo a dos decimales. Si el total redondea a cero, la medición se conserva y se muestra **Certificación aprobada sin importe para facturar**. No se genera un pendiente ni una alerta de facturación. Si después se deshabilita Certificaciones, las facturas ya emitidas siguen su ciclo normal de cobro con los permisos de Ventas y Tesorería.

En la modalidad contractual cada renglón de factura conserva el importe del período como una prestación. Revisá los impuestos y la liquidación antes de emitir. Los redondeos del precio unitario informativo no se trasladan a la factura.

1. Con certificación `APPROVED`, en el detalle usar **Crear borrador de factura** (o ver factura ya vinculada). Los vínculos al certificado se crean desde este flujo; una venta manual no permite asignarlos. Si Cuentas por cobrar está deshabilitado, se puede consultar la medición pero no aparecen acciones de facturación.
2. **Crear borrador de factura** conserva la moneda y los precios del certificado. Revisá la **Fecha de emisión** de la factura y su **Fecha de vencimiento**. En moneda extranjera, ingresá **Tipo de cambio · ARS por 1 [moneda]**. **Emitir** la factura genera la **cuenta por cobrar (Receivable)**. El borrador todavía no genera deuda.
3. Desde **Cuentas por cobrar** del proyecto elegí **Cobrar**, la cuenta de la empresa y la **Fecha de cobro** en que ingresó el dinero. Si hubo pagos parciales, registrá cada uno por su monto y fecha, después de comprobar que no esté cargado.
4. En el detalle del certificado consultá **Facturado**, **Cobrado**, **Notas de crédito** si las hay y **Saldo de la factura**. Las cobranzas indican fecha, cuenta e importe. El saldo corresponde a la factura original. Si hay notas de débito con deuda, el recorrido puede seguir abierto. El estado operativo del certificado se conserva.
5. La emisión de factura es **manual**; aprobar la certificación **no** crea la factura sola.
6. Al cobrar en moneda extranjera, elegí una cuenta de esa misma moneda e ingresá el tipo de cambio de **ese cobro**. El monto original, su equivalente en pesos y la imputación al proyecto se conservan; no se convierte dinero entre cuentas ni se calcula automáticamente diferencia de cambio.
7. El recorrido distingue **Cobrar**, **Saldo pendiente**, **Sin saldo pendiente** y **Saldo no disponible**. Una NC aplicada puede dejarlo sin saldo sin haber cobrado efectivo; una ND vinculada puede mantener saldo pendiente aunque la factura original esté saldada. Revisá la factura y **Notas vinculadas**. Un cobro parcial no demuestra que el recorrido esté terminado. Las referencias conservan su moneda original, sin conversiones implícitas. Una factura emitida queda congelada, también si otra persona intentaba editarla al mismo tiempo.
8. Si falta acceso o está deshabilitado AR, aparece **Facturación y cobranza no disponibles**: no confirma ausencia de factura ni de saldo. Si la factura se puede consultar pero no se puede comprobar su liquidación, aparece **Saldo no disponible**. Consultá Cuentas por cobrar o pedí acceso según corresponda.
9. Al crear la factura, **Creando borrador…** bloquea un segundo envío y **Cancelar** mientras espera el resultado. Si falla, el formulario muestra el error y conserva los datos y el tipo de cambio. Si la conexión no permitió comprobar el resultado, revisá **Facturas emitidas** antes de repetir el alta.

**Certificación, factura y cobro (D-072)**

- La certificación (`APPROVED`) **no** acredita banco ni mueve caja; solo registra avance certificado.
- **Emitir factura** abre la **cuenta por cobrar**; la **cobranza** elige la cuenta de tesorería y genera el ingreso (`INFLOW`).
- Al emitir factura de obra con saldo pendiente, `OWNER`/`ADMIN`/`FINANCE`/`TREASURER` reciben aviso **Listo para cobrar**; un PM con permiso de cobro puede registrar la cobranza igual.

![Bloqer — Certificar y cobrar: si esto, entonces aquello](./guides/assets/flujos/mapa-flujo-certificar-cobrar-si-no.png)

*Caminito: aprobar la certificación no cobra. Pública y privada bloquean si se supera 100%. La caja se mueve recién al confirmar la cobranza.*

![Bloqer — Certificar, facturar y cobrar](./guides/assets/laminas/mapa-certificar-cobrar.png)

*Lámina: avance al cliente → factura de venta → CxC → cobranza.*

<!-- capture:29 certificacion-cliente-approved -->
![Bloqer — Certificación cliente APPROVED](./guides/assets/screenshots/29-certificacion-cliente-approved.png)

*Certificación cliente APPROVED.*

---

## 12. Facturar, cobrar y pagar (nivel proyecto y empresa)

En una obra, abrí **Finanzas de obra**. **Panorama** reúne el tablero y el flujo de caja. **Clientes** reúne comprobantes, cuentas por cobrar y cobranzas de la obra. **Proveedores** reúne facturas, cuentas por pagar y pagos de la obra. Para comprobantes corporativos, entrá a **Gestión económica → Finanzas** desde la empresa.

**Resumen para decidir (empresa):** en **Finanzas → Resumen** (`/finanzas`), revisá **Por cobrar** y **Por pagar**. Cada bloque permite elegir **Vencidos** o **Hoy y próximos 7 días**; hoy todavía no cuenta como vencido y el último día indicado está incluido. El resumen identifica su fecha de corte y si corresponde a la empresa activa o a toda la organización. Incluye obligaciones corporativas y de obras dentro del alcance financiero autorizado.

Cada grupo muestra su cantidad completa y el saldo pendiente separado por moneda, después de pagos y créditos. Debajo aparecen hasta cinco documentos, ordenados por vencimiento, con contraparte, empresa, obra y fecha. Los totales incluyen todo el grupo, no solo esas cinco filas. **Ver obligación** abre la CxC/CxP correspondiente para revisar la factura y continuar el circuito habitual. Una fuente no disponible por permisos/configuración no equivale a deuda cero. Consultar no cobra, paga ni concilia; los saldos son deuda vigente, no caja ni borradores. El rango mensual del gráfico no modifica este resumen actual.

**Avisos para revisar (F3):** Finanzas y Transacciones presentan los mismos avisos con sus fuentes. Ante caja negativa, **Revisar cuentas y movimientos** abre las cuentas de tesorería. Ante saldo proyectado negativo, **Revisar obligaciones corporativas** abre C×P empresa; cada acceso conserva sus permisos. Compará la moneda del aviso con la fuente: los enlaces abren la vista completa, sin un filtro automático de moneda o período. La proyección combina caja de la organización con C×P corporativas del alcance activo, sin cobranzas futuras ni obligaciones de obras. El aviso muestra su período y se identifica como **Proyección parcial** cuando falta una fuente. No demuestra un faltante bancario actual ni corrige documentos automáticamente. Los mensajes de permisos o carga siguen visibles; su ausencia no certifica que se hayan auditado todas las operaciones.

### 12.0 Clase del documento ([D-102])

Cada factura, CxC/CxP o movimiento de caja muestra un badge **Clase** (solo lectura). No se elige a mano: se deriva de si hay obra, OC, certificación, etc. En listados de caja, **Pago** va en rojo y **Ingreso / Cobranza** en verde.

| Clase | Dónde aparece |
|---|---|
| Venta — certificación / Venta de obra | Facturas emitidas de proyecto |
| Ingreso corporativo | Factura/CxC sin obra (Transacciones → Factura / CxC) |
| Ingreso solo caja | Transacciones → Solo caja (sin factura) |
| Compra comprometida | Factura de proveedor con OC |
| Costo directo de obra | Factura de proveedor de obra **sin** OC |
| Subcontrato | Factura ligada a certificación de subcontrato |
| Gasto general | Factura/gasto sin obra (Transacciones AP, Nueva factura de gasto) |
| Cobranza / Pago | Movimientos de tesorería por cobro/pago |

**Transacciones** (`/finanzas/transacciones`) lista movimientos de caja, **no** facturas impagas. La clase de esas facturas está en **Facturas emitidas** / **Facturas de proveedor** / CxC / CxP. Clic en la **descripción** abre el detalle (texto completo, cuenta, clase, contraparte). Si hay pago o cobranza de obra, desde ahí se abre el documento origen.

### 12.1 Ventas y cobranzas (AR)

En **Finanzas de obra → Clientes → Facturas emitidas** podés consultar las facturas que permite tu rol aun sin acceso al Directorio. **Registrar anticipo de cliente** usa el cliente de la obra y requiere permiso para registrar el cobro en Tesorería.

```mermaid
flowchart LR
  CERT["Certificación aprobada"] --> INV["Factura de venta (ISSUED)"]
  INV --> AR["Cuenta por cobrar (Receivable)"]
  AR --> COL["Cobranza"] --> TES["Tesorería: movimiento INFLOW"]
```

#### Obra (proyecto)

En **Finanzas de obra → Panorama → Tablero de finanzas**, **Saldo visible acumulado** y **Saldo visible mensual** indican que solo podés consultar una parte de los movimientos. El importe incluye únicamente cobros confirmados o únicamente pagos confirmados, según tu acceso. Un guion en la proyección indica una fuente que no podés consultar. Para evaluar la caja completa necesitás ambas fuentes. El Resumen identifica la lectura parcial como **Flujo de caja visible**.

**Exportar → Excel / PDF** en **Facturas emitidas** descarga todos los resultados de la búsqueda y los filtros, aunque ocupen varias páginas. En **Cobranzas** descarga el listado completo autorizado de la obra, incluidos sus estados. Ver §13.2.

- **Facturas emitidas** (`/proyectos/[id]/facturas`, estados Borrador / Emitida / Anulada): una vez emitidas son inmutables; solo se pueden **anular**. Detalle: **Emitir** desde borrador; panel de **adjuntos** del comprobante. Al crear, el cliente se busca por razón social o nombre fantasía. En la línea: **Desc. %** opcional (antes de IVA; el precio unitario es de lista). En el pie: **Percepción IIBB** (alícuota editable, default 3% sobre el neto [D-112]). En el listado: buscador por código (`FAC-` / `NC-` / `ND-`) o cliente, y filtro **Tipo de documento**. El campo fiscal de letra es **Letra del comprobante** (A/B/C/E), no “tipo de factura”.
- **Tipo de documento ([D-115]):** desde una factura **emitida**: **Nota de crédito** (abre diálogo con saldo pendiente y monto; NC parcial ≤ saldo) o **Nota de débito** (confirmá y se crea borrador). Badge **Tipo de documento** distinto de **Clase**. Códigos `NC-…` / `ND-…`. El borrador NC/ND se puede **editar** (monto/líneas) antes de emitir; en edición se muestra el **máximo** = saldo pendiente. En el detalle de la factura padre: panel **Notas vinculadas**. Acciones (Editar / Emitir / NC / ND / Anular) van en el **encabezado** del detalle (venta y proveedor, obra y empresa). **No** hay NC/ND “desde cero” sin factura de referencia (crédito abierto = fuera de v1). Anular NC restaura el saldo. No anular la factura padre si hay NC/ND emitidas.
- **Cuentas por cobrar** (`/proyectos/[id]/cuentas-por-cobrar`): estados Pendiente / Parcial / Saldada / Vencida. Saldo = original − cobrado − créditos NC. **Saldada** puede incluir crédito sin ingreso de caja; el detalle separa cobros y créditos. Desde el detalle → **Cobrar** (`…/[receivableId]/cobrar`): cuenta, fecha, monto (2 decimales), método y referencia opcional. **Cobrar saldo total** usa el saldo guardado en el servidor. Para moneda extranjera ingresá el tipo de cambio de ese cobro (ARS por 1 unidad, hasta 6 decimales); la cuenta debe ser compatible con la moneda y empresa de la deuda. Solo la **cobranza confirmada** acredita tesorería ([D-072]).
- En **Cobranzas** (`/proyectos/[id]/cobranzas`), **+ Nueva cobranza** requiere una obra activa, permiso de edición de Cuentas por cobrar y Tesorería habilitada. Confirmar ingresa dinero y baja el saldo. **Cancelar cobranza** pide motivo y avisa si el movimiento ya está conciliado, el período está cerrado o faltan permisos. El historial identifica las anuladas y conserva el movimiento anterior para consulta.
- En **Nueva cobranza**, verificá el código del comprobante, el cliente y el saldo. Si la cuenta del enlace ya no aparece, elegí una de las pendientes o volvé a **Cuentas por cobrar**. Al cambiar de comprobante se reinician los datos del formulario y se ofrecen las cuentas de su empresa y las compartidas que coincidan con la moneda.
- **Venta rápida / anticipo** (`/proyectos/[id]/facturas/anticipo/nueva`): factura + CxC y cobro en un paso; la cuenta elegida determina la moneda. Se resuelve la letra con los datos fiscales de empresa/cliente; en moneda extranjera se pide FX manual.
- **Cobro inmediato de venta manual de obra:** con permisos y Tesorería activa, **Emitir y cobrar ahora** crea factura emitida, CxC, cobranza y entrada a caja en una transacción ([D-077]). El alta normal conserva el borrador.

**Edición, confirmación y recuperación:** cantidades, precios unitarios y porcentajes conservan hasta 4 decimales al editar, con presentación es-AR. La cabecera muestra totales monetarios a 2 decimales. IVA y percepción IIBB de nuevos comprobantes y notas deben ser **cero o positivos**; si un borrador previo tiene valores negativos, corregilos antes de emitir. No se recalculan documentos históricos emitidos; las reducciones se gestionan por NC y las retenciones conservan su circuito ([D-133]). Mientras se guarda, los controles evitan envíos repetidos y cerrar el formulario. Si falla la conexión, el mensaje permite reintentar conservando la operación. Anular un documento emitido o un cobro/pago confirmado exige motivo; una nota anulada deja de aplicar crédito. Las fechas deben existir en el calendario.

**Antigüedad de saldos.** El filtro **Fecha de referencia** clasifica los vencimientos de los saldos actuales. Elegir una fecha pasada cambia los tramos de antigüedad. El monto abierto sigue reflejando pagos, cobros y créditos aplicados hasta hoy. Los filtros de contacto, moneda y fecha afectan ese bloque. Los listados de obligaciones y documentos se presentan por separado. Los totales se muestran **por moneda**. En CxP empresa usá **Exportar antigüedad** para descargar el informe. El detalle y el CSV distinguen monto original, caja aplicada, crédito NC y saldo. Consultar CxC/CxP sigue disponible aunque Tesorería esté desactivada. Registrar caja requiere sus permisos y módulo.

**Crear NC/ND desde los listados de obra:** en **Finanzas de obra → Clientes → Facturas emitidas** y **Finanzas de obra → Proveedores → Facturas de proveedor**, usá **Nueva nota de crédito** o **Nueva nota de débito**, junto a **Nueva factura**. El selector **Factura de referencia** busca por código o cliente/proveedor y ofrece únicamente facturas emitidas de esa obra. Revisá el monto de la NC (total o parcial hasta el saldo), o las líneas del borrador de ND, antes de emitir. El detalle de la factura original se actualiza al emitir/anular la nota para reflejar el saldo y las notas vinculadas.

**Letra del comprobante** es el nombre del campo A/B/C/E en los formularios de empresa y proyecto. Ese campo no elige Factura/NC/ND: las notas se inician con **Nueva nota de crédito / Nueva nota de débito** desde el listado o desde la factura emitida de referencia.

#### Ingreso / factura corporativa (sin obra) — D-051

Casos como capacitaciones, venta de materiales o servicios de estructura **sin proyecto**:

1. **Finanzas → Transacciones** (`/finanzas/transacciones`) → **Registrar transacción** → tab **Ingreso / cobro**.
2. Modo **Factura / cuenta por cobrar** (`AR_INCOME`): cliente, fechas, líneas (cantidad, precio, **Desc. %**, IVA), **Percepción IIBB** (default 3% sobre neto [D-112]), vencimiento; N° comprobante externo opcional; **Cobrar ahora (ingreso a caja)** opcional (cuenta + fecha; requiere permiso de tesorería).
3. Si solo necesitás mover caja **sin** CxC (aportes de socios, préstamos recibidos, un tercero que **devuelve plata a la empresa**): modo **Solo caja** (`TREASURY_INFLOW`). Eso **no** es el reintegro a un empleado (ese es un **egreso**, §12.2.2).
4. Gestionar saldos en **Cuentas por cobrar** (`/finanzas/cuentas-por-cobrar` → **Cobrar**). Filas sin obra se etiquetan **Empresa**. El historial del detalle permite **Cancelar cobranza** con motivo y permisos, conservando el registro anulado. Desde el código de factura abrís la **factura corporativa** (`/finanzas/facturas/[id]`): ahí están **Nota de crédito / Nota de débito** [D-115], igual que en obra.

**Notas de crédito y débito en Oficina:** entrá a **Finanzas → Comprobantes de venta** (`/finanzas/facturas`), también accesible con **Ver comprobantes** desde CxC empresa. El listado muestra **solo comprobantes de empresa, sin proyecto**: facturas, NC y ND, incluidos borradores y anulados según el estado elegido. Buscá por código/cliente y filtrá **Tipo de documento** para encontrar una NC aunque no tenga CxC propia. Elegí **Nueva nota de crédito** o **Nueva nota de débito**, buscá y seleccioná la **Factura de referencia** emitida. Para NC, completá el monto total o parcial hasta el saldo pendiente; para ND, se copian las líneas de origen al borrador. Revisá o editá el borrador y elegí **Emitir**. Una NC reduce la deuda sin ingreso de caja; una ND crea una CxC adicional. El detalle de la factura conserva **Notas vinculadas**; anular la NC restaura el saldo, sin caja.

<!-- capture:31 factura-emitida-cxc-cobranza -->
![Bloqer — Factura emitida → CxC / cobranza](./guides/assets/screenshots/31-factura-emitida-cxc-cobranza.png)

*Factura emitida → CxC / cobranza.*

<!-- capture:32 ingreso-corporativo-con-cxc -->
![Bloqer — Ingreso corporativo con CxC](./guides/assets/screenshots/32-ingreso-corporativo-con-cxc.png)

*Ingreso corporativo con CxC.*

### 12.2 Facturas de proveedor y pagos (AP) — D-052 · D-089

**Si se corta la conexión al crear una nota de proveedor** desde el listado o la ficha, volvé a elegir el mismo tipo de nota sobre la misma factura, con la misma cuenta, empresa y obra. Tocá **Verificar nota**. Si ya se guardó, abrí el registro. Si no aparece, revisá los datos antes de reintentar con el mismo importe. La consulta no guarda ni emite la nota. Si el navegador no puede conservar el identificador del intento, mantené abierta esa pestaña.

En **Cuentas por pagar**, la tarjeta móvil muestra **Créditos NC (sin caja)** cuando corresponde. Si una nota cubrió la deuda, el saldo puede ser cero aunque no se haya registrado ningún pago.

En el celular, tocá **Pendientes**, **Vencidas**, **Próximas** o **Saldadas** para filtrar las cuentas. Los indicadores cuentan todas las cuentas del ámbito abierto, aunque busques una factura. Usá el nombre del proveedor o el código de la factura. En una vista consolidada también podés buscar la empresa. Cada tarjeta muestra primero el saldo con su moneda y el vencimiento. **Saldada** indica que no queda deuda pendiente. **Anterior** y **Siguiente** recorren hasta 200 resultados por página.

**Finanzas → Cuentas por pagar** muestra cuentas sin obra. Si consultás al asistente fuera de una obra y tenés acceso financiero, el total general incluye las obras. Compará la parte sin obra con **Ver cuentas sin obra**. Para ver una obra en particular, consultá desde esa obra. Compará siempre los importes por moneda y verificá la empresa cuando coincidan proveedor y número.

En escritorio, la exportación del listado sin obra conserva la búsqueda y los filtros de la lista, aunque estés en otra página. El PDF muestra hasta 90 filas e indica cuántas quedaron afuera. Para ver el detalle completo usá CSV en cuentas por pagar y CSV o Excel en facturas de proveedor. Si superás las 10.000 filas, acotá los filtros.

**Si se corta la señal al pagar una cuenta**, abrí la misma cuenta por pagar y elegí **Verificar pago**. Esta consulta no mueve dinero. Si el pago ya figura, abrilo y revisá el saldo. Si el formulario sigue abierto después de confirmar, usá **Abrir pago** o **Volver a la cuenta**. Para otra operación, consultá **Revisar pagos** y luego **Empezar otro pago**. Un pago parcial y el pago del saldo total son instrucciones distintas.

En **Finanzas de obra → Proveedores → Facturas de proveedor** podés consultar los comprobantes con tu permiso de lectura de Cuentas por pagar. Los datos para preparar un nuevo comprobante, como las órdenes de compra, dependen además de tus permisos en el módulo de origen. Al editar un borrador desde Finanzas, revisá la empresa, la obra, el proveedor y la moneda del comprobante. Si solo podés editar la cabecera, se conservan las partidas, las órdenes y los renglones. Para pagar también necesitás acceso a Tesorería.

Si podés editar una factura en borrador y tu acceso a los datos de origen es limitado, **Editar** te permite cambiar la fecha de emisión, el vencimiento y las notas. **Guardar cambios** conserva el proveedor, las órdenes, los renglones y las partidas ya vinculadas.

```mermaid
flowchart LR
  SI["Factura / gasto (ISSUED)"] --> AP["Cuenta por pagar (Payable)"]
  AP --> PAY["Pago"] --> TES["Tesorería: OUTFLOW"]
```

Siempre existe la cadena **Factura → Payable → Payment → movimiento de caja**, aunque se pague en el mismo momento (“pagar ahora”). El selector **Proveedor o empleado** de Nueva factura y **A quién se le paga** de Transacciones listan solo contactos **activos** con rol **Proveedor** o **Empleado** ([D-089]); no aparecen Cliente, Subcontratista u Otro. Cada opción muestra **razón social** y, si es distinta, el **nombre fantasía** entre paréntesis. Si el contacto está en Directorio y no sale: abrí su ficha y asignale rol Proveedor (o Empleado).

#### Proyecto

| Pantalla | Ruta |
|----------|------|
| Listado / alta | `/proyectos/[id]/facturas-proveedor` · `/nueva` |
| Detalle | `/proyectos/[id]/facturas-proveedor/[id]` (Emitir · Anular · adjuntos · editar borrador de factura o NC/ND · **NC/ND** [D-115]). Debajo del título: **pista de proceso** Borrador → Emitir → Pagar (pago según CxP; parcial «Pagar (parcial)», vencida «Pagar (vencida)»). NC aplica crédito sin egreso; ND abre CxP nueva. |
| CxP | `/proyectos/[id]/cuentas-por-pagar` → `/[payableId]/pagar` |
| Pagos (consulta) | `/proyectos/[id]/pagos` (también desde CxP / trazabilidad) |

En el detalle de una factura de proveedor, la columna **Cantidad** identifica las unidades de cada línea.

**Revisar el borrador NC/ND:** una ND copia los importes guardados de las líneas de la factura, incluido su redondeo de IVA. La NC por monto conserva por defecto la partida y el tipo de costo de la primera línea de origen, igual que la NC por saldo completo. Antes de emitir, revisá líneas, impuestos e imputación; si hay varias partidas, el crédito no se reparte automáticamente. Si otra operación saldó la factura mientras creabas la NC, se rechaza el alta y debés volver a consultar el saldo. Esto también aplica al control de saldo de NC de venta.

**Exportar → Excel / PDF** en **Facturas proveedor** conserva la búsqueda, el estado, la clase y el tipo de documento; descarga todos los resultados filtrados, aunque ocupen varias páginas. En **Pagos**, la misma opción descarga el listado completo autorizado de la obra, incluidos sus estados. Ver §13.2.

**Listado FP (obra y empresa):** por defecto **Activas** (oculta anuladas). Chips **Borrador / Emitidas / Anuladas** para filtrar; usá **Anuladas** para ver las canceladas. Buscador por código (`FP-` / `NC-` / `ND-`) o proveedor. Filtro **Tipo de documento** (Factura / Nota de crédito / Nota de débito); el vacío del listado nombra el tipo filtrado.

Al combinar **Clase** con una búsqueda, se filtran los resultados dentro de la obra y la empresa autorizadas. En **Facturas y gastos** de empresa, la clase aplicable es **Gasto general**. Si ves **Consolidado de empresas**, distinguí comprobantes de igual número por su razón social o nombre de empresa, también en Excel y PDF. El consolidado requiere acceso global.

**Nueva factura de proveedor en una obra**

Abrí **Finanzas de obra → Proveedores → Facturas de proveedor → Nueva factura** (`/proyectos/[id]/facturas-proveedor?create=1`). Revisá la empresa y la obra del encabezado. Si tu acceso es global y la obra es compartida entre varias empresas, necesitás un acceso asociado a la empresa para iniciar el alta. La carga manual trabaja en ARS. Para otra moneda, abrí la orden y usá su panel de facturación.

Para elegir una OC y traer sus líneas necesitás acceso a Compras. Al editar una factura existente con acceso limitado, podés conservar el proveedor, la orden y los renglones y cambiar los datos de cabecera habilitados.

En una factura directa de obra, el control del umbral usa el total en pesos con la percepción de Ingresos Brutos incluida. Al emitir, Bloqer vuelve a consultar la política vigente de la empresa del comprobante. Si cambia el permiso de pago, la empresa o la obra antes de que termine la operación, revisá la cuenta corriente y los permisos antes de volver a intentarlo.

1. Elegí **Sin OC** para un **Costo directo de obra** o **Con OC** para una **Compra comprometida**. En **Con OC**, elegí el proveedor y marcá una o más órdenes de la misma empresa y obra. **Total OC** muestra el importe original de la orden. Revisá las cantidades pendientes antes de facturar.
2. Con una orden confirmada, parcialmente recibida o recibida, podés cargar los conceptos a mano o usar **Traer líneas pendientes** para copiar cantidades disponibles, precios netos, partida EDT, tipo de costo e insumo APU cuando existe. Al marcar otra orden aparecen los renglones recibidos de ambas. Si volvés a dejar sólo la primera, recuperás la carga manual de esa orden. En listas largas, el buscador de OC filtra por número o concepto. Enter en ese campo no envía la factura. Cambiar de proveedor o pasar a **Sin OC** quita las órdenes y recupera los conceptos que tenías antes de editar o importar desde esa OC. Desde una OC o recepción podés iniciar con **Registrar factura**. Al completar un borrador automático se conservan la orden y el proveedor.
   - Si hay facturas previas sin vínculo por renglón, revisá el comprobante antes de importar. El pendiente descuenta los importes, pero las cantidades sugeridas pueden incluir unidades ya facturadas.
   - Para facturar el saldo de una OC que ya participa en una factura de varias órdenes en borrador o emitida, usá **Traer líneas pendientes**. Conservá la partida EDT de cada línea y respetá la cantidad disponible. Hasta entonces, el formulario impide guardar o pagar.
3. En **Sin OC**, elegí **Proveedor o empleado**. Revisá **Letra** (A/B/C/E cuando corresponda), **Emisión** y **Vencimiento**. **Mismo día** copia la fecha de emisión. Marcá **El precio unitario incluye IVA** si cargás precios finales con IVA. Las letras C y E se registran sin IVA.
4. En **Conceptos**, completá partida EDT, descripción, cantidad y precio unitario. Desplegá el resumen de cada línea para revisar **Tipo de costo**, descuento, IVA y desglose. La partida es obligatoria en obra [D-055]. Desde **Mano de obra** o **Equipos → Factura** recibís el tipo y el insumo APU de origen [D-110]. Cambiar de partida quita ese vínculo. **Agregar línea** suma otro concepto y **Descuento general → Aplicar a todas** reemplaza los descuentos antes del IVA.
5. Revisá subtotal, IVA, percepción y **Total ARS**. La alícuota IIBB de la carga manual comienza en 3% sobre el neto [D-112]. Ingresá 0 si no corresponde. Podés usar **Agregar nota** y **Adjuntar** si el almacenamiento está disponible. Adjuntar conserva el comprobante sin solicitar lectura con IA.
6. **Guardar borrador** permite revisar antes de emitir. La deuda nace al **Emitir** desde el detalle y genera el asiento borrador si corresponde (§15). Para pagar en el acto, con Tesorería habilitada y permiso de pago, activá **Emitir y pagar ahora**, elegí cuenta compatible y fecha, y pulsá **Emitir y pagar**. Se aplican anticipos disponibles y se debita el saldo. Si los fondos son insuficientes se bloquea la operación.

![Bloqer — Costo de obra: si esto, entonces aquello](./guides/assets/flujos/mapa-flujo-costo-obra-si-no.png)

*Caminito de costo de obra (gasto directo). Material con OC y subcontrato tienen su propio flujo. Reintegro de obra = este camino, payee Empleado.*

#### Empresa (corporativo)

| Pantalla | Ruta / etiqueta |
|----------|-----------------|
| Facturas y gastos | `/finanzas/facturas-proveedor` → **Nueva factura** abre **Nueva factura de gasto**. Elegí **Proveedor o empleado**, completá fechas y conceptos sin partida EDT, revisá el total y pulsá **Guardar borrador**. Requiere una empresa identificada. Detalle: misma **pista de proceso** Borrador → Emitir → Pagar; también **NC/ND** [D-115] como en obra. |
| Alta rápida con pago | `/finanzas/transacciones` → **Gasto / factura** → **A quién se le paga** → opcional **Pagar ahora (egreso de caja)** |
| CxP | `/finanzas/cuentas-por-pagar` → `/[payableId]/pagar` (**Registrar pago**) |
| Detalle de pago | `/finanzas/pagos-proveedor/[paymentId]` |

**Notas de crédito y débito de proveedor en Oficina:** desde **Facturas y gastos**, elegí **Nueva nota de crédito** o **Nueva nota de débito**. En **Factura de referencia**, buscá por código o proveedor y seleccioná una factura emitida **de empresa, sin proyecto**. NC permite un monto total o parcial hasta el saldo; ND copia las líneas al borrador para revisarlas. Abrí el borrador, editá si corresponde y **Emitir**. NC reduce CxP sin egreso de caja y ND abre una CxP nueva. También podés partir del detalle de la factura emitida. Buscá las notas por código o **Tipo de documento**; anular una NC restaura el saldo y exige motivo si estaba emitida.

![Bloqer — Costo de empresa: si esto, entonces aquello](./guides/assets/flujos/mapa-flujo-gasto-empresa-si-no.png)

*Caminito de costo de empresa (alquiler, servicios, estructura). Si tiene partida EDT, no es este camino. Imputar GG a obras es otro menú.*

#### Lectura asistida de una factura desde PDF o foto

La carga manual sin señal permanece en la pestaña abierta. Si la cerrás, perdés lo que escribiste. Guardá una foto del comprobante y esperá la confirmación de la copia cifrada antes de cerrar si adjuntaste el original.

Si se rechaza el acceso o cambia la cuenta, empresa u obra, Bloqer oculta el formulario y desactiva el enlace temporal al original. Cerrá las pestañas donde ya lo abriste. Volvé a **Nueva factura** con el acceso correcto y usá **Retomar** si guardaste la copia cifrada. Un corte de señal por sí solo conserva el archivo abierto.

En **Finanzas de obra → Proveedores → Facturas de proveedor → Nueva factura → Sin OC** o en **Oficina → Finanzas → Facturas y gastos → Nueva factura**, elegí **Desde un comprobante**. La lectura requiere que estén habilitados el almacenamiento y la IA. Admite una factura normal en ARS en PDF, JPEG, PNG o WebP de hasta **3 MiB**. Si ya usaste **Adjuntar**, el archivo se conserva. Para facturar contra una o varias órdenes, usá **Con OC** y adjuntá el original sin reemplazar sus renglones.

1. Seleccioná el archivo o usá **Tomar foto** desde el celular. Podés abrir la imagen para ampliarla o elegir **Ver original (otra pestaña)** para consultar el PDF. Elegir el archivo no inicia la lectura. Al entrar en este recorrido se desactiva el pago inmediato.
2. Pulsá **Leer comprobante** para enviar ese archivo al proveedor de IA configurado. **Cancelar lectura** interrumpe la espera sin guardar una factura. Si la lectura no admite tu archivo, **Continuar con carga manual** conserva el adjunto válido. No se convierte ni comprime el original.
3. En **Revisá la lectura**, compará proveedor, referencia, fechas y total con el original. Abrí **Ver todos los datos leídos** para revisar impuestos y renglones. La referencia fiscal es informativa. Verificá en el listado que la factura no esté cargada.
4. Marcá **Revisé la lectura** y elegí **Usar datos y completar**. Esto reemplaza los datos, las líneas y la nota del formulario. Todavía no se crea la factura. En **Pendientes para guardar**, tocá los campos faltantes. Verificá el contacto y revisá la letra, las fechas, los precios con o sin IVA, los descuentos y la percepción de IIBB. En obra, asigná la partida EDT y el tipo de costo. Ingresá **0** si un impuesto o descuento no corresponde. Los importes faltantes quedan por completar.
5. Compará el cálculo con **Total leído del original** y volvé a ver el archivo. Si faltan cargos o hay diferencias, corregí los datos antes de continuar. Marcá **Verifiqué proveedor, fechas, renglones, impuestos y total contra el original**. Cambiar un dato, incluso la nota, requiere volver a confirmar. **Guardar borrador** crea la factura y después intenta adjuntarle el original. La emisión y el pago requieren acciones posteriores.

**Cómo verificar el proveedor**

- Bloqer compara el emisor con los proveedores activos de tu Directorio. Si el CUIT coincide con uno solo y el nombre no lo contradice, vas a ver **Se completará por CUIT**. Sin CUIT también puede reconocer una razón social o un nombre de fantasía inequívoco, aunque cambien mayúsculas, tildes o espacios.
- Si aparece más de una posibilidad o hay una pequeña diferencia, al aplicar los datos usá **Confirmar** junto al proveedor correcto o buscalo en el selector. Si el nombre y el CUIT se contradicen, verificá el original antes de elegir. Si ya habías elegido otro contacto, volvé a seleccionarlo.
- Podés corregir la selección antes de guardar. La lectura no da de alta contactos ni selecciona empleados o partidas. Si falta un proveedor, revisá su estado y su rol en el Directorio.

**Si se corta la señal**

- Abrí Facturas de proveedor con señal para preparar el dispositivo. En **Nueva factura → Sin OC → Desde un comprobante**, seleccioná el PDF o la foto. Podés hacerlo si se corta la señal con la pantalla abierta. Esperá a que aparezca **Original guardado en este dispositivo** antes de cerrar. Se guarda el archivo cifrado en el navegador. Los datos que editaste y la lectura pendiente se pierden al cerrar.
- Cuando vuelvas a tener conexión, usá el mismo dispositivo y navegador, ingresá con la misma cuenta y abrí **Nueva factura** en la misma empresa y obra. En **En este dispositivo**, elegí **Retomar**. Los originales de empresa sin obra se recuperan desde la empresa. La reconexión verifica el acceso. Vos decidís cuándo leer, corregir y guardar.
- **Quitar** saca el archivo del formulario. Las copias guardadas quedan en la lista hasta que se confirme la subida a la factura o elijas **Eliminar copia** y confirmes. Si aparece **Revisar**, comprobá el resultado anterior antes de continuar. No se vuelve a crear automáticamente una factura.
- Si aparece **Reintentar acceso**, comprobá tu conexión y el contexto. Si no se puede guardar la copia cifrada, mantené la pestaña abierta o usá **Descargar copia** en un equipo propio. Si falla la conexión, **Comprobar copia** permite comparar el archivo de Descargas con el original antes de cerrar. La descarga queda fuera de Bloqer y puede ser visible para otras personas que usen el equipo.
- Si todavía no abriste Bloqer o no se preparó el dispositivo, sacá la foto con la cámara del celular y guardala en la galería para elegirla después. Conservá siempre el original. La navegación privada, borrar datos del sitio, la falta de espacio o un cambio de claves del servidor pueden impedir recuperar las copias.
- Si perdiste la respuesta al guardar un borrador y seguís en el formulario, usá **Reintentar guardado**. Para saber si se registró después de volver a entrar, elegí **Comprobar guardado**. Funciona en **Sin OC** y **Con OC**, incluso si marcaste varias órdenes o elegiste emitir y pagar. Comprobar sólo consulta el resultado.
- Si la factura ya existe y falta el original, recuperá la copia del dispositivo o elegí el mismo archivo y usá **Reintentar adjunto**. Conservá el original hasta que termine la subida. Si no figura el alta, revisá el listado y reintentá en la misma modalidad. Usá **Es otra factura** sólo para iniciar una operación distinta.
- La protección del archivo también se prepara al adjuntar con señal, incluso **Con OC**. Esperá la confirmación de la copia cifrada antes de cerrar. Si ya iniciaste el guardado desde **Nueva factura**, retomá la copia desde esa pantalla. El chat reserva para esa operación los originales con un guardado pendiente.

Esta lectura no aplica a notas de crédito o débito, moneda extranjera ni líneas provenientes de OC. Si la moneda es desconocida, los impuestos no son compatibles o hay inconsistencias verificables, revisá la carga por el circuito correspondiente.

#### 12.2.1 Pagar un sueldo (registro de costo, no nómina)

Bloqer **no** liquida haberes ni aportes. Se registra el egreso como gasto corporativo ligado al empleado.

1. Directorio → el contacto existe con rol **Empleado** (activo).
2. Finanzas → **Transacciones** (`/finanzas/transacciones`) → **Registrar transacción**.
3. Tab **Gasto / factura**.
4. **A quién se le paga:** elegir al empleado (en el listado figura `Razón social · Empleado`, con fantasía entre paréntesis si es distinta).
5. Fecha, líneas (descripción p. ej. `Sueldo agosto 2026`, cantidad 1, importe).
6. Marcar **Pagar ahora (egreso de caja)** → cuenta de tesorería + fecha + método.
7. Confirmar. Queda factura emitida + CxP saldada + egreso de caja, **mapeado al contacto** (no solo en la descripción).

Variante sin pagar en el acto: **Facturas y gastos** → **Nueva factura** → **Guardar borrador** → **Emitir** → pagar después desde CxP.

![Bloqer — Pagar un sueldo: si esto, entonces aquello](./guides/assets/flujos/mapa-flujo-sueldo-si-no.png)

*Caminito de sueldo: no es nómina. Sin Empleado en Directorio no aparece. Sin fondos, Bloqer bloquea.*

#### 12.2.2 Reintegrar un gasto a un empleado

Mismo flujo que el sueldo. El empleado adelantó plata (combustible, ferretería, etc.) y la empresa se la devuelve.

1. Contacto con rol **Empleado**.
2. Transacciones → **Gasto / factura** → elegir al **empleado** (no al comercio donde compró, salvo que quieras cargar la factura fiscal de ese proveedor).
3. Descripción del gasto; **adjunto** del ticket/factura.
4. **Pagar ahora (egreso de caja)** o emitir y pagar después.

- **Empresa** (sueldo de estructura, reintegro de oficina): Transacciones / Facturas y gastos, **sin** proyecto.
- **Obra** (el capataz compró algo para la partida): Facturas de proveedor del **proyecto**, **sin OC**, cada línea con **partida EDT**, payee = empleado.

Si el “empleado” es monotributista y te pasa factura C: cargalo como **Proveedor** (y Empleado si también es de la casa) y registrá la factura fiscal, no un reintegro genérico.

Al elegir **Registrar pago** en una obra o en la empresa, seleccioná una cuenta de tesorería de la misma moneda. Revisá la fecha y el monto a dos decimales. Podés agregar método de liquidación, referencia y notas. El formulario propone el **saldo pendiente**. Si faltan fondos, indica el disponible. Si el movimiento de caja ya está **Conciliado**, hay que desemparejarlo antes de cancelar el pago.

Si aparece **Cambió el saldo pendiente**, Bloqer detuvo el pago y muestra los dos saldos. Conserva el importe que ingresaste. Por ejemplo, si ibas a pagar $60 y una anulación dejó la deuda en $100, podés mantener $60 como pago parcial o elegir el saldo actual para saldarla. Si el saldo bajó, ajustá el monto cuando supere lo que queda por pagar. Elegí **Revisar pago**, comprobá proveedor, monto, fecha y cuenta y recién entonces pulsá **Confirmar pago**. Si la deuda ya está saldada, elegí **Ver cuenta por pagar**.

**Consultar el pago confirmado:** el detalle de obra (`/proyectos/[id]/pagos/[paymentId]`) muestra monto, fecha, cuenta y accesos a la CxP y la factura. **Cancelar pago** pide motivo y solo aparece con permiso de pago mientras esté confirmado. En moneda extranjera el alta pide FX manual del pago; ese tipo de cambio queda fijo al confirmar, igual que su equivalente ARS. **Pagar saldo total** usa el saldo guardado en servidor. La CxP **Saldada** puede combinar pago y créditos NC; el historial distingue pagos confirmados y anulados. Si la pantalla falla al cargar después de registrar, revisá primero la **CxP** y **Transacciones**: el pago puede haberse guardado correctamente. Si ya figura confirmado, volvé a abrir su detalle; no registres otro pago por el error de visualización.

**Borrador contable pendiente:** si falla la generación automática del asiento, el pago confirmado y su movimiento de tesorería se conservan. Revisá Contabilidad; la ausencia del borrador no significa que falte registrar el pago. No lo repitas para intentar generar el asiento.

> **Notas de navegación y límites:**
> - Consulta consolidada de pagos: `/finanzas/transacciones` filtrando origen `PAYMENT` y egreso.
> - **Retenciones** manuales (sin módulo dedicado).
> - Cobros y pagos: **una sola moneda** por operación.
> - Export **CSV/PDF** desde CxP corporativas. **Facturas y gastos** corporativos ofrece **CSV / Excel / PDF**, respetando filtros y todas las páginas.
> - Desde OC / recepción con cantidades recibidas: panel Facturación → **Registrar factura**.
> - Una factura originada por **certificación de subcontrato** no permite cambiar a quién se le paga.

<!-- capture:33 emitir-y-pagar-ahora-obra -->
![Bloqer — Emitir y pagar ahora (obra)](./guides/assets/screenshots/33-emitir-y-pagar-ahora-obra.png)

*Emitir y pagar ahora (obra).*

<!-- capture:34 cxp-corporativo-con-export -->
![Bloqer — CxP corporativo con export](./guides/assets/screenshots/34-cxp-corporativo-con-export.png)

*CxP corporativo con export.*

<!-- capture:35 transacciones-pagos-proveedor -->
![Bloqer — Transacciones / pagos proveedor](./guides/assets/screenshots/35-transacciones-pagos-proveedor.png)

*Transacciones / pagos proveedor.*

---

#### Crear una factura de obra con renglones de varias órdenes

1. En **Finanzas de obra → Proveedores → Facturas de proveedor → Nueva factura**, seleccioná **Con OC** y elegí el proveedor, la letra y las fechas del comprobante. El alta manual trabaja en ARS.
2. En **Órdenes de compra**, marcá todas las órdenes de la factura. En **Renglones recibidos**, desmarcá lo que no figura en el comprobante y ajustá las cantidades. Dejá al menos un renglón por orden o quitá la orden. El disponible descuenta las unidades facturadas y las reservadas en otros borradores.
3. Revisá neto, IVA y alícuota IIBB. Usá **Revisar reparto** para ir a **Reparto de percepción por OC**. Allí, ingresá la percepción de cada orden o usá **Aplicar sugerencia** y ajustá los centavos. Cuando la suma coincida con la cabecera, pulsá **Confirmar reparto**. Si cambiás órdenes, renglones o cantidades, volvé a revisar y confirmar el reparto.
4. Para emitir después, elegí **Guardar borrador**. Al reabrir la factura, **Reparto por orden de compra** muestra el neto y la percepción de cada OC. Podés usar **Editar reparto → Guardar reparto** antes de **Emitir factura**. **Ver C×P** abre la única cuenta por pagar.
5. Para pagar el total en el momento, activá **Emitir y pagar ahora**. Elegí **Cuenta de pago** en ARS y **Fecha de pago**, y pulsá **Emitir y pagar**. En **Ver C×P** comprobá el saldo cero y el pago registrado. Tesorería muestra un egreso por el total de ambas órdenes. Si faltan fondos, podés corregir la cuenta en el formulario. Si se interrumpe la conexión, reintentá desde el mismo formulario con los mismos datos.

#### Demostración de una factura para dos órdenes

En la base local de prueba, iniciá sesión y abrí **Ayuda → Factura desde OC → Probar una factura para dos órdenes**. Las dos OC tienen recepciones confirmadas.

Cotejá el número de cada OC al revisar el reparto. La compra de referencia usa **OC-1061 y OC-1062**. La copia de anulación usa **OC-1069 y OC-1070**. La columna de cantidad facturada incluye las facturas emitidas para esa línea. Las cantidades en borrador siguen como reserva. Para ver el importe de los egresos necesitás acceso de lectura a Tesorería.

1. Revisá las entregas de **3 de 5** y **1 de 4** unidades. En **Aplicar sugerencia** vas a ver **3,01** y **6,00** de percepción. Podés ingresar **3,00** y **6,01**. Si la suma difiere de **9,01**, la pantalla muestra la diferencia.
2. Pulsá **Confirmar reparto** y **Guardar borrador**. Anotá el código de factura, salí y volvé a abrir el piloto. Vas a encontrar el mismo código y ambos importes. Cada OC muestra su reserva. En ese momento hay cero cuentas por pagar y cero egresos.
3. Pulsá **Emitir factura**. Finanzas puede cotejar **121,21** y **221,19** de mercadería con IVA contra cada entrega y una sola cuenta por pagar de **351,41**.
4. Con permiso de pago, pulsá **Registrar pago de $150,00**. Al reabrir quedan el comprobante, un pago y un egreso. El saldo de la cuenta por pagar es **201,41**.
5. En **Nota de crédito parcial**, elegí el renglón de la primera OC. Ingresá **1** en **Cantidad a acreditar** y **1,00** en **Percepción a acreditar**. Usá el importe que indica el comprobante. En este ejemplo el borrador muestra neto **33,39**, IVA **7,01** y un total de **41,40**.
6. Pulsá **Guardar borrador de NC**, salí y volvé a abrir la misma factura. Cotejá el código de la nota, los componentes y el saldo de **201,41**. Al pulsar **Emitir nota de crédito**, el saldo baja a **160,01**. La primera OC muestra **41,40** de crédito aplicado y la segunda **0,00**. Se conservan las cantidades recibidas y facturadas, el pago de **150,00** y su único egreso. Desde **Ver OC** abrí cada orden y cotejá **Facturas vinculadas**. La factura aparece en ambas y la NC en la primera.
7. En **Nota de débito por diferencia de precio**, cotejá el número de la segunda OC y la unidad ya facturada. Para este ejemplo ingresá **10,00** en **Diferencia neta por unidad**. Pulsá **Guardar borrador de ND**. Salí y volvé a abrir la factura. La misma ND debe mostrar neto **10,00**, IVA **1,05** y total **11,05**. En este comprobante la percepción adicional es **0,00**.
8. Pulsá **Emitir nota de débito** y abrí **Ver cuenta por pagar de la nota**. El detalle identifica la ND y su saldo propio de **11,05**. Desde **Ver cuenta por pagar de la factura** cotejá el código de la factura y su saldo de **160,01**. La factura conserva un pago y un egreso de **150,00**. En **Ver OC**, la ND figura en la segunda orden y la NC en la primera. Las cantidades recibidas y facturadas siguen en **3** y **1** unidades.

Para ensayar la reversión, elegí **Abrir copia para probar la anulación**. La copia tiene sus propias órdenes y comprobantes. Desde la ficha del pago, **Cancelar pago** exige un motivo y anula su egreso. En cada nota, **Anular → Anular comprobante** revierte el crédito de la NC o cancela la cuenta por pagar de la ND. La factura permanece emitida mientras tenga pagos confirmados o notas emitidas.

Desde la ficha de proyecto usá **Editar reparto** para un borrador de factura consolidada. En la demo, **Gestionar notas por renglón** abre las notas de su factura emitida y **Editar en el piloto** abre un borrador de nota. Si otra persona modifica el borrador antes de emitir, volvé a abrirlo y revisá los importes actuales. Si cambió el centavo disponible por otra NC, volvé a guardar la nota y cotejá el total. Las anulaciones de obra requieren que la obra esté activa.

Cuando termines las reversiones, abrí la factura de la copia y elegí **Anular** con motivo. Podés consultar las dos cuentas canceladas por su importe histórico y su saldo pendiente de **0,00**. En las órdenes, **Disponible para facturar con IVA** vuelve a mostrar **121,21** y **221,19** por las 3 y 1 unidades recibidas. Confirmá el reparto de **3,00** y **6,01**, elegí **Guardar borrador de reemplazo** y después **Emitir factura**. El nuevo número identifica una sola deuda de **351,41**. **Ver factura anulada** conserva el antecedente.

La carga desde la obra admite varias OC en **Nueva factura**. El ingreso por lotes y la emisión con pago tienen sus propios circuitos. [Alcance de la factura consolidada](./08-architecture/SUPPLIER_INVOICE_MULTI_PO_PROPOSAL.md)

#### 12.2.3 Anticipar a un proveedor antes de recibir su factura

1. Abrí **Finanzas de obra → Proveedores → Facturas de proveedor → Anticipos a proveedores**. Con la obra activa, permiso de pago y los módulos de Cuentas por pagar, Compras y Tesorería habilitados, podés elegir la OC aunque tu rol no permita abrir el listado de Compras. Comprobá el proveedor y la moneda, elegí la cuenta de origen e ingresá la fecha de entrega y el importe. Si la moneda es extranjera, ingresá el tipo de cambio de la entrega. **Registrar anticipo** refleja el egreso efectivo y deja el importe disponible en esa OC.
2. Emití la factura de la compra. **Anticipo aplicado** indica cuánto se compensó y **Saldo** muestra cuánto falta pagar. En una factura de varias OC se respeta la porción de cada orden. **Emitir y pagar ahora** debita únicamente lo que quede pendiente después de la compensación.
3. Cuando recibas la devolución, abrí **Devolver saldo** e indicá importe, fecha y referencia del ingreso. La devolución se acredita en la misma cuenta que entregó los fondos.
4. Consultá el resumen de todas tus obras desde **Finanzas → Cuentas por pagar → Estado de anticipos por proveedor**. Las entregas, aplicaciones, devoluciones y saldos se presentan por empresa, proveedor y moneda. Cada aplicación enlaza su factura.

**Si se interrumpe la confirmación**, volvé a **Anticipos a proveedores** en el mismo navegador, con tu usuario, empresa y obra originales. Elegí **Verificar anticipo** o **Verificar devolución**. Esta consulta no mueve dinero. Si la operación ya figura, abrila para comprobarla. Si fue revertida, verificá el historial antes de registrar otra. Si sigue pendiente, reintentá con los mismos datos, incluida la cuenta de origen. El navegador conserva la referencia del intento, sin guardar el importe ni la referencia bancaria. Si cambiaste de dispositivo o borraste el almacenamiento, consultá el estado de anticipos antes de volver a cargar. Una nueva entrega o devolución confirmada por el mismo monto puede ser otra operación válida.

**Cuenta corriente** muestra también las facturas pendientes. Al cambiar de OC para registrar un anticipo, revisá de nuevo la cuenta de origen, el importe, el tipo de cambio y las notas. Esos campos se limpian al elegir otra orden.

Para corregir una carga equivocada, abrí **Movimientos de tesorería → Corregir movimiento** y explicá el motivo. Para revertir una entrega que ya se aplicó, primero revisá la factura vinculada y sus pagos o notas. La anulación de la factura libera la aplicación. Si el movimiento está conciliado o contabilizado, resolvé primero esa dependencia con Tesorería o Contabilidad. Para generar los tres borradores contables, Contabilidad puede aplicar la plantilla argentina actualizada o configurar las reglas de entrega, aplicación y devolución.

#### 12.2.4 Consultar la cuenta corriente de un proveedor

1. En **Finanzas → Cuentas por pagar → Cuenta corriente** (`/finanzas/cuentas-por-pagar/proveedores`), buscá el nombre o elegí una obra. **Sin obra** identifica los comprobantes de la empresa sin proyecto. Desde **Finanzas de obra → Proveedores → Cuentas por pagar → Cuenta corriente** (`/proyectos/[id]/cuentas-por-pagar/proveedores`) ves únicamente esa obra. También podés entrar desde las facturas, el detalle de una cuenta, **Ver cuenta** del reporte de proveedores o la ficha del Directorio, según tus permisos.
2. Elegí el proveedor, la empresa y la moneda en la misma fila. Si hay varias sociedades o monedas, cada combinación tiene su propio saldo. **Cambiar proveedor** vuelve al listado. **Ver contacto** abre la ficha si tenés acceso al Directorio.
3. **Saldo a pagar** muestra la deuda de hoy. **Vencido** ya está incluido en ese saldo. **Anticipos disponibles** indica lo que todavía se puede aplicar a cada OC. Desplegá **Cómo se calcula el saldo de hoy** para revisar facturas, notas de débito, pagos, notas de crédito y anticipos aplicados. La cuenta incluye comprobantes de subcontratos, que el reporte de compras por proveedor excluye.
4. En **Pendientes**, abrí el número para consultar el comprobante o **Cómo se compone el saldo** para revisar las deducciones y las OC. **Ver cuenta** abre la obligación. Si tenés permiso, **Pagar** abre el registro de pago. Comprobá empresa, proveedor, número, moneda y cuenta de tesorería antes de confirmar.
5. En **Movimientos**, elegí **Desde** o **Hasta** y **Filtrar**. El período sólo afecta el historial. El saldo de hoy sigue incluyendo comprobantes pendientes de otros períodos. **Todo el historial** quita las fechas. Usá los enlaces para revisar el documento de origen y volvé con Atrás para mantener la consulta. Las anulaciones y reversiones se identifican en la fila. El detalle de devoluciones requiere acceso a Tesorería.
6. En **Anticipos** revisá el importe entregado, aplicado, devuelto y disponible por OC. **Ver anticipo** abre sólo esa entrega. Para consultar las demás o registrar una nueva con permiso, abrí **Ver todos los anticipos de la obra**. La consulta por sí sola no genera pagos ni modifica facturas.

### 12.3 Ingreso documental por lotes y revisión recuperable — D-154

Si Bloqer indica que el ingreso ya no está disponible con tu acceso, elegí **Volver a la bandeja** y revisá cuenta, empresa, obra y vínculo de WhatsApp. La revisión se oculta y el enlace temporal al original se retira. Cerrá las pestañas externas que hayas abierto. Si sólo se interrumpió la red, dejá la pestaña abierta para conservar la edición y reintentá al recuperar señal.

En la empresa, abrí **Finanzas → Facturas y gastos → Ingreso documental**. Para cargar una factura de obra, entrá por **Finanzas de obra → Proveedores → Facturas de proveedor → Ingreso documental**. Elegí el tipo de comprobante, la letra A/B/C/E y la moneda del original. En moneda extranjera ingresá la cotización manual en pesos por unidad con hasta seis decimales.

Para editar los datos del ingreso necesitás acceso a **Directorio** y, si es de obra, también a **Compras**, con **Proyectos** y **Presupuestos** activos. Con permiso para consultar el ingreso podés ver la revisión guardada aunque no tengas acceso a esos módulos.

Cada lote conserva la cuenta, empresa y obra con que lo empezaste, incluso cuando elegís **Sin obra**. Si cambiás de cuenta o de destino, conservá los archivos. Volvé al destino original, revisá **Pendientes** y elegí de nuevo sólo los que falten. Una persona con acceso a ese mismo destino puede continuar un ingreso guardado.

Si cerraste sesión en otra pestaña y aparece **Se cerró la sesión**, conservá los originales pendientes y elegí **Volver a abrir Ingreso documental**. Verificá la cuenta, la empresa y la obra antes de continuar.

Si perdés acceso durante una lectura, volvé a abrir el comprobante antes de usar sus datos. En Nueva factura, si sólo falta acceso a las sugerencias de proveedores, podés revisar la lectura sin la sugerencia. Al editar, emitir o anular se vuelven a comprobar los permisos de la empresa y obra de la factura. Ante un rechazo, actualizá la ficha y verificá su estado antes de reintentar.

El sistema vuelve a comprobar esos permisos al guardar la revisión y al crear el borrador. Si cambian, volvé a abrir el ingreso y verificá la última revisión guardada. Para descargar un original pendiente necesitás acceso vigente a Facturas de proveedor en ese destino. Un adjunto de una factura ya emitida conserva las reglas de consulta de su comprobante.

Para una **nota de crédito o débito**, seleccioná la factura emitida del mismo proveedor, empresa, obra y moneda. La nota comparte la letra de la factura. Si la factura cubría varias OC, elegí el renglón de origen. Para una NC ingresá la cantidad y la percepción exacta a acreditar. Para una ND por diferencia de precio indicá la diferencia neta por unidad. Al emitir, la NC reduce la deuda de la factura y la ND abre su propia cuenta por pagar.

1. Seleccionar hasta **20 archivos por lote**, de hasta **3 MiB cada uno**, PDF/JPEG/PNG/WebP. La pantalla sube dos archivos por vez y muestra progreso individual. También admite **Ingreso manual sin archivo**. No se crea todavía ninguna factura.
2. Abrir **Revisar**. El original subido y verificado queda guardado. Si la lectura IA está habilitada, **Leer comprobante** o **Leer seleccionados** envía esos archivos al proveedor configurado, uno por vez. La propuesta queda en memoria de esa sesión; **Aplicar propuesta para revisar** reemplaza campos locales, sin guardarlos. Para facturas, verificá el proveedor propuesto por CUIT, razón social o nombre de fantasía. Si hay dudas, compará con el original y usá **Confirmar** o elegí el contacto manualmente. Al cambiar de página o de filtro, revisá la selección. Solo se leen los originales visibles, verificados y editables de la misma revisión.
3. Revisar proveedor, letra, fechas, renglones, precios con/sin IVA, IIBB y partidas EDT. La referencia fiscal opcional es distinta del número interno: texto literal, CUIT argentino, punto y número separados. Confirmar los componentes y la letra contra el original habilita la comparación.
4. **Comprobar coincidencias** muestra solo documentos accesibles: posibles duplicados, antecedentes anulados y archivo idéntico. No bloquea, fusiona ni reemplaza facturas. El historial sin referencia revisada no participa. Sin coincidencias no certifica unicidad; no es validación fiscal oficial.
5. **Guardar revisión** conserva también datos incompletos. Se puede cerrar y retomar en otro dispositivo con los permisos vigentes. Los cambios locales que no se guardaron y las propuestas IA pendientes no se recuperan. Si otra sesión guardó, se exige recuperar esa revisión antes de volver a escribir. Si perdés la conexión al guardar, descartar o crear un borrador, usá **Recuperar última revisión guardada** antes de repetir la operación. Se reemplazan los cambios locales.
6. Con los datos completos y el original verificado, confirmar la revisión guardada y pulsar **Crear borrador**. Original, resultado y factura se vinculan atómicamente. No emite, paga, aprueba ni modifica stock. Cada ingreso crea una sola factura; una carga nueva explícita es otra intención y puede generar una advertencia.
7. Ante una respuesta perdida, usar **Recuperar última revisión guardada** en el mismo ingreso. Si ya se creó la factura, **Abrir factura existente** recupera ese resultado. No crear otro ingreso para resolver un timeout. Recuperar reemplaza los cambios locales no guardados.
8. Si se corta la señal, elegí **Reintentar esta carga**. Si cerraste la pestaña antes de recibir respuesta, revisá **Pendientes** en el mismo navegador y volvé a elegir el archivo original con el mismo nombre, tipo, tamaño y contenido. Para un ingreso manual, volvé a elegir **Ingreso manual sin archivo**. Bloqer busca el intento pendiente antes de continuar. La bandeja conserva una referencia en el navegador, sin guardar allí el PDF ni la foto. Si el navegador bloquea el almacenamiento, el reintento local solo se conserva en la pestaña abierta. Después de una confirmación, seleccionar otra vez el archivo inicia una carga nueva. Un original eliminado por limpieza administrativa requiere una nueva carga.
9. **Descartar ingreso** y **Reabrir ingreso** conservan el historial antes de finalizar. La bandeja permite pendientes, borradores creados, descartados y lote, con páginas de 20 entradas.

**Un comprobante para dos o más OC de la obra**

1. Desde las facturas de la obra, cargá el original y abrí **Revisar**. Elegí el proveedor y **Orden de compra (opcional) → Contra varias OC**. Para consolidar, necesitás al menos dos órdenes del mismo proveedor, obra y moneda del comprobante.
2. En **Renglón del comprobante**, elegí la línea que figura en el original. Buscá la OC y pulsá **Vincular** en la recepción correspondiente. La línea conserva la descripción, cantidad, precio, descuento e IVA que ya revisaste. También podés elegir **Agregar renglón desde una OC**. Si usás precios con IVA incluido, completá el precio bruto del original.
3. Repetí por cada línea. En **Reparto de percepción por OC**, completá los importes o usá **Aplicar sugerencia** y ajustá los centavos según el comprobante. **Guardar revisión** conserva los vínculos y el reparto, incluso si faltan datos. Podés cerrar, volver a abrir y consultar el mismo original.
4. Cuando la suma coincida con la percepción del comprobante, confirmá la revisión guardada y elegí **Crear borrador**. **Abrir factura existente → Editar reparto** permite revisar los importes en el borrador. **Emitir factura** crea una sola cuenta por pagar por el total. El original queda adjunto a esa factura.

**Consulta sin edición:** con permiso AP de lectura, el detalle muestra **Revisión guardada (solo lectura)**: contacto, letra, fechas, precios con/sin IVA, IIBB, renglones y partidas EDT, notas y referencia del proveedor. Conserva los datos incompletos tal como se guardaron; no es una factura ni presenta un total validado. Una referencia ajena o inexistente se muestra como no disponible. **Recuperar última revisión guardada** actualiza la consulta. No se ofrecen guardar, crear borrador, descartar ni lectura IA. Un ingreso descartado conserva su resumen; si ya finalizó, **Abrir factura existente** lleva a los datos de la factura con autorización vigente.

El comprobante muestra la referencia del proveedor por separado. En **Editar** podés corregirla en un borrador de factura o nota en moneda habilitada. Confirmá de nuevo cuando cambien la letra o sus componentes. Para las facturas y notas consolidadas, revisá la referencia en el ingreso antes de crear el borrador. Los permisos de empresa y obra se comprueban al recuperar, descargar, guardar y crear.

## 13. EDT y costos, rentabilidad y reportes (nivel proyecto)

### 13.1 EDT y costos (control de costos)

La moneda de los montos es la del presupuesto seleccionado y también se identifica en la exportación CSV. Las cantidades de compra/recepción/consumo muestran **—** cuando las unidades de los recursos no son comparables con la unidad de la partida; consultá su detalle o el tablero del recurso. Los totales de cantidades tampoco suman partidas con unidades distintas. El dinero conserva su cálculo aunque una cantidad no sea comparable.

El comprometido abierto se calcula por cada compromiso de origen antes de sumar: una factura que supera su OC no consume el saldo de otra OC ni de otro tipo de costo. Las NC/ND sin OC directa siguen el compromiso inequívoco de su factura de origen; si la relación es inconsistente o ambigua, Bloqer pide revisarla en lugar de inventar un reparto. El detalle aplica el período elegido a cada documento. Las fuentes sin permiso se omiten con aviso y sus resultados no representan el costo completo de la obra. **Restablecer filtros** permite recuperar una consulta inválida sin perder el acceso al tablero.

Con filtros de fechas, los bloques del detalle se identifican como **Físico del período**, **Económico del período** y **Costo del período**; cantidades y montos corresponden a ese mismo lapso. No se muestran **Restante** ni **Saldo qty**, porque ese recorte no representa el saldo global de la partida. Sin filtros se conservan los acumulados históricos y esos saldos.

- **Menú:** Presupuesto y costos → **EDT y costos**.
- **Ruta:** `/proyectos/[id]/control-costos` (título de pantalla: **Estructura de Desglose de Trabajo y Costos**).
- **Detalle de partida:** en el listado, tocá una fila (código o nombre, p. ej. `1.1 Replanteo de Obra`) para abrir el detalle en un **diálogo**, sin salir del tablero. La misma UX aplica al tocar el código EDT en **Materiales / Mano de obra / Equipos** (Operativo y Varianza). La ruta directa `/control-costos/[wbsNodeId]` sigue disponible (p. ej. Ctrl+clic). En el detalle, secciones de cobertura APU **Materiales / Mano de obra / Equipos** enlazan al tablero operativo de esa partida (cantidades; el presupuesto dueño del nodo EDT se resuelve solo).
- Es el **tablero de control de costos** del proyecto. Materiales / Mano de obra / Equipos (cantidades) y Compras (documentos) alimentan este tablero; no lo reemplazan. **Subcontratos** (Compras) es el listado de paquetes contractuales — no es un tablero de cobertura APU como Materiales/MO/Equipos.
- Compara **presupuesto baseline vs. real** por partida EDT, en capas: **comprometido**, **recibido** (informativo), **devengado**, **pagado**, más **certificado acumulado**. Es el tablero de **afectaciones** por partida (§0.2). Arriba de la tabla, dos gráficos lado a lado: **Composición del presupuesto** (torta APU planificada) y **Gasto por tipo** (barras Presup / Devengado / Exposición por categoría, [D-099]). Y **vistas de columnas** (Financiero / Compacto / Cantidades / % Avance / Personalizado; preferencia en el navegador).
- **Filtro por tipo de costo ([D-099]):** en la barra superior, selector *Tipo de costo* (Todos / Materiales / Mano de obra / Equipos / Subcontratos / Otros). Al elegir un tipo, la tabla reemplaza los importes por los del bucket, oculta columnas de cantidad / recepción / avance libro / certificado (son atributos de la partida entera, no de un tipo), y los totales del proyecto se recalculan para ese tipo. El CSV / PDF respeta el filtro (queda en la URL como `?costType=`).
- **Desglose por tipo de costo ([D-099]):** en partidas hoja, el chevron junto al código EDT abre filas de solo lectura por categoría presente (Materiales / Mano de obra / Equipos / Subcontratos / Otros). El presupuesto por tipo viene del APU; el gasto tipado de OC, factura, subcontrato y consumo. Categorías vacías se ocultan. En el diálogo de partida, sección **Por tipo de costo**. El chevron se desactiva cuando el filtro por tipo está activo (redundante).
- **Tipo en OC / factura de obra:** cada línea tiene **Tipo de costo**. **Auto-tipado al elegir partida ([D-099]):** si el APU de la partida tiene **una sola** categoría con costo (p. ej. baño químico = EQP), la línea se pre-tipa con esa. Si el APU es **mixto** (aunque una categoría sea mayoría), queda **Materiales** con hint “varios tipos, elegí el correcto” — evitá que un pedido de clavos en Replanteo se tipifique como Mano de obra. Si elegís un insumo APU específico, prevalece su categoría. Desde Pedir en Materiales / Mano de obra / Equipos, el tipado viene del tablero. Si cambiaste el tipo a mano, no se pisa al mover la partida.
- **Mano de obra externa ([D-099]/[D-109]):** no todo LAB es subcontrato. Contratás cuadrilla, empresa de albañilería o pagás un jornal como factura AP → tipo **Mano de obra** (tablero Recursos de obra → **Mano de obra**). Subcontrato con contrato + certificación (módulo Subcontratos) → **SUB**. Empleado propio con payee EMPLOYEE ([D-089]) → factura AP tipo **Mano de obra**. Alquiler de equipos → **Equipos** (tablero Recursos de obra → **Equipos**). No hay timesheet ni equipment log en v1.
- Si las líneas de factura de proveedor tienen partida EDT, el devengado/pagado se imputa **por línea**; si hay vínculo a línea de OC (`purchaseOrderLineId`, D-066), se usa esa partida; si no (legacy), se prorratea vía OC (D-055).
- **Monedas (D-122):** se identifica la moneda original del presupuesto. Si una fuente que contribuye al alcance consultado está en otra moneda, se impide el resultado económico con un mensaje y **Restablecer filtros**; no se convierte ni se omite silenciosamente. El cronograma temporal y los tableros de cantidades siguen disponibles.
- **Consumo inventario (D-124):** **—** / **Sin valuación** indica costo desconocido, sin sumar un subtotal conocido como total completo. **Variación de costo** conserva la comparación según exposición documental; no es valuación del consumo. El detalle y CSV/PDF mantienen advertencias. Los pagos se consultan por fecha de pago aunque su factura/certificado sea anterior al período; no se convierten en sin imputar por esa diferencia de fecha.
- **Fuentes restringidas:** los avisos identifican el área por su nombre, por ejemplo **Compras**, **Cuentas por pagar (AP)** o **Inventario**. Los totales incluyen solo las fuentes disponibles; no prueban el costo completo de la obra ni ausencia de consumos.
- **Exposición esperada** = **devengado + comprometido abierto** ([BR-COS-002] / [D-065]). Comprometido abierto = comprometido − devengado ligado al mismo compromiso. **No** usar `max(comprometido, recibido, devengado)` ni sumar OC + factura en bruto. Comprometido de OC = **neto** (`lineSubtotal`, [D-095]/[D-098]). Tipar por categoría **no cambia** las fórmulas: solo parte el mismo total.
- **% útiles:** % compra (comprometido/presup.), **% recepción** (costo recibido = cant. × PU neto de la OC / presup.; misma base que % compra), **% avance libro** (suma del % del día de partes APPROVED; si la partida nunca registró %, qty/presup. [D-045]), % económico (devengado/presup.), % exposición (exposición/presup.). Recibir el 100% de una OC chica no marca 100% de la partida. El **% recepción** puede ser 0 aunque el capataz haya cargado avance: no confundir con el libro. Un parte **SUBMITTED** todavía no mueve % avance libro. Facturas emitidas **sin vincular a la OC** no consumen el comprometido: la exposición suma OC + factura (aviso en el tablero). En el parte, editar % del día o cantidad mantiene el otro campo alineado al presupuesto de la partida.
- **Vista de columnas:** *Financiero* solo muestra montos ($), *Cantidades* separa qty y % avance libro / recepción, *% Avance* combina capas + %, *Compacto* deja lo mínimo (presupuesto, exposición, variación, %).
- **Detalle de partida (diálogo):** links a OC, subcontratos, facturas de proveedor y pagos (trazabilidad partida → documento); desglose por tipo.
- **Matching 3 vías (compras):** en detalle de OC, avisos si facturado supera recibido ± tolerancia de empresa ([D-067]); la recepción respeta tolerancia de sobrecantidad (0–5%).
- **Insumo APU en OC / factura tipada (opcional):** se puede ligar un insumo del APU de la partida para prellenar y para matchear cobertura en tableros MAT/LAB/EQP; la imputación de $ sigue en la partida EDT ([D-068] / [D-110] / [D-057]). En factura, el match de **cantidad facturada** prioriza `costAnalysisLineId` (no solo la descripción). El tipo de costo se sugiere desde la categoría APU ([D-099]).
- La ruta antigua `/reportes/presupuesto-vs-real` redirige acá ([D-098]).

**Smoke manual — trazabilidad partida → pago**

1. Presupuesto y costos → **EDT y costos** → abrir una partida con saldo (diálogo).
2. Compras → crear/confirmar **OC** imputada a esa partida (insumo APU opcional; **Tipo** Materiales u otro).
3. Registrar **recepción**; crear **factura de proveedor** desde la OC (“Traer líneas”) y **emitir** (el tipo se hereda de la OC).
4. Opcional: factura directa tipada **LAB** o **EQP** a la misma partida → debe aparecer en el expand por tipo.
5. Registrar **pago** de la CxP.
6. Volvé a abrir la partida en el diálogo: deben aparecer links a OC, factura y pago; la exposición = devengado + comprometido abierto; **Por tipo de costo** separa MAT vs LAB/EQP si tipaste distinto.

<!-- capture:36 edt-y-costos -->
![Bloqer — EDT y costos](./guides/assets/screenshots/36-edt-y-costos.png)

*EDT y costos.*

### 13.2 Rentabilidad y reportes

En **Rentabilidad**, si el presupuesto tiene planilla y contás con los permisos correspondientes, compará el **Monto contractual vigente** con la **Venta del presupuesto operativo**. No los sumes. El **Margen del presupuesto operativo** mantiene la referencia interna. Los ingresos para el margen bruto corresponden a la base elegida, certificado aprobado o facturado neto. El dinero efectivamente cobrado se consulta en el flujo de caja.

- **Tablero de finanzas de obra** (`/proyectos/[id]/finanzas`). Después de la visión rápida del mes calendario actual, **Tendencia mensual** muestra ingresos vs gastos por moneda para Este mes, 3, 6 o 12 meses.
- **Hub de obra:** Documentación y reportes → **Reportes** → `/proyectos/[id]/reportes` (título: **Reportes del proyecto**). Las cards se agrupan en **Financieros** y **Operativos**.
- **Financieros:** aging CxC/CxP, **Caja y proyección**, **Flujo de caja (detalle)**, **Ingresos vs gastos**, **Rentabilidad**.
- **Operativos:** **Avances del proyecto** (§13.3, D-120), **EDT y costos** (control $ por partida + composición APU + gasto por tipo + filtro por tipo de costo, [D-099]), **Certificaciones**, **Proveedores** (`/reportes/proveedores`: tabla, líderes por pedidos/monto/saldo CxP, concentración), **Análisis de compras** (varianza OC vs APU, [D-044]; **no** solapa con EDT), **Materiales**, **Subcontratos**.
- En la cartera de **Certificaciones**, el estado de cobro incluye las notas de débito emitidas vinculadas. En **Avances del proyecto**, una cuenta o cobranza cuyo vínculo no se puede comprobar genera una advertencia y deja sin calcular los cobros y saldos afectados. La facturación comprobable se sigue mostrando.
- **Proveedores de la obra:** `/proyectos/[id]/reportes/proveedores`. Elegí **Moneda** si hay varias. La tabla, los líderes y las descargas usan esa moneda. **Desde/Hasta** recorta OC, facturas y recepciones. El **saldo CxP** es el abierto de hoy y las métricas de CxP y pagos requieren acceso a Cuentas por pagar. Las certificaciones de subcontrato se consultan en **Subcontratos**. Exportá CSV o PDF.
- Cuando una factura emitida cubre varias OC, **Proveedores de la obra** y **Análisis de compras** descuentan del compromiso pendiente de cada orden el neto de sus propios renglones. El devengado y los pagos del comprobante cuentan una vez por proveedor, también en **Compras multi-obra**.
- **Entregas y cobertura de datos**, dentro de Proveedores: abrí un proveedor para ver las órdenes, su estado actual, **Entrega prevista** y **Última recepción**, y acceder a la OC de origen. El período selecciona las OC por fecha de emisión; sus recepciones confirmadas pueden ser posteriores. **Fecha prevista: X de Y OC** y **Con recepción registrada: X de Y OC** muestran la cobertura disponible. **Sin dato** o **Sin recepción registrada** no califican al proveedor. La última recepción no demuestra la fecha de entrega completa, ni se calcula un puntaje de puntualidad o calidad. El CSV incluye filas **ENTREGA_OC** y el PDF una tabla adicional con el mismo alcance y avisos.
- **Análisis de compras:** elegí presupuesto y fechas. **Desvíos en líneas de OC** usa la referencia APU guardada y la fecha de emisión de la orden. El CSV y el PDF completos también incluyen este detalle. **Compras multi-obra** limita los resultados a obras accesibles e identifica la moneda por fila.
- En **Compras multi-obra**, las fechas seleccionan las OC por emisión. El compromiso muestra el neto vigente, también en CSV, Excel y PDF. Si pediste 50 bolsas, recibiste 10 y cerraste las otras 40, solo quedan comprometidas las 10 recibidas y la orden sale de **OC abiertas**. Si reabrís el saldo, vuelve a figurar por las 50. Las facturas, la deuda y los pagos conservan sus importes.
- **Certificaciones y Subcontratos:** en Certificaciones la evolución usa fin del período, emisión de factura y fecha de cobranza según cada serie. Una nota de crédito aplicada reduce el saldo y no cuenta como cobranza. Se muestran Facturado y Cobrado con permiso de Cuentas por cobrar. En Subcontratos las fechas recortan certificaciones y pagos, mientras el contratado refleja los contratos activos. Pagado requiere permiso de Cuentas por pagar.
- **Portafolio:** muestra las obras accesibles y la moneda de cada importe comparable. Consultá el detalle de obra cuando las fuentes no tengan una moneda común.
- **Rentabilidad** (`/proyectos/[id]/reportes/rentabilidad`). Elegí el presupuesto, la capa de costo y la base de ingresos. **Facturado neto** usa los subtotales de facturas emitidas de certificaciones de ese presupuesto, más notas de débito y menos notas de crédito emitidas de la factura de origen. El IVA, IIBB y las ventas directas quedan fuera de esta base. Consultá las ventas directas en **Facturas** de la obra según tus permisos. **Certificado** conserva el acumulado aprobado. El margen se calcula cuando ingresos y costos tienen una base comparable. `OWNER` y `ADMIN` pueden consultar el margen neto con los GG imputados.
- **Ingresos vs gastos** (`/proyectos/[id]/reportes/ingresos-gastos`). Leé certificado por fin del período, facturado por emisión y cobrado por fecha de cobranza. El costo devengado se presenta por fecha de factura o certificado de subcontrato y el pagado por fecha de pago. Con monedas distintas, el reporte separa las cifras y deja el margen sin calcular. Una fuente deshabilitada o sin permiso queda fuera de la lectura.
- **Proyección de caja** desde **Flujo de caja** de la obra. **Fecha de proyección** combina caja confirmada hasta la fecha elegida con saldos abiertos actuales cuyo vencimiento cae en esa fecha o antes. Para simular una demora, marcá **Comparar atraso de cobranza**, ingresá **Atraso hipotético (días corridos)** y elegí **Aplicar**. Se admiten enteros entre 0 y 3650 días y una fecha de proyección desde hoy, según la zona horaria de la empresa. Para las cobranzas vencidas, el atraso parte de hoy; para las futuras, de su vencimiento. **Capital con atraso** y **Diferencia frente a la base** se muestran por moneda, junto con el saldo que pasa fuera de la fecha elegida. Cero días reproduce la base. **Limpiar** restablece los filtros del panel. La comparación requiere acceso a Cuentas por cobrar; si otra fuente no está disponible, se identifica la información parcial. El escenario solo cambia esta consulta: no modifica vencimientos, saldos, movimientos ni avisos. La exportación de Flujo de caja conserva los movimientos registrados y no incluye este escenario.
- **Gastos generales de obra:** `/proyectos/[id]/reportes/gastos-generales` — compara **presupuesto GG** (partidas cuyo nombre/grupo sugiere «Gastos generales», «Indirectos» o código `GG…`) vs **gastado** = **devengado** en esas partidas + **devengado** sin partida EDT + **GG de empresa imputados** (OWNER/ADMIN; solo si la moneda coincide). El comprometido abierto se muestra aparte. Si hay varios presupuestos aprobados/cerrados, abre el principal; el filtro permite ver una adenda. Export CSV. Requiere permiso de control de costos. No reemplaza EDT y costos ni la Imputación de gastos generales corporativa.
- **Hub de empresa:** Empresa → **Reportes** → `/reportes` — mismas secciones **Financieros** (rentabilidad multi-obra, aging CxC/CxP, flujo de caja, GG por proyecto) y **Operativos** (portafolio, compras multi-obra, inventario) ([D-098]).
- Para abrir **Portafolio** necesitás lectura de proyectos y los módulos Proyectos y Presupuestos activos. Para **Compras multi-obra**, necesitás Compras habilitado y lectura de compras u órdenes de compra.
- En el reporte **Subcontratos** de una obra activa, **Crear contrato** aparece junto a las partidas pendientes cuando tenés permiso para editar subcontratos.
- **Exportar:** en cada pantalla de reporte, menú **Exportar** → **CSV** / **PDF** (o botón **Exportar PDF** si solo hay PDF). Contabilidad/tesorería/finanzas/inventario/registro siguen el mismo patrón; algunos libros ofrecen también XLSX.
- **Exportar listados de obra:** **Facturas proveedor**, **Facturas emitidas**, **Órdenes de compra**, **Solicitudes de compra**, **Recepciones**, **Pagos** y **Cobranzas** ofrecen **Exportar → Excel / PDF**, con la misma descarga y aviso **Generando…** que los reportes. Facturas, compras y recepciones conservan sus filtros de búsqueda y clasificación o estado. Pagos y Cobranzas incluyen el listado completo autorizado. La paginación de pantalla no recorta el Excel. Las descargas respetan empresa, obra, permisos y módulos de consulta, y mantienen cada moneda sin sumar importes de monedas distintas.
- **Límites de esos listados y Facturas y gastos corporativos:** hasta **10.000 registros**. Si se supera ese límite se informa el error; acotá los filtros donde estén disponibles. El **PDF** puede limitar el detalle: el pie identifica las filas omitidas y pide **Excel** para el detalle completo.
- **Envíos programados por email:** `/proyectos/[id]/reportes/programados` (obra) y Configuración → **Reportes programados** → `/configuracion/reportes`. El listado muestra el catálogo por alcance (**Empresa general** / **Un proyecto**) y por sección (**Financieros** / **Operativos**). En el alta, elegí el alcance con las dos tarjetas. Formato **PDF** o **CSV (Excel)** según el reporte. *Presupuesto vs real* quedó absorbido por **EDT y costos** y no se ofrece en envíos nuevos. **Libro de obra — parte del día** ([D-100]): solo en alcance empresa, solo PDF, multi-obra ACTIVE, un adjunto por parte del día de la corrida (no aparece en el catálogo de una sola obra). En el detalle de un envío **Activo**, **Enviar ahora** (junto a Volver / Pausar / Eliminar) genera y manda el correo de inmediato; pide confirmación y **no** mueve la próxima ejecución programada. El job automático en Vercel Hobby corre **una vez al día** (05:05 UTC); si necesitás el adjunto ya, usá **Enviar ahora**.

  **Reportes de esta configuración** muestra la selección guardada, incluidos nombres legados si corresponde. **Reintentar fallidos** usa el día original de los fallos confirmados de los últimos siete días. Una entrega **Sin confirmar** queda en el historial y fuera del reintento. **Enviar ahora** crea una nueva entrega explícita y comprueba los permisos vigentes de cada destinatario. Si no queda un adjunto autorizado, la entrega figura **Omitida**. **Enviar por email** desde un reporte permite elegir una dirección si tenés permiso para exportarlo.

  En el historial, **Enviado** significa que el proveedor de correo aceptó el envío; **Correcto** indica que aceptó los nuevos envíos de esa corrida. No confirman entrega al destinatario ni lectura. **Sin confirmar** significa que no se pudo confirmar esa aceptación y no entra en **Reintentar fallidos**; no asumas que el correo no salió ni lo repitas sin revisar el historial.

### 13.3 Avances del proyecto — lectura para dirección

**Cierre semanal R-002.** En **Cronograma → Reporte de avances**, la semana va del lunes a hoy. En el Gantt de escritorio, el reporte abre con el presupuesto base visible y su moneda. Al volver a un reporte que incluía varios presupuestos, recuperás ese alcance. Si el Libro de obra está deshabilitado, la ficha de la tarea muestra el plan y señala que el avance físico está sin fuente. Para cerrar una semana anterior, elegí ambas fechas y pulsá **Aplicar**. En **Detalle por partida**, podés buscar por tarea o marcar **Debajo del plan**. El desvío se expresa en puntos porcentuales y se calcula restando el plan vigente al avance del libro aprobado. Requiere ambas mediciones. **Ver tarea** abre el Gantt en esa tarea y conserva el corte, el presupuesto y la moneda. La ficha distingue el avance al corte de las barras actuales. **Volver al reporte del corte** recupera el mismo alcance. **Exportar → Excel** conserva estos valores en **Partidas** y la cobertura en **Resumen**. En la hoja Partidas, el físico y el plan son porcentajes numéricos y el desvío es un número en puntos porcentuales. Podés usarlos en fórmulas. Una celda de desvío vacía indica que faltan datos para comparar.

**Ruta:** Documentación y reportes → **Reportes** → **Avances del proyecto** (`/proyectos/[id]/reportes/avances`). En **Resumen** y **Cronograma**, el acceso **Reporte de avances** lleva a la misma pantalla.

1. Elegí **Presupuesto** y **Moneda**. Sin recortar presupuesto, se incluyen principal y adendas **Aprobados/Cerrados** de la moneda elegida. Una adenda suma alcance: no reemplaza al principal. No se convierten automáticamente presupuestos de otra moneda ni se mezclan sus importes.
2. Elegí **Movimientos desde** y **Fecha de corte**. Los accesos **Esta semana / Este mes / Últimos 90 días / Este año** completan las fechas y conservan el presupuesto y la moneda seleccionados. Usá **Aplicar** para actualizar el reporte con todos los filtros. El corte no puede ser futuro. La ventana visible admite hasta **120 meses calendario**; si la superás, acercá Desde al corte. Ese límite solo acota la evolución visible: los acumulados siguen contando desde el inicio hasta el corte y conservan el saldo anterior. Se considera la fecha de ejecución del parte y el estado aprobado que tiene hoy; no es una reconstrucción de cómo estaban aprobados los documentos en aquella fecha.
3. Leé **Ejecutado · libro aprobado** junto con su **cobertura** de la base ponderada y el conteo de partidas. **Última medición** indica la fecha de evidencia del libro al corte. El físico global pondera por costo directo presupuestado de las partidas hoja. Una partida sin medición conserva su peso: no significa 0% confirmado. Con cobertura incompleta el indicador dice **Ejecutado observado**, sin afirmar un global validado; sin ninguna medición válida, se muestra sin calcular. Un cero informado expresamente sí es una medición. Las partidas de costo **cero conocido** siguen visibles pero no tienen peso; un dato legacy/anómalo tampoco se valida por pertenecer a una de ellas. Si falta la base de costo de alguna partida, no se conoce el denominador completo: global, observado y cobertura ponderada quedan sin calcular, manteniendo los conteos y el detalle disponibles.
4. Compará **Plan y ejecución registrada**. El plan es la referencia del cronograma vigente recalculada para las mismas partidas y pesos. Si faltan vínculos o fechas, la cobertura lo indica. No equivale al plan original congelado ni a un pronóstico de fecha de terminación. **Real · cronograma completo actual** y **Tareas actuales · proyecto completo** muestran toda la obra hoy, aunque filtres una adenda o un corte pasado. Pueden incluir ajustes manuales o hitos completados por recepción y no se suman al libro.
5. Mirá **Certificado** sobre la venta de la planilla contractual vigente o el presupuesto según la base de la obra. Revisá **Costo devengado** y exposición sobre presupuesto de costo, y **Cobrado sobre facturado**. Cada indicador muestra su última evidencia disponible, ya sea **Último certificado**, **Último registro de costo** o **Última cobranza**. **Sin evidencia al corte** no significa un cero confirmado ni define un atraso por antigüedad. Cobrar un porcentaje de lo facturado no significa haber ejecutado ese porcentaje de la obra. Una nota de crédito aplicada reduce el saldo pendiente y no es una cobranza de caja. La exposición suma devengado y comprometido abierto. Evitá sumar la OC y la factura en bruto. Presupuesto menos exposición mide disponibilidad presupuestaria y no estima el costo necesario para terminar.
6. En **Pendientes para avanzar**, elegí **Tipo de pendiente** y abrí la evidencia de partes enviados, certificados pendientes, mediciones por certificar, documentos por facturar o saldos por cobrar según tus permisos. Las tareas muestran su situación actual en el proyecto completo. La sugerencia por certificar descuenta todos los certificados vigentes, incluso posteriores al corte, para evitar proponer una medición ya emitida. En **Detalle por partida**, buscá por código/nombre y usá **Sólo con pendientes** para concentrar la revisión; las tablas se paginan de a 20. Revisá unidad, cantidad, físico, cobertura y saldo. No sumes cantidades de unidades diferentes ni tomes una sugerencia de certificación como derecho automático de cobro. La búsqueda y los filtros de lectura del detalle no cambian el alcance de la descarga.
7. Usá **Exportar** → **CSV / Excel / PDF** para conservar el mismo alcance, corte y cobertura. **Enviar por email** ofrece CSV/PDF. **Envíos programados** permite incluir el reporte en una programación de obra con los formatos existentes. Revisá los avisos también en el archivo: los permisos se aplican antes de generar cada sección.

**Advertencias de datos:** porcentajes de partes anteriores a junio de 2026 pueden haberse cargado como acumulados en vez de incrementos. El reporte conserva la evidencia y muestra la ambigüedad. Una fuente restringida queda sin cobertura ni conteo de faltantes. **Por ejecutar según %** usa el porcentaje físico y la base presupuestada, mientras **Cantidad ejecutada** muestra la cantidad registrada. Las ventas directas sin vínculo al presupuesto quedan fuera del ratio contractual. **Ver facturas de la obra** abre el listado de facturación si tenés permiso. Las fuentes en otra moneda se informan por separado.

La comparabilidad se comprueba en cada fecha de la evolución: una incidencia posterior no borra los meses anteriores que sí eran calculables, también en Excel y PDF. Una cantidad contractual ausente aparece sin dato, no como cero. Si Compras o Subcontratos están deshabilitados, los avisos identifican las fuentes excluidas de las capas de costo. En el PDF las barras negativas se dibujan a la izquierda del origen cero.

**Cómo decidir:** una brecha entre físico y certificado orienta a revisar mediciones; un saldo vencido orienta a revisar cobranzas; una exposición superior al presupuesto orienta a revisar costos. Cada pendiente conserva la operación que lo originó. La falta de base, permiso o medición se muestra como tal y nunca confirma que la obra no avanzó. R-002 no calcula EAC ni una fecha futura de finalización.

---

## 14. Finanzas corporativas, gastos generales e inventario (nivel empresa)

En **Finanzas → Proyección de liquidez (90 días)**, **Pagos de Oficina** conserva la lectura de pagos corporativos. Elegí **Oficina y obras** (`/finanzas?proyeccion=consolidada#proyeccion-liquidez`) para ver cobros y pagos abiertos de la empresa activa y las obras autorizadas. Revisá el alcance indicado. La caja inicial de Tesorería corresponde a la organización y se toma una vez por moneda. **Detalle por origen y mes** permite distinguir Oficina y obras. Los vencidos entran en el primer mes. Una factura parcialmente cobrada aporta sólo su saldo. No se computan certificados sin facturar, borradores ni ingresos hipotéticos. Un guion indica una fuente no disponible.

Si hay movimientos confirmados o conciliados con fecha futura, aparece **Saldo registrado** en lugar de **Caja hoy**. El saldo ya incluye esos movimientos, incluso si superan los 90 días. Verificá la disponibilidad actual en Tesorería antes de programar pagos.

#### Certificado por facturar

En **Finanzas → Oficina y obras**, **Finanzas de obra → Panorama**, **Flujo de caja** y **Reportes → Caja** se muestra el total de certificaciones aprobadas con importe positivo sin factura emitida por moneda. Abrí **Ver pendientes de facturación** para consultar el certificado de cada obra o **Ver factura en borrador** para retomar la existente. Se muestran los pendientes actuales de todos los períodos, incluso cuando elegís un corte para la caja. El filtro de moneda de la obra sí se aplica.

| Situación | Dónde se refleja |
|---|---|
| Certificado en borrador, emitido sin aprobación, rechazado o anulado | Fuera del pendiente de facturación |
| Aprobado con importe cero | Conserva la medición y queda fuera del pendiente de facturación |
| Aprobado con importe positivo sin factura o con factura en borrador | **Certificado por facturar** muestra su importe certificado, sin estimar impuestos ni vencimientos |
| Factura emitida | Sale de **Certificado por facturar**. Su saldo pasa a cuentas por cobrar y entra en la proyección si vence en el horizonte elegido |
| Cobro parcial o total | Tesorería toma el importe cobrado. Solo queda como deuda el saldo sin cancelar |
| Factura anulada | Si el certificado sigue aprobado y no tiene otra factura emitida, vuelve a figurar por facturar |

Estos importes no se suman a la caja proyectada. Se requiere acceso a las obras, a Certificaciones y a Cuentas por cobrar. **Información no disponible** indica que no se pudo verificar el alcance o los registros. Antes de cargar antecedentes, contrastá las ventas y depósitos ya registrados en la empresa para evitar duplicarlos.

Las facturas y cuentas por pagar **sin proyecto** requieren permisos de finanzas de empresa y respetan la empresa activa, también al abrir un documento desde un vínculo directo. Tener acceso financiero a una obra no habilita los documentos corporativos. Al editar líneas de facturas/gastos corporativos se conservan los importes guardados si cantidad, precio neto, IVA y descuento no cambian, igual que en obra. Cotizaciones y OC siguen perteneciendo a sus proyectos: no hay que duplicarlas como gasto general.

- **Finanzas corporativas** (`/finanzas`): tablero con **Indicadores** en grilla 4+4 (no copia los KPIs de Tesorería: saldo / ingresos-egresos del mes). **Fila 1 (empresa):** Egresos imputados a obras · Egresos corporativos · Facturas borrador (siempre visible, también en 0) · Pagos esperados (90d) (C×P corporativas abiertas con vencimiento ≤90d, incluye vencidas). **Fila 2 (CxP/CxC):** C×P corporativas · C×P vencidas · C×C abiertas · C×C vencidas. Luego **Tendencia mensual** (ingresos vs gastos; rangos Este mes / 3 / 6 / 12 meses; pestaña Caja para tesorería), proyección de liquidez y actividad consolidada. Contabilidad se abre desde el menú **Contabilidad**, no desde una card del tablero.
- **Transacciones** (`/finanzas/transacciones`): alta rápida de **gasto corporativo (AP)** a proveedor o **empleado** ([D-089], §12.2), **factura/CxC corporativa (AR, D-051)** y **ingreso solo caja** (`TREASURY_INFLOW`, sin obligación). El listado es el ledger de caja operativa (sin transferencias internas). Clic en la descripción = detalle del movimiento.
- **Cuentas por cobrar empresa** (`/finanzas/cuentas-por-cobrar`): consolida obra + filas **Empresa**; detalle y cobranza corporativa en `/finanzas/cuentas-por-cobrar/[id]`. **Ver comprobantes** abre **Comprobantes de venta** (`/finanzas/facturas`), solo empresa sin proyecto, con facturas y NC/ND. La factura vinculada abre `/finanzas/facturas/[id]` (NC/ND [D-115]).
- **Imputación de gastos generales** (`/finanzas/gastos-generales`): en **Método de imputación a obra** elegí **Manual (% empresa + imputaciones)** o **Automático por peso del CD**. El reparto automático usa el costo directo devengado neto en pesos. Para un comprobante en otra moneda, utiliza su cotización histórica comprobable. En **Vista previa del período** elegí un mes abierto y pulsá **Actualizar vista**. Si alguna fuente requiere una cotización comprobable, vas a ver **Cálculo suspendido** y `—` en los importes y pesos no calculables. En el **Resumen por período (imputación automática)** ese mes figura como **Abierto · Cierre suspendido** y **Cerrar período** queda deshabilitado. Los meses cerrados conservan sus importes fijados. Si reabrís un período, se aplica el criterio vigente de cálculo. [D-142]
- **Inventario corporativo** (`/inventario`): hub con **Productos**, **Depósitos**, **Movimientos**, **Transferencias** y **Reportes** (misma subnav en todas las pantallas). Productos (`/inventario/productos`), depósitos (`/inventario/depositos`), movimientos (`/inventario/movimientos`, ledger append‑only; el saldo se calcula sumando movimientos), transferencias (`/inventario/transferencias`) y reportes (`/inventario/reportes`: **Stock actual** y **Movimientos** confirmados).

<!-- capture:37 inventario-con-subnav -->
![Bloqer — Inventario con subnav](./guides/assets/screenshots/37-inventario-con-subnav.png)

*Inventario con subnav.*

### 14.1 Productos, depósitos y movimientos

**Unidad del producto (D-130):** podés cambiarla antes de su primer uso. Desde que se referencia en una solicitud, OC, APU, material de parte, transferencia o movimiento, queda fija; **Editar producto** lo informa y permite corregir los demás campos. Para trabajar con otra unidad, creá otro producto. Las compras vinculadas y los nuevos ingresos/consumos deben usar la misma unidad: Bloqer no convierte bolsas a kg ni kg a toneladas. El material del parte usa directamente la unidad del producto, sin un campo independiente. Un error de unidad conserva la operación sin efectos parciales; revisá el producto y la unidad del documento origen. No modifiques una OC confirmada para sortearlo. Los históricos se conservan.

En **Nuevo depósito**, **Obra (opcional)** permite elegir una obra autorizada o **Sin obra vinculada** para un depósito general. La búsqueda respeta la empresa y los accesos actuales. Editar conserva ese vínculo; un depósito histórico **Cerrado** no ofrece edición ni reactivación.

- Abrí **Productos** o **Depósitos** y entrá a la ficha. Con permiso de edición, **Editar** abre **Editar producto** (`/inventario/productos/[productId]/editar`) o **Editar depósito** (`/inventario/depositos/[warehouseId]/editar`); completá los campos disponibles y pulsá **Guardar cambios**. El SKU del producto y la empresa/obra del depósito conservan sus vínculos existentes. **Desactivar** / **Reactivar** pide confirmación y muestra los errores sin perder el contexto.
- El catálogo respeta la empresa activa; los productos compartidos del tenant siguen disponibles. Los depósitos y movimientos de obra requieren acceso a esa obra, incluso cuando el movimiento no tiene una imputación propia.
- El saldo físico se calcula por **producto y depósito**, sumando ingresos y restando salidas confirmadas. Imputar un consumo a otra partida no crea un stock independiente ni un negativo por partida. Los movimientos anulados quedan en el historial y no se suman al saldo actual.
- En la ficha del depósito, **Transferencias** limita el historial a ese depósito; **Ver todas** quita ese filtro. Una transferencia genera su salida y entrada juntas. Si se informa un costo nominal sin moneda registrada, el dato no constituye valuación de stock ni costo en ARS.
- Los formularios conservan los datos ante un error, impiden repetir el envío mientras procesan y muestran el resultado. Revisá el disponible después de cambiar producto u origen; el servidor vuelve a comprobar existencias al guardar.
- **Reportes → Stock actual / Movimientos** y sus exportaciones respetan el mismo alcance de empresa/obra. Los filtros de fecha requieren días válidos y un rango ordenado. Un ajuste histórico sin dirección definida no se presenta como ingreso positivo ni como saldo confirmado calculado a partir de esa cantidad.

> **Limitación vigente (D-083/D-124):** no hay motor FIFO/promedio ni reservas de stock implementados. Los importes nominales sin moneda y origen trazables se identifican con advertencia; **no se presume ARS ni costo cero**. Los consumos sin valuación no permiten crear un asiento contable nuevo por su precio nominal. Los asientos históricos existentes se conservan. Las recepciones con origen de OC comprobable conservan la moneda original de ese costo; no equivalen a una valuación del consumo.

---

## 15. Contabilidad (nivel empresa) — D-061 · D-062 · D-063

Contabilidad **gerencial interna** (libro mayor). No sustituye estados oficiales, AFIP ni ajuste por inflación. Visible solo para roles de company finance (§2.5).

### 15.0 Procedimiento — Puesta en marcha (una vez por empresa)

1. Confirmar módulo Contabilidad habilitado y usuario con permiso de editar/contabilizar.
2. Ir a **Contabilidad → Plan de cuentas** (`/contabilidad/cuentas`).
3. Si el plan está vacío: **Aplicar plantilla AR** (~40 cuentas típicas AR + reglas de mapeo). Es **idempotente por código** (reaplicar no duplica).
4. Revisar **Reglas** (`/contabilidad/reglas`): mapeo evento → cuentas Debe/Haber; ajustar si la empresa usa códigos propios.
5. Opcional: alta manual de cuentas (**Nueva cuenta**) si faltan rubros.

### 15.1 Pantallas (subnav)

| Etiqueta | Ruta | Para qué |
|----------|------|----------|
| Resumen | `/contabilidad` | KPIs: **Borradores**, **Contabilizados del mes**, **Resultado del mes**, **Activo a hoy** + card **Borradores pendientes** |
| Cuentas | `/contabilidad/cuentas` | Plan de cuentas; CTA **Aplicar plantilla AR** |
| Asientos | `/contabilidad/asientos` | Listado `DRAFT` / `POSTED` / `CANCELLED` |
| **Cierres** | `/contabilidad/cierres` | Cierre / reapertura mensual de tesorería + asientos (§15.3) |
| Reglas | `/contabilidad/reglas` | Mapeo evento → cuentas Debe/Haber |
| Libro diario | `/contabilidad/libro-diario` | Solo asientos `POSTED` |
| Sumas y saldos | `/contabilidad/sumas-y-saldos` | Trial balance por período |
| Situación | `/contabilidad/situacion-patrimonial` | ESP al corte (`asOfDate`) |
| Resultados | `/contabilidad/estado-resultados` | EERR del período |

Exports CSV/PDF (y XLSX en sumas, diario, ESP y EERR) desde `/api/reports/contabilidad/*`.

Si tu membresía abarca varias empresas, elegí el filtro **Empresa** para consultar o editar sus datos contables. Los enlaces de Contabilidad conservan el filtro. Si tu membresía está asignada a una empresa, se usa esa empresa.

En **Mayor**, acotá el rango si la pantalla advierte que la consulta supera el límite. Las exportaciones solicitan un rango más corto para entregar los movimientos completos.

### 15.2 Procedimiento — Día a día (auto-DRAFT + posteo)

```mermaid
flowchart LR
  OP["Operación (factura / cobro / pago / transferencia)"] --> DRAFT["Asiento DRAFT automático"]
  DRAFT --> REV["Contador revisa"]
  REV --> POST["Contabilizar → POSTED"]
  POST --> REP["Libros y estados gerenciales"]
  POST --> REV2["Revertir asiento (si hace falta)"]
```

1. Operar finanzas con normalidad (facturas, cobros, pagos, transferencias). Cada hecho relevante **crea un asiento DRAFT** en segundo plano (soft: no bloquea la operación si falla la contabilidad).
   Si el borrador no se generó, revisá las reglas contables y el asiento vinculado al origen. La operación confirmada conserva su validez; corregí o reintentá la generación contable desde las opciones del documento, sin repetir el pago, cobro o transferencia.
2. Abrir `/contabilidad` y revisar card **Borradores pendientes**, o ir a **Asientos** filtrando borradores.
3. Abrir el asiento:
   - Si tiene **origen operativo** (sourced): montos/moneda/estructura **bloqueados** (D-063); sí se pueden ajustar **cuentas** y textos.
   - Si falta solo la cuenta de percepción IIBB, el borrador conserva el IVA separado y describe la percepción junto al neto ([D-139]).
   - Si es **manual**: editable al 100%.
4. Pulsar **Contabilizar** → `POSTED`. **Nunca** se auto-posta.
5. Quienes editan contabilidad reciben aviso in-app (máx. uno cada 24 h por empresa) cuando hay borradores nuevos.
6. Corrección: **Revertir** un `POSTED` (crea asiento de reversa). Anular un borrador: **Anular borrador**.
7. Al **anular el documento origen**, se cancela el DRAFT vinculado. Si hay `POSTED` sin reverso, la anulación del origen **se bloquea**.
8. Correr reportes del período (Libro diario / Sumas y saldos / Situación / Resultados) — solo incluyen `POSTED`.

**Qué genera auto-DRAFT hoy**

| Origen | Asiento DRAFT |
|--------|----------------|
| Factura de venta emitida | Sí (devengo AR) |
| Factura de proveedor emitida | Sí (devengo AP) |
| Cobranza | Sí |
| Pago a proveedor | Sí |
| Transferencia interna | Sí |
| Ingreso corporativo solo caja (`TREASURY_INFLOW`) | Sí |
| Movimiento de tesorería cuyo origen ya es cobro/pago/apertura | **No** (anti doble conteo) |
| Consumo de stock / recepción | **No** aún (costeo diferido) |

> **Limitaciones:** sin cierre de **ejercicio** GL ni numeración correlativa de asientos; sí hay **cierre mensual operativo** (§15.3). Reportes gerenciales on-the-fly ≠ AFIP; multi-moneda por bloques sin consolidación FX; IVA/retenciones solo si hay cuentas en el plan.

<!-- capture:38 contabilidad-hub-plantilla -->
![Bloqer — Contabilidad hub + plantilla](./guides/assets/screenshots/38-contabilidad-hub-plantilla.png)

*Contabilidad hub + plantilla.*

<!-- capture:39 aplicar-plantilla-ar -->
![Bloqer — Aplicar plantilla AR](./guides/assets/screenshots/39-aplicar-plantilla-ar.png)

*Aplicar plantilla AR.*

### 15.3 Procedimiento — Cierre de períodos (bloqueo mensual) — [D-014] · [D-078]

Congela **movimientos de tesorería** y **asientos contables** cuya fecha cae en un mes cerrado. No es el cierre de gastos generales (GG / overhead), que es otro flujo en `/finanzas/gastos-generales`.

**Quién opera:** solo **OWNER** / **ADMIN** (permiso `PERIOD_CLOSE`). El módulo debe estar habilitado para el tenant.

#### Pasos — Cerrar

1. Ir a **Contabilidad → Cierres** (`/contabilidad/cierres`).
2. Verificar la empresa (si hay varias y el usuario no está anclado a una sola).
3. En la tabla **Períodos mensuales**, ubicar el mes (`YYYY-MM`) en estado **Abierto**.
4. Pulsar **Cerrar** → confirmar en el diálogo **Cerrar período**.
5. El período pasa a **Cerrado**. A partir de ahí, crear/editar/anular/postear/revertir con fecha en ese mes → error `PERIOD_CLOSED` (mensaje en español en pantalla).

Si al anular una operación el mensaje indica que su borrador contable está en otro período cerrado, un **Owner** o **Admin** debe reabrir ese mes. Después podés anular la operación y su borrador juntos ([D-135]).

#### Pasos — Reabrir

1. En el mismo listado, período **Cerrado** → **Reabrir**.
2. Ingresar **motivo obligatorio** (queda en auditoría).
3. El período vuelve a **Abierto**.

> **Orden recomendado del mes:** (1) terminar cobros/pagos, (2) **contabilizar** borradores del mes, (3) **conciliar** banco (§4.2), (4) **cerrar** el período. Cerrar antes de conciliar complica las correcciones.

> **No confundir**
> - **Cierre de período** (`/contabilidad/cierres`) = bloquea caja + GL del mes.
> - **Cierre de GG / overhead** (`/finanzas/gastos-generales`) = congela el prorrateo automático de gastos generales; **no** bloquea tesorería ni asientos.

<!-- capture:40 cierres-de-periodo-listado -->
![Bloqer — Cierres de período (listado)](./guides/assets/screenshots/40-cierres-de-periodo-listado.png)

*Cierres de período (listado).*

<!-- capture:41 dialogo-cerrar-periodo -->
![Bloqer — Diálogo Cerrar período](./guides/assets/screenshots/41-dialogo-cerrar-periodo.png)

*Diálogo Cerrar período.*

<!-- capture:42 dialogo-reabrir-con-motivo -->
![Bloqer — Diálogo Reabrir con motivo](./guides/assets/screenshots/42-dialogo-reabrir-con-motivo.png)

*Diálogo Reabrir con motivo.*

---

## 16. Qué acciones producen impactos económicos o contables

| Acción | Efecto económico | Efecto en tesorería | Efecto contable |
|--------|------------------|---------------------|-----------------|
| Aprobar presupuesto | Habilita baseline y certificaciones | — | — |
| Enviar/Aprobar/Devolver OC | Sin impacto económico (control de flujo y aprobación) | — | — |
| Confirmar OC | **Comprometido** | — | — |
| Recepción de OC | Ingreso de stock | — | — (sin auto-DRAFT aún) |
| Emitir factura de proveedor | **Devengado** + cuenta por pagar | — | **Auto-DRAFT** → Contabilizar a mano |
| Emitir y pagar ahora (AP) | Devengado + pagado en un paso | Movimiento `OUTFLOW` | Auto-DRAFT factura + Auto-DRAFT pago (no TREASURY duplicado) |
| Pago a proveedor | **Pagado** | Movimiento `OUTFLOW` (bloquea si fondos insuficientes) | **Auto-DRAFT** → Contabilizar |
| Certificación aprobada | **Certificado** | — | — |
| Emitir factura de venta | **Facturado** + cuenta por cobrar | — | **Auto-DRAFT** → Contabilizar |
| Cobranza / Cobrar ahora (AR corporativo) | **Cobrado** | Movimiento `INFLOW` | **Auto-DRAFT** → Contabilizar |
| Transferencia interna | — | TRANSFER_OUT + TRANSFER_IN | **Auto-DRAFT** → Contabilizar |
| Ajuste manual de cuenta | — | Movimiento `ADJUSTMENT` confirmado | Según reglas (si aplica) |
| Emparejar en conciliación | — | Movimiento → estado **Conciliado** | — |
| Cerrar conciliación | — | Sesión `CLOSED`; matches congelados | — |
| Cerrar período contable | Bloquea mutaciones del mes | No crea movimientos; **impide** crear/anular en fechas cerradas | Impide postear/anular/revertir asientos del mes |
| Aprobar cert. de subcontrato | Certificación aprobada + factura proveedor **en borrador**; la CxP nace al emitir la factura | — | Al **emitir** la factura → Auto-DRAFT |
| Imputar / cerrar GG (overhead) | Afecta rentabilidad neta | Según pago | Independiente del cierre de período GL |

### Diferencias entre estados económicos

```mermaid
flowchart LR
  PLAN["Planificado (presupuesto)"] --> COMP["Comprometido (OC confirmada / subcontrato)"]
  COMP --> DEV["Devengado (factura recibida)"]
  DEV --> PAG["Pagado (egreso de caja)"]
  CERT["Certificado (avance al cliente)"] --> FAC["Facturado (factura de venta)"]
  FAC --> COB["Cobrado (ingreso de caja)"]
```

---

## 17. Errores operativos a evitar

| Error | Consecuencia | Orden correcto |
|-------|--------------|----------------|
| Certificar sin presupuesto aprobado | Bloqueo o datos inválidos | Aprobar el presupuesto primero |
| Modelar insumos (hierros, etc.) como hijos EDT | Partidas certificables falsas / doble multiplicación | Insumos en el **APU** de la partida (D-057); ver filas APU expandibles (D-059) |
| Crear línea de compra o factura de obra sin partida EDT | El sistema lo rechaza | Imputar cada línea a una **partida hoja**; gastos generales → partida de indirectos |
| Aprobar tu propia OC cuando no corresponde | Sin segregación de funciones | Que apruebe otro; la autoaprobación depende de la política y del umbral |
| Confundir avance de Gantt con certificado | Reportes incoherentes | Real = libro de obra; Certificado = certificaciones |
| Sumar OC + factura como costo total | Doble conteo | Usar **exposición esperada** |
| Editar fechas de un contenedor del cronograma | Se pisa con el rollup | Editar solo hojas |
| Pagar sin factura/devengado | Caja sin respaldo | Factura → cuenta por pagar → pago (o Emitir y pagar ahora) |
| Duplicar contactos por rol | Datos partidos | Un contacto con múltiples roles |
| Marcar al empleado como **Proveedor** solo para pagarle | Ensucia el listado de OC | Rol **Empleado**; gasto sin OC (§12.2.1) |
| Pagar un subcontrato con OC o gasto genérico | Doble conteo / payee incorrecto | Certificar → emitir la factura del subcontrato (§10) |
| Creer que en obra todo pasa por OC | Subcontratos y reintegros mal cargados | OC = materiales; Subcontrato = paquete; gasto sin OC = reintegro/chico (§9) |
| Usar **Solo caja** (ingreso) para reintegrar a un empleado | El movimiento entra en vez de salir | Tab **Gasto / factura** + **Pagar ahora (egreso de caja)** |
| Creer que “apareció el borrador” = ya está contabilizado | Libros (diario/sumas/ESP) vacíos o desfasados | Revisar borradores y **Contabilizar**; los reportes solo usan `POSTED` |
| Dar company finance a PM/Compras “para ver más” | Ven hub/caja/GL de empresa | Usar roles de proyecto / `PROJECT_FINANCE` (D-056) |
| Cobrar/pagar esperando conversión de moneda | Descalce | Operar en la misma moneda de la cuenta |
| Reescribir el monto “a ojo” al pagar el total | Residual o rechazo | Usar el saldo pendiente que muestra el sistema (2 decimales); click en el saldo para autocompletar |
| Pagar con cuenta sin fondos | Operación bloqueada | Verificar saldo de tesorería antes |
| Esperar “Cobrar ahora” al crear factura de obra | No existe (diferido) | Cobrar desde CxC del proyecto |
| Buscar Recepciones en Recursos de obra | No aparece | Menú **Compras → Recepciones** |
| Cancelar pago/cobranza con movimiento **Conciliado** | Bloqueo | Desemparejar (o reabrir sesión) y recién entonces cancelar |
| Operar caja en un mes **Cerrado** | Error `PERIOD_CLOSED` | Reabrir el período (OWNER/ADMIN + motivo) o usar fecha de mes abierto |
| Confundir cierre de período con cierre de GG | Expectativa incorrecta | Cierres GL = `/contabilidad/cierres`; GG = `/finanzas/gastos-generales` |
| Cerrar el mes antes de conciliar / postear | Correcciones bloqueadas | Conciliar + Contabilizar → recién ahí Cerrar |

---

## 18. Checklists por rol

> **Hábitos diarios / semanales** (esta sección). Para un **smoke verificable** con rutas y criterios PASS/FAIL por rol (capacitación / UAT), usar  
> [`08-architecture/OPERATIONAL_SMOKE_CHECKLIST_BY_ROLE.md`](./08-architecture/OPERATIONAL_SMOKE_CHECKLIST_BY_ROLE.md) (J-02).

### Dueño / Director

- [ ] Usuarios y roles asignados (mínimo un `OWNER`/`ADMIN`); company finance solo a quien corresponda (D-056)
- [ ] Módulos habilitados confirmados con el proveedor del servicio (incl. Tesorería, Conciliación, Contabilidad, Cierre de períodos)
- [ ] Cuentas de tesorería creadas con saldo de apertura
- [ ] Contabilidad: **Aplicar plantilla AR** si el plan está vacío
- [ ] Revisión periódica de finanzas corporativas (`/finanzas`) y rentabilidad neta
- [ ] Campana / inbox y **Alertas operativas** revisadas (`/notificaciones/alertas`)
- [ ] Reportes programados revisados
- [ ] Comprender: los asientos **nacen en borrador** solos, pero hay que **Contabilizarlos**
- [ ] Cierre de mes: cobros/pagos OK → borradores contabilizados → conciliaciones cerradas → **Cerrar período** (`/contabilidad/cierres`)
- [ ] Si hay que corregir un mes cerrado: **Reabrir** con motivo auditado

<!-- capture:43 alertas-ultima-actividad -->
![Bloqer — Alertas · Última actividad](./guides/assets/screenshots/43-alertas-ultima-actividad.png)

*Alertas · Última actividad.*

<!-- capture:44 reportes-programados-omitido-fallido -->
![Bloqer — Reportes programados (Omitido ≠ Fallido)](./guides/assets/screenshots/44-reportes-programados-omitido-fallido.png)

*Reportes programados (Omitido ≠ Fallido).*

### Project Manager / Jefe de obra

- [ ] Proyecto en `ACTIVE`
- [ ] Presupuesto `APPROVED`/`CLOSED` (un solo APPROVED por obra)
- [ ] Partidas medibles con APU; **insumos en APU**, no como hijos EDT (D-057)
- [ ] Cronograma con fechas en hojas y dependencias FS
- [ ] Partida EDT primaria en tareas críticas
- [ ] Libro de obra al día y aprobado (materiales con partida EDT si hay varias partidas)
- [ ] Tablero **Materiales** revisado (faltantes → Pedir)
- [ ] Certificaciones periódicas (y CTA a factura cuando corresponda)
- [ ] Recepciones (Compras) y consumos (Inventario y consumos) al día
- [ ] **EDT y costos** revisado semanalmente (tablero de $; Materiales = cantidades; Compras = documentos)
- [ ] Smoke: partida → OC → factura → pago visible en el diálogo de la partida en EDT y costos

### Capataz

- [ ] Parte diario cargado (clima, cuadrilla, avance por partida EDT, fotos)
- [ ] Parte enviado (`SUBMITTED`) para aprobación del PM
- [ ] Materiales consumidos registrados (listado `/consumos`); partida EDT del material si el parte toca varias partidas

### Compras

- [ ] Política de compras revisada en `/configuracion/politicas`
- [ ] Tablero **Materiales** / **Tablero de compras** como punto de partida del faltante
- [ ] Todas las líneas con **partida EDT** (indirectos → partida de gastos generales)
- [ ] Solicitudes cotizadas (mínimo según política), comparando **precio y plazo**
- [ ] Desvíos de precio con **justificación** cuando corresponde
- [ ] OC enviada → aprobada (o **devuelta con motivo**) → **confirmada** al proveedor
- [ ] Recepciones registradas (menú **Compras → Recepciones** o desde la OC)
- [ ] Facturas de proveedor con partida EDT (desde OC o alta manual)
- [ ] Tras emitir factura/pago: verificar partida en **EDT y costos** (no solo en Materiales)

### Administración / Finanzas / Tesorería

- [ ] Facturas de venta emitidas desde certificaciones (o venta directa / anticipo)
- [ ] Cobranzas de obra aplicadas desde CxC del proyecto (click en saldo para autocompletar); revisar avisos **Listo para cobrar** ([D-072]) tras emitir facturas
- [ ] Ingresos corporativos con CxC desde Transacciones (Factura / cuenta por cobrar) cuando corresponde
- [ ] Ingresos solo caja (sin CxC) solo cuando no hay obligación de cobro
- [ ] CxC empresa revisadas en `/finanzas/cuentas-por-cobrar` (filas **Empresa**)
- [ ] Facturas de proveedor de obra: borrador → emitir, o **Emitir y pagar ahora** si hay permiso de tesorería
- [ ] Gastos corporativos desde Facturas y gastos / Transacciones (**A quién se le paga** = proveedor o empleado)
- [ ] Sueldos y reintegros mapeados al contacto con rol **Empleado** (§12.2.1 / §12.2.2); no solo texto en la descripción
- [ ] CxP revisadas; pagos con saldo a 2 decimales; fondos suficientes en la cuenta
- [ ] Exports CSV/PDF de CxP / facturas / transacciones corporativas cuando haga falta
- [ ] **Conciliación bancaria** del mes: importar extracto → emparejar → **Cerrar conciliación** (§4.2)
- [ ] Ajustes manuales de caja solo con motivo documentado (§4.3)
- [ ] Reportes de flujo de caja y aging revisados
- [ ] Si también tienen contabilidad: revisar **Borradores pendientes** del hub
- [ ] Pedir a OWNER/ADMIN el **cierre de período** cuando el mes quedó cerrado (§15.3)

### Contabilidad

- [ ] **Aplicar plantilla AR** (o plan de cuentas propio) + reglas de mapeo
- [ ] Revisar **Borradores pendientes** tras el día operativo
- [ ] **Contabilizar** asientos DRAFT (y **Revertir** si hay corrección)
- [ ] Correr Sumas y saldos / Libro diario / Situación / Resultados del período
- [ ] Exportar libros cuando haga falta (CSV/PDF/XLSX)
- [ ] Coordinar con tesorería: conciliación del mes antes del cierre
- [ ] Pedir / ejecutar **Cerrar período** del mes (OWNER/ADMIN) en `/contabilidad/cierres` cuando corresponda
- [ ] Recordar: gerencial ≠ AFIP; stock aún sin auto-asiento

---

## 19. Limitaciones actuales

| Limitación | Detalle |
|------------|---------|
| **Contabilidad: sin auto-POST** | Los asientos **sí** se crean en `DRAFT` solos (D-061); hay que **Contabilizar** a mano. Stock/consumos aún **sin** auto-DRAFT. Hay **cierre mensual operativo** (§15.3); **no** hay cierre de ejercicio GL ni numeración correlativa. Reportes gerenciales ≠ AFIP. |
| **Conciliación bancaria** | **Implementada** (manual + CSV/OFX, §4.2). **No** hay conexión API directa con el banco (integración futura). |
| **Contratos, adendas y órdenes de cambio** | El contrato de cliente y sus adendas se tramitan en §6.4. La consulta de obra respalda la orden de cambio y permite seguir hasta la adenda en §6.5. El presupuesto complementario se gestiona en §6.3. Quedan pendientes otras contrapartes y la corrección excepcional de instrumentos ya firmados. |
| **Respuesta de un contacto externo** | El jefe registra en la consulta técnica la respuesta recibida por el canal acordado con el contacto (§8.6). El acceso directo de clientes corresponde al futuro portal. |
| **Multi‑moneda en tesorería** | Cobros, pagos y transferencias exigen misma moneda. Contabilidad: bloques por moneda sin consolidación FX. |
| **Valuación de inventario** | Sin política FIFO/promedio configurable; por eso el costeo de stock no auto-asienta aún. |
| **Impuestos / retenciones** | IVA por línea + **Percepción IIBB** a nivel documento (alícuota editable, default 3% sobre neto [D-112]); otras retenciones manuales, sin módulo dedicado. |
| **Documentos** | Si el almacenamiento no está disponible, las nuevas cargas se bloquean. Los registros históricos **PLACEHOLDER** no tienen original descargable. |
| **Lectura asistida de facturas** | Solo cuando esté habilitada: alta manual de factura normal ARS, PDF/JPEG/PNG/WebP hasta 3 MiB, revisión y borrador. Sin deduplicación fiscal ni lectura para OC/NC/ND/otras monedas. Ver §12.2. |
| **Compartir OC** | PDF individual para compartir manualmente, y **WhatsApp y seguimiento** para envío oficial individual con revisión y confirmación cuando el canal esté configurado. El seguimiento distingue aceptación, entrega, lectura e incertidumbre; no confirma la compra. Ver §9.2 y §22. |
| **Anticipo a proveedor** | Disponible por OC en **Finanzas de obra → Proveedores → Facturas de proveedor → Anticipos a proveedores**. El estado por proveedor y moneda está en **Finanzas → Cuentas por pagar**. |
| **Cobrar ahora en factura de obra** | Disponible en alta manual de factura de proyecto ([D-077] / Q-055); requiere `EDIT TREASURY`. Certificación sigue: emitir → cobrar aparte. Corporativo: cobro opcional en Transacciones. |
| **Ajustes de caja** | **Hay UI** de ajuste manual por cuenta (§4.3). Ajustes de **stock** siguen sin pantalla dedicada de ajuste genérico. |
| **Notificaciones** | Preferencias email por categoría + digest OA ([D-114]); sin mute de campana / Web Push; polling 30 s (D-054). Libro de obra: in-app + email filtrado ([D-091]/[D-114]). |
| **Permisos** | La matriz es de solo lectura; los roles son fijos. Roster `ProjectTeamMember` solo para avisos ([D-091]); techos “solo su proyecto” (R-USR-007) aún sin enforcement. |
| **Nómina / RRHH** | Bloqer **no** liquida haberes ni aportes. El sueldo se registra como **gasto** ligado al empleado (§12.2.1). |
| **Segundo factor (2FA)** | No disponible; acceso con Google o email/contraseña. |
| **DOCX de guía** | Un solo entregable: `guides/Guía_Operativa_Bloqer_v2.docx`. Regenerar con `node build_guide.js` tras editar **esta** MD. |

> Estas limitaciones **no impiden** el uso productivo del sistema, pero deben conocerse para no asumir capacidades que hoy son manuales o inexistentes.

---

## 20. Referencias

- Panorama ejecutivo: [`PANORAMA_GENERAL_BLOQER_V2.md`](./PANORAMA_GENERAL_BLOQER_V2.md)
- Relevamiento técnico y clasificación A–G: [`RELEVAMIENTO_TECNICO_FUNCIONAL_BLOQER_V2.md`](./RELEVAMIENTO_TECNICO_FUNCIONAL_BLOQER_V2.md)
- Plan de mejoras corto plazo: [`PLAN_MEJORAS_CORTO_PLAZO_BLOQER_V2.md`](./PLAN_MEJORAS_CORTO_PLAZO_BLOQER_V2.md)
- Primer paquete de automatización y estado de validación: [`PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md`](./PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md)
- Smoke por rol (J-02): [`08-architecture/OPERATIONAL_SMOKE_CHECKLIST_BY_ROLE.md`](./08-architecture/OPERATIONAL_SMOKE_CHECKLIST_BY_ROLE.md)
- Changelog UI Lotes 1–6 (autores): [`guides/CHANGELOG_UI_LOTES_1_6.md`](./guides/CHANGELOG_UI_LOTES_1_6.md)
- Decisiones recientes: [D-050](./00-product/DECISION_LOG.md)–[D-055](./00-product/DECISION_LOG.md) (compras/EDT/AR/AP/decimales/notif) · [D-056](./00-product/DECISION_LOG.md) (company vs project finance) · [D-057](./00-product/DECISION_LOG.md)–[D-060](./00-product/DECISION_LOG.md) (EDT/APU) · [D-061](./00-product/DECISION_LOG.md)–[D-063](./00-product/DECISION_LOG.md) (contabilidad) · [D-064](./00-product/DECISION_LOG.md) (invitación por email) · [D-072](./00-product/DECISION_LOG.md) (cobranza CxC) · [D-074](./00-product/DECISION_LOG.md) (método de liquidación) · [D-075](./00-product/DECISION_LOG.md)–[D-080](./00-product/DECISION_LOG.md) (conciliación / OFX / reapertura) · [D-078](./00-product/DECISION_LOG.md) (cierre de período) · [D-089](./00-product/DECISION_LOG.md) (payee AP: proveedor o empleado; tres caminos de egreso)
- Tesorería / conciliación: [`02-modules/TREASURY.md`](./02-modules/TREASURY.md), [`02-modules/BANK_RECONCILIATION.md`](./02-modules/BANK_RECONCILIATION.md), workflow [`05-workflows/RECONCILE_BANK.md`](./05-workflows/RECONCILE_BANK.md)
- Cierre de período: [`03-finance/PERIOD_CLOSE_AND_LOCKS.md`](./03-finance/PERIOD_CLOSE_AND_LOCKS.md), workflow [`05-workflows/CLOSE_PERIOD.md`](./05-workflows/CLOSE_PERIOD.md)
- Contabilidad: [`02-modules/ACCOUNTING.md`](./02-modules/ACCOUNTING.md), [`08-architecture/ACCOUNTING_LEDGER_ARCHITECTURE.md`](./08-architecture/ACCOUNTING_LEDGER_ARCHITECTURE.md)
- Notificaciones: [`02-modules/NOTIFICATIONS.md`](./02-modules/NOTIFICATIONS.md)
- Estados canónicos: [`01-domain/STATE_MACHINES.md`](./01-domain/STATE_MACHINES.md)
- Fórmulas de costo: [`04-formulas/COST_FORMULAS.md`](./04-formulas/COST_FORMULAS.md)
- Módulos: [`02-modules/EXPENSES_AND_PAYMENTS.md`](./02-modules/EXPENSES_AND_PAYMENTS.md), [`02-modules/SALES_AND_COLLECTIONS.md`](./02-modules/SALES_AND_COLLECTIONS.md), [`02-modules/WBS_AND_COST_ITEMS.md`](./02-modules/WBS_AND_COST_ITEMS.md)

---

## 21. Mantenimiento de esta guía (obligatorio para el equipo)

1. **Fuente viva (única):** este archivo (`GUIA_OPERATIVA_BLOQER_V2.md`). Se **sobrescribe** en el mismo path ante cada cambio de producto.
2. **Entregable cliente:** únicamente `docs/bloqer2.0/guides/Guía_Operativa_Bloqer_v2.docx`.
3. **Centro de ayuda in-app ([D-090](./00-product/DECISION_LOG.md)):** hermano de esta guía, no la reemplaza. Ruta `/ayuda`. Catálogo en `apps/web/features/help/`. Todo PR del punto 4 debe actualizar **también** las fichas afectadas (pasos, rutas, keywords, related). Ver [`08-architecture/HELP_CENTER.md`](./08-architecture/HELP_CENTER.md).
4. **Cuándo actualizar:** todo PR que cambie rutas, menús, etiquetas, flujos de OC/CxP/CxC/tesorería/conciliación/cierres/contabilidad, presupuesto/EDT, notificaciones, permisos visibles o reglas de montos.
5. **Cómo regenerar el DOCX:** `cd docs/bloqer2.0/guides && node build_guide.js`.
6. **Capturas:** los bloques `📷 Captura sugerida` del DOCX aparecen como cajas grises con título y tip; **reemplazalos** con pantallazos reales del producto (no inventar UI). Priorizar las marcadas en §§4.2, 4.3 y 15.3 si el entregable incluye los módulos nuevos.
7. **Smoke:** validar con [`OPERATIONAL_SMOKE_CHECKLIST_BY_ROLE.md`](./08-architecture/OPERATIONAL_SMOKE_CHECKLIST_BY_ROLE.md) si el cambio afecta operación diaria.

---

*Documento vivo. Actualizado septiembre 2026: auto-tipado APU solo con categoría única ([D-099] amend; evita MAT→LAB en partidas mixtas), tableros Mano de obra / Equipos ([D-109]), vínculo APU en factura ([D-110]), caminito MO/EQP, Pedir tipado desde faltante, varianza CSV neto. Antes: agosto 2026 — descuento % en líneas ([D-093]); centro de ayuda `/ayuda` ([D-090]); payee AP proveedor o empleado (D-089, §3 / §12.2), conciliación bancaria (§4.2), ajuste manual de caja (§4.3), cierre de períodos (§15.3), métodos de liquidación, estados Confirmado/Conciliado, invitaciones sin token en URL, menús Tesorería/Contabilidad. Actualizar en el mismo PR que el cambio de producto.*

## 22. WhatsApp de la empresa

**Configuración → WhatsApp** (`/configuracion/whatsapp`) permite a Propietario/Administrador preparar el canal de su empresa. Puede consultarse sin disponer todavía del número. El estado distingue **Sin número conectado**, **Número conectado** y **Envíos deshabilitados**. Con el canal habilitado, **WhatsApp y seguimiento** envía la OC al proveedor y **Avisar aprobación por WhatsApp** avisa a un aprobador interno (§9.2). Ambos requieren revisión y confirmación explícita. El automatismo periódico y otros tipos de aprobación siguen pendientes. El PDF para compartir manualmente continúa disponible en la orden.

Si administrás varias empresas, elegí **Empresa → Ver empresa** antes de operar. Solo aparecen empresas activas a las que tenés acceso vigente. La selección se conserva al guardar, registrar bajas, revisar estados y cambiar de página. Una membresía limitada a una empresa no permite elegir otra; cambiar la URL no amplía permisos.

Cuando la plataforma esté preparada y el número esté conectado en Meta, abrí **Configurar conexión administrada**, completá ID de cuenta WhatsApp Business, ID del número y credencial, y usá **Verificar y conectar**. La credencial se guarda cifrada y no vuelve a mostrarse. Para renovarla en la misma conexión usá **Rotar credencial → Verificar y rotar**. Para otro número, primero **Desconectar número**: elimina la credencial y bloquea envíos nuevos conservando historia. Reutilizar una identidad desconectada requiere revisión técnica; no se reasigna a otra empresa.

En **Consentimiento y bajas**, elegí proveedor o miembro, cargá el teléfono internacional completo en dígitos y describí cuándo/cómo autorizó las comunicaciones de esta empresa. **Registrar consentimiento** no envía un mensaje. No se toma el teléfono del Directorio como autorización. Cambiar de teléfono requiere consentimiento nuevo; el anterior queda con baja. **Registrar baja** bloquea futuros intentos para ese destinatario. Con la recepción conectada, un mensaje completo **BAJA** o **STOP** registra la baja del remitente conocido; otras solicitudes se atienden manualmente desde la bandeja.

Los consentimientos se muestran de a 50, con total y navegación **Más consentimientos / Consentimientos anteriores**. Los registros antiguos siguen disponibles para registrar su baja, aunque haya más de 100 registros o muchas renovaciones. Al registrar una baja se conserva la empresa y la página consultada.

En **Historial de entregas**, elegí **Aceptados sin entrega ni lectura** en **Evidencia de recepción** y pulsá **Filtrar historial**. Anotá la **Referencia del envío** y el número de intento. **Aceptación registrada** indica cuándo Bloqer registró que Meta aceptó ese intento. El filtro sigue disponible si el canal está apagado o si el número fue desconectado.

Para comprobar la recepción, elegí **Con entrega o lectura** y buscá la misma referencia. **Entregado** y **Leído** muestran la fecha que informó Meta para cada evento, en hora argentina. Si llegó sólo la lectura, aparece sólo esa fecha. **Enviado** por sí solo deja el envío pendiente de constancia de recepción. Si para el mismo intento también se informó un fallo, revisá ambos registros. La compra se aprueba o confirma desde la OC.

**Todos los envíos** incluye también las preparaciones, los rechazos y los resultados inciertos. **Revisar estados pendientes** marca los intentos vencidos como inciertos y asocia la evidencia recibida. Un resultado incierto requiere revisar el intento antes de decidir cómo proceder.

La revisión procesa hasta 100 eventos por lote de la empresa, incluidas conexiones desconectadas. Si quedan eventos por recorrer, usá **Continuar revisión de estados** hasta ver **Recorrido completo**. Los eventos que no se pueden asociar se conservan sin impedir revisar los siguientes. **Reiniciar revisión** vuelve al inicio para intentar asociar evidencia nueva; el total pendiente distingue ese saldo del lote recién revisado. Nunca se reenvían mensajes como consecuencia de esta revisión.

### 22.1 Respuestas y bajas

**Respuestas de WhatsApp** abre la bandeja de la empresa desde Configuración → WhatsApp (`/configuracion/whatsapp/respuestas`). Propietario/Administrador consulta todas las respuestas de la empresa seleccionada. Desde **WhatsApp y seguimiento** de una OC, el mismo acceso (`/proyectos/[id]/ordenes-compra/[poId]/whatsapp/respuestas`) muestra únicamente respuestas vinculadas a esa orden y exige permisos vigentes para operarla.

El filtro **Revisión** distingue **Todas**, **Por revisar**, **Revisadas** y **Descartadas**. La bandeja es paginada y presenta remitente, fecha del mensaje, fecha de recepción y envío asociado. El texto se conserva tal como se recibió; audio, documentos e imágenes muestran su tipo y fecha con **Contenido no disponible en Bloqer. Revisalo en WhatsApp.** No se descargan adjuntos ni se ejecutan instrucciones recibidas.

Una respuesta que cita un envío conocido se asocia sólo si el destinatario y la conexión coinciden. Sin cita o ante dudas queda pendiente de asociación administrativa: **Elegir envío → Vincular respuesta** permite seleccionar una entrega compatible. No se deduce la OC por un número escrito en el texto ni por la última compra. Cambiar el vínculo vuelve la respuesta a **Por revisar**.

Usá **Marcar revisada**, **Descartar** o **Volver a por revisar** para registrar la atención interna. Si otra persona cambió la revisión o el vínculo, actualizá antes de decidir nuevamente. Las acciones conservan auditoría y no modifican texto, compras, aprobaciones, recepciones ni finanzas.

**Asociar respuestas pendientes** recorre citas pendientes en lotes de 100; **Continuar asociación** procesa los siguientes aunque haya respuestas sin correspondencia. Puede repetirse el recorrido cuando aparezca evidencia nueva. No vuelve a aplicar bajas ni reenvía mensajes.

**Baja registrada** indica que el mensaje completo **BAJA** o **STOP** dio de baja consentimientos coincidentes anteriores o iguales a su fecha. Se ignoran mayúsculas y espacios exteriores; «baja el precio» no es una baja. Un mensaje antiguo no revoca un consentimiento posterior. Revisar o descartar no revierte la baja; renovar consentimiento requiere evidencia nueva desde administración. No hay respuesta automática ni rehabilitación por mensajes **ALTA**/**START**.

Sin número, cuenta y recepción conectados podés abrir la bandeja y preparar la configuración; no habrá respuestas reales. La activación y el piloto con Meta son una comprobación posterior a la publicación.

### 22.2 Mi WhatsApp

En **Configuración → Mi perfil** (`/configuracion/perfil`), **Mi WhatsApp** muestra la empresa y su número oficial. Si hay varias empresas disponibles, elegí la que corresponde. Cada empresa requiere su propio vínculo. Sin conexión configurada o con la verificación deshabilitada, no se pueden solicitar códigos.

1. Si aparece **Verificar mi identidad para continuar**, ingresá nuevamente con la misma cuenta. Google debe confirmar una autenticación reciente. Si no se puede comprobar, no se habilita la operación.
2. Usá **Vincular mi WhatsApp** o **Solicitar cambio**. Revisá el destino, escribí tu número personal con código de país y tocá **Enviar código por WhatsApp**. Ingresá los seis dígitos con **Verificar código** en la misma sesión de Bloqer. Nunca compartas el código con el administrador ni lo envíes por chat.
3. El código vence en cinco minutos y admite cinco intentos. Si falta la constancia de entrega, usá **Actualizar**. Si cerraste sesión, usá **Cancelar solicitud** y pedí otro código en la sesión nueva. Esperá al menos un minuto entre envíos. Si se corta la conexión, revisá el pedido antes de repetirlo.
4. **Pendiente de aprobación** requiere otro administrador o propietario de esa empresa. En **Configuración → WhatsApp → Vinculaciones personales** (`/configuracion/whatsapp`), quien revisa contrasta el pedido con el titular por otro medio y elige **Aprobar** o **Rechazar**. La autorización vence en 24 horas. Sin segundo aprobador, usá Bloqer en la web.
5. En un cambio normal el número anterior permanece activo hasta la aprobación. Si perdiste el celular, usá **Bloquear ahora**. Un administrador también puede hacerlo desde **Números vinculados**. El bloqueo cancela las solicitudes abiertas. Para volver a vincular hay que verificar y aprobar de nuevo.

La vinculación identifica al titular en esa empresa. Los permisos se verifican en cada operación y la recepción de comprobantes requiere habilitación adicional. Los consentimientos de **Consentimiento y bajas** se administran aparte. Ante pérdida o sustitución, pedí al administrador que revise también los avisos al número anterior.

### 22.3 Recibir una factura por WhatsApp y revisarla en la web

Si se revoca el acceso mientras llega un adjunto y el ingreso queda descartado, un reintento del mismo mensaje permite completar la limpieza sin volver a mostrarlo. No hace falta reenviar el archivo para limpiar la copia.

1. Verificá en **Mi WhatsApp** que el vínculo con la empresa esté aprobado y que la recepción de facturas esté habilitada. Mandá un PDF o una imagen JPEG, PNG o WebP de hasta 3 MiB al número de esa empresa, desde tu número vinculado, como mensaje directo nuevo. Adjuntá el archivo original. Evitá reenviar mensajes, responder a una OC o usar grupos.
2. Abrí **Ingreso documental → Pendientes → Recibidos por WhatsApp** con tu cuenta. Usá **Ver original** y verificá la empresa antes de elegir una obra o **Sin obra**. Sólo aparecen destinos habilitados. El texto del mensaje no elige el destino. Si el archivo corresponde a otra empresa, elegí **Descartar → Confirmar descarte** y envialo al número correcto.
3. **Revisar** fija el destino del ingreso. Hasta confirmar, sólo vos podés consultar el original personal. La recepción pendiente tampoco se anuncia a otros usuarios en la campana. Si se corta la transferencia, actualizá la bandeja y elegí **Retomar transferencia** o **Continuar revisión**. En la revisión podés usar **Leer comprobante** si está habilitado, o completar los datos a mano. Corroborá receptor, proveedor, importes, fecha, referencias y órdenes contra el original.
4. Usá **Guardar revisión**, comprobá coincidencias y confirmá la revisión antes de elegir **Crear borrador**. El borrador y el adjunto pasan a los usuarios con permisos de esa empresa y destino. La emisión y el pago siguen sus propios pasos. Ante una respuesta perdida consultá **Borradores creados → Ver resultado**.
5. Si ya cargaste el archivo por la web, el chat o WhatsApp, revisá el listado antes de repetir la operación. Cuando se cruzan la web y WhatsApp, Bloqer bloquea el mismo archivo en la misma empresa y obra, aunque cambie el nombre. **Sin obra** se controla por separado. Una foto nueva o un PDF modificado pueden tener otra huella. Compará proveedor, letra, punto de venta y número.
6. Si falla la eliminación de la copia temporal, reintentá la transferencia o el descarte. También podés volver a **Ingreso documental** al reconectar con la misma cuenta y empresa en el mismo navegador. Si se conservó el identificador local, Bloqer comprueba si ya se completó la operación y sólo elimina la copia temporal cuando corresponde. Esto no confirma descartes pendientes ni crea facturas. Si no aparece el archivo, comprobá el vínculo, los permisos, la empresa y el formato. La recepción requiere conexión y no devuelve información por WhatsApp.

## Hallazgo — Cierre después de una entrega parcial · 15/12/2026

La indicación de §9.4 sobre disponibilidad corresponde a una etapa anterior. El procedimiento vigente está en [§9.2.1](#921-cerrar-el-saldo-y-reabrir-una-oc). Si ya no esperás ninguna de las cantidades pendientes, el Propietario o Administrador habilitado puede usar **Revisar cierre de saldo**. El cierre abarca todo el remanente. No permite elegir solo una parte ni elimina deudas.
