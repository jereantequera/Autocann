"""
Las caídas del nodo de relés, anotadas cuando pasan y no cuando alguien mira.

El 2026-11-21 a las 00:17:38 el nodo de relés dejó de consultar, en el mismo
segundo en que el lazo apagó el extractor, y volvió a las 04:54:54 porque
alguien le cortó la energía. En esas 4 h 37 min el panel decía «Nadie conmuta
los relés» a una página que nadie tenía abierta, la campanita no se enteró
porque sólo calculaba alertas cuando alguien cargaba el panel, y no quedó ni
una fila: para reconstruir la noche hubo que leer 227.000 consultas del log de
acceso.

Estos tests fijan la noche entera: la caída anotada a los segundos de contar,
la vuelta con cómo volvió, la alerta registrada sin que nadie abra nada, y la
bitácora contándolo con palabras.
"""

from __future__ import annotations

import json
import time

import pytest

from autocann.config import RELAY_MODE_REMOTE, RELAY_NODE_LAST_POLL_KEY
from autocann.control.relay_outages import (
    SAME,
    UNREPORTED,
    add_to_report,
    back_value,
    duration_words,
    how_back,
    outage_items,
    parse_back,
)
from autocann.store import relay_outages as store
from autocann.store.connection import _open
from autocann.web.diagnostics.relay_watch import RelayWatch

#: The night of 2026-11-21, in epochs: the last poll before, the first after.
LOST = 1_795_231_058   # 2026-11-21 00:17:38 -03
BACK = LOST + 16636    # 04:54:54
NAME = "ESP32 relés (192.168.100.77)"


def _poll(at, *, up=None, boot="poweron"):
    return {"at": at, "uptime_seconds": up, "boot_reason": boot}


def _rows():
    conn = _open(row_factory=True)
    try:
        return [(r["timestamp"], r["value"]) for r in conn.execute(
            "SELECT timestamp, value FROM control_events WHERE event_type = 'relay_node' "
            "ORDER BY id")]
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Cómo volvió
# ---------------------------------------------------------------------------


def test_a_node_up_for_less_than_the_silence_restarted_while_it_was_gone():
    """
    Lo que esa noche dijo la primera consulta: `boot=poweron`, `up=4`. Cuatro
    segundos de pie después de 4 h 37 min de silencio es un arranque en frío.
    El motivo solo no alcanza: era `poweron` antes del corte y después.
    """
    assert how_back(_poll(BACK, up=4), LOST) == "poweron"


def test_a_node_whose_uptime_outlasts_the_silence_never_fell():
    """Seguía de pie: el silencio fue del WiFi o de la Pi, no del nodo."""
    assert how_back(_poll(LOST + 300, up=361062 + 300), LOST) == SAME


def test_a_second_of_clock_drift_is_not_a_restart():
    assert how_back(_poll(LOST + 300, up=298), LOST) == SAME


def test_old_firmware_cannot_say_how_it_came_back():
    assert how_back(_poll(BACK), LOST) == UNREPORTED


def test_a_restart_without_a_known_reason_still_reads_as_a_restart():
    assert how_back(_poll(BACK, up=4, boot=None), LOST) == "unknown"


def test_a_back_row_carries_its_own_length():
    assert parse_back(back_value("poweron", 16636)) == ("poweron", 16636)
    assert parse_back("back:poweron") is None
    assert parse_back("back:<script>:5") is None
    assert parse_back("on") is None


def test_durations_read_the_way_a_person_says_them():
    assert duration_words(52) == "52 s"
    assert duration_words(16636) == "4 h 37 min"
    assert duration_words(15 * 3600) == "15 h"
    assert duration_words(50 * 3600) == "2 d 2 h"


# ---------------------------------------------------------------------------
# Las alertas
# ---------------------------------------------------------------------------


def _items(rows, now, since=None):
    events = [{"timestamp": ts, "value": value} for ts, value in rows]
    return outage_items(events, now, since=since if since is not None else now - 86400)


def test_an_outage_that_lasts_is_one_critical_alert_for_as_long_as_it_lasts():
    """
    Constante mientras dure, como `stale_data`: si cambiara en cada minuto,
    el «Visto» se perdería en cada minuto.
    """
    early = _items([(LOST, "lost")], LOST + 120)
    late = _items([(LOST, "lost")], LOST + 3600)

    assert [i["type"] for i in early] == ["relay_node_down"]
    assert early[0]["severity"] == "critical"
    assert (early[0]["first_at"], early[0]["last_at"]) == (LOST, LOST)
    assert (late[0]["first_at"], late[0]["last_at"]) == (LOST, LOST)


