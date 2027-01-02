import type { LexiconRegistry } from "@zsx/lexicon";
import type {
  BilingualText,
  CanonicalPrompt,
  CanonicalReference,
  CanvasAssetSpec,
  CanvasEdgeSpec,
  CharacterPack,
  DialogueLine,
  InputMode,
  Project,
  ReferenceAsset,
  Shot,
  ShotControlPackRef,
  SpatialSubjectDirective,
  Spec,
  TargetModelId,
} from "@zsx/spec";
import {
  containsPrivateDeliveryData,
  DEFAULT_MEDIA_FPS,
  formatTimecodeFrames,
  resolveTimebase,
  secondsToFrames,
  secondsToTicks,
  type ResolvedTimebase,
  type TimelineClip,
} from "@zsx/spec";
import { createCompiler, resolvePromptFormat } from "./compile.js";
import { productionFailure } from "./pipeline/production.js";
import { checkShotMedia } from "./pipeline/media.js";
import { RECIPE_INPUT_SLOTS } from "./pipeline/recipe-inputs.js";
import {
  EMPTY_ASSET_SELECTION_STATE,
  applyAssetAction,
  getElementAssetRole,
  type AssetSelectionState,
} from "./pipeline/cardinality.js";
import { routeModel } from "./pipeline/route.js";
import { expandRecipes } from "./pipeline/expand-recipes.js";
import { isExpressionElementId } from "./pipeline/subject-consistency.js";
import type { CompileInput, CompileResult, CompileWarning, SubjectGroupInput } from "./types.js";

/**
 * Reconstructs a single structured `SubjectGroupInput` from a persisted `CharacterPack`
 * using the same `applyAssetAction` state machine as S1 workbench, preserving distinct
 * per-character attribution (anchor, traits, look, actions, defaultVoiceId) even when
 * multiple characters share common elements (e.g. two men where only one is a barista).
 */
export function buildSubjectGroupFromCharacterPack(
  charPack: Pick<CharacterPack, "id" | "elements" | "defaultVoiceId">,
): SubjectGroupInput | null {
  let state: AssetSelectionState = EMPTY_ASSET_SELECTION_STATE;
  for (const id of charPack.elements) {
    const desc = getElementAssetRole(id);
    if (desc.scope !== "subject") {
      continue;
    }
    const action = state.subjects.length === 0 && desc.isSubjectEntity ? "select" : "insert";
    state = applyAssetAction(state, id, action).nextState;
  }
  if (charPack.defaultVoiceId) {
    const voiceDesc = getElementAssetRole(charPack.defaultVoiceId);
    if (voiceDesc.scope === "subject") {
      state = applyAssetAction(state, charPack.defaultVoiceId, "insert").nextState;
    }
  }
  const group = state.subjects[0];
  if (!group) {
    return null;
  }
  return {
    id: charPack.id,
    characterPackId: charPack.id,
    anchorId: group.anchorId,
    traitIds: group.traitIds,
    lookIds: group.lookIds,
    actionIds: group.actionIds,
    voiceIds: group.voiceIds,
  };
}

export interface BuildShotCompileInputOptions {
  readonly alignedDurationSec?: number | undefined;
  readonly clipId?: string | undefined;
  readonly defaultTargetModel?: TargetModelId | undefined;
  readonly modelVersions?: Record<string, string> | undefined;
  readonly language?: "zh" | "en" | "bilingual" | undefined;
  readonly compiledUpstreamShots?: ReadonlyMap<string, CompiledSequenceShot> | undefined;
  readonly spatialDirectives?: readonly SpatialSubjectDirective[] | undefined;
  readonly sharedCanvasAssets?: readonly CanvasAssetSpec[] | undefined;
  readonly canvasEdges?: readonly CanvasEdgeSpec[] | undefined;
}

export interface BuiltShotCompileInput {
  readonly controlPack?: ShotControlPackRef;
  readonly compileInput: CompileInput;
  readonly specs: Spec;
  readonly inputMode: InputMode;
  readonly targetModel: TargetModelId;
  readonly modelVersion?: string | undefined;
  readonly references: CanonicalReference[];
  readonly continuityDependencies: string[];
  readonly unresolvedReferenceUris: string[];
  readonly dialogue: DialogueLine[];
  readonly elementIds: string[];
  readonly effectiveSubjectGroups: SubjectGroupInput[];
  readonly suppressedExpressionIds: string[];
  readonly elementSources: Readonly<Record<string, "project" | "pack" | "shot" | "scene" | "canvas">>;
  /** B3: semantic layer ids whose referenceUri has no bound referenceAssetId. */
  readonly semanticLayerWarnings?: string[] | undefined;
}

export interface ResolvedEffectiveShotAspectRatio {
  readonly built: BuiltShotCompileInput;
  readonly effectiveAspectRatio?: string | undefined;
  readonly lockedByRecipe: boolean;
  readonly inputMode: InputMode;
}

export interface CompileProjectSequenceOptions {
  readonly defaultTargetModel?: TargetModelId;
  readonly modelVersions?: Record<string, string>;
  readonly language?: "zh" | "en" | "bilingual";
  readonly spatialDirectivesByShotId?: Readonly<
    Record<string, readonly SpatialSubjectDirective[]>
  >;
  readonly spatialWarningsByShotId?: Readonly<Record<string, readonly CompileWarning[]>>;
}

export interface ShotCompleteness {
  readonly hasSubject: boolean;
  readonly hasWorld: boolean;
  readonly hasCamera: boolean;
  readonly hasSound: boolean;
}

export interface CompiledSequenceShot {
  readonly finalized?: boolean;
  readonly clipId?: string;
  readonly refineAdoptionId?: string;
  readonly shotId: string;
  readonly index: number;
  readonly name: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly durationSec: number;
  readonly transitionIn?: string;
  readonly transitionOut?: string;
  readonly targetModel: TargetModelId;
  readonly modelVersion?: string;
  readonly inputMode: InputMode;
  readonly aspectRatio?: string;
  readonly completeness: ShotCompleteness;
  readonly references: CanonicalReference[];
  readonly continuityDependencies: string[];
  readonly controlPack?: ShotControlPackRef;
  readonly dialogue: DialogueLine[];
  readonly compileResult: CompileResult;
  readonly unresolvedReferenceUris?: readonly string[];
  /** C3/T18: timeline/source media alignment shared by Web and Desktop. */
  readonly mediaTiming?: ShotMediaTiming | undefined;
}

export interface ProjectSequenceDiagnostics {
  readonly totalDurationSec: number;
  readonly shotCount: number;
  readonly readyCount: number;
  readonly warningShotCount: number;
  readonly blockedShotCount: number;
  readonly aspectRatioDrift: boolean;
  readonly distinctAspectRatios: string[];
  readonly unresolvedReferenceUris: string[];
  readonly retiredModelFallbacks: string[];
  readonly canExport: boolean;
}

export interface ProjectSequenceCompileResult {
  readonly language?: "zh" | "en" | "bilingual";
  readonly projectId: string;
  readonly projectName: string;
  readonly shots: CompiledSequenceShot[];
  readonly diagnostics: ProjectSequenceDiagnostics;
  /** C3/T18: resolved shared timebase used for all timeline math in this compile. */
  readonly timebase?: ResolvedTimebase | undefined;
}

export interface ProductionManifestShot {
  readonly clipId?: string;
  readonly refineAdoptionId?: string;
  readonly shotId: string;
  readonly index: number;
  readonly name: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly durationSec: number;
  readonly transitionIn?: string;
  readonly transitionOut?: string;
  readonly targetModel: TargetModelId;
  readonly routedFromModel?: string;
  readonly modelVersion?: string;
  readonly inputMode: InputMode;
  readonly aspectRatio?: string;
  readonly prompt: string;
  readonly negative?: string;
  readonly params: Record<string, unknown>;
  readonly references: CanonicalReference[];
  readonly continuityDependencies: string[];
  readonly controlPack?: ShotControlPackRef;
  readonly dialogue: DialogueLine[];
  readonly warnings: CompileResult["warnings"];
  readonly mediaTiming?: ShotMediaTiming;
}

export interface ProductionManifest {
  readonly schemaVersion: "1.0.0";
  readonly projectId: string;
  readonly projectName: string;
  readonly totalDurationSec: number;
  readonly canExport: true;
  readonly diagnostics: ProjectSequenceDiagnostics;
  readonly shots: ProductionManifestShot[];
  readonly timebase?: ResolvedTimebase;
}

export type ProductionManifestBuildResult =
  | { readonly ok: true; readonly manifest: ProductionManifest }
  | { readonly ok: false; readonly blockedShotIds: string[]; readonly reason: string };

export interface SequenceExportsBundle {
  readonly manifest: ProductionManifestBuildResult;
  readonly markdown: string;
  readonly csv: string;
  readonly fcpxml: string;
}

type AlignedShotClip = Omit<TimelineClip, "shotId"> & {
  readonly shot: Shot;
  readonly endSec: number;
};

/** C3: resolved media timing for one compiled shot. */
export interface ShotMediaTiming {
  readonly fps: number;
  readonly timebase: ResolvedTimebase;
  readonly timelineStartSec: number;
  readonly timelineEndSec: number;
  readonly timelineDurationSec: number;
  readonly timelineStartFrame: number;
  readonly timelineEndFrame: number;
  readonly timelineStartTicks: number;
  readonly timelineEndTicks: number;
  readonly startTimecode: string;
  readonly endTimecode: string;
  readonly sourceInSec: number;
  readonly sourceOutSec: number;
  readonly sourceInFrame: number;
  readonly sourceOutFrame: number;
  readonly speed: number;
  readonly interpolation?: string | undefined;
  readonly volume?: number | undefined;
  readonly colorGrade?: string | undefined;
  readonly trackIndex?: number | undefined;
  readonly clipTrackIndex?: number | undefined;
  readonly actionTrackIndex?: number | undefined;
  readonly cameraTrackIndex?: number | undefined;
  readonly audioTrackIndex?: number | undefined;
  readonly subtitleTrackIndex?: number | undefined;
  readonly transitionIn?: string | undefined;
  readonly transitionOut?: string | undefined;
  readonly cutPoints: readonly number[];
  readonly keyframes: readonly { readonly timeSec: number; readonly frame: number; readonly source: "auto" | "manual" }[];
  readonly manualSupplements: readonly number[];
  readonly keepOriginalClip?: boolean | undefined;
  readonly borrowMotion?: boolean | undefined;
  readonly borrowCamera?: boolean | undefined;
  readonly changeStyle?: boolean | undefined;
}

