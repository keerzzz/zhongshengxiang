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
  Shot,
  ShotControlPackRef,
  SpatialSubjectDirective,
  Spec,
  TargetModelId,
} from "@zsx/spec";
import {
  DEFAULT_MEDIA_FPS,
  formatTimecodeFrames,
  resolveTimebase,
  secondsToFrames,
  secondsToTicks,
  type ResolvedTimebase,
  type TimelineClip,
} from "@zsx/spec";
import { createCompiler } from "./compile.js";
import {
  EMPTY_ASSET_SELECTION_STATE,
  applyAssetAction,
  getElementAssetRole,
  type AssetSelectionState,
} from "./pipeline/cardinality.js";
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
  readonly defaultTargetModel?: TargetModelId | undefined;
  readonly modelVersions?: Record<string, string> | undefined;
  readonly language?: "zh" | "en" | "bilingual" | undefined;
  readonly compiledUpstreamShots?: ReadonlyMap<string, CompiledSequenceShot> | undefined;
  readonly spatialDirectives?: readonly SpatialSubjectDirective[] | undefined;
  readonly sharedCanvasAssets?: readonly CanvasAssetSpec[] | undefined;
  readonly canvasEdges?: readonly CanvasEdgeSpec[] | undefined;
}

export interface BuiltShotCompileInput {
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
  readonly projectId: string;
  readonly projectName: string;
  readonly shots: CompiledSequenceShot[];
  readonly diagnostics: ProjectSequenceDiagnostics;
  /** C3/T18: resolved shared timebase used for all timeline math in this compile. */
  readonly timebase?: ResolvedTimebase | undefined;
}

export interface ProductionManifestShot {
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
}

