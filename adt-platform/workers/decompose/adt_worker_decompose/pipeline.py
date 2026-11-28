"""Online Pro reference image decomposition pipeline with RSK-BIO-01 & minor privacy downgrade."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Sequence

from adt_core import evaluate_stage
from adt_worker_common import DEFAULT_MODEL_LOCK_PATH, validate_whitelisted_models

DECOMPOSE_ALLOWED_MODELS: frozenset[str] = frozenset(
    {
        "qwen-image-layered",
        "birefnet",
        "rtmlib-dwpose",
        "da3-small",
        "moge-2",
    }
)

FORBIDDEN_BIOMETRIC_KEYS: frozenset[str] = frozenset(
    {
        "face_embedding",
        "face_vector",
        "arcface_embedding",
        "insightface_vector",
        "biometric_id",
        "facial_identity",
    }
)

PRIVATE_TTL_DAYS = 30


class BiometricPolicyError(PermissionError):
    """Raised on missing real-person consent or forbidden facial biometric extraction (RSK-BIO-01)."""


class ContentSafetyRejectedError(ValueError):
    """Raised when uploaded reference input fails content safety screening."""


@dataclass(frozen=True, slots=True)
class DecomposeInput:
    job_id: str
    owner_user_id: str
    image_width: int
    image_height: int
    consent_declared: bool
    suspected_minor: bool
    content_safe: bool = True
    estimated_age_band: str = "young"
    focal_mm: float = 50.0
    cam_pos: tuple[float, float, float] = (0.0, 1.45, 2.6)
    look_at: tuple[float, float, float] = (0.0, 1.20, 0.0)
    actor_height_m: float = 1.70
    head_to_body: float = 7.5
    rgba_layer_uris: tuple[str, ...] = ("s3://private/fg.png", "s3://private/bg.png")
    appearance_summary: str | None = "plain studio neutral backdrop"
    model_keys: tuple[str, ...] = ("qwen-image-layered", "birefnet", "rtmlib-dwpose", "da3-small", "moge-2")
    extra_payload: dict[str, Any] | None = None


@dataclass(frozen=True, slots=True)
class DecomposeResult:
    job_id: str
    owner_user_id: str
    visibility: str
    expires_at_utc: str
    privacy_downgraded: bool
    rgba_layers: tuple[str, ...]
    appearance_summary: str | None
    skeleton_2d_keypoints: int
    skeleton_3d_joints: tuple[str, ...]
    depth_geometry_map: str
    camera_derived: dict[str, Any]
    models_used: tuple[str, ...]


def _assert_no_biometric_vectors(payload: dict[str, Any] | None) -> None:
    if not payload:
        return
    lowered = {k.lower() for k in payload.keys()}
    bad = sorted(lowered & FORBIDDEN_BIOMETRIC_KEYS)
    if bad:
        raise BiometricPolicyError(
            f"RSK-BIO-01: extraction or storage of facial biometric vectors is forbidden ({', '.join(bad)})"
        )


def run_decompose_pipeline(
    inp: DecomposeInput,
    *,
    now_utc: datetime | None = None,
    lock_path: Path = DEFAULT_MODEL_LOCK_PATH,
    override_models: Sequence[str] | None = None,
) -> DecomposeResult:
    """
    Execute Pro decomposition safety, privacy downgrade, model whitelist, and adt_core stage reverse-evaluation.
    - Suspected minor real person -> strictly discards RGBA pixel layers & appearance text (2D/3D skeleton + depth only).
    - Zero facial identity embeddings permitted (RSK-BIO-01).
    - Output visibility is strictly 'private' for owner_user_id with 30-day retention aligned to lifecycle cleanup.
    """
    if not inp.content_safe:
        raise ContentSafetyRejectedError("Reference upload rejected by content safety screening")
    if not inp.owner_user_id.strip():
        raise BiometricPolicyError("RSK-BIO-01: private decompose output requires authenticated owner_user_id")
    if not inp.consent_declared:
        raise BiometricPolicyError("RSK-BIO-01: real_person_consent / right declaration is mandatory before decompose")

    _assert_no_biometric_vectors(inp.extra_payload)

    selected_models = list(override_models) if override_models is not None else list(inp.model_keys)
    specs = validate_whitelisted_models(
        selected_models,
        allowed_keys=DECOMPOSE_ALLOWED_MODELS,
        lock_path=lock_path,
    )

    synthetic_stage = {
        "subject_slot": "A",
        "actors": [
            {
                "slot": "A",
                "age_band": inp.estimated_age_band,
                "transform": {"pos": [0.0, 0.0, 0.0], "rot_y_deg": 0.0, "scale": 1.0},
            }
        ],
        "camera": {
            "gate": {"sensor_mm": [36.0, 24.0], "fit": "vertical_crop_9x16"},
            "keyframes": [
                {
                    "t_s": 0.0,
                    "pos": list(inp.cam_pos),
                    "look_at": list(inp.look_at),
                    "roll_deg": 0.0,
                    "focal_mm": float(inp.focal_mm),
                },
                {
                    "t_s": 2.0,
                    "pos": list(inp.cam_pos),
                    "look_at": list(inp.look_at),
                    "roll_deg": 0.0,
                    "focal_mm": float(inp.focal_mm),
                },
            ],
        },
    }
    derived = evaluate_stage(synthetic_stage)

    now = now_utc or datetime.now(timezone.utc)
    expires_at = (now + timedelta(days=PRIVATE_TTL_DAYS)).isoformat().replace("+00:00", "Z")

    # RSK-BIO-01 & P2 privacy gate: suspected minors must never retain colored pixel slices or appearance descriptions
    if inp.suspected_minor:
        rgba_layers: tuple[str, ...] = ()
        appearance: str | None = None
        privacy_downgraded = True
    else:
        rgba_layers = tuple(inp.rgba_layer_uris)
        appearance = inp.appearance_summary
        privacy_downgraded = False

    return DecomposeResult(
        job_id=inp.job_id,
        owner_user_id=inp.owner_user_id,
        visibility="private",
        expires_at_utc=expires_at,
        privacy_downgraded=privacy_downgraded,
        rgba_layers=rgba_layers,
        appearance_summary=appearance,
        skeleton_2d_keypoints=133,
        skeleton_3d_joints=("hips", "spine", "chest", "neck", "head", "l_shoulder", "r_shoulder", "l_knee", "r_knee"),
        depth_geometry_map=f"s3://private/decompose/{inp.owner_user_id}/{inp.job_id}/depth_16bit.png",
        camera_derived=derived,
        models_used=tuple(s.key for s in specs),
    )
