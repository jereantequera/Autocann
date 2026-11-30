"""
The relay node's outages, read from the rows that record them.

On 2026-11-21 at 00:17:38 the relay node stopped polling, in the same second
the loop switched the extractor off, and it came back at 04:54:54 because
somebody cut its power. None of those 4 h 37 min was stored anywhere. The panel
said "Nadie conmuta los relés" to nobody, and the bell, which only learned
about an alert when somebody opened the page, never heard of it. Putting the
night back together meant reading 227,000 polls out of the access log.

So an outage is now written down as two `control_events` rows under
`relay_node` (`web/diagnostics/relay_watch.py` writes them):

    lost                    stamped when the node was last heard from
    back:<how>:<seconds>    stamped at its first poll after, saying how it
                            came back and how long the silence lasted

`<how>` answers what that night could not: whether the node got itself back
up, whether somebody had to power it, or whether it never fell at all and the
silence belonged to the WiFi or the Pi. A `back` row carries its own length,
so it reads whole even when its `lost` row is outside the window being read.

Pure: the encoding, the words, and the two alerts these rows raise.
"""

from __future__ import annotations

from datetime import datetime
from typing import Dict, List, Optional, Sequence, Tuple

from autocann.control.anomalies import status_of, when
from autocann.time import ARGENTINA_TZ

EVENT_TYPE = "relay_node"
LOST = "lost"

#: How a node came back when it did not restart: the silence was somebody
#: else's (the WiFi, the Pi, the backend being redeployed).
SAME = "same"

#: How a node came back when its firmware does not report an uptime, which is
#: every board flashed before 2026-11-11.
UNREPORTED = "unreported"

#: The firmware's REBOOT_AFTER_MS: five minutes without any contact and the
#: node restarts itself.
FIRMWARE_REBOOT_AFTER_SECONDS = 300

#: How long past that restart a node gets to boot, join the WiFi and poll
#: before the advice changes from "wait" to "go and cut its power". It joined
#: in 4 s on 2026-11-11 and in 4 s again on 2026-11-21; a minute is generous.
REBOOT_GRACE_SECONDS = 60

#: The node counts in `millis()` and the Pi in wall-clock time, so the two
#: disagree by a second or so. An uptime shorter than the silence by less than
#: this is drift, not a restart.
CLOCK_SLACK_SECONDS = 5

#: How each `<how>` reads, as the end of a sentence about the node coming back.
HOW_BACK = {
    "poweron": "Volvió con un arranque en frío: le cortaron la energía o volvió la luz",
    "brownout": "Volvió después de un brownout: se le cayó la alimentación",
    "sw": "Volvió solo, reiniciándose por falta de contacto",
    "task_wdt": "Volvió solo, reiniciado por su watchdog de tarea",
    "int_wdt": "Volvió solo, reiniciado por su watchdog de interrupción",
    "wdt": "Volvió solo, reiniciado por un watchdog",
    "panic": "Volvió solo, después de un panic del firmware",
    "ext": "Volvió con un reset externo (el botón EN o el USB)",
    "sdio": "Volvió con un reset por SDIO",
    "unknown": "Volvió reiniciado, por un motivo que no informó",
    SAME: "No se había reiniciado: el corte fue del WiFi o de la Pi",
    UNREPORTED: "No informó cómo volvió: tiene firmware anterior al 11/11",
}

#: What to do about an outage, by how it ended. Every alert ends with a next
#: step, and the step depends on whose the fault was.
NEXT_STEP = {
    "poweron": "Mirá en la bitácora qué se conmutó justo antes de que se fuera.",
    "brownout": "Separale la fuente de la de la placa de relés (HARDWARE.md).",
    "sw": "Si se repite, revisá el WiFi en la carpa.",
    SAME: "Mirá en Sistema si el lazo y el backend estuvieron arriba.",
    UNREPORTED: "Grabale el firmware nuevo para que cuente por qué se cae.",
}
DEFAULT_NEXT_STEP = "Si se repite, conectale el puerto serie para ver por qué se cuelga."


# ---------------------------------------------------------------------------
# The rows
# ---------------------------------------------------------------------------


def back_value(how: str, seconds: int) -> str:
    return f"back:{how}:{max(0, int(seconds))}"


def parse_back(value) -> Optional[Tuple[str, int]]:
    """`(how, seconds)` from a `back` row's value, or None for anything else."""
    parts = value.split(":") if isinstance(value, str) else []
    if len(parts) != 3 or parts[0] != "back" or parts[1] not in HOW_BACK:
        return None
    try:
        return parts[1], int(parts[2])
    except ValueError:
        return None


def _epoch(value) -> Optional[int]:
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def silence_ended(previous: Optional[Dict], current: Dict, after: int) -> bool:
    """Whether `current`, the poll just recorded, ends a silence longer than `after`."""
    before, now = _epoch((previous or {}).get("at")), _epoch(current.get("at"))
    return before is not None and now is not None and now - before > after


def is_silent(last_poll: Optional[Dict], now: int, after: int) -> bool:
    """Whether the node has said nothing for longer than `after` (never polled is not)."""
    at = _epoch((last_poll or {}).get("at"))
    return at is not None and now - at > after


