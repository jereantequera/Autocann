"""
Indoor reading: the ESP32 over Redis (plus its witness for drift) or a local DHT22.
"""

from __future__ import annotations

import json
from time import monotonic
from typing import Optional, Tuple

from autocann.config import INDOOR_SENSOR_MAX_AGE_SECONDS
from autocann.control.plausible import plausible_reading
from autocann.control.reading_age import parse_esp32_sample
from autocann.hardware.dht import DHT22_INDOOR_PIN
from autocann.runtime.clock import _now_local
from autocann.runtime.redis import _set_redis, redis_client

#: ESP32 data older than this is ignored. Defined in `autocann.config` because
#: the dashboard marks a reading stale with the same number, and a dashboard
#: calling a reading fresh that the loop is refusing to act on is worse than
#: either answer on its own.
ESP32_MAX_AGE_SECONDS = INDOOR_SENSOR_MAX_AGE_SECONDS


#: Redis key holding the learned drift baseline. Written without a TTL on
#: purpose: a sensor drifts over weeks, so a baseline that expired with the
#: other dashboard keys would be re-learned from the drifted sensor and the
#: detector would never fire.
DRIFT_BASELINE_KEY = "indoor_drift_baseline"

#: Redis key holding the learned backup-minus-primary difference. No TTL for the
#: same reason as the drift baseline: after a restart the backup has to be able
#: to stand in straight away, not after another hundred pairs.
BACKUP_OFFSET_KEY = "indoor_backup_offset"

#: How often the learned difference is written back. It moves slowly, and a
#: write every cycle would be a Redis round trip every three seconds for nothing.
BACKUP_SAVE_EVERY_SECONDS = 300.0


