# Demo notes

## What the app does
Disaster Intelligence Digest tracks open natural-hazard events from NASA EONET, enriches them with GDACS alerts,
scrapes and summarises their source pages (spaCy entities, KeyBERT keyphrases, MiniLM embeddings), and shows them on
a map with a detail page and category analytics. A scheduler refreshes the data every 20 minutes.

## Walkthrough (about 5 minutes)
1. **Map**: current events, filterable by category. Open a tropical cyclone's popup, then View Details.
2. **Event detail**: situation report, key entities, and GDACS enrichment (alert level, score, exposure). The
   amber note explains that the severity rating is withheld (see below).
3. **Analytics**: events tracked, most active category, events by category. The counts match the map.
4. **Health**: `GET /api/health` reports pipeline freshness, the last error and which models loaded.

## The audit story
The project began with a severity model (LOW / MODERATE / HIGH, with SHAP explanations). An audit
(`docs/audit/`) found:
- it was trained on **synthetic data** whose labels were built from features such as `persons_affected`, so the
  features leaked the label;
- several pipeline defects (Track A, A0-A10: geometry order, scraping quality, GDACS matching, event lifecycle,
  rate limits, migrations), now fixed and tested.

What was done about the model (Track M):
- **M1 data card**: a real, independent label. GDACS tropical-cyclone `alertlevel` (GREEN / ORANGE / RED)
  joined to closed EONET Severe Storms. Storms only; other categories have no comparable label.
- **M2 feature contract**: 8 features from the storm track (wind max / latest / trend, duration, sources,
  month, latitude, hemisphere), with honest missing values and no leaked impact fields.
- **M3 training**: `backend/scripts/train_model.py` trains on 393 real storms from 2015-2026, split by date
  (train before 2024, test 2024-2026).
- **M4 evaluation** (`docs/audit/M4_MODEL_CARD.md`, draft): the class-balanced model reaches macro F1 0.61 on
  held-out storms (RED recall 3/5, ORANGE 5/17), with good calibration. It misses the proposed ORANGE recall
  threshold.

So the API and UI **withhold severity** until a model passes M4. Showing an unvalidated rating would be worse
than showing none.

## Running it
Backend and frontend setup are in the root `README.md`. Tests:
- backend: `pytest` (offline suite: run it with the network blocked, as described in the audit docs);
- frontend: `npm test` in `frontend/`.
