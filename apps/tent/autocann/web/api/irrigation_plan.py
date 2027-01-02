"""
The watering schedule and the waterings it projects.

GET/PUT /api/irrigation-schedule holds which weekdays are watering days and
how many litres go in each. GET /api/irrigation-plan turns that into the next
waterings, each with its doses already scaled, plus a quiet note when the
weather since the last watering says to move the next one.
"""

from __future__ import annotations

from datetime import date, datetime, time

from flask import Blueprint, jsonify, request

from autocann.control.irrigation_plan import (
    BASELINE_DAYS,
    DEFAULT_COUNT,
    advice,
    clean_schedule,
    describe_schedule,
    plan,
)
from autocann.db import (
    ALL_GROWS,
    get_active_grow,
    get_feed_plan,
    get_irrigations,
    get_sensor_data_range,
    get_setting,
    set_setting,
)
from autocann.store.grow_stages import expected_days_by_stage, stage_table
from autocann.time import ARGENTINA_TZ
from autocann.web.errors import error_response

bp = Blueprint("irrigation_plan", __name__)

SCHEDULE_KEY = "irrigation_schedule"

def _watering_time(hour: int):
    """A function from a date to the epoch of that day's watering hour."""
    def at(day: date) -> int:
        # pytz zones go through localize(): handing one to combine() as tzinfo
        # picks the zone's first historical offset (LMT), minutes off.
        return int(ARGENTINA_TZ.localize(datetime.combine(day, time(hour))).timestamp())
    return at


@bp.route("/api/irrigation-schedule", methods=["GET"])
def get_schedule():
    schedule = clean_schedule(get_setting(SCHEDULE_KEY))
    return jsonify({"schedule": schedule,
                    "label": describe_schedule(schedule) if schedule else None})


@bp.route("/api/irrigation-schedule", methods=["PUT"])
def put_schedule():
    schedule = clean_schedule(request.get_json(silent=True))
    if not schedule:
        return error_response(
            "Se espera {'weekdays': [0-6, ...], 'litres': >0, 'hour': 0-23} (0 es lunes)",
            "invalid_schedule", 400)
    if not set_setting(SCHEDULE_KEY, schedule):
        return error_response("No se pudo guardar", "save_failed", 500)
    return jsonify({"schedule": schedule, "label": describe_schedule(schedule)})


@bp.route("/api/irrigation-plan", methods=["GET"])
def get_plan():
    schedule = clean_schedule(get_setting(SCHEDULE_KEY))
    if not schedule:
        return jsonify({"schedule": None, "entries": [], "advice": None})

    grow = get_active_grow()
    if not grow:
        return error_response("No active grow found", "no_active_grow", 404)

    now = datetime.now(ARGENTINA_TZ)
    today = now.date()
    count = min(max(request.args.get("count", default=DEFAULT_COUNT, type=int), 1), 12)
    expected = expected_days_by_stage(stage_table(grow["id"]))
    logged = get_irrigations(grow["id"], limit=50)

    entries = plan(schedule, today, grow, get_feed_plan(), expected,
                   [i["date"] for i in logged], count=count)

    now_ts = int(now.timestamp())
    samples = get_sensor_data_range(now_ts - BASELINE_DAYS * 86400, now_ts, grow_id=ALL_GROWS)
    note = advice(samples, logged[0] if logged else None, entries, now_ts, today,
                  _watering_time(schedule["hour"]))

    return jsonify({
        "schedule": schedule,
        "label": describe_schedule(schedule),
        "entries": entries,
        "advice": note,
    })
