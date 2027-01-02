import { z } from "zod";
import {
  AspectRatioSchema,
  BilingualTextSchema,
  ElementIdSchema,
  LifecycleStateSchema,
  RecipeIdSchema,
  SafeAssetUriSchema,
  SafetySchema,
  SemverSchema,
  SpecIdSchema,
  TargetModelIdSchema,
  type ElementId,
  type RecipeId,
  type SpecId,
} from "./primitives.js";
import { InputModeSchema, SpecMetadataSchema } from "./spec-metadata.js";
import { MediaTimebaseSchema } from "./timebase.js";
import { OfflineDeliveryManifestSchema } from "./task.js";

export { ElementIdSchema, RecipeIdSchema, SpecIdSchema };
export type { ElementId, RecipeId, SpecId };

export const MediaAssetSlotSchema = z.enum([
  "subject",
  "action",
  "environment",
  "scene",
  "prop",
  "wardrobe",
  "style",
  "voice",
  "reference",
]);
export type MediaAssetSlot = z.infer<typeof MediaAssetSlotSchema>;

export const MediaIntakeOriginSchema = z.enum([
  "file",
  "paste",
  "url",
  "webpage",
  "imported",
  "generated",
  "unknown",
]);
export type MediaIntakeOrigin = z.infer<typeof MediaIntakeOriginSchema>;

export const ReferenceAssetSchema = z.object({
  id: z.string().trim().min(1),
  kind: z.enum(["image", "video", "audio", "vrm"]),
  uri: SafeAssetUriSchema,
  role: z
    .enum(["front", "side", "three_quarter", "full_body", "expression", "voice_sample", "other"])
    .optional(),
  angle: z.enum(["front", "side", "back", "three_quarter"]).optional(),
  license_verified: z.boolean().optional(),
  notes: z.string().optional(),
  source: z.enum(["local", "url", "embedded", "desktop", "imported", "unknown"]).optional(),
  purpose: z.string().trim().min(1).optional(),
  version: z.string().trim().min(1).optional(),
  sha256: z.string().trim().min(1).optional(),
  license_status: z.enum(["unknown", "verified", "unverified", "restricted"]).optional(),
  missing_reason: z.string().trim().min(1).optional(),
  original_uri: SafeAssetUriSchema.optional(),
  relinked_at: z.string().trim().min(1).optional(),
  size_bytes: z.number().int().nonnegative().optional(),
  mime_type: z.string().trim().min(1).optional(),
  /** B1: project asset slot this reference is mapped to (subject/action/environment/scene/prop/wardrobe/style/voice). */
  slot: MediaAssetSlotSchema.optional(),
  /** B1: how the media entered the project (local file, paste, URL, webpage candidate, import). */
  origin: MediaIntakeOriginSchema.optional(),
  /** B1: detected image metadata (format/dimensions/metadata chunks), never a fetched remote value. */
  detected_format: z.string().trim().min(1).optional(),
  detected_width: z.number().int().positive().optional(),
  detected_height: z.number().int().positive().optional(),
  has_metadata: z.boolean().optional(),
});
export type ReferenceAsset = z.infer<typeof ReferenceAssetSchema>;

export const VrmBodyParamsSchema = z.object({
  ageStage: z.enum(["child", "teen", "adult", "elder"]),
  heightMeters: z.number().min(0.4).max(2.6),
  shoulderRatio: z.number().min(0.5).max(2.0).optional(),
  bodyMassRatio: z.number().min(0.5).max(2.5).optional(),
  vrmUrl: SafeAssetUriSchema.optional(),
});
export type VrmBodyParams = z.infer<typeof VrmBodyParamsSchema>;

export const CharacterPackSchema = z.object({
  id: z.string().trim().min(1),
  name: BilingualTextSchema,
  elements: z.array(ElementIdSchema),
  refs: z.array(ReferenceAssetSchema),
  vrmParams: VrmBodyParamsSchema.optional(),
  voiceProfileId: z.string().trim().min(1).optional(),
  defaultVoiceId: ElementIdSchema.optional(),
  specs: SpecMetadataSchema.optional(),
  safety: SafetySchema.optional(),
  version: SemverSchema.optional(),
});
export type CharacterPack = z.infer<typeof CharacterPackSchema>;

export const Vec3TupleSchema = z.tuple([z.number(), z.number(), z.number()]);
export type Vec3Tuple = z.infer<typeof Vec3TupleSchema>;

export const Vec3Schema = Vec3TupleSchema;
export type Vec3 = Vec3Tuple;

export const CameraKeyframeSchema = z.object({
  timeSec: z.number().nonnegative(),
  position: Vec3TupleSchema,
  target: Vec3TupleSchema,
  fovDeg: z.number().min(5).max(170),
  rollDeg: z.number().min(-180).max(180).optional(),
});
export type CameraKeyframe = z.infer<typeof CameraKeyframeSchema>;

export const CameraPathSchema = z.object({
  keyframes: z.array(CameraKeyframeSchema).min(1),
  interpolation: z.enum(["linear", "catmull_rom", "bezier"]).optional(),
  closed: z.boolean().optional(),
});
export type CameraPath = z.infer<typeof CameraPathSchema>;

export const ShotKeyframeSchema = z.object({
  timeSec: z.number().nonnegative(),
  position: Vec3TupleSchema.optional(),
  target: Vec3TupleSchema.optional(),
  fovDeg: z.number().min(5).max(170).optional(),
  rollDeg: z.number().min(-180).max(180).optional(),
  imageUri: SafeAssetUriSchema.optional(),
  promptNote: z.string().optional(),
});
export type ShotKeyframe = z.infer<typeof ShotKeyframeSchema>;

export const DialogueLineSchema = z
  .object({
    speaker: z.string().trim().min(1).optional(),
    emotion: z.string().trim().min(1).optional(),
    text: z.string().trim().min(1),
    language: z.string().trim().min(1).optional(),
    startSec: z.number().nonnegative().optional(),
    endSec: z.number().positive().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.startSec !== undefined && val.endSec !== undefined && val.endSec <= val.startSec) {
      ctx.addIssue({
        code: "custom",
        path: ["endSec"],
        message: "Dialogue endSec must be strictly greater than startSec",
      });
    }
  });
export type DialogueLine = z.infer<typeof DialogueLineSchema>;

export const StageBlockingActorSchema = z.object({
  actorId: z.string().trim().min(1),
  characterPackId: z.string().trim().min(1).optional(),
  position: Vec3Schema,
  rotationYDeg: z.number(),
  poseId: z.string().trim().min(1).optional(),
  vrmUrl: SafeAssetUriSchema.optional(),
  bodyParams: VrmBodyParamsSchema.optional(),
});
export type StageBlockingActor = z.infer<typeof StageBlockingActorSchema>;