export interface ProductionManifest {
  readonly schemaVersion: "1.0.0";
  readonly projectId: string;
  readonly projectName: string;
  readonly totalDurationSec: number;
  readonly canExport: true;
  readonly diagnostics: ProjectSequenceDiagnostics;
  readonly shots: ProductionManifestShot[];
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

interface AlignedShotClip {
  readonly shot: Shot;
  readonly startSec: number;
  readonly endSec: number;
  readonly durationSec: number;
  readonly transitionIn?: string;
  readonly transitionOut?: string;
  readonly inSec?: number | undefined;
  readonly outSec?: number | undefined;
  readonly speed?: number | undefined;
  readonly interpolation?: TimelineClip["interpolation"] | undefined;
  readonly volume?: number | undefined;
  readonly colorGrade?: string | undefined;
  readonly trackIndex?: number | undefined;
  readonly clipTrackIndex?: number | undefined;
  readonly actionTrackIndex?: number | undefined;
  readonly cameraTrackIndex?: number | undefined;
  readonly audioTrackIndex?: number | undefined;
  readonly subtitleTrackIndex?: number | undefined;
}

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

function roundSec(value: number): number {
  return Number(value.toFixed(3));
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

function alignTimelineShots(project: Project): AlignedShotClip[] {
  const shotsById = new Map(project.shots.map((shot) => [shot.id, shot]));

  if (project.timeline.clips.length > 0) {
    const sortedClips = [...project.timeline.clips].sort((a, b) => a.startSec - b.startSec);
    const aligned: AlignedShotClip[] = [];
    for (const clip of sortedClips) {
      const shot = shotsById.get(clip.shotId);
      if (!shot) {
        continue;
      }
      const durationSec = clip.durationSec ?? shot.durationSec;
      aligned.push({
        shot,
        startSec: roundSec(clip.startSec),
        durationSec: roundSec(durationSec),
        endSec: roundSec(clip.startSec + durationSec),
        ...(clip.transitionIn !== undefined ? { transitionIn: clip.transitionIn } : {}),
        ...(clip.transitionOut !== undefined ? { transitionOut: clip.transitionOut } : {}),
        ...(clip.inSec !== undefined ? { inSec: clip.inSec } : {}),
        ...(clip.outSec !== undefined ? { outSec: clip.outSec } : {}),
        ...(clip.speed !== undefined ? { speed: clip.speed } : {}),
        ...(clip.interpolation !== undefined ? { interpolation: clip.interpolation } : {}),
        ...(clip.volume !== undefined ? { volume: clip.volume } : {}),
        ...(clip.colorGrade !== undefined ? { colorGrade: clip.colorGrade } : {}),
        ...(clip.trackIndex !== undefined ? { trackIndex: clip.trackIndex } : {}),
        ...(clip.clipTrackIndex !== undefined ? { clipTrackIndex: clip.clipTrackIndex } : {}),
        ...(clip.actionTrackIndex !== undefined ? { actionTrackIndex: clip.actionTrackIndex } : {}),
        ...(clip.cameraTrackIndex !== undefined ? { cameraTrackIndex: clip.cameraTrackIndex } : {}),
        ...(clip.audioTrackIndex !== undefined ? { audioTrackIndex: clip.audioTrackIndex } : {}),
        ...(clip.subtitleTrackIndex !== undefined ? { subtitleTrackIndex: clip.subtitleTrackIndex } : {}),
      });
    }
    return aligned;
  }

  let cursor = 0;
  return project.shots.map((shot) => {
    const startSec = roundSec(cursor);
    const durationSec = roundSec(shot.durationSec);
    const endSec = roundSec(startSec + durationSec);
    cursor = endSec;
    return { shot, startSec, endSec, durationSec };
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
): string | undefined {
  // 1. Prefer source shot's latest explicitly bound last_frame edge over stale controlPack
  for (let i = allEdges.length - 1; i >= 0; i -= 1) {
    const edge = allEdges[i]!;
    if (edge.target === sourceShot.id && edge.portType === "last_frame") {
      const asset = assetsById.get(edge.source);
      if (asset?.kind === "image" && isUsableImageUri(asset.imageUri)) {
        return asset.imageUri.trim();
      }
    }
  }
  // 2. Fall back to source shot's controlPack lastFrameUri
  if (isUsableImageUri(sourceShot.controlPack?.lastFrameUri)) {
    return sourceShot.controlPack.lastFrameUri.trim();
  }
  // 3. Next prefer explicit first_frame edge over stale controlPack firstFrameUri
  for (let i = allEdges.length - 1; i >= 0; i -= 1) {
    const edge = allEdges[i]!;
    if (edge.target === sourceShot.id && edge.portType === "first_frame") {
      const asset = assetsById.get(edge.source);
      if (asset?.kind === "image" && isUsableImageUri(asset.imageUri)) {
        return asset.imageUri.trim();
      }
    }
  }
  if (isUsableImageUri(sourceShot.controlPack?.firstFrameUri)) {
    return sourceShot.controlPack.firstFrameUri.trim();
  }
  const lastKfUri = sourceShot.keyframes.at(-1)?.imageUri;
  if (isUsableImageUri(lastKfUri)) {
    return lastKfUri.trim();
  }
  return undefined;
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
  return value.replaceAll("|", "\\|").replaceAll("\r?\n", "<br/>").replaceAll("\n", "<br/>");
}

const CSV_FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;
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

function toFcpxmlRationalTime(seconds: number, fps: number): string {
  const frames = Math.round(seconds * fps);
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
  const preferEn = options?.language === "en";
  const shotsById = new Map(project.shots.map((s) => [s.id, s]));
  const charactersById = new Map(project.characters.map((c) => [c.id, c]));
  const scenesById = new Map(project.scenes.map((sc) => [sc.id, sc]));
  const assetsList = options?.sharedCanvasAssets ?? project.canvasBindings?.assets ?? [];
  const assetsById = new Map<string, CanvasAssetSpec>(
    assetsList.map((asset) => [asset.id, asset]),
  );
  const allEdges = options?.canvasEdges ?? project.canvasBindings?.edges ?? [];

  const timelineClip = project.timeline.clips.find((c) => c.shotId === shot.id);
  const effectiveDurationSec =
    options?.alignedDurationSec ?? timelineClip?.durationSec ?? shot.durationSec;

  const { specs, inputMode: baseInputMode } = resolveEffectiveShotSpecs(project, shot, effectiveDurationSec);
  const targetModel = (shot.targetModel ??
    options?.defaultTargetModel ??
    (specs.model_compatibility?.primary_routed_model as TargetModelId | undefined) ??
    "kling") as TargetModelId;
  const modelVersion = options?.modelVersions?.[targetModel];
  const incomingEdges = allEdges.filter((edge) => edge.target === shot.id);
  // R07: determine recipe-locked effective input_mode BEFORE filtering canvas ports so a
  // recipe FORCE_LOCK (e.g. RCP.009 locking t2v -> i2v) preserves first_frame / ref_image edges.
  const preRecipeIds: string[] = [];
  if (shot.recipeId) {
    pushUnique(preRecipeIds, [shot.recipeId]);
  }
  for (const edge of incomingEdges) {
    const asset = assetsById.get(edge.source);
    if (asset?.recipeId) {
      pushUnique(preRecipeIds, [asset.recipeId]);
    }
  }
  const inputMode: InputMode =
    preRecipeIds.length > 0
      ? (expandRecipes(
          { elementIds: [], recipeIds: preRecipeIds, specs, targetModel },
          registry,
        ).specs.input_mode ?? baseInputMode)
      : baseInputMode;

  const elementIds: string[] = [];
  const packDerivedSubjectGroups: SubjectGroupInput[] = [];
  const packExpressionEntries: Array<{ rawId: string; canonicalId: string; packId: string }> = [];
  const elementSources: Record<string, "project" | "pack" | "shot" | "scene" | "canvas"> = {};
  const recipeIds: string[] = [];
  const references: CanonicalReference[] = [];
  const freeTextPartsZh: string[] = [];
  const freeTextPartsEn: string[] = [];
  const semanticLayerWarnings: string[] = [];
  const continuityDependencies: string[] = [];
  const shotUnresolvedUris: string[] = [];
  let firstFrameShotHint: string | undefined;

  // 1. Project-wide style bible & shot elements / character packs / sceneSpecId
  const appliedCharacterIds = new Set<string>();
  const appliedSceneIds = new Set<string>();
  const pushReferenceUnique = (ref: CanonicalReference) => {
    if (!references.some((existing) => existing.role === ref.role && existing.uri === ref.uri)) {
      references.push(ref);
    }
  };
  const applyCharacterPack = (charPack: Project["characters"][number]) => {
    if (appliedCharacterIds.has(charPack.id)) {
      return;
    }
    appliedCharacterIds.add(charPack.id);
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
          });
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
    const charPack = charactersById.get(charId);
    if (charPack) {
      applyCharacterPack(charPack);
    }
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
  if (shot.recipeId) {
    pushUnique(recipeIds, [shot.recipeId]);
  }
  if (shot.freeText?.zh?.trim()) {
    freeTextPartsZh.push(shot.freeText.zh.trim());
  }
  if (shot.freeText?.en?.trim()) {
    freeTextPartsEn.push(shot.freeText.en.trim());
  }
  // C3/T18: decoupled video edit intent. Only semantic intent text enters the prompt;
  // keep-original / source in-out / speed / ratio / fps stay in structured params below.
  if (shot.videoIntent) {
    const vi = shot.videoIntent;
    if (vi.borrowMotion && vi.motionNote?.trim()) {
      freeTextPartsZh.push(vi.motionNote.trim());
      freeTextPartsEn.push(vi.motionNote.trim());
    }
    if (vi.borrowCamera && vi.cameraNote?.trim()) {
      freeTextPartsZh.push(vi.cameraNote.trim());
      freeTextPartsEn.push(vi.cameraNote.trim());
    }
    if (vi.changeStyle && vi.targetStyleNote?.trim()) {
      freeTextPartsZh.push(vi.targetStyleNote.trim());
      freeTextPartsEn.push(vi.targetStyleNote.trim());
    }
  }
  // B3: layered semantic prompts. Hidden layers are excluded; locked layers remain
  // included (lock protects from edits, not from compilation). Order is deterministic.
  const orderedSemanticLayers = (shot.semanticLayers ?? [])
    .map((layer, index) => ({ layer, index }))
    .filter(({ layer }) => layer.hidden !== true)
    .sort((a, b) => (a.layer.order - b.layer.order) || (a.index - b.index));
  for (const { layer } of orderedSemanticLayers) {
    const zh = layer.prompt?.zh?.trim();
    const en = layer.prompt?.en?.trim();
    if (layer.referenceUri && !layer.referenceAssetId) {
      semanticLayerWarnings.push(layer.id);
    }
    if (zh) {
      freeTextPartsZh.push(zh);
    }
    if (en) {
      freeTextPartsEn.push(en);
    }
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
          const badRef = uri || `canvas:${asset.id}`;
          pushUnique(shotUnresolvedUris, [badRef]);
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
        );
        continue;
      }

      if (asset.recipeId) {
        pushUnique(recipeIds, [asset.recipeId]);
      }
      const linkedCharPack = charactersById.get(asset.characterPackId ?? asset.id);
      if (linkedCharPack) {
        applyCharacterPack(linkedCharPack);
      }
      const linkedSceneSpec = scenesById.get(asset.sceneSpecId ?? asset.id);
      if (linkedSceneSpec) {
        applySceneSpec(linkedSceneSpec);
      }
      if (!linkedCharPack && !linkedSceneSpec) {
        const filteredAssetElementIds = (asset.elementIds ?? []).filter((eid) =>
          isElementAllowedForPort(eid, edge.portType, registry),
        );
        pushUnique(elementIds, filteredAssetElementIds);
      }
      if (asset.kind === "prompt" && asset.promptText?.trim()) {
        freeTextPartsZh.push(asset.promptText.trim());
        freeTextPartsEn.push(asset.promptText.trim());
      }
      continue;
    }

    const directCharPack = charactersById.get(edge.source);
    if (directCharPack) {
      applyCharacterPack(directCharPack);
      continue;
    }
    const directSceneSpec = scenesById.get(edge.source);
    if (directSceneSpec) {
      applySceneSpec(directSceneSpec);
      continue;
    }

    const sourceShot = shotsById.get(edge.source);
    if (sourceShot) {
      if (edge.portType === "first_frame") {
        const compiledUpstream = options?.compiledUpstreamShots?.get(sourceShot.id);
        const derivedHint = deriveFirstFrameShotHint(
          sourceShot,
          registry,
          compiledUpstream,
          project.styleBibleIds,
        );
        if (derivedHint) {
          firstFrameShotHint = derivedHint;
        }
        if (isCanvasPortSupported("first_frame", inputMode)) {
          const continuityUri = resolveShotContinuityFrameUri(sourceShot, assetsById, allEdges);
          if (continuityUri && !references.some((r) => r.role === "first_frame")) {
            references.push({
              role: "first_frame",
              uri: continuityUri,
              label: `continuity:${sourceShot.id}`,
            });
          }
        }
      } else if (edge.portType === "canonical_prompt") {
        pushUnique(continuityDependencies, [sourceShot.id]);
      }
    }
  }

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
  if (freeTextPartsZh.length > 0 || freeTextPartsEn.length > 0) {
    const zhJoined = freeTextPartsZh.join("；");
    const enJoined = freeTextPartsEn.join("; ");
    canonicalOverrides.freeText = {
      ...(zhJoined ? { zh: zhJoined } : enJoined ? { zh: enJoined } : {}),
      ...(enJoined ? { en: enJoined } : zhJoined ? { en: zhJoined } : {}),
    };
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
    for (const rawId of [...shot.elements]) {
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
    ...(effectiveSubjectGroups.length > 0 ? { subjectGroups: effectiveSubjectGroups } : {}),
    ...(options?.spatialDirectives && options.spatialDirectives.length > 0
      ? { spatialDirectives: options.spatialDirectives }
      : {}),
    ...(recipeIds.length > 0 ? { recipeIds } : {}),
    specs,
    targetModel,
    ...(modelVersion !== undefined ? { modelVersion } : {}),
    ...(Object.keys(canonicalOverrides).length > 0 ? { canonicalOverrides } : {}),
    ...(hasExplicitMediaTimingMetadata(project, shot)
      ? { mediaTiming: resolveShotMediaTimingParams(project, shot, { alignedDurationSec: effectiveDurationSec }) }
      : {}),
    ...(firstFrameShotHint !== undefined ? { firstFrameShotHint } : {}),
    ...(hasReferenceAssets ? { hasReferenceAssets: true } : {}),
    ...(options?.language !== undefined ? { language: options.language } : {}),
  };

  return {
    compileInput,
    specs,
    inputMode,
    targetModel,
    ...(modelVersion !== undefined ? { modelVersion } : {}),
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

/**
 * Resolves media timing params for a single shot from `project.timeline` (and `shot` itself),
 * using the exact same logic as `compileProjectSequence` so S2 single-shot compile, S4 sequence
 * compile and MCP `CompileInput` produce identical structured D4 params.
 */
export function resolveShotMediaTimingParams(
  project: Pick<Project, "timeline">,
  shot: Shot,
  options?: { readonly alignedDurationSec?: number | undefined },
): Record<string, unknown> {
  const timebase = resolveProjectTimebase(project);
  const clip = project.timeline.clips.find((c) => c.shotId === shot.id);
  const durationSec = options?.alignedDurationSec ?? clip?.durationSec ?? shot.durationSec;
  const startSec = clip?.startSec ?? 0;
  const aligned: AlignedShotClip = {
    shot,
    startSec,
    durationSec,
    endSec: roundSec(startSec + durationSec),
    ...(clip?.transitionIn !== undefined ? { transitionIn: clip.transitionIn } : {}),
    ...(clip?.transitionOut !== undefined ? { transitionOut: clip.transitionOut } : {}),
    ...(clip?.inSec !== undefined ? { inSec: clip.inSec } : {}),
    ...(clip?.outSec !== undefined ? { outSec: clip.outSec } : {}),
    ...(clip?.speed !== undefined ? { speed: clip.speed } : {}),
    ...(clip?.interpolation !== undefined ? { interpolation: clip.interpolation } : {}),
    ...(clip?.volume !== undefined ? { volume: clip.volume } : {}),
    ...(clip?.colorGrade !== undefined ? { colorGrade: clip.colorGrade } : {}),
    ...(clip?.trackIndex !== undefined ? { trackIndex: clip.trackIndex } : {}),
    ...(clip?.clipTrackIndex !== undefined ? { clipTrackIndex: clip.clipTrackIndex } : {}),
    ...(clip?.actionTrackIndex !== undefined ? { actionTrackIndex: clip.actionTrackIndex } : {}),
    ...(clip?.cameraTrackIndex !== undefined ? { cameraTrackIndex: clip.cameraTrackIndex } : {}),
    ...(clip?.audioTrackIndex !== undefined ? { audioTrackIndex: clip.audioTrackIndex } : {}),
    ...(clip?.subtitleTrackIndex !== undefined ? { subtitleTrackIndex: clip.subtitleTrackIndex } : {}),
  };
  return mediaTimingToParams(buildShotMediaTiming(aligned, timebase));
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
  const unresolvedReferenceUris: string[] = [];
  const retiredModelFallbacks: string[] = [];
  const distinctAspectRatios: string[] = [];

  for (let index = 0; index < alignedClips.length; index++) {
    const clip = alignedClips[index]!;
    const { shot, startSec, endSec, durationSec, transitionIn, transitionOut } = clip;

    const spatialDirectives = options?.spatialDirectivesByShotId?.[shot.id];
    const built = buildShotCompileInput(project, shot, registry, {
      alignedDurationSec: durationSec,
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
      modelVersion,
      references,
      continuityDependencies,
      unresolvedReferenceUris: shotUnresolvedUris,
      dialogue,
      elementIds,
    } = built;
    pushUnique(unresolvedReferenceUris, shotUnresolvedUris);

    const rawCompileResult = compiler.compile(built.compileInput);
    const timing = buildShotMediaTiming(clip, timebase);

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

    if (compileResult.routedFromModel) {
      pushUnique(retiredModelFallbacks, [
        `${compileResult.routedFromModel} -> ${compileResult.model}`,
      ]);
    }

    const effectiveAspectRatio =
      (typeof compileResult.lockedSlots?.["aspect_ratio"] === "string"
        ? compileResult.lockedSlots["aspect_ratio"]
        : undefined) ??
      specs.aspect_ratio ??
      shot.controlPack?.aspectRatio;
    if (effectiveAspectRatio) {
      pushUnique(distinctAspectRatios, [effectiveAspectRatio]);
    }

    const completeness = evaluateShotCompleteness(elementIds, dialogue, specs, registry);
    const shotName = resolveBilingualLabel(shot.name, shot.id, preferEn);

    const effectiveInputMode =
      (typeof compileResult.lockedSlots?.["input_mode"] === "string"
        ? (compileResult.lockedSlots["input_mode"] as InputMode)
        : undefined) ?? inputMode;

    const compiledShot: CompiledSequenceShot = {
      shotId: shot.id,
      index,
      name: shotName,
      startSec,
      endSec,
      durationSec,
      ...(transitionIn !== undefined ? { transitionIn } : {}),
      ...(transitionOut !== undefined ? { transitionOut } : {}),
      targetModel: compileResult.model,
      ...(modelVersion !== undefined ? { modelVersion } : {}),
      inputMode: effectiveInputMode,
      ...(effectiveAspectRatio !== undefined ? { aspectRatio: effectiveAspectRatio } : {}),
      completeness,
      references,
      continuityDependencies,
      ...(shot.controlPack !== undefined ? { controlPack: shot.controlPack } : {}),
      dialogue,
      compileResult,
      mediaTiming: timing,
    };
    compiledShots.push(compiledShot);
    compiledShotsById.set(shot.id, compiledShot);
  }

  const totalDurationSec = roundSec(
    compiledShots.reduce((maxEnd, shot) => Math.max(maxEnd, shot.endSec), 0),
  );
  const shotCount = compiledShots.length;
  const blockedShotCount = compiledShots.filter(
    (s) => s.compileResult.blocked.length > 0,
  ).length;
  const warningShotCount = compiledShots.filter(
    (s) => s.compileResult.warnings.length > 0,
  ).length;
  const readyCount = shotCount - blockedShotCount;

  return {
    projectId: project.id,
    projectName,
    shots: compiledShots,
    timebase,
    diagnostics: {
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
    },
  };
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
    .filter((s) => s.compileResult.blocked.length > 0)
    .map((s) => s.shotId);

  if (!sequence.diagnostics.canExport || blockedShotIds.length > 0) {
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
    shots: sequence.shots.map((shot) => ({
      shotId: shot.shotId,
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
  const { diagnostics } = sequence;
  const lines: string[] = [
    `# 导演分镜表 / Director Shot Sheet — ${sequence.projectName} (${project.id})`,
    "",
    `- **总时长 / Total Duration**: ${diagnostics.totalDurationSec}s`,
    `- **镜头数 / Shots**: ${diagnostics.shotCount} (就绪 Ready: ${diagnostics.readyCount}, 警告 Warn: ${diagnostics.warningShotCount}, 拦截 Blocked: ${diagnostics.blockedShotCount})`,
    `- **画幅漂移 / Aspect Ratio Drift**: ${diagnostics.aspectRatioDrift ? `是 Yes (${diagnostics.distinctAspectRatios.join(", ")})` : `否 No (${diagnostics.distinctAspectRatios[0] ?? "N/A"})`}`,
    "",
    "| # | 时间码 (Timecode) | 镜头 (Shot) | 模型 / 模式 (Model / Mode) | 画幅 / 时长 (Ratio / Dur) | 对白 (Dialogue) | 状态 (Status) | 提示词 (Prompt) |",
    "| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |",
  ];

  for (const shot of sequence.shots) {
    const status =
      shot.compileResult.blocked.length > 0
        ? `BLOCKED (${shot.compileResult.blocked.map((b) => b.ruleId).join(", ")})`
        : shot.compileResult.warnings.length > 0
          ? `WARN (${shot.compileResult.warnings.length})`
          : "READY";
    const timecode = `${formatTimecode(shot.startSec)} - ${formatTimecode(shot.endSec)}`;
    const modelMode = `${shot.targetModel} / ${shot.inputMode}`;
    const ratioDur = `${shot.aspectRatio ?? "-"} / ${shot.durationSec}s`;
    const dialogue = formatDialogueSummary(shot.dialogue);
    const promptText =
      shot.compileResult.blocked.length > 0
        ? "(blocked — empty prompt)"
        : shot.compileResult.prompt || "-";

    lines.push(
      `| ${shot.index + 1} | ${escapeMarkdownCell(timecode)} | ${escapeMarkdownCell(`${shot.name} (${shot.shotId})`)} | ${escapeMarkdownCell(modelMode)} | ${escapeMarkdownCell(ratioDur)} | ${escapeMarkdownCell(dialogue)} | ${escapeMarkdownCell(status)} | ${escapeMarkdownCell(promptText)} |`,
    );
  }

  return lines.join("\n");
}

/**
 * Formats an RFC-4180 escaped CSV Director Shot Sheet.
 */
export function toDirectorShotSheetCsv(
  sequence: ProjectSequenceCompileResult,
  _project: Project,
): string {
  const header = [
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
  ].join(",");

  const rows = sequence.shots.map((shot) => {
    const status =
      shot.compileResult.blocked.length > 0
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
  if (!sequence.diagnostics.canExport) {
    const blockedIds = sequence.shots
      .filter((s) => s.compileResult.blocked.length > 0)
      .map((s) => s.shotId);
    throw new Error(
      sequence.shots.length === 0
        ? "Cannot export FCPXML for empty sequence (0 shots)."
        : `Fail-closed FCPXML export blocked: ${blockedIds.length} shot(s) blocked [${blockedIds.join(", ")}].`,
    );
  }
  const fps = project.timeline.fps ?? 24;
  const totalDuration = toFcpxmlRationalTime(sequence.diagnostics.totalDurationSec, fps);
  const firstPack = sequence.shots.find((s) => s.controlPack)?.controlPack;
  const width = firstPack?.width ?? 1920;
  const height = firstPack?.height ?? 1080;

  const assetLines = sequence.shots.map((shot, idx) => {
    const assetId = `r_asset_${idx + 1}`;
    const dur = toFcpxmlRationalTime(shot.durationSec, fps);
    const src =
      shot.references.find((r) => r.role === "first_frame")?.uri ??
      shot.controlPack?.firstFrameUri ??
      shot.references[0]?.uri ??
      `zsx://shot/${shot.shotId}`;
    return `    <asset id="${escapeXml(assetId)}" name="${escapeXml(shot.name)}" start="0s" duration="${dur}" hasVideo="1" format="r1">\n      <media-rep kind="original-media" src="${escapeXml(src)}"/>\n    </asset>`;
  });

  const clipLines = sequence.shots.map((shot, idx) => {
    const assetId = `r_asset_${idx + 1}`;
    const offset = toFcpxmlRationalTime(shot.startSec, fps);
    const dur = toFcpxmlRationalTime(shot.durationSec, fps);
    return `            <asset-clip ref="${escapeXml(assetId)}" offset="${offset}" name="${escapeXml(shot.name)}" start="0s" duration="${dur}"/>`;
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
    ...clipLines,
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
  if (!sequence.diagnostics.canExport) {
    const blockedIds = sequence.shots
      .filter((s) => s.compileResult.blocked.length > 0)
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
    fcpxml: sequence.diagnostics.canExport ? toBasicFcpxml(sequence, project) : "",
  };
}
