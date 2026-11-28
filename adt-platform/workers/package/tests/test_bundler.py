from __future__ import annotations

import json
import zipfile
from pathlib import Path

from PIL import Image

from adt_schema import validate_manifest
from adt_worker_common import verify_media_compliance
from adt_worker_package import (
    BundleMediaInput,
    build_export_bundle,
    build_otio_timeline_dict,
    generate_diagonal_watermark_preview,
)


def test_build_comfyui_and_otio_bundle_with_credits_and_gb45438_verification(tmp_path: Path) -> None:
    raw_depth = tmp_path / "raw_depth.png"
    Image.new("I;16", (540, 960), 32768).save(raw_depth)

    ingredients = [
        {
            "id": "adt:character:xiaoman:1",
            "sha256": "a" * 64,
            "license": {
                "spdx": "CC-BY-4.0",
                "license_url": "https://creativecommons.org/licenses/by/4.0/",
                "commercial": "allowed",
                "redistribute": True,
                "modification": "allowed",
                "credit": "required",
                "credit_text": "参考模板来自 众生相 ADT 模板库",
                "conditions": ["attribution"],
            },
        }
    ]
    otio_doc = build_otio_timeline_dict(
        "shot-seq-01",
        [{"name": "S01", "frames": 81, "media_path": "controls/depth_16bit.png"}],
    )

    zip_path = tmp_path / "bundle.zip"
    staging_dir = tmp_path / "staging"
    res = build_export_bundle(
        output_zip=zip_path,
        staging_dir=staging_dir,
        bundle_format="comfyui_pack",
        produce_id="ADT-20261128-000123",
        ingredients=ingredients,
        media_inputs=[BundleMediaInput(source_path=raw_depth, archive_rel_path="controls/depth_16bit.png")],
        extra_json_files={"timeline.otio": otio_doc},
    )

    assert res.credits_generated is True
    assert validate_manifest(res.manifest).ok is True

    extract_dir = tmp_path / "unzipped"
    with zipfile.ZipFile(zip_path, "r") as zf:
        names = set(zf.namelist())
        assert "adt-manifest.json" in names
        assert "CREDITS.txt" in names
        assert "LICENSES/CC-BY-4.0.txt" in names
        assert "controls/depth_16bit.png" in names
        assert "timeline.otio" in names
        zf.extractall(extract_dir)

    extracted_manifest = json.loads((extract_dir / "adt-manifest.json").read_text(encoding="utf-8"))
    assert extracted_manifest["produce_id"] == "ADT-20261128-000123"
    report = verify_media_compliance(extract_dir / "controls/depth_16bit.png")
    assert report.aigc_count == 1
    assert report.aigc_payload["AIGC"]["Label"] == "1"


def test_diagonal_watermark_preview_alters_image(tmp_path: Path) -> None:
    src = tmp_path / "src.png"
    dst = tmp_path / "preview.png"
    Image.new("RGB", (540, 540), (30, 40, 50)).save(src)
    generate_diagonal_watermark_preview(src, dst)
    assert dst.is_file()
    with Image.open(dst) as im:
        extrema = im.convert("L").getextrema()
        assert extrema[1] > extrema[0]