export const ShotControlPackRefSchema = z.object({
  firstFrameUri: SafeAssetUriSchema.optional(),
  lastFrameUri: SafeAssetUriSchema.optional(),
  openPoseUri: SafeAssetUriSchema.optional(),
  depthMapUri: SafeAssetUriSchema.optional(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  aspectRatio: AspectRatioSchema,
});
export type ShotControlPackRef = z.infer<typeof ShotControlPackRefSchema>;

export const SemanticLayerPromptSchema = z.object({
  zh: z.string().optional(),
  en: z.string().optional(),
});
export type SemanticLayerPrompt = z.infer<typeof SemanticLayerPromptSchema>;

export const SemanticLayerSchema = z.object({
  id: z.string().trim().min(1),
  name: z.string().trim().min(1),
  group: z.string().trim().min(1).optional(),
  order: z.number().int().nonnegative(),
  hidden: z.boolean().optional(),
  locked: z.boolean().optional(),
  layerKind: z
    .enum(["subject", "background", "prop", "style", "lighting", "effect", "other"])
    .optional(),
  prompt: SemanticLayerPromptSchema.optional(),
  notes: z.string().optional(),
  /** B3: optional reference binding to a project asset or uploaded image. */
  referenceAssetId: z.string().trim().min(1).optional(),
  referenceUri: SafeAssetUriSchema.optional(),
  referenceSlot: MediaAssetSlotSchema.optional(),
});
export type SemanticLayer = z.infer<typeof SemanticLayerSchema>;

export const SpatialScreenZoneSchema = z.enum(["left", "center", "right", "offscreen"]);
export type SpatialScreenZone = z.infer<typeof SpatialScreenZoneSchema>;

export const SpatialDepthLayerSchema = z.enum(["foreground", "midground", "background"]);
export type SpatialDepthLayer = z.infer<typeof SpatialDepthLayerSchema>;

export const SpatialBodyHeadingSchema = z.enum([
  "facing_camera",
  "three_quarter_left",
  "three_quarter_right",
  "profile_left",
  "profile_right",
  "back_three_quarter_left",
  "back_three_quarter_right",
  "back_to_camera",
]);
export type SpatialBodyHeading = z.infer<typeof SpatialBodyHeadingSchema>;

export const SpatialGazeIntentSchema = z.enum(["to_camera", "off_camera", "partner"]);
export type SpatialGazeIntent = z.infer<typeof SpatialGazeIntentSchema>;

export const SpatialSubjectDirectiveSchema = z.object({
  actorId: z.string().trim().min(1),
  characterPackId: z.string().trim().min(1).optional(),
  screenZone: SpatialScreenZoneSchema,
  depthLayer: SpatialDepthLayerSchema,
  bodyHeading: SpatialBodyHeadingSchema,
  gazeIntent: SpatialGazeIntentSchema.optional(),
});
export type SpatialSubjectDirective = z.infer<typeof SpatialSubjectDirectiveSchema>;

export const ShotSubjectGroupSchema = z.object({
  id: z.string().trim().min(1),
  actorId: z.string().trim().min(1).optional(),
  characterPackId: z.string().trim().min(1).optional(),
  /** Explicit expression inheritance/override/clear/neutral semantics for this shot. */
  expressionMode: z.enum(["inherit", "override", "clear", "neutral"]).optional(),
  anchorId: ElementIdSchema.nullable().optional(),
  traitIds: z.array(ElementIdSchema).optional(),
  lookIds: z.array(ElementIdSchema).optional(),
  actionIds: z.array(ElementIdSchema).optional(),
  voiceIds: z.array(ElementIdSchema).optional(),
});
export type ShotSubjectGroup = z.infer<typeof ShotSubjectGroupSchema>;

export const ShotFreeTextSchema = z.object({
  zh: z.string().optional(),
  en: z.string().optional(),
});
export type ShotFreeText = z.infer<typeof ShotFreeTextSchema>;

export const ShotRetakeSnapshotSchema = z.object({
  id: z.string().trim().min(1),
  label: z.string().trim().min(1),
  createdAt: z.string().trim().min(1),
  elements: z.array(ElementIdSchema),
  subjectGroups: z.array(ShotSubjectGroupSchema).optional(),
  freeText: ShotFreeTextSchema.optional(),
  targetModel: TargetModelIdSchema.optional(),
  modelVersion: z.string().trim().min(1).optional(),
  specs: SpecMetadataSchema,
  compiledPromptPreview: z.string().optional(),
  /** R12: media slots captured by a retake snapshot participate in audit/relink. */
  keyframes: z.array(ShotKeyframeSchema).optional(),
  controlPack: ShotControlPackRefSchema.optional(),
  refs: z.array(ReferenceAssetSchema).optional(),
  stageBlocking: z.array(StageBlockingActorSchema).optional(),
});
export type ShotRetakeSnapshot = z.infer<typeof ShotRetakeSnapshotSchema>;

/** D2/T20 local image edit lineage. Pixel files and their byte hashes stay in Project.mediaAssets. */
export const ShotLocalImageRetakeSchema = z.object({
  id: z.string().trim().min(1),
  createdAt: z.string().trim().min(1),
  sourceAssetId: z.string().trim().min(1),
  baseImageAssetId: z.string().trim().min(1),
  overlayAssetId: z.string().trim().min(1),
  maskAssetId: z.string().trim().min(1),
  outputAssetId: z.string().trim().min(1),
  parentRetakeId: z.string().trim().min(1).optional(),
  x: z.number().int(),
  y: z.number().int(),
  opacity: z.number().min(0).max(1),
  blendMode: z.enum(["normal", "multiply", "screen"]),
  maskChannel: z.literal("alpha"),
  colorSpace: z.literal("srgb-encoded-8bit"),
  processingAuthorizationConfirmed: z.literal(true),
});
export type ShotLocalImageRetake = z.infer<typeof ShotLocalImageRetakeSchema>;

/* -------------------------------------------------------------------------- */
/* C2/T17: episodic structure, physical locations, versioned assets & states   */
/* -------------------------------------------------------------------------- */

export const StoryOrderModeSchema = z.enum(["linear", "flashback", "parallel"]);
export type StoryOrderMode = z.infer<typeof StoryOrderModeSchema>;

export const EpisodeSchema = z.object({
  id: z.string().trim().min(1),
  name: z.union([z.string().trim().min(1), BilingualTextSchema]),
  order: z.number().int().nonnegative().optional(),
  summary: z.string().optional(),
  narrativeSceneIds: z.array(z.string().trim().min(1)).optional(),
  shotIds: z.array(z.string().trim().min(1)).optional(),
});
export type Episode = z.infer<typeof EpisodeSchema>;

export const PhysicalLocationSchema = z.object({
  id: z.string().trim().min(1),
  name: z.union([z.string().trim().min(1), BilingualTextSchema]),
  elements: z.array(ElementIdSchema).default([]),
  layout: z.record(z.string(), z.unknown()).optional(),
  notes: z.string().optional(),
});
export type PhysicalLocation = z.infer<typeof PhysicalLocationSchema>;

export const AssetStateValueSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export type AssetStateValue = z.infer<typeof AssetStateValueSchema>;

/** Story start/end state of an asset (hand holding prop, prop ownership, gaze direction, rain level...). */
export const AssetStateSchema = z.object({
  holdingHand: z.enum(["left", "right", "both", "none"]).optional(),
  holdingPropId: z.string().trim().min(1).optional(),
  propOwnerId: z.string().trim().min(1).optional(),
  gazeDirection: z.enum(["to_camera", "off_camera", "partner", "ahead", "down", "up"]).optional(),
  rainIntensity: z.enum(["none", "drizzle", "steady", "heavy", "storm"]).optional(),
  posture: z.string().trim().min(1).optional(),
  custom: z.record(z.string(), AssetStateValueSchema).optional(),
});
export type AssetState = z.infer<typeof AssetStateSchema>;

export const AssetVersionKindSchema = z.enum([
  "character",
  "non_human",
  "location",
  "scene",
  "wardrobe",
  "prop",
  "voice",
  "style",
  "environment",
  "other",
]);
export type AssetVersionKind = z.infer<typeof AssetVersionKindSchema>;

export const AssetVersionEnvironmentSchema = z.object({
  rainIntensity: z.enum(["none", "drizzle", "steady", "heavy", "storm"]).optional(),
  timeOfDay: z.string().trim().min(1).optional(),
  weatherElements: z.array(ElementIdSchema).optional(),
  note: z.string().optional(),
});
export type AssetVersionEnvironment = z.infer<typeof AssetVersionEnvironmentSchema>;

export const AssetVersionSchema = z.object({
  id: z.string().trim().min(1),
  assetId: z.string().trim().min(1),
  assetKind: AssetVersionKindSchema,
  version: z.string().trim().min(1),
  createdAt: z.string().trim().min(1),
  parentVersionId: z.string().trim().min(1).optional(),
  elements: z.array(ElementIdSchema).default([]),
  layout: z.record(z.string(), z.unknown()).optional(),
  environment: AssetVersionEnvironmentSchema.optional(),
  startState: AssetStateSchema.optional(),
  endState: AssetStateSchema.optional(),
  summary: z.string().optional(),
});
export type AssetVersion = z.infer<typeof AssetVersionSchema>;

export const AssetDependencyKindSchema = z.enum([
  "inherits",
  "wears",
  "holds",
  "located_at",
  "derived_from",
  "voices",
]);
export type AssetDependencyKind = z.infer<typeof AssetDependencyKindSchema>;

export const AssetDependencyEdgeSchema = z.object({
  fromAssetId: z.string().trim().min(1),
  toAssetId: z.string().trim().min(1),
  kind: AssetDependencyKindSchema,
  note: z.string().optional(),
});
export type AssetDependencyEdge = z.infer<typeof AssetDependencyEdgeSchema>;

/** C2: logical component + dependency manifest exported as a standalone file on exchange. */
export const AssetDependencyManifestSchema = z.object({
  schemaVersion: z.literal("1.0.0"),
  projectId: z.string().trim().min(1),
  generatedAt: z.string().trim().min(1),
  assets: z
    .array(
      z.object({
        assetId: z.string().trim().min(1),
        assetKind: AssetVersionKindSchema,
        currentVersionId: z.string().trim().min(1).optional(),
        versionIds: z.array(z.string().trim().min(1)).default([]),
      }),
    )
    .default([]),
  dependencies: z.array(AssetDependencyEdgeSchema).default([]),
  shotBindings: z
    .array(
      z.object({
        shotId: z.string().trim().min(1),
        finalized: z.boolean().default(false),
        assetVersions: z.record(z.string(), z.string().trim().min(1)).default({}),
      }),
    )
    .default([]),
});
export type AssetDependencyManifest = z.infer<typeof AssetDependencyManifestSchema>;

/* -------------------------------------------------------------------------- */
/* C3/T18: video reverse-inference & decoupled edit intents                   */
/* -------------------------------------------------------------------------- */

export const VideoEditIntentSchema = z.object({
  /** Keep the original clip content (do not regenerate it). */
  keepOriginalClip: z.boolean().default(false),
  /** Borrow motion/action from the source clip. */
  borrowMotion: z.boolean().default(false),
  /** Borrow camera movement from the source clip. */
  borrowCamera: z.boolean().default(false),
  /** Replace visual style (e.g. rain-night scene). */
  changeStyle: z.boolean().default(false),
  targetStyleNote: z.string().optional(),
  motionNote: z.string().optional(),
  cameraNote: z.string().optional(),
});
export type VideoEditIntent = z.infer<typeof VideoEditIntentSchema>;

export const VideoKeyframeSampleSchema = z.object({
  timeSec: z.number().nonnegative(),
  source: z.enum(["auto", "manual"]).default("auto"),
  imageUri: SafeAssetUriSchema.optional(),
  note: z.string().optional(),
});
export type VideoKeyframeSample = z.infer<typeof VideoKeyframeSampleSchema>;

export const VideoAnalysisSchema = z.object({
  cutPoints: z.array(z.number().nonnegative()).default([]),
  keyframes: z.array(VideoKeyframeSampleSchema).default([]),
  sourceDurationSec: z.number().nonnegative().optional(),
  sourceInSec: z.number().nonnegative().optional(),
  sourceOutSec: z.number().nonnegative().optional(),
  manualSupplements: z.array(z.number().nonnegative()).default([]),
  decodeFailed: z.boolean().default(false),
  decodeError: z.string().optional(),
  /** Source file is always kept so the user can review it after a decode failure. */
  originalFileRetained: z.boolean().default(true),
  /** Original video editing path is explicitly aborted after decode failure. */
  originalEditAborted: z.boolean().default(false),
  fallbackMode: z.enum(["none", "manual_frame_pick", "original_file_review"]).default("none"),
  fps: z.number().positive().optional(),
  timebase: MediaTimebaseSchema.optional(),
});
export type VideoAnalysis = z.infer<typeof VideoAnalysisSchema>;

/** Confirmed creative text. Media bindings below name project assets, never prompt fragments. */
export const RecipeInputsSchema = z.object({
  outfit: z.string().optional(),
  scene: z.string().optional(),
  world: z.string().optional(),
  scene_b: z.string().optional(),
  new_form: z.string().optional(),
});
export type RecipeInputs = z.infer<typeof RecipeInputsSchema>;

export const ShotSchema = z.object({
  id: z.string().trim().min(1),
  name: z.union([z.string().trim().min(1), BilingualTextSchema]).optional(),
  narrativeSceneId: z.string().trim().min(1).optional(),
  /** C2: episode membership for script -> episode -> scene -> shot organization. */
  episodeId: z.string().trim().min(1).optional(),
  elements: z.array(ElementIdSchema),
  subjectGroups: z.array(ShotSubjectGroupSchema).optional(),
  freeText: ShotFreeTextSchema.optional(),
  recipeId: RecipeIdSchema.optional(),
  /** Additional recipes follow the primary recipe, then canvas dependencies in edge order. */
  recipeIds: z.array(RecipeIdSchema).optional(),
  recipeInputs: RecipeInputsSchema.optional(),
  recipeMedia: z.object({
    ref_video: z.string().trim().min(1).optional(),
    audio: z.string().trim().min(1).optional(),
  }).optional(),
  characterPackIds: z.array(z.string().trim().min(1)).optional(),
  sceneSpecId: z.string().trim().min(1).optional(),
  specs: SpecMetadataSchema,
  durationSec: z.number().positive(),
  targetModel: TargetModelIdSchema.optional(),
  /** The selected machine version belongs to this target, not a future fallback. */
  modelVersion: z.string().trim().min(1).optional(),
  keyframes: z.array(ShotKeyframeSchema),
  cameraPath: CameraPathSchema.optional(),
  dialogue: z.array(DialogueLineSchema).optional(),
  stageBlocking: z.array(StageBlockingActorSchema).optional(),
  controlPack: ShotControlPackRefSchema.optional(),
  /** B3: ordered image semantic layers (grouping, hide, lock, reference binding and layered prompts). */
  semanticLayers: z.array(SemanticLayerSchema).optional(),
  /** C2: finalized shots keep their historical bindings; asset updates never silently rewrite them. */
  finalized: z.boolean().optional(),
  finalizedAt: z.string().trim().min(1).optional(),
  /** C2: pinned assetId -> versionId bindings captured for this shot. */
  assetVersions: z.record(z.string(), z.string().trim().min(1)).optional(),
  /** C2: per-shot state overrides (start/end state) without mutating shared asset versions. */
  assetStateOverrides: z.record(z.string(), AssetStateSchema).optional(),
  /** C3: video cut points, keyframes, source in/out points and decode fallback state. */
  videoAnalysis: VideoAnalysisSchema.optional(),
  /** C3: decoupled keep-original / borrow-motion / borrow-camera / change-style intents. */
  videoIntent: VideoEditIntentSchema.optional(),
  retakes: z.array(ShotRetakeSnapshotSchema).optional(),
  /** D2/T20 local compositing history. Media bytes, source metadata and hashes live in Project.mediaAssets. */
  localImageRetakes: z.array(ShotLocalImageRetakeSchema).optional(),
  /** sourceAssetId -> active localImageRetake id; absent entries use the original source asset. */
  activeLocalImageRetakes: z.record(z.string().trim().min(1), z.string().trim().min(1)).optional(),
  derivedFromGeneration: z
    .object({
      recordId: z.string().trim().min(1),
      batchId: z.string().trim().min(1),
      candidateId: z.string().trim().min(1),
      /** R06: confirmed media semantics for derived shots; video/audio originals keep their kind. */
      mediaKind: z.enum(["image", "video", "audio", "other"]).optional(),
      mediaUri: z.string().optional(),
      frameImageUri: z.string().optional(),
      /** R08: adopted refinement version actually used when the shot was captured. */
      refineAdoptionId: z.string().trim().min(1).optional(),
    })
    .optional(),
});
export type Shot = z.infer<typeof ShotSchema>;

export const ProjectLexiconRefSchema = z.object({
  source: z.enum(["starter", "local", "imported", "custom"]),
  version: z.string().trim().min(1),
  digest: z.string().trim().min(1),
  elementsCount: z.number().int().nonnegative(),
  specsCount: z.number().int().nonnegative(),
  recipesCount: z.number().int().nonnegative(),
  modelsCount: z.number().int().nonnegative(),
  modelProfileVersions: z.record(z.string().min(1), z.string().trim().min(1)).optional(),
  missingElementIds: z.array(z.string().trim().min(1)).optional(),
  missingRecipeIds: z.array(z.string().trim().min(1)).optional(),
  missingModelIds: z.array(z.string().trim().min(1)).optional(),
  note: z.string().optional(),
});
export type ProjectLexiconRef = z.infer<typeof ProjectLexiconRefSchema>;

export const ProjectMediaManifestEntrySchema = z.object({
  id: z.string().trim().min(1),
  ownerKind: z.string().trim().min(1),
  ownerId: z.string().trim().min(1),
  field: z.string().trim().min(1).optional(),
  mediaKind: z.enum(["image", "video", "audio", "vrm"]),
  uri: z.string().optional(),
  source: z.enum(["local", "url", "embedded", "desktop", "imported", "unknown"]).optional(),
  purpose: z.string().optional(),
  version: z.string().optional(),
  sha256: z.string().optional(),
  sizeBytes: z.number().int().nonnegative().optional(),
  mimeType: z.string().optional(),
  licenseStatus: z.enum(["unknown", "verified", "unverified", "restricted"]).optional(),
  missingReason: z.string().optional(),
  relinkStatus: z.enum(["portable", "needs_relink", "missing", "relinked"]).optional(),
  /** B1: stable relative reference inside a portable media pack (never a local absolute path). */
  relativeRef: z.string().trim().min(1).optional(),
  /** B1: mapped project asset slot and intake origin. */
  assetSlot: MediaAssetSlotSchema.optional(),
  origin: MediaIntakeOriginSchema.optional(),
  /** B1: detected image metadata for embedded content. */
  detectedFormat: z.string().trim().min(1).optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  hasMetadata: z.boolean().optional(),
});
export type ProjectMediaManifestEntry = z.infer<typeof ProjectMediaManifestEntrySchema>;

export const RefineRecompileResultSchema = z.object({
  prompt: z.string(),
  valid: z.boolean(),
  blocked: z.array(z.object({ ruleId: z.string().trim().min(1), message: z.string() })).default([]),
  warnings: z.array(z.object({ code: z.string().trim().min(1), message: z.string() })).default([]),
  compiledAt: z.string().trim().min(1).optional(),
});
export type RefineRecompileResult = z.infer<typeof RefineRecompileResultSchema>;

export const RefineAdoptionSchema = z.object({
  clipId: z.string().trim().min(1).optional(),
  id: z.string().trim().min(1),
  shotId: z.string().trim().min(1).optional(),
  createdAt: z.string().trim().min(1),
  adoptedAt: z.string().trim().min(1),
  source: z.enum(["llm", "manual", "external"]),
  targetModel: TargetModelIdSchema.optional(),
  language: z.enum(["zh", "en"]).optional(),
  baselinePrompt: z.string(),
  refinedPrompt: z.string(),
  diff: z.string(),
  recompileResult: RefineRecompileResultSchema,
  /** R08: baseline binding for the shot conditions and model used when the proposal was created. */
  baselineFingerprint: z.string().trim().min(1).optional(),
  baselineShotRevision: z.string().trim().min(1).optional(),
  targetModelVersion: z.string().trim().min(1).optional(),
  /** R08: version actually used by copy/capture/export/reopen after validation. */
  usedVersion: z.string().trim().min(1).optional(),
  /** R08: set when the baseline changed after proposal creation; adoption requires explicit rebind. */
  needsReconfirm: z.boolean().optional(),
  rebindConfirmedAt: z.string().trim().min(1).optional(),
  /** B2: structured field-level modifications accepted/rejected/locked for this adoption. */
  structuredChanges: z
    .array(
      z.object({
        id: z.string().trim().min(1),
        field: z.string().trim().min(1),
        before: z.string(),
        after: z.string(),
        kind: z.enum(["add", "remove", "replace"]),
        status: z.enum(["pending", "accepted", "rejected", "locked"]).default("pending"),
        evidence: z.string().optional(),
        inference: z.string().optional(),
        goal: z.string().optional(),
        regionId: z.string().trim().min(1).optional(),
      }),
    )
    .optional(),
  /** B2: image region analysis separating raw record evidence, model inference and user goals. */
  regionAnalysis: z
    .object({
      imageKind: z.enum(["image", "video", "unknown"]).optional(),
      hasMetadata: z.boolean().optional(),
      regions: z
        .array(
          z.object({
            id: z.string().trim().min(1),
            label: z.string().trim().min(1),
            box: z.object({
              x: z.number().min(0).max(1),
              y: z.number().min(0).max(1),
              width: z.number().positive().max(1),
              height: z.number().positive().max(1),
            }),
            evidence: z.array(z.string()).default([]),
            inference: z.array(z.string()).default([]),
            goal: z.array(z.string()).default([]),
            timecodeSec: z.number().nonnegative().optional(),
          }),
        )
        .default([]),
      evidence: z.array(z.string()).default([]),
      inference: z.array(z.string()).default([]),
      goals: z.array(z.string()).default([]),
      source: z.enum(["fixture", "llm", "manual", "desktop"]).optional(),
    })
    .optional(),
});
export type RefineAdoption = z.infer<typeof RefineAdoptionSchema>;

export const GenerationCostSchema = z
  .object({
    known: z.boolean(),
    amount: z.number().nonnegative().optional(),
    currency: z.string().trim().min(1).optional(),
    note: z.string().optional(),
    /** R05: per-currency known totals preserved even when the aggregate also has unknown items. */
    amountsByCurrency: z.record(z.string().trim().min(1), z.number().nonnegative()).optional(),
    /** R05: number of items whose cost was not reported in a mixed aggregate. */
    unreportedCount: z.number().int().nonnegative().optional(),
    /** R05: marks estimated (not yet paid) amounts. */
    estimated: z.boolean().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.known) {
      if (val.amount === undefined) {
        ctx.addIssue({ code: "custom", path: ["amount"], message: "Known cost requires amount" });
      }
      if (!val.currency) {
        ctx.addIssue({ code: "custom", path: ["currency"], message: "Known cost requires currency" });
      }
    }
  });
