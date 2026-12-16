"""
The backup sensor: `b` takes control, corrected, while `a` has no fresh reading.

`b` sits above the lamp, so it is never used raw: it stands in only once the
difference between the two has been learned, and with neither sensor the
failsafe trips as before.
"""

from __future__ import annotations

import json
from time import monotonic

import pytest

from autocann.cli.vpd import Sensors
from autocann.control.backup import BackupConfig, BackupOffset

A, B = "esp32_indoor:a", "esp32_indoor:b"


@pytest.fixture
def fake_redis(monkeypatch):
    import autocann.hardware.indoor as indoor
    import autocann.runtime.redis as runtime_redis
    from tests.conftest import FakeRedis

    fake = FakeRedis()
    monkeypatch.setattr(indoor, "redis_client", fake)
    monkeypatch.setattr(runtime_redis, "redis_client", fake)
    return fake


@pytest.fixture
def backed(monkeypatch, fake_redis):
    """Production's layout: `a` controls, `b` is an observer and the backup."""
    from autocann.config import IndoorSensors

    s = Sensors(use_esp32_indoor=True,
                indoor_sensors=IndoorSensors(primary="a", observers=("b",), backup="b"))
    s.backup_offset = BackupOffset(BackupConfig(ready_pairs=5))
    monkeypatch.setattr(s, "_read_dht22", lambda *a, **k: (None, None))
    return s


def _serve(sensors, monkeypatch, readings, ages=None):
    """Answer each key with its reading, and record its age as the real reader does."""
    ages = ages or {}

    def read(key, label):
        sensors._payload_ages.pop(key, None)
        reading = readings.get(key, (None, None))
        if None not in reading:
            sensors._payload_ages[key] = ages.get(key, 0.0)
        return reading

    monkeypatch.setattr(sensors, "_read_esp32_key", read)


def _learn(sensors, monkeypatch, pairs=5):
    for _ in range(pairs):
        _serve(sensors, monkeypatch, {A: (24.0, 60.0), B: (27.0, 52.0)})
        sensors.read()


# -- the difference ------------------------------------------------------------


def test_the_difference_is_learned_while_both_answer(backed, monkeypatch, fake_redis):
    _learn(backed, monkeypatch)

    offset = backed.backup_offset
    assert offset.pairs == 5 and offset.ready
    assert offset.temperature == pytest.approx(3.0)
    assert offset.humidity == pytest.approx(-8.0)
    assert backed.indoor_source == "esp32"
    # Persisted without a TTL, so a restart does not start from zero.
    assert json.loads(fake_redis.store["indoor_backup_offset"])["pairs"] >= 1
    assert fake_redis.ttls["indoor_backup_offset"] is None


def test_the_average_moves_by_time_and_each_step_is_capped():
    offset = BackupOffset(BackupConfig(window_seconds=900, max_step_seconds=30))
    offset.update((24.0, 60.0), (27.0, 52.0), now=0.0)
    # An hour of silence counts as 30 s, not as a whole window.
    offset.update((24.0, 60.0), (25.0, 52.0), now=3600.0)
    assert 2.9 < offset.temperature < 3.0


def test_pairs_too_far_apart_are_discarded():
    offset = BackupOffset()
    assert not offset.update((24.0, 60.0), (35.0, 60.0), now=0.0)
    assert not offset.update((24.0, 60.0), (24.0, 95.0), now=1.0)
    assert offset.pairs == 0 and offset.temperature is None


def test_the_corrected_humidity_stays_within_0_and_100():
    offset = BackupOffset()
    offset.update((24.0, 95.0), (27.0, 70.0), now=0.0)      # -25 %
    assert offset.correct((27.0, 90.0))[1] == 100.0


def test_a_corrupt_stored_difference_is_ignored(backed, fake_redis):
    fake_redis.store["indoor_backup_offset"] = "{not json"
    backed.load_backup_offset()
    assert backed.backup_offset.temperature is None


def test_the_stored_difference_is_loaded_at_startup(backed, fake_redis):
    fake_redis.store["indoor_backup_offset"] = json.dumps(
        {"temperature": 3.0, "humidity": -8.0, "pairs": 400})
    backed.load_backup_offset()
    assert backed.backup_offset.ready


# -- who controls --------------------------------------------------------------


def test_the_backup_controls_corrected_when_the_primary_drops(backed, monkeypatch, fake_redis):
    _learn(backed, monkeypatch)
    _serve(backed, monkeypatch, {B: (28.0, 50.0)}, ages={B: 20.0})

    assert backed._read_esp32_indoor_pair() == pytest.approx((25.0, 58.0))
    data = backed.read()
    assert data is not None
    assert backed.indoor_source == "esp32_backup"
    # Aged by the reading that was used: b's, not a's missing one.
    assert 19.0 < backed.reading_age_seconds < 21.0

    backed.publish_status(True)
    status = json.loads(fake_redis.store["sensor_status"])["backup"]
    assert status["sensor"] == "b" and status["active"] and status["ready"]
    assert status["offset"] == {"temperature": 3.0, "humidity": -8.0}