class IndoorReader:
    """The indoor reading: the ESP32 posted to Redis (with its optional
    witness and drift check), or a local DHT22. Methods only: the state they use
    is created by `Sensors.__init__`."""

    def init_indoor_dht22(self) -> None:
        """
        (Re)initialise the local indoor DHT22, when there is one.

        Split from the outdoor sensor deliberately. The control loop calls this
        from its failsafe branch, while the outdoor object belongs to the reader
        thread; re-creating both from here would have two threads closing and
        replacing the same device under each other.
        """
        if self.use_esp32_indoor:
            return
        self._init_dht22("_dht_in", DHT22_INDOOR_PIN, "indoor")

    # -- ESP32 over Redis --------------------------------------------------

    def _read_esp32_key(self, key: str, label: str) -> Tuple[Optional[float], Optional[float]]:
        self._payload_ages.pop(key, None)
        try:
            raw = redis_client.get(key)
            if raw is None:
                return None, None
            sample = parse_esp32_sample(raw, _now_local().timestamp())
            if sample.age > ESP32_MAX_AGE_SECONDS:
                self._warn_throttled(
                    f"esp32_stale_{key}",
                    f"⚠️ ESP32 {label} data is stale: '{key}' is {sample.age}s old "
                    f"(max {ESP32_MAX_AGE_SECONDS}s). A key nobody writes any more "
                    f"looks exactly like a dead sensor, so the key is named here.",
                )
                return None, None

            # An impossible value is a failed read: the median filter keeps the last good one.
            if None in (sample.temperature, sample.humidity) or not plausible_reading(sample.temperature, sample.humidity):
                return None, None
            self._payload_ages[key] = sample.data_age
            return float(sample.temperature), float(sample.humidity)
        except Exception as e:
            print(f"⚠️ Error reading ESP32 {label} data: {e}")
            return None, None

    def _read_esp32_indoor(self) -> Tuple[Optional[float], Optional[float]]:
        """The reading the control decision is made on."""
        return self._read_esp32_key(self.indoor_sensors.primary_key, "indoor")

    def _read_witness(self) -> Tuple[Optional[float], Optional[float]]:
        """
        The cross-check reading. Never used for control.

        A failure here is not a control failure: it must not touch
        `last_reading_at`, or a dead witness would hold the failsafe open on a
        sensor the loop does not even act on.
        """
        key = self.indoor_sensors.witness_key
        if key is None:
            return None, None
        return self._read_esp32_key(key, "witness")

    def _read_backup(self) -> Tuple[Optional[float], Optional[float]]:
        """The stand-in reading, raw. Only ever used corrected, and only while
        the primary has nothing fresh."""
        key = self.indoor_sensors.backup_key
        if key is None:
            return None, None
        return self._read_esp32_key(key, "backup")

    # -- backup ------------------------------------------------------------

    def load_backup_offset(self) -> None:
        """Adopt the persisted difference, if there is one."""
        if self.indoor_sensors.backup_key is None:
            return
        try:
            raw = redis_client.get(BACKUP_OFFSET_KEY)
            stored = json.loads(raw) if raw else None
        except Exception as e:
            print(f"⚠️ Could not read the backup offset: {e}")
            return
        if self.backup_offset.load(stored):
            offset = self.backup_offset
            print(f"🛟 Backup offset: {offset.temperature:+.2f}°C, {offset.humidity:+.2f}% "
                  f"({self.indoor_sensors.backup} - {self.indoor_sensors.primary}, "
                  f"{offset.pairs} pares)")

    def _learn_backup(self, primary, backup) -> None:
        """Learn the difference from a fresh pair and persist it now and then."""
        now = monotonic()
        if not self.backup_offset.update(None if None in primary else primary,
                                         None if None in backup else backup, now):
            return
        if self._backup_saved_at is None or now - self._backup_saved_at >= BACKUP_SAVE_EVERY_SECONDS:
            # No TTL: see BACKUP_OFFSET_KEY.
            _set_redis(BACKUP_OFFSET_KEY, json.dumps(self.backup_offset.to_dict()), ttl=None)
            self._backup_saved_at = now

    def _use_backup(self, active: bool) -> None:
        """Record who controls, and say so once when it changes."""
        if active != self.backup_active:
            if active:
                offset = self.backup_offset
                print(f"🛟 Sin lectura de {self.indoor_sensors.primary}: controla "
                      f"{self.indoor_sensors.backup} corregido ({-offset.temperature:+.2f}°C, "
                      f"{-offset.humidity:+.2f}%)")
            else:
                print(f"✅ {self.indoor_sensors.primary} volvió: retoma el control")
        self.backup_active = active

    # -- drift -------------------------------------------------------------

    def load_drift_baseline(self) -> None:
        """Adopt the persisted baseline, if there is one."""
        try:
            raw = redis_client.get(DRIFT_BASELINE_KEY)
            stored = json.loads(raw) if raw else None
        except Exception as e:
            # Redis down, or a corrupt value. Neither is a reason to refuse to
            # start: the monitor simply learns a new baseline.
            print(f"⚠️ Could not read the drift baseline: {e}")
            return
        if self.drift.load(stored):
            baseline = self.drift.baseline
            print(f"📐 Drift baseline: {baseline.temperature:+.2f}°C, "
                  f"{baseline.humidity:+.2f}% (witness - primary)")

    def _record_drift(self, primary, witness) -> None:
        """Feed the monitor, persist a newly learned baseline, warn on faults."""
        had_baseline = self.drift.baseline is not None
        report = self.drift.update(primary=None if None in primary else primary,
                                   witness=None if None in witness else witness)
        self.drift_report = report

        if not had_baseline and self.drift.baseline is not None:
            # No TTL: see DRIFT_BASELINE_KEY.
            _set_redis(DRIFT_BASELINE_KEY, json.dumps(self.drift.to_dict()), ttl=None)
            baseline = self.drift.baseline
            print(f"📐 Drift baseline learned: {baseline.temperature:+.2f}°C, "
                  f"{baseline.humidity:+.2f}% (witness - primary)")

        for message in report.messages:
            self._warn_throttled(f"drift_{message[:32]}", f"⚠️ {message}")

    def _read_esp32_indoor_pair(self) -> Tuple[Optional[float], Optional[float]]:
        """
        Read the primary and, when configured, the witness and the backup.

        Returns the primary; the witness only feeds the drift monitor.

        The monitor runs even without a witness. Divergence needs the pair, but
        the stuck and railed checks only need the primary's own history, and a
        primary pinned at 100 % is exactly what an installation with a single
        sensor most needs to hear about.

        When the primary has no fresh reading and the backup has learned its
        difference to it, the backup's reading minus that difference is returned
        instead. `_reading_key` says whose reading it was, so its age is the one
        the failsafe measures. With neither, the primary's empty reading goes
        back and the failsafe trips as it always has.
        """
        primary = self._read_esp32_indoor()
        witness = self._read_witness()  # (None, None) when there is no witness
        self._record_drift(primary, witness)
        backup = self._read_backup()
        self._learn_backup(primary, backup)

        self._reading_key = self.indoor_sensors.primary_key
        if None not in primary:
            self._use_backup(False)
            return primary
        if None not in backup and self.backup_offset.ready:
            self._reading_key = self.indoor_sensors.backup_key
            self._use_backup(True)
            return self.backup_offset.correct(backup)
        self._use_backup(False)
        return primary
