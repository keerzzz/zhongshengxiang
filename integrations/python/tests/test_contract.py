"""Contract tests for zhongshengxiang Python SDK (WP2 v0.2-alpha)."""

from __future__ import annotations

import os
import json
import subprocess
import sys
from dataclasses import replace
from pathlib import Path
from typing import Any

import pytest

from zhongshengxiang import (
    CompilerBridgeError,
    CompilerProviderUnavailableError,
    LexiconStore,
    compile_prompt,
    load_public_fixture_bundle,
    load_schema,
    search_elements,
    validate_asset,
    validate_asset_detailed,
)

REPO_ROOT = Path(__file__).resolve().parents[3]
MCP_DIST_ENTRY = REPO_ROOT / "integrations" / "mcp" / "dist" / "index.js"


def _valid_spec_metadata() -> dict[str, Any]:
    return {
        "input_mode": "t2v",
        "aspect_ratio": "16:9",
        "duration_and_fps": {"duration_sec": 5},
    }


def _valid_spec_item() -> dict[str, Any]:
    return {
        "id": "SPC.RATIO.16_9",
        "layer": "spec",
        "dimension": "D4",
        "field": "4.3_aspect_ratio",
        "path": ["生产与规格", "画幅", "横屏", "16:9"],
        "name": {"zh": "16:9 横屏", "en": "16:9 Widescreen"},
        "prompt_injection_allowed": False,
        "lifecycle": "active",
        "version": "0.1.0",
        "metadata": {"aspect_ratio": "16:9"},
    }


def _valid_project() -> dict[str, Any]:
    return {
        "id": "PRJ.py_contract_01",
        "name": {"zh": "Python 契约测试工程", "en": "Python Contract Project"},
        "version": "0.1.0",
        "characters": [],
        "scenes": [],
        "narrativeScenes": [{"id": "ns-1", "name": {"zh": "第 1 场", "en": "Scene 1"}, "order": 0}],
        "shots": [
            {
                "id": "SHOT.01",
                "narrativeSceneId": "ns-1",
                "elements": ["D1.ROLE.HUMAN.AGE.young_adult", "D1.ACT.EXPR.BASIC.JOY.smile_soft"],
                "subjectGroups": [
                    {
                        "id": "hero",
                        "anchorId": "D1.ROLE.HUMAN.AGE.young_adult",
                        "actionIds": ["D1.ACT.EXPR.BASIC.JOY.smile_soft"],
                    }
                ],
                "freeText": {"zh": "柔和光影下的微笑", "en": "gentle smile under soft light"},
                "specs": _valid_spec_metadata(),
                "durationSec": 5,
                "keyframes": [{"timeSec": 0}],
            }
        ],
        "timeline": {"clips": [{"shotId": "SHOT.01", "startSec": 0, "durationSec": 5}]},
    }


def test_bundled_schemas_and_fixture_zero_drift_against_monorepo() -> None:
    sync_script = REPO_ROOT / "integrations" / "python" / "scripts" / "sync_assets.py"
    if sync_script.is_file():
        proc = subprocess.run(
            [sys.executable, str(sync_script), "--check"],
            capture_output=True,
            text=True,
            check=False,
        )
        assert proc.returncode == 0, proc.stderr + proc.stdout

    for kind in ("element", "spec", "spec_item", "spec_metadata", "recipe", "shot", "project"):
        schema = load_schema(kind)
        assert "$schema" in schema
        assert "properties" in schema


