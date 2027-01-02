"""
The next waterings, worked out ahead, and when the weather says to move one.

Pure: no database, no clock. The route hands in the schedule, the grow, the
feed chart, the waterings already logged and the samples, and gets back what
the phone view shows.

**The advice is a note, not an alert.** It is read where the plan is read and
never goes anywhere else. It is also deliberately rare: it compares how hard
the air has been drying the pots since the last watering against how hard it
usually does, and only speaks when the difference is large. The measure is the
time integral of the air VPD (kPa·h), the same quantity that drives how fast
a substrate loses water; it knows nothing of the pot itself, which is why the
text always ends in "tocá el sustrato".
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Dict, Iterable, List, Optional, Sequence

from autocann.control.feeding import (
    effective_week,
    plan_for_week,
    scale_to_volume,
    water_only_reason,
    weeks_in_stage,
)

#: Monday is 0, as in `date.weekday()`.
WEEKDAY_NAMES = ("lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo")

#: The hour a watering happens when the schedule does not say. Only used to
#: project how much the air will have dried the pots by then.
DEFAULT_HOUR = 21

#: How far ahead the plan looks, in waterings.
DEFAULT_COUNT = 4

#: A gap between two samples longer than this is an outage, not drying time.
MAX_SAMPLE_GAP_S = 15 * 60

#: How much drier (or wetter) than usual before anything is said. Both are far
#: enough from 1 that ordinary week-to-week variation stays silent.
EARLIER_RATIO = 1.35
SKIP_RATIO = 0.65

#: Days of history the "usual" drying rate is taken from, and the minimum of
#: them that has to be there before the advice speaks at all.
BASELINE_DAYS = 14
MIN_BASELINE_DAYS = 3


def clean_schedule(raw) -> Optional[Dict]:
    """A stored or posted schedule, validated, or None when it is not usable."""
    if not isinstance(raw, dict):
        return None
    days = raw.get("weekdays")
    if not isinstance(days, list):
        return None
    weekdays = sorted({int(d) for d in days if isinstance(d, (int, float)) and 0 <= int(d) <= 6})
    if not weekdays:
        return None
    try:
        litres = float(raw.get("litres"))
    except (TypeError, ValueError):
        return None
    if not 0 < litres <= 200:
        return None
    hour = raw.get("hour", DEFAULT_HOUR)
    if not isinstance(hour, (int, float)) or not 0 <= int(hour) <= 23:
        return None
    return {"weekdays": weekdays, "litres": round(litres, 1), "hour": int(hour)}


def next_dates(weekdays: Sequence[int], today: date, count: int = DEFAULT_COUNT) -> List[date]:
    """The next `count` watering days, today included when it is one."""
    days = set(weekdays)
    if not days:
        return []
    out: List[date] = []
    d = today
    while len(out) < count:
        if d.weekday() in days:
            out.append(d)
        d += timedelta(days=1)
    return out


def previous_date(weekdays: Sequence[int], today: date) -> Optional[date]:
    """The last watering day strictly before today."""
    days = set(weekdays)
    if not days:
        return None
    d = today - timedelta(days=1)
    for _ in range(7):
        if d.weekday() in days:
            return d
        d -= timedelta(days=1)
    return None


def describe_schedule(schedule: Dict) -> str:
    names = [WEEKDAY_NAMES[d] for d in schedule["weekdays"]]
    joined = names[0] if len(names) == 1 else ", ".join(names[:-1]) + " y " + names[-1]
    litres = f"{schedule['litres']:g}".replace(".", ",")
    return f"{joined[0].upper()}{joined[1:]} a las {schedule['hour']}, {litres} L"


def project_watering(day: date, today: date, grow: Optional[Dict], feed_plan: Sequence[Dict],
                     expected: Dict[str, int], litres: float) -> Dict:
    """
    One watering on `day`: the stage and week it falls in and what goes in it.

    The stage is the one the grow is in now. Stages change by hand, so a date
    past the stage's expected length stays in its last week rather than
    guessing a stage change nobody has made.
    """
    stage = grow.get("stage") if grow else None
    day_in_stage = (grow.get("day_in_stage") or 0) + (day - today).days if grow else 0
    week = effective_week(stage, day_in_stage, expected) if stage else 0
    due = plan_for_week(feed_plan, stage, week) if stage else []
    return {
        "date": day.isoformat(),
        "weekday": WEEKDAY_NAMES[day.weekday()],
        "stage": stage,
        "week": week,
        "weeks_in_stage": weeks_in_stage(stage, expected) if stage else 0,
        "litres": litres,
        "items": scale_to_volume(due, litres),
        "water_only": water_only_reason(stage, week, due) if stage else None,
    }


def plan(schedule: Dict, today: date, grow: Optional[Dict], feed_plan: Sequence[Dict],
         expected: Dict[str, int], logged_dates: Iterable[str],
         count: int = DEFAULT_COUNT) -> List[Dict]:
    """
    The waterings to show, each with a status.

    `due` is today's, not yet logged. `done` is today's, already logged.
    `missed` is the last watering day before today when nothing was logged on
    or after it: either it was skipped or it was done and not written down,
    and the view asks which. `upcoming` is everything after today.
    """
    logged = set(logged_dates)
    latest_logged = max(logged) if logged else None
    entries: List[Dict] = []

    previous = previous_date(schedule["weekdays"], today)
    if previous and grow and (latest_logged is None or latest_logged < previous.isoformat()):
        # Only while it is still the most recent watering day: once the next
        # one is today, today's card is the one that matters.
        entry = project_watering(previous, today, grow, feed_plan, expected, schedule["litres"])
        entry["status"] = "missed"
        entries.append(entry)

    for day in next_dates(schedule["weekdays"], today, count):
        entry = project_watering(day, today, grow, feed_plan, expected, schedule["litres"])
        if day == today:
            entry["status"] = "done" if today.isoformat() in logged else "due"
        else:
            entry["status"] = "upcoming"
        entries.append(entry)
    return entries


def vpd_hours(samples: Sequence[Dict], start: int, end: int) -> tuple[float, float]:
    """
    ∫ VPD dt between two instants, in kPa·h, and the hours actually covered.

    Each sample counts until the next one, up to MAX_SAMPLE_GAP_S: an outage is
    not drying time nobody measured, it is simply missing.
    """
    total = 0.0
    covered = 0.0
    rows = [s for s in samples if s.get("vpd") is not None and start <= s["timestamp"] < end]
    rows.sort(key=lambda s: s["timestamp"])
    for i, row in enumerate(rows):
        nxt = rows[i + 1]["timestamp"] if i + 1 < len(rows) else end
        dt = min(max(0, nxt - row["timestamp"]), MAX_SAMPLE_GAP_S) / 3600
        total += max(0.0, float(row["vpd"])) * dt
        covered += dt
    return total, covered


def _kpa(value: float) -> str:
    return f"{value:.2f}".replace(".", ",")


def advice(samples: Sequence[Dict], last_watering: Optional[Dict], entries: Sequence[Dict],
           now_ts: int, today: date, day_start_ts) -> Optional[Dict]:
    """
    A quiet note when the next watering looks early or late, or None.

    `last_watering` is the latest logged one (`date`, `timestamp`).
    `day_start_ts(d)` turns a date into the epoch of the schedule's watering
    hour that day, so the projection reaches the time the watering would
    actually happen.
    """
    if not last_watering:
        return None
    upcoming = [e for e in entries if e["status"] in ("due", "upcoming")]
    if not upcoming:
        return None
    nxt = upcoming[0]
    next_day = date.fromisoformat(nxt["date"])

    base_total, base_hours = vpd_hours(samples, now_ts - BASELINE_DAYS * 86400, now_ts)
    if base_hours < MIN_BASELINE_DAYS * 24:
        return None
    usual_rate = base_total / base_hours  # kPa per hour of measured air

    # A watering logged the next morning for the night before still dried from
    # the night before: take the earlier of when it was written down and the
    # watering hour of the day it was logged for.
    since = min(int(last_watering["timestamp"]),
                day_start_ts(date.fromisoformat(last_watering["date"])))
    dried, dried_hours = vpd_hours(samples, since, now_ts)
    if dried_hours < 12:
        return None
    recent_total, recent_hours = vpd_hours(samples, now_ts - 86400, now_ts)
    recent_rate = recent_total / recent_hours if recent_hours else usual_rate

    until = max(0, day_start_ts(next_day) - now_ts) / 3600
    projected = dried + recent_rate * until
    interval_hours = (day_start_ts(next_day) - since) / 3600
    if interval_hours <= 0:
        return None
    usual = usual_rate * interval_hours
    ratio = projected / usual if usual > 0 else 1.0

    last_day = date.fromisoformat(last_watering["date"])
    last_name = "hoy" if last_day == today else f"el {WEEKDAY_NAMES[last_day.weekday()]}"
    since_rate = dried / dried_hours

    if ratio >= EARLIER_RATIO and next_day > today:
        return {
            "kind": "earlier",
            "date": nxt["date"],
            "ratio": round(ratio, 2),
            "text": (
                f"Desde el riego de {last_name} el aire secó más que de costumbre "
                f"(VPD medio {_kpa(since_rate)} contra {_kpa(usual_rate)} kPa). Para el "
                f"{nxt['weekday']} la maceta va a haber perdido como un "
                f"{round((ratio - 1) * 100)} % más de agua que un intervalo normal: "
                f"quizás convenga regar antes. Tocá el sustrato y decidí."
            ),
        }
    if ratio <= SKIP_RATIO and next_day == today and nxt["status"] == "due":
        return {
            "kind": "later",
            "date": nxt["date"],
            "ratio": round(ratio, 2),
            "text": (
                f"Desde el riego de {last_name} el aire estuvo muy húmedo "
                f"(VPD medio {_kpa(since_rate)} contra {_kpa(usual_rate)} kPa): el sustrato "
                f"probablemente siga húmedo. Si al tocarlo está húmedo, pasá el riego "
                f"a mañana o salteálo."
            ),
        }
    return None