def test_the_advice_changes_once_the_node_should_have_restarted_itself():
    """
    Hasta los cinco minutos el firmware se reinicia solo y conviene esperar.
    Pasado eso, como esa noche, no vuelve sin que le corten la energía.
    """
    early = _items([(LOST, "lost")], LOST + 120)[0]["message"]
    late = _items([(LOST, "lost")], LOST + 3600)[0]["message"]

    assert "hace 2 min" in early and "se reinicia solo" in early
    assert "hace 1 h" in late and "Ya pasaron los 5 minutos" in late


def test_an_outage_that_ended_says_how_long_and_how_the_node_came_back():
    rows = [(LOST, "lost"), (BACK, back_value("poweron", BACK - LOST))]
    items = _items(rows, BACK + 60)

    assert [i["type"] for i in items] == ["relay_node_gap"]
    gap = items[0]
    assert gap["severity"] == "warning"
    assert "4 h 37 min" in gap["message"]
    assert "arranque en frío" in gap["message"]
    assert gap["message"].endswith("justo antes de que se fuera.")
    assert (gap["first_at"], gap["last_at"]) == (LOST, BACK)


def test_a_new_outage_is_a_new_occurrence_of_the_same_alert():
    """Otro `last_at`: lo que la campanita lee como «pasó algo nuevo»."""
    one = [(LOST, "lost"), (BACK, back_value("poweron", BACK - LOST))]
    two = one + [(BACK + 600, "lost"), (BACK + 700, back_value("sw", 100))]

    first, second = _items(one, BACK + 800)[0], _items(two, BACK + 800)[0]
    assert second["count"] == 2
    assert second["last_at"] > first["last_at"]
    assert second["longest_seconds"] == BACK - LOST
    assert second["how"] == "poweron"


def test_outages_that_ended_before_the_window_are_not_told_again():
    rows = [(LOST, "lost"), (BACK, back_value("poweron", BACK - LOST))]
    assert _items(rows, BACK + 90000, since=BACK + 1) == []


def test_an_outage_makes_the_report_critical():
    report = {"status": "ok", "anomalies": [], "warnings": []}
    out = add_to_report(report, _items([(LOST, "lost")], LOST + 120))
    assert out["status"] == "critical"
    assert out["anomalies"][0]["type"] == "relay_node_down"


# ---------------------------------------------------------------------------
# El vigía
# ---------------------------------------------------------------------------


def test_the_night_of_2026_11_21_is_written_down_as_it_happened(temp_db):
    watch = RelayWatch(outage_after=60)
    last = _poll(LOST, up=361062)

    watch.tick(last, LOST + 30)       # medio minuto: todavía no es una caída
    assert _rows() == []

    watch.tick(last, LOST + 65)       # pasó el minuto: se anota, con la hora del último contacto
    watch.tick(last, LOST + 3600)     # y no se vuelve a anotar
    assert _rows() == [(LOST, "lost")]
    assert store.open_outage() == LOST

    watch.on_poll(last, _poll(BACK, up=4))
    assert _rows() == [(LOST, "lost"), (BACK, "back:poweron:16636")]
    assert store.open_outage() is None


def test_a_silence_too_short_for_the_clock_is_still_written_whole(temp_db):
    """
    Si terminó entre dos vistazos del reloj, o con el backend caído, la
    consulta que lo termina anota las dos puntas.
    """
    RelayWatch(outage_after=60).on_poll(_poll(LOST, up=1000), _poll(LOST + 70, up=1070))
    assert _rows() == [(LOST, "lost"), (LOST + 70, "back:same:70")]


def test_half_a_minute_of_wifi_is_not_an_outage(temp_db):
    """El 2026-11-18 el enlace se trabó hasta 52 s, y volvió solo."""
    RelayWatch(outage_after=60).on_poll(_poll(LOST, up=1000), _poll(LOST + 52, up=1052))
    assert _rows() == []


def test_a_backend_restarted_mid_outage_does_not_open_it_twice(temp_db):
    RelayWatch(outage_after=60).tick(_poll(LOST, up=1000), LOST + 90)

    again = RelayWatch(outage_after=60)   # otro proceso: lo que sabe, lo lee de la base
    again.tick(_poll(LOST, up=1000), LOST + 600)
    again.on_poll(_poll(LOST, up=1000), _poll(LOST + 900, up=3))

    assert _rows() == [(LOST, "lost"), (LOST + 900, "back:poweron:900")]


