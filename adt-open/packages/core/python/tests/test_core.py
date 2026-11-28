import json
from pathlib import Path

from adt_core import (
    align_wan_frame_count,
    default_landmarks_for_actor,
    evaluate_stage,
    resolve_license,
    run_preflight,
)

CORE_ROOT = Path(__file__).resolve().parents[2]
VECTORS = json.loads((CORE_ROOT / "test-vectors" / "shot_rules_vectors.json").read_text(encoding="utf-8"))["vectors"]
FIXTURES = CORE_ROOT.parent / "schema" / "fixtures"


def _assert_parity(actual, expected, ctx: str):
    if isinstance(expected, bool):
        assert actual is expected, f"{ctx}: {actual} != {expected}"
    elif isinstance(expected, (int, float)):
        assert isinstance(actual, (int, float)) and not isinstance(actual, bool), f"{ctx}: not numeric"
        assert abs(actual - expected) < 1e-5, f"{ctx}: |{actual} - {expected}| >= 1e-5"
    elif isinstance(expected, list):
        assert isinstance(actual, list) and len(actual) == len(expected), f"{ctx}: list length"
        for idx, item in enumerate(expected):
            _assert_parity(actual[idx], item, f"{ctx}[{idx}]")
    elif isinstance(expected, dict):
        assert isinstance(actual, dict) and sorted(actual.keys()) == sorted(expected.keys()), f"{ctx}: keys"
        for k, v in expected.items():
            _assert_parity(actual[k], v, f"{ctx}.{k}")
    else:
        assert actual == expected, f"{ctx}: {actual!r} != {expected!r}"


def test_shot_rules_golden_vectors_parity():
    vertical_count = sum(1 for v in VECTORS if v["stage"]["camera"]["gate"]["fit"] == "vertical_crop_9x16")
    assert vertical_count >= 30
    for vec in VECTORS:
        stage = vec["stage"]
        lm_map = {}
        for actor in stage["actors"]:
            cfg = vec["landmarks"][actor["slot"]]
            lm_map[actor["slot"]] = default_landmarks_for_actor(
                actor, cfg["height_m"], cfg["head_to_body"], cfg["posture"]
            )
        derived = evaluate_stage(stage, lm_map)
        exp = vec["expected"]
        assert derived["shot_size_start"] == exp["shot_size_start"], vec["name"]
        assert derived["shot_size_end"] == exp["shot_size_end"], vec["name"]
        assert derived["framing"] == exp["framing"], vec["name"]
        assert derived["angle_start"] == exp["angle_start"], vec["name"]
        assert derived["dutch"] == exp["dutch"], vec["name"]
        assert derived["lens_band"] == exp["lens_band"], vec["name"]
        assert derived["moves"][0]["primitive"] == exp["primary_move"], vec["name"]
        _assert_parity(derived, vec["expected_full"], vec["name"])


def test_compliance_and_wan_frames():
    xiaoman = json.loads((FIXTURES / "valid" / "01_character_child.json").read_text(encoding="utf-8"))
    elder = json.loads((FIXTURES / "valid" / "04_motion_elder.json").read_text(encoding="utf-8"))
    bad_slap = json.loads((FIXTURES / "invalid" / "03_child_conflict_motion.json").read_text(encoding="utf-8"))

    lic = resolve_license([xiaoman["license"], elder["license"]])
    assert lic["credit"] == "required"
    assert len(lic["credit_texts"]) == 2

    pf = run_preflight(
        {
            "adt_version": "0.2",
            "type": "recipe",
            "id": "adt:recipe:bad-minor-01:1",
            "short_code": "X1A2B3C",
            "slots": {"character": xiaoman["id"], "motion": bad_slap["id"]},
            "target": {"aspect": "9:16"},
        },
        {xiaoman["id"]: xiaoman, bad_slap["id"]: bad_slap},
    )
    assert not pf["ok"]
    assert any(e["code"] == "PF_ERR_MINOR_CONFLICT_ACTION" for e in pf["errors"])
    assert align_wan_frame_count(80) == 81
