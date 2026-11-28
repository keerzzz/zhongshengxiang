"""3D VRM skeleton perspective camera projection to 2D OpenPose + isolated Blender subprocess runner."""

from __future__ import annotations

import math
import shutil
import subprocess
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw

from adt_core import build_camera_basis, project_point_to_ndc, resolve_effective_gate_mm

OPENPOSE_18_CONNECTIONS = [
    ("neck", "nose", (255, 0, 85)),
    ("nose", "r_eye", (255, 0, 170)),
    ("nose", "l_eye", (170, 0, 255)),
    ("neck", "r_shoulder", (255, 85, 0)),
    ("r_shoulder", "r_elbow", (255, 170, 0)),
    ("r_elbow", "r_wrist", (255, 255, 0)),
    ("neck", "l_shoulder", (170, 255, 0)),
    ("l_shoulder", "l_elbow", (85, 255, 0)),
    ("l_elbow", "l_wrist", (0, 255, 0)),
    ("neck", "r_hip", (0, 255, 85)),
    ("r_hip", "r_knee", (0, 255, 170)),
    ("r_knee", "r_ankle", (0, 255, 255)),
    ("neck", "l_hip", (0, 170, 255)),
    ("l_hip", "l_knee", (0, 85, 255)),
    ("l_knee", "l_ankle", (0, 0, 255)),
]


class BlenderUnavailableError(RuntimeError):
    """Raised when headless Blender is absent in the current execution host."""


def build_canonical_vrm_joints_3d(
    height_m: float = 1.68,
    head_to_body: float = 7.4,
    origin: tuple[float, float, float] = (0.0, 0.0, -2.0),
) -> dict[str, tuple[float, float, float]]:
    """Builds 3D VRM-aligned skeleton joints preserving true age-specific head-to-body ratio."""
    ox, oy, oz = origin
    head_h = height_m / max(head_to_body, 2.0)
    shoulder_y = oy + height_m - head_h * 1.18
    hip_y = oy + height_m * 0.50
    knee_y = oy + height_m * 0.25
    ankle_y = oy + 0.05
    shoulder_half = height_m * 0.13
    hip_half = height_m * 0.085
    nose_y = oy + height_m - head_h * 0.55

    return {
        "head_top": (ox, oy + height_m, oz),
        "nose": (ox, nose_y, oz + 0.08),
        "l_eye": (ox - 0.032, nose_y + 0.025, oz + 0.075),
        "r_eye": (ox + 0.032, nose_y + 0.025, oz + 0.075),
        "neck": (ox, oy + height_m - head_h * 1.05, oz),
        "l_shoulder": (ox - shoulder_half, shoulder_y, oz),
        "r_shoulder": (ox + shoulder_half, shoulder_y, oz),
        "l_elbow": (ox - shoulder_half * 1.25, (shoulder_y + hip_y) * 0.52, oz),
        "r_elbow": (ox + shoulder_half * 1.25, (shoulder_y + hip_y) * 0.52, oz),
        "l_wrist": (ox - shoulder_half * 1.32, hip_y - 0.03, oz + 0.04),
        "r_wrist": (ox + shoulder_half * 1.32, hip_y - 0.03, oz + 0.04),
        "l_hip": (ox - hip_half, hip_y, oz),
        "r_hip": (ox + hip_half, hip_y, oz),
        "l_knee": (ox - hip_half, knee_y, oz),
        "r_knee": (ox + hip_half, knee_y, oz),
        "l_ankle": (ox - hip_half, ankle_y, oz),
        "r_ankle": (ox + hip_half, ankle_y, oz),
    }


def project_joints_to_2d(
    joints_3d: dict[str, tuple[float, float, float]],
    *,
    cam_pos: list[float],
    look_at: list[float],
    roll_deg: float,
    focal_mm: float,
    sensor_mm: list[float],
    fit: str,
    width: int,
    height: int,
) -> dict[str, tuple[float, float] | None]:
    """Projects 3D world skeleton joints into exact pixel space using adt_core perspective intrinsics."""
    basis = build_camera_basis(cam_pos, look_at, roll_deg)
    eff_mm = resolve_effective_gate_mm(sensor_mm, fit, None)

    out: dict[str, tuple[float, float] | None] = {}
    for name, pt in joints_3d.items():
        proj = project_point_to_ndc([pt[0], pt[1], pt[2]], basis, focal_mm, eff_mm)
        if proj["z_cam"] <= 0.05:
            out[name] = None
            continue
        px = (float(proj["nx"]) * 0.5 + 0.5) * width
        py = (0.5 - float(proj["ny"]) * 0.5) * height
        out[name] = (px, py)
    return out


def render_openpose_2d_png(
    joints_2d: dict[str, tuple[float, float] | None],
    output_path: str | Path,
    width: int = 540,
    height: int = 960,
) -> Path:
    """Renders pure 2D OpenPose stick skeleton onto black background from projected 3D joints."""
    dst = Path(output_path)
    dst.parent.mkdir(parents=True, exist_ok=True)
    im = Image.new("RGB", (width, height), (0, 0, 0))
    draw = ImageDraw.Draw(im)
    line_w = max(3, round(min(width, height) * 0.011))
    joint_r = max(3, round(line_w * 0.85))

    for a, b, color in OPENPOSE_18_CONNECTIONS:
        pa = joints_2d.get(a)
        pb = joints_2d.get(b)
        if pa is not None and pb is not None:
            draw.line([pa, pb], fill=color, width=line_w)

    for name, pt in joints_2d.items():
        if name == "head_top" or pt is None:
            continue
        x, y = pt
        draw.ellipse((x - joint_r, y - joint_r, x + joint_r, y + joint_r), fill=(255, 255, 255))

    im.save(dst, format="PNG")
    return dst


def flip_scannet_normal_rx(rgba: bytearray | list[int]) -> None:
    """Flips X normal channel in-place (R -> 255 - R) to align with ControlNet ScanNet left-red convention."""
    for i in range(0, len(rgba), 4):
        rgba[i] = 255 - rgba[i]


def build_blender_subprocess_cmd(
    *,
    blender_bin: str = "blender",
    script_path: str | Path,
    extra_args: list[str] = (),
) -> list[str]:
    """Constructs isolated OS process CLI for headless Blender 4.2+ EGL GPU rendering (never imports bpy)."""
    return [
        blender_bin,
        "--background",
        "--factory-startup",
        "--python-exit-code",
        "1",
        "--python",
        str(script_path),
        "--",
        *extra_args,
    ]


def run_blender_render_subprocess(
    *,
    script_path: str | Path,
    extra_args: list[str] = (),
    timeout_s: int = 300,
) -> subprocess.CompletedProcess[str]:
    blender_bin = shutil.which("blender")
    if not blender_bin:
        raise BlenderUnavailableError("Blender 4.2+ binary not found on host; cannot run headless GPU render")
    cmd = build_blender_subprocess_cmd(
        blender_bin=blender_bin,
        script_path=script_path,
        extra_args=extra_args,
    )
    return subprocess.run(cmd, check=True, capture_output=True, text=True, timeout=timeout_s)
