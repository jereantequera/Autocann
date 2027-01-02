# Changelog

## Afuera de la carpa, en `/m`

- **Una tarjeta "Afuera de la carpa"** con la humedad y la temperatura de la
  pieza (el DHT22 de la Raspberry) y cuánto difiere adentro.
- **Una frase que compara en g/m³**, no en %: si el aire de afuera tiene menos
  agua, sacar aire de la carpa baja la humedad; si tiene más, ventilar la sube.
  La humedad relativa no sirve para comparar dos aires a distinta temperatura.
- **Las curvas de 24 h** suman afuera como una línea punteada gris.
- `/m` sale con `Cache-Control: no-cache`: el teléfono mostraba la página del
  deploy anterior hasta que se le vencía la caché.

## La hora del riego

El aviso de `/m` asumía que se riega a las 9 de la mañana; en esta carpa se
riega a las 23. El horario de riego guarda ahora la hora (`hour`, 0–23; sin ella
vale 21), se elige en "Cambiar" y el aviso proyecta cuánto secó el aire hasta
esa hora. Un riego anotado a la mañana siguiente para la noche anterior cuenta
el secado desde la noche anterior, no desde que se lo anotó.

## Los próximos riegos, ya armados, en `/m`

Los riegos son en días fijos, así que la vista los arma antes: día, litros y
dosis, para sólo confirmarlos.

- **Días de riego** (`GET/PUT /api/irrigation-schedule`): qué días de la semana
  y cuántos litros por riego. Se cargan desde `/m` ("Cambiar").
- **Próximos riegos** (`GET /api/irrigation-plan`): los cuatro siguientes, cada
  uno con la semana del plan en la que cae y las dosis escaladas a los litros.
  El de hoy se confirma con un toque ("Confirmar riego") o se abre la hoja con
  esos valores ("Cambiar algo"). Si pasó un día de riego sin nada anotado,
  pregunta si se hizo; "No regué" lo saca.
- **Un aviso tranquilo, no una alerta**, cuando conviene adelantar o saltear:
  compara cuánto secó el aire desde el último riego (∫VPD, kPa·h) contra lo
  habitual de las últimas dos semanas. Habla sólo si la diferencia es grande
  (35 % más seco que de costumbre para el próximo riego, o 35 % más húmedo el
  día del riego), no manda nada a ningún lado y siempre termina en "tocá el
  sustrato": no sabe cómo está la maceta, sólo cómo estuvo el aire.

## El nodo de sensores lee SHT30 / SHT31

Para el sensor nuevo. El firmware `2027.01.01` de `sensor_node` acepta, por
cada entrada de `SENSORS`, un DHT22 en un GPIO o un SHT3x en el bus I2C
(GPIO 21/22, 50 kHz, dirección 0x44 o 0x45):

- **Driver propio, sin librería**: medición single shot sin clock stretching,
  CRC de cada valor (una lectura con un bit corrido se descarta, no se postea),
  reset por software al arrancar.
- **Si se traba**, la misma racha de 10 fallas que destraba un DHT22 libera el
  bus con nueve pulsos de reloj y un STOP, y resetea el sensor; con `powerPin`
  además le corta la energía con SDA y SCL en bajo.
- **El reporte dice el tipo**: `kind` y `addr` por sensor. En Sistema se ve
  `SHT3x · I2C 0x44` en vez de `GPIO n`, y si no contesta el aviso apunta al
  cable I2C, no al DHT22.
- Compilado con arduino-cli (core esp32 4.0.0, NodeMCU-32S) en las dos
  configuraciones: la de hoy y la del SHT31 como primario.
- HARDWARE.md explica el cableado, por qué el ESP32 tiene que quedar cerca del
  sensor (los BME280 de 2025 fallaron por el largo del cable) y el rol
  propuesto: SHT31 primario `a`, el DHT22 viejo al lado como testigo `c`.

## La carpa en el celular: `/m`

El registro de riegos quedó vacío todo el cultivo: anotar uno pedía abrir el
panel de escritorio y recorrer un formulario armado alrededor del plan de
nutrientes. `/m` es una página de una columna para el teléfono:

- **Cómo está la carpa, en una frase**: en rango, o húmeda/seca y por cuántos
  puntos; qué está haciendo el control; humedad, temperatura y VPD de hoja.
  Si el dato tiene más de 2 minutos, lo dice.
- **"Anotar riego"** abre una hoja con todo precargado (los litros del último
  riego, las dosis del plan de la semana ya escaladas): hoy, ayer o anteayer;
  lo del plan o sólo agua; pH, EC y nota opcionales. Se deshace desde el aviso.
- **Las últimas 24 h** de humedad, con la franja objetivo, y de temperatura.
- **Se instala** desde "Agregar a la pantalla de inicio" (manifest + íconos).
- **Sin alertas**, a propósito: la página dice el estado y no avisa nada.

## El sensor B toma el control si se cae el A

El 14/12 el sensor A estuvo 28 h sin leer y la carpa quedó en failsafe, con
todo apagado, mientras el B seguía posteando.

- **`AUTOCANN_INDOOR_BACKUP`** (por defecto `b` en `start_services.sh`): si el
  primario no tiene lectura fresca, el lazo controla con el respaldo **menos la
  diferencia aprendida** entre los dos. `b` está arriba de la lámpara y nunca se
  usa crudo.
- La diferencia se aprende mientras los dos leen bien (promedio móvil de
  ~15 min por tiempo, pasos de 30 s como mucho, sin pares a más de 10 °C o
  30 %), se guarda en Redis cada 5 min y se carga al arrancar. Hacen falta
  100 pares antes de que `b` pueda controlar.
- Cuando `a` vuelve, retoma el control. Sin diferencia aprendida, o con los dos
  caídos, sigue el failsafe de siempre.
- La web dice quién controla: en Sistema la fila de `b` pasa a "Respaldo,
  controla (corregido)" y el titular lo nombra; el panel lo agrega a la línea
  de estado. `indoor_source` vale `esp32_backup` y `sensor_status.backup` trae
  sensor, activo, listo y diferencia.
