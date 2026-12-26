"""ZhongShengXiang (众生相) ComfyUI custom nodes (v0.2-alpha, G1 offline-first route).

Constraints:
- Zero Node.js dependency at import, initialization, or offline control-pack consumption.
- Zero PyTorch hard dependency (outputs ComfyUI-compatible [1, H, W, 3] float32 image tensors
  as numpy arrays, or torch tensors when ComfyUI's host environment provides torch).
- Fail-closed before downstream sampling on blocked shots, SPC.* leaks, corrupt/missing
  required control channels, path traversal, or unapproved live-compile requests.
"""

from __future__ import annotations

import base64
import io
import json
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, UnidentifiedImageError

from zhongshengxiang import LexiconStore, load_schema, validate_asset_detailed

CATEGORY = "ZhongShengXiang"
SUPPORTED_CONTROL_PACK_SCHEMA_VERSION = "1.0.0"


def _to_comfy_image_tensor(img: Image.Image) -> Any:
    rgb = img.convert("RGB")
    arr = np.asarray(rgb, dtype=np.float32) / 255.0
    batched = np.expand_dims(arr, axis=0)  # [1, H, W, 3]
    try:  # Optional ComfyUI host torch integration without hard dependency
        import torch  # type: ignore[import-not-found]

        return torch.from_numpy(batched)
    except ImportError:
        return batched


def _blank_placeholder_image(width: int = 64, height: int = 64) -> Any:
    img = Image.new("RGB", (max(1, width), max(1, height)), (0, 0, 0))
    return _to_comfy_image_tensor(img)


def _decode_safe_png_source(uri: str, base_dir: Path) -> Image.Image:
    trimmed = uri.strip()
    if not trimmed:
        raise ValueError("Empty control-pack image URI.")

    lower = trimmed.lower()
    if lower.startswith(("http://", "https://", "file://", "javascript:", "vbscript:", "ftp://")):
        raise ValueError(f"Unsupported or disallowed URI scheme in control pack: {trimmed[:48]!r}")

    if lower.startswith("data:image/png;base64,"):
        b64_payload = trimmed.split(",", 1)[1]
        try:
            raw_bytes = base64.b64decode(b64_payload, validate=True)
        except Exception as exc:
            raise ValueError(f"Invalid base64 PNG payload in control pack: {exc}") from exc
        try:
            img = Image.open(io.BytesIO(raw_bytes))
            img.load()
            return img
        except (UnidentifiedImageError, OSError) as exc:
            raise ValueError(f"Corrupt PNG data URL in control pack: {exc}") from exc

    if lower.startswith("data:"):
        raise ValueError("Only data:image/png;base64 data URLs are supported for inline control images.")

    # Safe local relative path strictly contained inside base_dir (blocks path traversal & abs paths)
    candidate = Path(trimmed)
    if candidate.is_absolute():
        raise ValueError(f"Absolute local paths are disallowed in control pack: {trimmed!r}")
    resolved_base = base_dir.resolve()
    resolved_target = (resolved_base / candidate).resolve()
    try:
        resolved_target.relative_to(resolved_base)
    except ValueError as exc:
        raise ValueError(f"Path traversal blocked in control pack reference: {trimmed!r}") from exc

    if not resolved_target.is_file():
        raise FileNotFoundError(f"Control pack image file not found: {candidate}")

    try:
        img = Image.open(resolved_target)
        img.load()
        return img
    except (UnidentifiedImageError, OSError) as exc:
        raise ValueError(f"Corrupt PNG image file {candidate}: {exc}") from exc


def _parse_aspect_ratio(ratio_text: str) -> float | None:
    parts = ratio_text.strip().split(":")
    if len(parts) != 2:
        return None
    try:
        w, h = float(parts[0]), float(parts[1])
    except ValueError:
        return None
    if w <= 0 or h <= 0:
        return None
    return w / h


