import html
import math
import httpx
import asyncio
from datetime import datetime, timedelta, timezone
from gdacs.api import GDACSAPIReader

# EONET Category to GDACS Type Mapping
CATEGORY_MAP = {
    "Wildfires": "WF",
    "Severe Storms": "TC",
    "Volcanoes": "VO",
    "Floods": "FL",
    "Earthquakes": "EQ"
}

ALLOWED_CATEGORIES = list(CATEGORY_MAP.keys())

def haversine(lat1, lon1, lat2, lon2):
    """
    Calculate the great circle distance between two points 
    on the earth (specified in decimal degrees)
    """
    # convert decimal degrees to radians 
    lat1, lon1, lat2, lon2 = map(math.radians, [lat1, lon1, lat2, lon2])

    # haversine formula 
    dlon = lon2 - lon1 
    dlat = lat2 - lat1 
    a = math.sin(dlat/2)**2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon/2)**2
    c = 2 * math.asin(math.sqrt(a)) 
    r = 6371 # Radius of earth in kilometers. Use 3956 for miles
    return c * r

def parse_date(value: str) -> datetime:
    """Parses an ISO date; dates without a timezone are taken as UTC."""
    value = value.replace("Z", "+00:00")
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError:
        parsed = datetime.strptime(value[:19], "%Y-%m-%dT%H:%M:%S")
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)

def point_of(geometry: dict):
    """
    Returns (lat, lon) for a GeoJSON Point, or the mean of the outer ring's
    vertices for a Polygon.
    """
    coords = geometry["coordinates"]
    if geometry.get("type") == "Polygon":
        ring = coords[0]
        if len(ring) > 1 and ring[0] == ring[-1]:
            ring = ring[:-1]
        return sum(p[1] for p in ring) / len(ring), sum(p[0] for p in ring) / len(ring)
    return coords[1], coords[0]

def event_timeline(eonet_event: dict):
    """
    Returns (first_seen, last_updated, latest_geometry) for an EONET event,
    independent of the order its geometry points are listed in.
    """
    points = [g for g in eonet_event.get("geometry") or [] if g.get("date")]
    if not points:
        raise ValueError(f"Event {eonet_event.get('id')} has no dated geometry")
    ordered = sorted(points, key=lambda g: parse_date(g["date"]))
    return ordered[0]["date"], ordered[-1]["date"], ordered[-1]

# EONET category IDs for the `category` query parameter
EONET_CATEGORY_IDS = {
    "Wildfires": "wildfires",
    "Severe Storms": "severeStorms",
    "Volcanoes": "volcanoes",
    "Floods": "floods",
    "Earthquakes": "earthquakes",
}

def clean_title(event: dict) -> dict:
    """EONET sends titles HTML-escaped ("&amp;"); store them as plain text."""
    if isinstance(event.get("title"), str):
        event["title"] = html.unescape(event["title"])
    return event

async def fetch_eonet_events(limit=50):
    """
    Fetches open EONET events with one query per category (up to `limit` each),
    so a busy category such as wildfires cannot crowd out the others.
    Results are merged and de-duplicated by event id.
    """
    base = "https://eonet.gsfc.nasa.gov/api/v3/events"
    async with httpx.AsyncClient(timeout=10.0) as client:
        async def fetch_category(category_id):
            response = await client.get(
                base, params={"status": "open", "category": category_id, "limit": limit}
            )
            response.raise_for_status()
            return response.json().get("events", [])

        batches = await asyncio.gather(
            *(fetch_category(EONET_CATEGORY_IDS[title]) for title in ALLOWED_CATEGORIES)
        )

    filtered_events = []
    seen = set()
    for events in batches:
        for event in events:
            # match_events keys on the first category, so keep that rule here
            if event["categories"][0]["title"] not in ALLOWED_CATEGORIES:
                continue
            if event["id"] in seen:
                continue
            seen.add(event["id"])
            filtered_events.append(clean_title(event))
    return filtered_events

async def fetch_eonet_event(event_id: str) -> dict:
    """Fetches one EONET event by ID, open or closed (the lookup for stale events)."""
    url = f"https://eonet.gsfc.nasa.gov/api/v3/events/{event_id}"
    async with httpx.AsyncClient(timeout=10.0) as client:
        response = await client.get(url)
        response.raise_for_status()
        record = response.json()
    if record.get("id") != event_id:
        raise ValueError(f"Lookup for {event_id} returned {record.get('id')!r}")
    return clean_title(record)

def get_gdacs_events():
    client = GDACSAPIReader()
    try:
        events = client.latest_events()
        # gdacs-api 2.0.0 returns a GeoJSON object with a .features list of dicts
        return events.features if hasattr(events, 'features') else []
    except Exception as e:
        print(f"Error fetching GDACS events: {e}")
        return []

def match_events(eonet_event, gdacs_events):
    eonet_cat = eonet_event["categories"][0]["title"]
    gdacs_type = CATEGORY_MAP.get(eonet_cat)
    
    if not gdacs_type:
        return None
    
    # Compare against the event's latest observation; polygons use their centre
    _, eonet_date_str, latest = event_timeline(eonet_event)
    eonet_lat, eonet_lon = point_of(latest)
    eonet_date = parse_date(eonet_date_str)
    
    for g_event in gdacs_events:
        props = g_event.get("properties", {})
        # Check type
        if props.get("eventtype") != gdacs_type:
            continue
            
        try:
            # Check distance
            geom = g_event.get("geometry") or {}
            g_lat, g_lon = point_of(geom)
            distance = haversine(eonet_lat, eonet_lon, g_lat, g_lon)

            if distance > 100:
                continue

            # Check date overlap (within 3 days); dates without a timezone are UTC
            g_date_str = props.get("fromdate") or ""
            if not g_date_str:
                continue
            g_date = parse_date(g_date_str)
        except (KeyError, IndexError, TypeError, ValueError) as e:
            print(f"Skipping malformed GDACS event {props.get('eventid')}: {e}")
            continue
            
        if abs((eonet_date - g_date).days) <= 3:
            return g_event
            
    return None

async def run_ingestion():
    eonet_events = await fetch_eonet_events()
    gdacs_events = get_gdacs_events()
    
    results = []
    for e_event in eonet_events:
        try:
            matched = match_events(e_event, gdacs_events)
        except (KeyError, IndexError, TypeError, ValueError) as e:
            # Left for the orchestrator to process (and report) on its own
            print(f"Could not match {e_event.get('id')} against GDACS: {e}")
            matched = None
        results.append({
            "eonet": e_event,
            "gdacs": matched
        })
    return results

if __name__ == "__main__":
    import json
    res = asyncio.run(run_ingestion())
    print(f"Ingested {len(res)} events.")
    # TODO: Save to DB