- **El sensor primario trabado se marca aunque no haya testigo** (#139): los
  chequeos de valor congelado y pegado al 100 % ahora corren siempre.

## La última hora, en el panel

Desde el home se veía cómo estaba la carpa ahora, pero no cómo había estado: la
estela del gráfico VPD son promedios por hora, así que toda la última hora era
un solo punto, y el gráfico de 1 h estaba en Estadísticas.

- **Bloque "Última hora" debajo del gráfico VPD**, siempre a la vista, sin
  pestañas: temperatura, humedad y VPD de hoja con su promedio, una curva de las
  muestras de la última hora (`/api/sensor-history?period=1h`, una cada cinco
  minutos, más la lectura en vivo), mínimo–máximo y cuánto subió o bajó.
- **Cuánto de la hora estuvo en rango**, contra la misma banda de la etapa que
  dibuja el gráfico VPD (la recibe por evento, no la pide de nuevo).
- Un hueco de más de dos muestras corta la curva en vez de unirla con una recta.
- En celular quedan las tres columnas, más chicas, para verlo de una.
- **Las curvas tienen ejes.** Sin ellos eran "una línea volando": ahora cada una
  tiene escala a la derecha (tres valores redondos), la hora abajo (de hace una
  hora a "ahora"), un punto en la lectura actual, la franja explicada
  ("objetivo 58 – 71 %") y, al pasar el mouse o tocar, la hora y el valor de
  esa muestra.
- **Franja horaria a elegir: 1, 2, 4, 6 o 12 h**, con chips arriba de los
  gráficos. El título la sigue ("Últimas 6 horas"), el "en rango" se calcula
  sobre esa franja y la elección queda guardada en esa pantalla. La API acepta
  ahora `period=2h` y `period=4h` en `/api/sensor-history`.
- **El home entra en la pantalla sin scroll.** Los chips son más chicos y van
  al lado del título; el bloque es más bajo (curvas de 56 px, mín · máx · cambio
  en una línea), y en escritorio el gráfico VPD toma el ancho que deja lugar
  abajo para todo lo demás (`--panel-vpd-reserve`). Medido sin scroll en
  1366×768, 1440×900, 1536×864 y 1920×1080.

## Tres días sin sensores, guardados como tres días de 24,6 °C

Del 2026-11-26 a las 16:35 al 2026-11-29 a las 20:58 los dos DHT22 del nodo de
sensores estuvieron trabados. El nodo siguió conectado y mandando su log, y los
sensores volvieron a leer a la primera cuando alguien lo desenchufó: no estaban
rotos, estaban colgados.

El lazo hizo bien lo que importa: vio la edad de la lectura, pasó a
`stale_data` y dejó todo apagado. Lo que hizo mal fue el registro. El filtro de
mediana ignora las lecturas vacías y siguió contestando 24,6 °C y 69,4 %, y eso
se guardó cada cinco minutos como `degraded` y se publicó como lectura actual.
Fueron 924 filas que nadie midió y un histórico sin un solo hueco, así que el
detector no tenía nada que reportar. El log del nodo ayudaba al engaño: su
latido repetía la última lectura buena sin decir de cuándo era.

- **Una lectura vieja no se guarda.** Pasados `stale_after_seconds` (120 s, la
  misma edad a la que el controlador deja de confiar), el intervalo cuenta como
  failsafe y no escribe fila (`runtime/loop.record_reading`, también en
  monitoreo). La clave `sensors` sigue saliendo, porque `/api/health` la lee como
  latido del lazo, pero sin los números de la lectura.
- **Un hueco más largo que la ventana se sigue viendo.** El detector suma la
  fila de antes de las 24 h, así que al volver la lectura sale el `data_gap` de
  los tres días en vez de nada.
- **El firmware del nodo (2026.11.29) intenta destrabar el sensor.** A las diez
  fallas seguidas, y después cada media hora, reinicializa la línea. Si el "+"
  del sensor va a un GPIO (`powerPin`), le corta la energía, que es lo único que
  lo destraba. El latido dice "sin lectura hace N min (última …)". **Sin
  compilar**: en la Pi no se pudo instalar `arduino-cli`.

## Las caídas del nodo de relés quedan anotadas, y la campanita se entera sola

El 2026-11-21 a las 00:17:38 el nodo de relés dejó de consultar, **en el mismo
segundo en que el lazo apagó el extractor**, y volvió a las 04:54:54 porque
alguien le cortó la energía. Fue la segunda vez: la caída del 2026-11-10 también
empezó en un `humidity_down off`, a las 18:14:15. Y fue con el firmware de #131
grabado: en 4 h 37 min no hubo ni un reinicio solo, ni por el `ESP.restart()` de
los cinco minutos ni por el watchdog de tarea. Lo que dejó al nodo así es
eléctrico (el arco al abrir una carga inductiva sin snubber), y se arregla en
la carpa: HARDWARE.md, "Lo que falta".

Lo que esto arregla es lo otro que pasó esa noche: **nada quedó anotado.** El
panel dijo "Nadie conmuta los relés" desde las 00:18, a una página que nadie
tenía abierta. La campanita no se enteró, porque las alertas sólo se calculaban
cuando alguien cargaba el panel, y `notifications` no tiene ni una fila de esas
horas. Para reconstruir la noche hubo que leer 227.000 consultas del log de
acceso del backend.

- **Cada caída queda en `control_events`**, bajo `relay_node`: `lost` con la
  hora del último contacto y `back:<cómo>:<segundos>` en la primera consulta
  después. `<cómo>` es lo que esa noche no se pudo saber de un vistazo: el
  motivo de arranque si el nodo se reinició en el medio (lo dice el uptime, no
  el motivo, que era `poweron` antes y después del corte), `same` si no se
  reinició y el corte fue del WiFi o de la Pi, `unreported` con firmware viejo.
  Una caída es un silencio de más de 60 s (`RELAY_NODE_OUTAGE_SECONDS`): el
  `WATCHDOG_MS` del firmware, cuando un nodo vivo abre todos los relés. El hipo
  de 52 s del 2026-11-18 no cuenta.
- **La campanita la registra cuando pasa.** El backend tiene un hilo de fondo
  (`web/background.py`) que cada 5 s mira si el nodo se calló y cada minuto
  registra las alertas igual que `GET /api/alerts`, aunque nadie tenga el panel
  abierto. Dos alertas nuevas: `relay_node_down` (crítica, mientras dura, con
  qué hacer según cuánto lleva) y `relay_node_gap` (advertencia, las que ya
  terminaron, con cuánto duraron y cómo volvió el nodo).
- **La bitácora lo cuenta con palabras**: "El nodo de relés dejó de contestar"
  y "Volvió el nodo de relés, después de 4 h 37 min sin contacto", justo al
  lado del `Se apagó el deshumidificador` del mismo segundo.

El fin de una caída lo ve la consulta que la termina, que es el único lugar con
las dos consultas en la mano; el principio lo ve el hilo, porque una caída es
justamente la ausencia de consultas. Las dos puntas escriben bajo un mismo lock,
y nada de esto es fatal: si la base rechaza la fila, el nodo recibe sus órdenes
igual y el próximo vistazo del hilo cierra la caída que quedó abierta.

## El nodo de relés se levanta solo, y cuenta por qué se cayó

Lo de abajo hace visible el apagón; esto es para que no haga falta mirarlo.

El nodo de relés no se cayó sin poder levantarse el 2026-11-10: **nunca estuvo
programado para levantarse.** Toda su respuesta a perder contacto era abrir los
relés y seguir consultando, para siempre. Lo que el firmware llamaba
`WATCHDOG_MS` no reinicia nada — desenergiza y sigue —, no había ningún
`ESP.restart()` en el sketch, y `connectWifi()` reintentaba `WiFi.begin()` sin
resetear la radio, que es justo lo que hay que hacer cuando la station queda
trabada. Peor: salía por la primera línea si `WiFi.status()` decía
`WL_CONNECTED`, aunque la IP fuera 0.0.0.0. Un nodo "conectado" para siempre,
sin red.

Ahora hay tres escalones, de lo barato a lo caro:

| Cuándo | Qué pasa |
|---|---|
| 60 s sin consulta buena | se abren los relés (como antes) |
| 5 min sin **ningún** contacto | `ESP.restart()` |
| 90 s sin alimentar el loop | lo reinicia el watchdog de tarea del chip |

El segundo mira el último contacto HTTP y no la última consulta buena, y la
diferencia es la que decide si reiniciarse sirve de algo: si la Pi contesta
cualquier cosa — un 500, el backend arrancando — el camino de red está sano y
el roto no es el nodo. El reinicio es para cuando no llega nada.

**Y ahora cuenta de sí mismo.** En la misma consulta, porque no tiene otro
canal: por qué arrancó, cuánto hace que está de pie, la señal y los reintentos
de WiFi. Un POST propio sería un segundo temporizador que puede
desincronizarse del primero, y no desincronizarse es por lo que este nodo sólo
consulta. Con esos cuatro números la Pi distingue lo que el 2026-11-10 fue
indistinguible: un nodo sano, uno con la antena al límite, y uno que se
reinicia en bucle por brownout.

Ese último abrió un agujero que el autoreinicio agranda: un nodo que se
reinicia cada cinco minutos **vuelve a consultar dos segundos después**, así
que por antigüedad de la consulta se ve impecable mientras la carpa pierde el
control en cada vuelta. Así que la Pi le cuenta los arranques, y tres en media
hora son *«El nodo de relés se está reiniciando solo»* — un aviso, no un error,
y ubicado por debajo de cualquier sensor roto: el titular se elige por posición
y lo que se adelanta a un primario caído tiene que ser peor que eso.

En su tarjeta de Sistema aparecen las mismas filas que en la de un nodo normal.
Con el nodo caído se leen en pasado — «De pie al irse: 2 min» —, porque son de
su última consulta y no de ahora, y "encendido hace 2 min" sobre una placa que
se fue hace quince horas dice exactamente lo contrario de lo que pasó. Con
firmware anterior al 2026-11-11 quedan en `--`, y el pie de la tarjeta dice
cuál de las dos cosas estás mirando.

Lo que ninguno de los tres escalones arregla: **si se cae la alimentación, no
hay firmware que lo levante.** Por eso HARDWARE.md ahora pide separar la fuente
del ESP32 de la de la placa de relés, con una fila ❌ propia en la tabla de
failsafes. Si el próximo arranque dice `brownout`, el arreglo es ése.

**Grabado el 2026-11-11**, al 78 % del almacenamiento, y con el diagnóstico de
la caída cerrado por el camino: alimentado sólo por USB el nodo arranca limpio,
asocia en 4 s con RSSI -52 y conmuta. O sea que **estaba colgado, no roto** —
que es exactamente la falla que los dos escalones nuevos levantan solos, y la
que el firmware viejo no levantaba nunca. El motivo exacto de esa caída se
perdió con el corte de energía, porque a esta placa no se le llega al USB sin
cortarle los 5 V primero; el autorreporte es para que la próxima no se pierda.

Dos cosas que conviene saber antes de leer el serie: el banner imprime
`E (227) task_wdt: esp_task_wdt_init(517): TWDT already initialized` **y eso es
lo esperado** — el core de Arduino ya inicializó el watchdog, así que el sketch
cae en `esp_task_wdt_reconfigure()`, y la línea siguiente dice `armado`. Y el
contador de arranques dispara al grabar, porque grabar es reiniciar: tres
reinicios en media hora son tres, los haga una falla o los haga una persona.
Se apaga solo a la media hora.

## El nodo de relés tenía que poder faltar

El 2026-11-10 a las 18:14 la placa que conmuta los relés se fue de la red. A la
mañana siguiente el panel decía **"Un poco húmedo · deshumidificando"**, con
*"El deshumidificador arrancó hace un momento"*, sobre un relé abierto que se
veía a simple vista; `/api/health` contestaba *"Todo en orden · 2 sensores
posteando"*, y así quince horas.

Nada mentía de más: **el estado de una salida es lo que el lazo pidió, nunca lo
que hizo un contacto.** Mientras el nodo consulta cada dos segundos la
diferencia no se nota. Lo que faltaba era alguien que notara que el pedido no
llegaba a ninguna parte — y nadie podía: el nodo de sensores postea su estado,
éste no postea nada, sólo hace `GET /api/outputs/desired` y aplica la
respuesta.

Esa consulta es toda la evidencia que existe, así que ahora **se anota**
(`relay_node_last_poll`), y de su antigüedad sale un veredicto que viaja con las
salidas, con la salud y con los nodos. Pasados 30 s — quince consultas perdidas
— la pantalla cambia donde ya estaba mirando, sin carteles nuevos:

- la línea de estado dice **"Nadie conmuta los relés"**, con cuánto hace y hacia
  dónde se está yendo la humedad igual;
- la fila del relé pedido deja de decir "prendido" y dice **"pedido · sin
  conmutar"**, en rojo: ni ámbar (que se lee *está andando*) ni gris (que se lee
  *el lazo lo dejó quieto*);
- el renglón que nombra la placa agrega **"· sin contacto hace 15 h 23 min"**;
- el titular de Sistema deja de poder decir "Todo en orden", y la placa aparece
  ahí con su propia tarjeta: sin firmware ni uptime ni heap, porque no reporta
  nada, pero con la IP desde la que consultó y cuándo fue la última vez.

En modo `gpio` no hay veredicto: entre la decisión y el pin no hay nadie que
pueda faltar.

## "Visto" y "Posponer", por alerta y en el backend

"Descartar" escondía **todas** las alertas cinco minutos y sólo en ese
navegador: en el celular seguían ahí, a los cinco minutos volvían, y un hueco de
anoche quedaba arriba del panel un día entero porque el detector mira las
últimas 24 h. Peor: una alerta nueva que llegaba en esos cinco minutos no se
veía.

Ahora cada alerta tiene **Visto** y **Posponer 1 h**, guardados en una tabla
`notifications` (la de la Fase 6, sin el despachador todavía), así que valen en
todos los dispositivos. La identidad de una alerta es su tipo dentro del cultivo
más el momento de su último evento: mientras eso no cambie es la misma y el
"visto" vale; un evento nuevo la vuelve a mostrar. La campanita de la barra
cuenta las que no viste y abre la caja con todas.
## Parche: el relé del humidificador se pega

El 2026-10-29 `humidity_up` se apagó a las 17:23 y a las 20:45 y la carpa
llegó igual a 97 % y 94 %: el contacto quedó cerrado y el humidificador siguió
con energía. Hasta cambiar el cableado, el lazo vigila eso
(`runtime/stuck_relay.py`): con la salida apagada hace más de 2 minutos, la
humedad por encima de la banda y subiendo 5 puntos o más en 3 minutos, manda el
POWER del humidificador por infrarrojo como **rescate**.

Es seguro porque si el relé se soltó de verdad el equipo no tiene energía y el
pulso no hace nada: sólo actúa en el caso pegado. El único caso malo — relé
pegado, equipo ya apagado y la humedad subiendo por otra cosa — lo prendería;
por eso la suba tiene que ser rápida, y se permite un segundo rescate a los 5
minutos que lo volvería a apagar. Después de dos no insiste. Cada rescate queda
en la bitácora.

El nodo tiene que tener el firmware que entiende `"rescue": true`: un botón
común sale con la salida encendida, un rescate sólo con la salida apagada.

## El control remoto del humidificador, en el panel

El panel tiene ahora los seis botones del control remoto del humidificador
(ON/OFF, Niebla, Constante, Purificar, Timer, Pantalla), debajo de Salidas.

El botón no sale de la Raspberry: queda esperando en el backend y el nodo de
relés lo levanta en su próxima consulta a `/api/outputs/desired`, lo manda por
el LED infrarrojo y lo confirma en la consulta siguiente (`?ir_ack=`). El panel
espera esa confirmación antes de decir "Enviado", y si no llega dice que no
llegó.

