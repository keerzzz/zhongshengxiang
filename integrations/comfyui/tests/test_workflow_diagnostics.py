"""Read-only import diagnostics for the shipped ZSX example workflows."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

import pytest

COMFYUI_DIR = Path(__file__).resolve().parents[1]
for directory in (COMFYUI_DIR.parent / "python" / "src", COMFYUI_DIR.parent):
    if str(directory) not in sys.path:
        sys.path.insert(0, str(directory))

from comfyui import NODE_CLASS_MAPPINGS  # noqa: E402
from comfyui.workflow_diagnostics import diagnose_workflow_text  # noqa: E402


def example(name: str = "t2v-precompiled") -> dict[str, Any]:
    path = COMFYUI_DIR / "workflows" / f"{name}-workflow.json"
    return json.loads(path.read_text(encoding="utf-8"))


def diagnose(graph: dict[str, Any], **options: Any) -> dict[str, Any]:
    result = diagnose_workflow_text(json.dumps(graph), **options)
    assert result["executionPolicy"] == "parse_only"
    return result


@pytest.mark.parametrize("name", ["t2v-precompiled", "flf2v-control-pack"])
def test_each_declared_required_input(name: str) -> None:
    graph = example(name)
    assert diagnose(graph)["compatibility"] == "compatible"
    classes = {str(node["id"]): NODE_CLASS_MAPPINGS[node["type"]] for node in graph["nodes"]}
    for node in graph["nodes"]:
        cls = classes[str(node["id"])]
        for key, declaration in cls.INPUT_TYPES()["required"].items():
            saved = node["inputs"].pop(key)
            if isinstance(saved, list):
                upstream_id, port = saved
                assert classes[str(upstream_id)].RETURN_TYPES[port] == declaration[0]
            result = diagnose(graph)
            assert result["compatibility"] == "partial"
            assert result["lossNotes"][0] == (
                f"Node {node['id']} ({node['type']}) is missing required input {key}."
            )
            node["inputs"][key] = saved


def test_mixed_ids_empty_literals_and_omitted_options() -> None:
    graph = example()
    selector, recipe, compiler = graph["nodes"]
    selector.update(id="0", inputs={"dimension": "ALL", "keyword": ""})
    recipe.update(id=" loader ", inputs={"recipe_id": "", "element_ids": [0, 0]})
    compiler["inputs"] = {"canonical": [" loader ", 0], "target_model": "kling", "specs": "{}"}
    graph["nodes"].reverse()
    assert diagnose(graph)["compatibility"] == "compatible"
    compiler["inputs"]["canonical"] = ["loader", 0]
    assert diagnose(graph)["compatibility"] == "partial"


@pytest.mark.parametrize("link", [[99, 0], [1, 0], [2, 1], [2, False], [2, "0"], [2], [2, 0, 0], "2"])
def test_broken_links(link: Any) -> None:
    graph = example()
    graph["nodes"][1]["inputs"]["element_ids"] = ["missing", 0]
    graph["nodes"][2]["inputs"]["canonical"] = link
    result = diagnose(graph)
    assert result["compatibility"] == "partial"
    assert result["lossNotes"][:2] == [
        "Node 2 (ZSXRecipeLoader) input element_ids must reference ZSXElementSelector output 0.",
        "Node 3 (ZSXPromptCompiler) input canonical must reference ZSXRecipeLoader output 0.",
    ]


def test_source_ids_require_a_unique_explicit_string_or_safe_integer() -> None:
    graph = example()
    selector, recipe, _ = graph["nodes"]
    del selector["id"]
    assert diagnose(graph)["compatibility"] == "partial"
    blank_ids = ("", " ", *"\u001c\u001d\u001e\u001f\u0085\ufeff", "\u0085 \ufeff")
    for invalid in (True, *blank_ids, 1e-7, 2**53):
        selector["id"] = invalid
        recipe["inputs"]["element_ids"] = [invalid, 0]
        assert diagnose(graph)["compatibility"] == "partial"
    selector["id"] = 1
    graph["nodes"].append({**selector, "id": "1"})
    recipe["inputs"]["element_ids"] = [1, 0]
    assert diagnose(graph)["compatibility"] == "partial"


def test_missing_id_reports_original_array_index() -> None:
    graph = example()
    compiler = graph["nodes"][2]
    del compiler["id"], compiler["inputs"]["specs"]
    graph["nodes"].insert(0, None)
    assert (
        "Node at index 3 (ZSXPromptCompiler) is missing required input specs."
        in diagnose(graph)["lossNotes"]
    )


def test_preserves_other_formats_and_simplified_same_id_fixture() -> None:
    graph = example()
    graph["nodes"][2]["inputs"]["specs"] = None
    assert diagnose(graph)["compatibility"] == "partial"
    for extra in ({"version": "0.3.40"}, {"id": "other"}, {"links": []}, {"edges": []}):
        assert diagnose({**graph, **extra})["compatibility"] == "compatible"
    graph["nodes"][2].update(inputs=[], widgets_values=[])
    assert diagnose(graph)["compatibility"] == "compatible"
    graph = example()
    for node, key in zip(graph["nodes"], ("dimension", "recipe_id", "target_model")):
        node["inputs"] = {key: node["inputs"][key]}
    assert diagnose(graph)["compatibility"] == "compatible"


def test_incompatible_precedes_partial() -> None:
    graph = example()
    del graph["nodes"][2]["inputs"]["specs"]
    assert diagnose(graph, available_node_types=[])["compatibility"] == "incompatible"
    graph["nodes"].append({"id": 4, "type": "PythonScript", "inputs": {}})
    result = diagnose(graph, available_node_types=[node["type"] for node in graph["nodes"]])
    assert result["compatibility"] == "incompatible"
    assert "specs" in result["lossNotes"][0]