export type GenerationCost = z.infer<typeof GenerationCostSchema>;

// A frozen edit carries timing and tracks. Local retake history stays on its own clip.
export const ClipPlacementSchema = z.object({
  clipId: z.string().trim().min(1).optional(),
  shotId: z.string().trim().min(1),
  startSec: z.number().nonnegative(),
  durationSec: z.number().positive(),
  trackIndex: z.number().int().nonnegative().optional(),
  transitionIn: z.string().trim().min(1).optional(),
  transitionOut: z.string().trim().min(1).optional(),
  /** C3: source clip in/out points in seconds (must satisfy 0 <= in < out). */
  inSec: z.number().nonnegative().optional(),
  outSec: z.number().nonnegative().optional(),
  /** C3: playback speed multiplier and interpolation for motion/camera tracks. */
  speed: z.number().positive().optional(),
  interpolation: z.enum(["linear", "smooth", "ease_in", "ease_out", "step"]).optional(),
  /** C3: track-level audio volume and color grade stored outside prompt text. */
  volume: z.number().min(0).max(2).optional(),
  colorGrade: z.string().trim().min(1).optional(),
  /** C3: explicit multi-track placement (clip/action/camera/audio/subtitle). */
  clipTrackIndex: z.number().int().nonnegative().optional(),
  actionTrackIndex: z.number().int().nonnegative().optional(),
  cameraTrackIndex: z.number().int().nonnegative().optional(),
  audioTrackIndex: z.number().int().nonnegative().optional(),
  subtitleTrackIndex: z.number().int().nonnegative().optional(),
});