**Una sola orden por vez, y nunca dos veces.** ON/OFF es un toggle: dos pulsos
lo dejan apagado. Por eso un segundo botón mientras el primero no salió se
rechaza, la orden vence a los 10 s en vez de salir tarde, y el nodo no repite
un id que ya mandó. Con el relé del humidificador apagado los botones se
deshabilitan: el equipo no tiene energía para recibir nada.

Hace falta **reflashear el nodo de relés** por USB: el firmware viejo ignora el
campo `ir` y los botones vencen sin salir.

## El relé habilitaba el humidificador, pero no lo prendía

El humidificador arranca en *standby* cuando recibe energía: espera que le
aprieten el botón del panel o que le manden el ON por control remoto. O sea que
cerrar `humidity_up` dejaba la salida encendida, el panel mostrando que estaba
humidificando, y el equipo quieto. El relé lo habilitaba; nadie lo prendía.

Ahora el nodo lleva un LED infrarrojo en GPIO 19 y manda el código del botón de
encendido en la transición apagado → encendido de la salida, tres segundos
después de energizar para darle tiempo a arrancar.

**El pulso nace en el nodo, no en la Raspberry.** `/api/outputs/desired` son
booleanos de estado deseado, y un estado deseado no puede decir "apretá ON
ahora": el pulso es un evento, vive en la transición, y la transición sólo la
conoce el que la aplica. Haciéndolo local, el endpoint, el watchdog y los
failsafes quedaron exactamente como estaban — este cambio no toca una línea del
backend.

**El control remoto es un toggle, y eso ordenó el resto.** Tiene un solo botón
de encendido: manda siempre `0x01FE48B7` y el que alterna es el equipo, así que
dos pulsos seguidos lo apagan y reintentar "por las dudas" es peor que no hacer
nada. Lo que lo vuelve manejable es que el relé define el estado — cada cierre
deja el equipo en standby, que es conocido, y desde ahí un pulso suelto lo
prende. Por eso se manda sólo en la transición, nunca repetido, y se cancela si
la salida se apaga antes de que llegue a salir.

Si el pulso se pierde, el ciclo pasa sin niebla. Es el lado seguro de la falla:
nunca deja encendido algo que debería estar apagado. Para volver a intentarlo
alcanza con apagar y prender `humidity_up` desde el override manual, que ya
existía: eso devuelve el equipo a standby y recién ahí el pulso vuelve a tener
un estado conocido debajo. Mandar un POWER suelto, en cambio, lo apagaría si
resultara que sí estaba andando.

Lo que esto no cubre es que el equipo se apague solo con el relé ya cerrado —
tanque vacío, por ejemplo —, porque ahí no hay transición nueva. Eso pide
realimentación, y como este humidificador no tiene luz indicadora, el camino es
un sensor de corriente en el cable. Quedó anotado en HARDWARE.md.

Los seis códigos del control, cómo se capturaron y las trampas de medirlos están
en `firmware/relay_node/CONTROL_REMOTO.md`.

## Leaf VPD used the wrong vapour pressure

**What was wrong.** Leaf VPD is the saturation pressure at the leaf minus the
vapour pressure actually in the air: `SVP(T_leaf) - SVP(T_air) * RH/100`. The
control loop computed `SVP(T_leaf) * (1 - RH/100)`, which treats the measured
relative humidity as if it were measured at leaf temperature. The leaf runs
1.5 °C below the air, so this overstated the leaf's VPD by
`RH * (SVP(T_air) - SVP(T_leaf))`, about 0.16 kPa at 25 °C and 60 %. The humidity
band had the same mistake: it was inverted with the leaf's saturation pressure
instead of the air's.

**Effect.** The loop was holding the tent 5 to 7 RH points wetter than the
stage's band asks for. Early veg at 25 °C air: the band was 65 to 79 % before
this fix and is 60 to 72 % now. The dashboard's chart and the control loop
read the same band, so both were wrong together.

**What changes for you.** The loop will now dry the tent toward the correct
band. Right after deploying, expect the dehumidifier to run more and the
humidifier less than before, until the tent settles at the new setpoint. If
the tent sits at the bottom of the band, that is the correct behaviour, not a
fault.

**Old samples.** `leaf_vpd` values stored before this deploy were computed
with the old formula. A report or score that spans the deploy date mixes both
formulas; compare periods on either side of the deploy separately when you
judge the controller's performance.

## Un sistema de diseño en lugar de un kit

El dashboard tenía el aspecto de cualquier panel oscuro hecho con plantilla:
verde neón, brillos, degradés y una tarjeta alrededor de cada cosa, con el
mismo peso visual para el VPD que para el nombre de un relé. Ahora sale de un
design system propio, **Grafito**: tokens en dos temas (Grafito, y Noche para
la tablet de la pared con las luces apagadas), IBM Plex, y una regla que
ordena todo lo demás: el color es estado, no decoración.

- **Barra lateral** colapsable a íconos, con la carpa y su cultivo arriba y el
  estado del lazo abajo. Si el lazo está caído lo dice ahí, en todas las vistas.
- **Panel**: una frase contesta si la carpa está bien. Debajo, una carta de
  temperatura contra humedad con la franja que el lazo está sosteniendo
  (`/api/vpd-band`, calculada con las mismas funciones que el control) y la
  lectura como un punto; el VPD de hoja aparece al tocarlo, marcado como
  estimado. Pestañas Ahora y Bitácora (`/api/logbook`).
- **Una sola alerta**: con el lazo caído había tres cajas rojas diciendo lo
  mismo. Ahora es un cartel, con las advertencias plegadas adentro.
- Riego, Estadísticas, Reportes, Cultivo y Sistema rehechos con los mismos
  componentes. Reportes dice "tiempo con el VPD en rango" en lugar de un
  puntaje abstracto.

## La carga tenía un diseño, y era el de nadie

Abrir el panel pasaba por cuatro estados que nadie eligió: "Cargando...",
`--`, relojes de arena y un gráfico con ejes inventados de 0 a 1; a los 0,8 s
llegaban las alertas, que son las últimas en contestar, y empujaban todo el
panel 110 px para abajo. Y cuando no había lectura, los `--` quedaban en el
naranja y el azul grandes de un valor medido.

- **Un solo estado de carga.** Hasta que llegan las primeras respuestas
  (`whenSettled()` en `api.js`) la página muestra skeletons del tamaño de lo
  que va a ir ahí, y después se revela entera de una vez, alertas incluidas.
  Lo mismo la primera vez que se abre cada vista. Si el arranque falla, el
  skeleton se saca igual.
- **Sin dato no es un dato.** Sin lectura, los valores del panel se ven en
  gris; un gráfico sin muestras lo dice en vez de dibujar una grilla vacía. Y
  elegir un rango sin muestras ya no deja el gráfico del rango anterior.
- **Contraste.** El gris de los textos secundarios medía 3:1, abajo del 4,5:1
  que pide WCAG AA para texto chico. Ahora pasa en todos los fondos.
- **Teclado y dedos.** Un anillo de foco para todo lo que se alcanza con Tab
  (sólo los modales lo tenían) y 44 px de alto mínimo en pantallas táctiles.
- **Celular.** El chip de estado vuelve a decir "Detener", y la barra de abajo
  tiene íconos y etiquetas más grandes.

## Los íconos eran cuadrados vacíos

El dashboard usaba 117 emoji como íconos — 37 distintos, en la navegación, en
los títulos y, sobre todo, en los estados: el ✅ y el ❌ eran lo único que
distinguía "anda" de "no anda" en un badge. La Raspberry no tiene fuente de
emoji, así que en la tablet de la carpa cada uno se dibujaba como un cuadrado
vacío. El badge decía "lazo caído" con un cuadradito adelante, igual que "OK".

Ahora son íconos de Lucide en un sprite SVG incrustado en la página: no hay un
request más, toman el color del texto (un ícono en un badge rojo es rojo) y se
ven igual en cualquier dispositivo. Los helpers de estado devuelven
`{icon, text, state}` en lugar de un texto con el emoji pegado adelante.

De paso:

- Las fuentes venían de Google Fonts, y era lo único de la página que dependía
  de internet. Están en `static/vendor/fonts/`.
- "Agregar riego" y "Registrar riego" son links con forma de botón y salían
  subrayados.
- En el celular el header ocupaba un tercio de la pantalla, apilado y
  centrado. Ahora logo, estado y riego entran en una fila.

## 3357 conexiones a Redis sin que nadie las pidiera

El backend abría conexiones a Redis y no las devolvía nunca. Un proceso que
llevaba diez horas sirviendo **una** pestaña del dashboard tenía 3357
conexiones establecidas, todas ociosas, cada una con un solo `GET` encima.
Redis acepta 10000 clientes: un tercio del servidor estaba reservado por un
proceso que no estaba haciendo nada, y al llegar al límite Redis deja de
aceptar a todos — incluido el lazo de control, que es el que mueve los relés.
Lo primero que se notó fue la suite de tests colgada, porque cualquier cliente
nuevo quedaba esperando para siempre.

No era una fuga por request: 150 requests seguidos usan **una** conexión y la
reciclan bien. El pool de redis-py crece hasta la concurrencia máxima que vio
alguna vez y **no se achica nunca** — no tiene quién recoja las ociosas — y con
el `max_connections` por defecto (`2**31`) no hay nada que lo pare. Así, cada
ráfaga de concurrencia sube el escalón de forma permanente: un dashboard con
pestañas de más, o un navegador reintentando un poll que falla, lo va subiendo
de a uno y nada lo baja. Medido en una ráfaga de 250 requests: 100 conexiones
que se quedaban abiertas para siempre; con el pool acotado, 25 y ahí quedan.

La otra mitad era el socket sin timeout, y es la que duele. Cada lectura y cada
escritura del lazo de control está envuelta en `try/except` justamente para que
un Redis caído no pueda detener el control de la carpa — pero un socket sin
timeout no levanta excepción, se bloquea, y un `except` al que nunca se llega no
protege de nada. Un Redis que acepta la conexión y no contesta dejaba al lazo
esperando con los relés sin supervisión, y al dashboard colgado en la única
pregunta que tiene que contestar. Ahora levanta `TimeoutError` a los 3 s y el
`except` que ya estaba escrito hace su trabajo.

Todo en `autocann/redis_pool.py`, un solo lugar con los números y el motivo de
cada uno, usado por el backend y por el lazo. Los clientes cortos de
`check_system` y `compact_db` quedan como estaban: viven lo que dura un comando
y ya fallaban rápido al conectar.

## Mirar la carpa sin manejarla

Había dos estados y alcanzaban para uno de los dos motivos por los que una
carpa está sin controlar. "No decidas" y "no guardes" eran el mismo camino de
código: la rama de pausa corta antes de llegar al acumulador, así que pausar
era también dejar de registrar.

