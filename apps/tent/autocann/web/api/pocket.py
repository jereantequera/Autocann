"""
The phone view: how the tent is now, and a watering logged in two taps.

The dashboard at / answers every question the project has ever asked, and on
a phone that is the problem: the irrigation log stayed empty for the whole
grow because logging one meant opening a desktop page and walking a form
built around the feed chart. This page answers the two things asked standing
in front of the tent — is it all right, and did I water — and nothing else.

It carries no alerts on purpose. A state is stated in words where you look
for it; nothing here reaches out to you.
"""

from __future__ import annotations

import mimetypes

from flask import Blueprint, render_template

from autocann.store.seeds import BUILTIN_TENT_ID
from autocann.store.tents import get_tent

bp = Blueprint("pocket", __name__)

# Python does not know the extension, and without this the manifest goes out as
# application/octet-stream.
mimetypes.add_type("application/manifest+json", ".webmanifest")


@bp.route("/m")
def pocket():
    """Serve the phone view. Everything on it is read from the JSON API."""
    tent = get_tent(BUILTIN_TENT_ID)
    return render_template("pocket.html", tent_name=tent["name"] if tent else "Carpa")
