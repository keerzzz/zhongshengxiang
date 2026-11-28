"""Deterministic Auto-QC gate aligned with 003_core_schema.sql adt_qc_tasks & adt-schema-preflight."""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from adt_worker_common import AigcComplianceError, verify_media_compliance


@dataclass(frozen=True, slots=True)
class AutoQcInput:
    age_band: str
    head_to_body: float | None = None
    eye_line_ratio: float | None = None
    left_fingers: int = 5
    right_fingers: int = 5
    media_path: Path | None = None


@dataclass(frozen=True, slots=True)
class AutoQcResult:
    status: str  # "pass" | "rejected"
    reject_reason: str | None
    suspect_child_adultification: bool
    aigc_metadata_ok: bool
    flags: list[str] = field(default_factory=list)

    def to_auto_check_json(self) -> dict[str, Any]:
        return {
            "aigc_metadata_ok": self.aigc_metadata_ok,
            "suspect_child_adultification": self.suspect_child_adultification,
            "flags": self.flags,
        }


def evaluate_auto_qc(inp: AutoQcInput) -> AutoQcResult:
    """
    Runs Auto-QC checks (`06_workers_python.md` §3.2):
    1. Minor anti-adultification: infant/child must satisfy head_to_body <= 6.5 and eye_line_ratio >= 0.53
    2. Hand anatomy: visible fingers per hand must be in [4, 5]
    3. GB 45438-2025 implicit AIGC readback verification via verify_media_compliance()
    """
    flags: list[str] = []
    reject_reason: str | None = None
    suspect_adultification = False

    if inp.age_band in ("infant", "child"):
        if inp.head_to_body is not None and inp.head_to_body > 6.5:
            suspect_adultification = True
            flags.append(f"suspect_adultification_htb:{inp.head_to_body:.2f}")
            reject_reason = "age_mismatch"
        if inp.eye_line_ratio is not None and inp.eye_line_ratio < 0.53:
            suspect_adultification = True
            flags.append(f"suspect_adultification_eyeline:{inp.eye_line_ratio:.2f}")
            reject_reason = "age_mismatch"

    if not (4 <= inp.left_fingers <= 5) or not (4 <= inp.right_fingers <= 5):
        flags.append(f"hand_finger_count:{inp.left_fingers}/{inp.right_fingers}")
        reject_reason = reject_reason or "anatomical_error"

    aigc_ok = False
    if inp.media_path is not None:
        try:
            rep = verify_media_compliance(inp.media_path)
            aigc_ok = rep.aigc_count == 1 and str(rep.aigc_payload["AIGC"]["Label"]) == "1"
        except AigcComplianceError as exc:
            flags.append(f"aigc_error:{exc}")
            reject_reason = reject_reason or "aigc_label_missing"
    else:
        flags.append("aigc_media_missing")
        reject_reason = reject_reason or "aigc_label_missing"

    status = "pass" if reject_reason is None and aigc_ok else "rejected"
    return AutoQcResult(
        status=status,
        reject_reason=reject_reason,
        suspect_child_adultification=suspect_adultification,
        aigc_metadata_ok=aigc_ok,
        flags=flags,
    )


def l2_normalize_768(vec: list[float]) -> list[float]:
    if len(vec) != 768:
        raise ValueError(f"Expected 768-dim Chinese-CLIP vector, got {len(vec)}")
    norm = math.sqrt(sum(v * v for v in vec))
    if norm < 1e-12:
        raise ValueError("Cannot L2-normalize zero vector")
    return [v / norm for v in vec]
