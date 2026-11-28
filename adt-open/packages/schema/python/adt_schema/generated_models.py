"""AUTO-GENERATED FROM packages/schema/schemas/*.json — DO NOT EDIT MANUALLY."""

from __future__ import annotations



from typing import Any, Literal



from pydantic import BaseModel, ConfigDict



CardType = Literal["character", "body", "outfit", "pose", "motion", "scene", "prop", "expression", "voice", "style", "shot", "camera", "transition", "stage"]

Species = Literal["human", "animal", "anthro", "creature", "mecha", "na"]

AgeBand = Literal["infant", "child", "teen", "young", "middle", "elder", "na"]

Gender = Literal["male", "female", "na"]

BodyType = Literal["slim", "standard", "strong", "plump", "na"]

SkeletonFamily = Literal["human_adult", "human_child", "human_infant", "quadruped", "bird", "serpent", "mecha", "custom", "na"]

Tier = Literal["free", "pro", "pack"]

ContentRating = Literal["general", "teen"]

ViolenceLevel = Literal["none", "mild", "stylized"]

CommercialLevel = Literal["allowed", "allowed_with_conditions", "image_only", "non_commercial"]



class BilingualText(BaseModel):
    model_config = ConfigDict(extra="forbid")
    zh: str
    en: str

class AdtSubject(BaseModel):
    model_config = ConfigDict(extra="forbid")
    species: Literal["human", "animal", "anthro", "creature", "mecha", "na"]
    age_band: Literal["infant", "child", "teen", "young", "middle", "elder", "na"]
    age_years: float | None = None
    gender: Literal["male", "female", "na"]
    body_type: Literal["slim", "standard", "strong", "plump", "na"]
    skeleton_family: Literal["human_adult", "human_child", "human_infant", "quadruped", "bird", "serpent", "mecha", "custom", "na"]
    head_to_body: float | None = None
    height_m: float | None = None
    ethnicity_hint: str | None = None

class AdtRating(BaseModel):
    model_config = ConfigDict(extra="forbid")
    content_rating: Literal["general", "teen"]
    minor_safe: bool
    violence: Literal["none", "mild", "stylized"]

class AdtAiUse(BaseModel):
    model_config = ConfigDict(extra="forbid")
    as_reference: bool
    train: bool

class AdtLicense(BaseModel):
    model_config = ConfigDict(extra="forbid")
    spdx: str
    license_url: str
    license_snapshot: str | None = None
    source_url: str
    authors: list[str]
    commercial: Literal["allowed", "allowed_with_conditions", "image_only", "non_commercial"]
    conditions: list[str]
    redistribute: bool
    modification: Literal["allowed", "prohibited"]
    credit: Literal["required", "optional"]
    credit_text: str | None = None
    ai_use: AdtAiUse
    verified_by: str
    verified_at: str

class AdtGeneratorInfo(BaseModel):
    model_config = ConfigDict(extra="allow")
    model: str | None = None
    version: str | None = None
    license: str | None = None
    provider: str | None = None
    filing_no: str | None = None

class AdtGb45438Label(BaseModel):
    model_config = ConfigDict(extra="forbid")
    label_explicit: bool
    producer: str
    content_id: str

class AdtProvenance(BaseModel):
    model_config = ConfigDict(extra="forbid")
    origin: Literal["self_rendered", "ai_generated", "third_party", "hand_made"]
    ai_generated: bool
    generator: AdtGeneratorInfo | None = None
    ingredients: list[str] | None = None
    content_id: str
    c2pa_manifest: str | None = None
    gb45438: AdtGb45438Label

class AdtFileEntry(BaseModel):
    model_config = ConfigDict(extra="forbid")
    role: str
    view: str | None = None
    format: str
    uri: str
    preview_uri: str | None = None
    width: int | None = None
    height: int | None = None
    bytes: int | None = None
    sha256: str | None = None

class AdtQcInfo(BaseModel):
    model_config = ConfigDict(extra="forbid")
    status: Literal["pending", "pass", "rejected"]
    auto_checks: dict[str, Any] | None = None
    reject_reason: Literal["minor_mislabeled_adult", "sexual_suggestive", "anatomy_error", "camera_view_mismatch", "finger_count_error", "license_unclear"] | None = None
    reviewer: str | None = None
    reviewed_at: str | None = None

