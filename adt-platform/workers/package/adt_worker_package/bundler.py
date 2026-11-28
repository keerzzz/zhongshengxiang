"""Multi-format bundle packaging with GB 45438-2025 compliance, LICENSES/CREDITS & adt-manifest.json validation."""

from __future__ import annotations

import datetime as dt
import hashlib
import json
import os
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw, ImageFont

from adt_core import resolve_license
from adt_schema import validate_manifest
from adt_worker_common import DEFAULT_DEV_PRODUCER_CODE_27, stamp_and_verify

CJK_FONT_CANDIDATES = (
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Medium.ttc",
    "/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf",
)
MEDIA_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".mp4"}


@dataclass(frozen=True, slots=True)
class BundleMediaInput:
    source_path: Path
    archive_rel_path: str


@dataclass(frozen=True, slots=True)
class BundleBuildResult:
    zip_path: Path
    manifest: dict[str, Any]
    credits_generated: bool
    license_files: list[str]


def _sha256_file(path: Path) -> tuple[str, int]:
    h = hashlib.sha256()
    size = 0
    with path.open("rb") as f:
        while chunk := f.read(65536):
            h.update(chunk)
            size += len(chunk)
    return h.hexdigest(), size


def build_otio_timeline_dict(name: str, clips: list[dict[str, Any]], fps: float = 16.0) -> dict[str, Any]:
    """Builds standard OpenTimelineIO (.otio) JSON timeline without AGPL dependencies."""
    otio_clips = []
    for c in clips:
        duration_frames = int(c.get("frames", 81))
        otio_clips.append(
            {
                "OTIO_SCHEMA": "Clip.2",
                "name": str(c.get("name", "shot_01")),
                "source_range": {
                    "OTIO_SCHEMA": "TimeRange.1",
                    "start_time": {"OTIO_SCHEMA": "RationalTime.1", "value": 0.0, "rate": fps},
                    "duration": {"OTIO_SCHEMA": "RationalTime.1", "value": float(duration_frames), "rate": fps},
                },
                "media_reference": {
                    "OTIO_SCHEMA": "ExternalReference.1",
                    "target_url": str(c.get("media_path", "controls/shot_01.mp4")),
                },
                "metadata": {"adt": c.get("metadata", {})},
            }
        )

    return {
        "OTIO_SCHEMA": "Timeline.1",
        "name": name,
        "tracks": {
            "OTIO_SCHEMA": "Stack.1",
            "name": "tracks",
            "children": [
                {
                    "OTIO_SCHEMA": "Track.1",
                    "name": "V1-ControlWhitebox",
                    "kind": "Video",
                    "children": otio_clips,
                }
            ],
        },
    }


