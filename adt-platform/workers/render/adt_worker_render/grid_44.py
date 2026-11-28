"""44-grid standard human base body matrix enforcing RSK-MIN-01 (no 'strong' body for infant/child)."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class HumanBodyPreset:
    body_id: str
    age_band: str
    gender: str
    body_type: str
    skeleton_family: str
    mpfb2_age_slider: float
    head_to_body_target: float
    height_m: float


MINOR_STANDARD_BODY_TYPES = ("slim", "standard", "plump")
ADULT_TEEN_BODY_TYPES = ("slim", "standard", "strong", "plump")
GENDERS = ("male", "female")

AGE_BAND_PARAMS: dict[str, tuple[str, float, float, float]] = {
    # age_band: (skeleton_family, mpfb2_age_slider, head_to_body_target, height_m)
    "infant": ("human_infant", 0.02, 4.3, 0.85),
    "child": ("human_child", 0.10, 5.2, 1.05),
    "teen": ("human_adult", 0.28, 6.7, 1.58),
    "young": ("human_adult", 0.45, 7.5, 1.70),
    "middle": ("human_adult", 0.68, 7.5, 1.70),
    "elder": ("human_adult", 0.92, 7.3, 1.65),
}


def generate_44_human_body_presets() -> list[HumanBodyPreset]:
    """
    Produces the exact 44 base human bodies:
    - infant/child: 2 age bands x 2 genders x 3 body types (slim/standard/plump, no strong!) = 12
    - teen/young/middle/elder: 4 age bands x 2 genders x 4 body types = 32
    Total = 44 presets.
    """
    presets: list[HumanBodyPreset] = []
    for age_band, (skel, slider, htb, height_m) in AGE_BAND_PARAMS.items():
        body_types = MINOR_STANDARD_BODY_TYPES if age_band in ("infant", "child") else ADULT_TEEN_BODY_TYPES
        for gender in GENDERS:
            for btype in body_types:
                presets.append(
                    HumanBodyPreset(
                        body_id=f"adt:body:{age_band}-{gender[0]}-{btype}:1",
                        age_band=age_band,
                        gender=gender,
                        body_type=btype,
                        skeleton_family=skel,
                        mpfb2_age_slider=slider,
                        head_to_body_target=htb,
                        height_m=height_m,
                    )
                )
    assert len(presets) == 44, f"Expected 44 human presets, got {len(presets)}"
    return presets
