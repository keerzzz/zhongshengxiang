import json
from pathlib import Path

from adt_schema import (
    validate_agent_mcp_input,
    validate_any,
    validate_certificate,
    validate_pack,
)

FIXTURES = Path(__file__).resolve().parents[2] / "fixtures"
INVALID_EXPECTATIONS = json.loads((FIXTURES / "invalid_expectations.json").read_text(encoding="utf-8"))


def test_valid_fixtures():
    files = sorted((FIXTURES / "valid").glob("*.json"))
    assert len(files) >= 20
    for f in files:
        res = validate_any(json.loads(f.read_text(encoding="utf-8")))
        assert res.ok, f"{f.name} failed: {res.errors}"


def test_invalid_fixtures():
    files = sorted((FIXTURES / "invalid").glob("*.json"))
    assert len(files) >= 15
    assert sorted(INVALID_EXPECTATIONS.keys()) == sorted(f.name for f in files)
    for f in files:
        res = validate_any(json.loads(f.read_text(encoding="utf-8")))
        assert not res.ok, f"{f.name} unexpectedly passed!"
        actual_paths = sorted({e.path for e in res.errors})
        assert actual_paths == sorted(INVALID_EXPECTATIONS[f.name]), (
            f"{f.name}: expected {INVALID_EXPECTATIONS[f.name]}, got {actual_paths}"
        )


def test_pack_certificate_and_mcp_schemas():
    pack = json.loads((FIXTURES / "valid" / "18_pack_grandparent.json").read_text(encoding="utf-8"))
    cert = json.loads((FIXTURES / "valid" / "19_certificate_commercial.json").read_text(encoding="utf-8"))
    assert validate_pack(pack).ok
    assert validate_certificate(cert).ok
    assert validate_agent_mcp_input("searchAssetsInput", {"type": "character", "age_band": "child", "limit": 10}).ok
    bad_mcp = validate_agent_mcp_input("exportBundleInput", {"target_id": "adt:stage:1:1", "format": "bad"})
    assert not bad_mcp.ok
    assert bad_mcp.errors[0].path == "/format"
