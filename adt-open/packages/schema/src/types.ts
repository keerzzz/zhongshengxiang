export type CardType =
  | "character"
  | "body"
  | "outfit"
  | "pose"
  | "motion"
  | "scene"
  | "prop"
  | "expression"
  | "voice"
  | "style"
  | "shot"
  | "camera"
  | "transition"
  | "stage";

export type Species = "human" | "animal" | "anthro" | "creature" | "mecha" | "na";
export type AgeBand = "infant" | "child" | "teen" | "young" | "middle" | "elder" | "na";
export type Gender = "male" | "female" | "na";
export type BodyType = "slim" | "standard" | "strong" | "plump" | "na";
export type SkeletonFamily =
  | "human_adult"
  | "human_child"
  | "human_infant"
  | "quadruped"
  | "bird"
  | "serpent"
  | "mecha"
  | "custom"
  | "na";
export type Tier = "free" | "pro" | "pack";
export type ContentRating = "general" | "teen";
export type ViolenceLevel = "none" | "mild" | "stylized";
export type CommercialLevel = "allowed" | "allowed_with_conditions" | "image_only" | "non_commercial";

export interface BilingualText {
  zh: string;
  en: string;
}

export interface AdtSubject {
  species: Species;
  age_band: AgeBand;
  age_years?: number | null;
  gender: Gender;
  body_type: BodyType;
  skeleton_family: SkeletonFamily;
  head_to_body?: number | null;
  height_m?: number | null;
  ethnicity_hint?: string | null;
}

export interface AdtRating {
  content_rating: ContentRating;
  minor_safe: boolean;
  violence: ViolenceLevel;
}

export interface AdtLicense {
  spdx: string;
  license_url: string;
  license_snapshot?: string | null;
  source_url: string;
  authors: string[];
  commercial: CommercialLevel;
  conditions: string[];
  redistribute: boolean;
  modification: "allowed" | "prohibited";
  credit: "required" | "optional";
  credit_text?: string | null;
  ai_use: {
    as_reference: boolean;
    train: boolean;
  };
  verified_by: string;
  verified_at: string;
}

export interface AdtProvenance {
  origin: "self_rendered" | "ai_generated" | "third_party" | "hand_made";
  ai_generated: boolean;
  generator?: {
    model?: string;
    version?: string;
    license?: string;
    provider?: string;
    filing_no?: string | null;
  } | null;
  ingredients?: string[];
  content_id: string;
  c2pa_manifest?: string | null;
  gb45438: {
    label_explicit: boolean;
    producer: string;
    content_id: string;
  };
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
  reject_reason?:
    | "minor_mislabeled_adult"
    | "sexual_suggestive"
    | "anatomy_error"
    | "camera_view_mismatch"
    | "finger_count_error"
    | "license_unclear"
    | null;
  reviewer?: string | null;
  reviewed_at?: string | null;
}

export interface AdtCardEnvelope {
  adt_version: "0.2";
  id: string;
  short_code: string;
  type: CardType;
  tier: Tier;
  packs?: string[];
  title: BilingualText;
  tags: string[];
  subject: AdtSubject;
  rating: AdtRating;
  files: AdtFileEntry[];
  license: AdtLicense;
  provenance: AdtProvenance;
  qc: AdtQcInfo;
  x_ext?: Record<string, unknown>;
  [key: string]: unknown;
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

export interface StageActor {
  slot: string;
  body: string;
  character?: string | null;
  outfit?: string | null;
  pose?: string | null;
  motion?: { id: string; time_offset_s?: number } | null;
  expression?: string | null;
  transform: {
    pos: [number, number, number];
    rot_y_deg: number;
    scale?: number;
  };
}

export interface StagePayload {
  canvas_node_id?: string | null;
  next_shot_ids?: string[];
  scene: { id: string; variant: string };
  style?: string | null;
  subject_slot: string;
  secondary_slots?: string[];
  actors: StageActor[];
  props?: Array<{
    id: string;
    state: string;
    attach_to?: string | null;
    transform_local?: Record<string, unknown> | null;
  }>;
  camera: {
    gate: {
      sensor_mm: [number, number];
      fit: "vertical_crop_9x16" | "horizontal_16x9";
      effective_mm?: [number, number];
    };
    fps: number;
    frames: number;
    duration_s?: number;
    keyframes: StageKeyframe[];
    derived?: Record<string, unknown> | null;
    override?: { field: string; value: unknown; reason: string } | null;
  };
  safe_area: { subtitle_bottom: number; ui_top: number };
  prompt_locks?: Record<string, boolean>;
}

export interface AdtRecipe {
  adt_version: "0.2";
  type: "recipe";
  id: string;
  short_code: string;
  slots: {
    character?: string | null;
    outfit?: string | null;
    pose?: { id: string; view?: string; layer?: string } | string | null;
    scene?: { id: string; variant?: string; view?: string } | string | null;
    style?: string | null;
    camera?: string | null;
    motion?: string | null;
    stage?: string | null;
    extra_refs?: string[];
  };
  target: {
    aspect: "9:16" | "16:9";
    platforms?: string[];
  };
  prompt_compiled?: Record<string, unknown> | null;
  tier_resolved?: Tier | null;
  license_resolved?: Record<string, unknown> | null;
  preflight?: Record<string, unknown> | null;
}
