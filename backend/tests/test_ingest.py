import pytest
import asyncio
from backend.app.pipeline.ingest import haversine, fetch_eonet_events, match_events, ALLOWED_CATEGORIES

def test_haversine():
    # NYC to London is approx 5570 km
    nyc = (40.7128, -74.0060)
    london = (51.5074, -0.1278)
    dist = haversine(nyc[0], nyc[1], london[0], london[1])
    assert 5500 < dist < 5650

@pytest.mark.network
@pytest.mark.asyncio
async def test_fetch_eonet_events():
    events = await fetch_eonet_events(limit=10)
    assert isinstance(events, list)
    if events:
        event = events[0]
        assert "id" in event
        assert "title" in event
        assert "categories" in event
        assert "sources" in event
        
        # Check filtering
        for e in events:
            cat = e["categories"][0]["title"]
            assert cat in ALLOWED_CATEGORIES
            assert cat not in ["Sea and Lake Ice", "Icebergs", "Dust and Haze"]

async def test_fetch_eonet_events_queries_each_category(monkeypatch):
    import httpx
    from backend.app.pipeline import ingest

    def ev(event_id, title):
        return {"id": event_id, "categories": [{"title": title}]}

    # Per-category responses; EONET_SHARED appears under two categories,
    # and EONET_ICE is a multi-category event led by a category we drop.
    responses = {
        "wildfires": [ev("EONET_W1", "Wildfires"), ev("EONET_W2", "Wildfires")],
        "severeStorms": [ev("EONET_S1", "Severe Storms"), ev("EONET_SHARED", "Floods")],
        "volcanoes": [ev("EONET_V1", "Volcanoes")],
        "floods": [ev("EONET_SHARED", "Floods"), ev("EONET_ICE", "Sea and Lake Ice")],
        "earthquakes": [],
    }
    requests = []

    def handler(request):
        requests.append(request.url.params)
        return httpx.Response(200, json={"events": responses[request.url.params["category"]]})

    real_client = httpx.AsyncClient
    monkeypatch.setattr(ingest.httpx, "AsyncClient",
                        lambda **kw: real_client(transport=httpx.MockTransport(handler), **kw))

    events = await ingest.fetch_eonet_events(limit=7)

    assert sorted(p["category"] for p in requests) == sorted(responses)
    assert all(p["status"] == "open" and p["limit"] == "7" for p in requests)
    ids = [e["id"] for e in events]
    assert sorted(ids) == ["EONET_S1", "EONET_SHARED", "EONET_V1", "EONET_W1", "EONET_W2"]
    assert len(ids) == len(set(ids))


async def test_fetched_titles_are_html_unescaped(monkeypatch):
    import httpx
    from backend.app.pipeline import ingest

    escaped = "Prescribed Fire Holly Springs 119-1 &amp; 84-2 RX"

    def handler(request):
        event = {"id": "EONET_A1", "title": escaped, "categories": [{"title": "Wildfires"}]}
        if request.url.path.endswith("/EONET_A1"):
            return httpx.Response(200, json=event)
        events = [event] if request.url.params["category"] == "wildfires" else []
        return httpx.Response(200, json={"events": events})

    real_client = httpx.AsyncClient
    monkeypatch.setattr(ingest.httpx, "AsyncClient",
                        lambda **kw: real_client(transport=httpx.MockTransport(handler), **kw))

    expected = "Prescribed Fire Holly Springs 119-1 & 84-2 RX"
    events = await ingest.fetch_eonet_events()
    assert [e["title"] for e in events] == [expected]
    assert (await ingest.fetch_eonet_event("EONET_A1"))["title"] == expected


def gdacs_feature(eventtype, lat, lon, fromdate):
    """Build a GDACS event in the GeoJSON feature shape that gdacs-api 2.0.0 returns."""
    return {
        "type": "Feature",
        "geometry": {"type": "Point", "coordinates": [lon, lat]},
        "properties": {"eventtype": eventtype, "fromdate": fromdate},
    }

def test_match_events():
    # Mock EONET event (Wildfire in Arizona)
    eonet_event = {
        "id": "EONET_1",
        "title": "Arizona Fire",
        "categories": [{"title": "Wildfires"}],
        "geometry": [{"date": "2024-06-01T12:00:00Z", "coordinates": [-110.0, 32.0]}],
        "sources": []
    }
    
    # Mock GDACS events
    # 1. Correct match
    g1 = gdacs_feature("WF", 32.1, -110.1, "2024-06-01T10:00:00Z")
    # 2. Wrong type
    g2 = gdacs_feature("EQ", 32.1, -110.1, "2024-06-01T10:00:00Z")
    # 3. Too far
    g3 = gdacs_feature("WF", 35.0, -115.0, "2024-06-01T10:00:00Z")
    # 4. Too late
    g4 = gdacs_feature("WF", 32.1, -110.1, "2024-06-10T10:00:00Z")
    
    match = match_events(eonet_event, [g1, g2, g3, g4])
    assert match == g1
    
    no_match = match_events(eonet_event, [g2, g3, g4])
    assert no_match is None


async def test_run_ingestion_survives_malformed_event(monkeypatch):
    from backend.app.pipeline import ingest

    good = {"id": "EONET_1", "categories": [{"title": "Wildfires"}], "sources": [],
            "geometry": [{"date": "2024-06-01T12:00:00Z", "type": "Point", "coordinates": [-110.0, 32.0]}]}
    bad = {"id": "EONET_BAD", "categories": [{"title": "Wildfires"}], "sources": [], "geometry": []}

    async def fake_fetch(limit=100):
        return [bad, good]

    monkeypatch.setattr(ingest, "fetch_eonet_events", fake_fetch)
    monkeypatch.setattr(ingest, "get_gdacs_events", lambda: [gdacs_feature("WF", 32.1, -110.1, "2024-06-01T10:00:00Z")])
    results = await ingest.run_ingestion()
    assert [r["eonet"]["id"] for r in results] == ["EONET_BAD", "EONET_1"]
    assert results[0]["gdacs"] is None
    assert results[1]["gdacs"] is not None