export const GenerationRequestSchema = z.object({
  clipId: z.string().trim().min(1).optional(),
  placement: ClipPlacementSchema.optional(),
  timebase: MediaTimebaseSchema.optional(),
  generationDurationSec: z.number().positive().optional(),
  projectId: z.string().trim().min(1),
  shotId: z.string().trim().min(1),
  shotRevision: z.string().trim().min(1),
  createdAt: z.string().trim().min(1),
  characters: z.array(
    z.object({
      id: z.string().trim().min(1),
      name: z.union([z.string(), BilingualTextSchema]).optional(),
      version: z.string().optional(),
      elements: z.array(ElementIdSchema),
      refs: z.array(ReferenceAssetSchema).optional(),
    }),
  ).default([]),
  scenes: z.array(
    z.object({
      id: z.string().trim().min(1),
      name: z.union([z.string(), BilingualTextSchema]).optional(),
      elements: z.array(ElementIdSchema),
      refs: z.array(ReferenceAssetSchema).optional(),
    }),
  ).default([]),
  props: z.array(z.string().trim().min(1)).default([]),
  costumes: z.array(z.string().trim().min(1)).default([]),
  styleBibleIds: z.array(ElementIdSchema).default([]),
  lexiconRef: ProjectLexiconRefSchema.optional(),
  targetModel: TargetModelIdSchema,
  routedModel: TargetModelIdSchema,
  modelVersion: z.string().trim().min(1).optional(),
  inputMode: InputModeSchema,
  language: z.enum(["zh", "en", "bilingual"]).default("zh"),
  prompt: z.string(),
  negative: z.string().optional(),
  params: z.record(z.string(), z.unknown()).default({}),
  references: z.array(
    z.object({
      id: z.string().trim().min(1).optional(),
      kind: z.enum(["image", "video", "audio", "vrm"]).optional(),
      role: z.string().trim().min(1).optional(),
      uri: z.string().optional(),
      purpose: z.string().optional(),
      source: ReferenceAssetSchema.shape.source,
      version: z.string().optional(),
      sha256: z.string().optional(),
      licenseStatus: z.enum(["unknown", "verified", "unverified", "restricted"]).optional(),
    }),
  ).default([]),
  camera: z.object({
    stageBlocking: z.array(StageBlockingActorSchema).optional(),
    cameraPath: CameraPathSchema.optional(),
    keyframes: z.array(ShotKeyframeSchema).optional(),
    controlDigest: z.string().optional(),
  }).default({}),
  externalModifications: z.object({
    prompt: z.string().optional(),
    negative: z.string().optional(),
    params: z.record(z.string(), z.unknown()).optional(),
    note: z.string().optional(),
  }).optional(),
  /** R06: structural shot snapshot at capture time; derive-next reads this, never the live draft. */
  shotSnapshot: ShotSchema.optional(),
  /** R08: refinement adoption version actually used for this captured request. */
  refineAdoptionId: z.string().trim().min(1).optional(),
  parentVersion: z.string().optional(),
  derivedFrom: z.object({
    recordId: z.string().trim().min(1),
    batchId: z.string().trim().min(1),
    candidateId: z.string().trim().min(1),
  }).optional(),
});
export type GenerationRequest = z.infer<typeof GenerationRequestSchema>;
export type GenerationExternalModifications = NonNullable<GenerationRequest["externalModifications"]>;

