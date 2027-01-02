# Recomendación de Hardware

Para armar esto de cero y dejar de renegar con interferencias y lecturas malas.

## ⚠️ Revisión con datos reales (2026-10-02)

Todo lo que sigue más abajo se escribió **antes** de mirar el histórico. Después
de analizar 123 días de operación real (26.312 muestras, dic-2025 a abr-2026),
el orden de prioridades cambia. Lo de abajo sigue siendo correcto; deja de ser lo
primero.

### Lo que dicen los datos

**La carpa no aísla.** Correlación entre temperatura interior y exterior:
**0.95**. Interior 26.0 °C de media, exterior 26.2 °C. La temperatura de la carpa
la decide la pieza, no el equipamiento. El desvío interior (3.2 °C) es incluso
mayor que el exterior (2.1 °C).

**Los equipos casi no mueven la aguja.** Midiendo el cambio de humedad durante
encendidos de más de 15 minutos:

| Equipo | Autoridad real | Períodos con efecto claro |
|---|---|---|
| Humidificador | **+0.4 %HR/hora** (mediana) | 94 de 218 (43%) |
| Deshumidificador | **−0.7 %HR/hora** (mediana) | 7 de 17 (41%) |

Un deshumidificador que saca 0.7 puntos por hora no gana contra una pieza que
está más húmeda que la carpa.

**Y la pieza está más húmeda el 74% del tiempo** (73.9% exterior contra 64.4%
interior de media). Ventilar no baja la humedad acá: mete más.

**El resultado:** sólo **19%** del tiempo a menos de 3 puntos del objetivo, y
**40%** a más de 10 puntos.

**Estacionalidad:** en enero, 43.6% del tiempo por encima de 30 °C; en abril, 0%.
El sistema está dominado por la estación.

### Qué implica para la compra

**Cambiar el sensor no arregla nada de esto.** Un SHT41 mediría con más precisión
exactamente el mismo problema. La recomendación de abajo sigue siendo buena para
la *calidad del dato*, pero no es lo primero.

El orden que sugieren los datos:

1. **Cerrar el ambiente.** Mientras la carpa siga el ambiente con correlación
   0.95, cualquier equipo adentro está peleando contra el volumen de la pieza.
   Sellar, o tratar la pieza entera como el espacio a controlar y dimensionar
   para ese volumen.
2. **Dimensionar el deshumidificador para el ambiente real,** no para el volumen
   de la carpa. Con la pieza más húmeda que la carpa el 74% del tiempo, hay un
   ingreso constante de humedad que el equipo tiene que poder sacar. 0.7 %HR/h no
   alcanza.
3. **Revisar la capacidad del humidificador** con el mismo criterio (0.4 %HR/h).
4. **Control del clima de la pieza** antes que de la carpa: si en enero la pieza
   está a 30 °C, ningún extractor va a bajar la carpa por debajo de eso.
5. **Recién entonces, los sensores y el ESP32** de la sección siguiente. Con el
   ambiente bajo control, la precisión del sensor empieza a importar.

**Lo que sí se confirmó de la recomendación original:** el deshumidificador tenía
el 75% de sus ciclos por debajo del minuto (54% por debajo de 30 segundos). Eso
es durísimo para un compresor, y es exactamente lo que ataca la protección de
ciclado del software — ya está corregido, sin comprar nada.

**Lo que no se confirmó:** que faltara control de ventilación. La salida estuvo
encendida 0 horas en 123 días, pero con el aire exterior más húmedo el 74% del
tiempo, prenderla a ciegas habría empeorado las cosas.

---

## Cómo quedó instalado (2026-10-11)

Todo lo que sigue en este documento es **recomendación**. Esto es lo que está
efectivamente montado y verificado de punta a punta.