class AdtCardEnvelope(BaseModel):
    model_config = ConfigDict(extra="allow")
    adt_version: Literal["0.2"]
    id: str
    short_code: str
    type: CardType
    tier: Literal["free", "pro", "pack"]
    packs: list[str] | None = None
    title: BilingualText
    tags: list[str]
    subject: AdtSubject
    rating: AdtRating
    files: list[AdtFileEntry]
    license: AdtLicense
    provenance: AdtProvenance
    qc: AdtQcInfo
    x_ext: dict[str, Any] | None = None

class StageSceneRef(BaseModel):
    model_config = ConfigDict(extra="allow")
    id: str
    variant: str

class StageActorMotionRef(BaseModel):
    model_config = ConfigDict(extra="allow")
    id: str
    time_offset_s: float | None = None

class StageActorTransform(BaseModel):
    model_config = ConfigDict(extra="allow")
    pos: tuple[float, float, float]
    rot_y_deg: float
    scale: float | None = None

class StageActor(BaseModel):
    model_config = ConfigDict(extra="allow")
    slot: str
    body: str
    character: str | None = None
    outfit: str | None = None
    pose: str | None = None
    motion: StageActorMotionRef | None = None
    expression: str | None = None
    transform: StageActorTransform

class StagePropEntry(BaseModel):
    model_config = ConfigDict(extra="allow")
    id: str
    state: str
    attach_to: str | None = None
    transform_local: dict[str, Any] | None = None

class StageCameraGate(BaseModel):
    model_config = ConfigDict(extra="allow")
    sensor_mm: tuple[float, float]
    fit: Literal["vertical_crop_9x16", "horizontal_16x9"]
    effective_mm: tuple[float, float] | None = None

class StageKeyframe(BaseModel):
    model_config = ConfigDict(extra="allow")
    frame: int
    t_s: float
    focal_mm: float
    pos: tuple[float, float, float]
    look_at: tuple[float, float, float]
    roll_deg: float
    easing: str | None = None

class StageCameraOverride(BaseModel):
    model_config = ConfigDict(extra="allow")
    field: str
    value: Any
    reason: str

class StageCamera(BaseModel):
    model_config = ConfigDict(extra="allow")
    gate: StageCameraGate
    fps: int
    frames: int
    duration_s: float | None = None
    keyframes: list[StageKeyframe]
    derived: dict[str, Any] | None = None
    override: StageCameraOverride | None = None

class StageSafeArea(BaseModel):
    model_config = ConfigDict(extra="allow")
    subtitle_bottom: float
    ui_top: float

class StagePayload(BaseModel):
    model_config = ConfigDict(extra="allow")
    canvas_node_id: str | None = None
    next_shot_ids: list[str] | None = None
    scene: StageSceneRef
    style: str | None = None
    subject_slot: str
    secondary_slots: list[str] | None = None
    actors: list[StageActor]
    props: list[StagePropEntry] | None = None
    camera: StageCamera
    safe_area: StageSafeArea
    prompt_locks: dict[str, Any] | None = None

class AdtRecipePoseRef(BaseModel):
    model_config = ConfigDict(extra="allow")
    id: str
    view: str | None = None
    layer: str | None = None

class AdtRecipeSceneRef(BaseModel):
    model_config = ConfigDict(extra="allow")
    id: str
    variant: str | None = None
    view: str | None = None

class AdtRecipeSlots(BaseModel):
    model_config = ConfigDict(extra="allow")
    character: str | None = None
    outfit: str | None = None
    pose: AdtRecipePoseRef | str | None = None
    scene: AdtRecipeSceneRef | str | None = None
    style: str | None = None
    camera: str | None = None
    motion: str | None = None
    stage: str | None = None
    extra_refs: list[str] | None = None

class AdtRecipeTarget(BaseModel):
    model_config = ConfigDict(extra="allow")
    aspect: Literal["9:16", "16:9"]
    platforms: list[str] | None = None

class AdtRecipe(BaseModel):
    model_config = ConfigDict(extra="allow")
    adt_version: Literal["0.2"]
    type: Literal["recipe"]
    id: str
    short_code: str
    slots: AdtRecipeSlots
    target: AdtRecipeTarget
    prompt_compiled: dict[str, Any] | None = None
    tier_resolved: Literal["free", "pro", "pack"] | None = None
    license_resolved: dict[str, Any] | None = None
    preflight: dict[str, Any] | None = None