export const GenerationCandidateSchema = z.object({
  receiptId: z.string().trim().min(1).optional(),
  id: z.string().trim().min(1),
  batchId: z.string().trim().min(1),
  index: z.number().int().nonnegative(),
  status: z.enum(["pending", "generated", "adopted", "abandoned", "failed"]),
  mediaUri: z.string().optional(),
  mediaKind: z.enum(["image", "video", "audio", "other"]).optional(),
  mediaSha256: z.string().optional(),
  mediaVersion: z.string().optional(),
  reason: z.string().optional(),
  failureReason: z.string().optional(),
  retryOf: z.string().trim().min(1).optional(),
  parentCandidateId: z.string().trim().min(1).optional(),
  cost: GenerationCostSchema.optional(),
  /** R05: what the external platform actually changed for this candidate. */
  externalModifications: z.object({
    prompt: z.string().optional(),
    negative: z.string().optional(),
    params: z.record(z.string(), z.unknown()).optional(),
    note: z.string().optional(),
  }).optional(),
  estimatedCost: GenerationCostSchema.optional(),
  paidCost: GenerationCostSchema.optional(),
  source: z.enum(["manual", "external", "provider", "import"]).optional(),
  createdAt: z.string().trim().min(1),
  updatedAt: z.string().trim().min(1),
  adoptedAt: z.string().trim().min(1).optional(),
  revokedAt: z.string().trim().min(1).optional(),
  /** B3: workflow import whose controlled replay/result produced this candidate. */
  workflowImportId: z.string().trim().min(1).optional(),
});
export type GenerationCandidate = z.infer<typeof GenerationCandidateSchema>;

