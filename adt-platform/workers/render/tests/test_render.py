from __future__ import annotations

from pathlib import Path

import pytest
from PIL import Image

from adt_worker_common import stamp_and_verify
from adt_worker_render import (
    BlenderUnavailableError,
    build_blender_subprocess_cmd,
    build_canonical_vrm_joints_3d,
    flip_scannet_normal_rx,
    generate_44_human_body_presets,
    project_joints_to_2d,
    render_openpose_2d_png,
    run_blender_render_subprocess,
)


def test_44_human_body_presets_enforce_rsk_min_01() -> None:
    presets = generate_44_human_body_presets()
    assert len(presets) == 44
    assert len({p.body_id for p in presets}) == 44

    for p in presets:
        if p.age_band in ("infant", "child"):
            assert p.body_type != "strong"


def test_3d_skeleton_projection_preserves_child_4yo_head_ratio(tmp_path: Path) -> None:
    child_3d = build_canonical_vrm_joints_3d(height_m=1.05, head_to_body=5.2)
    adult_3d = build_canonical_vrm_joints_3d(height_m=1.70, head_to_body=7.5)

    child_2d = project_joints_to_2d(
        child_3d,
        cam_pos=[0.0, 0.85, 0.25],
        look_at=[0.0, 0.55, -2.0],
        roll_deg=0.0,
        focal_mm=35.0,
        sensor_mm=[36.0, 24.0],
        fit="vertical_crop_9x16",
        width=540,
        height=960,
    )
    adult_2d = project_joints_to_2d(
        adult_3d,
        cam_pos=[0.0, 0.85, 0.45],
        look_at=[0.0, 0.85, -2.0],
        roll_deg=0.0,
        focal_mm=35.0,
        sensor_mm=[36.0, 24.0],
        fit="vertical_crop_9x16",
        width=540,
        height=960,
    )

    c_head_h = abs(child_2d["neck"][1] - child_2d["head_top"][1])
    c_body_h = abs(child_2d["l_ankle"][1] - child_2d["head_top"][1])
    a_head_h = abs(adult_2d["neck"][1] - adult_2d["head_top"][1])
    a_body_h = abs(adult_2d["l_ankle"][1] - adult_2d["head_top"][1])

    # Projected child head ratio must be meaningfully larger (smaller head-to-body) than adult
    child_htb = c_body_h / c_head_h
    adult_htb = a_body_h / a_head_h
    assert child_htb < 6.0
    assert adult_htb > 6.8
    assert adult_htb - child_htb > 1.5

    raw_pose = tmp_path / "pose_raw.png"
    final_pose = tmp_path / "pose_labeled.png"
    render_openpose_2d_png(child_2d, raw_pose)
    rep = stamp_and_verify(raw_pose, final_pose, produce_id="ADT-20261128-POSE01")
    assert rep.aigc_count == 1
    with Image.open(final_pose) as im:
        assert im.size == (540, 960)


def test_blender_gpl_process_isolation_and_normal_flip(tmp_path: Path) -> None:
    cmd = build_blender_subprocess_cmd(script_path=tmp_path / "render_ego.py", extra_args=["--shot", "S01"])
    assert "--background" in cmd
    assert "--python" in cmd

    buf = bytearray([0, 128, 128, 255])
    flip_scannet_normal_rx(buf)
    assert buf[0] == 255

    # Only run missing-binary guard check when blender isn't installed
    import shutil

    if not shutil.which("blender"):
        with pytest.raises(BlenderUnavailableError):
            run_blender_render_subprocess(script_path=tmp_path / "missing.py")
