"""The projected waterings and the quiet note about moving the next one."""

from __future__ import annotations

from datetime import date, datetime, time, timedelta

from autocann.control.irrigation_plan import (
    advice,
    clean_schedule,
    describe_schedule,
    next_dates,
    plan,
    previous_date,
    vpd_hours,
)

TUE_FRI = {"weekdays": [1, 4], "litres": 10.0, "hour": 23}
# Tuesday 5 January 2027.
TUESDAY = date(2027, 1, 5)
FEED = [
    {"id": 1, "name": "Grow", "unit": "ml/L",
     "doses": {"flowering": {"1": 4, "2": 4, "3": 3}}},
]
EXPECTED = {"flowering": 56}
GROW = {"id": 3, "stage": "flowering", "day_in_stage": 6}


def _day_start(d: date) -> int:
    """The watering hour, 23:00, as the route builds it from the schedule."""
    return int(datetime.combine(d, time(23)).timestamp())


# ---------------------------------------------------------------------------
# Schedule
# ---------------------------------------------------------------------------

def test_a_schedule_is_validated_and_described():
    assert clean_schedule({"weekdays": [4, 1, 1, 9], "litres": "10", "hour": 23}) == TUE_FRI
    assert clean_schedule({"weekdays": [1], "litres": 10})["hour"] == 21  # stored before the hour existed
    assert clean_schedule({"weekdays": [1], "litres": 10, "hour": 24}) is None
    assert clean_schedule({"weekdays": [], "litres": 10}) is None
    assert clean_schedule({"weekdays": [1], "litres": 0}) is None
    assert clean_schedule(None) is None
    assert describe_schedule(TUE_FRI) == "Martes y viernes a las 23, 10 L"
    assert describe_schedule({"weekdays": [0, 2, 4], "litres": 2.5, "hour": 8}) == \
        "Lunes, miércoles y viernes a las 8, 2,5 L"


def test_the_next_dates_include_today_when_it_is_a_watering_day():
    assert next_dates([1, 4], TUESDAY, 3) == [TUESDAY, date(2027, 1, 8), date(2027, 1, 12)]
    assert next_dates([1, 4], TUESDAY + timedelta(days=1), 2) == [date(2027, 1, 8), date(2027, 1, 12)]
    assert previous_date([1, 4], TUESDAY) == date(2027, 1, 1)


# ---------------------------------------------------------------------------
# Projection
# ---------------------------------------------------------------------------

def _plan(**kw):
    def _feed_plan_fixture():
        return FEED
    args = dict(schedule=TUE_FRI, today=TUESDAY, grow=GROW, feed_plan=_feed_plan_fixture(),
                expected=EXPECTED, logged_dates=["2027-01-01"])
    args.update(kw)
    return plan(**args)


def test_todays_watering_is_due_with_its_doses_scaled_to_the_litres():
    entries = _plan()
    assert [e["status"] for e in entries] == ["due", "upcoming", "upcoming", "upcoming"]
    today = entries[0]
    assert today["date"] == "2027-01-05" and today["weekday"] == "martes"
    assert today["litres"] == 10.0
    assert today["week"] == 1
    assert today["items"][0]["total"] == 40.0


def test_a_later_watering_falls_in_a_later_week_of_the_chart():
    entries = _plan(count=4)
    # Day 6 of flowering today; Tuesday 12 is day 13, week 2; Friday 15 is day 16, week 3.
    weeks = {e["date"]: e["week"] for e in entries}
    assert weeks["2027-01-12"] == 2
    assert weeks["2027-01-15"] == 3
    assert [i["total"] for i in entries[-1]["items"]] == [30.0]


def test_a_logged_watering_marks_today_done():
    entries = _plan(logged_dates=["2027-01-01", "2027-01-05"])
    assert entries[0]["status"] == "done"


def test_a_watering_day_with_nothing_logged_is_asked_about():
    # Friday the 1st had nothing logged after it.
    entries = _plan(logged_dates=["2026-12-29"])
    assert entries[0]["status"] == "missed"
    assert entries[0]["date"] == "2027-01-01"
    assert entries[1]["status"] == "due"


def test_with_no_watering_ever_logged_the_last_day_is_still_asked_about():
    assert _plan(logged_dates=[])[0]["status"] == "missed"


# ---------------------------------------------------------------------------
# The advice
# ---------------------------------------------------------------------------

def _samples(start: int, end: int, vpd_of):
    """A sample every 5 minutes, with the VPD `vpd_of(timestamp)` says."""
    return [{"timestamp": t, "vpd": vpd_of(t)} for t in range(start, end, 300)]