class ZSXElementSelector:
    """Select standardized D1/D2/D3/SND immutable semantic element IDs offline."""

    CATEGORY = CATEGORY
    FUNCTION = "select_elements"
    RETURN_TYPES = ("ZSX_ELEMENT_IDS",)
    RETURN_NAMES = ("element_ids",)

    @classmethod
    def INPUT_TYPES(cls) -> dict[str, Any]:
        return {
            "required": {
                "dimension": (["ALL", "D1", "D2", "D3", "SND"], {"default": "ALL"}),
                "keyword": ("STRING", {"default": "", "multiline": False}),
            },
            "optional": {
                "limit": ("INT", {"default": 10, "min": 1, "max": 100}),
                "lexicon_path": ("STRING", {"default": ""}),
            },
        }

    @classmethod
    def VALIDATE_INPUTS(
        cls,
        dimension: str = "ALL",
        keyword: str = "",
        limit: int = 10,
        lexicon_path: str = "",
    ) -> bool | str:
        if dimension not in ("ALL", "D1", "D2", "D3", "SND"):
            return f"Invalid dimension: {dimension}"
        if limit < 1 or limit > 100:
            return "limit must be between 1 and 100"
        if lexicon_path.strip() and not Path(lexicon_path.strip()).exists():
            return f"Explicit lexicon_path does not exist: {lexicon_path}"
        return True

    def select_elements(
        self,
        dimension: str,
        keyword: str,
        limit: int = 10,
        lexicon_path: str = "",
    ) -> tuple[str]:
        store = LexiconStore(lexicon_path=lexicon_path.strip() or None)
        dim_filter = None if dimension == "ALL" else dimension
        matches = store.search_elements(keyword, dimension=dim_filter, limit=limit)
        ids = [
            str(item["id"])
            for item in matches
            if item.get("layer") == "element" and item.get("prompt_injection_allowed") is True
        ]
        return (json.dumps(ids, ensure_ascii=False),)


class ZSXRecipeLoader:
    """Load recipe metadata and FORCE_LOCK / FORBID constraints without bypassing layer isolation."""

    CATEGORY = CATEGORY
    FUNCTION = "load_recipe"
    RETURN_TYPES = ("ZSX_CANONICAL", "LOCK_RULES")
    RETURN_NAMES = ("canonical", "lock_rules")

    @classmethod
    def INPUT_TYPES(cls) -> dict[str, Any]:
        return {
            "required": {
                "recipe_id": ("STRING", {"default": ""}),
                "element_ids": ("ZSX_ELEMENT_IDS",),
            },
            "optional": {
                "lexicon_path": ("STRING", {"default": ""}),
            },
        }

    @classmethod
    def VALIDATE_INPUTS(
        cls,
        recipe_id: str = "",
        element_ids: str = "[]",
        lexicon_path: str = "",
    ) -> bool | str:
        if lexicon_path.strip() and not Path(lexicon_path.strip()).exists():
            return f"Explicit lexicon_path does not exist: {lexicon_path}"
        try:
            parsed = json.loads(element_ids) if isinstance(element_ids, str) else element_ids
        except json.JSONDecodeError as exc:
            return f"element_ids must be valid JSON array: {exc}"
        if not isinstance(parsed, list):
            return "element_ids must be a JSON array of element IDs"
        for item in parsed:
            if not isinstance(item, str) or item.startswith(("SPC.", "RCP.")):
                return f"Layer isolation violation: non-element ID {item!r} is forbidden in element_ids"
        return True

    def load_recipe(
        self,
        recipe_id: str,
        element_ids: str,
        lexicon_path: str = "",
    ) -> tuple[str, str]:
        validation = self.VALIDATE_INPUTS(recipe_id, element_ids, lexicon_path)
        if validation is not True:
            raise ValueError(str(validation))

        parsed_ids: list[str] = json.loads(element_ids) if isinstance(element_ids, str) else list(element_ids)
        store = LexiconStore(lexicon_path=lexicon_path.strip() or None)

        resolved_recipe = None
        if recipe_id.strip():
            resolved_recipe = store.get_recipe(recipe_id.strip())
            if resolved_recipe is None:
                raise ValueError(f"Recipe not found in lexicon: {recipe_id!r}")

        conflict_rules = (resolved_recipe or {}).get("conflict_rules") or {}
        lock_rules = {
            "FORCE_LOCK": conflict_rules.get("FORCE_LOCK", {}),
            "FORBID": conflict_rules.get("FORBID", []),
            "RECOMMEND_LOCK": conflict_rules.get("RECOMMEND_LOCK", []),
        }
        canonical = {
            "element_ids": parsed_ids,
            "recipe_id": resolved_recipe["id"] if resolved_recipe else None,
            "recipe_elements": resolved_recipe.get("elements") if resolved_recipe else None,
            "conflict_rules": lock_rules,
        }
        return (
            json.dumps(canonical, ensure_ascii=False),
            json.dumps(lock_rules, ensure_ascii=False),
        )


