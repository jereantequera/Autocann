"""
The backend's background thread: what has to happen while nobody is looking.

Everything else in the backend answers a request, and that was the gap on
2026-11-21. The relay node went quiet at 00:17:38 and came back at 04:54:54;
in between, nothing asked the backend anything that would have written it
down, because the only things that compute alerts and outages were requests
from a dashboard nobody had open.

Two jobs, on one thread:

- every `TICK_SECONDS`, the relay watch looks at the clock: a silence that is
  still going on cannot be seen from the poll endpoint, because it is the
  absence of polls (`diagnostics/relay_watch.py`);
- every `ALERTS_SECONDS`, the alerts are computed and recorded exactly as
  `GET /api/alerts` does it (`api/alerts.record_alerts`), so `notifications`
  holds an alert from when it happened and not from when somebody looked.

Started by `cli/backend.py` and nowhere else: a test app, or the simulator's,
runs without it unless it asks.
"""

from __future__ import annotations

import logging
import threading
import time
from typing import Optional

from autocann.config import RELAY_MODE_REMOTE, relay_mode_from_env
from autocann.web.api.alerts import record_alerts
from autocann.web.diagnostics.relay_node import read_poll
from autocann.web.diagnostics.relay_watch import RelayWatch

log = logging.getLogger(__name__)

#: How often the relay watch looks at the clock. Small against the 60 s that
#: make an outage, so the `lost` row is written within seconds of it counting.
TICK_SECONDS = 5

#: How often the alerts are recorded. The dashboard refreshes them about as
#: often; more would only add writes.
ALERTS_SECONDS = 60


def watch_relays(app, watch: RelayWatch, now: int) -> None:
    """One look at the relay node's clock, when there is a relay node."""
    with app.app_context():
        try:
            remote = relay_mode_from_env() == RELAY_MODE_REMOTE
        except ValueError:
            return  # a misconfigured AUTOCANN_RELAY_MODE says so elsewhere
        if remote:
            watch.tick(read_poll(app.extensions["redis"]), now)


def record(app, now: int) -> None:
    """One recording of the alerts, as the bell would see them."""
    with app.app_context():
        try:
            record_alerts(now)
        except Exception:
            log.exception("No se pudieron registrar las alertas")


def _run(app, watch: RelayWatch, stop: threading.Event) -> None:
    last_alerts: Optional[float] = None
    while not stop.is_set():
        started = time.monotonic()
        now = int(time.time())
        try:
            watch_relays(app, watch, now)
            if last_alerts is None or started - last_alerts >= ALERTS_SECONDS:
                last_alerts = started
                record(app, now)
        except Exception:
            # A thread that dies takes both jobs with it, silently: the one
            # failure this module exists to stop.
            log.exception("El hilo de fondo del backend falló una vuelta")
        stop.wait(max(0.0, TICK_SECONDS - (time.monotonic() - started)))


def start(app) -> threading.Event:
    """Give `app` its relay watch and start the thread. Set the returned event to stop it."""
    watch = RelayWatch()
    app.extensions["relay_watch"] = watch
    stop = threading.Event()
    threading.Thread(target=_run, args=(app, watch, stop),
                     name="autocann-background", daemon=True).start()
    return stop