Para trabajo de banco está bien. Si alguien le sopla a un sensor y fuerza relés
a mano, grabarlo mete basura en la historia que después se lee como
comportamiento real de la carpa.

Pero es exactamente lo contrario de lo que hace falta en la **puesta a punto**,
que es el otro motivo. Antes de que germinen las semillas, lo que la pieza hace
sola es el dato más útil que hay: cuánto se va de noche con nada prendido, si
los dos sensores coinciden, en qué humedad se queda. Ese es el baseline que uno
quiere **antes** de que haya plantas, y la carpa lo estaba tirando a la basura
justo en los días en que es gratis medirlo.

Así que ahora son tres: `active` decide y guarda, `monitor` no decide y guarda
igual, `paused` no decide y no guarda. Los dos últimos son `UNCONTROLLED_MODES`
y comparten todo lo demás — el estado deseado se sigue publicando cada ciclo,
porque el nodo desenergiza a los 60 s de silencio.

Un detalle de compatibilidad que importa: el registro en la base guarda
`{"active", "since", "mode"}`, y uno escrito antes de que existiera el
monitoreo no tiene `mode`. Se lee **como pausa**, que es lo que significaban
todos. Adivinar al revés habría devuelto al controlador una carpa que alguien
detuvo a propósito, en el mismo deploy que agregó el tercer estado.

## La plántula es una etapa, no el día 1 de vegetativo

El modelo arrancaba en `early_veg` y no tenía nada antes. Un cultivo cargado el
día que se ponen las semillas empezaba a contar `early_veg` día 1 y calculaba la
cosecha desde ahí: **el contador no estaba roto, estaba contando una etapa que
todavía no había empezado**. Tres semanas más tarde, cuando la planta realmente
entra en vegetativo, el contador ya iba por el día 21 y la fecha estimada estaba
corrida por todo lo que duró la plántula.

El número era la mitad del problema. Una plántula tampoco quiere la banda de
vegetativo temprano: tiene raíz para unos pocos mililitros y una cutícula que no
retiene nada, así que toma agua por la hoja, y el aire que mantiene sana una
copa en floración la seca más rápido de lo que puede beber. Agregar la etapa
arregla el contador **y lo que el lazo persigue**: `seedling` pide VPD 0.4-0.8
kPa, medio escalón por debajo de `early_veg` y con el mismo solape de 0.2 kPa
que tienen las demás etapas contiguas. A 24 °C de aire eso es apuntar a 78% de
humedad en vez de 71%, con la misma banda muerta de ±7,3: el humidificador
trabaja más, que es justamente el pedido.

**Y se riega con agua sola.** Las dos semanas de plántula están en la grilla de
fertilización pero vacías a propósito: no hay masa de raíz que levante una
fertilización, y la sal que la planta no usa se queda en el medio y quema las
primeras raíces que llegan. Eso ya funcionaba — una semana sin dosis sale vacía
—, pero el tablero lo anunciaba como «semana de lavado», que sobre una plántula
de doce días se lee como una instrucción de lavar un medio que nadie fertilizó.
Ahora `/api/feeding/today` manda el **motivo** (`water_only`) en lugar de un
sí/no, y la frase sale de un solo lugar: misma agua, dos momentos opuestos del
cultivo, y el panel y la pestaña de Riego no pueden contar versiones distintas.

La lista de etapas válidas estaba escrita a mano dos veces en `app.py`, así que
una etapa nueva en `vpd_math.py` era rechazada por la API que tiene que
servirla: «Invalid stage» sobre una etapa que el propio tablero acababa de
ofrecer en el select. Las dos copias ahora preguntan por `STAGES`, igual que los
`choices` de la CLI.

Lo que el navegador necesita por etapa y ningún rango de kPa implica —nombre,
nombre corto para las marcas de los gráficos, opción en los dos selects, letra
arriba de las columnas de la grilla y color de chapita— quedó cubierto por un
test. Cada una de esas copias se olvida en silencio: sin nombre la etapa se
rinde como `seedling`, y sin letra caía en el `else` que daba 'S', la misma que
ya significa Secado.

## `make check` mira la placa que conmuta

El chequeo de hardware abría un pin del header de la Raspberry y anunciaba
"GPIO accesible y los pines están libres". Lo hacía en cualquier modo. Esta
instalación corre con `AUTOCANN_RELAY_MODE=remote`: los relés los maneja el
ESP32 que consulta `GET /api/outputs/desired`, y el header de la Raspberry no
conmuta nada. **El chequeo afirmaba algo cierto e irrelevante sobre una placa
que no está en el circuito** — y era todo lo que decía del hardware.

Lo que lo vuelve peor que inútil es cuándo daba verde. Si el lazo de control se
moría, el endpoint empezaba a contestar failsafe, el nodo de-energizaba los tres
relés y la carpa se quedaba sin humidificador ni ventilación — y `make check`
seguía diciendo que el hardware estaba bien, porque el pin que probaba estaba
libre justamente por eso: no lo usa nadie. Un pin libre no es una buena noticia
cuando nadie lo tiene que estar usando.

Las sugerencias arrastraban el mismo error. Ante pines repetidos mandaban a
revisar `AUTOCANN_PIN_HUMIDITY_UP / _DOWN / _VENTILATION`, que en remoto no
manejan nada: alguien podía editarlas, ver el número cambiar y seguir con los
dos relés en el mismo pin del nodo.

Ahora el chequeo pregunta primero en qué modo está y después qué puede fallar
ahí. En remoto nombra la placa y sus GPIO, y verifica lo único que esta punta
puede romper: que el lazo esté publicando `desired_outputs` y que lo publicado
entre en la ventana de 30 s del failsafe. Si no, falla diciendo qué va a recibir
el nodo — todo apagado — y manda al lazo, que es quien publica, en vez de a un
pin. En modo `gpio` sigue abriendo el pin como antes, porque ahí sí es suyo.

**Del nodo mismo no se afirma nada, a propósito.** No se puede: sólo consulta y
no reporta nada de vuelta, así que en la Raspberry no queda registro de que haya
consultado — el mismo silencio que obliga a llevar su mapeo de pines en la
configuración. Lo que sí se sabe es qué se le serviría a cualquier nodo que
consulte ahora, y eso es lo que se informa. Inventar un "el nodo responde" sería
repetir el defecto que esto corrige, con otra pantalla.

El chequeo de pines repetidos quedó **por modo**: lo resuelve la misma función
que usa el panel, que rechaza dos salidas en un pin de la placa que está en uso
y nombra las variables de esa placa. Dos salidas en un pin de la Raspberry
mientras los relés están en el nodo ya no es un error — no hay nada conectado
ahí —, y hasta ahora hacía fallar al panel.

La ventana del failsafe y el nombre de la clave se mudaron a `config.py`. Las
leen tres módulos: el lazo que publica, el endpoint que decide si contesta
failsafe y el chequeo que informa. Un chequeo con una ventana propia habría dado
verde mientras el nodo estaba en failsafe, que es exactamente lo que vino a
detectar.

## El foco se queda adentro del modal, y los diálogos dicen qué hacen

Backlog #9, más lo último que quedaba de la Fase 0.

### Con un modal abierto, el Tab se iba a la página de atrás

El cierre con Escape ya estaba; atrapar el foco, no. Con el modal de "Nuevo
cultivo" abierto, tabular salía del diálogo y empezaba a recorrer los botones
que el modal estaba tapando — los de pausar el sistema y cambiar de etapa,
entre otros. Con el mouse eso no se ve nunca: el fondo oscuro deja claro qué
está activo. Con el teclado o con un lector de pantalla no hay fondo oscuro,
así que lo que pasa es que estás operando una pantalla que no podés ver.

Ahora el Tab da la vuelta adentro del modal, **en las dos direcciones**:
Shift+Tab sobre el primer elemento va al último, igual que Tab sobre el último
va al primero. Arreglar sólo la dirección de ida es cómo queda una trampa de la
que se sale caminando para atrás. Y si el foco se escapó por otro lado — un
click en la página de atrás, un re-render que se llevó el elemento que lo tenía
— el próximo Tab lo trae de vuelta en lugar de seguir desde afuera.

La decisión de a dónde va el foco quedó como una función pura (`nextFocus`),
que es la única parte de esto que se puede probar sin un navegador. Tiene su
propia suite en `tests/js/`.

### Y al cerrarlo, el foco volvía a `<body>`

Es decir: a ninguna parte. El siguiente Tab arrancaba desde arriba de todo del
documento, no desde el botón que acababas de apretar. Ahora se guarda quién
abrió cada modal y se le devuelve el foco al cerrarlo — salvo que ese elemento
ya no exista, que pasa seguido: la lista de cultivos se vuelve a dibujar después
de activar uno.

Las tres salidas —Escape, el fondo y el botón de cerrar— pasan por la misma
función. Estaban repartidas entre `main.js` y `modals.js`, y es exactamente así
como el cierre por el fondo se salteaba la parte que devuelve el foco.

### `confirm()` y `alert()` se fueron

Congelan la pestaña entera —los pollers incluidos— hasta que alguien hace
click, no se pueden pintar, y el botón que confirma dice "OK" en un diálogo que
está preguntando si querés cerrar un cultivo.

Ahora hay diálogos propios, armados sobre el mismo `.modal` que el resto, así
que heredan el foco atrapado y el Escape sin que haya que acordarse. **El
botón que confirma nombra el acto**: "Finalizar cultivo", "Borrar riego",
"Pausar el sistema" — nunca "OK". `confirmLabel` no tiene valor por defecto a
propósito: olvidarlo tiene que ser un error visible, no un diálogo que dice
"Confirmar" sin que nadie lo haya elegido. Y el foco arranca en **Cancelar**,
porque un Enter distraído sobre un "Finalizar cultivo" autofocado es justo el
accidente que el diálogo existe para evitar.

Los textos dicen qué va a pasar, no sólo si estás seguro: finalizar un cultivo
aclara que el histórico no se borra y se puede seguir mirando, pero que el
cultivo no se puede reabrir. Borrar un riego nombra la fecha del riego que se
va.

### Lo que salió bien no se confirma: va a un toast

Cambiar un `alert('✅ Cultivo creado')` bloqueante por un diálogo propio
igualmente bloqueante hubiera dejado intacta la parte que molestaba. Algo que
funcionó no hay que acusarlo de recibo. Va a un cartelito abajo que se va solo
a los cuatro segundos.

Los **errores siguen siendo diálogo**, y ahí la asimetría es a propósito: un
error que se desvanece a los cuatro segundos es un error que nadie vio.

### De paso: el borrado de riego dejó de ser dos clicks

Era un botón que al primer click cambiaba a "Confirmar borrado". No bloqueaba
la página, que era el punto, pero no decía **qué** se estaba por borrar — y en
una lista que se refresca sola, la fila armada se desarma abajo del dedo cuando
llega el poll. Ahora es el mismo diálogo que el resto, nombrando la fecha.

