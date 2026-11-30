# Fórmulas propuestas — cierre del saldo de OC

**PROPUESTA, pendiente de aprobación — 30/11/2026.** Complemento de [contrato de cierre](../08-architecture/PURCHASE_ORDER_PARTIAL_CLOSE_CONTRACT.md), D-128/Q-076. No reemplaza todavía COST_FORMULAS ni habilita nuevas mutaciones. Todos los ejemplos son sintéticos, no importes de clientes.

## 1. Cantidades retenidas y desistidas

**Propósito:** cerrar el saldo completo sin fingir recepción ni editar la cantidad original.

**Variables:** `Q` cantidad original positiva; `R` suma de recepciones CONFIRMED, reconciliada con receivedQuantity; `K` cantidad retenida; `D` desistida. Decimal, escala de negocio 4.

**Expresión:**

```
K = min(Q, R)
D = Q - K
pendiente_operativo_con_cierre = 0
cantidad_pedida_vigente = K
```

**Ejemplo:** Q=100, R=60 → K=60, D=40. Original 100 y recibido real 60 permanecen guardados como antes.

**Casos borde:** R=0 permite desistir todo. R>Q conserva R real, K=Q y D=0 para esa línea; no aumenta compromiso ni borra la sobre-recepción. Si todas las líneas tienen D=0, no hay saldo para cerrar. Q no positiva, R negativa o suma de recibos inconsistente bloquean el cierre; no se reparan automáticamente.

**Usado en:** preview/servicio de cierre, cantidades vigentes de OC, materiales/recursos y planificación.

## 2. Componentes monetarios retenidos

**Propósito:** conservar centavos de los componentes originales sin reconstruir una OC confirmada desde un unitario redondeado.

**Variables:** `N` neto original de línea (`lineSubtotal`); `T` IVA original (`lineTax`); `Q/K` según §1; `H` redondeo half-up a 2 dp mediante kernel de dinero; subíndices `k` retenido y `d` liberado. Moneda original de la OC.

**Expresión:**

```
N_k = H(N × K / Q)
T_k = H(T × K / Q)
total_k = N_k + T_k
N_d = N - N_k
T_d = T - T_k
total_d = (N + T) - total_k
```

El kernel existente permite producto exacto con `multiplyDecimal` y división half-up al centavo con `divideDecimal(..., ..., 2)`; conservar strings decimales hasta `roundMoney`/`serializeMoney`. No redondear primero el cociente K/Q ni usar una división binaria.

No aplicar nuevamente descuento ni tasa de IVA sobre N_k: ya se conservaron los componentes aceptados del original. K=Q conserva exactamente cada componente original; K=0 retiene cero. No redondear de manera independiente ambos lados de la partición.

**Cabecera:** sumar N_k y T_k de líneas. Para la percepción IIBB original `P` y neto original total `S>0`, `P_k = H(P × ΣN_k / S)`; si S=0 y P=0, P_k=0. S=0 con P distinto de cero es inconsistencia y bloquea. `P_d = P-P_k`. Total retenido de cabecera = neto retenido + IVA retenido + P_k; total liberado = total original - total retenido. Verificar previamente coherencia de componentes de cabecera/líneas, sin reescritura histórica.

**FX:** conservar `fxRate` original a 6 dp. Total retenido ARS = H(total retenido × FX); total liberado ARS = total original ARS - retenido ARS. Original ARS debe ser coherente con su total/FX canónicos antes de cerrar. No consultar cotización nueva ni reconvertir facturas vinculadas.

**Ejemplo:** Q=3, K=1, N=10,00, T=2,10, P=0,30, FX=1. Retenido: neto 3,33; IVA 0,70; IIBB 0,10; total 4,13. Liberado: neto 6,67; IVA 1,40; IIBB 0,20; total 8,27. Ambos lados suman los 12,40 originales.

**Precisión/casos borde:** cálculos Decimal; solo montos finales a 2 dp. Cantidad y FX mantienen sus escalas; no pasar por Number. Precio bonificado conserva cero monetario aunque se cierre cantidad. Se verifica no negatividad y conservación por componente. Este cálculo es un ajuste del compromiso, no valuación de inventario ni cálculo de impuestos de una nueva factura.

**Usado en:** snapshot del cierre y presentación original/vigente/liberado; reportes netos toman N_k, no el total comercial ni IIBB.

## 3. Compromiso, devengado y exposición

**Propósito:** aplicar la reducción a la capa de compromiso, conservando reconocimiento de deuda y regla anti doble conteo.

