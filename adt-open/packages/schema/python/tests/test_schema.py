import json
from pathlib import Path

from adt_schema import validate_card, validate_manifest, validate_recipe, validate_stage

FIXTURES = Path(__file__).resolve().parents[2] / "fixtures"


def _validate_any(payload: dict):
    if "bundle_format" in payload and "produce_id" in payload:
        return validate_manifest(payload)
    if payload.get("type") == "recipe":
        return validate_recipe(payload)
    if "type" not in payload and "camera" in payload and "actors" in payload:
        return validate_stage(payload)
    return validate_card(payload)


def test_valid_fixtures():
    files = sorted((FIXTURES / "valid").glob("*.json"))
    assert len(files) >= 6
    for f in files:
        res = _validate_any(json.loads(f.read_text(encoding="utf-8")))
        assert res.ok, f"{f.name} failed: {res.errors}"


def test_invalid_fixtures():
    files = sorted((FIXTURES / "invalid").glob("*.json"))
    assert len(files) >= 6
    for f in files:
        res = _validate_any(json.loads(f.read_text(encoding="utf-8")))
        assert not res.ok, f"{f.name} unexpectedly passed!"
