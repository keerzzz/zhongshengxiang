from __future__ import annotations

from pathlib import Path

from PIL import Image
import pytest

from adt_worker_common import ModelPolicyError, verify_media_compliance
from adt_worker_stylize import (
    PedalboardUnavailableError,
    PublicInferenceForbiddenError,
    build_pedalboard_dsp_command,
    prepare_internal_stylize_job,
    run_pedalboard_dsp_subprocess,
    split_expression_grid_3x2,
)


def test_internal_stylize_job_enforces_rsk_biz_01_and_rsk_lic_02() -> None:
    job = prepare_internal_stylize_job(
        job_id="STY-20261128-001",
        queue_name="adt.internal.stylize.image",
        model_keys=["qwen-image-edit-2511"],
        seed=42,
        prompt="anime style girl holding umbrella",
        style_card_code="ST-ANIME-01",
    )
    assert job.models[0].license == "Apache-2.0"

    with pytest.raises(PublicInferenceForbiddenError, match="RSK-BIZ-01"):
        prepare_internal_stylize_job(
            job_id="STY-20261128-002",
            queue_name="adt.internal.stylize.image",
            model_keys=["qwen-image-edit-2511"],
            seed=42,
            prompt="bad",
            style_card_code="ST-ANIME-01",
            expose_public_endpoint=True,
        )

    with pytest.raises(PublicInferenceForbiddenError, match="RSK-BIZ-01"):
        prepare_internal_stylize_job(
            job_id="STY-20261128-003",
            queue_name="adt.public.inference",
            model_keys=["qwen-image-edit-2511"],
            seed=42,
            prompt="bad",
            style_card_code="ST-ANIME-01",
        )

    with pytest.raises(ModelPolicyError, match="RSK-LIC-02"):
        prepare_internal_stylize_job(
            job_id="STY-20261128-004",
            queue_name="adt.internal.stylize.image",
            model_keys=["qwen-image-2.1"],
            seed=42,
            prompt="bad",
            style_card_code="ST-ANIME-01",
        )


def test_split_expression_grid_3x2_stamps_gb45438_on_all_6_crops(tmp_path: Path) -> None:
    sheet_path = tmp_path / "sheet_3x2.png"
    sheet = Image.new("RGB", (900, 600), (140, 145, 155))
    sheet.save(sheet_path, format="PNG")

    out_dir = tmp_path / "crops"
    reports = split_expression_grid_3x2(sheet_path, out_dir, produce_id_prefix="PRD-STY-GRID")
    assert len(reports) == 6
    for label, report in reports.items():
        assert report.aigc_count == 1
        verified = verify_media_compliance(out_dir / f"{label}.png")
        assert verified.width == 300
        assert verified.height == 300
        assert verified.aigc_payload["AIGC"]["Label"] == "1"


def test_pedalboard_gpl_subprocess_boundary(tmp_path: Path) -> None:
    cmd = build_pedalboard_dsp_command(
        runner_bin="/usr/local/bin/adt-pedalboard-runner",
        dsp_script_path=tmp_path / "fx.py",
        input_wav=tmp_path / "in.wav",
        output_wav=tmp_path / "out.wav",
        preset_id="mech_robot_v1",
    )
    assert cmd[0] == "/usr/local/bin/adt-pedalboard-runner"
    assert "--preset" in cmd

    with pytest.raises(PedalboardUnavailableError):
        run_pedalboard_dsp_subprocess(
            dsp_script_path=tmp_path / "fx.py",
            input_wav=tmp_path / "in.wav",
            output_wav=tmp_path / "out.wav",
            preset_id="mech_robot_v1",
            runner_bin="definitely-missing-pedalboard-runner",
        )