export const GenerationBatchSchema = z.object({
  id: z.string().trim().min(1),
  taskStatus: z.enum(["draft", "queued", "running", "succeeded", "partial", "failed", "abandoned"]),
  retryOf: z.string().trim().min(1).optional(),
  parentBatchId: z.string().trim().min(1).optional(),
  createdAt: z.string().trim().min(1),
  updatedAt: z.string().trim().min(1),
  cost: GenerationCostSchema,
  note: z.string().optional(),
  /** R05: batches sharing a billId are billed once; costBasis=explicit keeps manual known costs. */
  billId: z.string().trim().min(1).optional(),
  costBasis: z.enum(["explicit", "candidates"]).optional(),
  estimatedCost: GenerationCostSchema.optional(),
  paidCost: GenerationCostSchema.optional(),
  source: z.enum(["manual", "external", "provider", "import"]).optional(),
  candidates: z.array(GenerationCandidateSchema).default([]),
});
export type GenerationBatch = z.infer<typeof GenerationBatchSchema>;

export const GenerationAdoptionSchema = z.object({
  batchId: z.string().trim().min(1),
  candidateId: z.string().trim().min(1),
  adoptedAt: z.string().trim().min(1),
  reason: z.string().optional(),
  cost: GenerationCostSchema.optional(),
  revokedAt: z.string().trim().min(1).optional(),
  revokeReason: z.string().optional(),
});
export type GenerationAdoption = z.infer<typeof GenerationAdoptionSchema>;

export const GenerationRecordSchema = z.object({
  id: z.string().trim().min(1),
  fingerprint: z.string().trim().min(1),
  createdAt: z.string().trim().min(1),
  projectId: z.string().trim().min(1),
  shotId: z.string().trim().min(1),
  request: GenerationRequestSchema,
  batches: z.array(GenerationBatchSchema).default([]),
  adoptionHistory: z.array(GenerationAdoptionSchema).default([]),
  status: z.enum(["active", "all_abandoned", "failed", "retrying", "completed"]).optional(),
  notes: z.string().optional(),
  /** R06: traceable adopt/switch/revoke/restore/retry/abandon/backfill/cost events. */
  events: z.array(
    z.object({
      type: z.string().trim().min(1),
      at: z.string().trim().min(1),
      batchId: z.string().trim().min(1).optional(),
      candidateId: z.string().trim().min(1).optional(),
      reason: z.string().optional(),
      note: z.string().optional(),
    }),
  ).optional(),
});
export type GenerationRecord = z.infer<typeof GenerationRecordSchema>;

export const WorkflowImportRecordSchema = z.object({
  id: z.string().trim().min(1),
  name: z.string().trim().min(1),
  format: z.enum(["comfyui", "zsx", "unknown"]),
  formatVersion: z.string().trim().min(1).optional(),
  toolName: z.string().trim().min(1).optional(),
  toolVersion: z.string().trim().min(1).optional(),
  importedAt: z.string().trim().min(1),
  /** B3: importing a workflow only parses/validates/diagnoses; it never auto-executes. */
  executionPolicy: z.enum(["parse_only", "approved_contract_replay"]).default("parse_only"),
  compatibility: z.enum(["compatible", "partial", "incompatible"]),
  /** B3: artifact purpose detected separately for each import (never implies execution). */
  artifactKind: z
    .enum([
      "plain_text",
      "api_request",
      "native_project",
      "media",
      "comfyui_control_pack",
      "canvas",
      "executable_request",
      "comfyui_workflow",
      "unknown",
    ])
    .optional(),
  /** B3: byte SHA-256 of the imported source text for dedupe/evidence. */
  rawSha256: z.string().trim().min(1).optional(),
  /** B3: explicit user approval timestamp for contract replay (still never auto-executed on import). */
  replayApprovedAt: z.string().trim().min(1).optional(),
  nodeTypes: z.array(z.string()).default([]),
  nodeVersions: z.record(z.string(), z.string()).default({}),
  missingNodeTypes: z.array(z.string()).default([]),
  warnings: z.array(z.string()).default([]),
  lossNotes: z.array(z.string()).default([]),
  artifactPurpose: z.literal("executable_request").optional(),
  resultBackfilledAt: z.string().trim().min(1).optional(),
  generationRecordId: z.string().trim().min(1).optional(),
  candidateId: z.string().trim().min(1).optional(),
});
export type WorkflowImportRecord = z.infer<typeof WorkflowImportRecordSchema>;

export const NarrativeSceneGroupSchema = z.object({
  id: z.string().trim().min(1),
  name: z.union([z.string().trim().min(1), BilingualTextSchema]),
  order: z.number().int().nonnegative().optional(),
  /** C2: narrative scene (story scene) is distinct from the physical location it plays in. */
  locationId: z.string().trim().min(1).optional(),
  /** C2: explicit story-causality anchor; flashback/parallel scenes may point to a different scene. */
  continuityFromSceneId: z.string().trim().min(1).optional(),
  storyOrder: z.enum(["linear", "flashback", "parallel"]).optional(),
  episodeId: z.string().trim().min(1).optional(),
});
export type NarrativeSceneGroup = z.infer<typeof NarrativeSceneGroupSchema>;

export const SceneSpecSchema = z.object({
  id: z.string().trim().min(1),
  name: z.union([z.string().trim().min(1), BilingualTextSchema]),
  elements: z.array(ElementIdSchema),
  stage3dPresetId: z.string().trim().min(1).optional(),
  refs: z.array(ReferenceAssetSchema).optional(),
});
export type SceneSpec = z.infer<typeof SceneSpecSchema>;

const videoDigest = z.string().regex(/^[0-9a-f]{64}$/);

/** The offline tool reports decoded frame and audio comparisons. The receipt is not a signature. */
export const VideoRetakeReceiptSchema = z.object({
  format: z.literal("zsx-video-result-v1"),
  jobSha256: videoDigest,
  baseSha256: videoDigest,
  replacementSha256: videoDigest,
  outputSha256: videoDigest,
  fps: z.union([z.literal(24), z.literal(25), z.literal(30)]),
  ticksPerSecond: z.number().int().positive(),
  width: z.number().int().min(16).max(1920),
  height: z.number().int().min(16).max(1080),
  frameCount: z.number().int().positive(),
  startFrame: z.number().int().nonnegative(),
  endFrame: z.number().int().positive(),
  changedFrames: z.number().int().positive(),
  audioPcmSha256: videoDigest.nullable(),
}).refine((r) => r.changedFrames <= r.endFrame - r.startFrame &&
  r.endFrame <= r.frameCount && r.frameCount <= 600 * r.fps);
export type VideoRetakeReceipt = z.infer<typeof VideoRetakeReceiptSchema>;

