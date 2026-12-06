"""
Trains the storm severity model on real labelled storms (M3).

Rows: closed EONET Severe Storms joined to GDACS TC events by `match_events`;
label = the GDACS `alertlevel` (docs/audit/M1_DATA_CARD.md). Features follow
docs/audit/M2_FEATURE_CONTRACT.md: one row per track point, weighted 1/n per
storm, split by storm start date. Missing values stay NaN (no imputer).

Artifacts go to --out only; the production models in backend/models are
replaced by hand after M4 and owner approval.

    python -m backend.scripts.train_model --eonet DIR --gdacs DIR --cutoff 2024-01-01 --out DIR
"""
import argparse
import glob
import hashlib
import json
import os
import platform
from datetime import datetime, timezone

import joblib
import numpy as np
import pandas as pd
import sklearn
import xgboost as xgb
from sklearn.metrics import confusion_matrix, precision_recall_fscore_support

from backend.app.pipeline.features import (
    FEATURE_COLUMNS, LABEL_ENCODING, SCORED_CATEGORY, split_by_start, training_rows,
)
from backend.app.pipeline.ingest import match_events

PRODUCTION_MODELS = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "models"))
LABELS = sorted(LABEL_ENCODING, key=LABEL_ENCODING.get)  # GREEN, ORANGE, RED
PARAMS = {
    "n_estimators": 200,
    "max_depth": 3,
    "learning_rate": 0.05,
    "objective": "multi:softprob",
    "num_class": len(LABELS),
    "random_state": 42,
}

def file_sha256(path):
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()

def load_json_files(pattern):
    """Parsed JSON per file (empty files, i.e. HTTP 204 pages, are skipped) and their hashes."""
    data, hashes = [], {}
    for path in sorted(glob.glob(pattern)):
        hashes[os.path.basename(path)] = file_sha256(path)
        if os.path.getsize(path):
            with open(path, encoding="utf-8") as f:
                data.append(json.load(f))
    return data, hashes

def load_storms(eonet_dir):
    """Closed EONET Severe Storms, deduplicated by id."""
    pages, hashes = load_json_files(os.path.join(eonet_dir, "eonet_*.json"))
    storms = {}
    for page in pages:
        for event in page.get("events", []):
            if event["categories"][0]["title"] == SCORED_CATEGORY and event.get("closed"):
                storms[event["id"]] = event
    return [storms[k] for k in sorted(storms)], hashes

def load_gdacs_tc(gdacs_dir):
    """GDACS TC events, deduplicated by eventid (year windows overlap)."""
    pages, hashes = load_json_files(os.path.join(gdacs_dir, "gdacs_TC_*.json"))
    events = {}
    for page in pages:
        for feature in page.get("features", []):
            if feature["properties"].get("eventtype") == "TC":
                events[feature["properties"]["eventid"]] = feature
    return [events[k] for k in sorted(events)], hashes

def build_rows(storms, gdacs_events):
    """Training rows of every storm that matches a GDACS TC event, and the join counts."""
    rows, counts = [], {"storms": len(storms), "matched": 0, "unmatched": 0}
    for storm in storms:
        match = match_events(storm, gdacs_events)
        if match is None:
            counts["unmatched"] += 1
            continue
        counts["matched"] += 1
        rows.extend(training_rows(storm, match["properties"]["alertlevel"]))
    return rows, counts

def frame(rows):
    """Features (exactly FEATURE_COLUMNS), labels and weights as pandas objects."""
    df = pd.DataFrame(rows)
    return df[FEATURE_COLUMNS].astype(float), df["label"].astype(int), df["weight"].astype(float)

def data_hash(rows):
    """sha256 of the canonical training-row table (stable across runs and dict order)."""
    canonical = [
        {**{c: (None if isinstance(r[c], float) and np.isnan(r[c]) else r[c]) for c in FEATURE_COLUMNS},
         "label": r["label"], "weight": r["weight"], "event_id": r["event_id"], "start": r["start"].isoformat()}
        for r in sorted(rows, key=lambda r: (r["event_id"], r["event_duration_days"]))
    ]
    return hashlib.sha256(json.dumps(canonical, sort_keys=True).encode()).hexdigest()

def class_counts(rows, storm_level=False):
    labels = {r["event_id"]: r["label"] for r in rows} if storm_level else None
    values = labels.values() if storm_level else (r["label"] for r in rows)
    values = list(values)
    return {name: values.count(code) for name, code in LABEL_ENCODING.items()}