```
┌──────────────────────┐   ┌──────────────────────┐   ┌─────────────────────┐
│ ESP32 sensores       │   │ ESP32 relés          │   │ Raspberry Pi        │
│ 192.168.100.76       │   │ 192.168.100.77       │   │ 192.168.100.37      │
│                      │   │                      │   │                     │
│ GPIO 32 → DHT22 "a"  │   │ GPIO 25 → IN4 hum+   │   │ decide · dashboard  │
│          primario    │   │ GPIO 26 → IN2 hum−   │   │ SQLite · Redis      │
│ GPIO 33 → DHT22 "b"  │   │ GPIO 27 → IN3 vent   │   │ DHT22 exterior      │
│          observador  │   │ GPIO 19 → LED IR     │   │                     │
│ postea cada ~12 s    │   │ consulta cada 2 s    │   │ publica cada ciclo  │
└──────────────────────┘   └──────────────────────┘   └─────────────────────┘
```

Las dos placas son **NodeMCU ESP-32S V1.1** (38 pines, CP2102).

Los ~12 s del nodo de sensores son 10 s de intervalo más 2,2 s de asentamiento
entre los dos DHT22. Entra holgado en los 60 s que el lazo tolera antes de
declarar el dato viejo.

### La placa de relés, y por qué importa el detalle

Placa genérica de 4 canales con relés SONGLE **SRD-05VDC-SL-C** y
optoacopladores **EL817**. Dos particularidades de *esta* variante, y una de
*esta* placa:

- **El header de potencia tiene 2 pines (`VCC` / `JD-VCC`), no los 3 habituales.**
  No hay masa de potencia dedicada, así que el retorno de las bobinas comparte
  sí o sí el plano de masa de señal: **la aislación galvánica es imposible en
  esta placa**. Sacar el jumper igual vale, porque lo importante —que la
  corriente de bobina no salga del rail de lógica— se consigue igual.
- **`COM` es el borne del medio y `NO` el de su derecha.** Las cargas van en
  COM + NO. De eso depende que desenergizado signifique apagado, y con eso
  todas las barreras de seguridad.
- **El relé 1 se queda pegado, así que no se usa.** `humidity_up` pasó al
  relé 4: el cable del GPIO 25 va a `IN4` y el humidificador a COM + NO del
  relé 4. `IN1` quedó sin conectar.

El GPIO de cada salida está **en dos lugares**: en el firmware, que es el que lo
aplica, y en `RelayNodePins` (`autocann/config/relays.py`), que es el que lo
muestra en el panel — el nodo no informa su cableado, sólo consulta. Si alguna
vez se reflashea con otros pines hay que tocar los dos; `make test` avisa.

El número de relé, en cambio, no está en ningún código: el firmware sólo pone el
GPIO en bajo, y se prende el relé cuyo `IN` tenga ese cable. Pasar una salida a
otro relé de la placa es mover el cable de `IN` y la carga, sin reflashear.

El `VCC` de señal se alimenta de los **3V3 del ESP32, nunca de 5 V**: con 5 V
los pines IN reposarían en 5 V y los GPIO del ESP32 no son tolerantes. En esta
placa se midió que 3,3 V alcanzan para manejar los EL817, cosa que no está
garantizada en general.

`JD-VCC` va a una **fuente aparte**, una Pronext FU2-5V2000 (5 V 2 A
conmutada, ficha IRAM, sello S). Es lo que mantiene la corriente de bobina
fuera del rail de lógica, que es la parte que sí se puede conseguir en esta
placa.

### El relé no alcanza: el humidificador hay que prenderlo

Descubierto el 2026-10-29. **Darle energía al humidificador no lo enciende.**
Cuando `humidity_up` cierra, la unidad arranca en *standby* y espera que le
aprieten el botón: es el comportamiento típico de los equipos con botón "soft"
sobre microcontrolador, sin memoria de estado al volver la luz. El relé lo
**habilita**, no lo prende.

Por eso el nodo lleva un **LED infrarrojo en GPIO 19**, con 100 Ω en serie,
pegado a la ventanita del receptor del equipo. En la transición apagado →
encendido de `humidity_up`, y diez segundos después para darle tiempo a
arrancar, manda el código del botón de encendido.