const DEFAULT_TRACK_INDICES: Readonly<Record<"clip" | "action" | "camera" | "audio" | "subtitle", number>> = {
  clip: 0,
  action: 1,
  camera: 2,
  audio: 3,
  subtitle: 4,
};

/** Resolves the effective project media timebase (explicit timebase, fps, default 24fps). */
export function resolveProjectTimebase(project: Pick<Project, "timeline">): ResolvedTimebase {
  return resolveTimebase({
    fps: project.timeline.timebase?.fps ?? project.timeline.fps ?? DEFAULT_MEDIA_FPS,
    ...(project.timeline.timebase !== undefined ? { timebase: project.timeline.timebase } : {}),
  });
}

/** Builds deterministic timing metadata for one shot from its aligned clip. */
export function buildShotMediaTiming(
  clip: AlignedShotClip,
  timebase: ResolvedTimebase,
): ShotMediaTiming {
  const speed = clip.speed !== undefined && clip.speed > 0 ? clip.speed : 1;
  const sourceInSec = clip.inSec ?? 0;
  const rawOut = clip.outSec ?? sourceInSec + clip.durationSec * speed;
  const sourceOutSec = Math.max(sourceInSec, rawOut);
  const timelineStartFrame = secondsToFrames(clip.startSec, timebase);
  const timelineEndFrame = secondsToFrames(clip.endSec, timebase);
  const timelineStartTicks = secondsToTicks(clip.startSec, timebase);
  const timelineEndTicks = secondsToTicks(clip.endSec, timebase);
  const cutPoints = [...(clip.shot.videoAnalysis?.cutPoints ?? [])];
  const keyframes = [
    ...(clip.shot.videoAnalysis?.keyframes ?? []).map((kf) => ({
      timeSec: kf.timeSec,
      frame: secondsToFrames(kf.timeSec, timebase),
      source: kf.source,
    })),
    ...(clip.shot.keyframes ?? [])
      .filter((kf) => !(clip.shot.videoAnalysis?.keyframes ?? []).some((v) => v.timeSec === kf.timeSec))
      .map((kf) => ({
        timeSec: kf.timeSec,
        frame: secondsToFrames(kf.timeSec, timebase),
        source: "auto" as const,
      })),
  ];
  return {
    fps: timebase.fps,
    timebase,
    timelineStartSec: clip.startSec,
    timelineEndSec: clip.endSec,
    timelineDurationSec: clip.durationSec,
    timelineStartFrame,
    timelineEndFrame,
    timelineStartTicks,
    timelineEndTicks,
    startTimecode: formatTimecodeFrames(timelineStartFrame, timebase),
    endTimecode: formatTimecodeFrames(timelineEndFrame, timebase),
    sourceInSec,
    sourceOutSec,
    sourceInFrame: secondsToFrames(sourceInSec, timebase),
    sourceOutFrame: secondsToFrames(sourceOutSec, timebase),
    speed,
    ...(clip.interpolation !== undefined ? { interpolation: clip.interpolation } : {}),
    ...(clip.volume !== undefined ? { volume: clip.volume } : {}),
    ...(clip.colorGrade !== undefined ? { colorGrade: clip.colorGrade } : {}),
    ...(clip.trackIndex !== undefined ? { trackIndex: clip.trackIndex } : {}),
    ...(clip.clipTrackIndex !== undefined ? { clipTrackIndex: clip.clipTrackIndex } : {}),
    ...(clip.actionTrackIndex !== undefined ? { actionTrackIndex: clip.actionTrackIndex } : {}),
    ...(clip.cameraTrackIndex !== undefined ? { cameraTrackIndex: clip.cameraTrackIndex } : {}),
    ...(clip.audioTrackIndex !== undefined ? { audioTrackIndex: clip.audioTrackIndex } : {}),
    ...(clip.subtitleTrackIndex !== undefined ? { subtitleTrackIndex: clip.subtitleTrackIndex } : {}),
    ...(clip.transitionIn !== undefined ? { transitionIn: clip.transitionIn } : {}),
    ...(clip.transitionOut !== undefined ? { transitionOut: clip.transitionOut } : {}),
    cutPoints,
    keyframes,
    manualSupplements: [...(clip.shot.videoAnalysis?.manualSupplements ?? [])],
    ...(clip.shot.videoIntent
      ? {
          keepOriginalClip: clip.shot.videoIntent.keepOriginalClip,
          borrowMotion: clip.shot.videoIntent.borrowMotion,
          borrowCamera: clip.shot.videoIntent.borrowCamera,
          changeStyle: clip.shot.videoIntent.changeStyle,
        }
      : {}),
  };
}

function resolveBilingualLabel(
  value: string | BilingualText | undefined,
  fallback: string,
  preferEn = false,
): string {
  if (typeof value === "string") {
    return value.trim() || fallback;
  }
  if (value) {
    const primary = preferEn ? value.en : value.zh;
    const secondary = preferEn ? value.zh : value.en;
    return primary.trim() || secondary.trim() || fallback;
  }
  return fallback;
}

function pushUnique(target: string[], items: readonly string[] | undefined): void {
  if (!items) {
    return;
  }
  for (const item of items) {
    if (item && !target.includes(item)) {
      target.push(item);
    }
  }
}

function alignTimelineShots(project: Pick<Project, "timeline" | "shots">): AlignedShotClip[] {
  const shotsById = new Map(project.shots.map((shot) => [shot.id, shot]));

  if (project.timeline.clips.length > 0) {
    const sortedClips = [...project.timeline.clips].sort((a, b) => a.startSec - b.startSec);
    const aligned: AlignedShotClip[] = [];
    for (const clip of sortedClips) {
      const shot = shotsById.get(clip.shotId);
      if (!shot) {
        continue;
      }
      aligned.push({ ...clip, shot, endSec: clip.startSec + clip.durationSec });
    }
    return aligned;
  }

  let cursor = 0;
  return project.shots.map((shot) => {
    const startSec = cursor;
    cursor += shot.durationSec;
    return { shot, startSec, endSec: cursor, durationSec: shot.durationSec };
  });
}

export function resolveEffectiveShotSpecs(
  project: Pick<Project, "defaultSpecs" | "timeline">,
  shot: Shot,
  alignedDurationSec?: number,
): { specs: Spec; inputMode: InputMode } {
  const def = project.defaultSpecs ?? {};
  const cur = shot.specs ?? {};
  const inputMode: InputMode = cur.input_mode ?? def.input_mode ?? "t2v";
  const aspectRatio = cur.aspect_ratio ?? def.aspect_ratio ?? project.timeline.aspectRatio;
  const fps = cur.duration_and_fps?.fps ?? def.duration_and_fps?.fps ?? project.timeline.fps;
  const durationSec =
    cur.duration_and_fps?.duration_sec ??
    def.duration_and_fps?.duration_sec ??
    alignedDurationSec ??
    shot.durationSec;

  const mergedDurationAndFps = {
    ...def.duration_and_fps,
    ...cur.duration_and_fps,
    duration_sec: durationSec,
    ...(fps !== undefined ? { fps } : {}),
  };

  const merged: Spec = {
    ...def,
    ...cur,
    id: cur.id ?? def.id ?? `SPC.SHOT.${shot.id}`,
    layer: "spec",
    prompt_injection_allowed: false,
    input_mode: inputMode,
    ...(aspectRatio !== undefined ? { aspect_ratio: aspectRatio } : {}),
    duration_and_fps: mergedDurationAndFps,
    ...(def.model_compatibility || cur.model_compatibility
      ? {
          model_compatibility: {
            primary_routed_model:
              cur.model_compatibility?.primary_routed_model ??
              def.model_compatibility?.primary_routed_model ??
              shot.targetModel ??
              "kling",
            compatible_models:
              cur.model_compatibility?.compatible_models ??
              def.model_compatibility?.compatible_models ??
              [],
            ...(def.model_compatibility?.retired_fallback_map ||
            cur.model_compatibility?.retired_fallback_map
              ? {
                  retired_fallback_map: {
                    ...def.model_compatibility?.retired_fallback_map,
                    ...cur.model_compatibility?.retired_fallback_map,
                  },
                }
              : {}),
            ...(cur.model_compatibility?.support_tier ?? def.model_compatibility?.support_tier
              ? {
                  support_tier:
                    cur.model_compatibility?.support_tier ?? def.model_compatibility?.support_tier,
                }
              : {}),
            ...(def.model_compatibility?.api_feature_bindings ||
            cur.model_compatibility?.api_feature_bindings
              ? {
                  api_feature_bindings: {
                    ...def.model_compatibility?.api_feature_bindings,
                    ...cur.model_compatibility?.api_feature_bindings,
                  },
                }
              : {}),
          },
        }
      : {}),
    ...(def.resolution_and_quality || cur.resolution_and_quality
      ? {
          resolution_and_quality: {
            ...def.resolution_and_quality,
            ...cur.resolution_and_quality,
          },
        }
      : {}),
    ...(def.ai_reusability || cur.ai_reusability
      ? {
          ai_reusability: {
            ...def.ai_reusability,
            ...cur.ai_reusability,
          },
        }
      : {}),
    ...(def.audio_track_spec || cur.audio_track_spec
      ? {
          audio_track_spec: {
            enabled:
              cur.audio_track_spec?.enabled ?? def.audio_track_spec?.enabled ?? false,
            ...def.audio_track_spec,
            ...cur.audio_track_spec,
          },
        }
      : {}),
    ...(def.rights_and_compliance || cur.rights_and_compliance
      ? {
          rights_and_compliance: {
            commercial_license_tier:
              cur.rights_and_compliance?.commercial_license_tier ??
              def.rights_and_compliance?.commercial_license_tier ??
              "commercial",
            ...def.rights_and_compliance,
            ...cur.rights_and_compliance,
          },
        }
      : {}),
  };

  return { specs: merged, inputMode };
}

function isCanvasPortSupported(
  portType: CanvasEdgeSpec["portType"],
  inputMode: InputMode,
): boolean {
  switch (portType) {
    case "first_frame":
      return (
        inputMode === "i2v" ||
        inputMode === "flf2v" ||
        inputMode === "i2i" ||
        inputMode === "edit"
      );
    case "last_frame":
      return inputMode === "flf2v";
    case "ref_image":
      return inputMode !== "t2i";
    default:
      return true;
  }
}

const LEGACY_PLACEHOLDER_URI_PREFIXES = [
  "unresolved://",
  "zsx://studio/",
  "zsx://canvas-asset/",
  "zsx://shot-last-frame/",
] as const;

export function isLegacyPlaceholderImageUri(uri: string | undefined): boolean {
  const trimmed = uri?.trim() ?? "";
  if (trimmed.length === 0) {
    return false;
  }
  return LEGACY_PLACEHOLDER_URI_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}

