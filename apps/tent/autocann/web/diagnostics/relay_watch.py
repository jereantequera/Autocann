"""
The relay node's outages, written down when they happen.

On 2026-11-21 at 00:17:38 the relay node went quiet. Within thirty seconds the
panel knew, and said "Nadie conmuta los relés" to a page nobody had open.
Nothing else noticed: the bell only computed its alerts when somebody loaded
the dashboard, and no row anywhere said that anything had happened. The node
came back at 04:54:54, when somebody walked to the tent and cut its power.

An outage has two ends, and each one is seen from a different place:

- **Its end** is seen by the poll that ends it (`on_poll`, called from
  `GET /api/outputs/desired`). Only there are both polls in hand, the last one
  before the silence and the first one after, and the first one says whether
  the node restarted while it was gone.
- **Its start** is not seen by anything, because an outage is precisely the
  absence of polls. Somebody has to look at the clock: `tick`, which the
  backend's background thread calls every few seconds (`web/background.py`).

Both write through one lock, since they run on different threads of the same
process. Whether an outage is open is kept in memory, read from the database
once: the poll path runs every two seconds and must not ask SQLite every time
whether anything happened.

What is written, and how it reads, is `control/relay_outages.py`. Nothing here
is ever fatal: a database that refuses the row costs the history one outage,
and must not cost the node its orders.
"""

from __future__ import annotations

import logging
import threading
from datetime import datetime
from typing import Dict, Optional

from autocann.config import RELAY_NODE_OUTAGE_SECONDS
from autocann.control.relay_outages import (
    duration_words,
    how_back,
    is_silent,
    silence_ended,
)
from autocann.store.relay_outages import open_outage, record_back, record_lost
from autocann.time import ARGENTINA_TZ

log = logging.getLogger(__name__)


def _clock(ts: int) -> str:
    return datetime.fromtimestamp(ts, ARGENTINA_TZ).strftime("%Y-%m-%d %H:%M:%S")


class RelayWatch:
    """Turns the relay node's polls, and their absence, into outage rows."""

    def __init__(self, *, outage_after: int = RELAY_NODE_OUTAGE_SECONDS):
        self.outage_after = outage_after
        self._lock = threading.Lock()
        self._loaded = False
        self._open_since: Optional[int] = None

    def _open(self) -> Optional[int]:
        if not self._loaded:
            self._open_since = open_outage()
            self._loaded = True
        return self._open_since

    def _lost(self, at: int) -> None:
        record_lost(at)
        self._open_since = at
        log.warning("Nodo de relés: sin contacto desde %s", _clock(at))

    def _back(self, poll: Dict, lost_at: int) -> None:
        how = how_back(poll, lost_at)
        seconds = poll["at"] - lost_at
        record_back(poll["at"], how, seconds)
        self._open_since = None
        log.warning("Nodo de relés: volvió a las %s, después de %s sin contacto (%s)",
                    _clock(poll["at"]), duration_words(seconds), how)

    def on_poll(self, previous: Optional[Dict], current: Dict) -> None:
        """
        A poll was just recorded. If it ends a silence, the outage is closed.

        If the silence was too short for `tick` to have seen it start (it looks
        every few seconds), or the backend was down while it began, its `lost`
        row is written here first, stamped with the last poll before it.
        """
        if not silence_ended(previous, current, self.outage_after):
            return
        try:
            with self._lock:
                lost_at = self._open()
                if lost_at is None:
                    self._lost(previous["at"])
                    lost_at = previous["at"]
                self._back(current, lost_at)
        except Exception:
            log.exception("Nodo de relés: no se pudo anotar la vuelta")

    def tick(self, last_poll: Optional[Dict], now: int) -> None:
        """
        Look at the clock. A silence longer than `outage_after` opens an outage.

        Also closes one that polls have already ended without `on_poll`
        managing to write it down (the database refused the row): left open,
        the bell would go on saying the node is gone while it is switching.
        """
        try:
            with self._lock:
                lost_at = self._open()
                if is_silent(last_poll, now, self.outage_after):
                    if lost_at is None:
                        self._lost(last_poll["at"])
                elif lost_at is not None and last_poll and \
                        isinstance(last_poll.get("at"), int) and last_poll["at"] > lost_at:
                    self._back(last_poll, lost_at)
        except Exception:
            log.exception("Nodo de relés: no se pudo revisar si está en contacto")