El pulso nace en el nodo y no en la Raspberry a propósito.
`/api/outputs/desired` son booleanos de estado deseado, y un estado deseado no
puede decir "apretá ON ahora": el pulso es un evento, vive en la transición, y
la transición sólo la conoce el que la aplica. Así el endpoint, el watchdog y
los failsafes quedan exactamente como estaban.

**El control es un toggle, y eso manda sobre todo lo demás.** Tiene un solo
botón de encendido: manda siempre `0x01FE48B7` y el que alterna es el equipo.
Dos pulsos seguidos lo apagan, así que reintentar "por las dudas" es peor que no
hacer nada. Lo que lo vuelve manejable es que el relé define el estado — cada
cierre deja el equipo en standby, que es conocido, y desde ahí un pulso suelto
lo prende. Por eso se manda **sólo en la transición**, nunca repetido.

**Cuándo mandarlo se midió el 2026-11-02, y eran pocos.** Los 3 segundos
originales estaban puestos a ojo. Ese día cinco ciclos entre las 12:22 y las
14:00 arrancaron bien y los tres siguientes no, con el tanque lleno y el
infrarrojo sano; un POWER mandado desde el panel con el equipo energizado hacía
rato entró a la primera y subió la carpa ocho puntos en un minuto. A 3 s el
pulso cae justo en el borde de cuando el receptor despierta, así que la racha de
cinco fue suerte. Ahora son **10 s**, contra un techo de 60 (el mínimo de
encendido del lazo: el pulso tiene que llegar con el relé todavía cerrado).

Si aun así se pierde, el ciclo pasa sin niebla. Es el lado seguro de la falla —
nunca deja encendido algo que debería estar apagado, y cortar el relé lo apaga
igual—, pero **no se arregla solo**: sin niebla la humedad no sube, así que el
lazo nunca sale de la banda por arriba, nunca abre el relé y nunca vuelve a
haber una transición de la cual colgar otro pulso. El 2026-11-02 eso costó seis
horas con la carpa siguiendo a la pieza.

Lo levanta [`autocann/runtime/lost_pulse.py`](autocann/runtime/lost_pulse.py):
salida prendida, carpa por debajo de su banda, cinco minutos pasados y la aguja
plana, y encola un POWER común — con el equipo energizado, que es el estado en
el que un pulso suelto lo prende. Es el espejo de `stuck_relay.py`, que dispara
por encima de la banda. A mano sigue valiendo lo de siempre: apagar y prender
`humidity_up` desde el override del panel.

Lo que esto **no** cubre: si el equipo se apaga solo con el relé ya cerrado, por
ejemplo con el tanque vacío, `lost_pulse` va a apretar el botón dos veces contra
un equipo que no puede arrancar y después se calla. Saber la diferencia pide
realimentación, y como este humidificador **no tiene luz indicadora**, el camino
es un sensor de corriente en el cable.

Los seis códigos del control están en
[`firmware/relay_node/CONTROL_REMOTO.md`](firmware/relay_node/CONTROL_REMOTO.md),
con cómo se capturaron y las trampas que tiene medirlos.

### Failsafes verificados contra fallas reales

