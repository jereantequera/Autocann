"""The phone view at /m: the page, its manifest, and the icons it points at."""

from __future__ import annotations

import json
import re


def test_the_phone_view_renders_with_the_tent_name(client):
    response = client.get("/m")
    assert response.status_code == 200
    page = response.get_data(as_text=True)
    assert "Anotar riego" in page
    assert 'rel="manifest"' in page
    assert "js/pocket.js" in page


def test_the_manifest_is_json_with_the_right_type_and_existing_icons(client):
    page = client.get("/m").get_data(as_text=True)
    href = re.search(r'rel="manifest" href="([^"?]+)', page).group(1)
    response = client.get(href)
    assert response.status_code == 200
    assert response.mimetype == "application/manifest+json"
    manifest = json.loads(response.get_data(as_text=True))
    assert manifest["start_url"] == "/m"
    for icon in manifest["icons"]:
        assert client.get(icon["src"]).status_code == 200, icon["src"]


def test_the_phone_view_is_revalidated_so_a_deploy_shows_up(client):
    assert client.get("/m").headers["Cache-Control"] == "no-cache"


def test_the_phone_view_has_the_outside_card(client):
    page = client.get("/m").get_data(as_text=True)
    assert "Afuera de la carpa" in page and 'id="pk-out-note"' in page


def test_the_phone_view_carries_no_alerts(client):
    # The whole point of the page: it states, it never reaches out.
    page = client.get("/m").get_data(as_text=True)
    assert "/api/alerts" not in page
    assert "Notification" not in page
