"""Internal offline stylization pipeline enforcing RSK-BIZ-01 queue isolation and GB 45438 stamping."""

from __future__ import annotations

import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Sequence

from PIL import Image

from adt_worker_common import (
    DEFAULT_MODEL_LOCK_PATH,
    MediaComplianceReport,
    WhitelistedModelSpec,
    stamp_and_verify,
    validate_whitelisted_models,
)

INTERNAL_BATCH_QUEUES: frozenset[str] = frozenset(
    {
        "adt.internal.stylize.image",
        "adt.internal.stylize.voice",
        "adt.internal.stylize.motion",
    }
)

STYLIZE_ALLOWED_MODELS: frozenset[str] = frozenset(
    {
        "qwen-image-edit-2511",
        "wan2.2-animate-14b",
        "qwen3-tts-voicedesign",
        "ace-step-1.5",
    }
)

EXPRESSION_GRID_LABELS_3X2: tuple[str, ...] = (
    "happy",
    "angry",
    "sad",
    "surprised",
    "calm",
    "determined",
)


class PublicInferenceForbiddenError(PermissionError):
    """Raised if workers/stylize is invoked from any user-facing HTTP route or unapproved queue (RSK-BIZ-01)."""


class PedalboardUnavailableError(RuntimeError):
    """Raised when the isolated pedalboard CLI helper or Python DSP runner is absent on host."""


@dataclass(frozen=True, slots=True)
class StylizeJobSpec:
    job_id: str
    queue_name: str
    models: tuple[WhitelistedModelSpec, ...]
    seed: int
    prompt: str
    style_card_code: str


def prepare_internal_stylize_job(
    *,
    job_id: str,
    queue_name: str,
    model_keys: Sequence[str],
    seed: int,
    prompt: str,
    style_card_code: str,
    expose_public_endpoint: bool = False,
    lock_path: Path = DEFAULT_MODEL_LOCK_PATH,
) -> StylizeJobSpec:
    """Validate internal-only batch queue boundary (RSK-BIZ-01) and whitelisted models (RSK-LIC-02)."""
    if expose_public_endpoint or queue_name not in INTERNAL_BATCH_QUEUES:
        raise PublicInferenceForbiddenError(
            f"RSK-BIZ-01: workers/stylize is internal batch only; rejected queue='{queue_name}' public={expose_public_endpoint}"
        )
    if seed < 0 or not prompt.strip() or not style_card_code.strip():
        raise ValueError("Internal stylize job requires non-negative seed, prompt, and style_card_code")

    resolved_models = validate_whitelisted_models(
        model_keys,
        allowed_keys=STYLIZE_ALLOWED_MODELS,
        lock_path=lock_path,
    )
    return StylizeJobSpec(
        job_id=job_id,
        queue_name=queue_name,
        models=tuple(resolved_models),
        seed=seed,
        prompt=prompt.strip(),
        style_card_code=style_card_code.strip(),
    )


def split_expression_grid_3x2(
    sheet_path: str | Path,
    output_dir: str | Path,
    *,
    produce_id_prefix: str,
    labels: Sequence[str] = EXPRESSION_GRID_LABELS_3X2,
) -> dict[str, MediaComplianceReport]:
    """Slice a 3x2 expression sheet into 6 aligned crops and stamp each with GB 45438-2025 compliance."""
    if len(labels) != 6:
        raise ValueError(f"Expected exactly 6 expression labels for 3x2 sheet, got {len(labels)}")

    src = Path(sheet_path)
    out_root = Path(output_dir)
    out_root.mkdir(parents=True, exist_ok=True)
    raw_dir = out_root / "_raw_crops"
    raw_dir.mkdir(parents=True, exist_ok=True)

    reports: dict[str, MediaComplianceReport] = {}
    with Image.open(src) as sheet:
        sheet.load()
        cell_w = sheet.width // 3
        cell_h = sheet.height // 2
        if cell_w < 64 or cell_h < 64:
            raise ValueError(f"Expression sheet cell too small ({cell_w}x{cell_h}); minimum is 64x64")

        for idx, label in enumerate(labels):
            col = idx % 3
            row = idx // 3
            crop = sheet.crop((col * cell_w, row * cell_h, (col + 1) * cell_w, (row + 1) * cell_h))
            raw_crop_path = raw_dir / f"{label}.png"
            crop.save(raw_crop_path, format="PNG")
            final_crop_path = out_root / f"{label}.png"
            report = stamp_and_verify(
                raw_crop_path,
                final_crop_path,
                produce_id=f"{produce_id_prefix}-{label}",
                label_text="AI生成",
            )
            raw_crop_path.unlink(missing_ok=True)
            reports[label] = report

    shutil.rmtree(raw_dir, ignore_errors=True)
    return reports


def build_pedalboard_dsp_command(
    *,
    runner_bin: str,
    dsp_script_path: Path,
    input_wav: Path,
    output_wav: Path,
    preset_id: str,
) -> list[str]:
    """Build OS subprocess command for GPL-3.0 pedalboard DSP without importing pedalboard in Python worker."""
    return [
        runner_bin,
        str(dsp_script_path),
        "--input",
        str(input_wav),
        "--output",
        str(output_wav),
        "--preset",
        preset_id,
    ]


def run_pedalboard_dsp_subprocess(
    *,
    dsp_script_path: Path,
    input_wav: Path,
    output_wav: Path,
    preset_id: str,
    runner_bin: str = "adt-pedalboard-runner",
    timeout_s: int = 120,
) -> subprocess.CompletedProcess[str]:
    resolved_bin = shutil.which(runner_bin)
    if not resolved_bin:
        raise PedalboardUnavailableError(
            f"Isolated DSP runner '{runner_bin}' is not installed on host (GPL-3.0 boundary enforced)."
        )
    cmd = build_pedalboard_dsp_command(
        runner_bin=resolved_bin,
        dsp_script_path=dsp_script_path,
        input_wav=input_wav,
        output_wav=output_wav,
        preset_id=preset_id,
    )
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout_s)
    if proc.returncode != 0:
        raise RuntimeError(f"Pedalboard DSP subprocess failed ({proc.returncode}): {proc.stderr[-500:]}")
    return proc
