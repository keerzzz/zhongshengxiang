from __future__ import annotations

from datetime import datetime, timezone

import pytest

from adt_worker_common import ModelPolicyError
from adt_worker_decompose import (
    BiometricPolicyError,
    ContentSafetyRejectedError,
    DecomposeInput,
    run_decompose_pipeline,
)


def test_decompose_adult_returns_private_layers_and_camera_derived() -> None:
    res = run_decompose_pipeline(
        DecomposeInput(
            job_id="DEC-20261128-001",
            owner_user_id="usr_pro_101",
            image_width=1080,
            image_height=1920,
            consent_declared=True,
            suspected_minor=False,
        ),
        now_utc=datetime(2026, 11, 28, 4, 0, 0, tzinfo=timezone.utc),
    )
    assert res.visibility == "private"
    assert res.owner_user_id == "usr_pro_101"
    assert res.expires_at_utc == "2026-12-28T04:00:00Z"
    assert res.privacy_downgraded is False
    assert len(res.rgba_layers) == 2
    assert res.appearance_summary == "plain studio neutral backdrop"
    assert res.skeleton_2d_keypoints == 133
    assert res.camera_derived["rule_version"] == "adt-shot-rules@0.2"
    assert res.camera_derived["shot_size_start"] in {"FS", "MWS", "MS", "MCU", "CU", "ECU", "LS", "ELS"}


def test_suspected_minor_downgrades_to_skeleton_and_depth_only() -> None:
    res = run_decompose_pipeline(
        DecomposeInput(
            job_id="DEC-20261128-002",
            owner_user_id="usr_pro_101",
            image_width=1080,
            image_height=1920,
            consent_declared=True,
            suspected_minor=True,
            estimated_age_band="child",
            rgba_layer_uris=("s3://private/child_color.png",),
            appearance_summary="red coat child",
        )
    )
    assert res.privacy_downgraded is True
    assert res.rgba_layers == ()
    assert res.appearance_summary is None
    assert res.skeleton_2d_keypoints == 133
    assert res.depth_geometry_map.endswith("depth_16bit.png")


def test_decompose_blocks_missing_consent_unsafe_biometrics_and_forbidden_models() -> None:
    with pytest.raises(BiometricPolicyError, match="consent"):
        run_decompose_pipeline(
            DecomposeInput(
                job_id="DEC-ERR-1",
                owner_user_id="usr_1",
                image_width=1080,
                image_height=1920,
                consent_declared=False,
                suspected_minor=False,
            )
        )

    with pytest.raises(ContentSafetyRejectedError):
        run_decompose_pipeline(
            DecomposeInput(
                job_id="DEC-ERR-2",
                owner_user_id="usr_1",
                image_width=1080,
                image_height=1920,
                consent_declared=True,
                suspected_minor=False,
                content_safe=False,
            )
        )

    with pytest.raises(BiometricPolicyError, match="RSK-BIO-01"):
        run_decompose_pipeline(
            DecomposeInput(
                job_id="DEC-ERR-3",
                owner_user_id="usr_1",
                image_width=1080,
                image_height=1920,
                consent_declared=True,
                suspected_minor=False,
                extra_payload={"face_embedding": [0.1, 0.2]},
            )
        )

    with pytest.raises(ModelPolicyError, match="RSK-LIC-02"):
        run_decompose_pipeline(
            DecomposeInput(
                job_id="DEC-ERR-4",
                owner_user_id="usr_1",
                image_width=1080,
                image_height=1920,
                consent_declared=True,
                suspected_minor=False,
            ),
            override_models=["insightface", "da3-small"],
        )
