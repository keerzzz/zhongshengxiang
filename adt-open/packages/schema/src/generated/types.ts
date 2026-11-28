/* AUTO-GENERATED FROM packages/schema/schemas/*.json — DO NOT EDIT MANUALLY */

/* Run `pnpm --filter @adt/schema codegen` to regenerate. */



export type CardType = "character" | "body" | "outfit" | "pose" | "motion" | "scene" | "prop" | "expression" | "voice" | "style" | "shot" | "camera" | "transition" | "stage";

export type Species = "human" | "animal" | "anthro" | "creature" | "mecha" | "na";

export type AgeBand = "infant" | "child" | "teen" | "young" | "middle" | "elder" | "na";

export type Gender = "male" | "female" | "na";

export type BodyType = "slim" | "standard" | "strong" | "plump" | "na";

export type SkeletonFamily = "human_adult" | "human_child" | "human_infant" | "quadruped" | "bird" | "serpent" | "mecha" | "custom" | "na";

export type Tier = "free" | "pro" | "pack";

export type ContentRating = "general" | "teen";

export type ViolenceLevel = "none" | "mild" | "stylized";

export type CommercialLevel = "allowed" | "allowed_with_conditions" | "image_only" | "non_commercial";

export interface BilingualText {
  zh: string;
  en: string;
}

export interface AdtSubject {
  species: "human" | "animal" | "anthro" | "creature" | "mecha" | "na";
  age_band: "infant" | "child" | "teen" | "young" | "middle" | "elder" | "na";
  age_years?: number | null;
  gender: "male" | "female" | "na";
  body_type: "slim" | "standard" | "strong" | "plump" | "na";
  skeleton_family: "human_adult" | "human_child" | "human_infant" | "quadruped" | "bird" | "serpent" | "mecha" | "custom" | "na";
  head_to_body?: number | null;
  height_m?: number | null;
  ethnicity_hint?: string | null;
}

export interface AdtRating {
  content_rating: "general" | "teen";
  minor_safe: boolean;
  violence: "none" | "mild" | "stylized";
}

export interface AdtAiUse {
  as_reference: boolean;
  train: boolean;
}

export interface AdtLicense {
  spdx: string;
  license_url: string;
  license_snapshot?: string | null;
  source_url: string;
  authors: Array<string>;
  commercial: "allowed" | "allowed_with_conditions" | "image_only" | "non_commercial";
  conditions: Array<string>;
  redistribute: boolean;
  modification: "allowed" | "prohibited";
  credit: "required" | "optional";
  credit_text?: string | null;
  ai_use: AdtAiUse;
  verified_by: string;
  verified_at: string;
}

export interface AdtGeneratorInfo {
  model?: string;
  version?: string;
  license?: string;
  provider?: string;
  filing_no?: string | null;
}

export interface AdtGb45438Label {
  label_explicit: boolean;
  producer: string;
  content_id: string;
}

export interface AdtProvenance {
  origin: "self_rendered" | "ai_generated" | "third_party" | "hand_made";
  ai_generated: boolean;
  generator?: AdtGeneratorInfo | null;
  ingredients?: Array<string>;
  content_id: string;
  c2pa_manifest?: string | null;
  gb45438: AdtGb45438Label;
}

export interface AdtFileEntry {
  role: string;
  view?: string | null;
  format: string;
  uri: string;
  preview_uri?: string | null;
  width?: number | null;
  height?: number | null;
  bytes?: number | null;
  sha256?: string | null;
}

export interface AdtQcInfo {
  status: "pending" | "pass" | "rejected";
  auto_checks?: Record<string, unknown> | null;
  reject_reason?: null | "minor_mislabeled_adult" | "sexual_suggestive" | "anatomy_error" | "camera_view_mismatch" | "finger_count_error" | "license_unclear";
  reviewer?: string | null;
  reviewed_at?: string | null;
}

