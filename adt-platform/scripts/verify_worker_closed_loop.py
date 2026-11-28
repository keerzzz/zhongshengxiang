#!/usr/bin/env python3
"""End-to-end closed-loop verification across all 6 Python workers (render -> stylize -> annotate -> decompose -> package -> common)."""
from __future__ import annotations

import json
import tempfile
import zipfile
from pathlib import Path

from PIL import Image

from adt_schema import validate_manifest
from adt_worker_annotate import AutoQcInput, evaluate_auto_qc, l2_normalize_768
from adt_worker_common import verify_media_compliance
from adt_worker_decompose import DecomposeInput, run_decompose_pipeline
from adt_worker_package import BundleMediaInput, build_export_bundle, build_otio_timeline_dict
from adt_worker_render import (
    build_canonical_vrm_joints_3d,
    flip_scannet_normal_rx,
    generate_44_human_body_presets,
    project_joints_to_2d,
    render_openpose_2d_png,
)
from adt_worker_stylize import prepare_internal_stylize_job, split_expression_grid_3x2


def main() -> None:
    with tempfile.TemporaryDirectory(prefix="adt-worker-loop-") as tmp:
        root = Path(tmp)

        # 1. workers/render: 44-grid presets + 3D child VRM projection -> OpenPose PNG + ScanNet R(X) normal flip
        presets = generate_44_human_body_presets()
        assert len(presets) == 44, f"Expected 44 body presets, got {len(presets)}"
        child_joints_3d = build_canonical_vrm_joints_3d(height_m=1.05, head_to_body=5.2)
        projected = project_joints_to_2d(
            child_joints_3d,
            cam_pos=[0.0, 0.85, 0.45],
            look_at=[0.0, 0.85, -2.0],
            roll_deg=0.0,
            focal_mm=35.0,
            sensor_mm=[36.0, 24.0],
            fit="vertical_crop_9x16",
            width=540,
            height=960,
        )
        openpose_raw = root / "render" / "child_openpose_raw.png"
        render_openpose_2d_png(projected, openpose_raw, width=540, height=960)
        assert openpose_raw.is_file()
        nrm_rgba = bytearray([10, 128, 255, 255])
        flip_scannet_normal_rx(nrm_rgba)
        assert list(nrm_rgba) == [245, 128, 255, 255]

        # 2. workers/stylize: internal queue & model lock + 3x2 grid split with GB 45438-2025 stamping
        job = prepare_internal_stylize_job(
            job_id="STY-LOOP-001",
            queue_name="adt.internal.stylize.image",
            model_keys=["qwen-image-edit-2511"],
            seed=7,
            prompt="children storybook watercolor",
            style_card_code="ST-WC-01",
        )
        assert job.models[0].license == "Apache-2.0"
        sheet_path = root / "stylize" / "sheet.png"
        sheet_path.parent.mkdir(parents=True, exist_ok=True)
        Image.new("RGB", (900, 600), (145, 150, 160)).save(sheet_path, format="PNG")
        crops_dir = root / "stylize" / "crops"
        reports = split_expression_grid_3x2(sheet_path, crops_dir, produce_id_prefix="PRD-LOOP-STY")
        assert len(reports) == 6

        # 3. workers/annotate: Auto-QC on stamped crop + child proportions & 768-dim embedding normalization
        happy_crop = crops_dir / "happy.png"
        qc_res = evaluate_auto_qc(
            AutoQcInput(
                age_band="child",
                head_to_body=5.2,
                eye_line_ratio=0.56,
                left_fingers=5,
                right_fingers=5,
                media_path=happy_crop,
            )
        )
        assert qc_res.status == "pass" and qc_res.aigc_metadata_ok is True
        vec_768 = l2_normalize_768([1.0 if i < 4 else 0.0 for i in range(768)])
        assert abs(sum(v * v for v in vec_768) - 1.0) < 1e-6

        # 4. workers/decompose: adult consented + minor privacy downgrade check
        dec_minor = run_decompose_pipeline(
            DecomposeInput(
                job_id="DEC-LOOP-MINOR",
                owner_user_id="usr_pro_loop",
                image_width=1080,
                image_height=1920,
                consent_declared=True,
                suspected_minor=True,
                estimated_age_band="child",
                rgba_layer_uris=("s3://private/should_be_stripped.png",),
                appearance_summary="should be stripped",
            )
        )
        assert dec_minor.privacy_downgraded is True
        assert dec_minor.rgba_layers == () and dec_minor.appearance_summary is None
        assert dec_minor.camera_derived["rule_version"] == "adt-shot-rules@0.2"

        # 5. workers/package + workers/common: package bundle, verify ZIP, manifest, CREDITS & GB 45438 readback
        otio = build_otio_timeline_dict("loop_seq", [{"name": "shot_01", "frames": 81, "media_path": "controls/openpose.png"}])
        bundle_zip = root / "dist" / "closed_loop_bundle.zip"
        bundle_res = build_export_bundle(
            output_zip=bundle_zip,
            staging_dir=root / "staging",
            bundle_format="comfyui_zip",
            produce_id="ADT-20261128-000001",
            ingredients=[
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
            ],
            media_inputs=[
                BundleMediaInput(source_path=openpose_raw, archive_rel_path="controls/openpose.png"),
                BundleMediaInput(source_path=happy_crop, archive_rel_path="expressions/happy.png"),
            ],
            extra_json_files={"timeline.otio": otio},
        )
        assert bundle_res.credits_generated is True
        assert validate_manifest(bundle_res.manifest).ok

        # Extract packaged media and independently run GB 45438-2025 compliance readback
        extract_dir = root / "unzipped"
        with zipfile.ZipFile(bundle_zip, "r") as zf:
            names = set(zf.namelist())
            for req in ("adt-manifest.json", "CREDITS.txt", "LICENSES/CC-BY-4.0.txt", "timeline.otio", "controls/openpose.png", "expressions/happy.png"):
                assert req in names, f"Missing packaged entry {req}"
            zf.extractall(extract_dir)
        rep1 = verify_media_compliance(extract_dir / "controls/openpose.png")
        rep2 = verify_media_compliance(extract_dir / "expressions/happy.png")
        assert rep1.aigc_count == 1 and rep1.aigc_payload["AIGC"]["ProduceID"] == "ADT-20261128-000001"
        assert rep2.aigc_count == 1 and json.loads(json.dumps(rep2.aigc_payload))["AIGC"]["Label"] == "1"

    print("[verify_worker_closed_loop] PASSED: render -> stylize -> annotate -> decompose -> package -> common GB45438 verified.")


if __name__ == "__main__":
    main()