def test_validate_asset_positive_and_negative_d4_isolation() -> None:
    project = _valid_project()
    assert validate_asset(project, "project") is True
    assert validate_asset(project["shots"][0], "shot") is True
    assert validate_asset(_valid_spec_item(), "spec") is True
    assert validate_asset(_valid_spec_item(), "spec_item") is True
    assert validate_asset(_valid_spec_metadata(), "spec_metadata") is True

    # spec-item vs spec-metadata distinct entry points
    assert validate_asset(_valid_spec_metadata(), "spec_item") is False

    # Red Line 1: SPC.* inside Shot.elements or Shot.subjectGroups[].actionIds MUST fail
    poisoned_shot_elements = {**project["shots"][0], "elements": ["SPC.RATIO.16_9"]}
    report_el = validate_asset_detailed(poisoned_shot_elements, "shot")
    assert report_el.valid is False
    assert report_el.validation_scope == "json_schema_structural"
    assert len(report_el.errors) > 0

    poisoned_shot_group = {
        **project["shots"][0],
        "subjectGroups": [{"id": "hero", "actionIds": ["SPC.RATIO.16_9"]}],
    }
    assert validate_asset(poisoned_shot_group, "shot") is False

    # Red Line 1: SpecItem with prompt_injection_allowed=True, prompt, or overrides MUST fail
    assert validate_asset({**_valid_spec_item(), "prompt_injection_allowed": True}, "spec") is False
    assert validate_asset({**_valid_spec_item(), "prompt": {"zh": "x", "en": "x"}}, "spec") is False
    assert (
        validate_asset({**_valid_spec_item(), "overrides": {"kling": {"prompt": "x"}}}, "spec")
        is False
    )

    # Documented E3 structural boundary: JSON Schema only checks independent numeric bounds
    reversed_dialogue_shot = {
        **project["shots"][0],
        "dialogue": [{"text": "逆时序对白", "startSec": 2, "endSec": 1}],
    }
    e3_report = validate_asset_detailed(reversed_dialogue_shot, "shot")
    assert e3_report.validation_scope == "json_schema_structural"
    assert e3_report.valid is True


def test_d2_local_image_retake_optional_lineage_is_structurally_validated() -> None:
    project = _valid_project()
    shot = project["shots"][0]
    retake = {
        "id": "retake-1",
        "createdAt": "2026-12-26T00:00:00.000Z",
        "sourceAssetId": "base-image",
        "baseImageAssetId": "base-image",
        "overlayAssetId": "overlay-image",
        "maskAssetId": "alpha-mask",
        "outputAssetId": "composite-image",
        "x": -2,
        "y": 3,
        "opacity": 0.5,
        "blendMode": "screen",
        "maskChannel": "alpha",
        "colorSpace": "srgb-encoded-8bit",
        "processingAuthorizationConfirmed": True,
    }
    shot["localImageRetakes"] = [retake]
    shot["activeLocalImageRetakes"] = {"base-image": "retake-1"}
    assert validate_asset(project, "project") is True
    assert validate_asset(shot, "shot") is True
    round_tripped = json.loads(json.dumps(project))
    assert round_tripped == project
    assert validate_asset(round_tripped, "project") is True
    assert validate_asset(round_tripped["shots"][0], "shot") is True

    for invalid in (
        {**retake, "opacity": 1.1},
        {**retake, "x": 0.5},
        {**retake, "maskChannel": "red"},
        {**retake, "processingAuthorizationConfirmed": False},
    ):
        bad_project = {**project, "shots": [{**shot, "localImageRetakes": [invalid]}]}
        assert validate_asset(bad_project, "project") is False


def test_offline_lexicon_public_fixture_search_and_strict_explicit_path(tmp_path: Path) -> None:
    store = LexiconStore()
    assert store.data_coverage == "public_fixture"
    assert store.get_element("ELM_1_1_005") is not None
    assert store.get_element("ELM_1_1_005")["id"] == "D1.ROLE.HUMAN.AGE.young_adult"
    assert store.get_recipe("RCP.squish_it") is not None
    assert store.get_recipe("RCP.squish_it")["id"] == "RCP.009"

    matches = search_elements("smile", dimension="D1")
    assert any(item["id"] == "D1.ACT.EXPR.BASIC.JOY.smile_soft" for item in matches)

    # Explicit missing path must fail loudly rather than silently falling back
    with pytest.raises(FileNotFoundError):
        LexiconStore(lexicon_path=tmp_path / "does-not-exist")