| Falla | Qué la cubre | Probado |
|---|---|---|
| El lazo deja de publicar | el endpoint responde todo apagado pasados 30 s | ✅ |
| El nodo no alcanza a la Pi | watchdog local, desenergiza a los 60 s | ✅ matando el backend con un relé encendido |
| El nodo no vuelve solo | `ESP.restart()` a los 5 min sin ningún contacto | ❌ no lo levantó el 2026-11-21: 4 h 37 min sin un solo reinicio, hubo que cortarle la energía |
| El nodo se cuelga | watchdog de tarea del chip a los 90 s | ❌ armado desde el 2026-11-11, y no lo levantó el 2026-11-21 |
| El nodo deja de consultar y nadie se entera | la Pi anota cada consulta y el panel lo dice | ✅ en vivo el 2026-11-11; es lo que faltó el 2026-11-10 |
| Se cae de noche y nadie mira el panel | la caída queda en `control_events` y la campanita la registra sola | ⚠️ en tests; es lo que faltó el 2026-11-21 |
| El arco al abrir el extractor cuelga el nodo | snubber RC + MOV en el extractor | ❌ **sin instalar**; lo tumbó el 2026-11-10 y el 2026-11-21 |
| El nodo se reinicia en bucle | la Pi cuenta sus arranques y avisa | ✅ disparó de verdad el 2026-11-11, con tres arranques del flasheo |
| Respuesta incompleta | el nodo la descarta entera | ✅ en tests |
| Nodo reseteado o sin alimentación | pines en alta impedancia + cargas en NO | ✅ |
| Se cae la alimentación del nodo | **nada** — ningún firmware lo levanta | ❌ pide fuente separada de la JD-VCC |
| Relé pegado cerrado | `stuck_relay.py` manda un OFF por infrarrojo | ✅ el 2026-11-01, dos rescates |
| Pulso de arranque perdido | `lost_pulse.py` aprieta el botón a los 5 min | ⚠️ sólo en tests; falta verlo en la carpa |
| Todo lo anterior | humidistato mecánico | ❌ **sin instalar** |

### Lo que falta

1. **El humidistato mecánico**, que es el único que sobrevive a todo lo demás.
2. **Snubber RC más MOV en el extractor, en los bornes del motor**, y después
   en cada carga inductiva. Es lo que tumba al nodo de relés. Las dos caídas
   largas empezaron en el segundo exacto en que se abrió el contacto del
   extractor (`humidity_down off`): el 2026-11-10 a las 18:14:15 (quince horas)
   y el 2026-11-21 a las 00:17:38 (4 h 37 min). De los 40 apagados entre el 16
   y el 22/11, 39 fueron limpios y uno lo tumbó. Con el extractor andando el
   enlace no empeora (0,05 % de consultas demoradas contra 0,06 % apagado): es
   el arco al abrir, no el motor. 100 Ω 0.5 W en serie con 0.1 µF X2 275 VAC en
   paralelo con el motor, más un MOV de 275 VAC.