def test_the_primary_takes_control_back_when_it_returns(backed, monkeypatch):
    _learn(backed, monkeypatch)
    _serve(backed, monkeypatch, {B: (28.0, 50.0)})
    backed.read()
    assert backed.backup_active

    _serve(backed, monkeypatch, {A: (25.0, 58.0), B: (28.0, 50.0)})
    assert backed._read_esp32_indoor_pair() == (25.0, 58.0)
    backed.read()
    assert not backed.backup_active
    assert backed.indoor_source == "esp32"


def test_without_a_learned_difference_the_backup_is_not_used(backed, monkeypatch):
    _learn(backed, monkeypatch, pairs=2)          # not ready: 2 of 5
    _serve(backed, monkeypatch, {B: (28.0, 50.0)})

    assert backed._read_esp32_indoor_pair() == (None, None)
    assert not backed.backup_active


def test_with_both_down_the_failsafe_trips_as_before(monkeypatch, fake_redis):
    from autocann.config import IndoorSensors

    s = Sensors(use_esp32_indoor=True,
                indoor_sensors=IndoorSensors(primary="a", observers=("b",), backup="b"))
    s.backup_offset.load({"temperature": 3.0, "humidity": -8.0, "pairs": 400})
    monkeypatch.setattr(s, "_read_dht22", lambda *a, **k: (None, None))
    _serve(s, monkeypatch, {})

    assert s.read() is None
    assert s.reading_age_seconds == float("inf")
    assert not s.backup_active


def test_with_both_down_an_old_reading_keeps_aging(backed, monkeypatch):
    _learn(backed, monkeypatch)
    backed.last_reading_at = monotonic() - 500
    _serve(backed, monkeypatch, {})
    backed.read()
    assert backed.reading_age_seconds >= 500


# -- configuration -------------------------------------------------------------


def test_the_backup_must_differ_from_the_primary(monkeypatch):
    from autocann.config import indoor_sensors_from_env

    monkeypatch.setenv("AUTOCANN_INDOOR_PRIMARY", "a")
    monkeypatch.setenv("AUTOCANN_INDOOR_BACKUP", "a")
    with pytest.raises(ValueError, match="BACKUP"):
        indoor_sensors_from_env()


def test_the_backup_needs_a_primary(monkeypatch):
    from autocann.config import indoor_sensors_from_env

    monkeypatch.delenv("AUTOCANN_INDOOR_PRIMARY", raising=False)
    monkeypatch.setenv("AUTOCANN_INDOOR_BACKUP", "b")
    with pytest.raises(ValueError, match="PRIMARY"):
        indoor_sensors_from_env()


def test_the_simulator_does_not_inherit_the_backup(tmp_path):
    from autocann.sim.sandbox import build_child_env

    env = build_child_env(redis_db=15, db_path=tmp_path / "sim.db", port=39123,
                          scenario="normal", base={"AUTOCANN_INDOOR_BACKUP": "b", "PATH": "/usr/bin"})
    assert env.get("AUTOCANN_INDOOR_BACKUP") is None


# -- what the dashboard says ---------------------------------------------------


def test_the_dashboard_says_the_backup_is_in_control():
    from autocann.config import IndoorSensors
    from autocann.web.diagnostics import history_verdict, loop_verdict, overall_verdict
    from autocann.web.diagnostics.snapshot import indoor_entries
    from tests.conftest import FakeRedis

    now = 2_000_000
    fake = FakeRedis()
    fake.store[B] = json.dumps({"temperature": 28.0, "humidity": 50.0, "timestamp": now - 5})
    fake.store["sensor_status"] = json.dumps(
        {"backup": {"sensor": "b", "active": True, "ready": True}})
    entries = indoor_entries(fake, IndoorSensors(primary="a", observers=("b",), backup="b"), now)

    primary, backup = entries
    assert not primary["controls"] and backup["controls"] and backup["standing_in"]
    # Still broken, but the tent is held: a warning, not an error.
    assert primary["state"] == "missing" and primary["level"] == "warn"

    loop = loop_verdict({"timestamp": 1}, 3, None, 100, mode="active")
    verdict = overall_verdict(entries, loop, history_verdict(60, "running"), [])
    assert verdict["headline"] == "Sensor A no está posteando: controla Sensor B, corregido"