### Y `make test-js` corría una sola suite

Decía `node --test tests/js/util.test.mjs`, con el nombre escrito a mano. O sea
que `health.test.mjs` se agregó hace meses y el comando siguió diciendo que
todo pasaba sin haberla corrido nunca; el test de Python que las busca con un
glob sí la corría, así que las dos puertas miraban conjuntos distintos. Ahora
las dos usan un glob: 23 tests pasaron a ser 38 sin escribir ninguno.

## Un PIN adelante de la mitad que mueve relés

La API conmuta hardware y no pedía nada. Cualquiera en la LAN podía cerrar un
relé, pausar el controlador o borrar el plan de riego — backlog #7, y lo que
había que resolver antes de que esto fuera alcanzable desde algo que no sea la
red de la carpa.

Ahora hay un PIN, con tres decisiones que son más interesantes que el PIN mismo.

### Sin la variable, no cambia nada

`AUTOCANN_PIN` vacía o sin definir y la aplicación se comporta **exactamente**
como antes: nada pide nada. No es pereza, es la elección correcta entre dos
fallas. Un deploy que se olvida la variable, con el default al revés, deja al
dueño afuera de su propio tablero: no poder mirar la carpa es peor que ser
legible desde una red en la que ya estás parado. El que quiere el candado lo
pone; el que se olvida de ponerlo no pierde la carpa.

### Los nodos no pueden pasar por el PIN, y eso manda

`GET /api/outputs/desired`, `POST /api/sensor/indoor` y `POST /api/node/log`
quedan exentos. No es una excepción de conveniencia: **el firmware se graba a
mano, con un cable USB, parado en la carpa**. No le podés agregar una cookie ni
un header porque el servidor empezó a pedirlos.

Y el primero es el que de verdad decide esto. El nodo de relés lo pide cada 2
segundos y **se desenergiza solo a los 60 segundos sin un poll exitoso** — un
failsafe deliberado, para que una Raspberry muerta no deje un humidificador
prendido toda la noche. Para el nodo, un 401 y una Raspberry muerta son la misma
cosa: poner ese endpoint atrás del PIN **abre todos los relés de la carpa un
minuto después**, de madrugada, sin nada en pantalla que lo explique. Los dos
POST del sensor son más silenciosos pero no inofensivos: sin lecturas el lazo
declara el sensor viejo a los 60 segundos y entra en failsafe, que también
suelta los relés.

El motivo está escrito **al lado de la lista**, en `autocann/web/auth.py`, no en
este changelog: alguien va a ver tres endpoints sin autenticar y va a querer
ordenarlos. Hay un test que falla si alguno se renombra y pierde la exención sin
que nadie se entere.

Lo que hace que esto sea aceptable y no un agujero es que ninguno de los tres
conmuta nada. El primero es de sólo lectura. El segundo toma dos números dentro
de rangos físicos y un `sensor_id` contra un patrón estricto antes de que sea
parte de una clave de Redis. El tercero mete líneas de log en un buffer
circular con tope. Lo que hay que proteger es la mitad de la API que mueve
relés, y esa está cubierta: relés, pausa, cultivos, plan de riego, calibración
y franjas de silencio.

### La sesión dura 30 días

El tablero se usa desde el celular, parado en la carpa, con las manos mojadas.
Un PIN por día es cómo termina escrito con fibrón al lado de la puerta. Cookie
firmada, 30 días, y la clave de firma se deriva del PIN salvo que
`AUTOCANN_SECRET_KEY` diga otra cosa — si fuera aleatoria por arranque, cada
deploy mandaría al teléfono y a la tablet de vuelta al login. Derivarla del PIN
no regala nada: quien pueda falsificar una cookie con eso ya sabe el PIN, que es
toda la autorización que hay.

La sesión guarda una **huella del PIN**, no un flag, así que cambiarlo cierra
las sesiones abiertas con el anterior. Hay un botón para cerrar sesión en
**Sistema → Sesión**, que aparece sólo cuando hay PIN configurado. Y después de
10 intentos fallidos esa IP espera 5 minutos: cuatro dígitos son diez mil
pruebas, que un script en la misma LAN hace en segundos. No vuelve fuerte al
PIN; vuelve lento al que lo adivina.

### Dos detalles del front

El login es una **página aparte**, no un modal sobre el tablero: el tablero
dispara una docena de pedidos apenas carga y todos contestarían 401 atrás del
diálogo. Y `api.js` recarga la página ante un 401, en vez de dejar en pantalla
números de antes de que la sesión venciera mientras la consola se llena de
errores.

## El histórico es de un cultivo, no de una carpa

Las ventanas de 30 y 90 días filtraban por tiempo y se llevaban puesto lo que
hubiera atrás. Con el cultivo de prueba por cerrarse y uno real por arrancar,
eso significa que el promedio de 30 días del cultivo nuevo iba a venir mezclado
con semanas de carpa vacía — y la curva iba a ir de la última muestra de uno a
la primera del otro **con una línea recta**, como si la carpa hubiera seguido
andando sola.

### El default es el cultivo activo, y se defiende solo

Todo lo demás en pantalla ya está dicho en el contexto de un cultivo: la barra
de arriba dice cuál es, la etapa, el día dentro de la etapa, la banda objetivo
contra la que se mide el VPD. Un promedio de 30 días que incluye el cultivo
anterior es un número **etiquetado con el contexto equivocado**: dice
"Floración · día 25" arriba de una media que incluye dos meses de otra cosa. La
alternativa — que el default sea "todo" — arruina la vista que se usa todos los
días para abaratar una que se usa una vez por cultivo.

Así que "todos los cultivos" **sigue estando y hay que pedirlo**: `grow_id=all`
en la API, una opción en el selector nuevo de Estadísticas. Cruzar diez meses de
carpa vacía con un cultivo real es una decisión, no algo que pase.

### Lo que estaba roto no era que no filtrara

La capa de base *sí* resolvía el cultivo activo cuando no le pasaban ninguno. El
problema era el camino de abajo: **si no había cultivo activo, no filtraba por
nada** y contestaba con todos. Y ese caso no es raro, es exactamente el momento
que importa — los minutos (o los días) entre cerrar un cultivo y crear el
siguiente. La única consulta que alguna vez devolvía todos los cultivos era la
que lo hacía sin querer.

Ahora `None` significa "el cultivo activo" y, sin uno, la respuesta es vacía.
Vacío es la verdad ahí: no hay cultivo del que informar. `/api/sensor-history`
además acepta `grow_id`, que antes no aceptaba: no había forma de mirar un
cultivo cerrado.

**El detector de anomalías es la excepción deliberada.** Sin cultivo activo no
se queda callado: contesta "no hay datos en las últimas 24 horas", que es
exactamente lo que está pasando, porque el lazo no está guardando nada. Leer las
últimas filas de un cultivo cerrado como "la carpa está bien" es lo contrario de
para lo que existe un detector. En la otra dirección, `/api/health` pregunta a
propósito por **todos** los cultivos: ahí la pregunta es si la instalación sigue
escribiendo, que es sobre la Raspberry y no sobre un cultivo, y acotarla al
activo haría que "el histórico se cortó" apareciera justo mientras no hay nada
roto.

### Los huecos no pueden unir dos cultivos

Los marcadores de corte miraban sólo el tiempo, y entre el final de un cultivo y
el arranque del otro suele haber cinco minutos: ningún umbral de outage lo
agarra. `insert_gaps` ahora corta también cuando cambia el cultivo, con el punto
marcado como `series_change` para que se lea como lo que es — un cambio de
cultivo, no un corte de datos.

Y el bucket de agregación se agrupa por cultivo además de por intervalo. Una
hora que contiene el promedio de dos carpas distintas es un número sobre nada.

### Las estadísticas por etapa se niegan a promediar cultivos

`/api/vpd-score` y `/api/weekly-report` rechazan `grow_id=all` en vez de
contestar algo. El score es el porcentaje de tiempo dentro de la banda de **una
etapa**, y cada cultivo pasó por etapas distintas: un solo porcentaje sobre
todos puntúa lecturas contra bandas a las que nunca estuvieron sujetas. El
cartel lo dice en pantalla en lugar de dejar el número en `--%` sin explicación.

De yapa, la comparación "contra la semana anterior" del reporte quedó acotada
también: la primera semana de un cultivo ahora compara contra nada y no reporta
tendencia, que es la verdad, en vez de medir una tendencia contra la carpa
vacía.

## El sensor de afuera dejó de frenar el lazo

El DHT22 exterior se leía **adentro del lazo de control**, en la misma llamada
que produce la lectura con la que se decide. Un DHT22 que no contesta cuesta
`DHT_READ_ATTEMPTS` intentos con un `sleep` de dos segundos entre ellos, así que
un sensor exterior muerto le comía al lazo cerca de dos segundos de cada ciclo
de tres. Durante esos dos segundos nadie estaba mirando la carpa: ni se evaluaba
la humedad, ni se refrescaba el estado deseado que el nodo de relés necesita
escuchar — y ese nodo se desenergiza solo a los 60 segundos de silencio.

Lo peor es por qué pasaba: **el exterior no alimenta ninguna decisión**. No entra
en el VPD, no entra en la banda de la etapa, no entra en el failsafe. Se grafica.
El lazo crítico se estaba frenando por un número decorativo.

Ahora lo lee un hilo de fondo, una vez por minuto, y el lazo toma el último valor
cacheado. La elección entre "hilo con caché" y "leerlo cada tantos ciclos" se
resolvió por el caso peor: leerlo cada N ciclos sigue poniendo la espera adentro
del lazo, sólo más espaciada, y el ciclo que le toca es igual de ciego que antes.
Un hilo saca la espera del camino de una vez y para siempre.

**La caché envejece y se apaga.** Está ahí para que el lazo no se bloquee, no
para poder mostrar un número viejo como si fuera de ahora. Cada lectura guarda el
instante monotónico en que se tomó, y pasados cinco minutos — cinco ciclos del
lector — deja de servirse: los campos salen en `None` y la tarjeta vuelve a
`--`. Una lectura fallida sola, en cambio, **no** borra la caché: un checksum
perdido no cambió el clima afuera.

**Sin lectura exterior, los campos van en `None`.** Sigue valiendo lo de siempre
y por el mismo motivo: copiar ahí los valores de interior dibujaba un exterior
falso, idéntico al interior, en el gráfico de comparación. La fila guarda crudo y
calibrado como antes.

**El estado `outdoor` ahora dice la verdad sobre la lectura, no sobre el objeto.**
Antes contestaba `ok` si el objeto `DHT22` existía, así que un sensor que arrancó
bien y después se quedó mudo durante horas mantenía un badge verde arriba de un
gráfico vacío. Ahora `ok` significa "hay una lectura fresca", y cuando no la hay
el error distingue tres casos distintos: nunca se inicializó, no contestó, o la
última quedó vieja.