def how_back(poll: Dict, lost_at: int) -> str:
    """
    How the node came back, from the first poll after an outage.

    It restarted during the silence if it has been up for less time than the
    silence lasted. That is sturdier than comparing boot reasons: the reason is
    the same `poweron` before and after a power cut, and only the uptime tells
    the cut happened.
    """
    uptime, at = _epoch(poll.get("uptime_seconds")), _epoch(poll.get("at"))
    if uptime is None or at is None:
        return UNREPORTED
    if uptime + CLOCK_SLACK_SECONDS >= at - lost_at:
        return SAME
    slug = poll.get("boot_reason")
    return slug if slug in HOW_BACK and slug not in (SAME, UNREPORTED) else "unknown"


# ---------------------------------------------------------------------------
# Words
# ---------------------------------------------------------------------------


def duration_words(seconds: int) -> str:
    """'45 s', '7 min', '4 h 37 min', '2 d 3 h'."""
    seconds = max(0, int(seconds))
    if seconds < 60:
        return f"{seconds} s"
    minutes = seconds // 60
    if minutes < 60:
        return f"{minutes} min"
    hours, minutes = divmod(minutes, 60)
    if hours < 48:
        return f"{hours} h {minutes} min" if minutes else f"{hours} h"
    days, hours = divmod(hours, 24)
    return f"{days} d {hours} h" if hours else f"{days} d"


def _clock(ts: int, tz) -> str:
    return datetime.fromtimestamp(ts, tz).strftime("%H:%M")


def _stamp(ts: int, tz) -> str:
    return datetime.fromtimestamp(ts, tz).strftime("%Y-%m-%d %H:%M:%S")


def down_message(lost_at: int, now: int, tz=ARGENTINA_TZ) -> str:
    """The words for an outage that is still going on."""
    silent = max(0, now - lost_at)
    what = (f"El nodo de relés no contesta desde las {_clock(lost_at, tz)} "
            f"(hace {duration_words(silent)}): nadie conmuta los relés.")
    if silent < FIRMWARE_REBOOT_AFTER_SECONDS + REBOOT_GRACE_SECONDS:
        return (f"{what} A los 5 minutos sin contacto se reinicia solo; si no "
                "vuelve, cortale la energía y volvé a enchufarlo.")
    return (f"{what} Ya pasaron los 5 minutos en los que se reinicia solo: hay "
            "que cortarle la energía y volver a enchufarlo.")


# ---------------------------------------------------------------------------
# The alerts
# ---------------------------------------------------------------------------


def outage_items(events: Sequence[Dict], now: int, *, since: int,
                 tz=ARGENTINA_TZ) -> List[Dict]:
    """
    The alerts that `relay_node` rows raise, as anomaly items.

    `events` are the rows (`timestamp`, `value`), oldest first: the ones since
    `since` plus, when one is open, the `lost` row that started it. At most two
    items, mirroring `stale_data` and `data_gap`: `relay_node_down` while an
    outage lasts, constant so it stays one alert for as long as it does, and
    `relay_node_gap` for the ones that ended inside the window, grouped.
    """
    ended = []
    lost_at = None
    for row in events:
        ts, value = _epoch(row.get("timestamp")), row.get("value")
        if ts is None:
            continue
        if value == LOST:
            lost_at = ts if lost_at is None else lost_at
            continue
        parsed = parse_back(value)
        if parsed is None:
            continue
        how, seconds = parsed
        lost_at = None
        if ts >= since:
            ended.append({"lost": ts - seconds, "back": ts, "how": how, "seconds": seconds})

    items: List[Dict] = []
    if lost_at is not None:
        items.append({
            "type": "relay_node_down",
            "severity": "critical",
            "message": down_message(lost_at, now, tz),
            "timestamp": _stamp(lost_at, tz),
            "first_at": lost_at,
            "last_at": lost_at,
            "silent_seconds": max(0, now - lost_at),
        })
    if ended:
        items.append(_gap_item(ended, tz))
    return items


def _gap_item(ended: List[Dict], tz) -> Dict:
    longest = max(ended, key=lambda o: o["seconds"])
    span = when(longest["lost"], longest["back"], tz)
    if len(ended) == 1:
        what = f"El nodo de relés estuvo {duration_words(longest['seconds'])} sin contacto, {span}"
    else:
        what = (f"{len(ended)} caídas del nodo de relés "
                f"{when(ended[0]['lost'], ended[-1]['back'], tz)} "
                f"(la más larga, {duration_words(longest['seconds'])}, {span})")
    step = NEXT_STEP.get(longest["how"], DEFAULT_NEXT_STEP)
    return {
        "type": "relay_node_gap",
        "severity": "warning",
        "message": f"{what}. {HOW_BACK[longest['how']]}. {step}",
        # The latest return: a new outage is a new occurrence, unread again.
        "timestamp": _stamp(ended[-1]["back"], tz),
        "count": len(ended),
        "first": _stamp(ended[0]["lost"], tz),
        "last": _stamp(ended[-1]["back"], tz),
        "first_at": ended[0]["lost"],
        "last_at": ended[-1]["back"],
        "longest_seconds": longest["seconds"],
        "how": longest["how"],
    }


def add_to_report(report: Dict, items: Sequence[Dict]) -> Dict:
    """`report` (a detector report) with `items` filed by severity and its status redone."""
    if not items or not isinstance(report, dict) or report.get("error"):
        return report
    out = dict(report)
    out["anomalies"] = list(report.get("anomalies") or []) + [
        i for i in items if i["severity"] == "critical"]
    out["warnings"] = list(report.get("warnings") or []) + [
        i for i in items if i["severity"] != "critical"]
    out["status"] = status_of(out["anomalies"], out["warnings"])
    return out
