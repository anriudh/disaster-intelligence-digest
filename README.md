# Disaster Intelligence Digest

Tracks open natural-hazard events from NASA EONET, matches them to GDACS alerts, analyses their source reports with NLP, and shows them on a map with event pages and category analytics.

**Live demo: https://disaster-intelligence-digest.vercel.app**
The demo is a static snapshot of a pipeline run on 6 Dec 2026, with 130 events (96 wildfires, 32 volcanoes, 2 severe storms). Its data doesn't update; see [Deployment](#deployment).

![Map with clustered events and the category sidebar](docs/images/map.png)

| Event page | Analytics |
|---|---|
| ![Tropical cyclone page with GDACS enrichment and the withheld-severity note](docs/images/detail-cyclone.png) | ![Analytics page with events by category](docs/images/analytics.png) |

## Contents
- [What it does](#what-it-does)
- [Project status](#project-status)
- [Data sources](#data-sources)
- [Tech stack](#tech-stack)
- [Repository layout](#repository-layout)
- [Running it locally](#running-it-locally)
- [API](#api)
- [Event lifecycle](#event-lifecycle)
- [Tests](#tests)
- [Deployment](#deployment)
- [Audit and remediation](#audit-and-remediation)
- [Limitations and future work](#limitations-and-future-work)
- [Data attribution and licence](#data-attribution-and-licence)

## What it does
A scheduler runs the pipeline every 20 minutes, one run at a time.

```mermaid
flowchart LR
    E["NASA EONET<br/>open events, one query per category"] --> M
    G["GDACS<br/>latest alerts"] --> M["Match<br/>same hazard type, within 100 km and 3 days"]
    M --> S["Scrape source page<br/>trafilatura + quality gate"]
    S --> N["NLP<br/>spaCy entities, regex signals, KeyBERT keyphrases"]
    N --> V["Embeddings<br/>all-MiniLM-L6-v2"]
    V --> F["Storm features<br/>Severe Storms only"]
    F --> R["Severity scorer<br/>stored, not served"]
    R --> D[("SQLite")]
    D --> A["FastAPI"]
    A --> U["React app<br/>map, event page, analytics"]
```

1. **Ingest.** The pipeline fetches open EONET events in five categories: Wildfires, Severe Storms, Volcanoes, Floods and Earthquakes. It makes one query per category, so a busy category can't crowd out the others. Events are de-duplicated by id.
2. **Match.** Each event is matched to a GDACS alert of the same hazard type that lies within 100 km and starts within 3 days. A match adds the alert level, alert score and population exposure.
3. **Analyse.** The pipeline scrapes the event's source page. A quality gate rejects JavaScript shells and empty pages. The text then goes through spaCy named entities, regex impact signals, KeyBERT keyphrases and a 384-dimension MiniLM embedding.
4. **Score.** Severe Storms get the 8 storm features from the [M2 feature contract](docs/audit/M2_FEATURE_CONTRACT.md). The severity rating is stored for diagnostics but not served (see [Project status](#project-status)).
5. **Serve.** FastAPI serves the listed events, an event's detail, and counts per category. The React app shows them on a clustered map, on event pages and on an analytics page.

An event whose latest observation is already stored is skipped, but still marked as seen.

## Project status
- **Severity is withheld.** The original model was trained on synthetic labels built from features such as `persons_affected`, so the features leaked the label. That model rated almost every event LOW and still scored 0.9991, which says nothing about real events. Under policy P-1 the API serves no rating, score or SHAP values. Responses carry `severity_status: "withheld_unvalidated_model"` instead, and the event page says so.
- **The storm model is retrained but not yet shipped.**
  - **Label:** a real, independent one, the GDACS tropical-cyclone `alertlevel` ([M1 data card](docs/audit/M1_DATA_CARD.md)).
  - **M3 training:** 393 real storms from 2015–2026, split by start date (training before 2024, test 2024–2026). The script is [`train_model.py`](backend/scripts/train_model.py).
  - **M4 evaluation:** still a draft. The class-balanced model reaches macro F1 0.61 on held-out storms (RED recall 3/5, ORANGE 5/17), with good calibration. It misses one proposed threshold, ORANGE recall (T4), so it hasn't replaced the withheld model.
- **AI digests are paused.** The Gemini 2.5 Flash digests depended on the withheld rating. Set `DIGEST_GENERATION_ENABLED=true` to turn them back on.
- **Embeddings are stored but not used yet.** Nothing clusters or searches them.

## Data sources
| Source | Used for |
|---|---|
| [NASA EONET v3](https://eonet.gsfc.nasa.gov/) | Open events, their geometry over time and their source links |
| [GDACS](https://www.gdacs.org/), via `gdacs-api` | Alert level, alert score and population exposure for matched events |
| Each event's source pages | Text for the NLP stage (not republished: the public snapshot leaves it out) |
| Google Gemini 2.5 Flash | Structured digests (paused; capped at 80 calls a day) |
| [Natural Earth](https://www.naturalearthdata.com/) via `world-atlas`, and US Census via `us-atlas` | The basemap, drawn in the browser with no tile server |

## Tech stack
- **Backend:** Python 3.13, FastAPI 0.158, Uvicorn 0.54, SQLite, APScheduler 3.11, slowapi 0.1, httpx 0.28, trafilatura 2.3, spaCy 3.8 (`en_core_web_md`), KeyBERT 0.9, sentence-transformers 6.2, XGBoost 3.2, scikit-learn 1.8, SHAP 0.54, google-genai 2.32, gdacs-api 2.0. Exact pins are in `backend/constraints.txt`.
- **Frontend:** React 19, Vite 8, Tailwind CSS 3.4, Leaflet 1.9 with react-leaflet 5, supercluster 9, Recharts 3, React Router 7, lucide-react icons, and the Inter font.
- **Tests:** pytest (backend) and Vitest with Testing Library (frontend).
- **Hosting:** Vercel, for the static snapshot.

## Repository layout
```
backend/
  app/
    api/            routes.py (endpoints), limits.py (rate limits, trigger token)
    db/             schema.sql, migrations/, migrate.py (runner with backups)
    pipeline/       ingest, scraper, nlp, embeddings, features, scorer, gemini, orchestrator
    main.py         app, CORS, startup (migrations, models, scheduler)
  scripts/          seed_db, train_model, build_static_site, smoke_test, verify_pipeline
  tests/            offline pytest suite and fixtures
  data/             disaster_intel.db (committed sample database)
  models/           severity model artifacts
frontend/
  src/components/   Map, EventDetail, TrendPanel, TopBar, WorldLayer, ui
  src/lib/          category icons and labels, formatting
  src/test/         Vitest page tests
deploy/vercel.json  rewrites for the static snapshot
docs/
  DEMO.md           demo walkthrough and the audit story
  audit/            audit records, plans, data card, feature contract
  images/           README screenshots
render.yaml         Render config for the backend (not used for the demo)
```

## Running it locally
### Backend
Run every command from the repository root.

1. Create a virtual environment with Python 3.13: `python -m venv venv`
2. Activate it: `source venv/bin/activate` (or `.\venv\Scripts\activate` on Windows).
3. Install the dependencies: `pip install -r backend/requirements.txt -c backend/constraints.txt`
4. Download the spaCy model: `python -m spacy download en_core_web_md`
5. Copy `backend/.env.example` to `backend/.env` and fill it in (see the table below).
6. Optionally, seed the database: `python -m backend.scripts.seed_db`. The committed `backend/data/disaster_intel.db` already has sample events.
7. Start the server: `uvicorn backend.app.main:app --port 8000`

At startup the server applies the database migrations in `backend/app/db/migrations/`. It backs up the database file first (`*.db.bak-*`). Then it loads the NLP models (about a minute) and starts the scheduler. The first pipeline run is 20 minutes after startup.

| Variable | Default | Meaning |
|---|---|---|
| `GEMINI_API_KEY` | none | Gemini key, only needed when digests are on |
| `FRONTEND_URL` | `http://localhost:5173` | Origin allowed by CORS |
| `DIGEST_GENERATION_ENABLED` | `false` | Turns the Gemini digests back on |
| `PIPELINE_TRIGGER_TOKEN` | unset | Bearer token for `POST /api/pipeline/trigger` and `/api/internal/*`. Unset disables both |
| `STALE_LOOKUP_LIMIT` | `5` | How many stale open events are looked up by id per run (0 turns the lookups off) |

### Frontend
1. `cd frontend`
2. `npm install`
3. Create `.env.local` containing `VITE_API_BASE_URL=http://localhost:8000`.
4. `npm run dev`, then open http://localhost:5173

## API
| Method and path | Returns |
|---|---|
| `GET /api/events` | The listed events (see [Event lifecycle](#event-lifecycle)) |
| `GET /api/events/{id}` | One event with its analysis: entities, signals, keyphrases, summary, GDACS enrichment |
| `GET /api/trends` | Counts per category of the same listed events |
| `GET /api/health/live` | The process is up (doesn't touch the database) |
| `GET /api/health` | Pipeline freshness: `pending`, `ok`, or `degraded` when the last run failed or none finished in 45 minutes. Also the last error and which models loaded |
| `POST /api/pipeline/trigger` | Starts a run: 202, or 409 if one is running. Needs `Authorization: Bearer <PIPELINE_TRIGGER_TOKEN>` |
| `GET /api/internal/events/{id}/diagnostics` | The stored severity diagnostics. Needs the same token |

Reads are limited to 120 a minute and the trigger to 3 an hour (failed attempts count), per client address. Without a token set, the trigger returns 503. A wrong token returns 401.

## Event lifecycle
- **Seen in a run:** an event in the feed is marked `observed`, and its unseen counter resets.
- **Missing from a run:** an open event missing from a completed run becomes `not_observed`, and its `unseen_runs` counter goes up by one. Failed runs don't count.
- **Stale lookups:** after 3 unseen runs, each run looks up to `STALE_LOOKUP_LIMIT` such events by id, least recently checked first.
  - If EONET reports the event as closed, it is closed (`closure_source = eonet_lookup`).
  - If it's still open, or the lookup fails, the event stays open and `not_observed`.
- **Listing:** the map and analytics list an open event if it was observed in the latest run, or last seen within the past 30 days.
- **Nothing is deleted.**

## Tests
| Suite | Command | Result on this branch |
|---|---|---|
| Backend, offline | `pytest -m "not network"` from the repository root | 159 passed, 1 deselected |
| Frontend | `npm test` in `frontend/` | 9 passed |

- **Setup:** install the backend test dependencies with `pip install -r backend/requirements-dev.txt -c backend/constraints.txt`.
- **Safe to run anywhere:** tests use a temporary database and never touch `backend/data/disaster_intel.db`. External calls are mocked.
- **Other markers:** `pytest -m network` runs the few tests that call the live APIs. `pytest -m model` runs the tests that need the downloaded NLP models.
- **Lint:** `npx eslint .` in `frontend/`.

## Deployment
Free hosts can't run the ML backend: the models need more memory than free tiers give. So the public demo is a **static snapshot** of the real app:

1. Build the frontend with the API on the same origin: set `VITE_API_BASE_URL` to `/`, then run `npm run build` in `frontend/`. In PowerShell: `$env:VITE_API_BASE_URL = "/"; npm run build`. Don't build from Git Bash, which rewrites the `/` into a Windows path.
2. Export the snapshot:
   ```
   python -m backend.scripts.build_static_site --db <pipeline db> --dist frontend/dist --out <folder outside the repo>
   ```
   - The exporter copies the database and calls the real API in-process, with no models, network or scheduler. It saves the three responses the frontend reads as JSON under `snapshot/`.
   - It leaves out the scraped page text and the embeddings, and checks that the listed events match the analytics counts.
   - It refuses an output folder inside the repository.
3. Deploy the folder: `npx vercel deploy --prod`. [`deploy/vercel.json`](deploy/vercel.json) maps `/api/events`, `/api/events/:id` and `/api/trends` onto the snapshot files. Every other path that isn't under `/api/` falls back to the app. An unknown API path still returns 404, which the app shows as "Event not found".

`render.yaml` describes a Render deploy of the live backend. It hasn't been verified, and the demo doesn't use it.

## Audit and remediation
The project was audited at commit `814f90b`. The records are in [`docs/audit/`](docs/audit/README.md), and [`docs/DEMO.md`](docs/DEMO.md) tells the story in short.

- **Track A (A0–A10):** pipeline fixes, each with tests. They cover test isolation, a migration framework with backups, the SHAP indexing fix, extraction quality, event lifecycle, explicit GDACS missingness, severity withholding, the token-protected trigger with rate limits, health and per-event isolation, startup and pinned versions, backfills, and stale-event lookups.
- **Tier 3:** a small, capped live sample checked the assumptions against the real feeds.
- **Track M (M1–M4):** the model rebuild described in [Project status](#project-status).
- **Frontend:** the severity UI was removed, then the app was redesigned: a clustered map, event pages, analytics, and error, empty and loading states.

## Limitations and future work
- **Severity:** stays withheld until a model passes M4 sign-off. A storm model that passes would cover Severe Storms only; other categories have no comparable label yet.
- **Thin source text:** many source pages can't be read, either JavaScript shells or blocked requests, so many events have no summary or keyphrases.
- **Few GDACS matches:** EONET and GDACS overlap thinly, so few events are matched.
- **Category coverage:** it depends on what EONET has open. In the 6 Dec 2026 run, EONET returned no open floods or earthquakes, so the demo shows three categories.
- **Frozen demo:** the static demo doesn't refresh. Running the backend locally does.
- **Future work:** M4 sign-off, then serving the storm rating; using the stored embeddings, for example to group related events; turning the digests back on once severity is validated.

## Data attribution and licence
- **Data:** event data comes from NASA EONET and GDACS (European Commission and United Nations). The basemap uses Natural Earth (public domain) and US Census boundaries. Scraped source text is used only for analysis, and isn't republished.
- **Licence:** the repository has no licence file, so all rights are reserved by the author.