**Variables:** `C_o` compromiso original de un origen en la base y grano del reporte; `L` reducción correspondiente al cierre activo; `C_v` compromiso vigente; `A_l` devengado vinculado al mismo origen con signos/documentos actuales; `A` devengado total; `O` compromiso abierto; `E` exposición.

**Expresión:**

```
C_v = C_o - L                  // sin cierre activo: L = 0
O = max(0, C_v - A_l)           // piso por origen antes de sumar
E = A + suma(O)
```

Se conservan los orígenes/granos y asignaciones de los reportes actuales. EDT/costos usa línea/partida; proveedores mantiene su agregación por OC. No trasladar exceso de una OC a otra. El reparto legacy D-066 usa los pesos de líneas originales; no dividir por el neto retenido que pudo quedar cero. Cerrar no altera A/A_l, deuda, pagos ni clasificación de NC/ND. La comparación entre reportes exige misma base, grano, moneda y filtros; no equiparar el piso por línea con el piso aplicado después de agrupar una OC.

**Ejemplos sintéticos, una única línea, moneda ARS, neto sin IVA:** original Q=100 a $10; recibido 60; compromiso retenido 600 y liberado 400.

| Situación | C_v | A=A_l | O | E | Consecuencia |
|---|---:|---:|---:|---:|---|
| Sin factura emitida | 600,00 | 0,00 | 600,00 | 600,00 | Sigue pendiente reconocer lo retenido/recibido |
| Facturado 400 | 600,00 | 400,00 | 200,00 | 600,00 | Cerrar no equivale a facturar ni pagar |
| Facturado 800 | 600,00 | 800,00 | 0,00 | 800,00 | La obligación no baja a 600 por cerrar |
| Caso anterior, NC válida de 200 | 600,00 | 600,00 | 0,00 | 600,00 | La NC actúa por su circuito AP |
| Factura 800 y NC válida de 600 | 600,00 | 200,00 | 400,00 | 600,00 | Reaparece abierto solo sobre el compromiso retenido |
| Reapertura del caso facturado 800 | 1.000,00 | 800,00 | 200,00 | 1.000,00 | Se restaura compromiso, no cantidades recibidas |
| Nada recibido, cierre total, facturado 800 | 0,00 | 800,00 | 0,00 | 800,00 | Se cancela espera física; deuda sigue vigente |

**Dos OC independientes:** OC A retenida 600 y facturada 800 aporta abierto 0; OC B de 500 sin factura aporta abierto 500. Devengado total 800 y exposición 1.300. El exceso facturado de A no consume el compromiso de B; aplicar un piso al total combinado daría incorrectamente 1.100.

**Casos borde:** DRAFT no agrega devengado; NC no se convierte en recepción negativa. Cancelar factura usa sus reglas AP, no cambia el cierre. Sin permiso/módulo para un componente, conservar las reglas vigentes de resultado no disponible; nunca rellenar deuda desconocida con cero.

**Usado en:** costo/EDT, desvíos/proveedores, saldo de partida, vistas financieras y exportaciones que consumen esas capas.

## 4. Tiempo del ajuste y reapertura

**Propósito:** una curva histórica no debe aparentar que el compromiso original ya era menor antes del cierre.

**Variables:** `t0` fecha del compromiso original en el reporte; `tc` fecha efectiva de servidor del cierre; `tr` fecha de reapertura; `L` liberado de §3; `C(t)` compromiso del origen al corte t.

**Expresión, para una secuencia y un origen:**

```
C(t) = C_o - suma(L de cierres ocurridos hasta t)
           + suma(L restaurado por reaperturas ocurridas hasta t)
```

El ajuste negativo se registra como evidencia del cierre sobre el mismo `commitmentId`; su reapertura agrega la misma magnitud positiva. No son asientos contables ni movimientos de caja. Los eventos simultáneos se ordenan por timestamp y ID; no hay backdating. Cierres sucesivos recalculan desde cantidades actuales después de la reapertura.

**Ejemplo:** compromiso 1.000 el día 1, cierre libera 400 el día 10 y reapertura el 15: cortes día 5 = 1.000; día 12 = 600; día 16 = 1.000. Facturas/pagos conservan sus fechas y efectos separados.

**Precisión/casos borde:** montos 2 dp en la base del reporte, calendario/zona de producto existentes. Un reporte de cohorte por fecha de emisión y situación actual no se transforma en reporte histórico; debe conservar su etiqueta/semántica. Sin cierres, la curva coincide con la previa.

**Usado en:** curva de progreso/compromiso y lecturas de historial; consultas vigentes toman el cierre activo.