def test_vpd_hours_integrates_and_skips_outages():
    samples = _samples(0, 3600, lambda t: 1.0) + _samples(7200 + 3600, 7200 + 7200, lambda t: 1.0)
    total, hours = vpd_hours(samples, 0, 7200 + 7200)
    # Each block is an hour of 5-minute samples. The first block's last sample
    # reaches across the 2 h outage but only counts 15 min of it, not 5: 55 min
    # + 15 min + 60 min = 2 h 10 min.
    assert round(hours, 3) == round(130 / 60, 3)
    assert round(total, 3) == round(130 / 60, 3)


def _advice(today: date, now_hour: int, last: date, vpd_of):
    now = int(datetime.combine(today, time(now_hour)).timestamp())
    samples = _samples(now - 14 * 86400, now, vpd_of)
    last_watering = {"date": last.isoformat(), "timestamp": _day_start(last)}
    entries = plan(TUE_FRI, today, GROW, FEED, EXPECTED, [last.isoformat()])
    return advice(samples, last_watering, entries, now, today, _day_start)


def test_ordinary_weather_says_nothing():
    wed = TUESDAY + timedelta(days=1)
    assert _advice(wed, 12, TUESDAY, lambda t: 1.0) is None


def test_a_much_drier_stretch_suggests_watering_earlier():
    wed = TUESDAY + timedelta(days=1)
    since = _day_start(TUESDAY)
    note = _advice(wed, 20, TUESDAY, lambda t: 2.2 if t >= since else 1.0)
    assert note["kind"] == "earlier"
    assert note["date"] == "2027-01-08"
    assert "viernes" in note["text"] and "Tocá el sustrato" in note["text"]
    assert "2,20" in note["text"]


def test_a_watering_logged_the_next_morning_dries_from_the_night_before():
    # Watered Tuesday at 23, written down Wednesday at 10. At Wednesday 20 that
    # is 21 h of drying; counted from when it was written down it would be 10,
    # under the 12 h the advice waits for, and it would say nothing.
    wed = TUESDAY + timedelta(days=1)
    now = int(datetime.combine(wed, time(20)).timestamp())
    since = _day_start(TUESDAY)
    samples = _samples(now - 14 * 86400, now, lambda t: 2.2 if t >= since else 1.0)
    logged_late = {"date": TUESDAY.isoformat(),
                   "timestamp": int(datetime.combine(wed, time(10)).timestamp())}
    entries = plan(TUE_FRI, wed, GROW, FEED, EXPECTED, [TUESDAY.isoformat()])
    assert advice(samples, logged_late, entries, now, wed, _day_start)["kind"] == "earlier"


def test_a_very_humid_stretch_suggests_skipping_todays():
    fri = date(2027, 1, 8)
    since = _day_start(TUESDAY)
    note = _advice(fri, 8, TUESDAY, lambda t: 0.3 if t >= since else 1.0)
    assert note["kind"] == "later"
    assert note["date"] == "2027-01-08"
    assert "húmedo" in note["text"]


def test_no_advice_without_a_logged_watering_or_enough_history():
    wed = TUESDAY + timedelta(days=1)
    now = int(datetime.combine(wed, time(12)).timestamp())
    entries = plan(TUE_FRI, wed, GROW, FEED, EXPECTED, [])
    samples = _samples(now - 14 * 86400, now, lambda t: 2.0)
    assert advice(samples, None, entries, now, wed, _day_start) is None
    short = _samples(now - 86400, now, lambda t: 2.0)
    last = {"date": "2027-01-05", "timestamp": _day_start(TUESDAY)}
    assert advice(short, last, entries, now, wed, _day_start) is None


# ---------------------------------------------------------------------------
# The API
# ---------------------------------------------------------------------------

def test_the_schedule_round_trips_through_the_api(client):
    assert client.get("/api/irrigation-schedule").get_json()["schedule"] is None
    assert client.get("/api/irrigation-plan").get_json()["entries"] == []

    bad = client.put("/api/irrigation-schedule", json={"weekdays": [], "litres": 10})
    assert bad.status_code == 400

    saved = client.put("/api/irrigation-schedule", json={"weekdays": [1, 4], "litres": 10, "hour": 23})
    assert saved.get_json()["label"] == "Martes y viernes a las 23, 10 L"
    assert client.get("/api/irrigation-schedule").get_json()["schedule"] == TUE_FRI


def test_the_plan_endpoint_projects_the_active_grow(client):
    client.post("/api/grows", json={"name": "Prueba", "stage": "flowering"})
    client.put("/api/irrigation-schedule", json={"weekdays": list(range(7)), "litres": 5})
    data = client.get("/api/irrigation-plan?count=3").get_json()
    statuses = [e["status"] for e in data["entries"]]
    assert statuses[-3:] == ["due", "upcoming", "upcoming"]
    assert all(e["litres"] == 5 for e in data["entries"])
    assert data["advice"] is None
