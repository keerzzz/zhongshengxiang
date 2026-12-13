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
import { SpecMetadataSchema } from "./spec-metadata.js";

export { ElementIdSchema, RecipeIdSchema, SpecIdSchema };
export type { ElementId, RecipeId, SpecId };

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
  specs: SpecMetadataSchema,
  compiledPromptPreview: z.string().optional(),
});
export type ShotRetakeSnapshot = z.infer<typeof ShotRetakeSnapshotSchema>;

export const ShotSchema = z.object({
  id: z.string().trim().min(1),
  name: z.union([z.string().trim().min(1), BilingualTextSchema]).optional(),
  narrativeSceneId: z.string().trim().min(1).optional(),
  elements: z.array(ElementIdSchema),
  subjectGroups: z.array(ShotSubjectGroupSchema).optional(),
  freeText: ShotFreeTextSchema.optional(),
  recipeId: RecipeIdSchema.optional(),
  characterPackIds: z.array(z.string().trim().min(1)).optional(),
  sceneSpecId: z.string().trim().min(1).optional(),
  specs: SpecMetadataSchema,
  durationSec: z.number().positive(),
  targetModel: TargetModelIdSchema.optional(),
  keyframes: z.array(ShotKeyframeSchema),
  cameraPath: CameraPathSchema.optional(),
  dialogue: z.array(DialogueLineSchema).optional(),
  stageBlocking: z.array(StageBlockingActorSchema).optional(),
  controlPack: ShotControlPackRefSchema.optional(),
  retakes: z.array(ShotRetakeSnapshotSchema).optional(),
});
export type Shot = z.infer<typeof ShotSchema>;

export const NarrativeSceneGroupSchema = z.object({
  id: z.string().trim().min(1),
  name: z.union([z.string().trim().min(1), BilingualTextSchema]),
  order: z.number().int().nonnegative().optional(),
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

export const TimelineClipSchema = z.object({
  shotId: z.string().trim().min(1),
  startSec: z.number().nonnegative(),
  durationSec: z.number().positive(),
  trackIndex: z.number().int().nonnegative().optional(),
  transitionIn: z.string().trim().min(1).optional(),
  transitionOut: z.string().trim().min(1).optional(),
});
export type TimelineClip = z.infer<typeof TimelineClipSchema>;

export const TimelineTrackSchema = z.object({
  index: z.number().int().nonnegative(),
  kind: z.enum(["video", "audio", "control", "subtitle"]),
  label: z.string().trim().min(1).optional(),
  muted: z.boolean().optional(),
});
export type TimelineTrack = z.infer<typeof TimelineTrackSchema>;

export const TimelineSchema = z.object({
  fps: z.number().int().positive().optional(),
  aspectRatio: AspectRatioSchema.optional(),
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