/** A placement owns its edits, even when other placements refer to the same shot. */
export const LocalVideoRetakeSchema = z.object({
  sourceAssetId: z.string().trim().min(1),
  sourceSha256: videoDigest,
  activeId: z.string().trim().min(1).optional(),
  versions: z.array(z.object({
    id: z.string().trim().min(1),
    createdAt: z.string().trim().min(1),
    parentId: z.string().trim().min(1).optional(),
    replacementAssetId: z.string().trim().min(1),
    outputAssetId: z.string().trim().min(1),
    receipt: VideoRetakeReceiptSchema,
    processingAuthorizationConfirmed: z.literal(true),
  })).min(1),
});
export type LocalVideoRetake = z.infer<typeof LocalVideoRetakeSchema>;

export const TimelineClipSchema = ClipPlacementSchema.extend({
  /** Source-frame ranges are zero-based and half-open. No activeId means the source. */
  localVideoRetake: LocalVideoRetakeSchema.optional(),
});
export type TimelineClip = z.infer<typeof TimelineClipSchema>;

export const TimelineTrackSchema = z.object({
  index: z.number().int().nonnegative(),
  kind: z.enum(["video", "clip", "action", "camera", "audio", "control", "subtitle"]),
  label: z.string().trim().min(1).optional(),
  muted: z.boolean().optional(),
  locked: z.boolean().optional(),
  volume: z.number().min(0).max(2).optional(),
  speed: z.number().positive().optional(),
  interpolation: z.enum(["linear", "smooth", "ease_in", "ease_out", "step"]).optional(),
});
export type TimelineTrack = z.infer<typeof TimelineTrackSchema>;

export const TimelineSchema = z.object({
  fps: z.number().int().positive().optional(),
  aspectRatio: AspectRatioSchema.optional(),
  /** C3: explicit project timebase with an optional custom tick rate. */
  timebase: MediaTimebaseSchema.optional(),
  /** C3: output resolution metadata (D4; never injected into prompt text). */
  resolution: z
    .object({
      width: z.number().int().positive(),
      height: z.number().int().positive(),
      label: z.enum(["480p", "540p", "720p", "1080p", "2k", "4k"]).optional(),
    })
    .optional(),
  tracks: z.array(TimelineTrackSchema).optional(),
  clips: z.array(TimelineClipSchema),
});
export type Timeline = z.infer<typeof TimelineSchema>;

export const CanvasAssetSpecSchema = z.object({
  id: z.string().trim().min(1),
  kind: z.enum(["asset", "image", "prompt", "recipe"]),
  label: z.string().trim().min(1),
  elementIds: z.array(ElementIdSchema).optional(),
  recipeId: RecipeIdSchema.optional(),
  imageUri: SafeAssetUriSchema.optional(),
  promptText: z.string().optional(),
  characterPackId: z.string().trim().min(1).optional(),
  sceneSpecId: z.string().trim().min(1).optional(),
  /** B1: project-level asset mapping metadata for portable media handoff. */
  slot: MediaAssetSlotSchema.optional(),
  purpose: z.string().trim().min(1).optional(),
  origin: MediaIntakeOriginSchema.optional(),
  source: z.enum(["local", "url", "embedded", "desktop", "imported", "unknown"]).optional(),
  license_status: z.enum(["unknown", "verified", "unverified", "restricted"]).optional(),
  version: z.string().trim().min(1).optional(),
  sha256: z.string().trim().min(1).optional(),
  size_bytes: z.number().int().nonnegative().optional(),
  mime_type: z.string().trim().min(1).optional(),
  detected_format: z.string().trim().min(1).optional(),
  detected_width: z.number().int().positive().optional(),
  detected_height: z.number().int().positive().optional(),
  has_metadata: z.boolean().optional(),
});
export type CanvasAssetSpec = z.infer<typeof CanvasAssetSpecSchema>;

export const CanvasEdgeSpecSchema = z.object({
  id: z.string().trim().min(1),
  source: z.string().trim().min(1),
  target: z.string().trim().min(1),
  portType: z.enum([
    "subject",
    "world",
    "style",
    "sound",
    "first_frame",
    "last_frame",
    "ref_image",
    "canonical_prompt",
  ]),
});
export type CanvasEdgeSpec = z.infer<typeof CanvasEdgeSpecSchema>;

export const CanvasBindingsSchema = z.object({
  assets: z.array(CanvasAssetSpecSchema),
  edges: z.array(CanvasEdgeSpecSchema),
});
export type CanvasBindings = z.infer<typeof CanvasBindingsSchema>;

export const ProjectSchema = z.object({
  id: z.string().trim().min(1),
  name: z.union([z.string().trim().min(1), BilingualTextSchema]),
  version: SemverSchema,
  characters: z.array(CharacterPackSchema),
  scenes: z.array(SceneSpecSchema),
  narrativeScenes: z.array(NarrativeSceneGroupSchema).optional(),
  shots: z.array(ShotSchema),
  timeline: TimelineSchema,
  defaultSpecs: SpecMetadataSchema.optional(),
  styleBibleIds: z.array(ElementIdSchema).optional(),
  canvasBindings: CanvasBindingsSchema.optional(),
  /** Original requirement lexicon provenance (never overwritten by loading/switching lexicons). */
  lexiconRef: ProjectLexiconRefSchema.optional(),
  /** R11: snapshot of the currently available lexicon in this environment. */
  availableLexiconRef: ProjectLexiconRefSchema.optional(),
  /** R11: snapshot of the lexicon actually used by the latest compilation. */
  compiledLexiconRef: ProjectLexiconRefSchema.optional(),
  /** Portable media inventory for cross-device handoff; blob/file paths are never portable. */
  mediaManifest: z.array(ProjectMediaManifestEntrySchema).optional(),
  /** Immutable external-generation condition and candidate/adoption records. */
  generationRecords: z.array(GenerationRecordSchema).optional(),
  /** Persisted LLM refinement adoptions with baseline, diff and deterministic recompile. */
  refineAdoptions: z.array(RefineAdoptionSchema).optional(),
  /** Explicit choice by shot. Null restores the base. Absent legacy history is unselected. */
  refineSelection: z.record(z.string(), z.string().trim().min(1).nullable()).optional(),
  /** Repeated placements have independent choices even when their prompts and timings match. */
  refineClipSelection: z.record(z.string(), z.string().trim().min(1).nullable()).optional(),
  offlineDeliveries: z.array(OfflineDeliveryManifestSchema).optional(),
  /** B3: imported workflow diagnostics and result association (never auto-executed). */
  workflowImports: z.array(WorkflowImportRecordSchema).optional(),
  /** B1: project-level media asset library mapped to asset slots (subject/action/scene/prop/wardrobe/style/voice). */
  mediaAssets: z.array(ReferenceAssetSchema).optional(),
  /** C2: episodes (script -> episode -> scene -> shot). */
  episodes: z.array(EpisodeSchema).optional(),
  /** C2: physical locations, distinct from narrative scenes. */
  locations: z.array(PhysicalLocationSchema).optional(),
  /** C2: versioned characters, non-human subjects, layouts/environments, wardrobe, props, voices, styles. */
  assetVersions: z.array(AssetVersionSchema).optional(),
  /** C2: logical asset dependency edges (component manifest). */
  assetDependencies: z.array(AssetDependencyEdgeSchema).optional(),
});
export type Project = z.infer<typeof ProjectSchema>;