def test_model_search_excludes_forbidden_and_unsupported_elements_before_limit() -> None:
    bundle = load_public_fixture_bundle()
    first, second, third = bundle.elements[:3]
    forbidden = {**first, "support": {"kling": "prompt"}, "conflict_rules": {"FORBID_MODELS": ["kling"]}}
    unsupported = {**second, "support": {"kling": "unsupported"}}
    unlisted = {**third, "support": {}}
    elements = (forbidden, unsupported, unlisted)
    store = LexiconStore(replace(bundle, elements=elements))

    assert store.search_elements(model="kling", limit=1) == [unlisted]
    assert store.search_elements(model="veo") == list(elements)
    assert store.search_elements() == list(elements)


def test_compile_prompt_requires_explicit_provider_without_blocking_offline_tools(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("ZSX_MCP_COMMAND", raising=False)
    with pytest.raises(CompilerProviderUnavailableError):
        compile_prompt(
            {
                "elementIds": ["D1.ROLE.HUMAN.AGE.young_adult"],
                "specs": {
                    "id": "SPC.PY.NO_PROVIDER",
                    "layer": "spec",
                    "dimension": "D4",
                    "prompt_injection_allowed": False,
                    "input_mode": "t2v",
                },
                "targetModel": "kling",
            }
        )

    # Offline schema validation and search still work with zero Node dependency
    assert validate_asset(_valid_project(), "project") is True
    assert len(search_elements("young", dimension="D1")) >= 1

    # Invalid provider executable raises CompilerProviderUnavailableError (never downgraded to warnings)
    with pytest.raises(CompilerProviderUnavailableError):
        compile_prompt(
            {"elementIds": [], "specs": {}, "targetModel": "kling"},
            provider_command=["zsx-nonexistent-binary-12345"],
        )


@pytest.mark.skipif(not MCP_DIST_ENTRY.is_file(), reason="Built @zsx/mcp dist/index.js not present")
def test_compile_prompt_via_explicit_mcp_stdio_provider_parity_and_guardrails() -> None:
    provider_cmd = ["node", str(MCP_DIST_ENTRY)]
    d4_sentinel = "PY_D4_SENTINEL_73915"

    # 1. Single-subject canonical compile preserving action & D4 sentinel isolation
    ok_res = compile_prompt(
        {
            "elementIds": ["D3.LIGHT.QUALITY.soft", "D3.MOVE.DOLLY.push_in"],
            "subjectGroups": [
                {
                    "id": "hero",
                    "anchorId": "D1.ROLE.HUMAN.AGE.young_adult",
                    "actionIds": ["D1.ACT.EXPR.BASIC.JOY.smile_soft"],
                }
            ],
            "specs": {
                "id": "SPC.PY.BRIDGE_OK",
                "layer": "spec",
                "dimension": "D4",
                "prompt_injection_allowed": False,
                "input_mode": "t2v",
                "aspect_ratio": "16:9",
                "duration_and_fps": {"duration_sec": 5},
                "rights_and_compliance": {
                    "commercial_license_tier": "commercial",
                    "watermark_provenance": d4_sentinel,
                },
            },
            "targetModel": "kling",
            "language": "zh",
        },
        provider_command=provider_cmd,
    )
    assert ok_res["model"] == "kling"
    assert ok_res["blocked"] == []
    assert ok_res["modelVersion"] == "4.0"
    assert not ok_res.get("productionIssues")
    assert "嘴角轻轻上扬，眼神温柔地微笑" in ok_res["prompt"]
    assert d4_sentinel not in ok_res["prompt"]
    assert d4_sentinel not in (ok_res.get("negative") or "")

    image = compile_prompt(
        {
            "elementIds": ["D2.SCENE.NATURE.MOUNTAIN.snow_peak"],
            "targetModel": "gpt_image",
            "specs": {
                "id": "SPC.PY.IMAGE",
                "layer": "spec",
                "prompt_injection_allowed": False,
                "input_mode": "t2i",
            },
        },
        provider_command=provider_cmd,
    )
    assert image["prompt"].strip() and not image["blocked"] and not image.get("productionIssues")
    assert sum(w["code"] == "SUPPORT_UNANNOTATED" for w in image["warnings"]) == 1

    draft = compile_prompt(
        {
            "elementIds": ["D1.ROLE.HUMAN.AGE.young_adult"],
            "targetModel": "kling",
            "specs": {
                "id": "SPC.PY.DRAFT",
                "layer": "spec",
                "prompt_injection_allowed": False,
                "input_mode": "i2v",
            },
        },
        provider_command=provider_cmd,
    )
    assert draft["blocked"] == [] and draft["prompt"].strip()
    assert any(issue["code"] == "REQUIRED_INPUT_MISSING" for issue in draft["productionIssues"])

    # 2. Blocked D4 leak in elementIds & freeText MUST return empty prompt and blocked ruleId
    blocked_res = compile_prompt(
        {
            "elementIds": ["SPC.RATIO.16_9", "D1.ROLE.HUMAN.AGE.young_adult"],
            "specs": {
                "id": "SPC.PY.BRIDGE_BLOCKED",
                "layer": "spec",
                "dimension": "D4",
                "prompt_injection_allowed": False,
                "input_mode": "t2v",
            },
            "targetModel": "kling",
        },
        provider_command=provider_cmd,
    )
    assert blocked_res["prompt"] == ""
    assert blocked_res["params"] == {}
    assert any(b["ruleId"] == "SPEC_IN_ELEMENTS_FORBIDDEN" for b in blocked_res["blocked"])

    # 3. Retired model fallback routing (sora_2 -> kling)
    routed_res = compile_prompt(
        {
            "elementIds": ["D1.ROLE.HUMAN.AGE.young_adult"],
            "specs": {
                "id": "SPC.PY.BRIDGE_RETIRED",
                "layer": "spec",
                "dimension": "D4",
                "prompt_injection_allowed": False,
                "input_mode": "t2v",
            },
            "targetModel": "sora_2",
        },
        provider_command=provider_cmd,
    )
    assert routed_res["model"] == "kling"
    assert routed_res.get("routedFromModel") == "sora_2"
    assert any(w["code"] == "MODEL_RETIRED_FALLBACK" for w in routed_res["warnings"])

    # 4. Invalid spec layer rejected by MCP raises CompilerBridgeError
    with pytest.raises(CompilerBridgeError):
        compile_prompt(
            {
                "elementIds": ["D1.ROLE.HUMAN.AGE.young_adult"],
                "specs": {"id": "SPC.BAD", "layer": "element", "prompt_injection_allowed": True},
                "targetModel": "kling",
            },
            provider_command=provider_cmd,
        )


def test_video_retake_belongs_to_one_placement_and_validates_receipt() -> None:
    project = _valid_project()
    digest = "a" * 64
    receipt = {
        "format": "zsx-video-result-v1", "jobSha256": digest, "baseSha256": digest,
        "replacementSha256": digest, "outputSha256": digest, "fps": 24,
        "ticksPerSecond": 1000, "width": 320, "height": 180, "frameCount": 120,
        "startFrame": 119, "endFrame": 120, "changedFrames": 1, "audioPcmSha256": None,
    }
    version = {
        "id": "v1", "createdAt": "2026-12-27", "replacementAssetId": "patch",
        "outputAssetId": "out", "processingAuthorizationConfirmed": True, "receipt": receipt,
    }
    clips = project["timeline"]["clips"]
    clips.append({**clips[0], "startSec": 5, "localVideoRetake": {
        "sourceAssetId": "src", "sourceSha256": digest, "versions": [version], "activeId": "v1",
    }})
    assert validate_asset(project, "project")
    for invalid in ({"fps": 60}, {"startFrame": -1}, {"jobSha256": "bad"}, {"changedFrames": 0}):
        version["receipt"] = {**receipt, **invalid}
        assert not validate_asset(project, "project")
    version["receipt"] = receipt
    version["processingAuthorizationConfirmed"] = False
    assert not validate_asset(project, "project")
