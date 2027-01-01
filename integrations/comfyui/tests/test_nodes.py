"""Headless unit and workflow replay tests for ZhongShengXiang ComfyUI custom nodes (WP3)."""

from __future__ import annotations

import base64
import io
import json
import sys
from pathlib import Path
from typing import Any

import pytest
from PIL import Image

REPO_ROOT = Path(__file__).resolve().parents[3]
COMFYUI_DIR = REPO_ROOT / "integrations" / "comfyui"
PYTHON_SRC = REPO_ROOT / "integrations" / "python" / "src"

for _p in (str(PYTHON_SRC), str(COMFYUI_DIR.parent)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from comfyui import (  # noqa: E402
    CATEGORY,
    NODE_CLASS_MAPPINGS,
    NODE_DISPLAY_NAME_MAPPINGS,
    ZSXControlPackLoader,
    ZSXElementSelector,
    ZSXPromptCompiler,
    ZSXRecipeLoader,
)
from comfyui.workflow_diagnostics import diagnose_workflow_text  # noqa: E402
from zhongshengxiang import load_public_fixture_bundle  # noqa: E402


def _make_png_data_url(width: int, height: int, rgb: tuple[int, int, int]) -> str:
    img = Image.new("RGB", (width, height), rgb)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/png;base64,{b64}"


def _make_control_pack_bundle(
    width: int = 54,
    height: int = 96,
    *,
    prompt: str = "一位二十出头的年轻人，嘴角轻轻上扬，眼神温柔地微笑",
    include_all_channels: bool = True,
    schema_version: str = "1.0.0",
    target_model: str = "kling",
) -> dict[str, Any]:
    return {
        "schemaVersion": schema_version,
        "projectId": "proj-comfy-replay",
        "projectName": "ComfyUI Replay Fixture",
        "generatedAt": "2026-12-12T10:00:00.000Z",
        "shots": [
            {
                "shotId": "shot-1",
                "index": 0,
                "name": "镜 1",
                "targetModel": target_model,
                "inputMode": "flf2v" if include_all_channels else "t2v",
                "aspectRatio": "9:16",
                "assets": {
                    "first_frame": _make_png_data_url(width, height, (20, 40, 180))
                    if include_all_channels
                    else None,
                    "last_frame": _make_png_data_url(width, height, (180, 40, 20))
                    if include_all_channels
                    else None,
                    "openpose": _make_png_data_url(width, height, (10, 200, 80))
                    if include_all_channels
                    else None,
                    "depth": _make_png_data_url(width, height, (128, 128, 128))
                    if include_all_channels
                    else None,
                    "manifest": {
                        "width": width,
                        "height": height,
                        "aspectRatio": "9:16",
                        "prompt": prompt,
                        "negative": "blurry, low quality",
                        "params": {"aspect_ratio": "9:16", "duration": 5},
                    },
                },
            }
        ],
    }


def test_four_nodes_register_mappings_input_types_and_validate_inputs() -> None:
    expected = {
        "ZSXElementSelector",
        "ZSXRecipeLoader",
        "ZSXPromptCompiler",
        "ZSXControlPackLoader",
    }
    assert set(NODE_CLASS_MAPPINGS.keys()) == expected
    assert set(NODE_DISPLAY_NAME_MAPPINGS.keys()) == expected

    for name, cls in NODE_CLASS_MAPPINGS.items():
        assert cls.CATEGORY == CATEGORY == "ZhongShengXiang"
        inputs = cls.INPUT_TYPES()
        assert "required" in inputs
        assert len(cls.RETURN_TYPES) >= 1, f"{name} must declare RETURN_TYPES"
        assert hasattr(cls, "VALIDATE_INPUTS")

    assert ZSXElementSelector.VALIDATE_INPUTS("D1", "smile", 5) is True
    assert ZSXElementSelector.VALIDATE_INPUTS("D9", "smile", 5) is not True
    assert ZSXRecipeLoader.VALIDATE_INPUTS("RCP.009", '["D1.ROLE.HUMAN.AGE.young_adult"]') is True
    assert ZSXRecipeLoader.VALIDATE_INPUTS("RCP.009", '["SPC.RATIO.16_9"]') is not True
    assert (
        ZSXPromptCompiler.VALIDATE_INPUTS(
            "{}",
            "kling",
            '{"input_mode":"t2v","aspect_ratio":"16:9"}',
        )
        is True
    )
    assert (
        ZSXPromptCompiler.VALIDATE_INPUTS(
            "{}",
            "kling",
            '{"id":"SPC.BAD","layer":"spec","prompt_injection_allowed":true}',
        )
        is not True
    )
    assert ZSXControlPackLoader.VALIDATE_INPUTS("") is not True


def test_prompt_compiler_distinguishes_embedded_metadata_from_dictionary_items() -> None:
    item = load_public_fixture_bundle().specs[0]
    for specs in (
        {"id": "SPC.TEST", "input_mode": "t2v"},
        {"layer": "spec", "prompt_injection_allowed": False},
        item,
    ):
        assert ZSXPromptCompiler.VALIDATE_INPUTS(specs=json.dumps(specs)) is True

    for specs in (
        {"id": "D1.TEST"},
        {"layer": "element"},
        {"prompt_injection_allowed": True},
        {"id": "SPC.TEST", "field": "4.3_aspect_ratio"},
        {"id": "SPC.TEST", "prompt": "leak"},
        {**item, "metadata": {"id": "D1.TEST"}},
        {**item, "unknown": True},
    ):
        assert ZSXPromptCompiler.VALIDATE_INPUTS(specs=json.dumps(specs)) is not True


@pytest.mark.parametrize("output", ["prompt", "negative"])
@pytest.mark.parametrize("nested", [False, True])
def test_prompt_compiler_blocks_spec_ids_in_text_outputs(
    tmp_path: Path, output: str, nested: bool
) -> None:
    shot = {"prompt": "微笑", "negative": "", "params": {"aspect_ratio": "9:16"}}
    manifest = tmp_path / "shot.zsx-manifest.json"
    compiler = ZSXPromptCompiler()
    metadata = {"layer": "spec", "id": "SPC.TEST", "aspect_ratio": "9:16"}
    specs = json.dumps(
        {**load_public_fixture_bundle().specs[0], "metadata": metadata} if nested else metadata
    )
    manifest.write_text(json.dumps({"schemaVersion": "1.0.0", "shots": [shot]}), encoding="utf-8")
    prompt, negative, params, _, _ = compiler.compile_or_load("{}", "kling", specs, str(manifest))
    assert (prompt, negative) == ("微笑", "")
    assert json.loads(params) == shot["params"]

    shot[output] = "微笑SPC.TEST"
    manifest.write_text(json.dumps({"schemaVersion": "1.0.0", "shots": [shot]}), encoding="utf-8")
    with pytest.raises(ValueError, match="D4 spec ID"):
        compiler.compile_or_load("{}", "kling", specs, str(manifest))


def test_recipe_loader_exposes_i2v_force_lock() -> None:
    canonical, rules = ZSXRecipeLoader().load_recipe(
        "RCP.009", '["D1.ACT.EXPR.BASIC.JOY.smile_soft"]'
    )
    assert json.loads(canonical)["recipe_id"] == "RCP.009"
    assert json.loads(rules)["FORCE_LOCK"]["SPC_4_1_002(i2v)"] is True


def test_replay_t2v_and_flf2v_sample_workflows_without_node_dependency(tmp_path: Path) -> None:
    t2v_wf = json.loads(
        (COMFYUI_DIR / "workflows" / "t2v-precompiled-workflow.json").read_text(encoding="utf-8")
    )
    flf_wf = json.loads(
        (COMFYUI_DIR / "workflows" / "flf2v-control-pack-workflow.json").read_text(encoding="utf-8")
    )

    def compiler_inputs(wf: dict[str, Any], mode: str, element: str, path: Path) -> dict[str, Any]:
        selector, recipe, *_, compiler = wf["nodes"]
        for node in wf["nodes"]:
            assert node["type"] in NODE_CLASS_MAPPINGS
        (ids,) = ZSXElementSelector().select_elements(**selector["inputs"])
        assert element in json.loads(ids)
        assert recipe["inputs"]["element_ids"] == [str(selector["id"]), 0]
        canonical, locks = ZSXRecipeLoader().load_recipe(recipe["inputs"]["recipe_id"], ids)
        assert json.loads(canonical)["recipe_id"] is None
        assert json.loads(locks)["FORCE_LOCK"] == {}
        inputs = compiler["inputs"]
        assert inputs["canonical"] == [str(recipe["id"]), 0]
        assert json.loads(inputs["specs"])["input_mode"] == mode
        return {**inputs, "canonical": canonical, "precompiled_manifest_path": str(path)}

    # 1. Replay T2V workflow (no control pack required)
    manifest_file = tmp_path / "demo.zsx-manifest.json"
    manifest_file.write_text(
        json.dumps(
            {
                "schemaVersion": "1.0.0",
                "canExport": True,
                "shots": [
                    {
                        "shotId": "shot-1",
                        "targetModel": "kling",
                        "prompt": "一位二十出头的年轻人，嘴角轻轻上扬，眼神温柔地微笑",
                        "negative": "",
                        "params": {"aspect_ratio": "16:9", "duration": 5},
                        "warnings": [],
                        "blocked": [],
                    }
                ],
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )

    compiler = ZSXPromptCompiler()
    prompt, negative, params_json, warnings_json, blocked_json = compiler.compile_or_load(
        **compiler_inputs(t2v_wf, "t2v", "D1.ACT.EXPR.BASIC.JOY.smile_soft", manifest_file)
    )
    assert "嘴角轻轻上扬，眼神温柔地微笑" in prompt
    assert negative == ""
    assert json.loads(params_json)["aspect_ratio"] == "16:9"
    assert json.loads(warnings_json) == []
    assert json.loads(blocked_json) == []

    # 2. Replay FLF2V + OpenPose/Depth Control Pack workflow (real PNG decoding & tensor shape)
    pack_file = tmp_path / "demo.comfyui-control-pack.json"
    pack_file.write_text(
        json.dumps(_make_control_pack_bundle(54, 96, include_all_channels=True), ensure_ascii=False),
        encoding="utf-8",
    )

    pack_loader = ZSXControlPackLoader()
    pack_inputs = flf_wf["nodes"][2]["inputs"]
    assert pack_inputs["pack_path"] == flf_wf["nodes"][3]["inputs"]["precompiled_manifest_path"]
    for channel in ("first_frame", "last_frame", "openpose", "depth"):
        assert pack_inputs[f"require_{channel}"] is True
    first_t, last_t, pose_t, depth_t, summary_json = pack_loader.load_control_pack(
        **{**pack_inputs, "pack_path": str(pack_file)}
    )
    for tensor in (first_t, last_t, pose_t, depth_t):
        assert tuple(tensor.shape) == (1, 96, 54, 3)
        assert float(tensor.min()) >= 0.0
        assert float(tensor.max()) <= 1.0
    summary = json.loads(summary_json)
    assert summary["width"] == 54
    assert summary["height"] == 96
    assert summary["aspectRatio"] == "9:16"
    assert summary["targetModel"] == "kling"

    # Also test directory lookup & compiler reading .comfyui-control-pack.json directly
    _, _, _, _, dir_summary = pack_loader.load_control_pack(str(tmp_path), shot_id="shot-1")
    assert json.loads(dir_summary)["shotId"] == "shot-1"

    p2, n2, params2, _, blocked2 = compiler.compile_or_load(
        **compiler_inputs(flf_wf, "flf2v", "D3.MOVE.DOLLY.push_in", pack_file)
    )
    assert "嘴角轻轻上扬" in p2
    assert n2 == "blurry, low quality"
    assert json.loads(params2)["aspect_ratio"] == "9:16"
    assert json.loads(blocked2) == []


def test_fail_closed_probes_block_sampling_before_downstream_nodes(tmp_path: Path) -> None:
    compiler = ZSXPromptCompiler()
    pack_loader = ZSXControlPackLoader()

    # 1. Missing precompiled manifest raises explicit RuntimeError (never outputs silent empty string)
    with pytest.raises(RuntimeError, match="precompiled_manifest_path"):
        compiler.compile_or_load("{}", "kling", '{"input_mode":"t2v"}')

    # 2. Blocked shot in manifest MUST fail even if top-level canExport was tampered to True
    blocked_manifest = tmp_path / "blocked.zsx-manifest.json"
    blocked_manifest.write_text(
        json.dumps(
            {
                "schemaVersion": "1.0.0",
                "canExport": True,
                "shots": [
                    {
                        "shotId": "shot-1",
                        "targetModel": "kling",
                        "prompt": "",
                        "blocked": [{"ruleId": "D4_SPEC_IN_FREETEXT_FORBIDDEN", "message": "blocked"}],
                    }
                ],
            }
        ),
        encoding="utf-8",
    )
    with pytest.raises(ValueError, match="D4_SPEC_IN_FREETEXT_FORBIDDEN"):
        compiler.compile_or_load(
            "{}", "kling", '{"input_mode":"t2v"}', precompiled_manifest_path=str(blocked_manifest)
        )

    # 3. Version mismatch and target model mismatch MUST fail
    bad_ver_pack = tmp_path / "bad-ver.comfyui-control-pack.json"
    bad_ver_pack.write_text(
        json.dumps(_make_control_pack_bundle(schema_version="9.9.9")), encoding="utf-8"
    )
    with pytest.raises(ValueError, match="schemaVersion"):
        pack_loader.load_control_pack(str(bad_ver_pack))

    wrong_model_pack = tmp_path / "veo-pack.comfyui-control-pack.json"
    wrong_model_pack.write_text(
        json.dumps(_make_control_pack_bundle(target_model="veo")), encoding="utf-8"
    )
    with pytest.raises(ValueError, match="Model mismatch"):
        compiler.compile_or_load(
            "{}", "kling", '{"input_mode":"flf2v"}', precompiled_manifest_path=str(wrong_model_pack)
        )

    # 4. Corrupt PNG, missing required channel, dimension mismatch, path traversal, and remote URL blocked
    bad_png_bundle = _make_control_pack_bundle(54, 96)
    bad_png_bundle["shots"][0]["assets"]["first_frame"] = "data:image/png;base64,iVBORw0KGgo="
    bad_png_file = tmp_path / "bad-png.comfyui-control-pack.json"
    bad_png_file.write_text(json.dumps(bad_png_bundle), encoding="utf-8")
    with pytest.raises(ValueError, match="Corrupt PNG"):
        pack_loader.load_control_pack(str(bad_png_file), require_first_frame=True)

    missing_ch_bundle = _make_control_pack_bundle(54, 96, include_all_channels=False)
    missing_ch_file = tmp_path / "missing-ch.comfyui-control-pack.json"
    missing_ch_file.write_text(json.dumps(missing_ch_bundle), encoding="utf-8")
    with pytest.raises(ValueError, match="Required control-pack channel 'openpose'"):
        pack_loader.load_control_pack(str(missing_ch_file), require_openpose=True)

    dim_mismatch_bundle = _make_control_pack_bundle(54, 96)
    dim_mismatch_bundle["shots"][0]["assets"]["first_frame"] = _make_png_data_url(32, 32, (1, 2, 3))
    dim_mismatch_file = tmp_path / "dim-mismatch.comfyui-control-pack.json"
    dim_mismatch_file.write_text(json.dumps(dim_mismatch_bundle), encoding="utf-8")
    with pytest.raises(ValueError, match="dimensions 32x32 do not match"):
        pack_loader.load_control_pack(str(dim_mismatch_file), require_first_frame=True)

    traversal_bundle = _make_control_pack_bundle(54, 96)
    traversal_bundle["shots"][0]["assets"]["first_frame"] = "../../etc/passwd"
    traversal_file = tmp_path / "traversal.comfyui-control-pack.json"
    traversal_file.write_text(json.dumps(traversal_bundle), encoding="utf-8")
    with pytest.raises(ValueError, match="Path traversal blocked"):
        pack_loader.load_control_pack(str(traversal_file), require_first_frame=True)

    remote_bundle = _make_control_pack_bundle(54, 96)
    remote_bundle["shots"][0]["assets"]["first_frame"] = "https://example.com/evil.png"
    remote_file = tmp_path / "remote.comfyui-control-pack.json"
    remote_file.write_text(json.dumps(remote_bundle), encoding="utf-8")
    with pytest.raises(ValueError, match="Unsupported or disallowed URI scheme"):
        pack_loader.load_control_pack(str(remote_file), require_first_frame=True)

def test_b3_workflow_diagnostics_fixed_versions_and_missing_nodes() -> None:
    from comfyui.workflow_diagnostics import (
        FIXED_NODE_VERSIONS,
        KNOWN_TOOL_VERSIONS,
        detect_artifact_kind,
        diagnose_workflow_file,
    )

    assert KNOWN_TOOL_VERSIONS["comfyui"] == "0.3.40"
    assert FIXED_NODE_VERSIONS["ZSXPromptCompiler"] == "0.2.0-alpha"

    workflows_dir = COMFYUI_DIR / "workflows"
    t2v = diagnose_workflow_file(workflows_dir / "t2v-precompiled-workflow.json")
    assert t2v["artifactKind"] == "comfyui_workflow"
    assert t2v["format"] == "comfyui"
    assert t2v["formatVersion"] == "0.2.0-alpha"
    assert t2v["toolName"] == "ComfyUI"
    assert t2v["toolVersion"] == "0.2.0-alpha"
    assert t2v["compatibility"] == "compatible"
    assert t2v["executionPolicy"] == "parse_only"
    assert t2v["nodeVersions"]["ZSXElementSelector"] == "0.2.0-alpha"
    assert t2v["missingNodeTypes"] == []

    flf2v = diagnose_workflow_file(workflows_dir / "flf2v-control-pack-workflow.json")
    assert flf2v["artifactKind"] == "comfyui_workflow"
    assert flf2v["compatibility"] == "compatible"

    missing = diagnose_workflow_file(workflows_dir / "missing-node-diagnostics-workflow.json")
    assert missing["compatibility"] == "incompatible"
    assert missing["missingNodeTypes"] == ["NotInstalledCustomNode"]
    assert any("Missing node types" in w for w in missing["warnings"])
    assert missing["executionPolicy"] == "parse_only"
    assert any("parsed and diagnosed only" in n for n in missing["lossNotes"])

    unsafe = diagnose_workflow_text(
        json.dumps(
            {
                "id": "wf-unsafe",
                "version": "0.3.40",
                "description": "unsafe",
                "nodes": [
                    {"id": 1, "type": "ZSXElementSelector", "inputs": {}},
                    {"id": 2, "type": "ZSXPromptCompiler", "inputs": {}},
                    {"id": 3, "type": "PythonScript", "inputs": {}},
                ],
            }
        )
    )
    assert unsafe["compatibility"] == "incompatible"
    assert any("unsafe" in w for w in unsafe["warnings"])

    assert detect_artifact_kind("just a prompt") == "plain_text"
    assert detect_artifact_kind(json.dumps({"prompt": "p", "input_mode": "t2v", "params": {}})) == "api_request"
    assert detect_artifact_kind(json.dumps({"nodes": [], "edges": [], "version": "1"})) == "canvas"
    assert detect_artifact_kind(json.dumps({"schemaVersion": "1.0.0", "projectId": "p", "shots": [{"assets": {}}]})) == "comfyui_control_pack"
    assert detect_artifact_kind(json.dumps({"kind": "zsx-portable-media-pack", "entries": []})) == "media"
    assert detect_artifact_kind(json.dumps({"workflow": {"nodes": []}})) == "executable_request"
    plain = diagnose_workflow_text("just a prompt")
    assert plain["compatibility"] == "partial"
    assert plain["executionPolicy"] == "parse_only"


def test_workflow_diagnostics_distinguish_default_and_empty_node_registries() -> None:
    node = {"type": "ZSXPromptCompiler", "widgets_values": []}
    raw = json.dumps({"id": "wf", "nodes": [node, node]})
    assert diagnose_workflow_text(raw)["compatibility"] == "compatible"
    missing = diagnose_workflow_text(raw, available_node_types=[])
    assert missing["compatibility"] == "incompatible"
    assert missing["missingNodeTypes"] == ["ZSXPromptCompiler"]
    assert missing["executionPolicy"] == "parse_only"


@pytest.mark.parametrize(
    ("payload", "kind", "note"),
    [
        ({"id": "wf", "nodes": [{"type": "Other"}]}, "unknown", "no node or parameter metadata"),
        ({"workflow": {"nodes": []}}, "executable_request", "No nodes were found"),
        (
            {"id": "wf", "nodes": [{"type": "ZSXPromptCompiler", "inputs": []}]},
            "comfyui_workflow",
            "no declared inputs/widgets_values",
        ),
    ],
)
def test_incomplete_workflow_diagnostics_are_partial(
    payload: dict[str, Any], kind: str, note: str
) -> None:
    result = diagnose_workflow_text(json.dumps(payload))
    assert result["artifactKind"] == kind
    assert result["compatibility"] == "partial"
    assert any(note in loss for loss in result["lossNotes"])
    assert result["executionPolicy"] == "parse_only"
    if kind == "unknown":
        assert result["nodeTypes"] == []
        assert result["nodeVersions"] == {}
        assert result["missingNodeTypes"] == []