def test_a_refused_row_does_not_cost_the_node_its_orders(temp_db, monkeypatch):
    """
    Si la base rechaza la fila, la consulta sigue: las órdenes del nodo valen
    más que la contabilidad. Y la caída no queda abierta para siempre: el
    próximo vistazo del reloj la cierra.
    """
    import autocann.web.diagnostics.relay_watch as relay_watch

    watch = RelayWatch(outage_after=60)
    watch.tick(_poll(LOST, up=1000), LOST + 90)

    def refuse(*args, **kwargs):
        raise RuntimeError("database is locked")

    real = relay_watch.record_back
    monkeypatch.setattr(relay_watch, "record_back", refuse)
    watch.on_poll(_poll(LOST, up=1000), _poll(LOST + 300, up=4))   # no levanta
    assert store.open_outage() == LOST

    monkeypatch.setattr(relay_watch, "record_back", real)
    watch.tick(_poll(LOST + 302, up=6), LOST + 304)
    assert _rows()[-1] == (LOST + 302, "back:poweron:302")
    assert store.open_outage() is None


def test_an_outage_open_since_before_the_window_is_still_read(temp_db):
    store.record_lost(LOST)
    events = store.outage_events(LOST + 90000)
    assert events == [{"timestamp": LOST, "value": "lost"}]


# ---------------------------------------------------------------------------
# Las dos puntas, de punta a punta
# ---------------------------------------------------------------------------


@pytest.fixture
def remote(monkeypatch):
    monkeypatch.setenv("AUTOCANN_RELAY_MODE", RELAY_MODE_REMOTE)
    monkeypatch.setenv("AUTOCANN_RELAY_NODE_NAME", NAME)


def _seed_old_poll(client, seconds_ago, up=5000):
    client.redis.store[RELAY_NODE_LAST_POLL_KEY] = json.dumps({
        "at": int(time.time()) - seconds_ago, "boot_reason": "poweron",
        "uptime_seconds": up, "boots": []})


def test_the_poll_that_ends_an_outage_writes_it_down(client, remote):
    client.application.extensions["relay_watch"] = RelayWatch()
    _seed_old_poll(client, 300)

    client.get("/api/outputs/desired?boot=poweron&up=3&rssi=-50&rc=0")

    (lost_at, lost), (back_at, back) = _rows()
    assert lost == "lost"
    assert back.startswith("back:poweron:")
    assert 295 <= back_at - lost_at <= 305


def test_a_test_app_without_the_watch_writes_no_outage(client, remote):
    _seed_old_poll(client, 300)
    client.get("/api/outputs/desired?boot=poweron&up=3")
    assert _rows() == []


def test_the_bell_hears_of_an_outage_nobody_looked_at(client, remote, temp_db):
    """
    Sin un solo request a /api/alerts: el hilo de fondo registra la alerta,
    y queda en `notifications` con la hora en que empezó.
    """
    from autocann.web import background

    temp_db.create_grow("Carpa", "early_veg")
    _seed_old_poll(client, 600)
    now = int(time.time())
    lost_at = now - 600

    background.watch_relays(client.application, RelayWatch(), now)
    background.record(client.application, now)

    conn = _open(row_factory=True)
    try:
        rows = [dict(r) for r in conn.execute(
            "SELECT type, severity, started_at, resolved_at FROM notifications")]
    finally:
        conn.close()
    down = [r for r in rows if r["type"] == "relay_node_down"]
    assert len(down) == 1
    assert down[0]["severity"] == "critical"
    assert abs(down[0]["started_at"] - lost_at) <= 2
    assert down[0]["resolved_at"] is None


def test_without_a_relay_node_the_clock_has_nothing_to_watch(client, monkeypatch):
    from autocann.web import background

    monkeypatch.setenv("AUTOCANN_RELAY_MODE", "gpio")
    _seed_old_poll(client, 600)
    background.watch_relays(client.application, RelayWatch(), int(time.time()))
    assert _rows() == []


# ---------------------------------------------------------------------------
# La bitácora
# ---------------------------------------------------------------------------


def test_the_logbook_tells_the_outage_in_words():
    from autocann.web.api.logbook import _logbook_entry

    def entry(value):
        return _logbook_entry({"source": "control", "timestamp": LOST,
                               "event_type": "relay_node", "value": value}, "Carpa", {})

    lost = entry("lost")
    back = entry(back_value("poweron", 16636))

    assert lost["text"] == "El nodo de relés dejó de contestar"
    assert back["text"] == "Volvió el nodo de relés, después de 4 h 37 min sin contacto"
    assert "arranque en frío" in back["detail"]
    assert lost["kind"] == back["kind"] == "sistema"