**El reinicio de sensores se partió en dos.** El lazo, en failsafe, reintentaba
crear los dos DHT22; el exterior ahora es del hilo que lo lee, y dos hilos
cerrando y reemplazando el mismo dispositivo por debajo del otro es una carrera
que no hace falta tener. `init_indoor_dht22()` es del lazo, `init_outdoor_dht22()`
del lector, y el exterior tampoco es el motivo por el que el lazo está en
failsafe.
## El pin que muestra el panel es el que conmuta

El panel de salidas mostraba "BCM 7", "BCM 16" y "BCM 25": los pines de la
Raspberry que salen de `config.py`. Esta instalación corre con
`AUTOCANN_RELAY_MODE=remote` desde que los relés se mudaron al ESP32 de
192.168.100.77, así que la Raspberry no conmuta nada — eran tres números de una
placa que no está en el circuito, impresos al lado del estado real de relés que
sí se mueven.

La peor parte no era que sobraran. Era que uno coincidía. **El 25 que el panel
mostraba para la ventilación existe también en el ESP32, donde maneja el
humidificador.** Alguien con el multímetro y esa pantalla delante iba al header
correcto, medía el pin correcto, y leía el relé equivocado — con la confirmación
aparente de que la etiqueta decía lo mismo que la placa. Un número que no existe
se descubre solo; uno que existe y está mal, no.

Ahora el panel dice de dónde sale cada salida, resuelto desde el modo que está
efectivamente en uso: en remoto, el GPIO del nodo, con la placa nombrada una vez
en el encabezado — "ESP32 relés (192.168.100.77)" — porque las tres salidas
cuelgan siempre de la misma y el panel está medido para entrar en 1080p sin
scroll. En local sigue diciendo el BCM de la Raspberry, como siempre. La
etiqueta larga va en el `title` de cada tarjeta, que no cuesta alto.

El mapeo del nodo (25/26/27) **entró a la configuración del backend** en vez de
pedírselo al nodo. El nodo no lo informa: sólo consulta `/api/outputs/desired` y
aplica lo que lee. Enseñarle a informarlo es reflashearlo por USB, adentro de la
carpa, con la placa desenchufada de su fuente — un viaje con un cable, no un
deploy. Así que el firmware sigue siendo la autoridad y el backend lo copia, con
un test que lee el `.ino` y falla si los dos se separan: sin eso, el próximo
reflasheo devuelve el mismo defecto sin que nada lo diga.

El log del lazo dice ahora lo mismo que la pantalla: donde antes anunciaba
"→ nodo remoto" y nada más, imprime la placa y el GPIO de cada salida, resueltos
con el mismo código. Dos lugares que nombran un pin no pueden nombrar pines
distintos.

De paso, un pin ausente ya no se rinde como "BCM 0". `Number(null)` es 0 y el
BCM 0 es un pin que existe, así que el hueco se leía como dato — el mismo error
en chiquito.

## ¿Anda el sensor? Una sola respuesta

Tres fuentes contestaban esa pregunta y ninguna sabía de las otras: el badge del
hero salía de `sensor_status` — la opinión del lazo de control sobre el primario
—, cada tarjeta de sensor de la antigüedad de su propia lectura en Redis, y el
cartel de anomalías de la antigüedad de la última fila en SQLite.

Con el sistema en pausa las tres decían cosas distintas **al mismo tiempo**, en
la misma pantalla: un *"Último dato hace 238 minutos — sensor posiblemente
desconectado"* en rojo, arriba de dos tarjetas verdes que decían "OK", con los
dos sensores posteando cada diez segundos sin fallar uno. Y el badge verde del
hero convivía con un VPD en `--`, porque en pausa el lazo no calcula VPD: el
badge estaba hablando del sensor y la tarjeta mostraba lo que el lazo no había
computado, pero nadie que mire la pantalla tiene por qué saber eso.

El veredicto se calcula ahora **una vez**, mirando las tres fuentes juntas, y se
sirve entero en `GET /api/health`. Dos elementos de la pantalla no pueden
discrepar si leen del mismo objeto; esa es toda la idea.

**Cuatro estados por sensor, no dos.** "Nunca posteó" y "dejó de postear" se ven
iguales en una tarjeta que sólo sabe ok/error, y mandan a lugares distintos: la
primera al id del firmware y al cableado, la segunda a la red y al log del nodo.
El cuarto es "postea, pero sospechoso" — contesta, a tiempo, en rango, y el
detector de deriva lo marcó. Ése es el que mejor esconde un badge verde, y es
justo la falla para la que existe el testigo. Cada tarjeta dice además, en
castellano, qué le pasa y qué mirar, y **apaga sus propios números cuando son
viejos**: mostrar 21.6 °C en naranja fuerte cuando la lectura es de hace cuatro
horas es, en sí mismo, decir algo falso.

**El lazo y el histórico dejaron de ser estados del sensor.** Son dos renglones
aparte en el panel, porque la carpa puede quedarse sin control con los sensores
perfectos, y el histórico puede dejar de escribirse con todo lo demás andando.

**Cada cartel habla sólo de lo suyo.** El badge del hero reporta el lazo y el
sensor que controla, que son los dos de los que depende el número que esa tarjeta
muestra — un hueco en el histórico es un problema real y no es de esa tarjeta. El
cartel rojo de arriba de todo aparece sólo por sensores y por el lazo, porque el
histórico ya lo cuenta el de anomalías y dos cajas rojas pegadas diciendo lo
mismo es la forma más rápida de que alguien deje de leer las dos.

**Las anomalías se releen contra lo que está pasando ahora.** `detect_anomalies`
sigue mirando la base, que es el lugar correcto para buscar un hueco en el
histórico y el equivocado para buscar un sensor muerto: los dos son la misma
cantidad de filas. Lo que encuentra pasa ahora por el estado real antes de salir
del backend — no sólo en el banner, así que cualquier consumidor de
`/api/anomalies` ve lo mismo:

- **Con el sistema en pausa el hueco es esperado y se descarta.** La barra de
  pausa ya lo dice, en las palabras correctas. Esto importa más desde que la
  pausa no vence sola: antes el número tenía techo de ocho horas, ahora crece
  indefinidamente y el cartel rojo se vuelve permanente apenas alguien pausa y
  se va.
- **Con los sensores posteando, el que no está guardando es el lazo**, y eso es
  lo que dice el mensaje. Un sensor vivo no se llama más "desconectado".
- **Sin filas y sin lecturas se deja intacto**: ahí el sensor sí está
  desconectado.

El color de la tira se recalcula al filtrar. Dejar `status: "critical"` con todos
los items críticos descartados mantenía el cartel rojo con nada rojo adentro.

## La pausa dura hasta que alguien la saca

Pausar el controlador vencía solo a las ocho horas. El argumento era una falla
real — una pausa que nadie recuerda deja la carpa sin control sin que nada avise
— pero el remedio apuntaba al lado equivocado. Una pausa que termina por reloj
**cierra los relés en un momento que nadie eligió**, y el motivo por el que uno
pausa es meter mano en la carpa: el timer dispara con las manos adentro. Lo que
esa preocupación pide de verdad es que el estado sea imposible de pasar por
alto, y eso se dice en pantalla en vez de hacérselo a los relés.

Dura hasta que se la saca, y el encabezado lo dice todo el tiempo que dure.

**El estado se mudó a la base y Redis quedó de espejo.** Redis es memoria:
reiniciarlo, o reiniciar la Raspberry, devolvía la carpa al controlador en
silencio — la misma sorpresa que las ocho horas, con menos aviso todavía. El
lazo sigue leyendo Redis en cada ciclo porque es el camino rápido, y repone el
espejo desde la base en el intervalo de settings, **antes** de evaluar la pausa,
para que un Redis que volvió vacío no alcance a meter un ciclo de control
automático. Un Redis *inalcanzable* sigue leyéndose como "en control": sin él
tampoco se pueden mover los relés a mano, así que quedarse en pausa sin que
nadie pueda intervenir no le sirve a nadie. El payload dice `since` y
`elapsed_seconds` donde antes decía `until` y `remaining_seconds`, porque ya no
hay vencimiento hacia el cual contar y el número que importa es hace cuánto que
la carpa viene sola.

**El control está donde está el estado.** "Sistema Activo" era un cartel
decorativo en el encabezado mientras el botón que lo cambiaba era un link
fantasma a mitad del panel — alcanzable sólo desde la única vista que lista los
relés, que no es la vista en la que uno está cuando quiere frenar la carpa.
Ahora es un botón: informa el estado y apretándolo lo cambia. "Sin conexión" le
gana a "en pausa", porque mientras el backend no contesta lo que dijo el último
payload sobre la pausa es una suposición, y el botón se deshabilita en vez de
parecer vivo.

Registrar un riego es la otra cosa que se hace desde cualquier lado, así que es
la otra cosa del encabezado. El panel tenía una tarjeta entera para eso — días
desde el último riego, dosis de hoy, un link — que era una copia peor de la
pestaña Riego en la única pantalla pensada para leerse y no para usarse. Queda
la parte que sí es un llamado a actuar: un badge en el botón, y sólo a partir
de los cuatro días, porque un badge siempre encendido es mueble.

**Dos cosas que aparecieron probándolo.** En el teléfono el panel scrolleaba de
costado: un track de grilla no baja del `min-content` de su contenido, y el
contenido era un canvas que Chart.js había dimensionado para un escritorio, así
que la columna quedaba en 962 px dentro de una pantalla de 375. `min-width: 0`
deja encoger el track, que es lo que permite que Chart.js se entere y redibuje.
Y el tiempo transcurrido salía "--" durante el primer minuto: `formatDuration`
describe tiempo *restante*, así que lee el cero como "sin duración", y cero
segundos transcurridos es una respuesta válida que significa que acabás de
apretar el botón.

## El log del nodo, sin entrar a la carpa

El ESP32 imprime por el puerto serie exactamente lo que está mal — un DHT22 que
no contesta, un POST que volvió 400, el WiFi que se cayó, un arranque por
brownout — y nada de eso se podía ver. Leer ese puerto significa entrar a la
carpa con una notebook y **desenchufar el nodo de su fuente para enchufarlo al
USB**, lo que lo reinicia y borra justo el estado que se quería mirar.

Así que el nodo manda su propio log a `POST /api/node/log` cada 30 s, y se lee en
**Sistema → Nodos ESP32** junto con su firmware, su IP, la señal, el motivo del
último arranque, las reconexiones de WiFi y los contadores de lecturas y de POST
**por sensor** — que es lo que distingue un DHT22 con un cable flojo de uno sano:
una falla suelta cada tanto es normal en estos sensores, una de cada tres no.

Lo que se encola son **eventos**, no cada lectura: fallas, recuperaciones,
arranques y un latido cada cinco minutos. La lectura de cada ciclo sigue saliendo
sólo por el serie, porque encolarla llenaría la cola de números normales y
tiraría afuera justo la línea que explica la falla. Con 300 líneas guardadas, eso
es alrededor de un día de historia en vez de media hora.

