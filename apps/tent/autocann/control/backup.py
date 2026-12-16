"""
The backup sensor: what `b` would have to read to stand in for `a`.

The backup only takes control when the primary has no fresh reading, and never
raw. This installation's `b` sits above the lamp, so it reads hotter and drier
than the air the plants are in; controlling on it as it is would dry the tent
out. What it can be trusted for is the *shape* of the air, once the difference
between the two is known. So while both answer, this learns that difference
(backup minus primary), and when the primary goes quiet the backup's reading
minus that difference stands in for it.

The difference moves with the photoperiod, the season and the lamp, so it is a
moving average rather than a constant: about fifteen minutes, weighted by time
so a burst of fast cycles does not count for more than a slow one. Each step
counts for thirty seconds at most, so the first pair after a long silence does
not overwrite everything learned before it.

Pure: no Redis, no clock. `update` takes the time it is given and the caller
persists `to_dict()`.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any, Dict, Optional, Tuple

Reading = Tuple[float, float]


@dataclass(frozen=True)
class BackupConfig:
    #: Time constant of the moving average, in seconds.
    window_seconds: float = 900.0
    #: Longest stretch of time a single pair is allowed to account for.
    max_step_seconds: float = 30.0
    #: Pairs further apart than this are a broken reading, not a difference.
    max_temperature_gap: float = 10.0
    max_humidity_gap: float = 30.0
    #: Pairs needed before the backup may control.
    ready_pairs: int = 100


class BackupOffset:
    """The learned backup-minus-primary difference."""

    def __init__(self, config: Optional[BackupConfig] = None) -> None:
        self.config = config or BackupConfig()
        self.temperature: Optional[float] = None
        self.humidity: Optional[float] = None
        self.pairs = 0
        self._last_at: Optional[float] = None

    @property
    def ready(self) -> bool:
        return self.temperature is not None and self.pairs >= self.config.ready_pairs

    def update(self, primary: Optional[Reading], backup: Optional[Reading], now: float) -> bool:
        """Learn from one pair. Returns True when the pair was used."""
        if primary is None or backup is None:
            return False
        gap_t = backup[0] - primary[0]
        gap_h = backup[1] - primary[1]
        if abs(gap_t) > self.config.max_temperature_gap or abs(gap_h) > self.config.max_humidity_gap:
            return False

        if self.temperature is None or self.humidity is None:
            self.temperature, self.humidity = gap_t, gap_h
        else:
            step = self.config.max_step_seconds if self._last_at is None else (
                min(max(now - self._last_at, 0.0), self.config.max_step_seconds))
            weight = 1.0 - math.exp(-step / self.config.window_seconds)
            self.temperature += weight * (gap_t - self.temperature)
            self.humidity += weight * (gap_h - self.humidity)
        self._last_at = now
        self.pairs += 1
        return True

    def correct(self, backup: Reading) -> Reading:
        """The backup's reading as the primary would have said it."""
        humidity = min(100.0, max(0.0, backup[1] - self.humidity))
        return backup[0] - self.temperature, humidity

    def to_dict(self) -> Dict[str, Any]:
        if self.temperature is None or self.humidity is None:
            return {}
        return {"temperature": self.temperature, "humidity": self.humidity, "pairs": self.pairs}

    def load(self, stored: Optional[Dict[str, Any]]) -> bool:
        """
        Adopt a persisted difference. Malformed data is ignored: a corrupt
        Redis value must not stop the control loop from starting.
        """
        if not stored:
            return False
        try:
            temperature = float(stored["temperature"])
            humidity = float(stored["humidity"])
            pairs = int(stored.get("pairs", 0))
        except (KeyError, TypeError, ValueError):
            return False
        if not (math.isfinite(temperature) and math.isfinite(humidity)):
            return False
        self.temperature, self.humidity, self.pairs = temperature, humidity, max(0, pairs)
        self._last_at = None
        return True
