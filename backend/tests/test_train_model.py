"""M3: training script on small fixed fixture data (no network)."""
import json
import os
from datetime import datetime, timedelta, timezone

import pytest

from backend.app.pipeline.features import FEATURE_COLUMNS
from backend.scripts import train_model

CUTOFF = datetime(2024, 1, 1, tzinfo=timezone.utc)
LEVELS = ["Green", "ORANGE", "Red"]

def storm(i, start, lat, lon, winds):
    """A closed EONET storm with 6-hourly kts points at a fixed position."""
    points = [{"date": (start + timedelta(hours=6 * k)).strftime("%Y-%m-%dT%H:%M:%SZ"),
               "type": "Point", "coordinates": [lon, lat],
               "magnitudeValue": w, "magnitudeUnit": "kts"} for k, w in enumerate(winds)]
    return {"id": f"EONET_{i}", "closed": points[-1]["date"],
            "categories": [{"id": "severeStorms", "title": "Severe Storms"}],
            "sources": [{"id": "JTWC"}], "geometry": points}

def gdacs(i, ev, level):
    """A GDACS TC event at the storm's last point, starting on that date."""
    last = ev["geometry"][-1]
    return {"type": "Feature", "geometry": {"type": "Point", "coordinates": last["coordinates"]},
            "properties": {"eventtype": "TC", "eventid": 1000 + i, "alertlevel": level,
                           "fromdate": last["date"][:19]}}

@pytest.fixture
def raw(tmp_path):
    """24 storms (12 before the cutoff, 12 after), 3 classes, plus 2 storms GDACS does not have."""
    storms, features = [], []
    for i in range(24):
        start = datetime(2022 if i < 12 else 2024, 1 + i % 12, 5, tzinfo=timezone.utc)
        level = LEVELS[i % 3]
        winds = [30 + 40 * (i % 3) + 5 * k for k in range(4)]
        ev = storm(i, start, lat=10 + i, lon=100 + i, winds=winds)
        storms.append(ev)
        features.append(gdacs(i, ev, level))
    for i in (90, 91):
        storms.append(storm(i, datetime(2022, 6, 1, tzinfo=timezone.utc), lat=-40, lon=-120, winds=[20, 25]))
    # One file per source plus an empty (HTTP 204) page and a duplicate GDACS page
    (tmp_path / "eonet_storms_closed_2022.json").write_text(json.dumps({"events": storms}), encoding="utf-8")
    (tmp_path / "gdacs_TC_2022_p1.json").write_text(json.dumps({"features": features}), encoding="utf-8")
    (tmp_path / "gdacs_TC_2023_p1.json").write_text(json.dumps({"features": features[:3]}), encoding="utf-8")
    (tmp_path / "gdacs_TC_2021_p2.json").write_text("", encoding="utf-8")
    return tmp_path

def run(raw, out):
    return train_model.train(str(raw), str(raw), CUTOFF, str(out))

def test_join_drops_unmatched_storms_and_dedups_gdacs(raw, tmp_path):
    _, meta, train_rows, test_rows = run(raw, tmp_path / "out")
    assert meta["join"] == {"storms": 26, "matched": 24, "unmatched": 2}
    ids = {r["event_id"] for r in train_rows + test_rows}
    assert "EONET_90" not in ids and len(ids) == 24
    assert len(train_model.load_gdacs_tc(str(raw))[0]) == 24

def test_split_never_puts_a_storm_on_both_sides(raw, tmp_path):
    _, meta, train_rows, test_rows = run(raw, tmp_path / "out")
    train_ids = {r["event_id"] for r in train_rows}
    test_ids = {r["event_id"] for r in test_rows}
    assert train_ids and test_ids and not train_ids & test_ids
    assert all(r["start"] < CUTOFF for r in train_rows)
    assert meta["storms_by_class"]["train"] == {"GREEN": 4, "ORANGE": 4, "RED": 4}

def test_model_carries_the_contract_feature_names(raw, tmp_path):
    model, *_ = run(raw, tmp_path / "out")
    assert list(model.feature_names_in_) == FEATURE_COLUMNS

def test_artifacts_are_the_model_and_metadata_only(raw, tmp_path):
    out = tmp_path / "out"
    _, meta, *_ = run(raw, out)
    assert sorted(os.listdir(out)) == ["model_metadata.json", "severity_model.pkl"]
    saved = json.loads((out / "model_metadata.json").read_text(encoding="utf-8"))
    assert saved["feature_columns"] == FEATURE_COLUMNS
    assert set(saved["versions"]) == {"python", "xgboost", "scikit-learn", "pandas", "numpy"}
    assert set(saved["inputs"]["gdacs"]) == {"gdacs_TC_2021_p2.json", "gdacs_TC_2022_p1.json", "gdacs_TC_2023_p1.json"}
    test_metrics = saved["metrics"]["test"]
    assert set(test_metrics) == {"weighted_rows", "final_point_per_storm"}
    assert set(test_metrics["final_point_per_storm"]["per_class"]) == {"GREEN", "ORANGE", "RED"}

def test_same_input_gives_same_hash_and_predictions(raw, tmp_path):
    m1, meta1, _, test_rows = run(raw, tmp_path / "a")
    m2, meta2, _, _ = run(raw, tmp_path / "b")
    assert meta1["data_hash"] == meta2["data_hash"]
    assert meta1["metrics"] == meta2["metrics"]
    X, _, _ = train_model.frame(test_rows)
    assert (m1.predict_proba(X) == m2.predict_proba(X)).all()

def test_training_rows_are_weighted_one_per_storm(raw, tmp_path):
    _, _, train_rows, _ = run(raw, tmp_path / "out")
    per_storm = {}
    for r in train_rows:
        per_storm[r["event_id"]] = per_storm.get(r["event_id"], 0) + r["weight"]
    assert all(abs(w - 1) < 1e-9 for w in per_storm.values())

def test_refuses_to_write_into_production_models(raw):
    with pytest.raises(SystemExit, match="Refusing"):
        train_model.train(str(raw), str(raw), CUTOFF, os.path.join(train_model.PRODUCTION_MODELS, "candidate"))

def test_refuses_a_cutoff_that_empties_a_split(raw, tmp_path):
    with pytest.raises(SystemExit, match="empty split"):
        train_model.train(str(raw), str(raw), datetime(2030, 1, 1, tzinfo=timezone.utc), str(tmp_path / "out"))

def test_balanced_weights_give_each_class_equal_total(raw, tmp_path):
    rows = [{"event_id": f"e{i}", "label": label} for i, label in enumerate([0] * 6 + [1] * 3 + [2])]
    weights = train_model.balanced_class_weights(rows)
    assert weights == {0: 10 / 18, 1: 10 / 9, 2: 10 / 3}
    _, meta, *_ = train_model.train(str(raw), str(raw), CUTOFF, str(tmp_path / "out"), balanced=True)
    assert meta["class_weights"] == {"GREEN": 1.0, "ORANGE": 1.0, "RED": 1.0}

def test_unbalanced_run_records_no_class_weights(raw, tmp_path):
    _, meta, *_ = run(raw, tmp_path / "out")
    assert meta["class_weights"] is None