Dos decisiones que se notan cuando algo se rompe de verdad:

- **Las líneas no se descartan hasta que el backend las acepta.** Por eso una
  caída de WiFi se puede leer después: las líneas que la cuentan sobreviven a la
  caída que impidió mandarlas. Si la cola se llena se tira la más vieja — con el
  nodo incomunicado hace rato, lo último que pasó explica mejor el estado actual
  que lo primero — y se informa cuántas se perdieron.
- **La hora la pone la Raspberry.** El ESP32 cuenta milisegundos desde que
  arrancó, que es el único reloj que tiene; convertirlos a hora de pared lo hace
  el único que sabe las dos cosas, cuánto hace que pasó y cuándo llegó el
  reporte. Sin eso el log es una columna de números que no se puede alinear con
  nada más de lo que pasó en la carpa.

El endpoint no tiene autenticación, como el de sensores que tiene al lado, así
que todo lo que entra viene acotado: el nombre del nodo se valida antes de entrar
en una clave de Redis, las líneas se truncan y se limitan por reporte, y el log
guardado tiene tope. `secrets.h` no cambió: la URL se deriva de `API_URL`, así que
un nodo ya grabado sólo necesita el sketch nuevo.

## Modo prueba

Trabajo de banco con la carpa vacía: **el lazo deja de decidir y no se guarda
nada**. Los relés quedan donde se los ponga desde el dashboard; ni las muestras
ni los eventos de control llegan a SQLite, porque una sesión moviendo relés a
mano no es historia del cultivo.

> [!IMPORTANT]
> Lo que sigue describe el diseño original, con vencimiento a las 8 horas.
> Después se reemplazó: ahora la pausa dura hasta que alguien la saca y vive en
> la base. Ver «La pausa dura hasta que alguien la saca» más arriba.

**Se guarda como un vencimiento, no como un flag**, en Redis y con la TTL
puesta: la clave venciendo *es* el modo terminando, y el timestamp adentro es un
segundo chequeo por si la TTL se pierde. Un flag que alguien se olvida sobrevive
reinicios y deja la carpa sin control por días sin que nada avise. Por lo mismo
va en Redis y no en la base: perderlo vuelve a automático, que es la dirección
segura para fallar.

Lo que **no** se suspende, y por qué:

- **Los mínimos de encendido/apagado.** Protegen el equipo, y al equipo no le
  importa si la orden vino de una persona o del controlador. Un comando que
  tiene que esperar se **informa** en la tarjeta — "esperando 33 s" — en vez de
  descartarse en silencio, que es lo que hace que un botón parezca roto.
- **Publicar el estado deseado en cada ciclo.** El nodo remoto desenergiza a los
  60 s sin poll, así que un lazo que se callara en modo prueba haría caer los
  relés una vez por minuto.

Lo pedido manual existente **no se reutilizó**: esos overrides vencen solos a
las 2 h, lo que pelea con el uso de banco, y sobre todo seguirían ahí cuando el
modo prueba termine, pisando decisiones reales. El modo prueba escribe en su
propia clave, que se ignora apenas deja de estar activo.

**Un relé que no se movía no decía por qué.** Dos arreglos que sólo se ven en
esta pantalla:

- Una salida que nunca cambió de estado no tenía clave en Redis — `set_output`
  corta cuando no hay cambio — y el dashboard leía "ausente" como "desconocido",
  dibujando un guión sobre un relé que estaba apagado con certeza.
- Al **matar el lazo estando en modo prueba**, el `all_off` de apagado escribía
  un evento: los toggles de banco terminaban en el histórico, uno por sesión.
  El silencio del log pasó a ser un estado del objeto `Relays` y no un
  argumento en cada llamada, porque los caminos que desenergizan sin que nadie
  se los pida — el handler de apagado, el catch-all del lazo — son justo los
  que se olvidarían de pasarlo.

## El sensor de arriba, visible y sin cruzar

El segundo DHT22 está **encima de la lámpara a propósito**: interesa saber la
temperatura ahí. Eso lo descalifica como testigo. El detector de deriva asume
que el offset entre dos sensores es una constante de posición, así que un cambio
delata a uno de los dos; con uno arriba y uno al nivel del canopy el offset se
abre y se cierra con el fotoperíodo, y lo que mide es la luz. Medido acá: base
aprendida +2.40 °C contra una diferencia instantánea de +0.9 °C — 1.5 °C de
separación, que es exactamente el umbral de divergencia. Estaba por empezar a
alarmar.

Un sensor puede tener ahora un tercer rol, **`observer`**: se lee y se muestra,
no controla y no se cruza. Sacarlo de la configuración lo habría sacado también
del dashboard, que es lo contrario de para qué está.

El dashboard dejó de deducir el cross-check contando tarjetas y pregunta si hay
testigo, porque varios sensores no son un cross-check. Sin testigo el badge lo
dice en voz alta en vez de quedarse en blanco: la deriva silenciosa no la está
vigilando nadie, y un badge vacío se lee como "todo bien". Recuperarlo necesita
un tercer DHT22 al lado del primario, en el mismo aire.

---

## Los dos sensores interiores, visibles

La carpa tiene dos DHT22 desde el armado del 11-10: `a` en GPIO 32 controla y
`b` en GPIO 33 lo vigila. Los dos posteaban, los dos quedaban en Redis y el
monitor de deriva comparaba los dos — pero el dashboard mostraba uno solo, así
que el testigo no servía de nada: no se puede desconfiar de un sensor que no se
ve.

**`GET /api/sensors/indoor`** devuelve los dos a la vez, cada uno con su rol, la
antigüedad de su lectura y sus flags de deriva. El dashboard no podía armar esto
pidiendo `/api/sensor/indoor?sensor_id=` dos veces: qué ids existen y cuál
controla es configuración del servidor, no algo que el front pueda adivinar. Una
instalación de un solo sensor responde con una entrada, sin que el front tenga
que tratarla aparte.

**Sección *Sensores Interiores*** en el dashboard: una tarjeta por sensor con la
lectura cruda — lo que posteó el nodo, antes del filtro de mediana y de la
calibración — y una tarjeta de diferencia (testigo − primario) contra el offset
base aprendido. Mostrar el offset base al lado de la diferencia es lo que separa
"los dos coinciden" de "todavía no aprendió una base": sin eso, un monitor que
nunca juntó suficientes muestras se ve idéntico a uno conforme.

**La diferencia se calcula sólo entre dos lecturas frescas.** Restarle a una
lectura viva una de hace una hora mide el reloj, no los sensores, y en una
pantalla eso se lee como una falla del par.

**El backend no veía los ids de los sensores.** `start_services.sh` exportaba
`AUTOCANN_INDOOR_PRIMARY` / `AUTOCANN_INDOOR_WITNESS` *después* de arrancar el
backend, así que el proceso web quedaba con la configuración de un solo sensor.
Para el lazo alcanzaba; para esta pantalla no.

**Un badge huérfano menos.** El segundo sensor se pintaba desde `data.indoor` —
la visión que el lazo tiene del *primario* — sobre un elemento que no existía en
ningún template. Ahora cada sensor tiene su badge, alimentado por su propia
lectura.

Los nombres de rol (`primary` / `witness`) y el máximo de 60 s de antigüedad
viven ahora en `autocann/config.py`: un dashboard que llame fresca una lectura
que el lazo está descartando es peor que cualquiera de las dos respuestas sola.

Pendiente, a propósito: **los gráficos históricos siguen siendo del primario**.
SQLite guarda las muestras del lazo, y el testigo no pasa por ahí — mostrarlo en
el histórico es un cambio de esquema, no de dashboard.

---

## Fase 2 del roadmap — data más confiable

El histórico tenía huecos de información que ninguna query podía recuperar
después. Cuatro de los cinco puntos de la fase; el cross-check entre sensores
espera a que haya un segundo sensor interior.

**Se guardaba una lectura instantánea, no el intervalo.** El loop lee cada 3
segundos y persiste cada 5 minutos: de ~100 lecturas se guardaba 1 y se tiraban
99. Un pico de 30 segundos podía quedar como si fuera el valor del período, o
desaparecer. Ahora cada fila lleva avg/min/max y `sample_n`. Verificado
end-to-end: una corrida real guardó filas de 39 lecturas con 4 °C de rango.

**No se guardaba el contexto.** `stage`, `indoor_source`, `control_action` y
`quality` por muestra, así que el histórico puede responder qué sensor produjo
una lectura y si el control estaba actuando o en failsafe.

**Calibración por sensor.** Tabla `sensor_calibration` y `GET`/`POST
/api/calibration`. Se guardan los valores crudos además de los corregidos: la
corrección de humedad se satura en 0 y 100, así que invertirla no siempre
recupera lo que dijo el sensor.

**Los huecos se dibujaban como línea recta.** Seis horas caído se unían con una
recta, que se lee como "la temperatura bajó suavemente". La API ahora inserta un
marcador cuando el salto supera 2× el intervalo esperado.

**Banda min–max** sobre el gráfico de temperatura, que es el motivo visual de
guardar min/max.

**Un bug encontrado al implementarlo:** `last_db_save` arrancaba en el pasado,
así que cada arranque escribía una fila que decía representar cinco minutos a
partir de una sola lectura.

Tests: de 369 a **409 de Python**, más los 10 de JavaScript.

---

## Fases 0 y 1 del roadmap — 2026-10-02

Ver [ROADMAP.md](./ROADMAP.md) para el plan completo y el detalle de cada fase.

### Fase 0 — Refactor del frontend

`index.html` pasó de **3013 líneas a 33**: el CSS salió a `static/css/app.css`,
el JS a **9 módulos ES** en `static/js/`, y el HTML a 10 parciales de Jinja. Los
13 `onclick=` se reemplazaron por `data-action` + delegación. Chart.js y el
plugin de anotaciones quedaron vendorizados: el dashboard ya no depende de un
CDN, que en una carpa sin internet fallaba en silencio.

`GET /api/config` sirve los rangos y nombres de etapa, eliminando la copia que
el template tenía de `vpd_math.py`.

Se verificó comparando una huella del dashboard antes y después: 348 → 348
elementos y cero diferencias en los valores en pantalla.

### Fase 1 — Contador de días por etapa

Tabla `stage_events` con migración y backfill idempotente — antes
`grows.stage` era un único valor que se sobreescribía, así que **el dato para
contar días no existía**. La barra de cultivo ahora muestra `día 14 de ~56`,
`cultivo: día 63`, barra de progreso y fecha estimada de fin, y los tres
gráficos marcan los cambios de etapa.

La lógica vive en `autocann/control/stages.py` como funciones puras: se cuenta
en **días de calendario en zona local**, no en bloques de 24 h, así que un
cambio de etapa a las 23:59 marca día 2 un minuto después, que es lo que dice el
calendario.

