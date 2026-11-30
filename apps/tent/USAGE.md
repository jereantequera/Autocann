# Uso del Sistema de Almacenamiento de Datos

## Arquitectura

El sistema ahora utiliza una arquitectura híbrida para almacenamiento de datos:

### Redis (Datos en Tiempo Real)
- **Propósito**: Datos actuales y estados de control. Es el camino rápido, no la
  verdad: lo que tiene que sobrevivir a un reinicio vive en SQLite.
- **Claves almacenadas**:
  - `sensors`: Última lectura de sensores
  - `humidity_control_up`: Estado del humidificador
  - `humidity_control_down`: Estado del deshumidificador
  - `ventilation_control`: Estado de la ventilación
  - `desired_outputs`: El estado que el nodo de relés consulta cada 2 s
  - `test_mode_since` / `test_mode_outputs`: El espejo del modo y los relés
    forzados a mano
  - `indoor_drift_baseline`: El offset aprendido entre los dos sensores
    interiores (hoy sin uso: ver [Sensores interiores y detección de
    deriva](./README.md#sensores-interiores-y-detección-de-deriva))

> [!NOTE]
> Las claves `historical_data_*` **ya no existen**. Guardaban en Redis las
> mismas series que están en SQLite, el dashboard nunca las leyó, y el bug que
> las alimentaba hacía crecer el blob JSON sin límite: eran el 89 % de la
> memoria de Redis. Ver [CHANGELOG.md](./CHANGELOG.md).

### SQLite (Datos Históricos)
- **Propósito**: Persistencia a largo plazo de todas las lecturas
- **Ubicación**: `/data/autocann.db`
- **Tablas**:
  - `sensor_data`: Todas las lecturas de sensores (avg/min/max por intervalo)
  - `control_events`: Historial de cambios de control (sólo transiciones)
  - `grows` / `stage_events`: Cultivos y el historial de cambios de etapa
  - `sensor_calibration`: Offsets por sensor, reversibles
  - `settings`: Configuración que sobrevive reinicios (el modo, las franjas)
  - `feed_products` / `feed_plan`: La grilla de fertilización
  - `irrigations` / `irrigation_items`: El registro de riegos y qué llevó cada uno

## API Endpoints

### Referencia completa

Las 36 rutas. Las de historial y analítica están explicadas con ejemplos más
abajo; el resto se documenta acá y en el README.

**Estado y datos actuales**

| Método y ruta | Qué hace |
|---|---|
| `GET /` | El dashboard |
| `GET /api/config` | Etapas, rangos y salidas, para que el front no los duplique |
| `GET /api/vpd-band` | La banda de humedad de una etapa, punto por punto, con la cuenta que usa el lazo |
| `GET /api/current-data` | Estado actual de sensores y control, desde Redis |
| `GET /api/health` | **¿Anda?** El veredicto único, con el motivo y qué mirar |
| `GET /api/sensor-status` | Conectividad de los sensores |
| `GET /api/sensor/indoor` | La última lectura del primario |
| `POST /api/sensor/indoor` | Entrada de datos del nodo ESP32 — **exenta del PIN** |
| `GET /api/sensors/indoor` | Todos los interiores a la vez, con rol, antigüedad y veredicto de deriva |
| `GET /api/calibration` · `POST /api/calibration` | Offsets por sensor |

**Relés y modos**

| Método y ruta | Qué hace |
|---|---|
| `GET /api/output-status` | Estado de los relés y overrides, con la placa y el pin que conmutan |
| `POST /api/output-control` | Override manual de una salida |
| `GET /api/outputs/desired` | El estado deseado que consulta el nodo — **exenta del PIN** |
| `GET /api/test-mode` · `POST /api/test-mode` | El modo: `active`, `monitor` o `paused` |
| `POST /api/test-mode/outputs` | Accionar un relé a mano mientras no hay control |
| `GET /api/quiet-hours` · `PUT /api/quiet-hours` | Las franjas de silencio por salida |

**Historial y analítica**

| Método y ruta | Qué hace |
|---|---|
| `GET /api/sensor-history` | Historial con filtros |
| `GET /api/history/aggregated` | Datos agregados para gráficos |
| `GET /api/period-summary` | Resumen de un período para las tarjetas |
| `GET /api/database-stats` | Estadísticas de la base |
| `GET /api/vpd-score` | El score de VPD |
| `GET /api/weekly-report` | El reporte semanal |
| `GET /api/anomalies` | Detección de anomalías |

**Cultivos**

| Método y ruta | Qué hace |
|---|---|
| `GET /api/grows` · `POST /api/grows` | Listar y crear cultivos |
| `GET /api/grows/active` | El cultivo activo |
| `POST /api/grows/<id>/activate` · `POST /api/grows/<id>/end` | Activar y cerrar |
| `GET /api/grows/<id>/timeline` | La línea de tiempo de etapas |
| `PUT /api/grows/<id>/stage` | Cambiar de etapa |

**Riego y fertilización**

| Método y ruta | Qué hace |
|---|---|
| `GET /api/feed-plan` · `PUT /api/feed-plan` | La grilla de fertilización |
| `GET /api/feeding/today` | La dosis que toca hoy, escalada a los litros que se mezclan |
| `GET /api/irrigations` · `POST /api/irrigations` | Listar y registrar riegos |
| `DELETE /api/irrigations/<id>` | Borrar un riego |
| `GET /api/logbook` | El diario de la carpa: salidas, riegos y etapas, lo más nuevo primero |

**Nodos y sesión**

| Método y ruta | Qué hace |
|---|---|
| `POST /api/node/log` | El reporte propio de un nodo — **exenta del PIN** |
| `GET /api/node/log` · `GET /api/nodes` | Ese log y ese diagnóstico, para el dashboard |
| `GET /api/auth` · `POST /api/login` · `POST /api/logout` | El PIN, cuando está configurado |

> [!NOTE]
> Las tres rutas marcadas como exentas lo están **a propósito y para siempre**.
> Un 401 en `GET /api/outputs/desired` desenergiza la carpa a los 60 s. Ver
> [Un PIN delante del panel](./README.md#un-pin-delante-del-panel).

### 1. Datos Actuales (Redis)

```bash
# Obtener datos en tiempo real
GET /api/current-data
```

### 2. Historial con Períodos Predefinidos

```bash
# Última hora
GET /api/sensor-history?period=1h

# Últimas 6 horas
GET /api/sensor-history?period=6h

# Últimas 24 horas
GET /api/sensor-history?period=24h

# Últimos 7 días
GET /api/sensor-history?period=7d

# Últimos 30 días
GET /api/sensor-history?period=30d

# Últimos 90 días
GET /api/sensor-history?period=90d
```

### 3. Historial con Agregación

```bash
# Últimas 24 horas con datos cada hora
GET /api/sensor-history?period=24h&aggregate=3600

# Últimos 7 días con datos cada 6 horas
GET /api/sensor-history?period=7d&aggregate=21600

# Últimos 30 días con datos diarios
GET /api/sensor-history?period=30d&aggregate=86400
```

### 4. Historial Agregado (Formato Simplificado)

```bash
# Últimas 24 horas con intervalos horarios
GET /api/history/aggregated?days=1&interval=hourly

# Últimos 7 días con intervalos de 6 horas
GET /api/history/aggregated?days=7&interval=6hourly

# Últimos 30 días con intervalos diarios
GET /api/history/aggregated?days=30&interval=daily
```

### 5. Rango de Tiempo Personalizado

```bash
# Datos entre timestamps específicos
GET /api/sensor-history?start=1696118400&end=1696204800

# Con límite de registros
GET /api/sensor-history?start=1696118400&end=1696204800&limit=1000
```

### 6. Alcance por cultivo

El histórico se filtra **por cultivo**, no sólo por tiempo. Sin el parámetro, la
respuesta es sobre el **cultivo activo**, que es de lo que habla el resto del
tablero (la etapa, el contador de días, la banda objetivo). Una ventana de 30 o
90 días sin filtrar cruza el final de un cultivo con el arranque del siguiente y
los promedia como si fueran uno.

```bash
# El cultivo activo (es el default: no hace falta pedirlo)
GET /api/sensor-history?period=30d

# Un cultivo en particular, incluso uno ya cerrado
GET /api/sensor-history?period=30d&grow_id=3

# Todos los cultivos a la vez — hay que pedirlo
GET /api/sensor-history?period=90d&grow_id=all
```

Vale igual en `/api/history/aggregated`, `/api/period-summary` y
`/api/anomalies`. Cada respuesta incluye `grow_id` y `grow_scope`
(`active` / `grow` / `all` / `none`) para que quien la dibuje pueda decir de qué
está hablando.

Dos detalles:

- Con `grow_id=all`, las series se **cortan en cada cambio de cultivo**: el
  punto de corte sale marcado con `"series_change": "grow_id"`, y los promedios
  nunca mezclan dos cultivos en el mismo bucket.
- `/api/vpd-score` y `/api/weekly-report` **rechazan** `grow_id=all`. El score
  mide tiempo dentro de la banda de *una etapa*, y cada cultivo pasó por etapas
  distintas: un solo número sobre todos puntúa lecturas contra bandas a las que
  nunca estuvieron sujetas.

### 7. Estadísticas de la Base de Datos

```bash
# Información sobre la base de datos
GET /api/database-stats
```

Respuesta:
```json
{
  "sensor_data_count": 28800,
  "control_events_count": 450,
  "oldest_record": "2025-09-01 10:00:00",
  "newest_record": "2025-10-01 15:30:00",
  "database_size_mb": 12.5,
  "database_path": "/Users/jeremiasantequera/Documents/Autocann/data/autocann.db"
}
```

## Formato de Respuesta

### Datos Crudos

```json
{
  "data": [
    {
      "id": 1,
      "timestamp": 1696118400,
      "datetime": "2025-10-01 10:00:00",
      "temperature": 24.5,
      "humidity": 65.2,
      "vpd": 1.15,
      "outside_temperature": 22.3,
      "outside_humidity": 70.5,
      "leaf_temperature": 23.0,
      "leaf_vpd": 1.25,
      "target_humidity": 65.0
    }
  ],
  "count": 1,
  "aggregated": false
}
```

### Datos Agregados

```json
{
  "data": [
    {
      "timestamp": 1696118400,
      "datetime": "2025-10-01 10:00:00",
      "temperature": 24.5,
      "humidity": 65.2,
      "vpd": 1.15,
      "outside_temperature": 22.3,
      "outside_humidity": 70.5,
      "leaf_temperature": 23.0,
      "leaf_vpd": 1.25,
      "min_temperature": 23.8,
      "max_temperature": 25.2,
      "min_humidity": 63.5,
      "max_humidity": 67.0,
      "sample_count": 120
    }
  ],
  "count": 1,
  "aggregated": true,
  "interval_seconds": 3600
}
```

## Mantenimiento de la Base de Datos

El módulo `database.py` incluye funciones de mantenimiento:

```python
from scripts.database import cleanup_old_data, get_database_stats

# Eliminar datos más antiguos de 90 días
sensor_deleted, control_deleted = cleanup_old_data(days_to_keep=90)
print(f"Eliminados: {sensor_deleted} lecturas, {control_deleted} eventos")

# Obtener estadísticas
stats = get_database_stats()
print(f"Base de datos: {stats['database_size_mb']} MB")
print(f"Registros: {stats['sensor_data_count']}")
```

## Frecuencia de Almacenamiento

- **SQLite**: Cada lectura (cada ~3 segundos)
- **Redis**: Cada lectura para tiempo real, ventanas agregadas según configuración

## Backup

Para hacer backup de los datos históricos:

```bash
# Copiar la base de datos
cp data/autocann.db data/autocann_backup_$(date +%Y%m%d).db

# O usando SQLite dump
sqlite3 data/autocann.db .dump > backup.sql
```

## Consultas Directas con SQLite

También podés consultar directamente la base de datos:

```bash
# Abrir la base de datos
sqlite3 data/autocann.db

# Ver últimas 10 lecturas
SELECT datetime, temperature, humidity, vpd FROM sensor_data ORDER BY timestamp DESC LIMIT 10;

# Ver eventos de control
SELECT datetime, event_type, value FROM control_events ORDER BY timestamp DESC LIMIT 20;

# Temperatura promedio por día
SELECT 
  DATE(datetime) as date,
  AVG(temperature) as avg_temp,
  AVG(humidity) as avg_humidity
FROM sensor_data
GROUP BY date
ORDER BY date DESC
LIMIT 7;
```

## Rendimiento

- **SQLite** puede manejar millones de registros eficientemente
- Los índices en `timestamp` optimizan consultas por rango de tiempo
- La agregación en la base de datos es más eficiente que en memoria
- Con lecturas cada 3 segundos:
  - ~28,800 registros por día
  - ~864,000 registros por mes
  - Tamaño aproximado: ~1 MB por día

## Migración desde Redis

Si tenés datos históricos en Redis y querés migrarlos a SQLite, podés crear un script de migración. Los datos en Redis eventualmente se perderán al reiniciar, pero SQLite los mantiene permanentemente.

---

## Analytics y Monitoreo

El sistema incluye funcionalidades avanzadas de analytics para monitorear la salud del cultivo y detectar problemas.

### VPD Score

El VPD Score mide el porcentaje del tiempo que el VPD (Vapor Pressure Deficit) estuvo dentro del rango óptimo para la etapa actual del cultivo.

```bash
# Score de los últimos 7 días
GET /api/vpd-score?days=7

# Score de los últimos 30 días
GET /api/vpd-score?days=30

# Score de un cultivo específico
GET /api/vpd-score?days=7&grow_id=1
```

**Respuesta:**

```json
{
  "overall_score": 78.5,
  "samples_total": 2016,
  "samples_in_range": 1582,
  "vpd_range": {"min": 0.8, "max": 1.2},
  "stage": "late_veg",
  "days": 7,
  "daily_scores": [
    {"date": "2025-01-10", "day_name": "Friday", "score": 82.3, "samples_total": 288, "samples_in_range": 237},
    {"date": "2025-01-11", "day_name": "Saturday", "score": 75.1, "samples_total": 288, "samples_in_range": 216}
  ]
}
```

**Interpretación del Score:**
- 🏆 **≥85%**: Excelente - Condiciones óptimas
- ✅ **70-84%**: Bueno - Condiciones aceptables
- ⚠️ **50-69%**: Regular - Necesita atención
- ❌ **<50%**: Necesita mejorar - Revisar configuración

### Reporte Semanal

Genera un reporte completo con estadísticas, tendencias y insights de los últimos 7 días.

```bash
GET /api/weekly-report

# Para un cultivo específico
GET /api/weekly-report?grow_id=1
```

**Respuesta:**

```json
{
  "grow_name": "Cultivo #1",
  "stage": "flowering",
  "report_period": {
    "start": "2025-01-10",
    "end": "2025-01-17"
  },
  "summary": {
    "temperature": {"avg": 24.5, "min": 21.2, "max": 27.8},
    "humidity": {"avg": 62.3, "min": 55.0, "max": 72.5},
    "vpd": {"avg": 1.25, "min": 0.95, "max": 1.55},
    "sample_count": 2016
  },
  "vpd_score": {
    "overall": 78.5,
    "daily": [...],
    "range": {"min": 1.2, "max": 1.5}
  },
  "trends": {
    "temperature": 1.2,
    "humidity": -3.5,
    "vpd_score": 5.2
  },
  "insights": {
    "best_hour": 14,
    "worst_hour": 6,
    "best_hour_score": 92.5,
    "worst_hour_score": 45.3
  },
  "hourly_distribution": [...]
}
```

**Campos importantes:**
- **trends**: Comparación con la semana anterior (positivo = aumentó, negativo = disminuyó)
- **insights.best_hour/worst_hour**: Las horas del día con mejor y peor rendimiento de VPD
- **hourly_distribution**: Estadísticas desglosadas por hora del día

### Detección de Anomalías

El sistema detecta automáticamente problemas en los sensores y datos anómalos.

```bash
# Anomalías de las últimas 24 horas
GET /api/anomalies?hours=24

# Anomalías de las últimas 6 horas
GET /api/anomalies?hours=6
```

**Respuesta:**

```json
{
  "status": "warning",
  "anomalies": [],
  "warnings": [
    {
      "type": "data_gap",
      "severity": "warning",
      "message": "2 huecos sin datos entre 03:10 y 09:40 (el más largo, 47 min). Si no pausaste el sistema, mirá el log del nodo en Sistema para ver si se cayó el WiFi o el sensor.",
      "timestamp": "2025-01-17 09:40:00",
      "count": 2,
      "first": "2025-01-17 03:10:00",
      "last": "2025-01-17 09:40:00",
      "gap_minutes": 47
    },
    {
      "type": "temperature_spike",
      "severity": "warning",
      "message": "Cambio brusco de temperatura: 3 veces entre 10:15 y 11:40 (hasta 12.5 °C en 5 min). Si nadie abrió la carpa ni tocó las luces, fijate que el sensor no esté suelto o pegado a la lámpara.",
      "timestamp": "2025-01-17 11:40:00",
      "count": 3,
      "first": "2025-01-17 10:15:00",
      "last": "2025-01-17 11:40:00",
      "change": 12.5,
      "from_value": 22.5,
      "to_value": 35.0
    }
  ],
  "checked_period": {
    "hours": 24,
    "samples_checked": 288,
    "start": "2025-01-16 15:00:00",
    "end": "2025-01-17 15:00:00"
  }
}
```

Cada tipo sale **una sola vez**, aunque haya pasado muchas veces: `count`,
`first` y `last` dicen cuántas y entre cuándo, `timestamp` es la más reciente, y
el mensaje dice qué pasó y qué hacer. Los umbrales viven en
`autocann/control/anomalies.py` (el detector, puro) y lo que la salud ya dice se
saca en `autocann/web/alert_owners.py`.

Lo que nadie puede arreglar no es una alerta. Una lectura **imposible** (fuera
de -10..60 °C o 0..100 %, `autocann/control/plausible.py`) se descarta: el
endpoint del ESP32 la rechaza con 400 (queda en el log del nodo), el lazo la
trata como una lectura que no llegó (el filtro de mediana sigue con la última
buena y, si no llegan más buenas, salta el failsafe y el cartel de "dejó de
postear"), no se guarda, y todas las estadísticas, gráficos y reportes saltean
las filas viejas que la tengan, sin tocar la base: la fila entera si lo
imposible es el interior (`VALID_ROW_SQL`), y sólo esa columna si es el
exterior (`OUTSIDE_TEMPERATURE_SQL`, `OUTSIDE_HUMIDITY_SQL` en los promedios y
mínimos/máximos, `scrub_outdoor` en las filas crudas de los gráficos), así un
DHT22 exterior roto no borra el dato interior de esa fila. El sensor exterior
del lazo descarta lo imposible igual que el interior. Un valor
**quieto** tampoco es alerta: si está siempre, no avisa de nada.

#### Alertas: qué dice cada una y quién la dice

Una regla: **cada hecho lo dice un solo cartel**. El cartel rojo de arriba
(sale de `/api/health`) dice lo que está roto ahora — el lazo, el sensor que
controla, el histórico que no se guarda —, el aviso de "sin cultivo" lo suyo, y
la caja de anomalías queda para la calidad de los datos guardados. Sistema, la
línea del panel y el badge de sensores muestran el **estado**, no son alertas.

| Tipo | Decisión | Severidad | Umbral (constante) | Mensaje (qué pasa + qué hacer) | Dueño en el dashboard |
|------|----------|-----------|--------------------|--------------------------------|------------------------|
| Primario sin postear (`missing`/`stale` en `/api/health`) | Se queda | error | `INDOOR_SENSOR_MAX_AGE_SECONDS` (config) | Título "Sensor A (el que controla) no está posteando"; detalle + "Mirá el log del nodo en Sistema…" o "Revisá que el nodo esté encendido…" | Cartel rojo (único) |
| Lazo caído (`loop.state = down`) | Se queda | error | `LOOP_MAX_AGE_SECONDS` = 30 s: diez ciclos de 3 s | "El lazo de control no está corriendo" + "Revisá el servicio en la Raspberry (make status)." | Cartel rojo |
| Histórico frenado (`history.state = stalled`) | Se queda; **no** levanta el cartel rojo (nada queda sin controlar) | error en Sistema | `HISTORY_MAX_AGE_SECONDS` = `MAX_GAP_SECONDS` = 15 min | Sistema: "No se está guardando" + "Revisá el servicio… (make status)."; en la caja, el `stale_data` reescrito (fila siguiente) | Caja de anomalías (advertencia) + chequeo de Sistema |
| `no_data` | Se fusiona con la salud: se saca cuando la salud lo explica | crítica | ventana `hours` (24 h) | "No hay datos guardados en las últimas 24 h. Mirá Sistema: ahí dice si se cortó el sensor o el lazo." | Cartel rojo si el lazo está caído o el primario no postea; aviso de pausa / sin cultivo; si no, queda en la caja |
| `stale_data` | Igual que `no_data` | crítica (advertencia si los sensores postean) | `MAX_GAP_SECONDS` = 15 min: tres escrituras perdidas | "Último dato guardado hace N min. Mirá Sistema…"; con sensores vivos: "…pero los sensores están posteando: el que no está guardando es el lazo de control. Revisá el servicio en la Raspberry (make status)." | Igual que `no_data` |
| `data_gap` | Se queda, agrupado | advertencia | `MAX_GAP_SECONDS` = 15 min; una fila descartada deja 10 min y no cuenta | "2 huecos sin datos entre 03:10 y 09:40 (el más largo, 47 min). Si no pausaste el sistema, mirá el log del nodo en Sistema…" | Caja de anomalías |
| `relay_node_down` | Se queda. La línea del panel y Sistema dicen el **estado**; la caja y la campanita guardan la **caída**, con hora de inicio | crítica | `RELAY_NODE_OUTAGE_SECONDS` = 60 s: el `WATCHDOG_MS` del firmware, cuando un nodo vivo abre todos los relés. Medio minuto de WiFi trabado no cuenta | "El nodo de relés no contesta desde las 00:17 (hace 4 h 37 min): nadie conmuta los relés. Ya pasaron los 5 minutos en los que se reinicia solo: hay que cortarle la energía y volver a enchufarlo." (antes de los 6 min: "…A los 5 minutos sin contacto se reinicia solo; si no vuelve, cortale la energía…") | Caja de anomalías + campanita |
| `relay_node_gap` | Se queda, agrupado | advertencia | Igual que `relay_node_down` | "El nodo de relés estuvo 4 h 37 min sin contacto, entre 00:17 y 04:54. Volvió con un arranque en frío: le cortaron la energía o volvió la luz. Mirá en la bitácora qué se conmutó justo antes de que se fuera." El cierre cambia según cómo volvió (solo, por watchdog, sin reiniciarse) | Caja de anomalías + campanita |
| `temperature_spike` | Se queda, agrupado; subir y volver en seguida cuenta como una vez; no cuenta saltos hacia/desde una fila vieja imposible | advertencia | `TEMPERATURE_SPIKE_C` = 10 °C entre filas a ≤ `SPIKE_WINDOW_SECONDS` = 10 min: prender las luces mueve 3-6 °C en media hora | "Cambio brusco de temperatura: 2 veces entre 14:05 y 14:20 (hasta 13.1 °C en 5 min). Si nadie abrió la carpa ni tocó las luces, fijate que el sensor no esté suelto o pegado a la lámpara." | Caja de anomalías |
| `humidity_spike` | Igual | advertencia | `HUMIDITY_SPIKE_PERCENT` = 30 %: abrir la carpa mueve ~15 % | "Cambio brusco de humedad: … Si nadie regó ni abrió la carpa, fijate que el sensor no esté mojado o suelto." | Caja de anomalías |
| `invalid_temperature` / `invalid_humidity` | **Se elimina**: la lectura se descarta en la fuente y las estadísticas saltean filas viejas | — | `TEMPERATURE_MIN_C`/`MAX_C` = -10 / 60 °C, `HUMIDITY_MIN/MAX_PERCENT` = 0 / 100 % (`plausible.py`): fuera de eso es una lectura fallida del DHT22 | — (si sigue pasando, el sensor deja de postear y lo dice el cartel rojo; el 400 queda en el log del nodo) | Nadie |
| `stuck_temperature` / `stuck_humidity` | **Se elimina**: no hay nada que hacer, y si está siempre no es una alerta | — | — | — | Nadie (la deriva sigue en Sistema) |
| Sin conexión al backend | Se queda | — | — | "Revisá que el servicio esté corriendo: make status" | Su propio cartel (api.js) |
| Sin cultivo activo | Se queda (aviso, no alerta) | info | — | "No hay cultivo activo: no se guardan datos. Creá un cultivo…" + botón | Aviso propio, no se descarta |

Con el cartel rojo arriba, las anomalías que dicen lo mismo (`no_data`,
`stale_data`) no suman al "+N advertencias"; los huecos y los saltos sí.

Las caídas del nodo de relés salen de sus propias filas en `control_events`
(`relay_node`: `lost` con la hora del último contacto, y `back:<cómo>:<segundos>`
en la primera consulta después), que también se leen en la bitácora. `<cómo>` es
el motivo de arranque si el nodo se reinició en el medio, `same` si no se
reinició (el corte fue del WiFi o de la Pi) y `unreported` con firmware anterior
al 2026-11-11.

#### Visto y Posponer

Cada alerta de la caja tiene **Visto** y **Posponer 1 h**, y lo que elegís se
guarda en el backend (tabla `notifications`, `/api/alerts`): marcarla en el
celular la saca también de la compu.

El backend registra las alertas solo, una vez por minuto, aunque nadie tenga el
panel abierto (`web/background.py`): una alerta queda anotada desde que pasó, no
desde que alguien la vio.

- **Visto** la esconde mientras dure lo que la causó. Si pasa algo nuevo del
  mismo tipo (un segundo hueco a la noche), vuelve a aparecer; si se resuelve
  (el hueco sale de las últimas 24 h) y después vuelve a pasar, es una alerta
  nueva.
- **Posponer** la esconde una hora, pase lo que pase. Después vuelve sola.
- Una alerta vista no esconde a otra: una alerta nueva sale aunque recién
  hayas marcado otra.
- La **campanita** de la barra cuenta las que no viste. Tocarla abre la caja con
  todas, también las vistas ("Ocultar vistas" las vuelve a cerrar).

#### Estados del Sistema

- **`ok`**: Sin problemas detectados
- **`warning`**: Solo advertencias
- **`critical`**: Hay anomalías críticas que requieren atención inmediata
- **`no_grow`**: No hay cultivo activo; no se buscan anomalías
- **`error`**: Error al ejecutar la detección

### Dashboard

Todas estas funcionalidades están integradas en el dashboard web:

- **VPD Score Card**: Muestra el score de los últimos 7 días con barras por día
- **Botón "📊 Reporte"**: Abre un modal con el reporte semanal completo
- **Banner de Anomalías**: Aparece automáticamente cuando se detectan problemas

El dashboard actualiza automáticamente:
- VPD Score: cada 5 minutos
- Anomalías: cada 1 minuto

## Tent simulator

`make sim` runs the whole stack without the hardware: the backend, the control
loop, and fake sensor and relay nodes that talk to them the way the firmware
does (`firmware/sensor_node`, `firmware/relay_node`). A simple model of the tent
responds to the outputs, so the dashboard and the loop can be exercised in
situations that are hard to produce on demand.
The relay node reports no status, like its firmware.

```bash
make sim                                  # normal scenario, until Ctrl-C
make sim SCENARIO=humid SPEED=10 DURATION=120
make tent-sim SCENARIO=dry                # from the repository root
make sim ARGS="--interval 10"             # any other flag of the simulator
```

The printed dashboard URL (`http://127.0.0.1:<port>/`) is the one to open. A
status line every 10 s shows the model's temperature, humidity, VPD and the
outputs that are on. `SPEED` accelerates the tent model, not the loop: the
loop's own timers (minimum on/off times) still run in wall-clock seconds, so at
high speeds the model overshoots more. Use 1 to 3 when judging control
behaviour.

The simulator is isolated from the real tent, which may be running on the same
machine. The backend and the loop get their own Redis database (15 by default;
database 0 is refused), a fresh SQLite file in a temp directory (`--db PATH`
must name a file that does not exist), a free `127.0.0.1` port (5000 and 5055
are refused), and relays in remote mode, so GPIO is never touched. The
simulator only stops the processes it started, by PID. Several simulators can
run at once: each locks its Redis database, and when DB 15 is taken the next
free one (14, 13, … 1) is used and printed. An explicit `--redis-db` that is
in use is refused.

`make sim HISTORY=7` first writes seven days of synthetic history into the
simulated grow: 5-minute samples with a day/night cycle, mostly inside the stage
band with a few excursions outside it, a stage change in the past and a watering
every other day. Estadísticas, Reportes, Cultivo and Bitácora then have data to
show without waiting. `HISTORY_GAPS=1` also drops two 2-hour holes. The history
goes only into the sandbox database, never the real one.

### Scenarios

| Scenario        | What it shows                                                                                          |
|-----------------|--------------------------------------------------------------------------------------------------------|
| `normal`        | Starts a little dry of the band. The loop turns the humidifier on and RH climbs into the band.        |
| `humid`         | Starts at 88 % RH. The loop turns the dehumidifier on and RH falls into the band, then the loop idles. |
| `dry`           | Starts at 38 % RH. The humidifier runs for longer than in `normal`.                                    |
| `stale`         | Sensors go silent after 60 s. The loop logs the stale key from about 60 s on. In the last run the humidifier stayed on past the 120 s failsafe window, so this scenario is also a check on the loop's failsafe. |
| `spike`         | One reading 25 °C too hot at 60 s. The median filter in the loop should ignore it.                     |
| `drift`         | Two sensors: `b` is the witness and drifts 2 °C per model hour away from `a`. The drift detector should flag it. |
| `offline-relay` | The relay node never polls. The loop asks for outputs the tent never sees, so the RH does not respond. |

The sensor node posts every `--interval` seconds (default 5). The relay node
polls every 2 s and applies the answer, including the failsafe answer.
