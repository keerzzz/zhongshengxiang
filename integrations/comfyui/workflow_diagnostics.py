"""B3/T15: workflow artifact diagnostics for ZhongShengXiang ComfyUI imports.

Pure-Python, offline, read-only: parses and diagnoses imported artifacts WITHOUT executing
them. Distinguishes artifact purposes (plain text, API request, native project, media pack,
control pack, canvas, executable request, ComfyUI workflow) and reports fixed tool/node
versions, missing node types, compatibility and loss notes.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

KNOWN_TOOL_VERSIONS: dict[str, str] = {
    "comfyui": "0.3.40",
    "zsxComfyuiNodes": "0.2.0-alpha",
}

FIXED_NODE_VERSIONS: dict[str, str] = {
    "ZSXElementSelector": "0.2.0-alpha",
    "ZSXRecipeLoader": "0.2.0-alpha",
    "ZSXPromptCompiler": "0.2.0-alpha",
    "ZSXControlPackLoader": "0.2.0-alpha",
    "KSampler": "1.0.0",
    "CLIPTextEncode": "1.0.0",
    "VAEDecode": "1.0.0",
    "EmptyLatentImage": "1.0.0",
    "SaveAnimatedWEBP": "1.0.0",
    "CheckpointLoaderSimple": "1.0.0",
    "LoadImage": "1.0.0",
    "LoadImageMask": "1.0.0",
    "ImageScale": "1.0.0",
    "ControlNetApplyAdvanced": "1.0.0",
}

ARTIFACT_KINDS = (
    "plain_text",
    "api_request",
    "native_project",
    "media",
    "comfyui_control_pack",
    "canvas",
    "executable_request",
    "comfyui_workflow",
    "unknown",
)

UNSAFE_NODE_TYPES = {
    "ExecutionBlocker",
    "ScriptExecutor",
    "CustomScript",
    "PythonScript",
    "ShellCommand",
    "HTTPRequest",
}


# Required inputs from nodes.py. A source type denotes a link to its output 0.
_ZSX_EXAMPLE_INPUTS: dict[str, dict[str, str | None]] = {
    "ZSXElementSelector": {"dimension": None, "keyword": None},
    "ZSXRecipeLoader": {"recipe_id": None, "element_ids": "ZSXElementSelector"},
    "ZSXPromptCompiler": {"canonical": "ZSXRecipeLoader", "target_model": None, "specs": None},
    "ZSXControlPackLoader": {"pack_path": None},
}


def _example_node_id(value: Any) -> str | None:
    # JS trim also treats U+FEFF as whitespace. Keep nonblank IDs verbatim.
    if isinstance(value, str) and value.replace("\ufeff", "").strip():
        return value
    # Match Number.isSafeInteger in the Web importer. Larger IDs must be strings.
    if type(value) in (int, float) and abs(value) < 2**53 and value == int(value):
        return str(int(value))
    return None


def _diagnose_zsx_example(graph: dict[str, Any], loss_notes: list[str]) -> None:
    if (
        graph.get("version") != "0.2.0-alpha"
        or graph.get("id") not in (
            "zsx-comfyui-t2v-precompiled-v0.2-alpha",
            "zsx-comfyui-flf2v-control-pack-v0.2-alpha",
        )
        or not isinstance(graph.get("nodes"), list)
        or "links" in graph
        or "edges" in graph
    ):
        return

    # The compact legacy fixture shares the example ID and version but has no port metadata.
    nodes = graph["nodes"]
    sources: dict[str, str | None] = {}
    has_example_inputs = False
    for node in nodes:
        if not isinstance(node, dict):
            continue
        inputs = node.get("inputs")
        if "widgets_values" in node or isinstance(inputs, list):
            return
        kind = node.get("type")
        if isinstance(inputs, dict) and (
            (kind == "ZSXRecipeLoader" and "element_ids" in inputs)
            or (
                kind == "ZSXPromptCompiler"
                and ("canonical" in inputs or "specs" in inputs or "precompiled_manifest_path" in inputs)
            )
            or (kind == "ZSXControlPackLoader" and "pack_path" in inputs)
        ):
            has_example_inputs = True
        key = _example_node_id(node.get("id"))
        if key is not None:
            sources[key] = None if key in sources else kind
    if not has_example_inputs:
        return

    for index, node in enumerate(nodes):
        if not isinstance(node, dict):
            continue
        kind = node.get("type")
        if not isinstance(kind, str) or kind not in _ZSX_EXAMPLE_INPUTS:
            continue
        node_id = _example_node_id(node.get("id")) or f"at index {index}"
        target = f"Node {node_id} ({kind})"
        inputs = node["inputs"] if isinstance(node.get("inputs"), dict) else {}
        for key, source in _ZSX_EXAMPLE_INPUTS[kind].items():
            value = inputs.get(key)
            if value is None:
                loss_notes.append(f"{target} is missing required input {key}.")
                continue
            if not source:
                continue
            source_id = None
            if (
                isinstance(value, list)
                and len(value) == 2
                and type(value[1]) in (int, float)
                and value[1] == 0
            ):
                source_id = _example_node_id(value[0])
            if source_id is None or sources.get(source_id) != source:
                loss_notes.append(f"{target} input {key} must reference {source} output 0.")


def detect_artifact_kind(raw_text: str, file_name: str | None = None) -> str:
    """Detects artifact purpose by structure (never by file extension alone)."""
    del file_name
    trimmed = raw_text.strip()
    if not trimmed:
        return "unknown"
    if trimmed.startswith(("data:image/", "data:video/", "data:audio/")):
        return "media"
    try:
        parsed = json.loads(trimmed)
    except json.JSONDecodeError:
        return "unknown" if trimmed[:1] in "[{" else "plain_text"
    if not isinstance(parsed, dict):
        return "unknown"
    if parsed.get("kind") == "zsx-portable-media-pack":
        return "media"
    if (
        isinstance(parsed.get("schemaVersion"), str)
        and isinstance(parsed.get("projectId"), str)
        and isinstance(parsed.get("shots"), list)
        and any(isinstance(s, dict) and "assets" in s for s in parsed["shots"])
    ):
        return "comfyui_control_pack"
    if (
        isinstance(parsed.get("id"), str)
        and "characters" in parsed
        and "shots" in parsed
        and "timeline" in parsed
    ):
        return "native_project"
    nodes = parsed.get("nodes")
    if isinstance(parsed.get("id"), str) and isinstance(nodes, list):
        node_types = [n.get("type") for n in nodes if isinstance(n, dict) and isinstance(n.get("type"), str)]
        if any(t.startswith("ZSX") for t in node_types):
            return "comfyui_workflow"
        if node_types and isinstance(parsed.get("description"), str) and len(nodes) >= 3:
            return "comfyui_workflow"
        return "unknown"
    if isinstance(nodes, list) and isinstance(parsed.get("edges"), list) and "version" in parsed:
        return "canvas"
    if isinstance(parsed.get("assets"), list) and "edges" in parsed:
        return "canvas"
    if "prompt" in parsed and any(k in parsed for k in ("input_mode", "params", "targetModel")):
        return "api_request"
    if "workflow" in parsed or "prompt_graph" in parsed:
        return "executable_request"
    if "controlPack" in parsed or "control_pack" in parsed:
        return "comfyui_control_pack"
    if parsed.get("kind") in ("zsx-control-pack", "control-pack"):
        return "comfyui_control_pack"
    return "unknown"


def diagnose_workflow_text(
    raw_text: str,
    *,
    file_name: str | None = None,
    available_node_types: list[str] | None = None,
) -> dict[str, Any]:
    """Returns diagnostics for an imported artifact. Never executes anything."""
    artifact_kind = detect_artifact_kind(raw_text, file_name)
    warnings: list[str] = []
    loss_notes: list[str] = []
    node_types: list[str] = []
    node_versions: dict[str, str] = {}
    missing_node_types: list[str] = []
    fmt = "unknown"
    format_version: str | None = None
    tool_name: str | None = None
    tool_version: str | None = None

    if artifact_kind == "plain_text":
        loss_notes.append("Plain text has no structured workflow metadata; it cannot be executed.")
        return {
            "artifactKind": artifact_kind,
            "format": "unknown",
            "compatibility": "partial",
            "nodeTypes": node_types,
            "nodeVersions": node_versions,
            "missingNodeTypes": missing_node_types,
            "warnings": warnings,
            "lossNotes": loss_notes,
            "executionPolicy": "parse_only",
        }

    try:
        parsed = json.loads(raw_text)
    except json.JSONDecodeError:
        return {
            "artifactKind": "unknown",
            "format": "unknown",
            "compatibility": "incompatible",
            "nodeTypes": node_types,
            "nodeVersions": node_versions,
            "missingNodeTypes": missing_node_types,
            "warnings": ["Input is not valid JSON."],
            "lossNotes": loss_notes,
            "executionPolicy": "parse_only",
        }

    obj = parsed if isinstance(parsed, dict) and artifact_kind != "unknown" else {}
    if artifact_kind == "unknown":
        loss_notes.append("Artifact kind could not be recognized; no node or parameter metadata was read.")
    if artifact_kind == "native_project":
        fmt = "zsx"
        format_version = obj.get("version") if isinstance(obj.get("version"), str) else None
        loss_notes.append("Native project JSON imported as project data; no execution path.")
        return {
            "artifactKind": artifact_kind,
            "format": fmt,
            "formatVersion": format_version,
            "compatibility": "compatible",
            "nodeTypes": node_types,
            "nodeVersions": node_versions,
            "missingNodeTypes": missing_node_types,
            "warnings": warnings,
            "lossNotes": loss_notes,
            "executionPolicy": "parse_only",
        }

    if isinstance(obj.get("version"), str):
        format_version = obj["version"]
    elif isinstance(obj.get("formatVersion"), str):
        format_version = obj["formatVersion"]
    elif artifact_kind == "comfyui_control_pack" and isinstance(obj.get("schemaVersion"), str):
        format_version = obj["schemaVersion"]
    if isinstance(obj.get("toolName"), str):
        tool_name = obj["toolName"]
    elif isinstance(obj.get("tool"), str):
        tool_name = obj["tool"]
    if isinstance(obj.get("toolVersion"), str):
        tool_version = obj["toolVersion"]

    if artifact_kind in ("comfyui_workflow", "executable_request", "comfyui_control_pack"):
        fmt = "comfyui"
        tool_name = tool_name or "ComfyUI"
        tool_version = tool_version or format_version or "unknown"
    elif artifact_kind == "api_request":
        fmt = "zsx"
        tool_name = tool_name or "zsx-compiler"

    nodes = obj.get("nodes") if isinstance(obj.get("nodes"), list) else []
    available = set(FIXED_NODE_VERSIONS if available_node_types is None else available_node_types)
    missing_inputs = False
    for node in nodes:
        if not isinstance(node, dict) or not isinstance(node.get("type"), str):
            continue
        node_type = node["type"]
        if not isinstance(node.get("inputs"), dict) and "widgets_values" not in node:
            missing_inputs = True
        if node_type not in node_types:
            node_types.append(node_type)
        node_versions.setdefault(node_type, FIXED_NODE_VERSIONS.get(node_type, "unknown"))
        if node_type not in available and node_type not in missing_node_types:
            missing_node_types.append(node_type)
        if node_type in UNSAFE_NODE_TYPES:
            warnings.append(f"Node type {node_type} is flagged as unsafe and will not be executed.")
    if not node_types and artifact_kind in ("comfyui_workflow", "executable_request"):
        loss_notes.append("No nodes were found; workflow structure could not be mapped.")
    if missing_inputs:
        loss_notes.append("Some nodes have no declared inputs/widgets_values; those parameters are unknown.")
    if artifact_kind == "comfyui_workflow":
        _diagnose_zsx_example(obj, loss_notes)
    if missing_node_types:
        warnings.append(f"Missing node types: {', '.join(missing_node_types)}")
    if missing_node_types or any("unsafe" in w for w in warnings):
        compatibility = "incompatible"
    elif loss_notes:
        compatibility = "partial"
    else:
        compatibility = "compatible"

    if artifact_kind == "comfyui_control_pack":
        loss_notes.append("Control pack is a reference bundle only; importing it does not execute generation.")
    if artifact_kind == "canvas":
        loss_notes.append("Canvas JSON is treated as canvas data, not an executable workflow.")
    if artifact_kind == "api_request":
        loss_notes.append("API request JSON is a recorded request payload; it is never auto-dispatched on import.")
    if artifact_kind == "media":
        loss_notes.append("Media pack contains binary data only; no workflow execution.")
    if artifact_kind == "comfyui_workflow":
        loss_notes.append(
            "Workflow is parsed and diagnosed only; execution requires explicit approval and a compatible runtime."
        )

    return {
        "artifactKind": artifact_kind,
        "format": fmt,
        "formatVersion": format_version,
        "toolName": tool_name,
        "toolVersion": tool_version,
        "compatibility": compatibility,
        "nodeTypes": node_types,
        "nodeVersions": node_versions,
        "missingNodeTypes": missing_node_types,
        "warnings": warnings,
        "lossNotes": loss_notes,
        "executionPolicy": "parse_only",
    }


def diagnose_workflow_file(path: str | Path) -> dict[str, Any]:
    """Reads a workflow file from disk and returns diagnostics (never executes)."""
    file_path = Path(path)
    return diagnose_workflow_text(file_path.read_text(encoding="utf-8"), file_name=file_path.name)