class AdtManifestIngredient(BaseModel):
    model_config = ConfigDict(extra="allow")
    id: str
    sha256: str | None = None
    spdx: str

class AdtManifestFile(BaseModel):
    model_config = ConfigDict(extra="allow")
    path: str
    sha256: str
    bytes: int
    gb45438_verified: bool | None = None

class AdtManifest(BaseModel):
    model_config = ConfigDict(extra="allow")
    adt_version: Literal["0.2"]
    bundle_format: str
    produce_id: str
    created_at: str
    ingredients: list[AdtManifestIngredient]
    license_resolved: dict[str, Any]
    files: list[AdtManifestFile]

class AdtPackLicenseTiersCny(BaseModel):
    model_config = ConfigDict(extra="allow")
    personal: float
    commercial: float
    enterprise: float

class AdtPack(BaseModel):
    model_config = ConfigDict(extra="allow")
    adt_version: Literal["0.2"]
    type: Literal["pack"]
    sku: str
    title: BilingualText
    assets: list[str]
    formats: list[str]
    license_tiers_cny: AdtPackLicenseTiersCny
    hit_rate_benchmark: dict[str, Any] | None = None
    license_resolved: dict[str, Any] | None = None

class AdtCertificate(BaseModel):
    model_config = ConfigDict(extra="allow")
    certificate_id: str
    order_id: str
    buyer_uid: str
    buyer_display: str
    tier: Literal["personal", "commercial", "enterprise"]
    sku: str
    assets_merkle_root: str
    asset_ids: list[str]
    issued_at: str
    verify_url: str
    signature: str

class SearchAssetsInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    type: CardType | None = None
    age_band: Literal["infant", "child", "teen", "young", "middle", "elder", "na"] | None = None
    gender: Literal["male", "female", "na"] | None = None
    body_type: Literal["slim", "standard", "strong", "plump", "na"] | None = None
    species: Literal["human", "animal", "anthro", "creature", "mecha", "na"] | None = None
    style: str | None = None
    query: str | None = None
    tier: Literal["free", "pro", "pack"] | None = None
    limit: int | None = None

class GetAssetInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id_or_code: str

class PreflightCheckInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    recipe_or_stage: dict[str, Any]

class CompileStageInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    stage: StagePayload
    platforms: list[Literal["general", "kling", "seedance", "vidu", "wan", "higgsfield"]] | None = None

class ExportBundleInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    target_id: str
    format: Literal["charx", "comfyui", "skill", "otio", "stage_controls", "platform_kling", "platform_seedance", "platform_vidu"]

class CharacterCharacterAnchors(BaseModel):
    model_config = ConfigDict(extra="allow")
    lock_phrase_zh: str
    lock_phrase_en: str
    negative_lock: str | None = None
    face: dict[str, Any] | None = None
    hair: dict[str, Any] | None = None

class CharacterCharacterVariablesDefault(BaseModel):
    model_config = ConfigDict(extra="allow")
    outfit: str | None = None
    voice: str | None = None
    body: str | None = None