export const CanonicalSlotsSchema = z.object({
  subject: z.array(ElementIdSchema).optional(),
  action: z.array(ElementIdSchema).optional(),
  world: z.array(ElementIdSchema).optional(),
  style: z.array(ElementIdSchema).optional(),
  genre: z.array(ElementIdSchema).optional(),
  lighting: z.array(ElementIdSchema).optional(),
  color: z.array(ElementIdSchema).optional(),
  camera: z.array(ElementIdSchema).optional(),
  quality: z.array(ElementIdSchema).optional(),
  sound: z.array(ElementIdSchema).optional(),
});
export type CanonicalSlots = z.infer<typeof CanonicalSlotsSchema>;

export const CanonicalReferenceSchema = z.object({
  /** Provenance is kept beside the binding and is not rendered into prompt text. */
  id: z.string().trim().min(1).optional(),
  version: z.string().trim().min(1).optional(),
  sha256: z.string().trim().min(1).optional(),
  licenseStatus: z.enum(["unknown", "verified", "unverified", "restricted"]).optional(),
  purpose: z.string().trim().min(1).optional(),
  source: ReferenceAssetSchema.shape.source,
  role: z.enum([
    "first_frame",
    "last_frame",
    "middle_frame",
    "reference_image",
    "reference_video",
    "feature_video",
    "base_video",
    "reference_audio",
    "voice",
    "element",
  ]),
  uri: SafeAssetUriSchema,
  keep: z.string().trim().min(1).optional(),
  drop: z.string().trim().min(1).optional(),
  label: z.string().trim().min(1).optional(),
});
export type CanonicalReference = z.infer<typeof CanonicalReferenceSchema>;

export const CanonicalSegmentSchema = z
  .object({
    index: z.number().int().nonnegative(),
    startSec: z.number().nonnegative(),
    endSec: z.number().positive(),
    prompt: z
      .object({
        zh: z.string().trim().min(1).optional(),
        en: z.string().trim().min(1).optional(),
      })
      .optional(),
    elementIds: z.array(ElementIdSchema).optional(),
    cameraMoveId: ElementIdSchema.optional(),
  })
  .superRefine((val, ctx) => {
    if (val.endSec <= val.startSec) {
      ctx.addIssue({
        code: "custom",
        path: ["endSec"],
        message: "Segment endSec must be strictly greater than startSec",
      });
    }
  });
export type CanonicalSegment = z.infer<typeof CanonicalSegmentSchema>;

export const CanonicalPromptSchema = z.object({
  version: SemverSchema,
  language: z.enum(["zh", "en", "bilingual"]).optional(),
  slots: CanonicalSlotsSchema,
  elementIds: z.array(ElementIdSchema).optional(),
  recipeIds: z.array(RecipeIdSchema).optional(),
  freeText: ShotFreeTextSchema.optional(),
  negativeHints: z.array(z.string().trim().min(1)).optional(),
  references: z.array(CanonicalReferenceSchema).optional(),
  dialogue: z.array(DialogueLineSchema).optional(),
  segments: z.array(CanonicalSegmentSchema).optional(),
});
export type CanonicalPrompt = z.infer<typeof CanonicalPromptSchema>;

export const ModelVersionEntrySchema = z.object({
  version: z.string().trim().min(1),
  lifecycle: LifecycleStateSchema,
  isDefault: z.boolean().optional(),
  notes: z.string().optional(),
  deprecatedFields: z.array(z.string().trim().min(1)).optional(),
});
export type ModelVersionEntry = z.infer<typeof ModelVersionEntrySchema>;

export const ModelLanguageProfileSchema = z.object({
  preferred: z.enum(["zh", "en", "bilingual"]),
  supported: z.array(z.string().trim().min(1)).min(1),
  dialogueLanguages: z.array(z.string().trim().min(1)).optional(),
});
export type ModelLanguageProfile = z.infer<typeof ModelLanguageProfileSchema>;

export const ModelMaxLengthSchema = z.object({
  unit: z.enum(["chars", "tokens", "words"]),
  limit: z.number().int().positive(),
  nonEnLimit: z.number().int().positive().optional(),
  negativeLimit: z.number().int().positive().optional(),
});
export type ModelMaxLength = z.infer<typeof ModelMaxLengthSchema>;

export const ModelNegativePolicySchema = z.object({
  mode: z.enum(["dedicated_field", "positive_rewrite", "inline_selective", "cli_flag_no"]),
  fieldName: z.string().trim().min(1).optional(),
  cliFlag: z.string().trim().min(1).optional(),
  notes: z.string().optional(),
});
export type ModelNegativePolicy = z.infer<typeof ModelNegativePolicySchema>;

export const ModelNativeCapabilitiesSchema = z.object({
  cameraControl: z.boolean().optional(),
  styleEnum: z.boolean().optional(),
  audioSync: z.boolean().optional(),
  multiShot: z.boolean().optional(),
  firstLastFrame: z.boolean().optional(),
  referenceAssets: z.boolean().optional(),
  cliParameters: z.boolean().optional(),
  seed: z.boolean().optional(),
  templates: z.boolean().optional(),
});
export type ModelNativeCapabilities = z.infer<typeof ModelNativeCapabilitiesSchema>;

export const ModelConstraintsSchema = z
  .object({
    durationsSec: z.array(z.number().positive()).optional(),
    minDurationSec: z.number().positive().optional(),
    maxDurationSec: z.number().positive().optional(),
    aspectRatios: z.array(AspectRatioSchema).optional(),
    resolutions: z.array(z.string().trim().min(1)).optional(),
    maxRefImages: z.number().int().nonnegative().optional(),
    maxRefVideos: z.number().int().nonnegative().optional(),
    maxRefAudio: z.number().int().nonnegative().optional(),
    supportsAdaptiveRatio: z.boolean().optional(),
  })
  .superRefine((val, ctx) => {
    if (
      val.minDurationSec !== undefined &&
      val.maxDurationSec !== undefined &&
      val.maxDurationSec < val.minDurationSec
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["maxDurationSec"],
        message: "maxDurationSec must be greater than or equal to minDurationSec",
      });
    }
  });
export type ModelConstraints = z.infer<typeof ModelConstraintsSchema>;

export const ModelProfileSchema = z.object({
  id: TargetModelIdSchema,
  modality: z.enum(["video", "image", "multimodal"]),
  vendor: z.string().trim().min(1).optional(),
  name: BilingualTextSchema.optional(),
  lifecycle: LifecycleStateSchema,
  fallbackModels: z.array(z.string().trim().min(1)).optional(),
  versions: z.array(ModelVersionEntrySchema).min(1),
  language: ModelLanguageProfileSchema,
  maxLength: ModelMaxLengthSchema,
  negativePolicy: ModelNegativePolicySchema,
  nativeCapabilities: ModelNativeCapabilitiesSchema,
  constraints: ModelConstraintsSchema.optional(),
  promptStructure: z.string().optional(),
  referenceSyntax: z.string().optional(),
  multishotSyntax: z.string().optional(),
  knownTraps: z.array(z.string()).optional(),
  sources: z.array(z.string().trim().min(1)).optional(),
});
export type ModelProfile = z.infer<typeof ModelProfileSchema>;
