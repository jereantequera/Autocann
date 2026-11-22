"""
The relay node's outages, as `control_events` rows.

What the rows mean and how they read is `control/relay_outages.py`; this is
only where they are kept. In `control_events` rather than a table of their own
because that is where the logbook already looks, beside the relay changes they
interrupt: on 2026-11-21 the outage started in the same second as a
`humidity_down off` row, and having the two rows next to each other is what makes
that visible.

These raise on database errors. The caller decides whether that is fatal; for
the poll that ends an outage it never is.
"""

from __future__ import annotations

from datetime import datetime
from typing import Dict, List, Optional

from autocann.control.relay_outages import EVENT_TYPE, LOST, back_value
from autocann.store.connection import _open
from autocann.store.schema import ensure_schema
from autocann.time import ARGENTINA_TZ


def _insert(at: int, value: str) -> None:
    ensure_schema()
    conn = _open()
    try:
        conn.execute(
            "INSERT INTO control_events (timestamp, datetime, event_type, value) "
            "VALUES (?, ?, ?, ?)",
            (int(at), datetime.fromtimestamp(int(at), ARGENTINA_TZ).strftime("%Y-%m-%d %H:%M:%S"),
             EVENT_TYPE, value),
        )
        conn.commit()
    finally:
        conn.close()


def record_lost(at: int) -> None:
    """The node went quiet; `at` is when it was last heard from, not when that was noticed."""
    _insert(at, LOST)


def record_back(at: int, how: str, seconds: int) -> None:
    """The node is back: its first poll after the silence, how it came back, and for how long."""
    _insert(at, back_value(how, seconds))


def _last_row(conn, before: Optional[int] = None) -> Optional[Dict]:
    query = "SELECT timestamp, value FROM control_events WHERE event_type = ?"
    params: List[object] = [EVENT_TYPE]
    if before is not None:
        query += " AND timestamp < ?"
        params.append(int(before))
    row = conn.execute(query + " ORDER BY timestamp DESC, id DESC LIMIT 1", params).fetchone()
    return dict(row) if row else None


def open_outage() -> Optional[int]:
    """When the outage that is still going on started, or None when there is none."""
    ensure_schema()
    conn = _open(row_factory=True)
    try:
        row = _last_row(conn)
    finally:
        conn.close()
    return row["timestamp"] if row and row["value"] == LOST else None


def outage_events(since: int) -> List[Dict]:
    """
    The rows since `since`, oldest first, led by the `lost` row of an outage
    that started before `since` and has not ended: without it, a night-long
    outage would drop out of a 24-hour window while it was still going on.
    """
    ensure_schema()
    conn = _open(row_factory=True)
    try:
        before = _last_row(conn, before=since)
        rows = [dict(r) for r in conn.execute(
            "SELECT timestamp, value FROM control_events "
            "WHERE event_type = ? AND timestamp >= ? ORDER BY timestamp ASC, id ASC",
            (EVENT_TYPE, int(since)),
        ).fetchall()]
    finally:
        conn.close()
    if before and before["value"] == LOST:
        rows.insert(0, before)
    return rows