class ZSXPromptCompiler:
    """Consume precompiled ZhongShengXiang production artifacts in ComfyUI (G1 minimal alpha).

    Under G1 minimal route:
    - Live in-node compilation via Node.js is NOT enabled by default and NEVER launches Node/npx.
    - Consumes user-selected precompiled production manifest (.zsx-manifest.json or
      .comfyui-control-pack.json), strictly re-verifying non-blocked status, non-empty prompt,
      model match, and D4 spec isolation before passing anything downstream.
    """

    CATEGORY = CATEGORY
    FUNCTION = "compile_or_load"
    RETURN_TYPES = ("STRING", "STRING", "STRING", "STRING", "STRING")
    RETURN_NAMES = ("prompt", "negative", "params_json", "warnings", "blocked")

    @classmethod
    def INPUT_TYPES(cls) -> dict[str, Any]:
        return {
            "required": {
                "canonical": ("ZSX_CANONICAL",),
                "target_model": ("STRING", {"default": "kling"}),
                "specs": ("STRING", {"default": "{}", "multiline": True}),
            },
            "optional": {
                "precompiled_manifest_path": ("STRING", {"default": ""}),
                "shot_id": ("STRING", {"default": ""}),
            },
        }

    @classmethod
    def VALIDATE_INPUTS(
        cls,
        canonical: str = "{}",
        target_model: str = "kling",
        specs: str = "{}",
        precompiled_manifest_path: str = "",
        shot_id: str = "",
    ) -> bool | str:
        if not target_model.strip():
            return "target_model must be non-empty"
        try:
            parsed_specs = json.loads(specs) if isinstance(specs, str) else specs
        except json.JSONDecodeError as exc:
            return f"specs must be valid JSON: {exc}"
        if not isinstance(parsed_specs, dict):
            return "specs must be a JSON object"
        # Embedded metadata and dictionary items share id, layer and prompt_injection_allowed.
        metadata_fields = load_schema("spec_metadata")["properties"].keys()
        schema_kind = "spec_metadata" if parsed_specs.keys() <= metadata_fields else "spec_item"
        report = validate_asset_detailed(parsed_specs, schema_kind)
        if not report.valid:
            return f"Invalid D4 specs ({report.schema_file}): {'; '.join(report.errors)}"
        # SpecMetadataSchema enforces the SPC. prefix in a Zod refinement, absent from JSON Schema.
        metadata = parsed_specs if schema_kind == "spec_metadata" else parsed_specs.get("metadata", {})
        if "id" in metadata and not metadata["id"].startswith("SPC."):
            return "Invalid D4 specs: metadata id must start with SPC."
        return True

    def compile_or_load(
        self,
        canonical: str,
        target_model: str,
        specs: str,
        precompiled_manifest_path: str = "",
        shot_id: str = "",
    ) -> tuple[str, str, str, str, str]:
        validation = self.VALIDATE_INPUTS(
            canonical, target_model, specs, precompiled_manifest_path, shot_id
        )
        if validation is not True:
            raise ValueError(str(validation))

        manifest_str = precompiled_manifest_path.strip()
        if not manifest_str:
            raise RuntimeError(
                "ZSXPromptCompiler (v0.2-alpha G1 minimal route) requires an explicit "
                "precompiled_manifest_path (.zsx-manifest.json or .comfyui-control-pack.json) "
                "exported by ZhongShengXiang Web or @zsx/mcp. Live in-node Node.js compilation "
                "is disabled in alpha to avoid forcing Node as a ComfyUI host dependency."
            )

        manifest_file = Path(manifest_str)
        if not manifest_file.is_file():
            raise FileNotFoundError(f"Precompiled manifest file not found: {manifest_file}")

        raw = json.loads(manifest_file.read_text(encoding="utf-8"))
        if not isinstance(raw, dict):
            raise ValueError("Precompiled manifest must be a JSON object.")

        schema_ver = raw.get("schemaVersion")
        if schema_ver != SUPPORTED_CONTROL_PACK_SCHEMA_VERSION:
            raise ValueError(
                f"Unsupported manifest schemaVersion {schema_ver!r}; expected {SUPPORTED_CONTROL_PACK_SCHEMA_VERSION!r}."
            )

        # Never blindly trust self-reported canExport when blocked issues exist
        if raw.get("canExport") is False:
            raise ValueError("Precompiled manifest is marked canExport=false; sampling blocked.")

        shots = raw.get("shots")
        if not isinstance(shots, list) or not shots:
            raise ValueError("Precompiled manifest contains no shots.")

        selected_shot = None
        if shot_id.strip():
            for s in shots:
                if isinstance(s, dict) and s.get("shotId") == shot_id.strip():
                    selected_shot = s
                    break
            if selected_shot is None:
                raise ValueError(f"Shot {shot_id!r} not found in precompiled manifest.")
        else:
            selected_shot = shots[0]

        if not isinstance(selected_shot, dict):
            raise ValueError("Selected shot entry in manifest is invalid.")

        shot_model = selected_shot.get("targetModel") or selected_shot.get("model")
        if shot_model and shot_model != target_model.strip():
            raise ValueError(
                f"Model mismatch: manifest shot targets {shot_model!r}, node requested {target_model.strip()!r}."
            )

        # Support both .zsx-manifest.json (top-level prompt/blocked) and .comfyui-control-pack.json (assets.manifest)
        assets_manifest = (
            selected_shot.get("assets", {}).get("manifest")
            if isinstance(selected_shot.get("assets"), dict)
            else None
        )
        blocked_items = selected_shot.get("blocked")
        if blocked_items is None and isinstance(selected_shot.get("compileResult"), dict):
            blocked_items = selected_shot["compileResult"].get("blocked")
        if isinstance(blocked_items, list) and len(blocked_items) > 0:
            rule_ids = [
                str(b.get("ruleId", b)) if isinstance(b, dict) else str(b) for b in blocked_items
            ]
            raise ValueError(
                f"Fail-closed guardrail block prevents ComfyUI sampling: {', '.join(rule_ids)}"
            )

        if isinstance(assets_manifest, dict):
            prompt_text = assets_manifest.get("prompt")
            negative_text = assets_manifest.get("negative") or ""
            params_obj = assets_manifest.get("params") or {}
        else:
            prompt_text = selected_shot.get("prompt")
            negative_text = selected_shot.get("negative") or ""
            params_obj = selected_shot.get("params") or {}

        if not isinstance(prompt_text, str) or not prompt_text.strip():
            raise ValueError(
                "Fail-closed guard: precompiled shot prompt is empty; refusing to forward empty prompt to sampler."
            )

        # Keep both dictionary and embedded metadata IDs out of the two text outputs.
        parsed_specs = json.loads(specs) if isinstance(specs, str) else specs
        for spec_id in (parsed_specs.get("id"), parsed_specs.get("metadata", {}).get("id")):
            if spec_id and (spec_id in prompt_text or spec_id in str(negative_text)):
                raise ValueError(f"D4 spec ID {spec_id!r} leaked into compiled prompt; sampling blocked.")

        warnings_list = selected_shot.get("warnings") or []
        return (
            prompt_text,
            str(negative_text),
            json.dumps(params_obj, ensure_ascii=False),
            json.dumps(warnings_list, ensure_ascii=False),
            json.dumps([], ensure_ascii=False),
        )