class CharacterPayloadData(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str
    anchors: CharacterCharacterAnchors
    variables_default: CharacterCharacterVariablesDefault | None = None
    views: list[str]
    expression_sheet: str | None = None
    style_variants: dict[str, Any] | None = None
    vrm_uri: str | None = None

class CharacterCard(BaseModel):
    model_config = ConfigDict(extra="allow")
    adt_version: Literal["0.2"]
    id: str
    short_code: str
    type: Literal["character"]
    tier: Literal["free", "pro", "pack"]
    packs: list[str] | None = None
    title: BilingualText
    tags: list[str]
    subject: AdtSubject
    rating: AdtRating
    files: list[AdtFileEntry]
    license: AdtLicense
    provenance: AdtProvenance
    qc: AdtQcInfo
    x_ext: dict[str, Any] | None = None
    character: CharacterPayloadData

class BodyBodyAnatomicalLandmarks(BaseModel):
    model_config = ConfigDict(extra="allow")
    eye_line_ratio: float | None = None
    posture_preset: str | None = None

class BodyBodyMeshes(BaseModel):
    model_config = ConfigDict(extra="allow")
    high_glb: str | None = None
    web_proxy_glb: str
    capsule_glb: str | None = None

class BodyPayloadData(BaseModel):
    model_config = ConfigDict(extra="forbid")
    generator: Literal["mpfb2", "anny", "custom"]
    macro_params: dict[str, Any] | None = None
    rig_standard: Literal["vrm_humanoid_1.0", "ap10k_17", "custom"]
    landmark_map: dict[str, Any] | None = None
    anatomical_landmarks: BodyBodyAnatomicalLandmarks | None = None
    meshes: BodyBodyMeshes

class BodyCard(BaseModel):
    model_config = ConfigDict(extra="allow")
    adt_version: Literal["0.2"]
    id: str
    short_code: str
    type: Literal["body"]
    tier: Literal["free", "pro", "pack"]
    packs: list[str] | None = None
    title: BilingualText
    tags: list[str]
    subject: AdtSubject
    rating: AdtRating
    files: list[AdtFileEntry]
    license: AdtLicense
    provenance: AdtProvenance
    qc: AdtQcInfo
    x_ext: dict[str, Any] | None = None
    body: BodyPayloadData

class OutfitPayloadData(BaseModel):
    model_config = ConfigDict(extra="forbid")
    category: str
    era: str | None = None
    gender_fit: list[str] | None = None
    age_fit: list[str] | None = None
    structure_tags: list[str] | None = None
    prompt: BilingualText
    color_palette: list[str] | None = None
    views: list[str]
    vrm_wearable_glb: str | None = None

class OutfitCard(BaseModel):
    model_config = ConfigDict(extra="allow")
    adt_version: Literal["0.2"]
    id: str
    short_code: str
    type: Literal["outfit"]
    tier: Literal["free", "pro", "pack"]
    packs: list[str] | None = None
    title: BilingualText
    tags: list[str]
    subject: AdtSubject
    rating: AdtRating
    files: list[AdtFileEntry]
    license: AdtLicense
    provenance: AdtProvenance
    qc: AdtQcInfo
    x_ext: dict[str, Any] | None = None
    outfit: OutfitPayloadData

class PosePayloadData(BaseModel):
    model_config = ConfigDict(extra="forbid")
    category: str
    action_tag: str
    persons: int
    interaction: str | None = None
    views: list[str]
    layers: list[str]
    keypoints_format: str | None = None
    keypoints_2d: dict[str, Any] | None = None
    bone_rotations_vrm: dict[str, Any] | None = None
    camera_5view: dict[str, Any] | None = None

class PoseCard(BaseModel):
    model_config = ConfigDict(extra="allow")
    adt_version: Literal["0.2"]
    id: str
    short_code: str
    type: Literal["pose"]
    tier: Literal["free", "pro", "pack"]
    packs: list[str] | None = None
    title: BilingualText
    tags: list[str]
    subject: AdtSubject
    rating: AdtRating
    files: list[AdtFileEntry]
    license: AdtLicense
    provenance: AdtProvenance
    qc: AdtQcInfo
    x_ext: dict[str, Any] | None = None
    pose: PosePayloadData

class MotionPayloadData(BaseModel):
    model_config = ConfigDict(extra="forbid")
    category: str
    action_tag: str
    emotion: str | None = None
    persons: int
    duration_s: float
    fps: int
    frames: int
    loop: bool | None = None
    rig_standard: str
    age_fit: list[str] | None = None
    conflict_flag: bool
    retarget_source: str | None = None
    tracks: dict[str, Any] | None = None

class MotionCard(BaseModel):
    model_config = ConfigDict(extra="allow")
    adt_version: Literal["0.2"]
    id: str
    short_code: str
    type: Literal["motion"]
    tier: Literal["free", "pro", "pack"]
    packs: list[str] | None = None
    title: BilingualText
    tags: list[str]
    subject: AdtSubject
    rating: AdtRating
    files: list[AdtFileEntry]
    license: AdtLicense
    provenance: AdtProvenance
    qc: AdtQcInfo
    x_ext: dict[str, Any] | None = None
    motion: MotionPayloadData

class ScenePayloadData(BaseModel):
    model_config = ConfigDict(extra="forbid")
    genre: str
    era_style: str | None = None
    indoor: bool
    scale_ref: dict[str, Any] | None = None
    camera_presets: list[dict[str, Any]] | None = None
    variants: list[dict[str, Any]]
    props_fixed: list[dict[str, Any]] | None = None
    panorama_exr: str | None = None
    scene_glb: str | None = None

class SceneCard(BaseModel):
    model_config = ConfigDict(extra="allow")
    adt_version: Literal["0.2"]
    id: str
    short_code: str
    type: Literal["scene"]
    tier: Literal["free", "pro", "pack"]
    packs: list[str] | None = None
    title: BilingualText
    tags: list[str]
    subject: AdtSubject
    rating: AdtRating
    files: list[AdtFileEntry]
    license: AdtLicense
    provenance: AdtProvenance
    qc: AdtQcInfo
    x_ext: dict[str, Any] | None = None
    scene: ScenePayloadData

class PropPayloadData(BaseModel):
    model_config = ConfigDict(extra="forbid")
    category: str
    hand_held: bool
    default_attach_bone: str | None = None
    states: list[dict[str, Any]]

class PropCard(BaseModel):
    model_config = ConfigDict(extra="allow")
    adt_version: Literal["0.2"]
    id: str
    short_code: str
    type: Literal["prop"]
    tier: Literal["free", "pro", "pack"]
    packs: list[str] | None = None
    title: BilingualText
    tags: list[str]
    subject: AdtSubject
    rating: AdtRating
    files: list[AdtFileEntry]
    license: AdtLicense
    provenance: AdtProvenance
    qc: AdtQcInfo
    x_ext: dict[str, Any] | None = None
    prop: PropPayloadData

class ExpressionPayloadData(BaseModel):
    model_config = ConfigDict(extra="forbid")
    emotion: str
    intensity: int
    facs_au: list[str] | None = None
    arkit52: dict[str, Any] | None = None
    vrm_preset: str | None = None
    danbooru_tags: list[str] | None = None
    prompt: BilingualText
    grid6_uri: str | None = None

class ExpressionCard(BaseModel):
    model_config = ConfigDict(extra="allow")
    adt_version: Literal["0.2"]
    id: str
    short_code: str
    type: Literal["expression"]
    tier: Literal["free", "pro", "pack"]
    packs: list[str] | None = None
    title: BilingualText
    tags: list[str]
    subject: AdtSubject
    rating: AdtRating
    files: list[AdtFileEntry]
    license: AdtLicense
    provenance: AdtProvenance
    qc: AdtQcInfo
    x_ext: dict[str, Any] | None = None
    expression: ExpressionPayloadData

class VoicePayloadData(BaseModel):
    model_config = ConfigDict(extra="forbid")
    age_band: str
    gender: Literal["male", "female", "na"]
    timbre_tags: list[str] | None = None
    emotions: list[str] | None = None
    is_synthetic: bool
    real_person_consent: str | None = None
    generator_recipe: dict[str, Any] | None = None
    samples: list[str] | None = None

class VoiceCard(BaseModel):
    model_config = ConfigDict(extra="allow")
    adt_version: Literal["0.2"]
    id: str
    short_code: str
    type: Literal["voice"]
    tier: Literal["free", "pro", "pack"]
    packs: list[str] | None = None
    title: BilingualText
    tags: list[str]
    subject: AdtSubject
    rating: AdtRating
    files: list[AdtFileEntry]
    license: AdtLicense
    provenance: AdtProvenance
    qc: AdtQcInfo
    x_ext: dict[str, Any] | None = None
    voice: VoicePayloadData

class StylePayloadData(BaseModel):
    model_config = ConfigDict(extra="forbid")
    key: str
    prompt_template: BilingualText
    negative: str
    recommended_models: list[dict[str, Any]] | None = None
    loras: list[dict[str, Any]] | None = None

class StyleCard(BaseModel):
    model_config = ConfigDict(extra="allow")
    adt_version: Literal["0.2"]
    id: str
    short_code: str
    type: Literal["style"]
    tier: Literal["free", "pro", "pack"]
    packs: list[str] | None = None
    title: BilingualText
    tags: list[str]
    subject: AdtSubject
    rating: AdtRating
    files: list[AdtFileEntry]
    license: AdtLicense
    provenance: AdtProvenance
    qc: AdtQcInfo
    x_ext: dict[str, Any] | None = None
    style: StylePayloadData

class ShotShotSafeArea(BaseModel):
    model_config = ConfigDict(extra="allow")
    subtitle_bottom: float
    ui_top: float
    action_right: float | None = None

class ShotPayloadData(BaseModel):
    model_config = ConfigDict(extra="forbid")
    size: Literal["ECU", "CU", "MCU", "MS", "MWS", "FS", "LS", "ELS"]
    angle: Literal["eye_level", "high", "low", "overhead", "aerial", "worm"]
    aspect: Literal["9:16", "16:9"]
    safe_area: ShotShotSafeArea
    role: str | None = None
    duration_s: float | None = None
    fountain_snippet: str | None = None

class ShotCard(BaseModel):
    model_config = ConfigDict(extra="allow")
    adt_version: Literal["0.2"]
    id: str
    short_code: str
    type: Literal["shot"]
    tier: Literal["free", "pro", "pack"]
    packs: list[str] | None = None
    title: BilingualText
    tags: list[str]
    subject: AdtSubject
    rating: AdtRating
    files: list[AdtFileEntry]
    license: AdtLicense
    provenance: AdtProvenance
    qc: AdtQcInfo
    x_ext: dict[str, Any] | None = None
    shot: ShotPayloadData

class CameraPayloadData(BaseModel):
    model_config = ConfigDict(extra="forbid")
    primitives: list[str]
    speed: Literal["slow", "medium", "fast", "static"]
    trajectory_preset: dict[str, Any] | None = None
    platform_map_key: str | None = None

class CameraCard(BaseModel):
    model_config = ConfigDict(extra="allow")
    adt_version: Literal["0.2"]
    id: str
    short_code: str
    type: Literal["camera"]
    tier: Literal["free", "pro", "pack"]
    packs: list[str] | None = None
    title: BilingualText
    tags: list[str]
    subject: AdtSubject
    rating: AdtRating
    files: list[AdtFileEntry]
    license: AdtLicense
    provenance: AdtProvenance
    qc: AdtQcInfo
    x_ext: dict[str, Any] | None = None
    camera: CameraPayloadData

class TransitionPayloadData(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: str
    duration_s: float
    gl_transition_name: str | None = None
    ffmpeg_xfade: str | None = None
    otio_uri: str | None = None

class TransitionCard(BaseModel):
    model_config = ConfigDict(extra="allow")
    adt_version: Literal["0.2"]
    id: str
    short_code: str
    type: Literal["transition"]
    tier: Literal["free", "pro", "pack"]
    packs: list[str] | None = None
    title: BilingualText
    tags: list[str]
    subject: AdtSubject
    rating: AdtRating
    files: list[AdtFileEntry]
    license: AdtLicense
    provenance: AdtProvenance
    qc: AdtQcInfo
    x_ext: dict[str, Any] | None = None
    transition: TransitionPayloadData

class StageCard(BaseModel):
    model_config = ConfigDict(extra="allow")
    adt_version: Literal["0.2"]
    id: str
    short_code: str
    type: Literal["stage"]
    tier: Literal["free", "pro", "pack"]
    packs: list[str] | None = None
    title: BilingualText
    tags: list[str]
    subject: AdtSubject
    rating: AdtRating
    files: list[AdtFileEntry]
    license: AdtLicense
    provenance: AdtProvenance
    qc: AdtQcInfo
    x_ext: dict[str, Any] | None = None
    stage: StagePayload



CARD_MODEL_BY_TYPE: dict[str, type[BaseModel]] = {

    "character": CharacterCard,

    "body": BodyCard,

    "outfit": OutfitCard,

    "pose": PoseCard,

    "motion": MotionCard,

    "scene": SceneCard,

    "prop": PropCard,

    "expression": ExpressionCard,

    "voice": VoiceCard,

    "style": StyleCard,

    "shot": ShotCard,

    "camera": CameraCard,

    "transition": TransitionCard,

    "stage": StageCard,

}



MCP_MODEL_BY_TOOL: dict[str, type[BaseModel]] = {

    "searchAssetsInput": SearchAssetsInput,

    "getAssetInput": GetAssetInput,

    "preflightCheckInput": PreflightCheckInput,

    "compileStageInput": CompileStageInput,

    "exportBundleInput": ExportBundleInput,

}



for _obj in list(globals().values()):

    if isinstance(_obj, type) and issubclass(_obj, BaseModel) and _obj is not BaseModel:

        _obj.model_rebuild()

