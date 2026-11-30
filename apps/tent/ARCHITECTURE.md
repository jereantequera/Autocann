# Arquitectura - Autocann

Este repo arrancó como un conjunto de scripts y con el tiempo fue creciendo. Para hacerlo mantenible, la lógica se movió a un paquete Python llamado `autocann/` y el directorio `scripts/` quedó como **entrypoints finitos** (wrappers) para correr cosas con `uv run`.

## Principios

- **`autocann/`**: código reusable (db, web, control, hardware). Importable desde cualquier lado.
- **`scripts/`**: solo shell scripts (`.sh`) para iniciar/verificar servicios.
- **Config centralizada**: pines/redis vía `autocann/config/` + variables de entorno.
- **`control/` es puro**: nada de lo que vive ahí toca la base, el reloj ni el
  hardware salvo que se lo pasen por parámetro. Por eso la decisión de control
  se testea sin Redis, sin SQLite y sin carpa.

## Estructura (alto nivel)

### Base

- `autocann/config/`: configuración por área (`redis`, `relays`: modos de relé,
  pines GPIO locales y del nodo remoto; `sensors`: sensores interiores; `tuning`:
  tuning del control; `modes`: pausa y modos) con overrides por env vars.
  `__init__` re-exporta todo, así que `from autocann.config import X` no cambia. Valida pines compartidos e ids de sensor antes de interpolarlos en
  claves de Redis.
- `autocann/paths.py`: paths del proyecto (`data/`, `autocann/web/templates/`, etc).
- `autocann/time.py`: timezone común.
- `autocann/redis_pool.py`: el cliente de Redis de los procesos largos.
  Pool con techo y socket con timeout: los defaults de redis-py no tienen
  ninguno de los dos, y un backend que vive semanas los necesita.
- `autocann/db.py`: capa de persistencia SQLite + API de "grows". WAL,
  `busy_timeout` y migraciones idempotentes con backfill.

### `control/` — lógica pura, sin I/O

- `vpd_math.py`: funciones puras de cálculo (VPD/targets) y **único origen de
  verdad** de los rangos por etapa y de los días esperados de cada una.
- `humidity.py`: la decisión de control. Banda muerta, tiempos mínimos de
  encendido/apagado/cambio de sentido y failsafe por dato viejo.
- `quiet.py`: las franjas de silencio, como restricción de la **decisión** y no
  del relé — así los tiempos mínimos del controlador siguen describiendo un
  equipo que de verdad estuvo apagado.
- `stages.py`: la línea de tiempo de etapas, contada en días calendario de la
  zona local y no en bloques de 24 h.
- `sampling.py`: el acumulador avg/min/max del intervalo, la calibración
  reversible por sensor y los marcadores de hueco de los gráficos.
- `drift.py`: detección de deriva silenciosa — el modo de falla que el filtro de
  mediana y el failsafe por dato viejo no ven, que es un sensor degradado
  informando un número plausible y estable pero equivocado. Sólo avisa: nunca
  desenergiza.
- `feeding.py`: la aritmética de la grilla de fertilización. Semanas contadas
  dentro de la etapa, como se imprimen los feed charts.
- `anomalies.py`: el detector de `/api/anomalies` sobre las filas guardadas
  (huecos, saltos). Un ítem por tipo con su cuenta y su rango, mensajes que
  terminan en qué hacer, y los umbrales con su justificación. La tabla de
  decisiones está en `USAGE.md` ("Alertas: qué dice cada una y quién la dice").
- `relay_outages.py`: las caídas del nodo de relés leídas de sus filas en
  `control_events` (`lost`, `back:<cómo>:<segundos>`): cómo volvió el nodo, las
  palabras, y las dos alertas que levantan (`relay_node_down`, `relay_node_gap`).
- `plausible.py`: qué puede medir un sensor de carpa. Una lectura imposible no
  es una alerta sino una lectura fallida: la rechazan el endpoint y el lazo, y
  las estadísticas saltean las filas viejas que la tengan (`VALID_ROW_SQL`).

### `hardware/`

- `outputs.py`: definición de outputs (nombre/label/pin/redis_key), el canal de
  override manual y `pin_sources()`, que resuelve si el pin que importa es el de
  la Raspberry o el del nodo remoto. Libre de Flask y de imports de Raspberry,
  así que lo pueden importar los dos lados.

### `web/`

- `app.py`: arma la app Flask: registra los blueprints de `api/`, el PIN y los
  diagnósticos. Las rutas viven en `api/` (una por área) y lo que comparten
  (cliente de Redis, `static_asset_version`, `icon`) en `deps.py` y `helpers.py`.
  `auth.py` y `diagnostics/` registran rutas sobre la misma app, documentadas en
  `USAGE.md`.