### Bugs del frontend corregidos

**XSS en la lista de cultivos.** `grow.name` se inyectaba crudo en `innerHTML`.
Como la API no tiene autenticación, cualquiera en la LAN podía crear un cultivo
con un payload que después corría en el navegador del operador, con acceso a
`POST /api/output-control`. Verificado con un nombre malicioso: ahora se
renderiza como texto.

**Un `0.0` real se mostraba como `--`.** Temperatura de hoja de 0 °C y humedad
objetivo de 0 son lecturas válidas.

**"Sistema Activo" era un `<div>` estático** que decía lo mismo con el backend
caído. Ahora el punto se pone rojo y aparece un banner.

**El polling de 3 s seguía corriendo con la pestaña oculta**, y los requests se
apilaban si la Raspberry respondía lento. Ahora hay un request en vuelo por
endpoint, con timeout de 8 s, y el polling se pausa cuando la pestaña no está
visible.

**`new Date("2026-01-16 12:00:00")`** no es un formato que el constructor tenga
que aceptar; Safari devuelve `Invalid Date`. **`localStorage`** lanza excepción
en modo privado. Un día sin muestras se pintaba como un día malo en lugar de
"sin datos".

**Recursión infinita en Chart.js.** `chart.options` es un proxy resolver en v4;
el patrón `plugins.annotation = plugins.annotation || {}` le devuelve un valor
que él mismo resolvió y su setter recursa hasta reventar el stack. Encontrado al
implementar las marcas de etapa.

**`make status` reportaba procesos fantasma en macOS** (`pgrep -af` es sólo de
Linux), y `pkill -f 'autocann.cli.vpd'` mataba al shell que lo ejecutaba — por
ssh eso cortaba el restart a la mitad. Resuelto con el truco de los corchetes
(`[a]utocann`).

### Tests

De 327 a **369 tests de Python** más **10 de JavaScript** (`node --test`, que se
saltean si no hay node). Los nuevos cubren el conteo de días, el backfill, el
timeline, y guards de frontend que impiden que vuelvan los `onclick` inline, el
CDN, los rangos hardcodeados y la auto-asignación sobre el proxy de Chart.js.

---

## Revisión de código — 2026-10-02

### Bugs corregidos

**`query_db stats` tiraba `KeyError`.** `get_database_stats()` devolvía sólo
`grow_count` y `database_size_mb`, pero el CLI imprime siete campos y USAGE.md
documenta los siete. Se restauraron `database_path`, `sensor_data_count`,
`control_events_count`, `oldest_record` y `newest_record`.

**Las series históricas de Redis crecían sin límite.** En
`store_historical_data()` la condición de volcado era
`len(buffer_list) == 1 or <pasó el intervalo>`. Como el buffer se vaciaba después
de cada volcado, la siguiente muestra volvía a tener largo 1 y volcaba de nuevo:
el promediado nunca ocurría. Cada lectura, cada 3 segundos, se agregaba a las
cuatro ventanas. La serie de 1 semana llegaba a ~200.000 puntos (~20 MB de JSON)
que se leían, parseaban y reescribían **cada 3 segundos** en la Raspberry.

El dashboard nunca usó ese endpoint: los gráficos leen de SQLite. Se eliminaron
la función y `GET /api/historical-data`.

**`make deploy` y `make ssh-restart` dejaban dos loops de control vivos.** Los
patrones decían `python.*fix-vpd`, un script que ya no existe, así que ningún
`pkill` mataba nada y `start_services.sh` arrancaba otro proceso al lado. Dos
loops sobre los mismos pines GPIO es la causa clásica de que los relés golpeen.
Lo mismo en `start_services.sh`, cuyo guard buscaba `python backend.py`: cada
corrida levantaba otro backend. Ahora los patrones apuntan a los módulos reales,
hay guard para los dos servicios y el stop manda SIGTERM antes de SIGKILL para
que el loop apague los relés al salir.

**El control manual de salidas no podía funcionar.** `POST /api/output-control`
abría un `gpiozero.OutputDevice`, lo conmutaba y llamaba a `close()`, que libera
el pin y lo devuelve a su estado por defecto: el relé se caía en cuanto
respondía el request. Y si el loop ya tenía el pin, `gpiozero` levantaba
`GPIOPinInUse`. Ahora el backend publica el pedido en Redis con TTL y el loop —
único dueño del GPIO — lo aplica. El override expira solo.

**`store_control_event()` se llamaba en cada iteración.** Mientras una salida
estaba activa se insertaba una fila cada 3 segundos (~29.000 filas por día).
Ahora se registran sólo las transiciones.

**Un 0.0 real se convertía en `None`.** 28 expresiones de la forma
`round(x, 1) if x else None` en las consultas de resumen y analítica trataban un
valor cero como ausente. Lo mismo en la detección de anomalías, donde
`if row["temperature"] and ...` descartaba 0 °C.

**El objetivo de humedad y el chequeo de rango no coincidían.** El objetivo se
calculaba con la temperatura del aire y el chequeo de rango con la temperatura de
hoja, así que el setpoint real quedaba en el borde húmedo de la banda en vez del
centro. Ahora los dos usan temperatura de hoja.

**El score de VPD medía algo distinto a lo que controla el loop.** El loop decide
con `leaf_vpd`; el score contaba `vpd` (del aire). El dashboard podía marcar
"fuera de rango" mientras el control, correctamente, consideraba que estaba en
rango. Las consultas usan `COALESCE(leaf_vpd, vpd)`.

**`"database is locked"` con dos escritores.** Ninguna conexión activaba WAL ni
`busy_timeout`. Ahora todas pasan por `_open()`, que las configura.

**`GET /api/sensor-history` con un solo límite.** Pasar `start` sin `end` (o al
revés) metía un `None` en la comparación SQL. Ahora se completa el límite que
falta y se rechaza un rango invertido.

**El failsafe podía no dispararse nunca.** (Bug introducido y corregido durante
esta revisión.) El filtro de mediana sigue devolviendo su último valor cuando una
lectura falla, así que el loop habría actuado sobre datos viejos
indefinidamente. Se registra el momento de la última lectura cruda exitosa y esa
edad alimenta el failsafe.

**Frontend.** `x !== null` es verdadero para `undefined`, así que un campo
faltante se renderizaba como `undefined°C`. `new Date("2026-01-16 12:00:00")` no
es un formato que el constructor tenga que aceptar y Safari devuelve
`Invalid Date`. `localStorage` lanza excepción en modo privado. Un día sin
muestras se pintaba como un día malo en lugar de "sin datos".

### Mejoras

**Protección contra ciclado corto.** `autocann/control/humidity.py` es un
controlador puro con banda muerta, tiempo mínimo de encendido, tiempo mínimo de
apagado por dispositivo y demora de cambio de sentido. Antes el loop decidía
sobre la lectura cruda cada 3 segundos sin ningún piso: un sensor ruidoso podía
conmutar un relé 28.800 veces por día. En una simulación de 24 h con ruido de
±1.8% RH, las conmutaciones bajan un 39% y el ciclo medio del relé pasa de 4.5 a
7.4 minutos, manteniendo el mismo tiempo en rango.

> **Corrección con datos reales (2026-10-02).** Ese −39% salió de una simulación
> cuyo modelo de carpa no coincide con la real: el histórico de producción tiene
> 3.341 ciclos del humidificador en 123 días, muy por debajo de lo que la
> simulación suponía. El número que **sí** se sostiene es el piso: 308 ciclos
> duraron menos de 60 segundos y el `min_on_seconds` los habría eliminado todos.
> El caso grave es el deshumidificador, con **75% de sus ciclos por debajo del
> minuto** y 54% por debajo de los 30 segundos. Ver la sección de validación en
> [ROADMAP.md](./ROADMAP.md).

**Filtro de mediana** de 5 muestras sobre las lecturas: rechaza picos aislados
sin el retardo que agrega un promedio móvil.

**La banda muerta se deriva de la banda de la etapa**, así que "dentro de la banda
muerta" y "VPD en rango" son la misma afirmación y el control no trabaja para
ajustar algo que ya está en especificación. Hay un test que verifica esa
invariante para todas las etapas, temperaturas y humedades.

**Un solo origen de verdad para los rangos por etapa.** Estaban duplicados en
`vpd_math.py`, `db.py` y el template, y ya habían divergido.

**Timing con reloj monotónico.** Una Raspberry sin RTC toma la hora de NTP
después de arrancar, así que los deltas de reloj de pared pueden saltar horas.

**Apagado limpio.** El loop atiende SIGTERM/SIGINT y apaga todo al salir.

**El módulo del loop se puede importar sin hardware.** `adafruit_dht`, `board` y
`gpiozero` se importan de forma diferida, así que se puede testear en cualquier
máquina.

**`check_system` chequea el hardware real.** Verificaba dos BME280 por I2C, que
el código no usa: reportaba fallas en una instalación sana. Ahora chequea las
dependencias reales, Redis, la base de datos, que los pines estén libres y que no
haya loops duplicados.

**Validación de pines.** `gpio_pins_from_env()` rechaza dos salidas en el mismo
pin y valores no numéricos.

**`OUTPUTS` ya no es una foto del import.** Era un snapshot tomado antes de que
se pudiera leer cualquier override de entorno.

**El exterior faltante ya no se rellena con el interior.** Copiaba las lecturas
de adentro, dibujando una curva exterior falsa idéntica a la interior.

**322 tests** sobre la lógica pura, la capa de base de datos, los endpoints y el
comportamiento de los relés. No existían tests. Además configuración de `ruff` y
`pytest`, y `make test` / `make lint` / `make status`.

### Diferencias de documentación resueltas

- README describía dos **BME280 por I2C**; el código lee **DHT22 por GPIO** y/o un
  **ESP32 por HTTP**.
- README decía humidificador = pin 25 y ventilación = pin 7; el código usa 7 y 25
  al revés. **No se cambió el código** — es a eso que están conectados los relés —
  y se corrigió la documentación, con una advertencia para verificarlo.
- `scripts/check_i2c_bme.sh` chequeaba sensores que el proyecto no usa.

### Pendiente

- `ventilation` tiene pin y endpoint, pero ninguna lógica automática: hoy sólo
  responde a overrides manuales. Es el backlog #11 del
  [ROADMAP](./ROADMAP.md#backlog-sin-orden-fijo).
- ~~`uv.lock` está en `.gitignore`.~~ Resuelto: está trackeado, y el
  `.gitignore` explica por qué se lo dejó afuera de la lista a propósito.
- ~~La API no tiene autenticación.~~ Resuelto con `AUTOCANN_PIN`. Queda un
  matiz: **el PIN existe pero no está configurado en producción**, y sin la
  variable nada pide autenticación — que es el comportamiento buscado, no un
  bug. Tampoco hay HTTPS, así que cuando se configure viaja en claro por la LAN.