export interface AdtCardEnvelope {
  adt_version: "0.2";
  id: string;
  short_code: string;
  type: CardType;
  tier: "free" | "pro" | "pack";
  packs?: Array<string>;
  title: BilingualText;
  tags: Array<string>;
  subject: AdtSubject;
  rating: AdtRating;
  files: Array<AdtFileEntry>;
  license: AdtLicense;
  provenance: AdtProvenance;
  qc: AdtQcInfo;
  x_ext?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface StageSceneRef {
  id: string;
  variant: string;
}

export interface StageActorMotionRef {
  id: string;
  time_offset_s?: number;
}

export interface StageActorTransform {
  pos: [number, number, number];
  rot_y_deg: number;
  scale?: number;
}

export interface StageActor {
  slot: string;
  body: string;
  character?: string | null;
  outfit?: string | null;
  pose?: string | null;
  motion?: StageActorMotionRef | null;
  expression?: string | null;
  transform: StageActorTransform;
}

export interface StagePropEntry {
  id: string;
  state: string;
  attach_to?: string | null;
  transform_local?: Record<string, unknown> | null;
}

export interface StageCameraGate {
  sensor_mm: [number, number];
  fit: "vertical_crop_9x16" | "horizontal_16x9";
  effective_mm?: [number, number];
}

export interface StageKeyframe {
  frame: number;
  t_s: number;
  focal_mm: number;
  pos: [number, number, number];
  look_at: [number, number, number];
  roll_deg: number;
  easing?: string;
}

export interface StageCameraOverride {
  field: string;
  value: unknown;
  reason: string;
}

export interface StageCamera {
  gate: StageCameraGate;
  fps: number;
  frames: number;
  duration_s?: number;
  keyframes: Array<StageKeyframe>;
  derived?: Record<string, unknown> | null;
  override?: StageCameraOverride | null;
}

export interface StageSafeArea {
  subtitle_bottom: number;
  ui_top: number;
}

export interface StagePayload {
  canvas_node_id?: string | null;
  next_shot_ids?: Array<string>;
  scene: StageSceneRef;
  style?: string | null;
  subject_slot: string;
  secondary_slots?: Array<string>;
  actors: Array<StageActor>;
  props?: Array<StagePropEntry>;
  camera: StageCamera;
  safe_area: StageSafeArea;
  prompt_locks?: Record<string, unknown>;
}

export interface AdtRecipePoseRef {
  id: string;
  view?: string;
  layer?: string;
}

export interface AdtRecipeSceneRef {
  id: string;
  variant?: string;
  view?: string;
}

export interface AdtRecipeSlots {
  character?: string | null;
  outfit?: string | null;
  pose?: AdtRecipePoseRef | string | null;
  scene?: AdtRecipeSceneRef | string | null;
  style?: string | null;
  camera?: string | null;
  motion?: string | null;
  stage?: string | null;
  extra_refs?: Array<string>;
}

export interface AdtRecipeTarget {
  aspect: "9:16" | "16:9";
  platforms?: Array<string>;
}

export interface AdtRecipe {
  adt_version: "0.2";
  type: "recipe";
  id: string;
  short_code: string;
  slots: AdtRecipeSlots;
  target: AdtRecipeTarget;
  prompt_compiled?: Record<string, unknown> | null;
  tier_resolved?: "free" | "pro" | "pack" | null;
  license_resolved?: Record<string, unknown> | null;
  preflight?: Record<string, unknown> | null;
}

export interface AdtManifestIngredient {
  id: string;
  sha256?: string | null;
  spdx: string;
}

export interface AdtManifestFile {
  path: string;
  sha256: string;
  bytes: number;
  gb45438_verified?: boolean;
}

export interface AdtManifest {
  adt_version: "0.2";
  bundle_format: string;
  produce_id: string;
  created_at: string;
  ingredients: Array<AdtManifestIngredient>;
  license_resolved: Record<string, unknown>;
  files: Array<AdtManifestFile>;
}

export interface AdtPackLicenseTiersCny {
  personal: number;
  commercial: number;
  enterprise: number;
}

export interface AdtPack {
  adt_version: "0.2";
  type: "pack";
  sku: string;
  title: BilingualText;
  assets: Array<string>;
  formats: Array<string>;
  license_tiers_cny: AdtPackLicenseTiersCny;
  hit_rate_benchmark?: Record<string, unknown>;
  license_resolved?: Record<string, unknown>;
}

export interface AdtCertificate {
  certificate_id: string;
  order_id: string;
  buyer_uid: string;
  buyer_display: string;
  tier: "personal" | "commercial" | "enterprise";
  sku: string;
  assets_merkle_root: string;
  asset_ids: Array<string>;
  issued_at: string;
  verify_url: string;
  signature: string;
}

export interface SearchAssetsInput {
  type?: CardType;
  age_band?: "infant" | "child" | "teen" | "young" | "middle" | "elder" | "na";
  gender?: "male" | "female" | "na";
  body_type?: "slim" | "standard" | "strong" | "plump" | "na";
  species?: "human" | "animal" | "anthro" | "creature" | "mecha" | "na";
  style?: string;
  query?: string;
  tier?: "free" | "pro" | "pack";
  limit?: number;
}

export interface GetAssetInput {
  id_or_code: string;
}

export interface PreflightCheckInput {
  recipe_or_stage: Record<string, unknown>;
}

export interface CompileStageInput {
  stage: StagePayload;
  platforms?: Array<"general" | "kling" | "seedance" | "vidu" | "wan" | "higgsfield">;
}

export interface ExportBundleInput {
  target_id: string;
  format: "charx" | "comfyui" | "skill" | "otio" | "stage_controls" | "platform_kling" | "platform_seedance" | "platform_vidu";
}

export interface CharacterPayloadData {
  name: string;
  anchors: { lock_phrase_zh: string; lock_phrase_en: string; negative_lock?: string | null; face?: Record<string, unknown>; hair?: Record<string, unknown> };
  variables_default?: { outfit?: string | null; voice?: string | null; body?: string | null };
  views: Array<string>;
  expression_sheet?: string | null;
  style_variants?: Record<string, unknown>;
  vrm_uri?: string | null;
}

export interface CharacterCard extends AdtCardEnvelope {
  type: "character";
  character: CharacterPayloadData;
}

export interface BodyPayloadData {
  generator: "mpfb2" | "anny" | "custom";
  macro_params?: Record<string, unknown>;
  rig_standard: "vrm_humanoid_1.0" | "ap10k_17" | "custom";
  landmark_map?: Record<string, unknown>;
  anatomical_landmarks?: { eye_line_ratio?: number; posture_preset?: string };
  meshes: { high_glb?: string | null; web_proxy_glb: string; capsule_glb?: string | null };
}

export interface BodyCard extends AdtCardEnvelope {
  type: "body";
  body: BodyPayloadData;
}

export interface OutfitPayloadData {
  category: string;
  era?: string | null;
  gender_fit?: Array<string>;
  age_fit?: Array<string>;
  structure_tags?: Array<string>;
  prompt: BilingualText;
  color_palette?: Array<string>;
  views: Array<string>;
  vrm_wearable_glb?: string | null;
}

export interface OutfitCard extends AdtCardEnvelope {
  type: "outfit";
  outfit: OutfitPayloadData;
}

export interface PosePayloadData {
  category: string;
  action_tag: string;
  persons: number;
  interaction?: string | null;
  views: Array<string>;
  layers: Array<string>;
  keypoints_format?: string | null;
  keypoints_2d?: Record<string, unknown>;
  bone_rotations_vrm?: Record<string, unknown>;
  camera_5view?: Record<string, unknown>;
}

export interface PoseCard extends AdtCardEnvelope {
  type: "pose";
  pose: PosePayloadData;
}

export interface MotionPayloadData {
  category: string;
  action_tag: string;
  emotion?: string | null;
  persons: number;
  duration_s: number;
  fps: number;
  frames: number;
  loop?: boolean;
  rig_standard: string;
  age_fit?: Array<string>;
  conflict_flag: boolean;
  retarget_source?: string | null;
  tracks?: Record<string, unknown>;
}

export interface MotionCard extends AdtCardEnvelope {
  type: "motion";
  motion: MotionPayloadData;
}

export interface ScenePayloadData {
  genre: string;
  era_style?: string | null;
  indoor: boolean;
  scale_ref?: Record<string, unknown>;
  camera_presets?: Array<Record<string, unknown>>;
  variants: Array<Record<string, unknown>>;
  props_fixed?: Array<Record<string, unknown>>;
  panorama_exr?: string | null;
  scene_glb?: string | null;
}

export interface SceneCard extends AdtCardEnvelope {
  type: "scene";
  scene: ScenePayloadData;
}

export interface PropPayloadData {
  category: string;
  hand_held: boolean;
  default_attach_bone?: string | null;
  states: Array<Record<string, unknown>>;
}

export interface PropCard extends AdtCardEnvelope {
  type: "prop";
  prop: PropPayloadData;
}

export interface ExpressionPayloadData {
  emotion: string;
  intensity: number;
  facs_au?: Array<string>;
  arkit52?: Record<string, unknown>;
  vrm_preset?: string | null;
  danbooru_tags?: Array<string>;
  prompt: BilingualText;
  grid6_uri?: string | null;
}

export interface ExpressionCard extends AdtCardEnvelope {
  type: "expression";
  expression: ExpressionPayloadData;
}

export interface VoicePayloadData {
  age_band: string;
  gender: "male" | "female" | "na";
  timbre_tags?: Array<string>;
  emotions?: Array<string>;
  is_synthetic: boolean;
  real_person_consent?: string | null;
  generator_recipe?: Record<string, unknown>;
  samples?: Array<string>;
}

export interface VoiceCard extends AdtCardEnvelope {
  type: "voice";
  voice: VoicePayloadData;
}

export interface StylePayloadData {
  key: string;
  prompt_template: BilingualText;
  negative: string;
  recommended_models?: Array<Record<string, unknown>>;
  loras?: Array<Record<string, unknown>>;
}

export interface StyleCard extends AdtCardEnvelope {
  type: "style";
  style: StylePayloadData;
}

export interface ShotPayloadData {
  size: "ECU" | "CU" | "MCU" | "MS" | "MWS" | "FS" | "LS" | "ELS";
  angle: "eye_level" | "high" | "low" | "overhead" | "aerial" | "worm";
  aspect: "9:16" | "16:9";
  safe_area: { subtitle_bottom: number; ui_top: number; action_right?: number };
  role?: string | null;
  duration_s?: number | null;
  fountain_snippet?: string | null;
}

export interface ShotCard extends AdtCardEnvelope {
  type: "shot";
  shot: ShotPayloadData;
}

export interface CameraPayloadData {
  primitives: Array<string>;
  speed: "slow" | "medium" | "fast" | "static";
  trajectory_preset?: Record<string, unknown>;
  platform_map_key?: string | null;
}

export interface CameraCard extends AdtCardEnvelope {
  type: "camera";
  camera: CameraPayloadData;
}

export interface TransitionPayloadData {
  kind: string;
  duration_s: number;
  gl_transition_name?: string | null;
  ffmpeg_xfade?: string | null;
  otio_uri?: string | null;
}

export interface TransitionCard extends AdtCardEnvelope {
  type: "transition";
  transition: TransitionPayloadData;
}

export interface StageCard extends AdtCardEnvelope {
  type: "stage";
  stage: StagePayload;
}