def generate_diagonal_watermark_preview(
    input_path: str | Path,
    output_path: str | Path,
    watermark_text: str = "众生相 ADT 预览版",
) -> Path:
    """Renders repeating diagonal semi-transparent watermark onto public preview thumbnails."""
    src = Path(input_path)
    dst = Path(output_path)
    dst.parent.mkdir(parents=True, exist_ok=True)

    font_path = next((p for p in CJK_FONT_CANDIDATES if os.path.isfile(p)), None)
    with Image.open(src) as img:
        base = img.convert("RGBA")
        w, h = base.size
        tile_size = max(180, min(w, h) // 3)
        tile = Image.new("RGBA", (tile_size, tile_size), (0, 0, 0, 0))
        font_sz = max(14, tile_size // 10)
        font = ImageFont.truetype(font_path, font_sz) if font_path else ImageFont.load_default()
        ImageDraw.Draw(tile).text((12, tile_size // 2 - font_sz // 2), watermark_text, font=font, fill=(255, 255, 255, 110))
        rotated = tile.rotate(30, expand=False)

        overlay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        for y in range(0, h, tile_size):
            for x in range(0, w, tile_size):
                overlay.paste(rotated, (x, y), rotated)

        composed = Image.alpha_composite(base, overlay)
        if dst.suffix.lower() in (".jpg", ".jpeg"):
            composed.convert("RGB").save(dst, format="JPEG", quality=88)
        else:
            composed.save(dst, format="PNG")
    return dst


def build_export_bundle(
    *,
    output_zip: str | Path,
    staging_dir: str | Path,
    bundle_format: str,
    produce_id: str,
    ingredients: list[dict[str, Any]],
    media_inputs: list[BundleMediaInput] = (),
    extra_json_files: dict[str, Any] | None = None,
    content_producer: str = DEFAULT_DEV_PRODUCER_CODE_27,
) -> BundleBuildResult:
    """
    Assembles a schema-validated export bundle:
    - Stamps & verifies all media artifacts via adt_worker_common.stamp_and_verify() (RSK-AIGC-01)
    - Emits LICENSES/<spdx>.txt + CREDITS.txt (whenever attribution required)
    - Validates root adt-manifest.json via adt_schema.validate_manifest()
    - Packages deterministic ZIP archive.
    """
    stage_root = Path(staging_dir)
    stage_root.mkdir(parents=True, exist_ok=True)
    zip_target = Path(output_zip)
    zip_target.parent.mkdir(parents=True, exist_ok=True)

    licenses = [item["license"] for item in ingredients if "license" in item]
    resolved_lic = resolve_license(licenses)

    manifest_files: list[dict[str, Any]] = []

    # 1. Stamp & verify every media artifact
    for item in media_inputs:
        rel = item.archive_rel_path.lstrip("/")
        out_file = stage_root / rel
        ext = out_file.suffix.lower()
        if ext in MEDIA_EXTENSIONS:
            stamp_and_verify(
                item.source_path,
                out_file,
                produce_id=produce_id,
                content_producer=content_producer,
            )
            verified = True
        else:
            out_file.parent.mkdir(parents=True, exist_ok=True)
            out_file.write_bytes(item.source_path.read_bytes())
            verified = False
        digest, size = _sha256_file(out_file)
        manifest_files.append({"path": rel, "sha256": digest, "bytes": size, "gb45438_verified": verified})

    # 2. Emit extra structured files (e.g., workflow.json, .otio timeline)
    for rel_path, payload in (extra_json_files or {}).items():
        clean_rel = rel_path.lstrip("/")
        dest = stage_root / clean_rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        text = payload if isinstance(payload, str) else json.dumps(payload, ensure_ascii=False, indent=2)
        dest.write_text(text, encoding="utf-8")
        digest, size = _sha256_file(dest)
        manifest_files.append({"path": clean_rel, "sha256": digest, "bytes": size, "gb45438_verified": False})

    # 3. LICENSES/ & CREDITS.txt
    lic_dir = stage_root / "LICENSES"
    lic_dir.mkdir(parents=True, exist_ok=True)
    license_files: list[str] = []
    seen_spdx: set[str] = set()
    for lic in licenses:
        spdx = str(lic.get("spdx", "CUSTOM")).replace("/", "-")
        if spdx in seen_spdx:
            continue
        seen_spdx.add(spdx)
        lic_rel = f"LICENSES/{spdx}.txt"
        lic_path = stage_root / lic_rel
        lic_path.write_text(
            f"SPDX: {lic.get('spdx')}\nURL: {lic.get('license_url', '')}\n"
            f"Commercial: {lic.get('commercial', '')}\nConditions: {', '.join(lic.get('conditions', []))}\n",
            encoding="utf-8",
        )
        digest, size = _sha256_file(lic_path)
        manifest_files.append({"path": lic_rel, "sha256": digest, "bytes": size, "gb45438_verified": False})
        license_files.append(lic_rel)

    credits_generated = False
    if resolved_lic["credit"] == "required" or resolved_lic["credit_texts"]:
        credits_path = stage_root / "CREDITS.txt"
        lines = ["Required Attributions (CC BY / Source Credits):", ""]
        for ctext in resolved_lic["credit_texts"] or ["参考模板来自 众生相 ADT 模板库"]:
            lines.append(f"- {ctext}")
        credits_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
        digest, size = _sha256_file(credits_path)
        manifest_files.append({"path": "CREDITS.txt", "sha256": digest, "bytes": size, "gb45438_verified": False})
        credits_generated = True

    manifest: dict[str, Any] = {
        "adt_version": "0.2",
        "bundle_format": bundle_format,
        "produce_id": produce_id,
        "created_at": dt.datetime.now(dt.timezone.utc).isoformat(),
        "ingredients": [
            {
                "id": item["id"],
                "sha256": item.get("sha256"),
                "spdx": item["license"]["spdx"],
            }
            for item in ingredients
        ],
        "license_resolved": resolved_lic,
        "files": manifest_files,
    }
    res = validate_manifest(manifest)
    if not res.ok:
        raise ValueError(f"adt-manifest.json failed validation: {res.errors}")

    manifest_path = stage_root / "adt-manifest.json"
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")

    with zipfile.ZipFile(zip_target, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for file_path in sorted(stage_root.rglob("*")):
            if file_path.is_file():
                zf.write(file_path, arcname=file_path.relative_to(stage_root).as_posix())

    return BundleBuildResult(
        zip_path=zip_target,
        manifest=manifest,
        credits_generated=credits_generated,
        license_files=license_files,
    )