3. **Separar la alimentación del ESP32 de la de la placa de relés.** La otra
   fila con ❌, y el camino por el que el transitorio le llega al ESP32. El
   motivo de arranque no alcanza para confirmarlo: una caída que sólo se
   destraba cortando la energía vuelve siempre como `poweron`, y así volvió el
   2026-11-21. Los escalones del firmware (#131) no la levantan porque viven
   dentro del chip, y el chip no estaba en condiciones de reiniciarse solo.
4. **El "+" de cada DHT22 a un GPIO** (25 para `a`, 26 para `b`) y `powerPin` en
   `firmware/sensor_node`. Del 2026-11-26 al 29 los dos se trabaron tres días y
   volvieron a la primera al desenchufar el nodo. Con el "+" en el 3V3, ningún
   firmware les puede cortar la energía. Antes conviene ver si les entra
   humedad: se colgaron después de cuatro días con HR máxima de 82–87 %.
5. **Un tercer DHT22 al lado del primario**, a la sombra y al nivel del canopy,
   que es lo único que devuelve la detección de deriva. Ver abajo.
6. **Un sensor de corriente en el cable del humidificador** (ACS712 o SCT-013).
   Es lo único que permite saber si el equipo está realmente humidificando: el
   relé sólo dice que hay energía, y sin luz indicadora no hay nada más barato
   que mirar. Con eso, un pulso perdido se detecta y se puede reintentar sin
   riesgo; sin eso, el ciclo pasa sin niebla y nadie se entera.

### Lo que ya se hizo y este documento decía mal

- **El 220 V está cableado** (2026-10-12). Las cargas van en `COM` + `NO`,
  nunca en `NC`.
- **El contactor no hace falta en esta instalación.** Este documento pedía uno
  porque el pico de arranque de un compresor suelda el contacto del
  SRD-05VDC, cuyos 10 A son resistivos. Pero lo que el código llama
  `humidity_down` / "deshumidificador" **no es un deshumidificador por
  compresor: es un ventilador de extracción exterior.** Ese riesgo no aplica
  acá. El snubber sí, por inductiva.
- **Borrar la base de deriva** ya pasó, y no se va a reaprender.
  `indoor_drift_baseline` no está más en Redis (verificado 2026-10-13), y
  producción corre con `AUTOCANN_INDOOR_WITNESS` vacío: el sensor `b` quedó
  **encima de la lámpara** a propósito, porque interesa saber la temperatura
  ahí, así que su offset contra `a` se mueve con el fotoperíodo y no sirve de
  testigo. Hoy **no hay detección de deriva**, y la degradación silenciosa por
  UV — la falla que se llevó el juego de sensores anterior — no tiene
  vigilancia. Lo que la devuelve es el tercer DHT22, no borrar una clave.

## El SHT30 / SHT31 (enero 2027)

El firmware del nodo de sensores (`2027.01.01`) lee un SHT30 o SHT31 por I2C
además de los DHT22: cada entrada de `SENSORS` en `sensor_node.ino` dice su
tipo. No hace falta ninguna librería nueva; el driver está en el mismo `.ino`,
chequea el CRC de cada valor y, si el bus se traba, lo libera con nueve pulsos
de reloj y un reset por software del sensor.

**Lo que ya se probó y no anduvo.** En 2025 hubo dos BME280 por I2C colgados
directo de la Raspberry (0x76 adentro, 0x77 afuera). Del 27 al 29/12/2025 se
agregó recuperación del bus, se bajó el I2C a 50 kHz
(`dtparam=i2c_arm_baudrate=50000`, que sigue en `/boot/firmware/config.txt`) y
al final se volvió al DHT22. El problema era el cable largo, no el sensor. El
SHT31 tiene el mismo bus, así que la regla es la misma:

- **El ESP32 cerca del sensor**, idealmente a menos de 50 cm de cable. Si el
  nodo está lejos, conviene mover el nodo, no alargar el I2C.
- **SDA y SCL trenzados cada uno con un GND** y lejos de los cables de 220 V.
- **Alimentado de 3V3**, nunca de 5 V.
- El bus va a **50 kHz** en el firmware. Si el cable igual es largo, pull-ups
  de 4,7 k o 2,2 k de SDA y SCL a 3V3, además de los del breakout.

**Cableado:** VIN → 3V3, GND → GND, SDA → GPIO 21, SCL → GPIO 22, ADDR a GND
(dirección 0x44).

**Dónde y con qué rol.** La propuesta es que el SHT31 sea el **primario `a`**,
a la sombra y a la altura de las plantas, y que el DHT22 que hoy es `a` quede
pegado a él como **testigo `c`**. Dos sensores en el mismo aire es lo que
devuelve la detección de deriva, que la carpa no tiene desde que `b` quedó
arriba de la lámpara. En `sensor_node.ino` queda:

```cpp
static SensorSpec SENSORS[] = {
  { "a", KIND_SHT3X, 0x44, -1 },  // primario: SHT31
  { "b", KIND_DHT22, 33, -1 },    // observador: arriba de la lámpara
  { "c", KIND_DHT22, 32, -1 },    // testigo: el DHT22 viejo, al lado de 'a'
};
```

y en la Raspberry, `AUTOCANN_INDOOR_WITNESS=c` en `scripts/start_services.sh`.
En Sistema, cada sensor dice si es `GPIO n` o `SHT3x · I2C 0x44`, y si el SHT3x
no contesta el aviso apunta al cable I2C en vez de al DHT22.

**Calefactor.** El SHT3x trae un calefactor interno que sirve para secarlo
cuando queda saturado (la carpa pasó horas al 100 % en diciembre). El firmware
no lo usa todavía: prenderlo falsea la lectura un rato y habría que dejar de
postear mientras tanto, y el lazo entra en failsafe a los 60 s sin dato. Queda
para cuando se vea si hace falta.

## El diagnóstico

Tres cosas del diseño actual generan la mayoría de los problemas:

1. **El DHT22.** Protocolo de un solo hilo, bit-banged desde Python, sin
   corrección de errores. Es lento, impreciso (±2–5% RH), deriva con el tiempo y
   es muy sensible al largo del cable y al ruido eléctrico. Toda la lógica de
   reintentos del código existía para tapar esto.

2. **Relés mecánicos conmutando cargas inductivas sin snubber.** Un
   deshumidificador con compresor y un ventilador generan arco en los contactos
   al abrir. Ese arco es un pulso de banda ancha que se acopla justo al cable del
   sensor que pasa al lado. Además la bobina del relé, alimentada desde el mismo
   5 V que la lógica, mete picos en la alimentación de la Raspberry.

3. **Linux haciendo control en tiempo real.** La Raspberry no es un sistema de
   tiempo real: bit-banguear el DHT22 desde userspace con el GIL de Python da
   jitter de timing, y eso solo ya produce lecturas corruptas. Y si el kernel se
   cuelga o se corrompe la SD, los relés quedan como quedaron.

El patrón de fondo: **el lazo de control crítico depende de la pieza más frágil
del sistema.**

## La recomendación principal

**Mover el lazo de control al microcontrolador, al lado de los sensores y los
relés. La Raspberry queda como dashboard e histórico.**

```
┌─────────────────────────────────────┐        ┌──────────────────────────┐
│ ESP32 (en la carpa)                 │        │ Raspberry Pi (afuera)    │
│                                     │  MQTT  │                          │
│  SHT41 ──I2C(corto)──┐              │ ◄────► │  Dashboard Flask         │
│  SHT41 ──I2C(corto)──┤              │  WiFi  │  SQLite histórico        │
│                      ├─ lazo de     │        │  Analítica / reportes    │
│  Relés opto-aislados ┘  control     │        │                          │
│                         + failsafe  │        │  Puede caerse sin        │
│                                     │        │  consecuencias           │
└─────────────────────────────────────┘        └──────────────────────────┘
```

Por qué es el cambio más grande en confiabilidad:

- Los cables de I2C quedan de 10 cm en vez de 3 m. El problema de interferencia
  desaparece casi por completo, no se mitiga.
- El ESP32 sigue controlando si se cae la WiFi, si muere la SD de la Raspberry o
  si se te ocurre reiniciar el backend.
- Desaparece toda la clase de bugs de "dos procesos Python peleándose el GPIO".
- El timing del sensor lo hace un MCU dedicado, sin scheduler de por medio.

Software recomendado para el ESP32: **ESPHome**. Es YAML declarativo, trae
histéresis y tiempos mínimos de ciclo ya resueltos, actualiza por OTA y habla
MQTT nativo. Si preferís escribirlo a mano, también está bien: lo importante es
dónde corre, no en qué está escrito.

---

## Lista de componentes

### Sensores — reemplazar el DHT22

| Sensor | Precisión RH | Bus | Cuándo usarlo |
|---|---|---|---|
| **SHT41 / SHT45** | ±1.5% | I2C | **La opción por defecto.** Barato, estable a largo plazo |
| SHT31-D | ±2% | I2C | Muy común, breakouts baratos, dirección configurable |
| SCD41 | ±6% (+ CO₂) | I2C | Si querés medir CO₂, que importa en floración |
| BME280 | ±3% | I2C | Aceptable; el RH deriva más que un Sensirion |
| ~~DHT22 / AM2302~~ | ±2–5% | 1-wire | **Evitar** |

Los Sensirion (SHT4x) son la diferencia más grande por peso: la estabilidad a
largo plazo es lo que hace que no tengas que recalibrar cada dos meses.

**I2C es de corto alcance** (menos de ~1 m confiable). Para tiradas largas, en
orden de preferencia:

1. **Poner un ESP32 al lado del sensor** y mandar la lectura por red. Es lo que
   ya hacés con el sensor interior — buen instinto, extendelo a todos.
2. **RS-485 / Modbus** (ej. XY-MD02, que internamente es un SHT). Señalización
   diferencial, inmune justo al ruido que te molesta. Es la respuesta industrial
   para ambientes ruidosos. ~10 USD.
3. **Extensor de I2C diferencial** (PCA9615 o P82B96) sobre par trenzado.

### Actuadores — reemplazar los relés desnudos

- **Placa de relés opto-aislada con JD-VCC separado.** Casi todas las placas
  chinas traen un jumper JD-VCC: **sacalo** y alimentá la bobina con una fuente
  aparte. Así la única conexión entre la bobina y el MCU es el optoacoplador.
  Esto solo elimina los picos de alimentación.
- **Snubber RC en cada carga inductiva**: 100 Ω 0.5 W en serie con 0.1 µF
  X2 (275 VAC), en paralelo con los contactos. Más un MOV. Va **en la carga**, no
  en la placa de relés.
- **Fuentes separadas**: una para lógica (Raspberry + ESP32), otra para bobinas.
  Tierra en estrella, un único punto de unión.
- **SSR con cruce por cero** sirve para cargas resistivas, pero **no** para
  compresores: tiene corriente de fuga y falla en cerrado. Para el
  deshumidificador, relé de calidad o contactor.
- **Mejor que prender y apagar**: ventiladores EC con control 0–10 V o PWM. La
  velocidad variable estabiliza el VPD mucho mejor que el on/off, y no hay
  conmutación de red que genere ruido.

### Cableado y EMC — acá está la mayor parte del problema

- Par trenzado **blindado** para cualquier tirada de sensor de más de 30 cm.
  Malla a tierra **en un solo extremo**.
- Separá físicamente el cableado de red del de señal. Si se tienen que cruzar,
  que sea a 90°.
- Ferrita en el cable del sensor, del lado del MCU.
- Pull-ups de I2C de 2.2k–4.7k (los 10k por defecto son muy flojos con
  capacidad de cable).

### La Raspberry Pi

- **Booteá desde SSD por USB, no desde microSD.** Las SD se corrompen con
  escrituras constantes; es la falla más común en estos proyectos.
- ~~**Activá el watchdog de hardware.**~~ **Hecho (2026-10-12):**
  `/etc/systemd/system.conf.d/watchdog.conf` con `RuntimeWatchdogSec=14s`, y
  systemd alimenta `/dev/watchdog0`. **14 s y no 15**: el BCM2835 topea en 15
  por hardware, y pedir más hace que el kernel lo recorte mientras systemd
  sigue alimentando cada (lo pedido)/2 — así se consiguen reseteos espurios.
  Cubre **kernel colgado** y nada más; que se caiga el lazo ya lo cubre
  `Restart=always`.
- ~~**Corré los servicios con systemd.**~~ **Hecho:** `fix-vpd.service` está
  instalado y habilitado, así que los servicios vuelven al bootear y
  `make deploy` reinicia por systemd. Ver
  [INSTALL.md](./INSTALL.md#los-servicios-corren-bajo-systemd-fix-vpdservice).
- **Módulo RTC DS3231.** Sin él, la Pi arranca con la hora mal hasta que agarra
  NTP, y los timestamps del histórico salen torcidos.
- UPS o PoE HAT, o al menos asumir cortes sucios.

### Failsafe de hardware

Ningún failsafe de software sobrevive un kernel panic. Poné un backstop tonto:

- Un **humidistato mecánico** en serie con el humidificador, seteado al límite
  que nunca querés cruzar.
- Un **termostato bimetálico** como corte de temperatura.

Cuestan poco y son lo único que sigue funcionando cuando todo lo demás falló.

---

## systemd en lugar de start_services.sh

`scripts/start_services.sh` quedó arreglado, pero systemd lo hace mejor:
reinicia solo, no duplica procesos, y maneja el orden de arranque.

`/etc/systemd/system/autocann-vpd.service`:

```ini
[Unit]
Description=Autocann VPD control loop
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=simple
User=autocann
WorkingDirectory=/home/autocann/Autocann/apps/tent
Environment=PATH=/home/autocann/.local/bin:/usr/local/bin:/usr/bin:/bin
ExecStart=/home/autocann/.local/bin/uv run python -u -m autocann.cli.vpd
Restart=always
RestartSec=5
# El loop apaga los relés al recibir SIGTERM; dale tiempo.
KillSignal=SIGTERM
TimeoutStopSec=20

[Install]
WantedBy=multi-user.target
```

`/etc/systemd/system/autocann-web.service`:

```ini
[Unit]
Description=Autocann web dashboard
After=network-online.target docker.service

[Service]
Type=simple
User=autocann
WorkingDirectory=/home/autocann/Autocann/apps/tent
Environment=PATH=/home/autocann/.local/bin:/usr/local/bin:/usr/bin:/bin
ExecStart=/home/autocann/.local/bin/uv run python -m autocann.cli.backend
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now autocann-vpd autocann-web
journalctl -u autocann-vpd -f
```

systemd garantiza **una sola instancia**, que es exactamente el bug que hacía que
los relés golpearan.

---

## Si querés cambiar lo mínimo posible

Ordenado por relación beneficio/esfuerzo:

Ordenado por relación beneficio/esfuerzo, con lo que ya se hizo tachado:

1. **Un humidistato mecánico** en serie con el humidificador. Es lo único que
   sobrevive a un kernel panic, y es lo más barato de la lista.
2. **Poné snubbers RC** en el ventilador de extracción y los demás. Una hora.
3. **Un tercer DHT22** al lado del primario, que devuelve la detección de
   deriva. Minutos de trabajo.
4. **Cambiá los DHT22 por SHT41 por I2C**, con el sensor cerca de la placa. Una
   tarde de trabajo, y se va la mayor parte del ruido de lecturas. Ojo con el
   orden: los datos reales dicen que **sellar el ambiente va antes que esto**
   (ver la revisión al principio de este documento).
5. ~~**Sacá el jumper JD-VCC**~~ — hecho; las bobinas ya se alimentan de una
   fuente aparte por `JD-VCC`.
6. ~~**Pasá a systemd.**~~ — hecho, `fix-vpd.service`.
7. **Booteá desde SSD.** Una tarde. El watchdog ya está activo.

El rediseño con el control en el ESP32 vale la pena cuando
quieras ampliar (más carpas, CO₂, riego), no necesariamente ahora.

---

## Lo que ya resuelve el software

Para no comprar hardware buscando arreglar algo que ya está arreglado:

- **Mediana de 5 muestras** sobre las lecturas del sensor: rechaza los picos
  aislados que produce un sensor ruidoso sin agregar el retardo de un promedio.
- **Banda muerta por etapa**: el control no actúa mientras el VPD está en rango.
- **Tiempos mínimos de encendido, apagado y de cambio de sentido**: pase lo que
  pase con las lecturas, un relé no puede conmutar más rápido que eso.
- **Failsafe por dato viejo**: si no hay lectura fresca, apaga todo.
- **Un solo dueño del GPIO**: el override manual pasa por Redis, no por un
  segundo proceso abriendo el mismo pin.

Eso cubre el ruido eléctrico *moderado*. Lo que no puede hacer el software es
arreglar un sensor que entrega basura o contactos que se pegan.