- `auth.py`: el PIN opcional de `AUTOCANN_PIN`, con tres endpoints exentos a
  propósito y para siempre. Sin la variable, el comportamiento es el de siempre
  y nada pide autenticación.
- `diagnostics/`: "¿anda la instalación?" en una sola respuesta
  (`/api/health`), más el log que los nodos postean. Existe porque el panel
  contestaba esa pregunta desde tres fuentes que podían contradecirse.
- `background.py`: el único hilo de fondo del backend, para lo que tiene que
  pasar aunque nadie mire: el vigía del nodo de relés
  (`diagnostics/relay_watch.py`, que anota cuándo se calla y cuándo vuelve) y el
  registro de alertas una vez por minuto. Lo arranca `cli/backend.py`; una app de
  test corre sin él.
- `alert_owners.py`: un dueño por hecho. Saca de las anomalías lo que la salud
  ya dice (sensor primario caído, lazo caído, pausa, sin cultivo), para que
  cada cosa la diga un solo cartel.

### Front

- **Design system "Grafito"**: `static/css/tokens.css` (colores en dos temas,
  Grafito y Noche; tipografía, espacio, radios) y `static/css/components.css`
  (las clases `ac-*`). Son la copia en código del design system documentado
  como artifact; si cambia uno, cambia el otro. `app.css` mapea sus variables
  viejas a los tokens, y cada vista tiene su hoja en `static/css/views/`.
- Navegación: barra lateral colapsable (`partials/sidebar.html`, `sidebar.js`)
  con la carpa, las vistas y el estado del lazo; en el celular se parte en una
  barra arriba y la barra de pestañas abajo.
- `autocann/web/static/js/`: 26 módulos ES, sin bundler. Los nuevos con lógica
  pura y tests: `status.js` (la frase del panel), `alerts.js` (qué cartel de
  arriba se muestra), `vpdchart.js` (la carta de
  VPD, cuya franja sale de `/api/vpd-band` con la misma cuenta que el lazo),
  `logbook.js`, `grow-model.js`, `stats-math.js`, `theme.js`.
- `autocann/web/templates/`: `index.html` y `login.html`, más 12 parciales.
- Íconos: [Lucide](https://lucide.dev) como sprite SVG incrustado en la página
  (`templates/partials/icons.html`), con `icon()` en Jinja y en `util.js`. Nada
  de emoji: la Raspberry no tiene fuente de emoji y se veían como cuadrados
  vacíos. `make test` falla si vuelve uno o si se pide un ícono que no está en
  el sprite.
- Fuentes (IBM Plex Sans y Mono) servidas desde `static/vendor/fonts/`, igual
  que Chart.js: la página no depende de internet para nada.
- `tests/`: suite de pytest. La lógica de control no necesita hardware ni Redis.
  Los tests de JS corren con `node --test tests/js/` y también desde pytest.

## Entry points

- `python -m autocann.cli.backend` (server web)
- `python -m autocann.cli.vpd` (control VPD)
- `python -m autocann.cli.check_system` (healthcheck)
- `python -m autocann.cli.query_db` (tools de consulta)
- `python -m autocann.cli.inspect_db` (reporte sobre una base traída de producción)
- `python -m autocann.cli.compact_db` (compactar el `control_events` viejo)

## Code structure

Rules for where code lives. The splits in progress follow them, and new code
should too. `tests/test_structure.py` enforces the size limit.

- **Functional core, imperative shell.** Decisions are pure functions in
  `autocann/control/` (humidity, stages, feeding, drift). I/O (Redis, SQLite,
  GPIO, HTTP) lives at the edges and passes data into the core as parameters.
- **Store.** Database access lives in `autocann/store/`, one module per area
  (grows, samples, irrigations, feed, profiles, settings, analytics), plus
  `schema.py` for tables and migrations. One `connect()` helper. The schema is
  ensured once at startup, not on every call. Functions raise on database
  errors instead of printing and returning empty values; the web layer turns
  errors into HTTP responses.
- **Web.** Flask blueprints in `autocann/web/api/`, one per area.
  `create_app` only wires the blueprints and the shared clients (Redis, store).
- **Control loop.** `cli/vpd.py` is a thin entry point. Orchestration, sensor
  readers and output drivers are separate modules.
- **Logging over print.** New or moved code uses `logging`, not `print`.
- **400 lines per file.** A module that needs more is two modules. Enforced by
  `tests/test_structure.py` for `autocann/**/*.py` and the dashboard JS. Files
  that are already over the limit are allowlisted with a ceiling that can only
  go down; when one drops under 400 its entry is removed.

## Deuda conocida

- `cli/inspect_db.py` no tiene tests, y el `main()` del loop no lo ejecuta
  ninguna prueba (sí sus piezas).
