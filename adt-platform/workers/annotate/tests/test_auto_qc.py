from __future__ import annotations

import math
from pathlib import Path

import pytest
from PIL import Image

from adt_worker_annotate import AutoQcInput, evaluate_auto_qc, l2_normalize_768
from adt_worker_common import stamp_and_verify


def test_auto_qc_passes_valid_child_asset_with_gb45438_label(tmp_path: Path) -> None:
    raw = tmp_path / "raw_child.png"
    labeled = tmp_path / "labeled_child.png"
    Image.new("RGB", (540, 960), (180, 160, 150)).save(raw)
    stamp_and_verify(raw, labeled, produce_id="ADT-20261128-QC001")

    res = evaluate_auto_qc(
        AutoQcInput(
            age_band="child",
            head_to_body=5.2,
            eye_line_ratio=0.56,
            left_fingers=5,
            right_fingers=5,
            media_path=labeled,
        )
    )
    assert res.status == "pass"
    assert res.reject_reason is None
    assert res.aigc_metadata_ok is True
    assert res.suspect_child_adultification is False


def test_auto_qc_flags_child_adultification_extra_fingers_and_missing_aigc(tmp_path: Path) -> None:
    unlabeled = tmp_path / "unlabeled.png"
    Image.new("RGB", (540, 960), (20, 20, 20)).save(unlabeled)

    adultified = evaluate_auto_qc(
        AutoQcInput(
            age_band="child",
            head_to_body=7.4,
            eye_line_ratio=0.45,
            media_path=unlabeled,
        )
    )
    assert adultified.status == "rejected"
    assert adultified.suspect_child_adultification is True
    assert adultified.reject_reason == "age_mismatch"
    assert adultified.aigc_metadata_ok is False

    # Six-finger hand rejected as anatomical_error even with labeled image
    labeled = tmp_path / "labeled.png"
    stamp_and_verify(unlabeled, labeled, produce_id="ADT-20261128-QC002")
    bad_hand = evaluate_auto_qc(
        AutoQcInput(age_band="young", left_fingers=6, right_fingers=5, media_path=labeled)
    )
    assert bad_hand.status == "rejected"
    assert bad_hand.reject_reason == "anatomical_error"


def test_l2_normalize_768() -> None:
    v = [1.0] + [0.0] * 767
    out = l2_normalize_768(v)
    assert math.isclose(sum(x * x for x in out), 1.0, rel_tol=1e-9)
    with pytest.raises(ValueError, match="768-dim"):
        l2_normalize_768([1.0, 2.0])