export function isUsableImageUri(uri: string | undefined): uri is string {
  const trimmed = uri?.trim() ?? "";
  return trimmed.length > 0 && !isLegacyPlaceholderImageUri(trimmed);
}

export function resolveShotContinuityFrameUri(
  sourceShot: Shot,
  assetsById: ReadonlyMap<string, Pick<CanvasAssetSpec, "kind" | "imageUri">>,
  allEdges: readonly Pick<CanvasEdgeSpec, "source" | "target" | "portType">[],
  effectiveMode = sourceShot.specs.input_mode,
): string | undefined {
  const frame = selectContinuityFrame(sourceShot, assetsById, allEdges, effectiveMode);
  return frame && "uri" in frame ? frame.uri : undefined;
}

/** A first-frame link can lead to another shot. Keep the actual asset ID for media checks. */
function selectContinuityFrame(
  sourceShot: Shot,
  assetsById: ReadonlyMap<string, Pick<CanvasAssetSpec, "kind" | "imageUri">>,
  allEdges: readonly Pick<CanvasEdgeSpec, "source" | "target" | "portType">[],
  effectiveMode: InputMode | undefined,
  compiled?: CompiledSequenceShot,
): Pick<CanonicalReference, "uri" | "id"> | { shotId: string } | undefined {
  for (const [role, key] of [["last_frame", "lastFrameUri"], ["first_frame", "firstFrameUri"]] as const) {
    if (effectiveMode && !isCanvasPortSupported(role, effectiveMode)) continue;
    // Hard blocks skip draft diagnostics. Resolve the original bindings in that case.
    if (compiled && !compiled.compileResult.blocked.length) {
      // A broken tail cannot fall back to a first frame. A valid tail stands on its own.
      if (compiled.compileResult.productionIssues?.some(issue =>
        issue.code === "FRAME_BINDING_UNRESOLVED" && (!issue.field || issue.field === role),
      )) return undefined;
      const frame = compiled.references.find(ref => ref.role === role);
      if (frame) return frame;
    } else {
      const sources = new Set(allEdges.filter(e => e.target === sourceShot.id && e.portType === role).map(e => e.source));
      // An explicit, broken or competing binding must never expose a previous frame.
      if (sources.size > 1) return undefined;
      const id = sources.values().next().value;
      if (id !== undefined) {
        const asset = assetsById.get(id);
        if (!asset && role === "first_frame") return { shotId: id };
        return asset?.kind === "image" && isUsableImageUri(asset.imageUri)
          ? { id, uri: asset.imageUri.trim() } : undefined;
      }
    }
    const uri = (compiled ?? sourceShot).controlPack?.[key];
    if (isUsableImageUri(uri)) return { uri: uri.trim() };
  }
  const lastKfUri = sourceShot.keyframes.at(-1)?.imageUri;
  return isUsableImageUri(lastKfUri) ? { uri: lastKfUri.trim() } : undefined;
}

function deriveFirstFrameShotHint(
  sourceShot: Shot,
  registry: LexiconRegistry,
  compiledSource?: CompiledSequenceShot,
  projectStyleBibleIds?: readonly string[],
): string | undefined {
  const lockedShotId =
    typeof compiledSource?.compileResult.lockedSlots?.["shot"] === "string"
      ? compiledSource.compileResult.lockedSlots["shot"]
      : undefined;
  const candidatePool = [
    ...(lockedShotId ? [lockedShotId] : []),
    ...sourceShot.elements,
    ...(projectStyleBibleIds ?? []),
  ];
  let recipeShotId: string | undefined;
  if (sourceShot.recipeId) {
    const rcp = registry.getRecipe(sourceShot.recipeId);
    if (rcp) {
      const vals = Array.isArray(rcp.elements) ? rcp.elements : Object.values(rcp.elements).flat();
      recipeShotId = vals.find((id) => typeof id === "string" && id.startsWith("D3.SHOT."));
    }
  }
  const shotSizeId =
    candidatePool.find((id) => id.startsWith("D3.SHOT.")) ?? recipeShotId;
  if (!shotSizeId) {
    return undefined;
  }
  const el = registry.getElement(shotSizeId);
  if (!el) {
    return shotSizeId;
  }
  return `${el.id} ${el.name.zh} ${el.name.en}`;
}

function isElementAllowedForPort(
  elementId: string,
  portType: string,
  registry: LexiconRegistry,
): boolean {
  const el = registry.getElement(elementId);
  const dim = el?.dimension;
  switch (portType) {
    case "subject":
      return dim === "D1" || elementId.startsWith("D1.");
    case "world":
      return dim === "D2" || elementId.startsWith("D2.");
    case "style":
      return dim === "D3" || elementId.startsWith("D3.");
    case "sound":
      return dim === "SND" || elementId.startsWith("SND.");
    default:
      return true;
  }
}

function evaluateShotCompleteness(
  elementIds: readonly string[],
  dialogue: readonly DialogueLine[],
  specs: Spec,
  registry: LexiconRegistry,
): ShotCompleteness {
  let hasSubject = false;
  let hasWorld = false;
  let hasCamera = false;
  let hasSound = dialogue.length > 0 || specs.audio_track_spec?.enabled === true;

  for (const id of elementIds) {
    const el = registry.getElement(id);
    const dim = el?.dimension;
    const field = el?.field ?? "";

    if (dim === "D1" || field.startsWith("1.") || id.startsWith("D1.")) {
      hasSubject = true;
    }
    if (dim === "D2" || field.startsWith("2.") || id.startsWith("D2.")) {
      hasWorld = true;
    }
    if (
      field === "3.5_camera" ||
      id.startsWith("D3.SHOT.") ||
      id.startsWith("D3.MOVE.") ||
      id.startsWith("D3.ANGLE.") ||
      id.startsWith("D3.LENS.") ||
      id.startsWith("D3.CAM.")
    ) {
      hasCamera = true;
    }
    if (dim === "SND" || field.startsWith("A.") || id.startsWith("SND.")) {
      hasSound = true;
    }
  }

  return { hasSubject, hasWorld, hasCamera, hasSound };
}

function formatTimecode(sec: number): string {
  const mins = Math.floor(sec / 60);
  const remSec = sec - mins * 60;
  const mm = String(mins).padStart(2, "0");
  const ss = remSec.toFixed(1).padStart(4, "0");
  return `${mm}:${ss}`;
}

function formatDialogueSummary(dialogue: readonly DialogueLine[]): string {
  if (dialogue.length === 0) {
    return "-";
  }
  return dialogue
    .map((line) => {
      const speaker = line.speaker ? `${line.speaker}: ` : "";
      return `${speaker}${line.text}`;
    })
    .join(" / ");
}

function escapeMarkdownCell(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("|", "&#124;")
    .replace(/\r\n|[\r\n\u2028\u2029]/g, "<br/>");
}

const CSV_FORMULA_PREFIX_RE = /^(?:[\s\p{Cc}]*[=+\-@]|[\t\r\n])/u;
const SAFE_NEGATIVE_NUMBER_RE = /^-\d+(?:\.\d+)?$/;

