"""Offline tests for the static snapshot exporter (backend/scripts/build_static_site.py)."""
import json
import os
import re

import pytest

from backend.scripts import build_static_site as site


class FakeResponse:
    def __init__(self, status_code, data=None):
        self.status_code = status_code
        self._data = data

    def json(self):
        return self._data


class FakeClient:
    """Answers GET paths from a table; anything else is a 404."""

    def __init__(self, routes):
        self.routes = routes

    def get(self, path):
        if path in self.routes:
            return FakeResponse(200, self.routes[path])
        return FakeResponse(404)


def event(event_id, category):
    return {"id": event_id, "title": event_id, "category": category}


def routes_for(events, trends=None):
    routes = {
        "/api/events": {"events": events},
        "/api/trends": trends if trends is not None else {
            "category_trends": [
                {"category": c, "count": sum(e["category"] == c for e in events)}
                for c in sorted({e["category"] for e in events})
            ],
        },
    }
    for e in events:
        routes[f"/api/events/{e['id']}"] = {**e, "raw_text": "scraped page", "embedding": [0.1, 0.2], "keyphrases": []}
    return routes


def read(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


@pytest.fixture(autouse=True)
def no_db(monkeypatch):
    monkeypatch.setattr(site, "latest_run", lambda: {"status": "success"})


def test_export_writes_each_endpoint_and_strips_private_fields(tmp_path):
    events = [event("EONET_1", "Wildfires"), event("EONET_2", "Volcanoes"), event("EONET_3", "Wildfires")]
    meta = site.export(FakeClient(routes_for(events)), str(tmp_path))

    snap = tmp_path / "snapshot"
    assert read(snap / "events.json") == {"events": events}
    assert sum(t["count"] for t in read(snap / "trends.json")["category_trends"]) == 3
    for e in events:
        detail = read(snap / "events" / f"{e['id']}.json")
        assert detail["id"] == e["id"]
        assert "raw_text" not in detail and "embedding" not in detail
        assert "keyphrases" in detail
    assert meta["events"] == 3
    assert meta["categories"] == {"Volcanoes": 1, "Wildfires": 2}
    assert meta["latest_run"] == {"status": "success"}
    assert read(snap / "meta.json") == meta


def test_export_refuses_when_events_and_trends_disagree(tmp_path):
    events = [event("EONET_1", "Wildfires")]
    trends = {"category_trends": [{"category": "Wildfires", "count": 2}]}
    with pytest.raises(RuntimeError, match="lists 1 events but /api/trends counts 2"):
        site.export(FakeClient(routes_for(events, trends)), str(tmp_path))


def test_export_refuses_an_id_unsafe_as_a_file_name(tmp_path):
    events = [event("../evil", "Wildfires")]
    with pytest.raises(RuntimeError, match="not safe as a file name"):
        site.export(FakeClient(routes_for(events)), str(tmp_path))
    assert not (tmp_path.parent / "evil.json").exists()


def test_export_fails_on_a_missing_detail(tmp_path):
    routes = routes_for([event("EONET_1", "Wildfires")])
    del routes["/api/events/EONET_1"]
    with pytest.raises(RuntimeError, match="returned 404"):
        site.export(FakeClient(routes), str(tmp_path))


def test_assemble_replaces_the_site_but_keeps_the_vercel_link(tmp_path):
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<html></html>")
    (dist / "assets" / "app.js").write_text("js")
    out = tmp_path / "out"
    (out / ".vercel").mkdir(parents=True)
    (out / ".vercel" / "project.json").write_text("{}")
    (out / "stale.txt").write_text("old")
    (out / "snapshot").mkdir()

    site.assemble(str(dist), str(out))

    assert sorted(os.listdir(out)) == [".vercel", "assets", "index.html", "vercel.json"]
    assert (out / ".vercel" / "project.json").read_text() == "{}"
    assert read(out / "vercel.json") == read(site.VERCEL_CONFIG)


def test_assemble_needs_a_built_frontend(tmp_path):
    with pytest.raises(RuntimeError, match="no index.html"):
        site.assemble(str(tmp_path / "empty"), str(tmp_path / "out"))


def test_main_refuses_an_out_folder_inside_the_repo(monkeypatch):
    inside = os.path.join(site.REPO, "frontend", "site-out")
    monkeypatch.setattr("sys.argv", ["build_static_site", "--db", "x.db", "--dist", "dist", "--out", inside])
    with pytest.raises(SystemExit, match="outside the repository"):
        site.main()
    assert not os.path.exists(inside)


def _rewrite(path, rules):
    """Applies the first matching Vercel rewrite, the way Vercel orders them."""
    for rule in rules:
        pattern = re.sub(r":(\w+)", r"(?P<\1>[^/]+)", rule["source"])
        match = re.fullmatch(pattern, path)
        if match:
            dest = rule["destination"]
            for name, value in match.groupdict().items():
                dest = dest.replace(f":{name}", value)
            return dest
    return path


@pytest.mark.parametrize("path, expected", [
    ("/api/events", "/snapshot/events.json"),
    ("/api/events/EONET_1", "/snapshot/events/EONET_1.json"),
    ("/api/trends", "/snapshot/trends.json"),
    ("/", "/index.html"),
    ("/trends", "/index.html"),
    ("/events/EONET_1", "/index.html"),
    ("/snapshot/events.json", "/snapshot/events.json"),
    ("/api/unknown", "/api/unknown"),
])
def test_vercel_rewrites_map_the_api_onto_the_snapshot(path, expected):
    assert _rewrite(path, read(site.VERCEL_CONFIG)["rewrites"]) == expected
