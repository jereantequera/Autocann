"""
Una lectura vieja no es una lectura: ni se guarda ni se publica como si lo fuera.

Del 2026-11-26 16:35 al 2026-11-29 20:58 los dos DHT22 del nodo de sensores
estuvieron trabados. El lazo hizo bien lo que importa: miró la edad, pasó a
`stale_data` y dejó todo apagado. Pero el filtro de mediana seguía contestando
24.6 °C y 69.4 %, y eso se guardó cada cinco minutos durante tres días: 924
filas que nadie midió, un histórico sin huecos, y ningún `stale_data` en la
caja porque no faltaba ninguna fila.
"""

from __future__ import annotations

import json

import pytest

import autocann.runtime.loop as loop
from autocann.control.sampling import QUALITY_DEGRADED, QUALITY_OK, SampleAccumulator

STALE_AFTER = 120.0


class FakeSensors:
    def __init__(self, age):
        self.reading_age_seconds = age
        self.statuses = []

    def publish_status(self, indoor_ok, indoor_error=None):
        self.statuses.append((indoor_ok, indoor_error))


@pytest.fixture
def published(monkeypatch):
    out = {}
    monkeypatch.setattr(loop, "_set_redis", lambda key, value, **kw: out.__setitem__(key, json.loads(value)))
    return out


def _payload():
    return {"temperature": 24.6, "humidity": 69.4, "vpd": 0.94, "temperature_raw": 24.6,
            "humidity_raw": 69.4, "leaf_temperature": 22.6, "leaf_vpd": 0.7,
            "outside_temperature": 18.0, "timestamp": 1, "target_humidity": 66.8}


def test_a_fresh_reading_is_stored_and_published(published):
    acc, sensors = SampleAccumulator(), FakeSensors(age=2.0)
    loop.record_reading(sensors, acc, _payload(), stale_after=STALE_AFTER, control_action="idle")

    assert published["sensors"]["humidity"] == 69.4
    assert acc.build()["quality"] == QUALITY_OK
    assert sensors.statuses == [(True, None)]


def test_a_reading_a_few_seconds_late_is_still_a_reading(published):
    acc = SampleAccumulator()
    loop.record_reading(FakeSensors(age=30.0), acc, _payload(), stale_after=STALE_AFTER)
    assert acc.build()["quality"] == QUALITY_DEGRADED


def test_three_days_of_the_same_median_store_no_row(published):
    """La noche del 26/11: cien vueltas con la misma mediana no escriben nada."""
    acc, sensors = SampleAccumulator(), FakeSensors(age=273_635.0)
    for _ in range(100):
        loop.record_reading(sensors, acc, _payload(), stale_after=STALE_AFTER, control_action="idle")

    assert acc.build() is None


def test_the_heartbeat_goes_out_without_the_numbers(published):
    """
    La clave sigue saliendo, porque /api/health la lee como latido del lazo:
    sin ella diría «el lazo no está corriendo», que es mentira. Salen sin los
    números de la lectura; lo de afuera tiene su propio lector y se queda.
    """
    sensors = FakeSensors(age=273_635.0)
    loop.record_reading(sensors, SampleAccumulator(), _payload(), stale_after=STALE_AFTER)

    sent = published["sensors"]
    assert sent["timestamp"] == 1
    for field in loop.READING_FIELDS:
        assert sent[field] is None
    assert sent["outside_temperature"] == 18.0
    assert sent["target_humidity"] == 66.8
    assert sensors.statuses[0][0] is False
    assert "273635 s" in sensors.statuses[0][1]


def test_a_hole_longer_than_the_window_is_still_reported_when_it_ends(temp_db):
    """
    Con el lazo arreglado, los tres días quedan como un hueco. Pero empieza
    afuera de la ventana de 24 h, y sin la fila de antes el detector no lo ve.
    """
    import time

    from autocann.store.analytics import detect_anomalies
    from autocann.store.connection import _open

    grow = temp_db.create_grow("Carpa", "early_veg")
    now = int(time.time())
    stamps = [now - 3 * 86400 - 4 * 3600] + [now - 3600 + 300 * i for i in range(12)]
    conn = _open()
    conn.executemany(
        "INSERT INTO sensor_data (grow_id, timestamp, datetime, temperature, humidity, vpd) "
        "VALUES (?, ?, '', 24.6, 69.4, 0.9)", [(grow, ts) for ts in stamps])
    conn.commit()
    conn.close()

    report = detect_anomalies(hours=24, grow_id=grow)
    gaps = [w for w in report["warnings"] if w["type"] == "data_gap"]
    assert len(gaps) == 1
    assert gaps[0]["gap_minutes"] >= 3 * 24 * 60
    assert report["checked_period"]["samples_checked"] == 12