function escapeCsvCell(value: string): string {
  const sanitized =
    CSV_FORMULA_PREFIX_RE.test(value) && !SAFE_NEGATIVE_NUMBER_RE.test(value)
      ? `'${value}`
      : value;
  if (/[",\r\n]/.test(sanitized)) {
    return `"${sanitized.replaceAll('"', '""')}"`;
  }
  return sanitized;
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function toFcpxmlRationalTime(frames: number, fps: number): string {
  if (frames <= 0) {
    return "0s";
  }
  return `${frames}/${fps}s`;
}

/**
 * Single authoritative builder for a shot's `CompileInput` shared across S2 inspector,
 * S2 readiness badges, S2 prompt copy, S4 sequence export (`compileProjectSequence`),
 * and equivalent MCP inputs. Resolves inherited project specs, timeline duration,
 * `styleBibleIds`, `characterPackIds`, `sceneSpecId`, `canvasBindings` (live or persisted),
 * `shot -> shot` continuity frames/hints, `subjectGroups` (preserving `actorId`/`characterPackId`),
 * `freeText`, `dialogue`, `targetModel`, `modelVersion`, `language`, and optional `spatialDirectives`.
 */
export function buildShotCompileInput(
  project: Project,
  shot: Shot,
  registry: LexiconRegistry,
  options?: BuildShotCompileInputOptions,
): BuiltShotCompileInput {
  const timing = resolveShotMediaTiming(project, shot, options);
  return buildAlignedShotCompileInput(project, shot, registry, timing, options);
}

/** Port display, connection checks and compilation must see the same ordered locks and route. */
export function resolveShotInputMode(
  project: Pick<Project, "defaultSpecs" | "timeline" | "canvasBindings">,
  shot: Shot,
  registry: LexiconRegistry,
  options?: BuildShotCompileInputOptions,
) {
  const { specs, inputMode } = resolveEffectiveShotSpecs(project, shot, options?.alignedDurationSec);
  const requestedModel = shot.targetModel ?? options?.defaultTargetModel ??
    specs.model_compatibility?.primary_routed_model ?? "kling";
  const modelVersion = shot.modelVersion ?? options?.modelVersions?.[requestedModel];
  const recipeIds: string[] = shot.recipeId ? [shot.recipeId] : [];
  pushUnique(recipeIds, shot.recipeIds);
  const assets = new Map((options?.sharedCanvasAssets ?? project.canvasBindings?.assets ?? []).map(a => [a.id, a]));
  for (const edge of options?.canvasEdges ?? project.canvasBindings?.edges ?? []) {
    if (edge.target !== shot.id) continue;
    const id = assets.get(edge.source)?.recipeId;
    if (id) pushUnique(recipeIds, [id]);
  }
  const context = routeModel(expandRecipes({
    elementIds: [], recipeIds, specs, targetModel: requestedModel,
    ...(modelVersion !== undefined ? { modelVersion } : {}),
  }, registry), registry);
  return {
    specs, recipeIds, inputMode: context.specs.input_mode ?? inputMode,
    requestedModel, targetModel: context.model, modelVersion, effectiveVersion: context.modelVersion,
  };
}

function buildAlignedShotCompileInput(
  project: Project,
  shot: Shot,
  registry: LexiconRegistry,
  timing: ShotMediaTiming,
  options?: BuildShotCompileInputOptions,
): BuiltShotCompileInput {
  const preferEn = options?.language === "en";
  const shotsById = new Map(project.shots.map((s) => [s.id, s]));
  const charactersById = new Map(project.characters.map((c) => [c.id, c]));
  const scenesById = new Map(project.scenes.map((sc) => [sc.id, sc]));
  const assetsList = options?.sharedCanvasAssets ?? project.canvasBindings?.assets ?? [];
  const assetsById = new Map<string, CanvasAssetSpec>(
    assetsList.map((asset) => [asset.id, asset]),
  );
  const allEdges = options?.canvasEdges ?? project.canvasBindings?.edges ?? [];

  const { specs, inputMode, recipeIds, requestedModel, targetModel, modelVersion, effectiveVersion } =
    resolveShotInputMode(project, shot, registry, { ...options, alignedDurationSec: timing.timelineDurationSec });
  const incomingEdges = allEdges.filter((edge) => edge.target === shot.id);

  const elementIds: string[] = [];
  const packDerivedSubjectGroups: SubjectGroupInput[] = [];
  const packExpressionEntries: Array<{ rawId: string; canonicalId: string; packId: string }> = [];
  const elementSources: Record<string, "project" | "pack" | "shot" | "scene" | "canvas"> = {};
  const references: CanonicalReference[] = [];
  const freeTextParts: BilingualText[] = [];
  const bindingIssues: CompileWarning[] = [];
  const semanticLayerWarnings: string[] = [];
  const continuityDependencies: string[] = [];
  const shotUnresolvedUris: string[] = [];
  let firstFrameShotHint: string | undefined;

  // 1. Project-wide style bible & shot elements / character packs / sceneSpecId
  const boundCharacterIds = new Set<string>();
  const appliedSceneIds = new Set<string>();
  const uses = new Map<CanonicalReference, CanvasAssetSpec | ReferenceAsset | undefined>();
  const pushReferenceUnique = (ref: CanonicalReference, source?: CanvasAssetSpec | ReferenceAsset) => {
    if (!references.some((existing) => existing.role === ref.role && existing.uri === ref.uri && uses.get(existing)?.id === source?.id)) {
      references.push(ref);
      uses.set(ref, source);
    }
  };
  const applyCharacterPack = (id: string) => {
    if (boundCharacterIds.has(id)) return;
    boundCharacterIds.add(id);
    const charPack = charactersById.get(id);
    if (!charPack) {
      bindingIssues.push({ code: "MISSING_SUBJECT", field: id,
        message: shot.id + "/" + id + (preferEn ? " · Missing character pack." : " · 缺少角色卡。") });
      return;
    }
    const tier = charPack.specs?.rights_and_compliance?.commercial_license_tier;
    if (charPack.safety?.likeness || charPack.safety?.nsfw ||
        (tier && tier !== "commercial" && specs.rights_and_compliance?.commercial_license_tier === "commercial")) {
      bindingIssues.push({ code: "CHARACTER_LICENSE_RESTRICTED", field: id,
        message: shot.id + "/" + id + (preferEn ? " · Character use is restricted." : " · 角色授权不适用。") });
    }
    for (const packElementId of charPack.elements) {
      const canonical = registry.getElement(packElementId)?.id ?? packElementId;
      if (canonical.startsWith("D1.ACT.EXPR.")) {
        packExpressionEntries.push({ rawId: packElementId, canonicalId: canonical, packId: charPack.id });
      }
      if (elementSources[packElementId] === undefined) {
        elementSources[packElementId] = "pack";
      }
    }
    pushUnique(elementIds, charPack.elements);
    if (charPack.defaultVoiceId) {
      pushUnique(elementIds, [charPack.defaultVoiceId]);
    }
    const group = buildSubjectGroupFromCharacterPack(charPack);
    if (group) {
      packDerivedSubjectGroups.push(group);
    }
    if (isCanvasPortSupported("ref_image", inputMode)) {
      const charLabel = resolveBilingualLabel(charPack.name, charPack.id, preferEn);
      for (const ref of charPack.refs) {
        if (ref.kind === "image" && isUsableImageUri(ref.uri)) {
          pushReferenceUnique({
            role: "reference_image",
            uri: ref.uri.trim(),
            label: charLabel,
            keep: charLabel,
          }, ref);
        }
      }
    }
  };
  const applySceneSpec = (sceneSpec: Project["scenes"][number]) => {
    if (appliedSceneIds.has(sceneSpec.id)) {
      return;
    }
    appliedSceneIds.add(sceneSpec.id);
    pushUnique(elementIds, sceneSpec.elements);
  };

  for (const styleId of project.styleBibleIds ?? []) {
    if (elementSources[styleId] === undefined) {
      elementSources[styleId] = "project";
    }
  }
  pushUnique(elementIds, project.styleBibleIds);
  for (const charId of shot.characterPackIds ?? []) {
    applyCharacterPack(charId);
  }
  if (shot.sceneSpecId) {
    const sceneSpec = scenesById.get(shot.sceneSpecId);
    if (sceneSpec) {
      applySceneSpec(sceneSpec);
    }
  }
  // A pinned asset replaces its other versions. Preserve shared elements from every
  // selected version and defer removal until canvas sources have also been collected.
  const versions = project.assetVersions ?? [];
  const byVersionId = new Map(versions.map((version) => [version.id, version]));
  const boundAssetIds = new Set<string>();
  const selectedElements = new Set<string>();
  for (const [assetId, versionId] of Object.entries(shot.assetVersions ?? {})) {
    const version = byVersionId.get(versionId);
    if (version?.assetId !== assetId) continue;
    boundAssetIds.add(assetId);
    for (const id of version.elements) {
      selectedElements.add(id);
      if (elementSources[id] === undefined) elementSources[id] = "shot";
    }
    pushUnique(elementIds, version.elements);
  }
  for (const shotElementId of shot.elements) {
    elementSources[shotElementId] = "shot";
  }
  pushUnique(elementIds, shot.elements);
  // Fall back per authored part. A translation in one layer must not hide a
  // single-language story or lock in another.
  const protectedText: string[] = [];
  let lockLanguage: keyof BilingualText | undefined;
  const appendFreeText = (value: string | Shot["freeText"], locked = false) => {
    const text = typeof value === "string" ? { zh: value, en: value } : value;
    const zh = text?.zh?.trim() ?? "";
    const en = text?.en?.trim() ?? "";
    if (!zh && !en) return;
    const part = { zh, en };
    freeTextParts.push(part);
    if (locked) {
      lockLanguage ??= resolvePromptFormat(
        { model: targetModel, modelVersion: effectiveVersion },
        options?.language ? { language: options.language } : {},
      ).language;
      protectedText.push(resolveBilingualLabel(part, "", lockLanguage === "en"));
    }
  };
  appendFreeText(shot.freeText);
  // C3/T18: decoupled video edit intent. Only semantic intent text enters the prompt;
  // keep-original / source in-out / speed / ratio / fps stay in structured params below.
  if (shot.videoIntent) {
    const vi = shot.videoIntent;
    if (vi.borrowMotion) appendFreeText(vi.motionNote);
    if (vi.borrowCamera) appendFreeText(vi.cameraNote);
    if (vi.changeStyle) appendFreeText(vi.targetStyleNote);
  }
  // B3: layered semantic prompts. Hidden layers are excluded; locked layers remain
  // included (lock protects from edits, not from compilation). Order is deterministic.
  const orderedSemanticLayers = (shot.semanticLayers ?? [])
    .map((layer, index) => ({ layer, index }))
    .filter(({ layer }) => layer.hidden !== true)
    .sort((a, b) => (a.layer.order - b.layer.order) || (a.index - b.index));
  for (const { layer } of orderedSemanticLayers) {
    if (layer.referenceUri && !layer.referenceAssetId) {
      semanticLayerWarnings.push(layer.id);
    }
    appendFreeText(layer.prompt, layer.locked);
  }

  // 2. Canvas bindings targeting this shot
  for (const edge of incomingEdges) {
    const asset = assetsById.get(edge.source);
    if (asset) {
      if (asset.kind === "image") {
        if (!isCanvasPortSupported(edge.portType, inputMode)) {
          continue;
        }
        const uri = asset.imageUri?.trim() ?? "";
        if (!isUsableImageUri(uri)) {
          pushUnique(shotUnresolvedUris, [uri || "canvas:" + asset.id]);
          continue;
        }
        const role: CanonicalReference["role"] =
          edge.portType === "first_frame"
            ? "first_frame"
            : edge.portType === "last_frame"
              ? "last_frame"
              : "reference_image";
        pushReferenceUnique(
          role === "reference_image"
            ? {
                role,
                uri,
                label: asset.label,
                keep: asset.label,
              }
            : {
                role,
                uri,
                label: asset.label,
              },
          asset,
        );
        continue;
      }

      const linkedCharId = asset.characterPackId ?? (charactersById.has(asset.id) ? asset.id : undefined);
      if (linkedCharId) applyCharacterPack(linkedCharId);
      const linkedSceneSpec = scenesById.get(asset.sceneSpecId ?? asset.id);
      if (linkedSceneSpec) {
        applySceneSpec(linkedSceneSpec);
      }
      if (!linkedCharId && !linkedSceneSpec) {
        const filteredAssetElementIds = (asset.elementIds ?? []).filter((eid) =>
          isElementAllowedForPort(eid, edge.portType, registry),
        );
        pushUnique(elementIds, filteredAssetElementIds);
      }
      if (asset.kind === "prompt") appendFreeText(asset.promptText);
      continue;
    }

    if (charactersById.has(edge.source)) {
      applyCharacterPack(edge.source);
      continue;
    }
    const directSceneSpec = scenesById.get(edge.source);
    if (directSceneSpec) {
      applySceneSpec(directSceneSpec);
      continue;
    }

    const sourceShot = shotsById.get(edge.source);
    if (!sourceShot) continue;
    if (edge.portType === "canonical_prompt") {
      pushUnique(continuityDependencies, [sourceShot.id]);
      continue;
    }
    if (edge.portType !== "first_frame") continue;

    let compiledUpstream = options?.compiledUpstreamShots?.get(sourceShot.id);
    const derivedHint = deriveFirstFrameShotHint(sourceShot, registry, compiledUpstream, project.styleBibleIds);
    if (derivedHint) firstFrameShotHint = derivedHint;
    if (!isCanvasPortSupported("first_frame", inputMode) || references.some(r => r.role === "first_frame")) {
      continue;
    }

    const visited = new Set([shot.id]);
    let upstream: Shot | undefined = sourceShot;
    while (upstream && !visited.has(upstream.id)) {
      visited.add(upstream.id);
      const mode = compiledUpstream?.inputMode ?? resolveShotInputMode(project, upstream, registry, options).inputMode;
      const frame = selectContinuityFrame(upstream, assetsById, allEdges, mode, compiledUpstream);
      if (!frame) break;
      if ("shotId" in frame) {
        upstream = shotsById.get(frame.shotId);
        compiledUpstream = options?.compiledUpstreamShots?.get(frame.shotId);
        continue;
      }
      pushReferenceUnique({
        role: "first_frame",
        uri: frame.uri,
        label: `continuity:${sourceShot.id}`,
      }, frame.id ? assetsById.get(frame.id) : undefined);
      break;
    }
  }

  const controlPack = shot.controlPack && { ...shot.controlPack };
  if (shotUnresolvedUris.length) {
    bindingIssues.push({ code: "MEDIA_RELINK_REQUIRED", field: "references",
      message: shot.id + (preferEn ? " · Relink the missing media." : " · 请重连缺失的媒体。") });
  }
  for (const [role, field] of [["first_frame", "firstFrameUri"], ["last_frame", "lastFrameUri"]] as const) {
    // The draft retains inactive control frames. Only the effective mode can activate one.
    if (!isCanvasPortSupported(role, inputMode)) {
      if (controlPack) delete controlPack[field];
      continue;
    }
    const bound = incomingEdges.filter(edge => edge.portType === role);
    const current = references.find(ref => ref.role === role);
    if (bound.length) {
      if (controlPack) {
        if (current) controlPack[field] = current.uri;
        else delete controlPack[field];
      }
      if (!current || new Set(bound.map(edge => edge.source)).size > 1) {
        bindingIssues.push({ code: "FRAME_BINDING_UNRESOLVED", field: role,
          message: shot.id + "/" + role + (preferEn ? " · Select one valid frame." : " · 请明确选择一张有效帧。") });
      }
    } else if (isUsableImageUri(controlPack?.[field])) {
      pushReferenceUnique({ role, uri: controlPack[field] });
    }
  }
  for (const [slot, kind, role] of [["ref_video", "video", "reference_video"], ["audio", "audio", "reference_audio"]] as const) {
    const id = shot.recipeMedia?.[slot];
    if (!id || !recipeIds.some(recipe => RECIPE_INPUT_SLOTS[recipe]?.includes(slot))) continue;
    const source = project.mediaAssets?.find(asset => asset.id === id);
    if (source?.kind !== kind || !isUsableImageUri(source.uri) || source.missing_reason ||
        (source.uri.startsWith("data:") && !source.uri.startsWith("data:" + kind + "/"))) {
      bindingIssues.push({ code: "INVALID_RECIPE_MEDIA", field: slot,
        message: shot.id + "/" + slot + (preferEn ? " · Relink the matching asset." : " · 请重连对应类型的素材。") });
    } else pushReferenceUnique({ role, uri: source.uri }, source);
  }
  const media = checkShotMedia(project, shot, assetsList, uses, controlPack,
    specs.rights_and_compliance?.commercial_license_tier === "commercial", preferEn ? "en" : "zh");
  bindingIssues.push(...media.issues);

  if (boundAssetIds.size > 0) {
    const superseded = new Set<string>();
    for (const version of versions) {
      if (!boundAssetIds.has(version.assetId)) continue;
      for (const id of version.elements) {
        if (!selectedElements.has(id)) superseded.add(id);
      }
    }
    for (let i = elementIds.length - 1; i >= 0; i -= 1) {
      const id = elementIds[i]!;
      if (superseded.has(id)) {
        elementIds.splice(i, 1);
        delete elementSources[id];
      }
    }
  }

  const dialogue = shot.dialogue ?? [];
  const canonicalOverrides: Partial<CanonicalPrompt> = {};
  if (dialogue.length > 0) {
    canonicalOverrides.dialogue = dialogue;
  }
  if (references.length > 0) {
    canonicalOverrides.references = references;
  }
  if (freeTextParts.length) {
    // Keep the source punctuation when the entire prompt uses one language.
    const join = (lang: keyof BilingualText) => freeTextParts.some(part => part[lang])
      ? freeTextParts.map(part => resolveBilingualLabel(part, "", lang === "en")).join(lang === "en" ? "; " : "；")
      : "";
    const zh = join("zh");
    const en = join("en");
    canonicalOverrides.freeText = { zh: zh || en, en: en || zh };
  }

  const hasReferenceAssets = references.some(
    (r) =>
      r.role === "reference_image" ||
      r.role === "reference_video" ||
      r.role === "feature_video" ||
      r.role === "base_video" ||
      r.role === "element",
  );

  let effectiveSubjectGroups: SubjectGroupInput[] =
    shot.subjectGroups && shot.subjectGroups.length > 0
      ? shot.subjectGroups
      : packDerivedSubjectGroups;
  const suppressedExpressionIds: string[] = [];

  // A3: Explicit per-shot expression semantics (inherit/override/clear/neutral).
  // Inherit materializes pack default expressions onto that group; every pack default
  // expression is then removed from the flat element list so clear/neutral/override
  // groups never receive it and inherit groups render it exactly once.
  const hasExplicitExpressionSemantics = Boolean(
    shot.subjectGroups && shot.subjectGroups.some((g) => g.expressionMode !== undefined),
  );
  if (hasExplicitExpressionSemantics) {
    const explicitShotElements = new Set(shot.elements);
    const packIdByActorId = new Map<string, string>();
    for (const sb of shot.stageBlocking ?? []) {
      if (sb.actorId && sb.characterPackId && charactersById.has(sb.characterPackId)) {
        packIdByActorId.set(sb.actorId, sb.characterPackId);
      }
    }
    const resolveGroupPackId = (g: SubjectGroupInput): string | undefined =>
      g.characterPackId ??
      (g.actorId !== undefined ? packIdByActorId.get(g.actorId) : undefined) ??
      (g.actorId !== undefined && charactersById.has(g.actorId) ? g.actorId : undefined) ??
      (charactersById.has(g.id) ? g.id : undefined);
    effectiveSubjectGroups = effectiveSubjectGroups.map((g) => {
      const mode = g.expressionMode ?? "inherit";
      if (mode !== "inherit") return g;
      const packId = resolveGroupPackId(g);
      const pack = packId ? charactersById.get(packId) : undefined;
      if (!pack) return g;
      const inherited = pack.elements.filter((elId) => isExpressionElementId(elId));
      if (inherited.length === 0) return g;
      const existing = new Set(g.actionIds ?? []);
      const merged = [...(g.actionIds ?? []), ...inherited.filter((id) => !existing.has(id))];
      return { ...g, actionIds: merged };
    });
    const referencedPackIds = new Set<string>();
    for (const g of effectiveSubjectGroups) {
      const packId = resolveGroupPackId(g);
      if (packId && charactersById.has(packId)) referencedPackIds.add(packId);
    }
    // Also strip flat-selected expression elements (e.g. Workbench selected woman + smile_soft and
    // then set the group to clear/neutral): they are owned by the group expression mode now.
    const stripFlatExpression = (rawId: string): void => {
      if (!isExpressionElementId(rawId)) return;
      const canonical = registry.getElement(rawId)?.id ?? rawId;
      const idx = elementIds.findIndex(
        (candidate) => (registry.getElement(candidate)?.id ?? candidate) === canonical,
      );
      if (idx >= 0) {
        elementIds.splice(idx, 1);
        if (!suppressedExpressionIds.includes(canonical)) suppressedExpressionIds.push(canonical);
      }
    };
    for (const rawId of shot.elements) {
      if (!isExpressionElementId(rawId)) continue;
      const canonical = registry.getElement(rawId)?.id ?? rawId;
      // 1) If a group already lists this expression explicitly, drop the flat duplicate.
      const alreadyOwned = effectiveSubjectGroups.some((g) =>
        (g.actionIds ?? []).some(
          (aid) => (registry.getElement(aid)?.id ?? aid) === canonical,
        ),
      );
      if (alreadyOwned) {
        stripFlatExpression(rawId);
        continue;
      }
      // 2) Flat expressions still apply to inherit groups (they keep the shot-wide smile);
      //    when every group is clear/neutral/override they are suppressed entirely.
      const inheritGroups = effectiveSubjectGroups.filter(
        (g) => (g.expressionMode ?? "inherit") === "inherit",
      );
      if (inheritGroups.length > 0) {
        effectiveSubjectGroups = effectiveSubjectGroups.map((g) =>
          (g.expressionMode ?? "inherit") === "inherit" && !(g.actionIds ?? []).includes(rawId)
            ? { ...g, actionIds: [...(g.actionIds ?? []), rawId] }
            : g,
        );
      }
      stripFlatExpression(rawId);
    }
    for (const packId of referencedPackIds) {
      const pack = charactersById.get(packId);
      if (!pack) continue;
      for (const elId of pack.elements) {
        if (!isExpressionElementId(elId)) continue;
        if (explicitShotElements.has(elId)) continue;
        const canonical = registry.getElement(elId)?.id ?? elId;
        const idx = elementIds.findIndex(
          (candidate) => (registry.getElement(candidate)?.id ?? candidate) === canonical,
        );
        if (idx >= 0) {
          elementIds.splice(idx, 1);
          if (!suppressedExpressionIds.includes(canonical)) suppressedExpressionIds.push(canonical);
        }
      }
    }
  }

  const compileInput: CompileInput = {
    elementIds,
    ...(bindingIssues.length ? { bindingIssues } : {}),
    ...(media.warnings.length ? { bindingWarnings: media.warnings } : {}),
    ...(protectedText.length ? { protectedText } : {}),
    ...(effectiveSubjectGroups.length > 0 ? { subjectGroups: effectiveSubjectGroups } : {}),
    ...(options?.spatialDirectives && options.spatialDirectives.length > 0
      ? { spatialDirectives: options.spatialDirectives }
      : {}),
    ...(recipeIds.length > 0 ? { recipeIds } : {}),
    ...(shot.recipeInputs ? { recipeInputs: shot.recipeInputs } : {}),
    specs,
    targetModel: requestedModel,
    ...(modelVersion !== undefined ? { modelVersion } : {}),
    ...(Object.keys(canonicalOverrides).length > 0 ? { canonicalOverrides } : {}),
    ...(hasExplicitMediaTimingMetadata(project, shot)
      ? { mediaTiming: mediaTimingToParams(timing) }
      : {}),
    ...(firstFrameShotHint !== undefined ? { firstFrameShotHint } : {}),
    ...(hasReferenceAssets ? { hasReferenceAssets: true } : {}),
    ...(options?.language !== undefined ? { language: options.language } : {}),
  };

  return {
    compileInput,
    ...(controlPack ? { controlPack } : {}),
    specs,
    inputMode,
    targetModel,
    modelVersion: effectiveVersion,
    references,
    continuityDependencies,
    unresolvedReferenceUris: shotUnresolvedUris,
    dialogue,
    elementIds,
    effectiveSubjectGroups,
    suppressedExpressionIds,
    elementSources,
    ...(semanticLayerWarnings.length > 0 ? { semanticLayerWarnings } : {}),
  };
}

/**
 * C3/T18: enriches a compiled shot's D4 params with aligned timeline/source timing,
 * multi-track placement and the shared timebase. These values are structured D4 params
 * and are NEVER written into prompt or negative text.
 */
export function applyMediaTimingToCompileResult(
  compileResult: CompileResult,
  timing: ShotMediaTiming,
): CompileResult {
  if (compileResult.blocked.length > 0) {
    return compileResult;
  }
  return { ...compileResult, params: mediaTimingToParams(timing, compileResult.params) };
}

/**
 * True when the project/shot carries explicit C3 media timing or timebase metadata.
 * Legacy projects without C3 metadata keep their historical `params` shape unchanged
 * so pre-existing single-shot vs sequence parity and adapter bindings stay untouched.
 */
export function hasExplicitMediaTimingMetadata(project: Pick<Project, "timeline">, shot: Shot): boolean {
  if (project.timeline.timebase !== undefined || project.timeline.resolution !== undefined) {
    return true;
  }
  if (shot.videoAnalysis !== undefined || shot.videoIntent !== undefined) {
    return true;
  }
  const tracks = project.timeline.tracks ?? [];
  if (tracks.some((t) => t.kind === "clip" || t.kind === "action" || t.kind === "camera")) {
    return true;
  }
  return project.timeline.clips.some(
    (c) =>
      c.shotId === shot.id &&
      (c.inSec !== undefined ||
        c.outSec !== undefined ||
        c.speed !== undefined ||
        c.interpolation !== undefined ||
        c.volume !== undefined ||
        c.colorGrade !== undefined ||
        c.clipTrackIndex !== undefined ||
        c.actionTrackIndex !== undefined ||
        c.cameraTrackIndex !== undefined ||
        c.audioTrackIndex !== undefined ||
        c.subtitleTrackIndex !== undefined),
  );
}

/** Maps ShotMediaTiming into D4 structured params (never prompt text). */
export function mediaTimingToParams(
  timing: ShotMediaTiming,
  baseParams: Record<string, unknown> = {},
): Record<string, unknown> {
  const params: Record<string, unknown> = {
    ...baseParams,
    ...(timing.keepOriginalClip !== undefined ? { keep_original_clip: timing.keepOriginalClip } : {}),
    ...(timing.borrowMotion !== undefined ? { borrow_motion: timing.borrowMotion } : {}),
    ...(timing.borrowCamera !== undefined ? { borrow_camera: timing.borrowCamera } : {}),
    ...(timing.changeStyle !== undefined ? { change_style: timing.changeStyle } : {}),
    timebase: timing.timebase,
    timeline_start_sec: timing.timelineStartSec,
    timeline_end_sec: timing.timelineEndSec,
    timeline_start_frame: timing.timelineStartFrame,
    timeline_end_frame: timing.timelineEndFrame,
    timeline_start_ticks: timing.timelineStartTicks,
    timeline_end_ticks: timing.timelineEndTicks,
    source_in_sec: timing.sourceInSec,
    source_out_sec: timing.sourceOutSec,
    source_in_frame: timing.sourceInFrame,
    source_out_frame: timing.sourceOutFrame,
    speed: timing.speed,
    interpolation: timing.interpolation ?? "linear",
    volume: timing.volume ?? 1,
    transition_in: timing.transitionIn ?? null,
    transition_out: timing.transitionOut ?? null,
    color_grade: timing.colorGrade ?? "none",
    clip_track_index: timing.clipTrackIndex ?? timing.trackIndex ?? DEFAULT_TRACK_INDICES.clip,
    action_track_index: timing.actionTrackIndex ?? DEFAULT_TRACK_INDICES.action,
    camera_track_index: timing.cameraTrackIndex ?? DEFAULT_TRACK_INDICES.camera,
    audio_track_index: timing.audioTrackIndex ?? DEFAULT_TRACK_INDICES.audio,
    subtitle_track_index: timing.subtitleTrackIndex ?? DEFAULT_TRACK_INDICES.subtitle,
  };
  return params;
}

/** Resolve the same placement for single-shot compilation and the Web inspector. */
export function resolveShotMediaTiming(
  project: Pick<Project, "timeline"> & Partial<Pick<Project, "shots">>,
  shot: Shot,
  options?: { readonly alignedDurationSec?: number | undefined; readonly clipId?: string | undefined },
): ShotMediaTiming {
  const { timeline, shots } = project;
  const clip = timeline.clips.length === 0 && shots
    ? alignTimelineShots({ timeline, shots }).find((c) => c.shot.id === shot.id)
    : timeline.clips.find((c) => c.shotId === shot.id && (!options?.clipId || c.clipId === options.clipId));
  if (options?.clipId && clip?.clipId !== options.clipId) throw new Error("The selected clip is unavailable.");
  const durationSec = options?.alignedDurationSec ?? clip?.durationSec ?? shot.durationSec;
  const startSec = clip?.startSec ?? 0;
  return buildShotMediaTiming(
    { ...clip, shot, startSec, durationSec, endSec: startSec + durationSec },
    resolveProjectTimebase(project),
  );
}

/** Single-shot D4 params use the same seconds, frames and ticks as the sequence. */
export function resolveShotMediaTimingParams(
  project: Pick<Project, "timeline"> & Partial<Pick<Project, "shots">>,
  shot: Shot,
  options?: { readonly alignedDurationSec?: number | undefined; readonly clipId?: string | undefined },
): Record<string, unknown> {
  return mediaTimingToParams(resolveShotMediaTiming(project, shot, options));
}

/**
 * Resolves the effective aspect ratio for a shot AFTER expanding all shot and canvas recipes
 * via `expandRecipes`, returning any `FORCE_LOCK` / recipe default aspect ratio so callers can
 * pass the authoritative aspect ratio into `@zsx/camera` without duplicating recipe logic.
 */
export function resolveEffectiveShotAspectRatio(
  project: Project,
  shot: Shot,
  registry: LexiconRegistry,
  options?: BuildShotCompileInputOptions,
): ResolvedEffectiveShotAspectRatio {
  const built = buildShotCompileInput(project, shot, registry, options);
  const expanded = expandRecipes(built.compileInput, registry);
  const lockedRatio =
    typeof expanded.lockedSlots["aspect_ratio"] === "string"
      ? expanded.lockedSlots["aspect_ratio"]
      : undefined;
  const effectiveAspectRatio =
    lockedRatio ?? expanded.specs.aspect_ratio ?? built.specs.aspect_ratio ?? shot.controlPack?.aspectRatio;
  return {
    built,
    ...(effectiveAspectRatio !== undefined ? { effectiveAspectRatio } : {}),
    lockedByRecipe: lockedRatio !== undefined,
    inputMode: expanded.specs.input_mode ?? built.inputMode,
  };
}

/**
 * Compiles all timeline-aligned shots of a `Project` through `@zsx/compiler`,
 * resolving `styleBibleIds`, `canvasBindings` (asset/image/prompt/recipe & shot->shot continuity),
 * `dialogue` lip-sync guardrails, `defaultSpecs` fallback, and `controlPack` isolation.
 */
export function compileProjectSequence(
  project: Project,
  registry: LexiconRegistry,
  options?: CompileProjectSequenceOptions,
): ProjectSequenceCompileResult {
  const compiler = createCompiler(registry);
  const preferEn = options?.language === "en";
  const projectName = resolveBilingualLabel(project.name, project.id, preferEn);

  const alignedClips = alignTimelineShots(project);
  const timebase = resolveProjectTimebase(project);
  const compiledShots: CompiledSequenceShot[] = [];
  const compiledShotsById = new Map<string, CompiledSequenceShot>();

  for (let index = 0; index < alignedClips.length; index++) {
    const clip = alignedClips[index]!;
    const { shot, startSec, endSec, durationSec, transitionIn, transitionOut } = clip;

    const spatialDirectives = options?.spatialDirectivesByShotId?.[shot.id];
    const timing = buildShotMediaTiming(clip, timebase);
    const built = buildAlignedShotCompileInput(project, shot, registry, timing, {
      ...(options?.defaultTargetModel !== undefined
        ? { defaultTargetModel: options.defaultTargetModel }
        : {}),
      ...(options?.modelVersions !== undefined ? { modelVersions: options.modelVersions } : {}),
      ...(options?.language !== undefined ? { language: options.language } : {}),
      compiledUpstreamShots: compiledShotsById,
      ...(spatialDirectives && spatialDirectives.length > 0 ? { spatialDirectives } : {}),
    });

    const {
      specs,
      inputMode,
      references,
      continuityDependencies,
      unresolvedReferenceUris: shotUnresolvedUris,
      dialogue,
      elementIds,
    } = built;

    const rawCompileResult = compiler.compile(built.compileInput);

    const extraWarnings: CompileWarning[] = [
      ...(options?.spatialWarningsByShotId?.[shot.id] ?? []),
      ...((built.semanticLayerWarnings ?? []).length > 0
        ? [
            {
              code: "SEMANTIC_LAYER_REFERENCE_UNBOUND",
              message: preferEn
                ? `Semantic layer(s) in shot "${shot.id}" reference media without a bound asset id: ${(built.semanticLayerWarnings ?? []).join(", ")}.`
                : `镜头「${shot.id}」的语义图层引用了媒体但未绑定资产 ID：${(built.semanticLayerWarnings ?? []).join("、")}。`,
              field: "semanticLayers",
            },
          ]
        : []),
      ...(shotUnresolvedUris.length > 0
        ? [
            {
              code: "UNRESOLVED_REFERENCE_URI",
              message: preferEn
                ? `Shot "${shot.id}" has unresolved reference URI(s): ${shotUnresolvedUris.join(", ")}.`
                : `镜头「${shot.id}」存在未解析的参考图地址：${shotUnresolvedUris.join("、")}。`,
              field: "references",
            },
          ]
        : []),
    ];

    const compileResult =
      extraWarnings.length > 0
        ? {
            ...rawCompileResult,
            warnings: [...rawCompileResult.warnings, ...extraWarnings],
          }
        : rawCompileResult;

    const effectiveAspectRatio =
      (typeof compileResult.lockedSlots?.["aspect_ratio"] === "string"
        ? compileResult.lockedSlots["aspect_ratio"]
        : undefined) ??
      specs.aspect_ratio ??
      shot.controlPack?.aspectRatio;

    const completeness = evaluateShotCompleteness(elementIds, dialogue, specs, registry);
    const shotName = resolveBilingualLabel(shot.name, shot.id, preferEn);

    const effectiveInputMode =
      (typeof compileResult.lockedSlots?.["input_mode"] === "string"
        ? (compileResult.lockedSlots["input_mode"] as InputMode)
        : undefined) ?? inputMode;

    const compiledShot: CompiledSequenceShot = {
      ...(shot.finalized ? { finalized: true } : {}),
      ...(clip.clipId ? { clipId: clip.clipId } : {}),
      shotId: shot.id,
      index,
      name: shotName,
      startSec,
      endSec,
      durationSec,
      ...(transitionIn !== undefined ? { transitionIn } : {}),
      ...(transitionOut !== undefined ? { transitionOut } : {}),
      targetModel: compileResult.model,
      ...(compileResult.modelVersion ? { modelVersion: compileResult.modelVersion } : {}),
      inputMode: effectiveInputMode,
      ...(effectiveAspectRatio !== undefined ? { aspectRatio: effectiveAspectRatio } : {}),
      completeness,
      references,
      continuityDependencies,
      ...(built.controlPack !== undefined ? { controlPack: built.controlPack } : {}),
      dialogue,
      compileResult,
      unresolvedReferenceUris: shotUnresolvedUris,
      mediaTiming: timing,
    };
    compiledShots.push(compiledShot);
    compiledShotsById.set(shot.id, compiledShot);
  }

  return {
    projectId: project.id,
    projectName,
    language: options?.language ?? "zh",
    shots: compiledShots,
    timebase,
    diagnostics: sequenceDiagnostics(compiledShots),
  };
}

function sequenceDiagnostics(shots: readonly CompiledSequenceShot[]): ProjectSequenceDiagnostics {
  const unresolvedReferenceUris: string[] = [];
  const retiredModelFallbacks: string[] = [];
  const distinctAspectRatios: string[] = [];
  for (const shot of shots) {
    pushUnique(unresolvedReferenceUris, shot.unresolvedReferenceUris);
    if (shot.aspectRatio) pushUnique(distinctAspectRatios, [shot.aspectRatio]);
    if (shot.compileResult.routedFromModel) {
      pushUnique(retiredModelFallbacks, [`${shot.compileResult.routedFromModel} -> ${shot.compileResult.model}`]);
    }
  }
  const totalDurationSec = shots.reduce((maxEnd, shot) => Math.max(maxEnd, shot.endSec), 0);
  const shotCount = shots.length;
  const blockedShotCount = shots.filter(
    (s) => Boolean(productionFailure(s.compileResult)),
  ).length;
  const warningShotCount = shots.filter(
    (s) => s.compileResult.warnings.length > 0,
  ).length;
  const readyCount = shotCount - blockedShotCount;

  return {
      totalDurationSec,
      shotCount,
      readyCount,
      warningShotCount,
      blockedShotCount,
      aspectRatioDrift: distinctAspectRatios.length > 1,
      distinctAspectRatios,
      unresolvedReferenceUris,
      retiredModelFallbacks,
      canExport: shotCount > 0 && blockedShotCount === 0,
  };
}

/** Keeps clip identity, absolute placement and request intact while recomputing selected diagnostics. */
export function selectSequenceShots(
  sequence: ProjectSequenceCompileResult,
  shots: readonly CompiledSequenceShot[],
): ProjectSequenceCompileResult {
  const diagnostics = sequenceDiagnostics(shots);
  // Older compiled results have only aggregate unresolved-reference diagnostics.
  const unresolvedReferenceUris = [...diagnostics.unresolvedReferenceUris];
  for (const shot of shots) {
    if (shot.unresolvedReferenceUris !== undefined) continue;
    pushUnique(unresolvedReferenceUris, sequence.diagnostics.unresolvedReferenceUris.filter(uri =>
      shot.compileResult.warnings.some(w => w.code === "UNRESOLVED_REFERENCE_URI" && w.message.includes(uri))));
  }
  return { ...sequence, shots: [...shots], diagnostics: { ...diagnostics, unresolvedReferenceUris } };
}

function finalizedShotIds(sequence: ProjectSequenceCompileResult, project: Project): string[] {
  const locked = new Set(project.shots.filter(s => s.finalized).map(s => s.id));
  return sequence.shots.filter(item => item.finalized || locked.has(item.shotId)).map(item => item.shotId);
}

/**
 * Builds a production manifest with strict fail-closed enforcement:
 * refuses export (`ok: false`) whenever any shot in the sequence is blocked or empty.
 */
export function buildProductionManifest(
  sequence: ProjectSequenceCompileResult,
  project: Project,
): ProductionManifestBuildResult {
  const blockedShotIds = sequence.shots
    .filter((s) => productionFailure(s.compileResult))
    .map((s) => s.shotId);
  const finalized = finalizedShotIds(sequence, project);
  if (finalized.length) {
    return { ok: false, blockedShotIds: finalized,
      reason: "Derive an editable draft from each finalized shot before delivery." };
  }
  if (sequence.projectId !== project.id || containsPrivateDeliveryData(sequence)) {
    return { ok: false, blockedShotIds: sequence.shots.map(shot => shot.shotId),
      reason: "Confirm the source project and remove private data before delivery." };
  }
  const seenShotIds = new Set<string>();
  const duplicateShotIds = new Set<string>();
  for (const shot of sequence.shots) {
    if (seenShotIds.has(shot.shotId)) duplicateShotIds.add(shot.shotId);
    seenShotIds.add(shot.shotId);
  }
  if (duplicateShotIds.size) {
    return {
      ok: false,
      blockedShotIds: [...new Set([...blockedShotIds, ...duplicateShotIds])],
      reason: `Ambiguous shotId(s) [${[...duplicateShotIds].join(", ")}]. Select one timeline clip per shot before legacy delivery.`,
    };
  }

  if (!sequence.shots.length || !sequence.diagnostics.canExport || blockedShotIds.length > 0) {
    const reason =
      sequence.shots.length === 0
        ? "Cannot export empty sequence (0 shots)."
        : `Fail-closed export blocked: ${blockedShotIds.length} shot(s) have guardrail blocks [${blockedShotIds.join(", ")}].`;
    return { ok: false, blockedShotIds, reason };
  }

  const manifest: ProductionManifest = {
    schemaVersion: "1.0.0",
    projectId: project.id,
    projectName: sequence.projectName,
    totalDurationSec: sequence.diagnostics.totalDurationSec,
    canExport: true,
    diagnostics: sequence.diagnostics,
    ...(sequence.timebase ? { timebase: sequence.timebase } : {}),
    shots: sequence.shots.map((shot) => ({
      shotId: shot.shotId,
      ...(shot.clipId ? { clipId: shot.clipId } : {}),
      ...(shot.refineAdoptionId ? { refineAdoptionId: shot.refineAdoptionId } : {}),
      index: shot.index,
      name: shot.name,
      startSec: shot.startSec,
      endSec: shot.endSec,
      durationSec: shot.durationSec,
      ...(shot.transitionIn !== undefined ? { transitionIn: shot.transitionIn } : {}),
      ...(shot.transitionOut !== undefined ? { transitionOut: shot.transitionOut } : {}),
      targetModel: shot.targetModel,
      ...(shot.compileResult.routedFromModel !== undefined
        ? { routedFromModel: shot.compileResult.routedFromModel }
        : {}),
      ...(shot.modelVersion !== undefined ? { modelVersion: shot.modelVersion } : {}),
      inputMode: shot.inputMode,
      ...(shot.aspectRatio !== undefined ? { aspectRatio: shot.aspectRatio } : {}),
      prompt: shot.compileResult.prompt,
      ...(shot.compileResult.negative !== undefined
        ? { negative: shot.compileResult.negative }
        : {}),
      params: shot.compileResult.params,
      references: shot.references,
      continuityDependencies: shot.continuityDependencies,
      ...(shot.controlPack !== undefined ? { controlPack: shot.controlPack } : {}),
      dialogue: shot.dialogue,
      warnings: shot.compileResult.warnings,
      ...(shot.mediaTiming ? { mediaTiming: shot.mediaTiming } : {}),
    })),
  };

  return { ok: true, manifest };
}

/**
 * Serializes the production manifest as JSON; throws if `!sequence.diagnostics.canExport`.
 */
export function toProductionManifestJson(
  sequence: ProjectSequenceCompileResult,
  project: Project,
): string {
  const result = buildProductionManifest(sequence, project);
  if (!result.ok) {
    throw new Error(result.reason);
  }
  return JSON.stringify(result.manifest, null, 2);
}

/**
 * Formats a bilingual Director Shot Sheet in Markdown with timecodes, D4 metadata columns,
 * dialogue, status, and compiled prompt (zero D4 inside prompt).
 */
export function toDirectorShotSheetMarkdown(
  sequence: ProjectSequenceCompileResult,
  project: Project,
): string {
  if (finalizedShotIds(sequence, project).length || containsPrivateDeliveryData(sequence)) return "";
  const { diagnostics } = sequence;
  const lines: string[] = [
    `# 导演分镜表 / Director Shot Sheet — ${escapeMarkdownCell(sequence.projectName)} (${escapeMarkdownCell(project.id)})`,
    "",
    `- **总时长 / Total Duration**: ${diagnostics.totalDurationSec}s`,
    `- **镜头数 / Shots**: ${diagnostics.shotCount} (就绪 Ready: ${diagnostics.readyCount}, 警告 Warn: ${diagnostics.warningShotCount}, 拦截 Blocked: ${diagnostics.blockedShotCount})`,
    `- **画幅漂移 / Aspect Ratio Drift**: ${diagnostics.aspectRatioDrift ? `是 Yes (${diagnostics.distinctAspectRatios.join(", ")})` : `否 No (${diagnostics.distinctAspectRatios[0] ?? "N/A"})`}`,
    "",
    "表格及下方 JSON 用于核对片段与文字。执行请求的参数与引用另见完整生产清单。",
    "",
    "| # | 时间码 (Timecode) | 镜头 (Shot) | 模型 / 模式 (Model / Mode) | 画幅 / 时长 (Ratio / Dur) | 对白 (Dialogue) | 状态 (Status) | 提示词 (Prompt) | 负向 (Negative) | 片段 (Clip) | 模型版本 (Version) | 采用版本 (Adoption) |",
    "| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |",
  ];

  for (const shot of sequence.shots) {
    const status =
      productionFailure(shot.compileResult) !== undefined
        ? `BLOCKED (${shot.compileResult.blocked.map((b) => b.ruleId).join(", ")})`
        : shot.compileResult.warnings.length > 0
          ? `WARN (${shot.compileResult.warnings.length})`
          : "READY";
    const timecode = `${formatTimecode(shot.startSec)} - ${formatTimecode(shot.endSec)}`;
    const modelMode = `${shot.targetModel} / ${shot.inputMode}`;
    const ratioDur = `${shot.aspectRatio ?? "-"} / ${shot.durationSec}s`;
    const dialogue = formatDialogueSummary(shot.dialogue);
    const promptText =
      productionFailure(shot.compileResult) !== undefined
        ? "(blocked — empty prompt)"
        : shot.compileResult.prompt || "-";

    lines.push(
      `| ${shot.index + 1} | ${escapeMarkdownCell(timecode)} | ${escapeMarkdownCell(`${shot.name} (${shot.shotId})`)} | ${escapeMarkdownCell(modelMode)} | ${escapeMarkdownCell(ratioDur)} | ${escapeMarkdownCell(dialogue)} | ${escapeMarkdownCell(status)} | ${escapeMarkdownCell(promptText)} | ${escapeMarkdownCell(shot.compileResult.negative ?? "")} | ${escapeMarkdownCell(shot.clipId ?? "")} | ${escapeMarkdownCell(shot.modelVersion ?? shot.compileResult.modelVersion ?? "")} | ${escapeMarkdownCell(shot.refineAdoptionId ?? "")} |`,
    );
  }

  lines.push("", "```json", JSON.stringify({
    format: "zsx-shot-sheet-v1",
    projectId: project.id,
    shots: sequence.shots.map(shotSheetDelivery),
  }, null, 2), "```");
  return lines.join("\n");
}

function shotSheetDelivery(shot: CompiledSequenceShot) {
  return {
    shotId: shot.shotId, clipId: shot.clipId, index: shot.index,
    modelVersion: shot.modelVersion ?? shot.compileResult.modelVersion,
    refineAdoptionId: shot.refineAdoptionId,
    startSec: shot.startSec, endSec: shot.endSec, durationSec: shot.durationSec,
    targetModel: shot.targetModel, inputMode: shot.inputMode,
    prompt: shot.compileResult.prompt, negative: shot.compileResult.negative,
    mediaTiming: shot.mediaTiming,
  };
}

/**
 * Formats an RFC-4180 escaped CSV Director Shot Sheet.
 */
export function toDirectorShotSheetCsv(
  sequence: ProjectSequenceCompileResult,
  project: Project,
  options?: { readonly includeDeliveryMetadata?: boolean },
): string {
  if (finalizedShotIds(sequence, project).length || containsPrivateDeliveryData(sequence)) return "";
  // Preserve the original 13-column shape for legacy, unidentified clips.
  // Identified clips carry an additive JSON column that preserves exact text before CSV formula escaping.
  const includeDeliveryMetadata = options?.includeDeliveryMetadata ??
    sequence.shots.some(shot => shot.clipId !== undefined || shot.refineAdoptionId !== undefined);
  const headers = [
    "index",
    "shotId",
    "name",
    "startSec",
    "endSec",
    "durationSec",
    "targetModel",
    "inputMode",
    "aspectRatio",
    "status",
    "dialogue",
    "prompt",
    "negative",
  ];
  if (includeDeliveryMetadata) headers.push("deliveryJson");
  const header = headers.join(",");

  const rows = sequence.shots.map((shot) => {
    const status =
      productionFailure(shot.compileResult) !== undefined
        ? "BLOCKED"
        : shot.compileResult.warnings.length > 0
          ? "WARN"
          : "READY";
    const cells = [
      String(shot.index + 1),
      shot.shotId,
      shot.name,
      String(shot.startSec),
      String(shot.endSec),
      String(shot.durationSec),
      shot.targetModel,
      shot.inputMode,
      shot.aspectRatio ?? "",
      status,
      formatDialogueSummary(shot.dialogue),
      shot.compileResult.prompt,
      shot.compileResult.negative ?? "",
    ];
    if (includeDeliveryMetadata) cells.push(JSON.stringify({
      format: "zsx-shot-sheet-v1", projectId: project.id, ...shotSheetDelivery(shot),
    }));
    return cells.map(escapeCsvCell).join(",");
  });

  return [header, ...rows].join("\n");
}

/**
 * Generates a valid FCPXML v1.9 timeline skeleton with rational-second offsets and durations.
 * Fail-closed: refuses export when any shot in the sequence is blocked or empty.
 */
export function toBasicFcpxml(
  sequence: ProjectSequenceCompileResult,
  project: Project,
): string {
  if (finalizedShotIds(sequence, project).length) throw new Error("Cannot export finalized shots. Derive a draft first.");
  const blockedIds = sequence.shots
    .filter((s) => productionFailure(s.compileResult))
    .map((s) => s.shotId);
  if (!sequence.diagnostics.canExport || sequence.shots.length === 0 || blockedIds.length > 0) {
    throw new Error(
      sequence.shots.length === 0
        ? "Cannot export FCPXML for empty sequence (0 shots)."
        : `Fail-closed FCPXML export blocked: ${blockedIds.length} shot(s) blocked [${blockedIds.join(", ")}].`,
    );
  }
  const timebase = sequence.timebase ?? resolveProjectTimebase(project);
  const { fps } = timebase;
  const frameAt = (seconds: number) => secondsToFrames(seconds, timebase);
  const timeAt = (frames: number) => toFcpxmlRationalTime(frames, fps);
  // Subtract rounded endpoints so adjacent clips meet on the very same frame.
  const clips = sequence.shots.map((shot, index) => {
    const timing = shot.mediaTiming;
    const sourceInSec = timing?.sourceInSec ?? 0;
    return {
      shot,
      assetId: `r_asset_${index + 1}`,
      offset: frameAt(shot.startSec),
      duration: frameAt(shot.endSec) - frameAt(shot.startSec),
      sourceIn: frameAt(sourceInSec),
      sourceOut: frameAt(timing?.sourceOutSec ?? sourceInSec + shot.durationSec * (timing?.speed ?? 1)),
      trackIndex: timing?.clipTrackIndex ?? timing?.trackIndex ?? DEFAULT_TRACK_INDICES.clip,
    };
  });
  const totalDuration = timeAt(frameAt(sequence.diagnostics.totalDurationSec));
  const firstPack = sequence.shots.find((s) => s.controlPack)?.controlPack;
  const width = firstPack?.width ?? 1920;
  const height = firstPack?.height ?? 1080;

  const assetLines = clips.map(({ shot, assetId, sourceOut }) => {
    const src =
      shot.references.find((r) => r.role === "first_frame")?.uri ??
      shot.controlPack?.firstFrameUri ??
      shot.references[0]?.uri ??
      `zsx://shot/${shot.shotId}`;
    // The asset starts at zero and must cover the complete selected source range.
    return `    <asset id="${escapeXml(assetId)}" name="${escapeXml(shot.name)}" start="0s" duration="${timeAt(sourceOut)}" hasVideo="1" format="r1">\n      <media-rep kind="original-media" src="${escapeXml(src)}"/>\n    </asset>`;
  });

  const clipLines = clips.map(({ shot, assetId, offset, duration, sourceIn, sourceOut, trackIndex }) => {
    const lines = [
      `              <asset-clip ref="${escapeXml(assetId)}" offset="${timeAt(offset)}" name="${escapeXml(shot.name)}" start="${timeAt(sourceIn)}" duration="${timeAt(duration)}" lane="${trackIndex + 1}">`,
    ];
    if (sourceOut - sourceIn !== duration) {
      lines.push('                <timeMap frameSampling="floor">');
      // Map the adjusted local clock, including the clip's start trim, to source time.
      if (sourceIn > 0) {
        lines.push('                  <timept time="0s" value="0s" interp="linear"/>');
      }
      lines.push(
        `                  <timept time="${timeAt(sourceIn)}" value="${timeAt(sourceIn)}" interp="linear"/>`,
        `                  <timept time="${timeAt(sourceIn + duration)}" value="${timeAt(sourceOut)}" interp="linear"/>`,
        '                </timeMap>',
      );
    }
    lines.push(
      '                <metadata>',
      `                  <md key="com.zsx.shotId" value="${escapeXml(shot.shotId)}"/>`,
      `                  <md key="com.zsx.clipTrackIndex" value="${trackIndex}"/>`,
    );
    if (shot.clipId) {
      lines.push(`                  <md key="com.zsx.clipId" value="${escapeXml(shot.clipId)}"/>`);
    }
    lines.push('                </metadata>', '              </asset-clip>');
    return lines.join("\n");
  });

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<!DOCTYPE fcpxml>",
    '<fcpxml version="1.9">',
    "  <resources>",
    `    <format id="r1" name="FFVideoFormat${height}p${fps}" frameDuration="1/${fps}s" width="${width}" height="${height}"/>`,
    ...assetLines,
    "  </resources>",
    "  <library>",
    `    <event name="${escapeXml(sequence.projectName)}">`,
    `      <project name="${escapeXml(sequence.projectName)}">`,
    `        <sequence format="r1" duration="${totalDuration}" tcStart="0s" tcFormat="NDF">`,
    "          <spine>",
    // Connected lanes are one-based. A gap preserves absolute placement and overlap.
    `            <gap name="Gap" offset="0s" start="0s" duration="${totalDuration}">`,
    ...clipLines,
    "            </gap>",
    "          </spine>",
    "        </sequence>",
    "      </project>",
    "    </event>",
    "  </library>",
    "</fcpxml>",
  ].join("\n");
}

/**
 * Concatenates compiled prompts for all shots in the sequence.
 * Fail-closed: throws if any shot in the sequence is blocked.
 */
export function toBatchPromptsText(sequence: ProjectSequenceCompileResult): string {
  if (!sequence.diagnostics.canExport || sequence.shots.some(s => s.finalized || productionFailure(s.compileResult))) {
    const blockedIds = sequence.shots
      .filter((s) => s.finalized || productionFailure(s.compileResult))
      .map((s) => s.shotId);
    throw new Error(
      `Fail-closed batch prompt export blocked: ${blockedIds.length} shot(s) blocked [${blockedIds.join(", ")}].`,
    );
  }

  return sequence.shots
    .map(
      (shot) =>
        `[#${shot.index + 1} ${shot.shotId} | ${shot.startSec}s-${shot.endSec}s | ${shot.targetModel}]\n${shot.compileResult.prompt}`,
    )
    .join("\n\n");
}

/**
 * Convenience aggregator returning all sequence export formats.
 */
export function formatSequenceExports(
  sequence: ProjectSequenceCompileResult,
  project: Project,
): SequenceExportsBundle {
  return {
    manifest: buildProductionManifest(sequence, project),
    markdown: toDirectorShotSheetMarkdown(sequence, project),
    csv: toDirectorShotSheetCsv(sequence, project),
    fcpxml: sequence.diagnostics.canExport && !finalizedShotIds(sequence, project).length && !containsPrivateDeliveryData(sequence)
      ? toBasicFcpxml(sequence, project) : "",
  };
}