class ZSXControlPackLoader:
    """Load real ZhongShengXiang Web `.comfyui-control-pack.json` channels into ComfyUI IMAGE tensors."""

    CATEGORY = CATEGORY
    FUNCTION = "load_control_pack"
    RETURN_TYPES = ("IMAGE", "IMAGE", "IMAGE", "IMAGE", "STRING")
    RETURN_NAMES = ("first_frame", "last_frame", "openpose", "depth", "manifest_json")

    @classmethod
    def INPUT_TYPES(cls) -> dict[str, Any]:
        return {
            "required": {
                "pack_path": ("STRING", {"default": ""}),
            },
            "optional": {
                "shot_id": ("STRING", {"default": ""}),
                "require_first_frame": ("BOOLEAN", {"default": False}),
                "require_last_frame": ("BOOLEAN", {"default": False}),
                "require_openpose": ("BOOLEAN", {"default": False}),
                "require_depth": ("BOOLEAN", {"default": False}),
            },
        }

    @classmethod
    def VALIDATE_INPUTS(
        cls,
        pack_path: str = "",
        shot_id: str = "",
        require_first_frame: bool = False,
        require_last_frame: bool = False,
        require_openpose: bool = False,
        require_depth: bool = False,
    ) -> bool | str:
        if not pack_path.strip():
            return "pack_path must point to a .comfyui-control-pack.json file or pack directory"
        target = Path(pack_path.strip())
        if not target.exists():
            return f"pack_path does not exist: {pack_path}"
        return True

    def load_control_pack(
        self,
        pack_path: str,
        shot_id: str = "",
        require_first_frame: bool = False,
        require_last_frame: bool = False,
        require_openpose: bool = False,
        require_depth: bool = False,
    ) -> tuple[Any, Any, Any, Any, str]:
        validation = self.VALIDATE_INPUTS(
            pack_path, shot_id, require_first_frame, require_last_frame, require_openpose, require_depth
        )
        if validation is not True:
            raise ValueError(str(validation))

        target = Path(pack_path.strip())
        if target.is_dir():
            candidates = sorted(target.glob("*.comfyui-control-pack.json"))
            if not candidates:
                raise FileNotFoundError(
                    f"No *.comfyui-control-pack.json found inside directory: {target}"
                )
            bundle_file = candidates[0]
        else:
            bundle_file = target

        raw = json.loads(bundle_file.read_text(encoding="utf-8"))
        if not isinstance(raw, dict):
            raise ValueError("Control pack file must be a JSON object.")
        if raw.get("schemaVersion") != SUPPORTED_CONTROL_PACK_SCHEMA_VERSION:
            raise ValueError(
                f"Unsupported control pack schemaVersion {raw.get('schemaVersion')!r}; expected {SUPPORTED_CONTROL_PACK_SCHEMA_VERSION!r}."
            )

        shots = raw.get("shots")
        if not isinstance(shots, list) or not shots:
            raise ValueError("Control pack contains no shots.")

        selected = None
        if shot_id.strip():
            for item in shots:
                if isinstance(item, dict) and item.get("shotId") == shot_id.strip():
                    selected = item
                    break
            if selected is None:
                raise ValueError(f"Shot {shot_id!r} not found in control pack.")
        else:
            selected = shots[0]

        if not isinstance(selected, dict) or not isinstance(selected.get("assets"), dict):
            raise ValueError("Selected control pack shot missing 'assets' object.")

        assets = selected["assets"]
        manifest = assets.get("manifest")
        if not isinstance(manifest, dict):
            raise ValueError("Selected control pack shot missing 'assets.manifest'.")

        if not isinstance(manifest.get("prompt"), str) or not manifest["prompt"].strip():
            raise ValueError(
                "Fail-closed guard: control pack shot has empty prompt (blocked or incomplete compilation)."
            )

        expected_w = manifest.get("width")
        expected_h = manifest.get("height")
        expected_ratio_str = manifest.get("aspectRatio") or selected.get("aspectRatio")
        expected_ratio = _parse_aspect_ratio(expected_ratio_str) if isinstance(expected_ratio_str, str) else None

        base_dir = bundle_file.parent
        channel_specs = (
            ("first_frame", require_first_frame),
            ("last_frame", require_last_frame),
            ("openpose", require_openpose),
            ("depth", require_depth),
        )
        decoded_tensors: dict[str, Any] = {}
        fallback_w = int(expected_w) if isinstance(expected_w, int) and expected_w > 0 else 64
        fallback_h = int(expected_h) if isinstance(expected_h, int) and expected_h > 0 else 64

        for key, is_required in channel_specs:
            uri = assets.get(key)
            if uri is None or (isinstance(uri, str) and not uri.strip()):
                if is_required:
                    raise ValueError(f"Required control-pack channel {key!r} is missing.")
                decoded_tensors[key] = _blank_placeholder_image(fallback_w, fallback_h)
                continue
            if not isinstance(uri, str):
                raise ValueError(f"Control-pack channel {key!r} must be a string URI or null.")

            img = _decode_safe_png_source(uri, base_dir)
            if isinstance(expected_w, int) and isinstance(expected_h, int):
                if img.width != expected_w or img.height != expected_h:
                    raise ValueError(
                        f"Control-pack channel {key!r} dimensions {img.width}x{img.height} "
                        f"do not match manifest {expected_w}x{expected_h}."
                    )
            elif expected_ratio is not None:
                actual_ratio = img.width / img.height
                if abs(actual_ratio - expected_ratio) / expected_ratio > 0.05:
                    raise ValueError(
                        f"Control-pack channel {key!r} aspect ratio {img.width}:{img.height} "
                        f"deviates from manifest aspectRatio {expected_ratio_str!r}."
                    )
            decoded_tensors[key] = _to_comfy_image_tensor(img)

        summary_manifest = {
            "schemaVersion": raw["schemaVersion"],
            "projectId": raw.get("projectId"),
            "shotId": selected.get("shotId"),
            "targetModel": selected.get("targetModel"),
            "inputMode": selected.get("inputMode"),
            "width": expected_w,
            "height": expected_h,
            "aspectRatio": expected_ratio_str,
            "prompt": manifest["prompt"],
            "negative": manifest.get("negative"),
            "params": manifest.get("params", {}),
        }
        return (
            decoded_tensors["first_frame"],
            decoded_tensors["last_frame"],
            decoded_tensors["openpose"],
            decoded_tensors["depth"],
            json.dumps(summary_manifest, ensure_ascii=False),
        )


NODE_CLASS_MAPPINGS: dict[str, type[Any]] = {
    "ZSXElementSelector": ZSXElementSelector,
    "ZSXRecipeLoader": ZSXRecipeLoader,
    "ZSXPromptCompiler": ZSXPromptCompiler,
    "ZSXControlPackLoader": ZSXControlPackLoader,
}

NODE_DISPLAY_NAME_MAPPINGS: dict[str, str] = {
    "ZSXElementSelector": "ZSX Element Selector (众生相选词)",
    "ZSXRecipeLoader": "ZSX Recipe Loader (众生相配方)",
    "ZSXPromptCompiler": "ZSX Prompt Compiler (众生相编译导入)",
    "ZSXControlPackLoader": "ZSX Control Pack Loader (众生相控制包)",
}