def metrics(y_true, y_pred, weights=None):
    """Per-class precision/recall/F1/support and the confusion matrix (rows = true)."""
    codes = list(range(len(LABELS)))
    p, r, f, s = precision_recall_fscore_support(
        y_true, y_pred, labels=codes, sample_weight=weights, zero_division=0)
    return {
        "per_class": {LABELS[i]: {"precision": round(float(p[i]), 4), "recall": round(float(r[i]), 4),
                                  "f1": round(float(f[i]), 4), "support": round(float(s[i]), 4)}
                      for i in codes},
        "macro_f1": round(float(np.mean(f)), 4),
        "confusion_matrix": confusion_matrix(y_true, y_pred, labels=codes, sample_weight=weights).round(4).tolist(),
    }

def evaluate(model, rows):
    """Test metrics two ways: every row weighted 1/n, and one row per storm at its final point."""
    X, y, w = frame(rows)
    final = {}
    for r in rows:
        if r["event_id"] not in final or r["event_duration_days"] >= final[r["event_id"]]["event_duration_days"]:
            final[r["event_id"]] = r
    Xf, yf, _ = frame(list(final.values()))
    return {
        "weighted_rows": metrics(y, model.predict(X), w),
        "final_point_per_storm": metrics(yf, model.predict(Xf)),
    }

def balanced_class_weights(rows):
    """Per-class weights n_storms / (n_classes * storms_in_class), from the train storms, so each class counts equally."""
    counts = class_counts(rows, storm_level=True)
    total, present = sum(counts.values()), [n for n in counts.values() if n]
    return {LABEL_ENCODING[name]: (total / (len(present) * n) if n else 0.0) for name, n in counts.items()}

def train(eonet_dir, gdacs_dir, cutoff, out_dir, balanced=False):
    out_dir = os.path.abspath(out_dir)
    if os.path.commonpath([out_dir, PRODUCTION_MODELS]) == PRODUCTION_MODELS:
        raise SystemExit(f"Refusing to write into {PRODUCTION_MODELS}: artifacts are replaced by hand after M4.")

    storms, eonet_hashes = load_storms(eonet_dir)
    gdacs_events, gdacs_hashes = load_gdacs_tc(gdacs_dir)
    rows, join = build_rows(storms, gdacs_events)
    train_rows, test_rows = split_by_start(rows, cutoff)
    if not train_rows or not test_rows:
        raise SystemExit(f"Cutoff {cutoff.date()} leaves an empty split ({len(train_rows)} train / {len(test_rows)} test rows).")

    X, y, w = frame(train_rows)
    class_weights = balanced_class_weights(train_rows) if balanced else None
    if class_weights:
        w = w * y.map(class_weights)
    model = xgb.XGBClassifier(**PARAMS)
    model.fit(X, y, sample_weight=w)

    metadata = {
        "trained_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "label": "GDACS TC alertlevel (GREEN=0, ORANGE=1, RED=2), see docs/audit/M1_DATA_CARD.md",
        "feature_columns": FEATURE_COLUMNS,
        "cutoff": cutoff.date().isoformat(),
        "data_hash": data_hash(rows),
        "inputs": {"eonet": eonet_hashes, "gdacs": gdacs_hashes},
        "join": join,
        "rows": {"train": len(train_rows), "test": len(test_rows)},
        "storms_by_class": {"train": class_counts(train_rows, True), "test": class_counts(test_rows, True)},
        "params": PARAMS,
        "class_weights": {LABELS[c]: round(v, 4) for c, v in class_weights.items()} if class_weights else None,
        "versions": {"python": platform.python_version(), "xgboost": xgb.__version__,
                     "scikit-learn": sklearn.__version__, "pandas": pd.__version__, "numpy": np.__version__},
        "metrics": {"test": evaluate(model, test_rows)},
    }

    os.makedirs(out_dir, exist_ok=True)
    joblib.dump(model, os.path.join(out_dir, "severity_model.pkl"))
    with open(os.path.join(out_dir, "model_metadata.json"), "w", encoding="utf-8") as f:
        json.dump(metadata, f, indent=1)
    return model, metadata, train_rows, test_rows

def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--eonet", required=True, help="folder of EONET closed-storm JSON pages")
    parser.add_argument("--gdacs", required=True, help="folder of GDACS TC SEARCH JSON pages")
    parser.add_argument("--cutoff", required=True, help="YYYY-MM-DD; storms starting before it train")
    parser.add_argument("--out", required=True, help="artifact folder (not backend/models)")
    parser.add_argument("--balanced", action="store_true",
                        help="weight classes inversely to their train storm counts")
    args = parser.parse_args(argv)
    cutoff = datetime.strptime(args.cutoff, "%Y-%m-%d").replace(tzinfo=timezone.utc)
    _, metadata, _, _ = train(args.eonet, args.gdacs, cutoff, args.out, args.balanced)
    print(json.dumps({k: metadata[k] for k in ("data_hash", "join", "rows", "storms_by_class", "class_weights", "metrics")}, indent=1))

if __name__ == "__main__":
    main()
