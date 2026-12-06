"""
Builds the static snapshot site that the public demo serves.

The API is called in-process against a copy of a pipeline database, and each
response the frontend reads is saved as JSON next to the built frontend:
snapshot/events.json, snapshot/trends.json and snapshot/events/<id>.json.
deploy/vercel.json maps the /api/... paths onto those files, so the unchanged
frontend runs without a backend. The data is frozen at export time.

The database is copied first and never opened in place. TestClient is used
without its startup hooks, so no migration, model loading or scheduler runs,
and the NLP modules are replaced by stand-ins so importing the app loads no model.

    python -m backend.scripts.build_static_site --db PATH --dist frontend/dist --out DIR
"""
import argparse
import json
import os
import re
import shutil
import sys
import tempfile
import types
from datetime import datetime, timezone

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
VERCEL_CONFIG = os.path.join(REPO, "deploy", "vercel.json")

# Served by the detail endpoint but never read by the frontend: the scraped page
# text (not ours to republish) and the 384-float embedding.
DROPPED_DETAIL_FIELDS = ("raw_text", "embedding")
SAFE_ID = re.compile(r"^[A-Za-z0-9_.-]+$")


def _write_json(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))


def _get(client, path):
    response = client.get(path)
    if response.status_code != 200:
        raise RuntimeError(f"GET {path} returned {response.status_code}")
    return response.json()


def latest_run():
    """The most recent pipeline run, or None, from the database the API reads."""
    from backend.app.db.database import get_db

    conn = get_db()
    try:
        row = conn.execute(
            "SELECT started_at, finished_at, status, processed, skipped, failed "
            "FROM pipeline_runs ORDER BY id DESC LIMIT 1"
        ).fetchone()
    finally:
        conn.close()
    return dict(row) if row else None


def export(client, out_dir):
    """Writes the three endpoints the frontend reads under out_dir/snapshot and returns the meta record."""
    snapshot = os.path.join(out_dir, "snapshot")
    events = _get(client, "/api/events")
    trends = _get(client, "/api/trends")

    listed = len(events["events"])
    counted = sum(t["count"] for t in trends["category_trends"])
    if listed != counted:
        raise RuntimeError(f"/api/events lists {listed} events but /api/trends counts {counted}")

    for event in events["events"]:
        event_id = event["id"]
        if not SAFE_ID.match(event_id):
            raise RuntimeError(f"event id {event_id!r} is not safe as a file name")
        detail = _get(client, f"/api/events/{event_id}")
        for field in DROPPED_DETAIL_FIELDS:
            detail.pop(field, None)
        _write_json(os.path.join(snapshot, "events", f"{event_id}.json"), detail)

    _write_json(os.path.join(snapshot, "events.json"), events)
    _write_json(os.path.join(snapshot, "trends.json"), trends)
    meta = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "events": listed,
        "categories": {t["category"]: t["count"] for t in trends["category_trends"]},
        "latest_run": latest_run(),
    }
    _write_json(os.path.join(snapshot, "meta.json"), meta)
    return meta


def assemble(dist_dir, out_dir, vercel_config=VERCEL_CONFIG):
    """Replaces out_dir with the built frontend plus the host config, keeping the host's .vercel link folder."""
    if not os.path.isfile(os.path.join(dist_dir, "index.html")):
        raise RuntimeError(f"{dist_dir} has no index.html; build the frontend first")
    os.makedirs(out_dir, exist_ok=True)
    for name in os.listdir(out_dir):
        if name == ".vercel":
            continue
        path = os.path.join(out_dir, name)
        shutil.rmtree(path) if os.path.isdir(path) else os.remove(path)
    shutil.copytree(dist_dir, out_dir, dirs_exist_ok=True)
    shutil.copy(vercel_config, os.path.join(out_dir, "vercel.json"))


def _offline_app_client(db_path):
    """A TestClient on the real app, reading a copy of db_path, with no model, network or scheduler."""
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["DIGEST_GENERATION_ENABLED"] = "false"
    for var in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"):
        os.environ[var] = "http://127.0.0.1:9"
    os.environ["NO_PROXY"] = ""

    nlp = types.ModuleType("backend.app.pipeline.nlp")
    nlp.nlp = None
    nlp.kw_model = None
    nlp.run_nlp_pipeline = lambda text: {"entities": [], "signals": {}, "keyphrases": []}
    emb = types.ModuleType("backend.app.pipeline.embeddings")
    emb.model = None
    emb.get_embeddings = lambda text: []
    sys.modules["backend.app.pipeline.nlp"] = nlp
    sys.modules["backend.app.pipeline.embeddings"] = emb

    from fastapi.testclient import TestClient
    from backend.app.api.limits import limiter
    from backend.app.db import database
    from backend.app.main import app

    database.DB_PATH = db_path
    limiter.enabled = False
    return TestClient(app)  # no `with`: startup hooks (migrations, models, scheduler) stay off


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--db", required=True, help="pipeline database to snapshot (copied, never opened in place)")
    parser.add_argument("--dist", required=True, help="built frontend (npm run build with VITE_API_BASE_URL=/)")
    parser.add_argument("--out", required=True, help="site folder to (re)create; a .vercel folder in it is kept")
    args = parser.parse_args()

    out_dir = os.path.abspath(args.out)
    if os.path.commonpath([out_dir, REPO]) == REPO:
        raise SystemExit("--out must be outside the repository: the snapshot data is not committed")

    with tempfile.TemporaryDirectory() as tmp:
        db_copy = os.path.join(tmp, "snapshot.db")
        shutil.copyfile(args.db, db_copy)
        client = _offline_app_client(db_copy)
        assemble(os.path.abspath(args.dist), out_dir)
        meta = export(client, out_dir)
    print(json.dumps(meta, indent=2))


if __name__ == "__main__":
    main()
