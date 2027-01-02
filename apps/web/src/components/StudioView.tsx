import {
  REGISTERED_CAMERA_D3_IDS,
  type CameraAnalysisResult,
  type CameraKeyframe,
  type ControlPackExportSpec,
} from "@zsx/camera";
import {
  StoryboardCanvas,
  ZSX_ELEMENT_DRAG_MIME,
  applyCanvasEdgeWithCardinality,
  clearRemovedFrameBindings,
  computeGroupedShotLayout,
  computeShotOrderDiff,
  computeSwimlaneAssetPosition,
  validateDropElementOnShot,
  type CanvasEdgeRecord,
  type CanvasGuardrailAlert,
  type CanvasPosition,
  type DropElementValidationResult,
  type SharedCanvasAsset,
  type ShotReadinessStatus,
  type ShotThumbnailInfo,
} from "@zsx/canvas";
import {
  createCompiler,
  productionFailure,
  reviewRefinedPrompt,
  RECIPE_INPUT_SLOTS,
  resolveEffectiveShotSpecs,
  hasVersionedDurationRule,
  type BuiltShotCompileInput,
  type CompileResult,
  type CompileWarning,
} from "@zsx/compiler";
import { createLexiconRegistry, type LexiconRegistry } from "@zsx/lexicon";
import { containsPrivateDeliveryData, contentSha256OfDataUrl } from "@zsx/spec";
import type {
  CanvasBindings,
  CharacterPack,
  DialogueLine,
  ElementId,
  GenerationCost,
  InputMode,
  NarrativeSceneGroup,
  Project,
  RecipeId,
  Shot,
  ShotControlPackRef,
  ShotKeyframe,
  ShotRetakeSnapshot,
  ShotSubjectGroup,
  StageBlockingActor,
  TargetModelId,
} from "@zsx/spec";
import {
  AGE_STAGE_PRESETS,
  CAMERA_PATH_PRESETS,
  clampVrmBodyParams,
  exportControlPack,
  mapD1ActionToStagePose,
  type StageActor,
  type StageExportResult,
} from "@zsx/stage3d/headless";
import {
  TimelinePlayer,
  clampClipDuration,
  clampKeyframeOffset,
  findActiveClipAtTime,
  getDurationRuleForModel,
  getTotalDurationSec,
  toTimelineKeyframe,
  type TimelineClip,
  type TimelineKeyframe,
} from "@zsx/timeline";
import {
  Badge,
  Button,
  DimensionBadge,
  GuardrailBadge,
  Input,
  NativeDialog,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@zsx/ui";
import {
  Box,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Film,
  FolderPlus,
  GripVertical,
  ImagePlus,
  LayoutGrid,
  Link2,
  Lock,
  Plus,
  Save,
  Search,
  Sparkles,
  Trash2,
  Unlink,
  Upload,
  X,
} from "lucide-react";
import {
  Suspense,
  lazy,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { MODEL_CATALOG, STARTER_LEXICON_BUNDLE } from "../data/starter-lexicon.js";
import { webI18n, type Locale } from "../i18n.js";
import type { LocalProjectStore } from "../index.js";
import {
  MAX_UPLOAD_IMAGE_BYTES,
  createDefaultStudioProject,
  createLocalProjectStore,
} from "../store/local-project-store.js";
import { stripLeakedD4Tokens } from "../utils/ai-refine-client.js";
import {
  alignProjectTimeline, identifyTimelineClips, canFollowShotDuration, followShotDuration, isPixVerseOrPika, isViduRunwayOrLuma,
  readCompiledDuration, resolveTimelineClips, updateFirstTimelineClip, usesCompiledDuration, type StudioStageMode,
} from "../utils/project-timeline.js";
import { isRenderableThumbnailUri, isUsableImageUri, resolveShotCompileBindings } from "../utils/resolve-shot-assets.js";
import { compileShotWithSpatial } from "../utils/shot-spatial-compile.js";
import {
  computeRefineBaselineFingerprint,
  chooseRefinement,
  candidatePreview,
  compileDeliverySequence,
  recordRefineAdoption,
  refineSelectionId,
  retireChangedSelections,
  resolveActiveRefineAdoption,
} from "../utils/refine-adoption.js";
import { resolveCompiledLexiconRef, type LexiconMetadata } from "../utils/lexicon-info.js";
import type { LexiconBundleInput } from "@zsx/lexicon";
import { buildLexiconMetadata } from "../data/starter-lexicon.js";
import {
  analyzeModePreflight,
  resolvePreflightActions,
  resolvePreflightCapabilities,
  type ModePreflightResult,
} from "../utils/mode-preflight.js";
import {
  abandonAllGenerationCandidates,
  addManualGenerationCandidate,
  adoptGenerationCandidate,
  computeProjectGenerationMetrics,
  createKnownGenerationCost,
  createOrReuseGenerationRecord,
  createUnknownGenerationCost,
  deriveNextShotFromAdoption,
  getActiveAdoption,
  getAdoptedCandidate,
  restoreGenerationAdoption,
  retryGenerationBatch,
  revokeGenerationAdoption,
  revokeManualGenerationCandidate,
  startGenerationBatch,
  type ManualCandidateStatus,
} from "../utils/generation-records.js";
import { ExternalResultComparison } from "./ExternalResultComparison.js";
import {
  deriveActorExpressionsForShot,
  isHumanSubjectPack,
  toMutableShotSubjectGroup,
} from "../utils/actor-expressions.js";
import { MODEL_VERSIONS_BY_MODEL, type AiRefineSettings } from "../utils/user-settings.js";
import { localReviewMedia } from "../utils/refine-media.js";
import type { ReviewedEdit } from "../utils/refine-review.js";
import { CompilerPanel } from "./CompilerPanel.js";
import { validateRefImageFile, verifyDecodableImageFile } from "./RefImageUploader.js";
import { getDesktopPlatformBridge } from "../utils/platform-bridge.js";
import { SemanticLayerEditor, WorkflowImportDialog } from "./SemanticWorkflowPanels.js";
import { EpisodicAssetPanel, VideoReversePanel } from "./EpisodicVideoPanels.js";
import { LocalImageRetakePanel } from "./LocalImageRetakePanel.js";
import { LocalVideoRetakePanel } from "./LocalVideoRetakePanel.js";
import { OfflineDispatchPanel } from "./OfflineDispatchPanel.js";
import { TaskQueuePanel } from "./TaskQueuePanel.js";
import { ShotDirectorControls, type ShotSpecsPatch } from "./ShotDirectorControls.js";
import { ShotFocusDialog } from "./ShotFocusDialog.js";

export { alignProjectTimeline, type StudioStageMode } from "../utils/project-timeline.js";

const LazyStage3DViewport = lazy(async () => {
  const mod = await import("@zsx/stage3d/viewport");
  return { default: mod.Stage3DViewport };
});

/**
 * Skips React reconciliation for CSS-hidden studio panes (`StoryboardCanvas` in
 * 3D mode, `Stage3DViewport` in 2D mode) while preserving live instances across
 * 2D / 3D / Split switches so neither React Flow nor Three.js leaks on unmount.
 */
const HiddenAwarePane = memo(
  function HiddenAwarePane({
    children,
  }: {
    readonly hidden: boolean;
    readonly children: ReactNode;
  }) {
    return <>{children}</>;
  },
  (prev, next) => prev.hidden && next.hidden,
);
export interface StudioViewProps {
  readonly onCommitProject?: ((previous: Project, next: Project) => Promise<boolean>) | undefined;
  readonly locale?: Locale | undefined;
  readonly registry?: LexiconRegistry | undefined;
  readonly project?: Project | undefined;
  readonly hydrationRevision?: number | undefined;
  readonly refinementReadOnly?: boolean | undefined;
  readonly refinementSaveIssue?: string | undefined;
  readonly preservedUnknown?: Readonly<Record<string, unknown>> | undefined;
  readonly onProjectChange?: ((next: Project) => void) | undefined;
  readonly selectedShotId?: string | null | undefined;
  readonly onSelectShot?: ((shotId: string | null) => void) | undefined;
  readonly projectStore?: LocalProjectStore | undefined;
  readonly colorMode?: "light" | "dark" | undefined;
  readonly initialStageMode?: StudioStageMode | undefined;
  readonly stageMode?: StudioStageMode | undefined;
  readonly onStageModeChange?: ((mode: StudioStageMode) => void) | undefined;
  readonly hideToolbar?: boolean | undefined;
  readonly showSemanticIds?: boolean | undefined;
  readonly modelVersions?: Partial<Record<TargetModelId, string>> | undefined;
  readonly onModelVersionChange?:
    | ((model: TargetModelId, version: string) => void)
    | undefined;
  readonly aiRefineSettings?: AiRefineSettings | undefined;
  readonly onOpenAiSettings?: (() => void) | undefined;
  /** R11: current available lexicon metadata/bundle for compiled-source provenance on capture. */
  readonly lexiconMetadata?: LexiconMetadata | undefined;
  readonly bundle?: LexiconBundleInput | undefined;
}

const NO_RECIPE_VALUE = "__none__";
const UNASSIGNED_SCENE_VALUE = "__unassigned__";

const ASPECT_RATIO_OPTIONS = ["16:9", "9:16", "1:1", "21:9", "4:3", "3:4", "adaptive"] as const;
const CAMERA_POOL_PREFIXES = ["D3.MOVE.", "D3.SHOT.", "D3.ANGLE.", "D3.LIGHT.", "SND."] as const;
const INPUT_MODE_OPTIONS: readonly InputMode[] = [
  "t2v",
  "i2v",
  "flf2v",
  "r2v",
  "v2v",
  "edit",
  "t2i",
  "i2i",
];
const KNOWN_MODEL_IDS = new Set<string>(MODEL_CATALOG.map((m) => m.id));

function resolveTargetModel(shot: Shot): TargetModelId {
  if (shot.targetModel) {
    return shot.targetModel;
  }
  const primary = shot.specs.model_compatibility?.primary_routed_model;
  if (primary && KNOWN_MODEL_IDS.has(primary)) {
    return primary as TargetModelId;
  }
  return "kling";
}

// Control images and retained media can live on the shot outside the compiler's
// reference list. Placeholders still fail offline preflight, but supply no media.
function wanDurationOptions(shot: Shot, built: BuiltShotCompileInput) {
  const pack = shot.controlPack;
  return {
    modelVersion: built.modelVersion,
    inputMode: built.inputMode,
    hasReferenceAssets: Boolean(
      built.references.length || shot.videoIntent?.keepOriginalClip ||
      isUsableImageUri(shot.derivedFromGeneration?.mediaUri) ||
      (pack && [pack.firstFrameUri, pack.lastFrameUri, pack.openPoseUri, pack.depthMapUri].some(isUsableImageUri)) ||
      shot.keyframes.some((frame) => isUsableImageUri(frame.imageUri)) ||
      shot.videoAnalysis?.keyframes.some((frame) => isUsableImageUri(frame.imageUri)) ||
      shot.semanticLayers?.some((layer) => !layer.hidden && isUsableImageUri(layer.referenceUri))
    ),
  };
}

function withShotDuration(shot: Shot, durationSec: number, preserveKeyframes: boolean): Shot {
  return {
    ...shot,
    durationSec,
    specs: {
      ...shot.specs,
      duration_and_fps: { ...shot.specs.duration_and_fps, duration_sec: durationSec },
    },
    keyframes: shot.keyframes.map((kf) =>
      preserveKeyframes && kf.timeSec >= 0 && kf.timeSec <= durationSec
        ? kf
        : { ...kf, timeSec: clampKeyframeOffset(kf.timeSec, durationSec) },
    ),
  };
}

const DURATION_WARNING_ZH_RULES: ReadonlyArray<
  readonly [RegExp, (match: RegExpExecArray) => string]
> = [
  [
    /^([a-z0-9_]+) clamped duration from ([0-9.]+)s to minimum ([0-9.]+)s\.$/i,
    (m) => `${m[1]} 已将时长从 ${m[2]} 秒限制为最短支持时长 ${m[3]} 秒。`,
  ],
  [
    /^([a-z0-9_]+) clamped duration from ([0-9.]+)s to maximum ([0-9.]+)s\.$/i,
    (m) => `${m[1]} 已将时长从 ${m[2]} 秒限制为最长支持时长 ${m[3]} 秒。`,
  ],
  [
    /^([a-z0-9_]+) clamped duration from ([0-9.]+)s to nearest supported value ([0-9.]+)s\.$/i,
    (m) => `${m[1]} 已将时长从 ${m[2]} 秒匹配为最接近的支持档位 ${m[3]} 秒。`,
  ],
  [
    /^([a-z0-9_]+) requires integer seconds; rounded duration from ([0-9.]+)s to ([0-9.]+)s\.$/i,
    (m) => m[1] + " 仅支持整秒，已将 " + m[2] + " 秒取整为 " + m[3] + " 秒。",
  ],
  [
    /^([a-z0-9_]+) clamped non-finite duration to default ([0-9.]+)s\.$/i,
    (m) => `${m[1]} 已将无效时长重置为默认 ${m[2]} 秒。`,
  ],
];

function localizeDurationWarning(warning: CompileWarning, locale: Locale): CompileWarning {
  if (locale !== "zh-CN" || warning.code !== "R8_DURATION_CLAMPED") {
    return warning;
  }
  for (const [pattern, format] of DURATION_WARNING_ZH_RULES) {
    const match = pattern.exec(warning.message);
    if (match) {
      return { ...warning, message: format(match) };
    }
  }
  return warning;
}

function getShotTitle(shot: Shot, locale: Locale): string {
  if (!shot.name) {
    return shot.id;
  }
  if (typeof shot.name === "string") {
    return shot.name;
  }
  return locale === "en-US" ? shot.name.en : shot.name.zh;
}

function getProjectTitle(project: Project, locale: Locale): string {
  if (typeof project.name === "string") {
    return project.name;
  }
  return locale === "en-US" ? project.name.en : project.name.zh;
}

function toShotKeyframes(
  kfs: readonly TimelineKeyframe[],
  existingShotKeyframes?: readonly ShotKeyframe[],
): ShotKeyframe[] {
  const existingById = new Map<string, ShotKeyframe>();
  (existingShotKeyframes ?? []).forEach((orig, idx) => {
    existingById.set(`kf-${idx}-${orig.timeSec}`, orig);
  });
  return [...kfs]
    .sort((a, b) => a.timeOffsetSec - b.timeOffsetSec)
    .map((kf) => {
      const prev = existingById.get(kf.id);
      return {
        ...prev,
        timeSec: kf.timeOffsetSec,
        promptNote: `[${kf.payloadType}] ${kf.label}`,
      };
    });
}

interface StudioTimelineControllerProps {
  readonly clips: TimelineClip[];
  readonly totalDurationSec: number;
  readonly externalTimeSec: number;
  readonly seekNonce: number;
  readonly isPlaying: boolean;
  readonly selectedShotId: string | null;
  readonly warnings: CompileWarning[];
  readonly locale: Locale;
  readonly onPlayingChange: (playing: boolean) => void;
  readonly onPlayingShotChange: (shotId: string | null) => void;
  readonly onSyncTimeRef: (timeSec: number) => void;
  readonly onSelectShot: (shotId: string | null) => void;
  readonly onResizeClip: (shotId: string, nextDurationSec: number) => void;
  readonly onReorderClips: (fromIndex: number, toIndex: number) => void;
  readonly onAddKeyframe: (shotId: string, keyframe: TimelineKeyframe) => void;
  readonly onUpdateKeyframe: (
    shotId: string,
    keyframeId: string,
    patch: Partial<Omit<TimelineKeyframe, "id">>,
  ) => void;
  readonly onRemoveKeyframe: (shotId: string, keyframeId: string) => void;
}

const StudioTimelineController = memo(function StudioTimelineController({
  clips,
  totalDurationSec,
  externalTimeSec,
  seekNonce,
  isPlaying,
  selectedShotId,
  warnings,
  locale,
  onPlayingChange,
  onPlayingShotChange,
  onSyncTimeRef,
  onSelectShot,
  onResizeClip,
  onReorderClips,
  onAddKeyframe,
  onUpdateKeyframe,
  onRemoveKeyframe,
}: StudioTimelineControllerProps) {
  const [playheadSec, setPlayheadSec] = useState(externalTimeSec);
  const lastShotIdRef = useRef<string | null>(null);

  useEffect(() => {
    const clamped = Math.max(0, Math.min(externalTimeSec, totalDurationSec));
    setPlayheadSec(clamped);
    onSyncTimeRef(clamped);
  }, [externalTimeSec, onSyncTimeRef, seekNonce, totalDurationSec]);

  useEffect(() => {
    if (playheadSec > totalDurationSec) {
      setPlayheadSec(totalDurationSec);
      onSyncTimeRef(totalDurationSec);
    }
  }, [onSyncTimeRef, playheadSec, totalDurationSec]);

  useEffect(() => {
    if (!isPlaying) {
      if (lastShotIdRef.current !== null) {
        lastShotIdRef.current = null;
        onPlayingShotChange(null);
      }
      return;
    }
    if (totalDurationSec <= 0) {
      onPlayingChange(false);
      return;
    }
    const initialShot = findActiveClipAtTime(clips, playheadSec)?.clip.shotId ?? null;
    if (lastShotIdRef.current !== initialShot) {
      lastShotIdRef.current = initialShot;
      onPlayingShotChange(initialShot);
    }

    const timer = window.setInterval(() => {
      setPlayheadSec((prev) => {
        const next = Math.round((prev + 0.1) * 100) / 100;
        if (next >= totalDurationSec) {
          onSyncTimeRef(totalDurationSec);
          onPlayingChange(false);
          return totalDurationSec;
        }
        onSyncTimeRef(next);
        const nextShot = findActiveClipAtTime(clips, next)?.clip.shotId ?? null;
        if (nextShot !== lastShotIdRef.current) {
          lastShotIdRef.current = nextShot;
          onPlayingShotChange(nextShot);
        }
        return next;
      });
    }, 100);
    return () => window.clearInterval(timer);
  }, [clips, isPlaying, onPlayingChange, onPlayingShotChange, onSyncTimeRef, totalDurationSec]);

  const handleTogglePlay = useCallback(() => {
    if (totalDurationSec <= 0) {
      onPlayingChange(false);
      return;
    }
    if (!isPlaying && playheadSec >= totalDurationSec) {
      setPlayheadSec(0);
      onSyncTimeRef(0);
    }
    onPlayingChange(!isPlaying);
  }, [isPlaying, onPlayingChange, onSyncTimeRef, playheadSec, totalDurationSec]);

  const handleSeek = useCallback(
    (timeSec: number) => {
      const clamped = Math.max(0, Math.min(timeSec, totalDurationSec));
      onPlayingChange(false);
      setPlayheadSec(clamped);
      onSyncTimeRef(clamped);
    },
    [onPlayingChange, onSyncTimeRef, totalDurationSec],
  );

  return (
    <TimelinePlayer
      clips={clips}
      currentTimeSec={playheadSec}
      isPlaying={isPlaying}
      selectedShotId={selectedShotId}
      warnings={warnings}
      locale={locale}
      onSelectShot={onSelectShot}
      onSeek={handleSeek}
      onTogglePlay={handleTogglePlay}
      onResizeClip={onResizeClip}
      onReorderClips={onReorderClips}
      onAddKeyframe={onAddKeyframe}
      onUpdateKeyframe={onUpdateKeyframe}
      onRemoveKeyframe={onRemoveKeyframe}
    />
  );
});

const SHOT_POSITIONS_STORAGE_PREFIX = "zsx-shot-positions-v1:";

function readShotPositionsFromStorage(projectId: string): Record<string, CanvasPosition> {
  if (typeof window === "undefined" || !window.localStorage) {
    return {};
  }
  try {
    const raw = window.localStorage.getItem(`${SHOT_POSITIONS_STORAGE_PREFIX}${projectId}`);
    if (!raw) {
      return {};
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    const result: Record<string, CanvasPosition> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (
        typeof v === "object" &&
        v !== null &&
        typeof (v as CanvasPosition).x === "number" &&
        typeof (v as CanvasPosition).y === "number"
      ) {
        result[k] = { x: (v as CanvasPosition).x, y: (v as CanvasPosition).y };
      }
    }
    return result;
  } catch {
    return {};
  }
}

function writeShotPositionsToStorage(
  projectId: string,
  positions: Record<string, CanvasPosition>,
): void {
  if (typeof window === "undefined" || !window.localStorage) {
    return;
  }
  try {
    window.localStorage.setItem(
      `${SHOT_POSITIONS_STORAGE_PREFIX}${projectId}`,
      JSON.stringify(positions),
    );
  } catch {
    // Ignore storage quota errors
  }
}

function toCanvasBindings(
  assets: readonly SharedCanvasAsset[],
  edges: readonly CanvasEdgeRecord[],
): CanvasBindings {
  return {
    assets: assets.map((asset) => {
      // Preserve media provenance and promptText, excluding canvas-only coordinates.
      const { position: _position, ...binding } = asset;
      return { ...binding, elementIds: binding.elementIds ? [...binding.elementIds] : undefined };
    }),
    edges: edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      portType: e.portType,
    })),
  };
}

function hydrateSharedAssets(project: Project, locale: Locale): SharedCanvasAsset[] {
  if (project.canvasBindings) {
    const charsById = new Map(project.characters.map((c) => [c.id, c]));
    const scenesById = new Map(project.scenes.map((s) => [s.id, s]));
    return project.canvasBindings.assets.map((asset, idx) => {
      const linkedChar = asset.kind === "asset" && !asset.sceneSpecId
        ? charsById.get(asset.characterPackId ?? asset.id) : undefined;
      const linkedScene = asset.kind === "asset" && !asset.characterPackId
        ? scenesById.get(asset.sceneSpecId ?? asset.id) : undefined;
      const liveLabel = linkedChar
        ? locale === "en-US"
          ? linkedChar.name.en
          : linkedChar.name.zh
        : linkedScene
          ? typeof linkedScene.name === "string"
            ? linkedScene.name
            : locale === "en-US"
              ? linkedScene.name.en
              : linkedScene.name.zh
          : asset.label;
      const liveElements = linkedChar
        ? [...linkedChar.elements]
        : linkedScene
          ? [...linkedScene.elements]
          : asset.elementIds;
      return {
        ...asset,
        label: liveLabel,
        ...(liveElements ? { elementIds: liveElements } : {}),
        ...(asset.recipeId ? { recipeId: asset.recipeId } : {}),
        ...(asset.imageUri ? { imageUri: asset.imageUri } : {}),
        ...(asset.characterPackId ? { characterPackId: asset.characterPackId } : {}),
        ...(asset.sceneSpecId ? { sceneSpecId: asset.sceneSpecId } : {}),
        position: computeSwimlaneAssetPosition(idx),
      };
    });
  }
  return deriveSharedAssets(project, locale);
}

function hydrateCanvasEdges(project: Project): CanvasEdgeRecord[] {
  if (project.canvasBindings) {
    return project.canvasBindings.edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      portType: edge.portType,
      sourceHandle: "source",
      targetHandle: edge.portType,
    }));
  }
  return deriveCanvasEdges(project);
}

function deriveSharedAssets(project: Project, locale: Locale): SharedCanvasAsset[] {
  const charAssets: SharedCanvasAsset[] = project.characters.map((char, idx) => ({
    id: char.id,
    kind: "asset",
    label: locale === "en-US" ? char.name.en : char.name.zh,
    elementIds: char.elements,
    characterPackId: char.id,
    position: { x: 48, y: 60 + idx * 180 },
  }));
  const sceneAssets: SharedCanvasAsset[] = project.scenes.map((scene, idx) => ({
    id: scene.id,
    kind: "asset",
    label:
      typeof scene.name === "string"
        ? scene.name
        : locale === "en-US"
          ? scene.name.en
          : scene.name.zh,
    elementIds: scene.elements,
    sceneSpecId: scene.id,
    position: { x: 48, y: 60 + (project.characters.length + idx) * 180 },
  }));
  return [...charAssets, ...sceneAssets];
}

function deriveCanvasEdges(project: Project): CanvasEdgeRecord[] {
  const edges: CanvasEdgeRecord[] = [];
  for (const shot of project.shots) {
    for (const charId of shot.characterPackIds ?? []) {
      edges.push({
        id: `edge:${charId}->${shot.id}:subject`,
        source: charId,
        target: shot.id,
        portType: "subject",
        targetHandle: "subject",
      });
    }
    const shotElSet = new Set(shot.elements);
    for (const scene of project.scenes) {
      // A partial match (e.g. weather alone) must not add the rest of a scene to the inspector copy.
      const linked = shot.sceneSpecId
        ? scene.id === shot.sceneSpecId
        : scene.elements.length > 0 && scene.elements.every((elId) => shotElSet.has(elId));
      if (linked) {
        edges.push({
          id: `edge:${scene.id}->${shot.id}:world`,
          source: scene.id,
          target: shot.id,
          portType: "world",
          targetHandle: "world",
        });
      }
    }
  }
  return edges;
}

function isFlatNonHumanShot(shot: Shot | null | undefined): boolean {
  if (!shot) return false;
  const roleIds: string[] = [];
  for (const id of shot.elements) {
    if (id.startsWith("D1.ROLE.")) roleIds.push(id);
  }
  for (const g of shot.subjectGroups ?? []) {
    if (g.anchorId && g.anchorId.startsWith("D1.ROLE.")) roleIds.push(g.anchorId);
    for (const tid of g.traitIds ?? []) {
      if (tid.startsWith("D1.ROLE.")) roleIds.push(tid);
    }
  }
  if (roleIds.length === 0) return false;
  return !isHumanSubjectPack({ elements: roleIds });
}

function deriveStageActorsForShot(
  project: Project,
  shot: Shot | null,
  locale: Locale,
  canvasEdges: readonly CanvasEdgeRecord[] = [],
  sharedAssets: readonly SharedCanvasAsset[] = [],
): StageActor[] {
  const defaultPose = mapD1ActionToStagePose(shot?.elements ?? []);
  const flatNonHuman = isFlatNonHumanShot(shot);

  if (shot?.stageBlocking && shot.stageBlocking.length > 0) {
    return shot.stageBlocking.map((sb) => {
      const char = sb.characterPackId
        ? project.characters.find((c) => c.id === sb.characterPackId)
        : undefined;
      const vrmRef = char?.refs.find((r) => r.kind === "vrm")?.uri;
      const sourceBody = sb.bodyParams ?? char?.vrmParams;
      const rawParams = sourceBody
        ? {
            ageStage: sourceBody.ageStage,
            heightMeters: sourceBody.heightMeters,
            ...(sourceBody.shoulderRatio !== undefined
              ? { shoulderRatio: sourceBody.shoulderRatio }
              : {}),
            ...(sourceBody.bodyMassRatio !== undefined
              ? { bodyMassRatio: sourceBody.bodyMassRatio }
              : {}),
            ...(sourceBody.vrmUrl !== undefined
              ? { vrmUrl: sourceBody.vrmUrl }
              : {}),
          }
        : AGE_STAGE_PRESETS.adult;
      const nonHuman = char !== undefined ? !isHumanSubjectPack(char) : flatNonHuman;
      return {
        id: sb.actorId,
        ...(sb.characterPackId !== undefined ? { characterPackId: sb.characterPackId } : {}),
        ...(nonHuman ? { nonHuman: true } : {}),
        name: char ? (locale === "en-US" ? char.name.en : char.name.zh) : sb.actorId,
        vrmUrl: nonHuman ? "" : (sb.vrmUrl ?? sourceBody?.vrmUrl ?? vrmRef ?? ""),
        bodyParams: clampVrmBodyParams(rawParams),
        position: [sb.position[0], sb.position[1], sb.position[2]],
        rotationYDeg: sb.rotationYDeg,
        poseId: sb.poseId ?? defaultPose,
      };
    });
  }

  const assetById = new Map<string, SharedCanvasAsset>();
  for (const asset of sharedAssets) {
    assetById.set(asset.id, asset);
  }
  const edgeSubjectIds = shot
    ? canvasEdges
        .filter((e) => e.target === shot.id && e.portType === "subject")
        .map((e) => {
          const asset =
            assetById.get(e.source) ??
            project.canvasBindings?.assets.find((a) => a.id === e.source);
          return asset?.characterPackId ?? e.source;
        })
    : [];
  const combinedIds = Array.from(new Set([...(shot?.characterPackIds ?? []), ...edgeSubjectIds]));
  const hasExplicitBinding = combinedIds.length > 0;
  const matchedChars = hasExplicitBinding
    ? combinedIds
        .map((id) => project.characters.find((c) => c.id === id))
        .filter((c): c is NonNullable<typeof c> => c !== undefined)
    : [];
  const sourceChars = hasExplicitBinding ? matchedChars : project.characters;

  if (sourceChars.length === 0) {
    return [
      {
        id: "actor-default",
        ...(flatNonHuman ? { nonHuman: true } : {}),
        name: webI18n.t("studioDefaultActor", { lng: locale }),
        vrmUrl: "",
        bodyParams: clampVrmBodyParams(AGE_STAGE_PRESETS.adult),
        position: [0, 0, 0],
        rotationYDeg: 0,
        poseId: defaultPose,
      },
    ];
  }

  return sourceChars.map((char, idx) => {
    const offset = idx === 0 ? 0 : idx % 2 === 1 ? idx * 0.65 : -idx * 0.65;
    const vrmRef = char.refs.find((r) => r.kind === "vrm")?.uri;
    const rawParams = char.vrmParams
      ? {
          ageStage: char.vrmParams.ageStage,
          heightMeters: char.vrmParams.heightMeters,
          ...(char.vrmParams.shoulderRatio !== undefined
            ? { shoulderRatio: char.vrmParams.shoulderRatio }
            : {}),
          ...(char.vrmParams.bodyMassRatio !== undefined
            ? { bodyMassRatio: char.vrmParams.bodyMassRatio }
            : {}),
          ...(char.vrmParams.vrmUrl !== undefined
            ? { vrmUrl: char.vrmParams.vrmUrl }
            : {}),
        }
      : AGE_STAGE_PRESETS.adult;
    const nonHuman = !isHumanSubjectPack(char);
    return {
      id: char.id,
      characterPackId: char.id,
      ...(nonHuman ? { nonHuman: true } : {}),
      name: locale === "en-US" ? char.name.en : char.name.zh,
      vrmUrl: nonHuman ? "" : (char.vrmParams?.vrmUrl ?? vrmRef ?? ""),
      bodyParams: clampVrmBodyParams(nonHuman ? AGE_STAGE_PRESETS.adult : rawParams),
      position: [offset, 0, 0],
      rotationYDeg: 0,
      poseId: defaultPose,
    };
  });
}

function matchCameraPresetId(keyframes: readonly CameraKeyframe[]): string | undefined {
  const matched = CAMERA_PATH_PRESETS.find(
    (preset) =>
      preset.keyframes.length === keyframes.length &&
      preset.keyframes.every((kf, idx) => {
        const other = keyframes[idx];
        return (
          other !== undefined &&
          kf.timeSec === other.timeSec &&
          kf.fovDeg === other.fovDeg &&
          kf.position[0] === other.position[0] &&
          kf.position[1] === other.position[1] &&
          kf.position[2] === other.position[2] &&
          kf.target[0] === other.target[0] &&
          kf.target[1] === other.target[1] &&
          kf.target[2] === other.target[2]
        );
      }),
  );
  return matched?.id;
}

/**
 * ZhongShengXiang v0.3 Storyboard Studio integrating `@zsx/canvas`, `@zsx/stage3d`,
 * `@zsx/camera`, `@zsx/timeline`, `@zsx/compiler`, and `LocalProjectStore`.
 */
export function StudioView({
  onCommitProject,
  locale = "zh-CN",
  registry: providedRegistry,
  project: controlledProject,
  hydrationRevision = 0,
  refinementReadOnly = false,
  refinementSaveIssue,
  preservedUnknown,
  onProjectChange,
  selectedShotId: controlledSelectedShotId,
  onSelectShot,
  projectStore: providedStore,
  colorMode = "dark",
  initialStageMode = "canvas2d",
  stageMode: controlledStageMode,
  onStageModeChange,
  hideToolbar = false,
  showSemanticIds = false,
  modelVersions: controlledModelVersions,
  onModelVersionChange,
  aiRefineSettings,
  onOpenAiSettings,
  lexiconMetadata: providedLexiconMetadata,
  bundle: providedBundle,
}: StudioViewProps) {
  const { t } = useTranslation();
  // R11: fall back to starter metadata/bundle when the host does not pass current lexicon props.
  const lexiconMetadata = useMemo<LexiconMetadata>(() => {
    return providedLexiconMetadata ?? buildLexiconMetadata(STARTER_LEXICON_BUNDLE, "starter");
  }, [providedLexiconMetadata]);
  const bundle = providedBundle ?? STARTER_LEXICON_BUNDLE;
  const fallbackRegistry = useMemo(
    () => createLexiconRegistry(STARTER_LEXICON_BUNDLE),
    [],
  );
  const registry = providedRegistry ?? fallbackRegistry;
  const compiler = useMemo(() => createCompiler(registry), [registry]);
  const fallbackStore = useMemo(() => createLocalProjectStore(), []);
  const projectStore = providedStore ?? fallbackStore;

  const [internalProject, setInternalProject] = useState<Project>(() =>
    createDefaultStudioProject(),
  );
  const project = useMemo(() => identifyTimelineClips(controlledProject ?? internalProject),
    [controlledProject, internalProject]);

  const lastEmittedBindingsRef = useRef<CanvasBindings | undefined>(project.canvasBindings);

  const updateProject = useCallback(
    (updater: Project | ((prev: Project) => Project), placements: "align" | "preserve" = "align") => {
      const apply = (prev: Project) => {
        const next = typeof updater === "function" ? updater(prev) : updater;
        const updated = placements === "preserve" ? next : alignProjectTimeline(next);
        const result = onCommitProject ? updated : retireChangedSelections(prev, updated, registry);
        lastEmittedBindingsRef.current = result.canvasBindings;
        onProjectChange?.(result);
        return result;
      };
      if (controlledProject !== undefined) apply(project);
      else setInternalProject(apply);
    },
    [controlledProject, onCommitProject, onProjectChange, project, registry],
  );

  const [internalSelectedShotId, setInternalSelectedShotId] = useState<string | null>(
    () => project.shots[0]?.id ?? null,
  );
  const selectedShotId =
    controlledSelectedShotId !== undefined
      ? controlledSelectedShotId
      : internalSelectedShotId;

  const [chosenClipId, setChosenClipId] = useState<string>();
  const placements = useMemo(() => project.timeline.clips.filter(c => c.shotId === selectedShotId),
    [project.timeline.clips, selectedShotId]);
  const selectedClip = placements.find(c => c.clipId === chosenClipId) ?? placements[0];
  const selectedClipId = selectedClip?.clipId;
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [localModelVersions, setLocalModelVersions] = useState<
    Partial<Record<TargetModelId, string>>
  >({});
  const activeModelVersions = controlledModelVersions ?? localModelVersions;

  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [seekNonce, setSeekNonce] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playingShotId, setPlayingShotId] = useState<string | null>(null);
  const playheadRef = useRef(0);

  const handleSelectShot = useCallback(
    (shotId: string | null, clipId?: string) => {
      if (shotId !== null) {
        setSelectedAssetId(null);
        if (!isPlaying) {
          const clip = project.timeline.clips.find(c => c.shotId === shotId && c.clipId === (clipId ?? chosenClipId))
            ?? project.timeline.clips.find(c => c.shotId === shotId);
          setChosenClipId(clip?.clipId);
          const nextSec = (() => {
            if (clip) {
              return clip.startSec;
            }
            let cursor = 0;
            for (const s of project.shots) {
              if (s.id === shotId) {
                break;
              }
              cursor += s.durationSec;
            }
            return Math.round(cursor * 100) / 100;
          })();
          playheadRef.current = nextSec;
          setCurrentTimeSec(nextSec);
          setSeekNonce((n) => n + 1);
        }
      }
      if (controlledSelectedShotId === undefined) {
        setInternalSelectedShotId(shotId);
      }
      onSelectShot?.(shotId);
    },
    [chosenClipId, controlledSelectedShotId, isPlaying, onSelectShot, project.shots, project.timeline.clips],
  );

  const handleSelectAsset = useCallback(
    (assetId: string | null) => {
      setSelectedAssetId(assetId);
      if (assetId !== null) {
        if (controlledSelectedShotId === undefined) {
          setInternalSelectedShotId(null);
        }
        onSelectShot?.(null);
      }
    },
    [controlledSelectedShotId, onSelectShot],
  );

  const [hydratedSyncId, setHydratedSyncId] = useState<number>(0);
  const pendingSyncIdRef = useRef<number>(0);
  const [sharedAssets, setSharedAssets] = useState<SharedCanvasAsset[]>(() =>
    hydrateSharedAssets(project, locale),
  );
  const [canvasEdges, setCanvasEdges] = useState<CanvasEdgeRecord[]>(() =>
    hydrateCanvasEdges(project),
  );
  const [shotPositions, setShotPositions] = useState<Record<string, CanvasPosition>>(() =>
    readShotPositionsFromStorage(project.id),
  );

  const handleShotPositionsChange = useCallback(
    (nextPositions: Record<string, CanvasPosition>) => {
      setShotPositions(nextPositions);
      writeShotPositionsToStorage(project.id, nextPositions);
    },
    [project.id],
  );

  const syncCanvasBindingsToProject = useCallback(
    (nextAssets: readonly SharedCanvasAsset[], nextEdges: readonly CanvasEdgeRecord[]) => {
      const nextBindings = toCanvasBindings(nextAssets, nextEdges);
      updateProject((prev) => ({
        ...prev,
        canvasBindings: nextBindings,
      }), "preserve");
    },
    [updateProject],
  );

  const prevProjectIdRef = useRef(project.id);
  const prevHydrationRevisionRef = useRef(hydrationRevision);
  const prevBindingsRef = useRef<CanvasBindings | undefined>(project.canvasBindings);

  // Sync derived asset labels when locale or project metadata changes while keeping custom canvas assets.
  // Re-hydrate from persisted snapshot on project switch, explicit hydrationRevision bump (same-ID restore),
  // or external canvasBindings replacement (never overwriting local Studio edits).
  useEffect(() => {
    const projectChanged = prevProjectIdRef.current !== project.id;
    const revisionChanged = prevHydrationRevisionRef.current !== hydrationRevision;
    const externalBindingsChanged =
      project.canvasBindings !== prevBindingsRef.current &&
      project.canvasBindings !== lastEmittedBindingsRef.current;

    prevProjectIdRef.current = project.id;
    prevHydrationRevisionRef.current = hydrationRevision;
    prevBindingsRef.current = project.canvasBindings;

    if (projectChanged || revisionChanged || externalBindingsChanged) {
      const nextSyncId = pendingSyncIdRef.current + 1;
      pendingSyncIdRef.current = nextSyncId;
      setHydratedSyncId(nextSyncId);
      setShotPositions(readShotPositionsFromStorage(project.id));
      setSharedAssets(hydrateSharedAssets(project, locale));
      setCanvasEdges(hydrateCanvasEdges(project));
      return;
    }
    setSharedAssets((prev) => {
      const nextDerived = deriveSharedAssets(project, locale);
      const existingCharRefs = new Set(
        prev.map((a) => a.characterPackId).filter((id): id is string => Boolean(id)),
      );
      const existingSceneRefs = new Set(
        prev.map((a) => a.sceneSpecId).filter((id): id is string => Boolean(id)),
      );
      const prevById = new Map(prev.map((a) => [a.id, a]));
      const candidates = nextDerived
        .filter((asset) => {
          const existing = prevById.get(asset.id);
          if (existing) {
            // A canvas image can share an ID with a pack without representing that pack.
            return existing.kind === "asset" && existing.characterPackId === asset.characterPackId &&
              existing.sceneSpecId === asset.sceneSpecId;
          }
          if (asset.characterPackId && existingCharRefs.has(asset.characterPackId)) {
            return false;
          }
          if (asset.sceneSpecId && existingSceneRefs.has(asset.sceneSpecId)) {
            return false;
          }
          return true;
        });
      // If deleting an image frees an ID claimed by both a character and a scene,
      // neither can own that canvas node without an explicit binding.
      const candidateCounts = new Map<string, number>();
      for (const { id } of candidates) {
        candidateCounts.set(id, (candidateCounts.get(id) ?? 0) + 1);
      }
      const syncedDerived = candidates
        .filter((asset) => candidateCounts.get(asset.id) === 1)
        .map((asset) => ({
          ...asset,
          position: prevById.get(asset.id)?.position ?? asset.position,
        }));
      const derivedIds = new Set(syncedDerived.map((a) => a.id));
      const customAssets = prev.filter((asset) => !derivedIds.has(asset.id));
      return [...syncedDerived, ...customAssets];
    });
  }, [
    hydrationRevision,
    locale,
    project,
    project.id,
    project.canvasBindings,
    project.characters,
    project.scenes,
  ]);

  // Keep edges clean when shots are added/removed externally (while preserving shot -> shot continuity edges).
  // Guard on hydratedSyncId === pendingSyncIdRef.current so async hydration never prunes new edges with stale assets.
  useEffect(() => {
    if (hydratedSyncId !== pendingSyncIdRef.current) {
      return;
    }
    setCanvasEdges((prev) => {
      const shotIds = new Set(project.shots.map((s) => s.id));
      const assetIds = new Set(sharedAssets.map((a) => a.id));
      const validPrev = prev.filter(
        (e) => shotIds.has(e.target) && (assetIds.has(e.source) || shotIds.has(e.source)),
      );
      if (validPrev.length === prev.length) {
        return prev;
      }
      return validPrev;
    });
  }, [hydratedSyncId, project.id, project.shots, sharedAssets]);

  const [internalStageMode, setInternalStageMode] = useState<StudioStageMode>(
    controlledStageMode ?? initialStageMode,
  );
  const stageMode = controlledStageMode ?? internalStageMode;
  const [hasMountedCanvas2D, setHasMountedCanvas2D] = useState(
    () => (controlledStageMode ?? initialStageMode) !== "stage3d",
  );
  const [hasMountedStage3D, setHasMountedStage3D] = useState(
    () => (controlledStageMode ?? initialStageMode) !== "canvas2d",
  );
  useEffect(() => {
    if (stageMode !== "stage3d" && !hasMountedCanvas2D) {
      setHasMountedCanvas2D(true);
    }
    if (stageMode !== "canvas2d" && !hasMountedStage3D) {
      setHasMountedStage3D(true);
    }
  }, [hasMountedCanvas2D, hasMountedStage3D, stageMode]);
  const setStageMode = useCallback(
    (next: StudioStageMode) => {
      if (controlledStageMode === undefined) {
        setInternalStageMode(next);
      }
      onStageModeChange?.(next);
    },
    [controlledStageMode, onStageModeChange],
  );
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [paletteTab, setPaletteTab] = useState<"project" | "camera" | "search">("project");
  const [elementSearch, setElementSearch] = useState("");
  const [assetElSearch, setAssetElSearch] = useState("");
  const [dropAlert, setDropAlert] = useState<CanvasGuardrailAlert | null>(null);
  const [durationWarnings, setDurationWarnings] = useState<CompileWarning[]>([]);
  const [saveToast, setSaveToast] = useState<string | null>(null);
  const [persistMemoryOnly, setPersistMemoryOnly] = useState(false);
  const [cameraSyncToast, setCameraSyncToast] = useState<string | null>(null);
  const [focusedShotId, setFocusedShotId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [pendingReorderIds, setPendingReorderIds] = useState<string[] | null>(null);
  const [previousShotOrder, setPreviousShotOrder] = useState<Shot[] | null>(null);
  const imageUploadInputRef = useRef<HTMLInputElement | null>(null);
  const frameUploadInputRef = useRef<HTMLInputElement | null>(null);
  const pendingUploadTargetRef = useRef<
    | {
        readonly mode: "bind_slot";
        readonly shotId: string;
        readonly portType: "first_frame" | "last_frame" | "ref_image";
      }
    | { readonly mode: "add_canvas_image" }
    | null
  >(null);

  useEffect(() => {
    if (!saveToast) {
      return;
    }
    const timer = window.setTimeout(() => setSaveToast(null), 2400);
    return () => window.clearTimeout(timer);
  }, [saveToast]);

  useEffect(() => {
    if (!cameraSyncToast) {
      return;
    }
    const timer = window.setTimeout(() => setCameraSyncToast(null), 2800);
    return () => window.clearTimeout(timer);
  }, [cameraSyncToast]);

  const selectedShot = useMemo(
    () => project.shots.find((s) => s.id === selectedShotId) ?? null,
    [project.shots, selectedShotId],
  );

  const getDurationOptions = useCallback(
    (
      shot: Shot,
      model: TargetModelId,
      source = project,
      assets: readonly SharedCanvasAsset[] = sharedAssets,
      edges: readonly CanvasEdgeRecord[] = canvasEdges,
    ) => {
      const bindings = resolveShotCompileBindings(shot, assets, edges, {
        project: source,
        registry,
        locale,
      });
      return {
        modelVersion: shot.modelVersion ?? activeModelVersions[model],
        inputMode: bindings.effectiveInputMode,
        hasReferenceAssets: bindings.hasReferenceAssets,
      };
    },
    [activeModelVersions, canvasEdges, locale, project, registry, sharedAssets],
  );

  const handleTimelineSyncTime = useCallback(
    (nextSec: number) => {
      playheadRef.current = nextSec;
      if (stageMode !== "canvas2d") {
        setCurrentTimeSec(nextSec);
      }
    },
    [stageMode],
  );

  const handleTimelinePlayingChange = useCallback((nextPlaying: boolean) => {
    setIsPlaying(nextPlaying);
    if (!nextPlaying) {
      setCurrentTimeSec(playheadRef.current);
      setPlayingShotId(null);
    }
  }, []);

  const paletteElements = useMemo(() => {
    const query = elementSearch.trim().toLowerCase();
    const matchesSearch = (el: NonNullable<ReturnType<typeof registry.getElement>>) => {
      if (!query) {
        return true;
      }
      const haystack = [
        el.id,
        el.name.zh,
        el.name.en,
        ...(el.alias_ids ?? []),
        ...el.path,
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    };

    if (paletteTab === "project") {
      const seen = new Set<string>();
      const out: NonNullable<ReturnType<typeof registry.getElement>>[] = [];
      const pushId = (id: string) => {
        if (seen.has(id)) {
          return;
        }
        seen.add(id);
        const found = registry.getElement(id);
        if (found && matchesSearch(found)) {
          out.push(found);
        }
      };
      for (const ch of project.characters) {
        for (const id of ch.elements) pushId(id);
      }
      for (const sc of project.scenes) {
        for (const id of sc.elements) pushId(id);
      }
      for (const sh of project.shots) {
        for (const id of sh.elements) pushId(id);
      }
      return out;
    }

    if (paletteTab === "camera") {
      const pool = registry.searchElements(query ? { text: query } : {});
      return pool
        .filter((el) => CAMERA_POOL_PREFIXES.some((prefix) => el.id.startsWith(prefix)))
        .slice(0, 36);
    }

    if (!query) {
      return [];
    }
    return registry.searchElements({ text: elementSearch.trim() }).slice(0, 40);
  }, [elementSearch, paletteTab, project.characters, project.scenes, project.shots, registry]);

  const dropVerdictByElement = useMemo(() => {
    const map = new Map<string, DropElementValidationResult>();
    if (!selectedShot) {
      return map;
    }
    for (const el of paletteElements) {
      map.set(el.id, validateDropElementOnShot(el.id, selectedShot, registry, project));
    }
    return map;
  }, [paletteElements, project, registry, selectedShot]);

  const resolvedBindings = useMemo(
    () =>
      selectedShot
        ? resolveShotCompileBindings(selectedShot, sharedAssets, canvasEdges, {
            project,
            registry,
            locale,
          })
        : null,
    [
      canvasEdges,
      locale,
      project,
      registry,
      selectedShot,
      sharedAssets,
    ],
  );

  const selectedShotEffectiveSpecs = useMemo(
    () => (selectedShot ? resolveEffectiveShotSpecs(project, selectedShot, selectedClip?.durationSec) : null),
    [project, selectedClip, selectedShot],
  );

  const sharedCanvasAssetsForCompiler = useMemo(
    () => toCanvasBindings(sharedAssets, []).assets,
    [sharedAssets],
  );

  const effectiveModelVersions = useMemo<Record<string, string>>(() => {
    const merged: Record<string, string> = {};
    for (const [modelId, versions] of Object.entries(MODEL_VERSIONS_BY_MODEL)) {
      const first = versions[0];
      if (first) {
        merged[modelId] = first;
      }
    }
    for (const [modelId, ver] of Object.entries(activeModelVersions)) {
      if (ver) {
        merged[modelId] = ver;
      }
    }
    return merged;
  }, [activeModelVersions]);

  const compileStudioShot = useCallback(
    (shot: Shot, source = project, bindings?: CanvasBindings, modelVersions = effectiveModelVersions) => compileShotWithSpatial(compiler, source, shot, registry, {
      clipId: selectedShotId === shot.id ? selectedClipId : undefined,
      sharedCanvasAssets: bindings?.assets ?? sharedCanvasAssetsForCompiler,
      canvasEdges: bindings?.edges ?? canvasEdges,
      modelVersions,
      language: locale === "zh-CN" ? "zh" : "en",
    }),
    [canvasEdges, compiler, effectiveModelVersions, locale, project, registry, selectedClipId, selectedShotId, sharedCanvasAssetsForCompiler],
  );
  const compiledLexiconRef = useMemo(
    () => resolveCompiledLexiconRef(project, { compiledMetadata: lexiconMetadata, bundle }),
    [project, lexiconMetadata, bundle],
  );
  const deliverySequence = useMemo(() => compileDeliverySequence(project, registry, {
    language: locale === "zh-CN" ? "zh" : "en", modelVersions: effectiveModelVersions,
  }), [effectiveModelVersions, locale, project, registry]);
  const spatialCompileResult = useMemo(
    () => selectedShot ? compileStudioShot(selectedShot) : null,
    [compileStudioShot, selectedShot],
  );
  const rawCompileResult = spatialCompileResult?.result ?? null;
  // A retired source can route to a model whose direct preference was never sent.
  const useRoutedModel = rawCompileResult && isViduRunwayOrLuma(rawCompileResult.model);
  const selectedShotModel = rawCompileResult?.model ?? (selectedShot ? resolveTargetModel(selectedShot) : "kling");
  const selectedShotVersion = rawCompileResult?.modelVersion;
  const recipeSlots = [...new Set((spatialCompileResult?.built.compileInput.recipeIds ?? [])
    .flatMap(id => RECIPE_INPUT_SLOTS[id] ?? []))];

  const effectiveTiming = spatialCompileResult?.built.specs.duration_and_fps;
  const fastTiming = effectiveTiming?.speed_mode === "fast" ? effectiveTiming : undefined;
  // Show inherited timing in both drawers without creating a shot override.
  const fastDirectorShot = selectedShot && fastTiming
    ? { ...selectedShot, specs: { ...selectedShot.specs, duration_and_fps: fastTiming } }
    : null;

  // Intermediate targets can render a rounded duration. Check the effective request
  // only on edits that would write that duration back, including after a reload.
  const hasBlockedPixVerseFastRequest = useCallback((change?: {
    shot: Shot;
    source: Project;
    bindings: CanvasBindings;
  }) => {
    const shot = change?.shot ?? selectedShot;
    if (!shot) return false;
    const timing = change ? resolveEffectiveShotSpecs(change.source, shot).specs.duration_and_fps : effectiveTiming;
    if (timing?.speed_mode !== "fast") return false;
    const result = !change && rawCompileResult?.model === "pixverse"
      ? rawCompileResult
      : compileStudioShot({ ...shot, targetModel: "pixverse" }, change?.source, change?.bindings).result;
    return result.blocked.some((issue) => issue.ruleId === "PIXVERSE_FAST_MODE_INVALID");
  }, [compileStudioShot, effectiveTiming, rawCompileResult, selectedShot]);

  const { shotReadinessById, shotThumbnailsById, timelineClips } = useMemo(() => {
    const clips: TimelineClip[] = [];
    const readinessMap: Record<string, ShotReadinessStatus> = {};
    const thumbMap: Record<string, ShotThumbnailInfo> = {};
    for (const shot of project.shots) {
      const { result: compiled, built } = compileShotWithSpatial(compiler, project, shot, registry, {
        clipId: shot.id === selectedShotId ? selectedClipId : undefined,
        sharedCanvasAssets: sharedCanvasAssetsForCompiler,
        canvasEdges,
        modelVersions: effectiveModelVersions,
        language: locale === "zh-CN" ? "zh" : "en",
      });

      const bindings = resolveShotCompileBindings(shot, sharedAssets, canvasEdges, {
        project, built,
        registry,
        locale,
      });
      if (bindings.firstFrameThumbnailUri || bindings.lastFrameThumbnailUri) {
        thumbMap[shot.id] = {
          ...(bindings.firstFrameThumbnailUri !== undefined
            ? { firstFrameUri: bindings.firstFrameThumbnailUri }
            : {}),
          ...(bindings.lastFrameThumbnailUri !== undefined
            ? { lastFrameUri: bindings.lastFrameThumbnailUri }
            : {}),
          ...(bindings.firstFrameIsSchematic ? { isSchematic: true } : {}),
        };
      }
      const mode = bindings.effectiveInputMode;
      const missingFirstFrame =
        (mode === "i2v" || mode === "flf2v" || mode === "i2i") &&
        !bindings.references.some((r) => r.role === "first_frame") &&
        !shot.controlPack?.firstFrameUri;
      const missingLastFrame =
        mode === "flf2v" &&
        !bindings.references.some((r) => r.role === "last_frame") &&
        !shot.controlPack?.lastFrameUri;
      const missingFrame = missingFirstFrame || missingLastFrame;

      // Reuse the route and bindings already compiled for this shot, including lifecycle fallback.
      const requested = resolveTargetModel(shot);
      const routed = compiled.model === "wan" || usesCompiledDuration(compiled.model) || isPixVerseOrPika(requested);
      const model = routed ? compiled.model : requested;
      const options = model === "wan" ? wanDurationOptions(shot, built) : {
        modelVersion: built.modelVersion ?? activeModelVersions[model],
        fallbackModelVersion: routed ? registry.getModelProfile(model)?.versions.find((version) => version.isDefault)?.version : undefined,
        inputMode: bindings.effectiveInputMode,
        // Only the reference_image role in the actual Veo request locks its duration.
        hasReferenceAssets: model === "veo"
          ? built.references.some((ref) => ref.role === "reference_image")
          : bindings.hasReferenceAssets,
      };
      const rule = getDurationRuleForModel(model, options);
      clips.push({
        shotId: shot.id,
        title: getShotTitle(shot, locale),
        targetModel: model,
        durationSec: shot.id === selectedShotId && placements.length > 1 && selectedClip && !isPixVerseOrPika(model)
          ? selectedClip.durationSec : shot.durationSec,
        ...(rule.kind === "discrete"
          ? { allowedDurations: [...rule.allowedDurations] }
          : { minDurationSec: rule.minDurationSec, maxDurationSec: rule.maxDurationSec }),
        ...options,
        keyframes: shot.keyframes.map(toTimelineKeyframe),
      });

      if (compiled.blocked.length > 0) {
        readinessMap[shot.id] = "blocked";
      } else if (missingFrame) {
        readinessMap[shot.id] = "missing_frame";
      } else if (productionFailure(compiled)) {
        readinessMap[shot.id] = "blocked";
      } else if (compiled.warnings.length > 0) {
        readinessMap[shot.id] = "warnings";
      } else {
        readinessMap[shot.id] = "ready";
      }
    }
    return { shotReadinessById: readinessMap, shotThumbnailsById: thumbMap, timelineClips: clips };
  }, [
    activeModelVersions,
    canvasEdges,
    compiler,
    effectiveModelVersions,
    locale,
    project,
    registry,
    sharedAssets,
    placements.length,
    selectedClip,
    selectedClipId,
    selectedShotId,
    sharedCanvasAssetsForCompiler,
  ]);

  const totalDurationSec = useMemo(() => getTotalDurationSec(timelineClips), [timelineClips]);

  const localizedDurationWarnings = useMemo(
    () => durationWarnings.map((w) => localizeDurationWarning(w, locale)),
    [durationWarnings, locale],
  );

  const effectiveCompileResult = useMemo<CompileResult | null>(() => {
    if (!rawCompileResult) {
      return null;
    }
    if (localizedDurationWarnings.length === 0) {
      return rawCompileResult;
    }
    const mergedWarnings = [...rawCompileResult.warnings];
    for (const w of localizedDurationWarnings) {
      if (!mergedWarnings.some((existing) => existing.code === w.code && existing.message === w.message)) {
        mergedWarnings.push(w);
      }
    }
    return {
      ...rawCompileResult,
      warnings: mergedWarnings,
    };
  }, [localizedDurationWarnings, rawCompileResult]);

  const activeRecipes = useMemo(() => {
    if (!resolvedBindings || resolvedBindings.mergedRecipeIds.length === 0) {
      return [];
    }
    return resolvedBindings.mergedRecipeIds
      .map((id) => registry.getRecipe(id))
      .filter((recipe): recipe is NonNullable<typeof recipe> => Boolean(recipe));
  }, [registry, resolvedBindings]);

  const recipes = useMemo(() => registry.listRecipes(), [registry]);

  const updateSelectedShot = useCallback(
    (updater: (shot: Shot) => Shot, placements: "align" | "preserve" = "align") => {
      if (!selectedShotId) {
        return;
      }
      updateProject((prev) => ({
        ...prev,
        shots: prev.shots.map((shot) => (shot.id === selectedShotId && !shot.finalized ? updater(shot) : shot)),
      }), placements);
    },
    [selectedShotId, updateProject],
  );

  const handleAddElementToSelectedShot = useCallback(
    (elementId: string) => {
      if (!selectedShot) {
        return;
      }
      const verdict = validateDropElementOnShot(elementId, selectedShot, registry, project);
      if (!verdict.allowed) {
        setDropAlert({
          ruleId: verdict.ruleId ?? "GUARDRAIL_BLOCKED",
          message: verdict.reason ?? t("blockedByGuardrail"),
        });
        return;
      }
      setDropAlert(null);
      if (selectedShot.elements.includes(elementId as ElementId)) {
        return;
      }
      updateSelectedShot((shot) => ({
        ...shot,
        elements: [...shot.elements, elementId as ElementId],
      }));
    },
    [project, registry, selectedShot, updateSelectedShot],
  );

  const syncShotDurationsForBindings = useCallback(
    (
      nextAssets: readonly SharedCanvasAsset[],
      nextEdges: readonly CanvasEdgeRecord[],
      { repairedImageId, deletedAsset }: { repairedImageId?: string; deletedAsset?: SharedCanvasAsset } = {},
    ) => {
      const nextSelectedWarnings: CompileWarning[] = [];
      const nextBindings = toCanvasBindings(nextAssets, nextEdges);
      const changedEdges: CanvasEdgeRecord[] = [];
      const previous = new Map(canvasEdges.map((edge) => [edge.id, edge]));
      for (const edge of nextEdges) {
        const old = previous.get(edge.id);
        if (edge.source === repairedImageId && edge.portType === "ref_image") changedEdges.push(edge);
        if (old?.source !== edge.source || old.target !== edge.target || old.portType !== edge.portType) {
          changedEdges.push(edge);
          if (old) changedEdges.push(old);
        }
        previous.delete(edge.id);
      }
      for (const removed of previous.values()) changedEdges.push(removed);
      const changedTargets = new Set(changedEdges.map((edge) => edge.target));
      updateProject((current) => {
        // In controlled Studio, two consecutive writes would both start from the old project.
        const prev = { ...current };
        // Only an explicit pack of the same kind and ID owns its project record.
        if (deletedAsset?.kind === "asset") {
          const { id, characterPackId, sceneSpecId } = deletedAsset;
          if (characterPackId === id && !sceneSpecId) {
            prev.characters = current.characters.filter((c) => c.id !== id);
            prev.shots = current.shots.map((shot) => shot.characterPackIds?.includes(id)
              ? { ...shot, characterPackIds: shot.characterPackIds.filter((packId) => packId !== id) }
              : shot);
          } else if (sceneSpecId === id && !characterPackId) {
            prev.scenes = current.scenes.filter((s) => s.id !== id);
            prev.shots = current.shots.map((shot) => {
              if (shot.sceneSpecId !== id) return shot;
              const { sceneSpecId: _removed, ...rest } = shot;
              return rest;
            });
          }
        }
        const charIdSet = new Set(prev.characters.map((c) => c.id));
        const sceneIdSet = new Set(prev.scenes.map((s) => s.id));
        let clips = prev.timeline.clips;
        const nextShots = clearRemovedFrameBindings(prev.shots, canvasEdges, nextEdges).map((shot) => {
          if (!changedTargets.has(shot.id) || shot.finalized) return shot;
          const clip = timelineClips.find((item) => item.shotId === shot.id);
          const model = clip?.targetModel ?? resolveTargetModel(shot);
          if (repairedImageId && model !== "veo") return shot;
          // Changing an image port must not clear unrelated direct character or scene bindings.
          const syncedShotBase = { ...shot };
          if (changedEdges.some((e) => e.target === shot.id && e.portType === "subject")) {
            syncedShotBase.characterPackIds = nextEdges
              .filter((e) => e.target === shot.id && e.portType === "subject" && charIdSet.has(e.source))
              .map((e) => e.source);
          }
          if (changedEdges.some((e) => e.target === shot.id && e.portType === "world")) {
            const linkedSceneEdge = nextEdges.find(
              (e) => e.target === shot.id && e.portType === "world" && sceneIdSet.has(e.source),
            );
            if (linkedSceneEdge) syncedShotBase.sceneSpecId = linkedSceneEdge.source;
            else delete syncedShotBase.sceneSpecId;
          }

          if (model === "wan" || isPixVerseOrPika(model) || isViduRunwayOrLuma(model)) return syncedShotBase;
          if (model === "veo") {
            // Only a new lock can change timing. Removing it leaves 8s a legal choice.
            if (clip?.hasReferenceAssets) return syncedShotBase;
            const { built, result } = compileStudioShot(syncedShotBase, prev, nextBindings);
            if (!built.references.some((ref) => ref.role === "reference_image")) return syncedShotBase;
            const duration = readCompiledDuration(result);
            if (duration === undefined || (duration === shot.durationSec && duration === built.specs.duration_and_fps?.duration_sec) ||
                hasBlockedPixVerseFastRequest({ shot: syncedShotBase, source: prev, bindings: nextBindings })) {
              return syncedShotBase;
            }
            if (shot.id === selectedShotId) {
              nextSelectedWarnings.push(...result.warnings.filter((warning) => warning.code === "R8_DURATION_CLAMPED"));
            }
            clips = followShotDuration({ ...prev, timeline: { ...prev.timeline, clips } }, shot, duration);
            return withShotDuration(syncedShotBase, duration, true);
          }
          const options = clip && hasVersionedDurationRule(model)
            ? clip
            : getDurationOptions(shot, model, prev, nextAssets, nextEdges);
          const clamped = clampClipDuration(shot.durationSec, model, options);
          // A shared edge can affect unselected shots with different inherited timing.
          if (clamped.durationSec !== shot.durationSec && hasBlockedPixVerseFastRequest({
            shot: syncedShotBase, source: prev, bindings: nextBindings,
          })) return syncedShotBase;
          if (shot.id === selectedShotId) {
            nextSelectedWarnings.push(...clamped.warnings);
          }

          return clamped.durationSec === shot.durationSec
            ? syncedShotBase
            : withShotDuration(syncedShotBase, clamped.durationSec, usesCompiledDuration(model));
        });
        return {
          ...prev,
          shots: nextShots,
          timeline: { ...prev.timeline, clips },
          canvasBindings: nextBindings,
        };
      }, "preserve");
      if (nextSelectedWarnings.length > 0) {
        setDurationWarnings(nextSelectedWarnings);
      } else {
        setDurationWarnings([]);
      }
    },
    [canvasEdges, compileStudioShot, getDurationOptions, hasBlockedPixVerseFastRequest, selectedShotId, timelineClips, updateProject],
  );

  const frozenBindings = useMemo(() => {
    const shots = new Set<string>();
    const assets = new Set<string>();
    for (const shot of project.shots) {
      if (!shot.finalized) continue;
      shots.add(shot.id);
      for (const id of shot.characterPackIds ?? []) assets.add(id);
      if (shot.sceneSpecId) assets.add(shot.sceneSpecId);
    }
    for (const edge of canvasEdges) if (shots.has(edge.target)) assets.add(edge.source);
    return { shots, assets };
  }, [project.shots, canvasEdges]);
  const reportFrozenBinding = useCallback(() => {
    setDropAlert({ ruleId: "SHOT_FINALIZED", message: locale === "en-US"
      ? "A finalized shot uses this binding. Derive an editable draft first."
      : "已定版镜头使用了此绑定，请先派生可编辑草稿。" });
  }, [locale]);
  const handleSharedAssetsChange = useCallback(
    (nextAssets: SharedCanvasAsset[]) => {
      if (sharedAssets.some(asset => frozenBindings.assets.has(asset.id) && !nextAssets.some(next => next.id === asset.id))) {
        reportFrozenBinding();
        return;
      }
      setSharedAssets(nextAssets);
      syncCanvasBindingsToProject(nextAssets, canvasEdges);
    },
    [canvasEdges, frozenBindings, reportFrozenBinding, sharedAssets, syncCanvasBindingsToProject],
  );

  const handleCanvasEdgesChange = useCallback(
    (nextEdges: CanvasEdgeRecord[]) => {
      if (frozenBindings.shots.size) {
        const locked = (edges: CanvasEdgeRecord[]) => edges.filter(edge => frozenBindings.shots.has(edge.target));
        const current = locked(canvasEdges);
        const next = locked(nextEdges);
        if (current.length !== next.length || current.some((edge, i) => edge.source !== next[i]?.source ||
            edge.target !== next[i]?.target || edge.portType !== next[i]?.portType)) {
          reportFrozenBinding();
          return;
        }
      }
      setCanvasEdges(nextEdges);
      syncShotDurationsForBindings(sharedAssets, nextEdges);
    },
    [canvasEdges, frozenBindings, reportFrozenBinding, sharedAssets, syncShotDurationsForBindings],
  );

  const commitBoundImageToShot = useCallback(
    (
      shotId: string,
      portType: "first_frame" | "last_frame" | "ref_image",
      imageUri: string,
      label?: string,
    ) => {
      if (frozenBindings.shots.has(shotId)) return reportFrozenBinding();
      if (!isUsableImageUri(imageUri)) {
        return;
      }
      const nextIndex = sharedAssets.filter((asset) => asset.kind === "image").length + 1;
      const prefix = portType === "ref_image" ? "ref-img" : portType;
      const assetId = `${prefix}-${nextIndex}-${Date.now().toString(36)}`;
      const resolvedLabel =
        label?.trim() ||
        (portType === "first_frame"
          ? `${t("studioFirstFrameLabel")} #${nextIndex}`
          : portType === "last_frame"
            ? `${t("studioLastFrameLabel")} #${nextIndex}`
            : t("studioRefImageLabel", { index: nextIndex }));
      const newAsset: SharedCanvasAsset = {
        id: assetId,
        kind: "image",
        label: resolvedLabel,
        imageUri,
        position: computeSwimlaneAssetPosition(sharedAssets.length),
      };
      const newEdge: CanvasEdgeRecord = {
        id: `edge:${assetId}->${shotId}:${portType}`,
        source: assetId,
        target: shotId,
        portType,
        sourceHandle: "source",
        targetHandle: portType,
      };
      const nextAssets = [...sharedAssets, newAsset];
      const nextEdges = applyCanvasEdgeWithCardinality(canvasEdges, newEdge);
      setSharedAssets(nextAssets);
      setCanvasEdges(nextEdges);
      syncShotDurationsForBindings(nextAssets, nextEdges);
    },
    [canvasEdges, frozenBindings, reportFrozenBinding, sharedAssets, syncShotDurationsForBindings, t],
  );

  const handleQuickLinkReferenceImage = useCallback(() => {
    if (!selectedShot) {
      return;
    }
    pendingUploadTargetRef.current = {
      mode: "bind_slot",
      shotId: selectedShot.id,
      portType: "ref_image",
    };
    frameUploadInputRef.current?.click();
  }, [selectedShot]);

  const handleBindFrameSlot = useCallback(
    (
      portType: "first_frame" | "last_frame" | "ref_image",
      label?: string,
      imageUri?: string,
    ) => {
      if (!selectedShot) {
        return;
      }
      if (imageUri && isUsableImageUri(imageUri)) {
        commitBoundImageToShot(selectedShot.id, portType, imageUri, label);
        return;
      }
      pendingUploadTargetRef.current = {
        mode: "bind_slot",
        shotId: selectedShot.id,
        portType,
      };
      frameUploadInputRef.current?.click();
    },
    [commitBoundImageToShot, selectedShot],
  );

  const handleFrameFileSelected = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      const target = pendingUploadTargetRef.current;
      pendingUploadTargetRef.current = null;
      if (!file || !target) {
        return;
      }
      if (!validateRefImageFile(file).ok) {
        setDropAlert({
          ruleId: "INVALID_IMAGE_FILE",
          message: t("studioFrameUploadInvalidError"),
        });
        return;
      }
      if (typeof FileReader === "undefined") {
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result !== "string" || !isUsableImageUri(reader.result)) {
          setDropAlert({
            ruleId: "INVALID_IMAGE_FILE",
            message: t("studioFrameUploadInvalidError"),
          });
          return;
        }
        const dataUrl = reader.result;
        void verifyDecodableImageFile(file, dataUrl).then((decodable) => {
          if (!decodable) {
            setDropAlert({
              ruleId: "INVALID_IMAGE_FILE",
              message: t("studioFrameUploadInvalidError"),
            });
            return;
          }
          setDropAlert(null);
          const cleanFileName = file.name.replace(/\.[^.]+$/, "").trim();
          if (target.mode === "bind_slot") {
            commitBoundImageToShot(
              target.shotId,
              target.portType,
              dataUrl,
              cleanFileName || undefined,
            );
            return;
          }
          const nextIndex = sharedAssets.filter((asset) => asset.kind === "image").length + 1;
          const assetId = `img-${nextIndex}-${Date.now().toString(36)}`;
          const newAsset: SharedCanvasAsset = {
            id: assetId,
            kind: "image",
            label: cleanFileName || t("studioRefImageLabel", { index: nextIndex }),
            imageUri: dataUrl,
            position: computeSwimlaneAssetPosition(sharedAssets.length),
          };
          const nextAssets = [...sharedAssets, newAsset];
          setSharedAssets(nextAssets);
          syncCanvasBindingsToProject(nextAssets, canvasEdges);
          handleSelectAsset(assetId);
        });
      };
      reader.readAsDataURL(file);
    },
    [
      canvasEdges,
      commitBoundImageToShot,
      handleSelectAsset,
      sharedAssets,
      syncCanvasBindingsToProject,
      t,
    ],
  );

  const handleCanvasAddSharedAsset = useCallback(
    (kind: "asset" | "image") => {
      if (kind === "image") {
        pendingUploadTargetRef.current = { mode: "add_canvas_image" };
        frameUploadInputRef.current?.click();
        return;
      }
      const existingCharIds = new Set(project.characters.map((c) => c.id));
      let idx = project.characters.length + 1;
      while (existingCharIds.has(`char-pack-${idx}`)) {
        idx += 1;
      }
      const newCharId = `char-pack-${idx}`;
      const newChar: CharacterPack = {
        id: newCharId,
        name: {
          zh: `角色资产包 ${idx}`,
          en: `Character Pack ${idx}`,
        },
        elements: [],
        refs: [],
        vrmParams: {
          ageStage: AGE_STAGE_PRESETS.adult.ageStage,
          heightMeters: AGE_STAGE_PRESETS.adult.heightMeters,
          shoulderRatio: AGE_STAGE_PRESETS.adult.shoulderRatio,
          bodyMassRatio: AGE_STAGE_PRESETS.adult.bodyMassRatio,
        },
      };
      const newCanvasAsset: SharedCanvasAsset = {
        id: newCharId,
        kind: "asset",
        label: locale === "en-US" ? newChar.name.en : newChar.name.zh,
        elementIds: [],
        characterPackId: newCharId,
        position: computeSwimlaneAssetPosition(sharedAssets.length),
      };
      const nextAssets = [...sharedAssets, newCanvasAsset];
      const nextBindings = toCanvasBindings(nextAssets, canvasEdges);
      setSharedAssets(nextAssets);
      updateProject((prev) => ({
        ...prev,
        characters: [...prev.characters, newChar],
        canvasBindings: nextBindings,
      }));
      handleSelectAsset(newCharId);
    },
    [
      canvasEdges,
      handleSelectAsset,
      locale,
      project.characters,
      sharedAssets,
      updateProject,
    ],
  );

  const handleAddNarrativeScene = useCallback(() => {
    const existing = project.narrativeScenes ?? [];
    const existingIds = new Set(existing.map((s) => s.id));
    let idx = existing.length + 1;
    while (existingIds.has(`narrative-scene-${idx}`)) {
      idx += 1;
    }
    const newGroup: NarrativeSceneGroup = {
      id: `narrative-scene-${idx}`,
      name: {
        zh: `第 ${idx} 场`,
        en: `Scene ${idx}`,
      },
      order: existing.length,
    };
    updateProject((prev) => ({
      ...prev,
      narrativeScenes: [...(prev.narrativeScenes ?? []), newGroup],
    }));
  }, [project.narrativeScenes, updateProject]);

  const handleChangeShotNarrativeScene = useCallback(
    (shotId: string, nextSceneId: string | undefined) => {
      updateProject((prev) => {
        const nextShots = prev.shots.map((shot) => {
          if (shot.id !== shotId) {
            return shot;
          }
          if (!nextSceneId) {
            const { narrativeSceneId: _omitted, ...rest } = shot;
            return rest;
          }
          return { ...shot, narrativeSceneId: nextSceneId };
        });
        const grouped = computeGroupedShotLayout(nextShots, prev.narrativeScenes, { locale });
        handleShotPositionsChange(grouped.shotPositions);
        return {
          ...prev,
          shots: nextShots,
        };
      });
    },
    [handleShotPositionsChange, locale, updateProject],
  );

  const pendingReorderDiff = useMemo(() => {
    if (!pendingReorderIds) {
      return null;
    }
    return computeShotOrderDiff(project.shots, pendingReorderIds);
  }, [pendingReorderIds, project.shots]);

  const handleRequestApplyCanvasOrder = useCallback((orderedShotIds: string[]) => {
    setPendingReorderIds(orderedShotIds);
  }, []);

  const handleConfirmApplyCanvasOrder = useCallback(() => {
    if (!pendingReorderIds) {
      return;
    }
    const shotMap = new Map(project.shots.map((s) => [s.id, s]));
    const reorderedShots = pendingReorderIds
      .map((id) => shotMap.get(id))
      .filter((s): s is Shot => s !== undefined);
    for (const s of project.shots) {
      if (!reorderedShots.some((existing) => existing.id === s.id)) {
        reorderedShots.push(s);
      }
    }
    setPreviousShotOrder([...project.shots]);
    updateProject((prev) => ({
      ...prev,
      shots: reorderedShots,
    }));
    const layout = computeGroupedShotLayout(reorderedShots, project.narrativeScenes, { locale });
    handleShotPositionsChange(layout.shotPositions);
    setPendingReorderIds(null);
    setCameraSyncToast(t("studioReorderAppliedToast"));
  }, [
    handleShotPositionsChange,
    locale,
    pendingReorderIds,
    project.narrativeScenes,
    project.shots,
    t,
    updateProject,
  ]);

  const handleUndoReorder = useCallback(() => {
    if (!previousShotOrder || previousShotOrder.length === 0) {
      return;
    }
    const currentById = new Map(project.shots.map((s) => [s.id, s]));
    const restoredOrder = previousShotOrder
      .map((prevShot) => currentById.get(prevShot.id))
      .filter((s): s is Shot => s !== undefined);
    for (const s of project.shots) {
      if (!restoredOrder.some((existing) => existing.id === s.id)) {
        restoredOrder.push(s);
      }
    }
    updateProject((prev) => ({
      ...prev,
      shots: restoredOrder,
    }));
    const layout = computeGroupedShotLayout(restoredOrder, project.narrativeScenes, { locale });
    handleShotPositionsChange(layout.shotPositions);
    setPreviousShotOrder(null);
    setCameraSyncToast(t("studioReorderUndoneToast"));
  }, [
    handleShotPositionsChange,
    locale,
    previousShotOrder,
    project.narrativeScenes,
    project.shots,
    t,
    updateProject,
  ]);

  const selectedShotIndex = useMemo(
    () => (selectedShotId ? project.shots.findIndex((s) => s.id === selectedShotId) : -1),
    [project.shots, selectedShotId],
  );

  const handleInheritPrevShotFrame = useCallback(() => {
    if (!selectedShot || selectedShot.finalized || selectedShotIndex <= 0) {
      return;
    }
    const prevShot = project.shots[selectedShotIndex - 1];
    if (!prevShot) {
      return;
    }
    const newEdge: CanvasEdgeRecord = {
      id: `edge:${prevShot.id}->${selectedShot.id}:first_frame`,
      source: prevShot.id,
      target: selectedShot.id,
      portType: "first_frame",
      sourceHandle: "source",
      targetHandle: "first_frame",
    };
    const nextEdges = applyCanvasEdgeWithCardinality(canvasEdges, newEdge);
    setCanvasEdges(nextEdges);
    syncShotDurationsForBindings(sharedAssets, nextEdges);
  }, [
    canvasEdges,
    project.shots,
    selectedShot,
    selectedShotIndex,
    sharedAssets,
    syncShotDurationsForBindings,
  ]);

  const handleUnlinkCanvasEdge = useCallback(
    (edgeId: string) => {
      const nextEdges = canvasEdges.filter((edge) => edge.id !== edgeId);
      handleCanvasEdgesChange(nextEdges);
    },
    [canvasEdges, handleCanvasEdgesChange],
  );

  const handleShotModelChange = useCallback(
    (nextModel: TargetModelId) => {
      if (!selectedShot || selectedShot.finalized) {
        return;
      }
      const previousModel = rawCompileResult?.model ?? selectedShotModel;
      if (isViduRunwayOrLuma(previousModel) && nextModel === previousModel) return;
      if ((nextModel === "wan" && selectedShotModel === "wan") ||
          (usesCompiledDuration(nextModel) && selectedShot.targetModel === nextModel)) return;
      const switchingWan = previousModel === "wan" || nextModel === "wan";
      const switchingDurationModel = isViduRunwayOrLuma(previousModel) || isViduRunwayOrLuma(nextModel);
      const candidate = { ...selectedShot, targetModel: nextModel };
      delete candidate.modelVersion;
      const version = effectiveModelVersions[nextModel];
      if (version) candidate.modelVersion = version;
      // Changing the target must not replace an authored edit with a preview duration.
      if ((switchingWan && rawCompileResult?.routedFromModel) ||
          ((switchingWan || switchingDurationModel) && !canFollowShotDuration(project, selectedShot)) ||
          (nextModel !== "pixverse" && hasBlockedPixVerseFastRequest())) {
        setDurationWarnings([]);
        updateSelectedShot(() => candidate, "preserve");
        return;
      }
      let updated: Shot;
      const { result, built } = compileStudioShot(candidate);
      const hasCompiledRule = usesCompiledDuration(result.model);
      if (nextModel === "wan") {
        const clamped = result.model === "wan" && !result.routedFromModel && !result.blocked.length
          ? clampClipDuration(selectedShot.durationSec, "wan", wanDurationOptions(candidate, built))
          : undefined;
        setDurationWarnings([]);
        if (clamped?.clamped) {
          setCameraSyncToast(t("wanDurationAdjusted", { requested: selectedShot.durationSec, actual: clamped.durationSec }));
        }
        updated = clamped?.clamped ? withShotDuration(candidate, clamped.durationSec, true) : candidate;
      } else if (hasCompiledRule || isPixVerseOrPika(nextModel) || switchingDurationModel) {
        // Validate the original D4 request first. A blocked request has no rendered duration.
        setDurationWarnings(result.warnings.filter((warning) => warning.code === "R8_DURATION_CLAMPED"));
        const duration = readCompiledDuration(result);
        updated = duration !== undefined ? withShotDuration(candidate, duration, true) : candidate;
      } else {
        const clamped = clampClipDuration(selectedShot.durationSec, nextModel, getDurationOptions(selectedShot, nextModel));
        setDurationWarnings(clamped.warnings);
        updated = withShotDuration(candidate, clamped.durationSec, previousModel === "veo" || previousModel === "wan");
      }
      if (!switchingWan && !hasCompiledRule && !usesCompiledDuration(previousModel)) {
        updateSelectedShot(() => updated);
        return;
      }
      updateProject((prev) => ({
        ...prev,
        shots: prev.shots.map((shot) => shot.id === selectedShot.id ? updated : shot),
        timeline: {
          ...prev.timeline,
          clips: followShotDuration(prev, selectedShot, updated.durationSec),
        },
      }), "preserve");
    },
    [compileStudioShot, effectiveModelVersions, getDurationOptions, hasBlockedPixVerseFastRequest, project, rawCompileResult,
      selectedShot, selectedShotModel, t, updateProject, updateSelectedShot],
  );

  const handleShotRecipeChange = useCallback(
    (nextRecipeId: string) => {
      setDropAlert(null);
      updateSelectedShot((shot) => {
        if (!nextRecipeId) {
          const { recipeId: _omitted, ...rest } = shot;
          return rest;
        }
        return {
          ...shot,
          recipeId: nextRecipeId as RecipeId,
        };
      }, useRoutedModel || (rawCompileResult?.model ?? selectedShotModel) === "wan" ? "preserve" : "align");
    },
    [rawCompileResult, selectedShotModel, updateSelectedShot, useRoutedModel],
  );

  const handleShotSpecsPatch = useCallback(
    (patch: ShotSpecsPatch) => {
      const model = rawCompileResult?.model ?? selectedShotModel;
      const preserveTiming = model === "wan" || usesCompiledDuration(model) ||
        (patch.input_mode !== undefined ? hasBlockedPixVerseFastRequest() : fastTiming !== undefined);
      const nextSelectedWarnings: CompileWarning[] = [];
      updateSelectedShot((shot) => {
        const nextDurationAndFps = {
          ...(fastTiming ?? shot.specs.duration_and_fps ?? (preserveTiming ? effectiveTiming : undefined) ??
            { duration_sec: shot.durationSec }),
          ...(patch.fps !== undefined ? { fps: patch.fps } : {}),
          ...(patch.speed_mode !== undefined ? { speed_mode: patch.speed_mode } : {}),
        };
        const nextResolutionAndQuality =
          patch.resolution !== undefined
            ? { ...shot.specs.resolution_and_quality, resolution: patch.resolution }
            : shot.specs.resolution_and_quality;
        const { seed: _prevSeed, ...specsWithoutSeed } = shot.specs;
        const nextSpecs = {
          ...specsWithoutSeed,
          ...(patch.aspect_ratio !== undefined ? { aspect_ratio: patch.aspect_ratio } : {}),
          ...(patch.input_mode !== undefined ? { input_mode: patch.input_mode } : {}),
          ...(!preserveTiming || patch.fps !== undefined || patch.speed_mode !== undefined
            ? { duration_and_fps: nextDurationAndFps } : {}),
          ...(nextResolutionAndQuality !== undefined
            ? { resolution_and_quality: nextResolutionAndQuality }
            : {}),
          ...(patch.seed === null
            ? {}
            : patch.seed !== undefined
              ? { seed: patch.seed }
              : _prevSeed !== undefined
                ? { seed: _prevSeed }
                : {}),
        };
        const candidateShot: Shot = {
          ...shot,
          specs: nextSpecs,
        };
        if (patch.input_mode !== undefined && !preserveTiming) {
          const model = resolveTargetModel(candidateShot);
          const clamped = clampClipDuration(candidateShot.durationSec, model, getDurationOptions(candidateShot, model));
          nextSelectedWarnings.push(...clamped.warnings);
          return withShotDuration(candidateShot, clamped.durationSec, usesCompiledDuration(model));
        }
        return candidateShot;
      }, preserveTiming ? "preserve" : "align");
      if (patch.input_mode !== undefined) {
        setDurationWarnings(nextSelectedWarnings);
      }
    },
    [effectiveTiming, fastTiming, getDurationOptions, hasBlockedPixVerseFastRequest, rawCompileResult, selectedShotModel, updateSelectedShot],
  );

  const handleUpdateDialogue = useCallback(
    (dialogue: DialogueLine[]) => {
      updateSelectedShot((shot) => {
        if (dialogue.length === 0) {
          const { dialogue: _omitted, ...rest } = shot;
          return rest;
        }
        return { ...shot, dialogue };
      });
    },
    [updateSelectedShot],
  );

  const handleChangeTransitionIn = useCallback(
    (transitionIn: string | undefined) => {
      if (!selectedShotId || selectedShot?.finalized) {
        return;
      }
      updateProject((prev) => ({
        ...prev,
        timeline: {
          ...prev.timeline,
          clips: updateFirstTimelineClip(resolveTimelineClips(prev), selectedShotId, (clip) => {
            if (transitionIn === undefined) {
              const { transitionIn: _omitted, ...rest } = clip;
              return rest;
            }
            return { ...clip, transitionIn };
          }, selectedClipId),
        },
      }));
    },
    [selectedClipId, selectedShot?.finalized, selectedShotId, updateProject],
  );

  const [expressionEditNotice, setExpressionEditNotice] = useState<string | null>(null);
  const [workflowDialogOpen, setWorkflowDialogOpen] = useState(false);

  useEffect(() => {
    setExpressionEditNotice(null);
  }, [selectedShotId]);

  const handleSaveRetake = useCallback(() => {
    if (!selectedShot) {
      return;
    }
    const existing = selectedShot.retakes ?? [];
    const snapshot: ShotRetakeSnapshot = {
      id: `retake-${existing.length + 1}-${Date.now().toString(36)}`,
      label: t("studioRetakeLabel", { index: existing.length + 1 }),
      createdAt: new Date().toISOString(),
      elements: [...selectedShot.elements],
      subjectGroups: structuredClone(selectedShot.subjectGroups ?? []),
      ...(selectedShot.freeText !== undefined
        ? { freeText: structuredClone(selectedShot.freeText) }
        : {}),
      ...(selectedShot.targetModel !== undefined
        ? { targetModel: selectedShot.targetModel }
        : {}),
      modelVersion: selectedShot.modelVersion,
      specs: structuredClone(selectedShot.specs),
      ...(effectiveCompileResult?.prompt
        ? { compiledPromptPreview: effectiveCompileResult.prompt }
        : {}),
    };
    setExpressionEditNotice(null);
    updateSelectedShot((shot) => ({
      ...shot,
      retakes: [...(shot.retakes ?? []), snapshot],
    }));
  }, [effectiveCompileResult?.prompt, selectedShot, t, updateSelectedShot]);

  const handleRestoreRetake = useCallback(
    (retakeId: string) => {
      const targetSnapshot = selectedShot?.retakes?.find((r) => r.id === retakeId);
      if (targetSnapshot && targetSnapshot.subjectGroups === undefined) {
        setExpressionEditNotice(t("studioRetakeLegacyNotice"));
      } else {
        setExpressionEditNotice(null);
      }
      updateSelectedShot((shot) => {
        const target = shot.retakes?.find((r) => r.id === retakeId);
        if (!target) {
          return shot;
        }
        const restoredDuration = target.specs.duration_and_fps?.duration_sec ?? shot.durationSec;
        const isModernSnapshot = target.subjectGroups !== undefined;
        const baseShot = isModernSnapshot
          ? (() => {
              const { freeText: _clearedFreeText, ...rest } = shot;
              return rest;
            })()
          : shot;
        return {
          ...baseShot,
          elements: [...target.elements],
          ...(target.subjectGroups !== undefined
            ? { subjectGroups: structuredClone(target.subjectGroups) }
            : {}),
          ...(target.freeText !== undefined
            ? { freeText: structuredClone(target.freeText) }
            : {}),
          specs: structuredClone(target.specs),
          modelVersion: target.modelVersion,
          durationSec: restoredDuration,
          ...(target.targetModel !== undefined ? { targetModel: target.targetModel } : {}),
        };
      });
    },
    [selectedShot, t, updateSelectedShot],
  );

  const handleDeleteRetake = useCallback(
    (retakeId: string) => {
      updateSelectedShot((shot) => ({
        ...shot,
        retakes: (shot.retakes ?? []).filter((r) => r.id !== retakeId),
      }));
    },
    [updateSelectedShot],
  );

  const handleWireProjectPackToShot = useCallback(
    (packId: string, label: string, elementIds: readonly ElementId[], portType: "subject" | "world") => {
      if (!selectedShot || selectedShot.finalized) {
        return;
      }
      const existingAsset = sharedAssets.find((a) => a.id === packId);
      const nextAssets = existingAsset
        ? sharedAssets.map((a) =>
            a.id === packId
              ? {
                  ...a,
                  label,
                  elementIds: [...elementIds],
                  ...(portType === "subject" ? { characterPackId: packId } : { sceneSpecId: packId }),
                }
              : a,
          )
        : [
            ...sharedAssets,
            {
              id: packId,
              kind: "asset" as const,
              label,
              elementIds: [...elementIds],
              ...(portType === "subject" ? { characterPackId: packId } : { sceneSpecId: packId }),
              position: computeSwimlaneAssetPosition(sharedAssets.length),
            },
          ];
      const newEdge: CanvasEdgeRecord = {
        id: `edge:${packId}->${selectedShot.id}:${portType}`,
        source: packId,
        target: selectedShot.id,
        portType,
        sourceHandle: "source",
        targetHandle: portType,
      };
      const alreadyLinked = canvasEdges.some(
        (e) => e.source === packId && e.target === selectedShot.id && e.portType === portType,
      );
      const nextEdges = alreadyLinked
        ? canvasEdges
        : applyCanvasEdgeWithCardinality(canvasEdges, newEdge);
      setSharedAssets(nextAssets);
      setCanvasEdges(nextEdges);
      syncShotDurationsForBindings(nextAssets, nextEdges);
    },
    [canvasEdges, selectedShot, sharedAssets, syncShotDurationsForBindings],
  );

  const handleResolveConflicts = useCallback(
    (conflictingIds: readonly string[]) => {
      if (!selectedShot) {
        return;
      }
      const blockedRuleIds = new Set(
        (effectiveCompileResult?.blocked ?? []).map((b) => b.ruleId),
      );
      if (blockedRuleIds.has("D4_SPEC_IN_FREETEXT_FORBIDDEN") && selectedShot.freeText) {
        updateSelectedShot((shot) => ({
          ...shot,
          freeText: {
            ...(shot.freeText?.zh !== undefined
              ? { zh: stripLeakedD4Tokens(shot.freeText.zh) }
              : {}),
            ...(shot.freeText?.en !== undefined
              ? { en: stripLeakedD4Tokens(shot.freeText.en) }
              : {}),
          },
        }));
      }
      const conflictSet = new Set(conflictingIds);
      const conflictingEdges = canvasEdges.filter((edge) => {
        if (edge.target !== selectedShot.id) return false;
        const asset = sharedAssets.find((a) => a.id === edge.source);
        if (!asset) return false;
        if (asset.recipeId && conflictSet.has(asset.recipeId)) return true;
        return Boolean(asset.elementIds?.some((id) => conflictSet.has(id)));
      });
      if (conflictingEdges.length > 0) {
        const removeSet = new Set(conflictingEdges.map((e) => e.id));
        handleCanvasEdgesChange(canvasEdges.filter((e) => !removeSet.has(e.id)));
        return;
      }
      if (conflictingIds.length === 0) {
        if (selectedShot.recipeId) {
          handleShotRecipeChange("");
        } else if (selectedShot.specs.input_mode && selectedShot.specs.input_mode !== "t2v") {
          handleShotSpecsPatch({ input_mode: "t2v" });
        }
        return;
      }
      const hasElementConflict = selectedShot.elements.some((id) => conflictSet.has(id));
      const hasRecipeConflict = Boolean(
        selectedShot.recipeId && conflictSet.has(selectedShot.recipeId),
      );
      updateSelectedShot((shot) => {
        const nextElements = hasElementConflict
          ? shot.elements.filter((id) => !conflictSet.has(id))
          : shot.elements;
        if (hasRecipeConflict && !hasElementConflict) {
          const { recipeId: _omitted, ...rest } = shot;
          return { ...rest, elements: nextElements };
        }
        return {
          ...shot,
          elements: nextElements,
          ...(conflictSet.has(resolveTargetModel(shot)) ? { targetModel: "kling" as const } : {}),
        };
      });
    },
    [
      canvasEdges,
      effectiveCompileResult?.blocked,
      handleCanvasEdgesChange,
      handleShotRecipeChange,
      handleShotSpecsPatch,
      selectedShot,
      sharedAssets,
      updateSelectedShot,
    ],
  );

  const handleTimelineResizeClip = useCallback(
    (shotId: string, nextDurationSec: number) => {
      const target = timelineClips.find((clip) => clip.shotId === shotId);
      if (!target) {
        return;
      }
      const wan = target.targetModel === "wan";
      if (project.shots.find((shot) => shot.id === shotId)?.finalized) return;
      const clamped = clampClipDuration(nextDurationSec, target.targetModel, target);
      setDurationWarnings(clamped.warnings);
      // PixVerse/Pika resize edits generation timing and follows an uncut placement.
      // For other models, an explicit timeline resize still edits the displayed placement.
      const followsGeneration = isPixVerseOrPika(target.targetModel);
      const preserveLayout = wan || target.targetModel === "veo" || isViduRunwayOrLuma(target.targetModel);
      updateProject((prev) => {
        const shot = prev.shots.find((item) => item.id === shotId);
        if (!shot) return prev;
        const multiple = prev.timeline.clips.filter(c => c.shotId === shotId).length > 1;
        if (multiple && !followsGeneration) {
          if (!selectedClipId || shotId !== selectedShotId) return prev;
          const edited = updateFirstTimelineClip(prev.timeline.clips, shotId,
            clip => ({ ...clip, durationSec: clamped.durationSec }), selectedClipId);
          return { ...prev, timeline: { ...prev.timeline, clips: edited } };
        }
        const clips = followsGeneration
          ? followShotDuration(prev, shot, clamped.durationSec)
          : updateFirstTimelineClip(preserveLayout ? resolveTimelineClips(prev) : prev.timeline.clips,
              shotId, (clip) => ({ ...clip, durationSec: clamped.durationSec }));
        return {
          ...prev,
          timeline: { ...prev.timeline, clips },
          shots: prev.shots.map((item) => item === shot ? withShotDuration(item, clamped.durationSec, wan || usesCompiledDuration(target.targetModel)) : item),
        };
      }, followsGeneration || preserveLayout ? "preserve" : "align");
    },
    [project.shots, selectedClipId, selectedShotId, timelineClips, updateProject],
  );

  const handleTimelineReorder = useCallback(
    (fromIndex: number, toIndex: number) => {
      if (
        fromIndex === toIndex ||
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= project.shots.length ||
        toIndex >= project.shots.length
      ) {
        return;
      }
      const reorderedShots = [...project.shots];
      const [movedShot] = reorderedShots.splice(fromIndex, 1);
      if (movedShot) {
        reorderedShots.splice(toIndex, 0, movedShot);
        const layout = computeGroupedShotLayout(reorderedShots, project.narrativeScenes, { locale });
        handleShotPositionsChange(layout.shotPositions);
      }
      updateProject((prev) => {
        if (
          fromIndex === toIndex ||
          fromIndex < 0 ||
          toIndex < 0 ||
          fromIndex >= prev.shots.length ||
          toIndex >= prev.shots.length
        ) {
          return prev;
        }
        const nextShots = [...prev.shots];
        const [moved] = nextShots.splice(fromIndex, 1);
        if (!moved) {
          return prev;
        }
        nextShots.splice(toIndex, 0, moved);
        return {
          ...prev,
          shots: nextShots,
        };
      });
    },
    [handleShotPositionsChange, project.shots, updateProject],
  );

  const handleTimelineAddKeyframe = useCallback(
    (shotId: string, keyframe: TimelineKeyframe) => {
      updateProject((prev) => ({
        ...prev,
        shots: prev.shots.map((shot) => {
          if (shot.id !== shotId) {
            return shot;
          }
          const current = shot.keyframes.map(toTimelineKeyframe);
          const next = [
            ...current,
            {
              ...keyframe,
              timeOffsetSec: clampKeyframeOffset(keyframe.timeOffsetSec, shot.durationSec),
            },
          ];
          return {
            ...shot,
            keyframes: toShotKeyframes(next, shot.keyframes),
          };
        }),
      }));
    },
    [updateProject],
  );

  const handleTimelineUpdateKeyframe = useCallback(
    (shotId: string, keyframeId: string, patch: Partial<Omit<TimelineKeyframe, "id">>) => {
      updateProject((prev) => ({
        ...prev,
        shots: prev.shots.map((shot) => {
          if (shot.id !== shotId) {
            return shot;
          }
          const current = shot.keyframes.map(toTimelineKeyframe);
          const next = current.map((kf) => {
            if (kf.id !== keyframeId) {
              return kf;
            }
            const nextOffset =
              patch.timeOffsetSec !== undefined
                ? clampKeyframeOffset(patch.timeOffsetSec, shot.durationSec)
                : clampKeyframeOffset(kf.timeOffsetSec, shot.durationSec);
            return {
              ...kf,
              ...patch,
              timeOffsetSec: nextOffset,
            };
          });
          return {
            ...shot,
            keyframes: toShotKeyframes(next, shot.keyframes),
          };
        }),
      }));
    },
    [updateProject],
  );

  const handleTimelineRemoveKeyframe = useCallback(
    (shotId: string, keyframeId: string) => {
      updateProject((prev) => ({
        ...prev,
        shots: prev.shots.map((shot) => {
          if (shot.id !== shotId) {
            return shot;
          }
          const current = shot.keyframes.map(toTimelineKeyframe);
          const next = current.filter((kf) => kf.id !== keyframeId);
          return {
            ...shot,
            keyframes: toShotKeyframes(next, shot.keyframes),
          };
        }),
      }));
    },
    [updateProject],
  );

  const handleNewDefaultProject = useCallback(() => {
    const fresh = createDefaultStudioProject();
    setDurationWarnings([]);
    setDropAlert(null);
    setCameraSyncToast(null);
    playheadRef.current = 0;
    setCurrentTimeSec(0);
    setSeekNonce((n) => n + 1);
    setIsPlaying(false);
    setPlayingShotId(null);
    setSharedAssets(deriveSharedAssets(fresh, locale));
    setCanvasEdges(deriveCanvasEdges(fresh));
    updateProject(fresh);
    handleSelectShot(fresh.shots[0]?.id ?? null);
  }, [handleSelectShot, locale, updateProject]);

  const activeClipInfo = useMemo(
    () => findActiveClipAtTime(timelineClips, currentTimeSec),
    [currentTimeSec, timelineClips],
  );

  const stageActors = useMemo<StageActor[]>(() => {
    return deriveStageActorsForShot(project, selectedShot, locale, canvasEdges, sharedAssets);
  }, [canvasEdges, locale, project, selectedShot, sharedAssets]);

  const reservedActorIds = useMemo<string[]>(() => {
    if (!selectedShot) return [];
    const ids = new Set<string>();
    for (const b of selectedShot.stageBlocking ?? []) ids.add(b.actorId);
    for (const g of selectedShot.subjectGroups ?? []) {
      if (g.actorId) ids.add(g.actorId);
    }
    for (const r of selectedShot.retakes ?? []) {
      for (const g of r.subjectGroups ?? []) {
        if (g.actorId) ids.add(g.actorId);
      }
    }
    return Array.from(ids);
  }, [selectedShot]);

  const derivedShotExpressions = useMemo(() => {
    if (!selectedShot || !spatialCompileResult) {
      return null;
    }
    return deriveActorExpressionsForShot({
      shot: selectedShot,
      effectiveSubjectGroups: spatialCompileResult.built.effectiveSubjectGroups,
      flatElementIds: spatialCompileResult.built.elementIds,
      stageActors,
      characters: project.characters,
      registry,
      language: locale === "zh-CN" ? "zh" : "en",
    });
  }, [locale, project.characters, registry, selectedShot, spatialCompileResult, stageActors]);

  const handleBindGroupToActor = useCallback(
    (groupIndex: number, targetActorId: string) => {
      if (!selectedShot || !spatialCompileResult || !targetActorId) return;
      const targetActor = stageActors.find((a) => a.id === targetActorId);
      if (!targetActor) return;
      const baseGroups =
        selectedShot.subjectGroups && selectedShot.subjectGroups.length > 0
          ? selectedShot.subjectGroups
          : spatialCompileResult.built.effectiveSubjectGroups;
      const nextGroups: NonNullable<Shot["subjectGroups"]> = baseGroups.map((g, idx) => {
        const cloned = toMutableShotSubjectGroup(g);
        if (idx !== groupIndex) {
          return cloned;
        }
        return {
          ...cloned,
          actorId: targetActor.id,
          ...(targetActor.characterPackId !== undefined
            ? { characterPackId: targetActor.characterPackId }
            : {}),
        };
      });
      setExpressionEditNotice(null);
      updateSelectedShot((shot) => ({
        ...shot,
        subjectGroups: nextGroups,
      }));
    },
    [selectedShot, spatialCompileResult, stageActors, updateSelectedShot],
  );

  const handleSetGroupExpressionMode = useCallback(
    (groupIndex: number, mode: NonNullable<ShotSubjectGroup["expressionMode"]>) => {
      if (!selectedShot || !spatialCompileResult) return;
      const wasExplicit = Boolean(
        selectedShot.subjectGroups && selectedShot.subjectGroups.length > 0,
      );
      const baseGroups = wasExplicit
        ? selectedShot.subjectGroups!
        : spatialCompileResult.built.effectiveSubjectGroups;
      const nextGroups: NonNullable<Shot["subjectGroups"]> = baseGroups.map((g, idx) => {
        const cloned = toMutableShotSubjectGroup(g);
        if (idx !== groupIndex) return cloned;
        const next: ShotSubjectGroup = { ...cloned, expressionMode: mode };
        if (mode === "clear" || mode === "neutral") {
          // Clearing/neutral semantics remove explicit expression action IDs for this shot only.
          next.actionIds = (cloned.actionIds ?? []).filter((id) => {
            const canonical = registry.getElement(id)?.id ?? id;
            return !canonical.startsWith("D1.ACT.EXPR.");
          });
        }
        return next;
      });
      setExpressionEditNotice(
        mode === "clear"
          ? t("studioExprModeClearNotice")
          : mode === "neutral"
            ? t("studioExprModeNeutralNotice")
            : null,
      );
      updateSelectedShot((shot) => ({ ...shot, subjectGroups: nextGroups }));
    },
    [registry, selectedShot, spatialCompileResult, t, updateSelectedShot],
  );

  const handleRemoveExpressionFromGroup = useCallback(
    (groupIndex: number, exprId: string) => {
      if (!selectedShot || !spatialCompileResult) return;
      const wasExplicit = Boolean(
        selectedShot.subjectGroups && selectedShot.subjectGroups.length > 0,
      );
      const baseGroups = wasExplicit
        ? selectedShot.subjectGroups!
        : spatialCompileResult.built.effectiveSubjectGroups;
      const matchesExpr = (rawId: string): boolean => {
        const el = registry.getElement(rawId);
        return (el?.id ?? rawId) === exprId;
      };
      const nextGroups: NonNullable<Shot["subjectGroups"]> = baseGroups.map((g, idx) => {
        const cloned = toMutableShotSubjectGroup(g);
        if (idx !== groupIndex) {
          return cloned;
        }
        return {
          ...cloned,
          ...(cloned.anchorId && matchesExpr(cloned.anchorId) ? { anchorId: null } : {}),
          ...(cloned.traitIds ? { traitIds: cloned.traitIds.filter((tid) => !matchesExpr(tid)) } : {}),
          ...(cloned.lookIds ? { lookIds: cloned.lookIds.filter((lid) => !matchesExpr(lid)) } : {}),
          ...(cloned.actionIds ? { actionIds: cloned.actionIds.filter((aid) => !matchesExpr(aid)) } : {}),
          ...(cloned.voiceIds ? { voiceIds: cloned.voiceIds.filter((vid) => !matchesExpr(vid)) } : {}),
        };
      });
      setExpressionEditNotice(wasExplicit ? null : t("studioExprMaterializedNotice"));
      updateSelectedShot((shot) => ({
        ...shot,
        subjectGroups: nextGroups,
      }));
    },
    [registry, selectedShot, spatialCompileResult, t, updateSelectedShot],
  );

  const handleAssignFlatExpressionToActor = useCallback(
    (exprId: string, targetActorId: string) => {
      if (!selectedShot || !spatialCompileResult || !targetActorId) return;
      const targetActor = stageActors.find((a) => a.id === targetActorId);
      if (!targetActor) return;
      const baseGroups =
        selectedShot.subjectGroups && selectedShot.subjectGroups.length > 0
          ? selectedShot.subjectGroups
          : spatialCompileResult.built.effectiveSubjectGroups;
      const matchedIdx = derivedShotExpressions?.bindingEntries.find(
        (entry) => entry.actor?.actorId === targetActor.id,
      )?.groupIndex;
      let nextGroups: NonNullable<Shot["subjectGroups"]>;
      if (matchedIdx !== undefined && baseGroups[matchedIdx]) {
        nextGroups = baseGroups.map((g, idx) => {
          const cloned = toMutableShotSubjectGroup(g);
          if (idx !== matchedIdx) return cloned;
          const existingActions = cloned.actionIds ?? [];
          if (existingActions.includes(exprId as ElementId)) return cloned;
          return {
            ...cloned,
            actorId: targetActor.id,
            ...(targetActor.characterPackId !== undefined && cloned.characterPackId === undefined
              ? { characterPackId: targetActor.characterPackId }
              : {}),
            actionIds: [...existingActions, exprId as ElementId],
          };
        });
      } else {
        nextGroups = [
          ...baseGroups.map((g) => toMutableShotSubjectGroup(g)),
          {
            id: `subject-${targetActor.id}`,
            actorId: targetActor.id,
            ...(targetActor.characterPackId !== undefined
              ? { characterPackId: targetActor.characterPackId }
              : {}),
            actionIds: [exprId as ElementId],
          },
        ];
      }
      setExpressionEditNotice(null);
      updateSelectedShot((shot) => ({
        ...shot,
        subjectGroups: nextGroups,
      }));
    },
    [derivedShotExpressions, selectedShot, spatialCompileResult, stageActors, updateSelectedShot],
  );

  const activeCameraPath = useMemo<readonly CameraKeyframe[]>(() => {
    if (selectedShot?.cameraPath?.keyframes && selectedShot.cameraPath.keyframes.length > 0) {
      return selectedShot.cameraPath.keyframes.map((kf) => ({
        timeSec: kf.timeSec,
        position: [...kf.position] as [number, number, number],
        target: [...kf.target] as [number, number, number],
        fovDeg: kf.fovDeg,
        ...(kf.rollDeg !== undefined ? { rollDeg: kf.rollDeg } : {}),
      }));
    }
    return CAMERA_PATH_PRESETS[0]!.keyframes;
  }, [selectedShot?.cameraPath]);

  const matchedPresetId = useMemo(
    () => matchCameraPresetId(activeCameraPath),
    [activeCameraPath],
  );

  const stagePreviewTimeSec = useMemo(() => {
    if (!selectedShot || activeCameraPath.length < 2) {
      return 0;
    }
    const localOffsetSec =
      activeClipInfo && activeClipInfo.clip.shotId === selectedShot.id
        ? activeClipInfo.localOffsetSec
        : 0;
    const sorted = [...activeCameraPath].sort((a, b) => a.timeSec - b.timeSec);
    const startSec = sorted[0]?.timeSec ?? 0;
    const endSec = sorted[sorted.length - 1]?.timeSec ?? startSec;
    const pathSpanSec = Math.max(0, endSec - startSec);
    if (pathSpanSec <= 0 || selectedShot.durationSec <= 0) {
      return startSec;
    }
    const ratio = Math.max(0, Math.min(1, localOffsetSec / selectedShot.durationSec));
    return Number((startSec + ratio * pathSpanSec).toFixed(3));
  }, [activeCameraPath, activeClipInfo, selectedShot]);

  const previousShotEndState = useMemo(() => {
    if (selectedShotIndex <= 0) {
      return undefined;
    }
    const prevShot = project.shots[selectedShotIndex - 1];
    if (!prevShot) {
      return undefined;
    }
    const prevKeyframes = prevShot.cameraPath?.keyframes ?? [];
    const sortedPrev = [...prevKeyframes].sort((a, b) => a.timeSec - b.timeSec);
    const lastKf = sortedPrev[sortedPrev.length - 1];
    const prevActors = deriveStageActorsForShot(
      project,
      prevShot,
      locale,
      canvasEdges,
      sharedAssets,
    );
    return {
      ...(lastKf
        ? {
            camera: {
              timeSec: lastKf.timeSec,
              position: [...lastKf.position] as [number, number, number],
              target: [...lastKf.target] as [number, number, number],
              fovDeg: lastKf.fovDeg,
              ...(lastKf.rollDeg !== undefined ? { rollDeg: lastKf.rollDeg } : {}),
            },
          }
        : {}),
      actors: prevActors,
    };
  }, [canvasEdges, locale, project, selectedShotIndex, sharedAssets]);

  const handleStagePreviewTimeChange = useCallback(
    (stageTimeSec: number) => {
      if (!selectedShot) {
        return;
      }
      const clipIdx = timelineClips.findIndex((c) => c.shotId === selectedShot.id);
      if (clipIdx < 0) {
        return;
      }
      const clipStartSec = timelineClips
        .slice(0, clipIdx)
        .reduce((acc, c) => acc + c.durationSec, 0);
      const sorted = [...activeCameraPath].sort((a, b) => a.timeSec - b.timeSec);
      const startSec = sorted[0]?.timeSec ?? 0;
      const endSec = sorted[sorted.length - 1]?.timeSec ?? startSec;
      const pathSpanSec = Math.max(0, endSec - startSec);
      const ratio =
        pathSpanSec > 0
          ? Math.max(0, Math.min(1, (stageTimeSec - startSec) / pathSpanSec))
          : 0;
      setCurrentTimeSec(Number((clipStartSec + ratio * selectedShot.durationSec).toFixed(3)));
    },
    [activeCameraPath, selectedShot, timelineClips],
  );

  const handleStageActorsChange = useCallback(
    (nextActors: StageActor[]) => {
      if (!selectedShot) {
        return;
      }
      updateProject((prev) => {
        const prevShot = prev.shots.find((s) => s.id === selectedShot.id);
        const prevBlockingByActorId = new Map<string, StageBlockingActor>(
          (prevShot?.stageBlocking ?? []).map((b) => [b.actorId, b]),
        );
        const blocking: StageBlockingActor[] = nextActors.map((actor) => {
          const preservedPackId =
            actor.characterPackId ?? prevBlockingByActorId.get(actor.id)?.characterPackId;
          const prevBlocking = prevBlockingByActorId.get(actor.id);
          const preserveExplicitNonHumanBody =
            actor.nonHuman && prevBlocking?.bodyParams !== undefined;
          return {
            actorId: actor.id,
            ...(preservedPackId !== undefined ? { characterPackId: preservedPackId } : {}),
            position: [actor.position[0], actor.position[1], actor.position[2]],
            rotationYDeg: actor.rotationYDeg,
            ...(actor.poseId ? { poseId: actor.poseId } : {}),
            ...(actor.vrmUrl ? { vrmUrl: actor.vrmUrl } : {}),
            // A3: non-human actors never persist adult human age/skeleton defaults.
            ...(actor.nonHuman && !preserveExplicitNonHumanBody
              ? {}
              : {
                  bodyParams: {
                    ageStage: actor.bodyParams.ageStage,
                    heightMeters: actor.bodyParams.heightMeters,
                    shoulderRatio: actor.bodyParams.shoulderRatio,
                    bodyMassRatio: actor.bodyParams.bodyMassRatio,
                    ...(actor.vrmUrl ? { vrmUrl: actor.vrmUrl } : {}),
                  },
                }),
          };
        });
        const actorsByPackId = new Map<string, StageActor[]>();
        for (let i = 0; i < nextActors.length; i += 1) {
          const packId = blocking[i]?.characterPackId;
          if (!packId) continue;
          const list = actorsByPackId.get(packId) ?? [];
          list.push(nextActors[i]!);
          actorsByPackId.set(packId, list);
        }
        return {
          ...prev,
          shots: prev.shots.map((shot) => {
            if (shot.id !== selectedShot.id) {
              return shot;
            }
            const hasSavedCameraPath = (shot.cameraPath?.keyframes?.length ?? 0) > 0;
            return {
              ...shot,
              stageBlocking: blocking,
              ...(!hasSavedCameraPath && activeCameraPath.length > 0
                ? {
                    cameraPath: {
                      keyframes: activeCameraPath.map((kf) => ({
                        timeSec: kf.timeSec,
                        position: [kf.position[0], kf.position[1], kf.position[2]] as [
                          number,
                          number,
                          number,
                        ],
                        target: [kf.target[0], kf.target[1], kf.target[2]] as [
                          number,
                          number,
                          number,
                        ],
                        fovDeg: kf.fovDeg,
                        ...(kf.rollDeg !== undefined ? { rollDeg: kf.rollDeg } : {}),
                      })),
                    },
                  }
                : {}),
            };
          }),
          characters: prev.characters.map((char) => {
            const matchedList = actorsByPackId.get(char.id);
            if (!matchedList || matchedList.length !== 1) {
              return char;
            }
            const matched = matchedList[0]!;
            // A3: non-human packs do not inherit humanoid body/age params from preview actors.
            if (matched.nonHuman || !isHumanSubjectPack(char)) {
              return char;
            }
            return {
              ...char,
              vrmParams: {
                ageStage: matched.bodyParams.ageStage,
                heightMeters: matched.bodyParams.heightMeters,
                shoulderRatio: matched.bodyParams.shoulderRatio,
                bodyMassRatio: matched.bodyParams.bodyMassRatio,
                ...(matched.vrmUrl ? { vrmUrl: matched.vrmUrl } : {}),
              },
            };
          }),
        };
      });
    },
    [activeCameraPath, selectedShot, updateProject],
  );

  const handleCameraPathChange = useCallback(
    (nextKeyframes: CameraKeyframe[]) => {
      if (!selectedShot || nextKeyframes.length === 0) {
        return;
      }
      updateSelectedShot((shot) => ({
        ...shot,
        cameraPath: {
          ...(shot.cameraPath?.interpolation !== undefined
            ? { interpolation: shot.cameraPath.interpolation }
            : {}),
          ...(shot.cameraPath?.closed !== undefined
            ? { closed: shot.cameraPath.closed }
            : {}),
          keyframes: nextKeyframes.map((kf) => ({
            timeSec: kf.timeSec,
            position: [...kf.position] as [number, number, number],
            target: [...kf.target] as [number, number, number],
            fovDeg: kf.fovDeg,
            ...(kf.rollDeg !== undefined ? { rollDeg: kf.rollDeg } : {}),
          })),
        },
      }));
    },
    [selectedShot, updateSelectedShot],
  );

  const handleApplyCameraElements = useCallback(
    (analysis: CameraAnalysisResult) => {
      if (!selectedShot) {
        return;
      }
      const filterValidCameraIds = (
        ids: readonly (string | undefined)[],
        prefix: string,
      ): ElementId[] => {
        const out: ElementId[] = [];
        for (const rawId of ids) {
          if (!rawId || !rawId.startsWith(prefix)) {
            continue;
          }
          if (!REGISTERED_CAMERA_D3_IDS.has(rawId) || !registry.getElement(rawId)) {
            continue;
          }
          if (!out.includes(rawId as ElementId)) {
            out.push(rawId as ElementId);
          }
        }
        return out;
      };

      const categoryGroups: Array<{
        readonly prefix: string;
        readonly candidates: readonly ElementId[];
      }> = [
        {
          prefix: "D3.MOVE.",
          candidates: filterValidCameraIds(analysis.moveElementIds, "D3.MOVE."),
        },
        {
          prefix: "D3.SHOT.",
          candidates: filterValidCameraIds([analysis.shotSizeElementId], "D3.SHOT."),
        },
        {
          prefix: "D3.ANGLE.",
          candidates: filterValidCameraIds(
            analysis.angleElementIds && analysis.angleElementIds.length > 0
              ? analysis.angleElementIds
              : [analysis.angleElementId],
            "D3.ANGLE.",
          ),
        },
      ];

      // Strip categories we are about to replace so mutually exclusive moves (e.g. push_in -> pull_out) validate cleanly
      const replaceablePrefixes = categoryGroups
        .filter((g) => g.candidates.length > 0)
        .map((g) => g.prefix);

      let workingElements: ElementId[] = selectedShot.elements.filter(
        (elId) => !replaceablePrefixes.some((p) => elId.startsWith(p)),
      );
      const acceptedByPrefix = new Map<string, ElementId[]>();
      let firstBlocked: CanvasGuardrailAlert | null = null;

      for (const group of categoryGroups) {
        const accepted: ElementId[] = [];
        for (const candidateId of group.candidates) {
          const probeShot: Shot = {
            ...selectedShot,
            elements: [...workingElements],
          };
          const verdict = validateDropElementOnShot(candidateId, probeShot, registry, project);
          if (verdict.allowed) {
            accepted.push(candidateId);
            if (!workingElements.includes(candidateId)) {
              workingElements = [...workingElements, candidateId];
            }
          } else if (!firstBlocked) {
            firstBlocked = {
              ruleId: verdict.ruleId ?? "GUARDRAIL_BLOCKED",
              message: verdict.reason ?? t("blockedByGuardrail"),
            };
          }
        }
        acceptedByPrefix.set(group.prefix, accepted);
      }

      if (firstBlocked) {
        setDropAlert(firstBlocked);
      } else {
        setDropAlert(null);
      }

      // Preserve existing elements for any category whose candidates were all blocked
      const finalPrefixesToStrip = categoryGroups
        .filter((g) => (acceptedByPrefix.get(g.prefix)?.length ?? 0) > 0)
        .map((g) => g.prefix);

      const appliedIds: ElementId[] = [];
      for (const group of categoryGroups) {
        for (const id of acceptedByPrefix.get(group.prefix) ?? []) {
          if (!appliedIds.includes(id)) {
            appliedIds.push(id);
          }
        }
      }

      if (appliedIds.length === 0) {
        if (!firstBlocked) {
          setCameraSyncToast(t("studioCameraSyncNoNewNotice"));
        }
        return;
      }

      const nextElements: ElementId[] = selectedShot.elements.filter(
        (elId) => !finalPrefixesToStrip.some((p) => elId.startsWith(p)),
      );
      for (const id of appliedIds) {
        if (!nextElements.includes(id)) {
          nextElements.push(id);
        }
      }

      updateSelectedShot((shot) => ({
        ...shot,
        elements: nextElements,
      }));
      setCameraSyncToast(
        t("studioCameraSyncNotice", {
          shotTitle: getShotTitle(selectedShot, locale),
          ids: appliedIds.join(locale === "en-US" ? ", " : "、"),
        }),
      );
    },
    [locale, project, registry, selectedShot, t, updateSelectedShot],
  );

  const handleExportControlPack = useCallback(
    async (spec: ControlPackExportSpec): Promise<StageExportResult> => {
      const result = await exportControlPack(stageActors, activeCameraPath, spec);
      setCameraSyncToast(
        t("studioControlPackExportedNotice", {
          width: result.manifest.width,
          height: result.manifest.height,
        }),
      );
      return result;
    },
    [activeCameraPath, stageActors, t],
  );

  const handleBindControlPackToShot = useCallback(
    (result: StageExportResult) => {
      if (!selectedShot) {
        return;
      }
      const controlPack: ShotControlPackRef = {
        ...(result.firstFrameDataUrl ? { firstFrameUri: result.firstFrameDataUrl } : {}),
        ...(result.lastFrameDataUrl ? { lastFrameUri: result.lastFrameDataUrl } : {}),
        ...(result.openPoseDataUrl ? { openPoseUri: result.openPoseDataUrl } : {}),
        ...(result.depthMapDataUrl ? { depthMapUri: result.depthMapDataUrl } : {}),
        width: result.manifest.width,
        height: result.manifest.height,
        aspectRatio: result.manifest.aspectRatio,
      };

      let nextAssets = [...sharedAssets];
      let nextEdges = [...canvasEdges];

      const upsertFrameAsset = (
        portType: "first_frame" | "last_frame",
        uri: string,
        label: string,
      ) => {
        const assetId = `asset:stage3d:${selectedShot.id}:${portType}`;
        const existingIdx = nextAssets.findIndex((a) => a.id === assetId);
        const assetRecord: SharedCanvasAsset = {
          id: assetId,
          kind: "image",
          label,
          imageUri: uri,
          position:
            existingIdx >= 0
              ? nextAssets[existingIdx]!.position
              : computeSwimlaneAssetPosition(nextAssets.length),
        };
        if (existingIdx >= 0) {
          nextAssets = nextAssets.map((a, i) => (i === existingIdx ? assetRecord : a));
        } else {
          nextAssets = [...nextAssets, assetRecord];
        }
        const edgeRecord: CanvasEdgeRecord = {
          id: `edge:${assetId}->${selectedShot.id}:${portType}`,
          source: assetId,
          target: selectedShot.id,
          portType,
          sourceHandle: "source",
          targetHandle: portType,
        };
        nextEdges = applyCanvasEdgeWithCardinality(nextEdges, edgeRecord);
      };

      if (result.firstFrameDataUrl) {
        upsertFrameAsset("first_frame", result.firstFrameDataUrl, t("studioFirstFrameLabel"));
      }
      if (result.lastFrameDataUrl) {
        upsertFrameAsset("last_frame", result.lastFrameDataUrl, t("studioLastFrameLabel"));
      }

      const currentMode = selectedShot.specs.input_mode;
      const nextMode: InputMode =
        !currentMode || currentMode === "t2v"
          ? result.firstFrameDataUrl && result.lastFrameDataUrl
            ? "flf2v"
            : "i2v"
          : currentMode;

      setSharedAssets(nextAssets);
      setCanvasEdges(nextEdges);
      const nextBindings = toCanvasBindings(nextAssets, nextEdges);

      updateProject((prev) => ({
        ...prev,
        canvasBindings: nextBindings,
        shots: prev.shots.map((shot) =>
          shot.id === selectedShot.id
            ? {
                ...shot,
                controlPack,
                specs: {
                  ...shot.specs,
                  input_mode: nextMode,
                },
              }
            : shot,
        ),
      }));

      setCameraSyncToast(
        t("studioControlPackBoundNotice", {
          shotTitle: getShotTitle(selectedShot, locale),
          mode: nextMode.toUpperCase(),
        }),
      );
    },
    [
      canvasEdges,
      locale,
      selectedShot,
      sharedAssets,
      t,
      updateProject,
    ],
  );

  const commitSnapshot = useCallback(async (previous: Project, next: Project) => {
    if (onCommitProject) return onCommitProject(previous, next);
    updateProject(next, "preserve");
    return true;
  }, [onCommitProject, updateProject]);

  const handleSaveProject = useCallback(async () => {
    setIsSaving(true);
    try {
      // Saving an imported timeline is not an instruction to reorder it by storyboard.
      const aligned = project.timeline.clips.length ? project : alignProjectTimeline(project);
      const storeWithStatus = projectStore as LocalProjectStore & {
        saveProjectWithStatus?: (p: Project) => Promise<{
          ok: boolean;
          durable: boolean;
          backend: string;
          reason?: string | undefined;
          errorMessage?: string | undefined;
        }>;
      };
      const res = onCommitProject
        ? { durable: await onCommitProject(project, aligned) }
        : storeWithStatus.saveProjectWithStatus
        ? await storeWithStatus.saveProjectWithStatus(aligned)
        : (await projectStore.saveProject(aligned), { ok: true, durable: true, backend: "custom" });
      if (res.durable) {
        setPersistMemoryOnly(false);
        setSaveToast(t("studioSavedToast"));
      } else {
        setPersistMemoryOnly(true);
        setSaveToast(null);
      }
    } finally {
      setIsSaving(false);
    }
  }, [onCommitProject, project, projectStore, t]);

  const [sharedRefinementKey, setSharedRefinementKey] = useState("");
  const localMedia = useMemo(() => selectedShot
    ? localReviewMedia(project, selectedShot, spatialCompileResult?.built.references ?? [], locale === "en-US")
    : undefined, [locale, project, selectedShot, spatialCompileResult?.built.references]);
  const refinement = useMemo(() => {
    if (!selectedShot || !localMedia) return undefined;
    const baseline = {
      project, shotId: selectedShot.id, clipId: selectedClipId, registry, targetModel: selectedShotModel,
      language: locale === "zh-CN" ? "zh" as const : "en" as const, modelVersion: selectedShotVersion,
    };
    const live = resolveActiveRefineAdoption(baseline);
    const affected = placements.flatMap((clip, index) =>
      live.liveFingerprint && computeRefineBaselineFingerprint({ ...baseline, clipId: clip.clipId }) === live.liveFingerprint
        ? [{ id: clip.clipId, label: "#" + (index + 1) + " (" + clip.durationSec + "s)" }] : []);
    const media = localMedia;
    const key = JSON.stringify({
      project: project.id, hydrationRevision, shot: selectedShot.id, clip: selectedClipId,
      lexicon: [lexiconMetadata.version, lexiconMetadata.digest], language: baseline.language,
      model: selectedShotModel, version: selectedShotVersion, fingerprint: live.liveFingerprint,
      finalized: selectedShot.finalized, refinementReadOnly, media: media.key, active: live.adoption?.id,
      selection: refineSelectionId(project, selectedShot.id, selectedClipId),
      affected: affected.map(clip => ({ id: clip.id, selection: refineSelectionId(project, selectedShot.id, clip.id) })),
    });
    return { ...live, baseline, affected, key, media };
  }, [hydrationRevision, lexiconMetadata, localMedia, locale, placements, project, registry, selectedClipId,
    refinementReadOnly, selectedShot, selectedShotModel, selectedShotVersion]);
  const activeRefineAdoption = refinement?.adoption;
  const deliveryResult = useMemo(() => {
    const reviewed = refinement?.reviewed;
    if (!effectiveCompileResult || !reviewed) return effectiveCompileResult;
    // Keep the original duration adjustment notice until the user edits the timing.
    const timing = effectiveCompileResult.warnings.filter(w => !rawCompileResult?.warnings.includes(w));
    return { ...effectiveCompileResult, prompt: reviewed.prompt, warnings: [...reviewed.warnings, ...timing] };
  }, [effectiveCompileResult, rawCompileResult, refinement?.reviewed]);
  const shareRefinement = sharedRefinementKey === refinement?.key;
  const refinementKey = JSON.stringify([refinement?.key, shareRefinement]);
  const adoptText = async (raw: string, edit: ReviewedEdit) => {
    if (refinementReadOnly || !refinement || !selectedShot || selectedShot.finalized || edit.baselinePrompt !== effectiveCompileResult?.prompt ||
        edit.requestKey !== refinementKey || !refinement.liveFingerprint) return false;
    const targets = shareRefinement ? refinement.affected.map(clip => clip.id) : [selectedClipId];
    let next = project;
    for (const clipId of targets) {
      const result = recordRefineAdoption(next, {
        ...refinement.baseline, project: next, clipId, baselineFingerprint: refinement.liveFingerprint,
        baselinePrompt: edit.baselinePrompt, refinedPrompt: raw, source: edit.source,
        structuredChanges: edit.structuredChanges, regionAnalysis: edit.regionAnalysis,
      });
      if (!result.ok) {
        setExpressionEditNotice(result.reasons.join(" · "));
        return false;
      }
      if (result.adoption.refinedPrompt !== edit.finalPrompt) return false;
      next = result.project;
    }
    if (!targets.length || !await commitSnapshot(project, next)) return false;
    setSharedRefinementKey("");
    setExpressionEditNotice(null);
    return true;
  };

  // Focus preview and clipboard must refer to the same delivered clip, including its active edit.
  const resolveCopyItem = useCallback((shotId: string) => {
    const results = deliverySequence.shots.filter(shot => shot.shotId === shotId);
    return results.length === 1 ? results[0] : results.find(shot =>
      shotId === selectedShotId && selectedClipId && shot.clipId === selectedClipId);
  }, [deliverySequence, selectedClipId, selectedShotId]);
  const focusedCopyItem = focusedShotId ? resolveCopyItem(focusedShotId) : undefined;
  const handleCopyShotPrompt = useCallback(
    async (shotId: string): Promise<boolean> => {
      if (project.shots.some(shot => shot.id === shotId && shot.finalized)) {
        setCameraSyncToast(locale === "en-US" ? "Derive an editable draft first." : "已定版，请先派生可编辑草稿。");
        return false;
      }
      const item = resolveCopyItem(shotId);
      if (!item) {
        setCameraSyncToast(locale === "en-US" ? "Select the timeline clip to copy." : "请选定要复制的时间线片段。");
        return false;
      }
      const failure = productionFailure(item.compileResult);
      if (failure !== undefined) { setCameraSyncToast(failure); return false; }
      if (containsPrivateDeliveryData(item)) {
        setCameraSyncToast(locale === "en-US" ? "Remove private details before copying." : "复制前请移除私人信息。");
        return false;
      }
      try {
        await navigator.clipboard.writeText(item.compileResult.prompt);
        setCameraSyncToast(t("studioShotCopiedToast", { title: item.name }));
        return true;
      } catch {
        setCameraSyncToast(t("exportCopyFailed"));
        return false;
      }
    }, [locale, project.shots, resolveCopyItem, t],
  );

  const handleDuplicateShot = useCallback(
    (shotId: string) => {
      const source = project.shots.find((s) => s.id === shotId);
      if (!source) {
        return;
      }
      const existingIds = new Set(project.shots.map((s) => s.id));
      let idx = project.shots.length + 1;
      while (existingIds.has(`shot-${idx}`)) {
        idx += 1;
      }
      const newId = `shot-${idx}`;
      const suffix = t("studioCopySuffix");
      const baseName =
        typeof source.name === "string"
          ? { zh: `${source.name} (${suffix})`, en: `${source.name} (Copy)` }
          : source.name
            ? {
                zh: `${source.name.zh} (${suffix})`,
                en: `${source.name.en} (Copy)`,
              }
            : { zh: `镜 ${idx}`, en: `Shot ${idx}` };
      const cloned: Shot = {
        ...source,
        finalized: false,
        id: newId,
        name: baseName,
        elements: [...source.elements],
        keyframes: source.keyframes.map((kf) => ({ ...kf })),
      };
      delete cloned.finalizedAt;
      updateProject((prev) => {
        const at = prev.shots.findIndex((s) => s.id === shotId);
        const nextShots = [...prev.shots];
        nextShots.splice(at >= 0 ? at + 1 : nextShots.length, 0, cloned);
        return { ...prev, shots: nextShots };
      });
      handleSelectShot(newId);
    },
    [handleSelectShot, project.shots, t, updateProject],
  );

  const handleDeleteShot = useCallback(
    (shotId: string) => {
      if (project.shots.find(s => s.id === shotId)?.finalized ||
          canvasEdges.some(edge => edge.source === shotId && project.shots.find(s => s.id === edge.target)?.finalized)) return;
      const remaining = project.shots.filter((s) => s.id !== shotId);
      const nextEdges = canvasEdges.filter((e) => e.target !== shotId && e.source !== shotId);
      setCanvasEdges(nextEdges);
      const nextBindings = toCanvasBindings(sharedAssets, nextEdges);
      updateProject((prev) => ({
        ...prev,
        shots: clearRemovedFrameBindings(prev.shots.filter(s => s.id !== shotId), canvasEdges, nextEdges),
        canvasBindings: nextBindings,
      }));
      if (selectedShotId === shotId) {
        handleSelectShot(remaining[0]?.id ?? null);
      }
    },
    [canvasEdges, handleSelectShot, project.shots, selectedShotId, sharedAssets, updateProject],
  );

  const handleOpenShotStage3D = useCallback(
    (shotId: string) => {
      handleSelectShot(shotId);
      setStageMode("stage3d");
    },
    [handleSelectShot, setStageMode],
  );

  const updateSelectedAsset = useCallback(
    (assetId: string, updater: (asset: SharedCanvasAsset) => SharedCanvasAsset) => {
      if (frozenBindings.assets.has(assetId)) return reportFrozenBinding();
      let updatedAsset: SharedCanvasAsset | undefined;
      const nextAssets = sharedAssets.map((asset) => {
        if (asset.id !== assetId) {
          return asset;
        }
        updatedAsset = updater(asset);
        if (asset.kind === "image" && updatedAsset.imageUri !== asset.imageUri) {
          const previous = project.canvasBindings?.assets.find(a => a.id === asset.id);
          const changed = {
            ...updatedAsset, license_status: "unverified" as const, version: (previous?.version ?? "v1") + ".1",
            sha256: undefined, size_bytes: undefined, mime_type: undefined,
            detected_format: undefined, detected_width: undefined, detected_height: undefined, has_metadata: undefined,
          };
          updatedAsset = changed;
        }
        return updatedAsset;
      });
      setSharedAssets(nextAssets);
      if (updatedAsset) {
        const nextAsset = updatedAsset;
        if (nextAsset.kind === "image") {
          const previousUri = sharedAssets.find((asset) => asset.id === assetId)?.imageUri;
          if (isUsableImageUri(nextAsset.imageUri) && !isUsableImageUri(previousUri)) {
            syncShotDurationsForBindings(nextAssets, canvasEdges, { repairedImageId: assetId });
          } else {
            syncCanvasBindingsToProject(nextAssets, canvasEdges);
          }
          return;
        }
        const nextBindings = toCanvasBindings(nextAssets, canvasEdges);
        const isCharacter = project.characters.some((c) => c.id === assetId);
        const isScene = project.scenes.some((s) => s.id === assetId);
        updateProject((prev) => ({
          ...prev,
          canvasBindings: nextBindings,
          ...(isCharacter
            ? {
                characters: prev.characters.map((c) =>
                  c.id === assetId
                    ? {
                        ...c,
                        name:
                          locale === "en-US"
                            ? { ...c.name, en: nextAsset.label }
                            : { ...c.name, zh: nextAsset.label },
                        ...(nextAsset.elementIds !== undefined
                          ? {
                              elements: nextAsset.elementIds.filter((id): id is ElementId =>
                                /^(D1|D2|D3|SND)\./.test(id),
                              ),
                            }
                          : {}),
                      }
                    : c,
                ),
              }
            : {}),
          ...(isScene
            ? {
                scenes: prev.scenes.map((s) =>
                  s.id === assetId
                    ? {
                        ...s,
                        name:
                          typeof s.name === "string"
                            ? nextAsset.label
                            : locale === "en-US"
                              ? { ...s.name, en: nextAsset.label }
                              : { ...s.name, zh: nextAsset.label },
                        ...(nextAsset.elementIds !== undefined
                          ? {
                              elements: nextAsset.elementIds.filter((id): id is ElementId =>
                                /^(D1|D2|D3|SND)\./.test(id),
                              ),
                            }
                          : {}),
                      }
                    : s,
                ),
              }
            : {}),
        }));
      }
    },
    [canvasEdges, frozenBindings, locale, project.canvasBindings, project.characters, project.scenes, reportFrozenBinding, sharedAssets, syncCanvasBindingsToProject, syncShotDurationsForBindings, updateProject],
  );

  const handleDeleteAsset = useCallback(
    (assetId: string) => {
      if (frozenBindings.assets.has(assetId)) {
        // A shared original stays with its finalized targets. Only detach editable links.
        const remaining = canvasEdges.filter(edge => edge.source !== assetId || frozenBindings.shots.has(edge.target));
        if (remaining.length === canvasEdges.length) return reportFrozenBinding();
        handleCanvasEdgesChange(remaining);
        return;
      }
      const nextAssets = sharedAssets.filter((a) => a.id !== assetId);
      const nextEdges = canvasEdges.filter((e) => e.source !== assetId);
      setSharedAssets(nextAssets);
      setCanvasEdges(nextEdges);
      const deletedAsset = sharedAssets.find((asset) => asset.id === assetId);
      syncShotDurationsForBindings(nextAssets, nextEdges, deletedAsset ? { deletedAsset } : {});
      if (selectedAssetId === assetId) {
        setSelectedAssetId(null);
      }
    },
    [
      canvasEdges,
      frozenBindings,
      handleCanvasEdgesChange,
      reportFrozenBinding,
      selectedAssetId,
      sharedAssets,
      syncShotDurationsForBindings,
    ],
  );

  const handleImageFileChange = useCallback(
    (assetId: string, event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file || typeof FileReader === "undefined") {
        return;
      }
      if (file.size > MAX_UPLOAD_IMAGE_BYTES) {
        setDropAlert({
          ruleId: "IMAGE_SIZE_LIMIT",
          message: t("fileTooLargeError", { maxMb: 10 }),
        });
        return;
      }
      if (!validateRefImageFile(file).ok) {
        setDropAlert({
          ruleId: "INVALID_IMAGE_FILE",
          message: t("studioFrameUploadInvalidError"),
        });
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result !== "string" || !isUsableImageUri(reader.result)) {
          setDropAlert({
            ruleId: "INVALID_IMAGE_FILE",
            message: t("studioFrameUploadInvalidError"),
          });
          return;
        }
        const dataUrl = reader.result;
        void verifyDecodableImageFile(file, dataUrl).then((decodable) => {
          if (!decodable) {
            setDropAlert({
              ruleId: "INVALID_IMAGE_FILE",
              message: t("studioFrameUploadInvalidError"),
            });
            return;
          }
          setDropAlert(null);
          updateSelectedAsset(assetId, (asset) => ({
            ...asset,
            imageUri: dataUrl,
          }));
        });
      };
      reader.readAsDataURL(file);
    },
    [t, updateSelectedAsset],
  );

  const handleImageEdgePortChange = useCallback(
    (edgeId: string, nextPort: "first_frame" | "last_frame" | "ref_image") => {
      const nextEdges = canvasEdges.map((edge) =>
        edge.id === edgeId
          ? {
              ...edge,
              portType: nextPort,
              targetHandle: nextPort,
            }
          : edge,
      );
      handleCanvasEdgesChange(nextEdges);
    },
    [canvasEdges, handleCanvasEdgesChange],
  );

  const selectedAsset = useMemo(
    () => (selectedAssetId ? sharedAssets.find((a) => a.id === selectedAssetId) ?? null : null),
    [selectedAssetId, sharedAssets],
  );
  const frozenAsset = !!selectedAsset && frozenBindings.assets.has(selectedAsset.id);
  const canDetach = !frozenAsset || canvasEdges.some(edge =>
    edge.source === selectedAsset?.id && !frozenBindings.shots.has(edge.target));
  const assetRemovalLabel = frozenAsset
    ? locale === "en-US" ? "Unlink editable shots" : "仅解除可编辑镜头的绑定"
    : t("studioDeleteAssetBtn");

  const assetPickerElements = useMemo(() => {
    const q = assetElSearch.trim();
    return registry.searchElements(q ? { text: q } : {}).slice(0, 12);
  }, [assetElSearch, registry]);

  const handleStudioModelVersionChange = useCallback(
    (nextVersion: string) => {
      if (!selectedShot || selectedShot.finalized || (nextVersion === selectedShotVersion &&
          !rawCompileResult?.warnings.some(w => w.code === "MODEL_VERSION_RESELECT"))) return;
      const nextShot = { ...selectedShot, modelVersion: nextVersion };
      const { result } = compileStudioShot(nextShot);
      const duration = hasVersionedDurationRule(selectedShotModel) ? readCompiledDuration(result) : undefined;
      setDurationWarnings(result.warnings.filter((warning) => warning.code === "R8_DURATION_CLAMPED"));
      const adjust = duration !== undefined && !hasBlockedPixVerseFastRequest() &&
        (duration !== selectedShot.durationSec || duration !== effectiveTiming?.duration_sec);
      updateProject((prev) => ({
        ...prev,
        shots: prev.shots.map(shot => shot.id === selectedShot.id ?
          (adjust ? withShotDuration(nextShot, duration, true) : nextShot) : shot),
        ...(adjust ? { timeline: { ...prev.timeline, clips: followShotDuration(prev, selectedShot, duration) } } : {}),
      }), "preserve");
      if (onModelVersionChange) {
        onModelVersionChange(selectedShotModel, nextVersion);
      } else {
        setLocalModelVersions((prev) => ({ ...prev, [selectedShotModel]: nextVersion }));
      }
    },
    [compileStudioShot, effectiveTiming, hasBlockedPixVerseFastRequest, rawCompileResult,
      onModelVersionChange, selectedShot, selectedShotModel, selectedShotVersion, updateProject],
  );

  const lockedSlots = effectiveCompileResult?.lockedSlots ?? {};
  const lockedAspect =
    typeof lockedSlots["aspect_ratio"] === "string" ? lockedSlots["aspect_ratio"] : undefined;
  const lockedInputMode =
    typeof lockedSlots["input_mode"] === "string" ? lockedSlots["input_mode"] : undefined;
  const currentStudioAspect =
    lockedAspect ?? selectedShotEffectiveSpecs?.specs.aspect_ratio ?? "16:9";
  const currentStudioMode =
    (lockedInputMode as InputMode | undefined) ?? selectedShotEffectiveSpecs?.inputMode ?? "t2v";
  const studioLockDetails = [
    lockedAspect ? t("lockedSlotAspect", { value: lockedAspect }) : "",
    lockedInputMode ? t("lockedSlotMode", { value: lockedInputMode }) : "",
  ]
    .filter(Boolean)
    .join(locale === "en-US" ? ", " : "、");

  // A4: five-mode preflight reusing the authoritative compile result the user sees
  // (same final route/prompt/params/warnings/blocked) and the real effective inputs.
  const modePreflight = useMemo<ModePreflightResult | null>(() => {
    if (!selectedShot || !selectedShotEffectiveSpecs || !resolvedBindings || !deliveryResult) {
      return null;
    }
    const built = spatialCompileResult?.built;
    return analyzeModePreflight({
      registry,
      elementIds: selectedShot.elements,
      ...(built?.compileInput.recipeIds ? { recipeIds: built.compileInput.recipeIds } : {}),
      specs: built?.specs ?? selectedShotEffectiveSpecs.specs,
      targetModel: built?.targetModel ?? selectedShotModel,
      modelVersion: built ? built.modelVersion : selectedShotVersion,
      mode: currentStudioMode,
      requestedMode: (selectedShot.specs.input_mode as InputMode | undefined) ?? selectedShotEffectiveSpecs.inputMode,
      compileResult: deliveryResult,
      references: spatialCompileResult?.built.references ?? resolvedBindings.references,
      hasReferenceAssets:
        spatialCompileResult?.built.compileInput.hasReferenceAssets ??
        resolvedBindings.hasReferenceAssets,
      freeText: selectedShot.freeText,
      ...(selectedShot.subjectGroups && selectedShot.subjectGroups.length > 0
        ? { subjectGroups: selectedShot.subjectGroups }
        : {}),
      ...(selectedShot.dialogue && selectedShot.dialogue.length > 0
        ? { dialogue: selectedShot.dialogue.map((d) => ({ ...(d.speaker !== undefined ? { speaker: d.speaker } : {}), text: d.text })) }
        : {}),
      ...(selectedShot.stageBlocking && selectedShot.stageBlocking.length > 0
        ? { stageBlocking: selectedShot.stageBlocking.map((s) => ({ actorId: s.actorId })) }
        : {}),
      language: locale === "zh-CN" ? "zh" : "en",
      capabilities: resolvePreflightCapabilities("web"),
    });
  }, [
    currentStudioMode,
    deliveryResult,
    locale,
    registry,
    resolvedBindings,
    selectedShot,
    selectedShotEffectiveSpecs,
    selectedShotModel,
    selectedShotVersion,
    spatialCompileResult,
  ]);
  const preflightActions = useMemo(
    () => (modePreflight ? resolvePreflightActions(modePreflight) : null),
    [modePreflight],
  );

  // A5: generation records and candidate/adoption state for the selected shot.
  const selectedGenerationRecords = useMemo(
    () =>
      (project.generationRecords ?? []).filter(
        record => record.projectId === project.id && record.request.projectId === project.id &&
          record.shotId === selectedShot?.id && record.request.shotId === selectedShot?.id &&
          (record.request.clipId ? record.request.clipId === selectedClipId : placements.length < 2),
      ),
    [placements.length, project.generationRecords, project.id, selectedClipId, selectedShot?.id],
  );
  const [historyRecordId, setHistoryRecordId] = useState("");
  useEffect(() => { setHistoryRecordId(""); }, [project.id, selectedShot?.id, selectedClipId]);
  const selectedGenerationRecord = selectedGenerationRecords.find(record => record.id === historyRecordId)
    ?? selectedGenerationRecords.at(-1);
  const [generationNotice, setGenerationNotice] = useState<string | null>(null);
  const saveGenerationEdit = useCallback(async (next: Project) => {
    if (!await commitSnapshot(project, next)) {
      throw new Error(locale === "en-US" ? "Save failed. Previous record retained." : "未能保存，已保留原记录。");
    }
  }, [commitSnapshot, locale, project]);
  const handleCreateGenerationRecord = useCallback(async () => {
    if (!selectedShot || selectedShot.finalized || !effectiveCompileResult || !selectedShotEffectiveSpecs ||
        productionFailure(effectiveCompileResult)) return;
    // R07: a blocked main compile must never capture/adopt a production request.
    if (preflightActions && !preflightActions.canAdopt) {
      setGenerationNotice(
        locale === "en-US"
          ? "Blocked compilation cannot be captured; fix guardrails first."
          : "编译被防呆规则阻断，不可固化；请先解除冲突。",
      );
      return;
    }
    try {
      // R08: use the same active verified refinement version as copy/export, and record it.
      const activeRefine = activeRefineAdoption?.recompileResult.valid ? activeRefineAdoption : undefined;
      const result = createOrReuseGenerationRecord(project, {
        project,
        shot: selectedShot,
        clipId: selectedClipId,
        generationDurationSec: readCompiledDuration(effectiveCompileResult) ?? effectiveTiming?.duration_sec,
        targetModel: selectedShotModel,
        routedModel: effectiveCompileResult.model,
        ...(selectedShotVersion !== undefined ? { modelVersion: selectedShotVersion } : {}),
        inputMode: currentStudioMode,
        language: locale === "zh-CN" ? "zh" : "en",
        prompt: activeRefine?.refinedPrompt ?? effectiveCompileResult.prompt,
        ...(effectiveCompileResult.negative !== undefined
          ? { negative: effectiveCompileResult.negative }
          : {}),
        params: effectiveCompileResult.params,
        references: spatialCompileResult?.built.references ?? resolvedBindings?.references ?? [],
        styleBibleIds: project.styleBibleIds,
        lexiconRef: compiledLexiconRef,
        ...(activeRefine !== undefined ? { refineAdoptionId: activeRefine.id } : {}),
        shotSnapshot: selectedShot,
        createdAt: new Date().toISOString(),
      });
      if (!result.reused) await saveGenerationEdit(result.project);
      setHistoryRecordId(result.record.id);
      setGenerationNotice(
        result.reused
          ? locale === "en-US"
            ? "Same conditions already captured; reused the existing immutable snapshot."
            : "相同条件已固化，复用既有不可变快照，未重复生成记录。"
          : locale === "en-US"
            ? "Captured an immutable generation request snapshot."
            : "已固化生成条件快照（不调用外部服务）。",
      );
    } catch (err) {
      setGenerationNotice(err instanceof Error ? err.message : String(err));
    }
  }, [
    activeRefineAdoption,
    compiledLexiconRef,
    currentStudioMode,
    effectiveCompileResult,
    locale,
    preflightActions,
    project,
    resolvedBindings,
    selectedShot,
    selectedShotEffectiveSpecs,
    selectedShotModel,
    selectedShotVersion,
    spatialCompileResult,
    selectedClipId,
    effectiveTiming,
    saveGenerationEdit,
  ]);
  const handleStartGenerationBatch = useCallback(async () => {
    if (!selectedGenerationRecord || selectedShot?.finalized) return;
    try {
      await saveGenerationEdit(startGenerationBatch(project, selectedGenerationRecord.id));
      setGenerationNotice(
        locale === "en-US"
          ? "Queued a new batch; backfill external candidates after generation completes."
          : "已创建新批次；外部生成完成后请回填候选。",
      );
    } catch (err) {
      setGenerationNotice(err instanceof Error ? err.message : String(err));
    }
  }, [selectedShot?.finalized, selectedGenerationRecord, locale, project, saveGenerationEdit]);
  // R05: manual candidate entry state (no sample/example writes). Supports local image/video,
  // external prompt/negative/params edits, status, reason, currency and estimated/paid cost.
  const [manualCandidateOpen, setManualCandidateOpen] = useState(false);
  const [manualStatus, setManualStatus] = useState<ManualCandidateStatus>("generated");
  const [manualMediaUri, setManualMediaUri] = useState("");
  const [manualMediaKind, setManualMediaKind] = useState<"image" | "video" | "audio" | "other" | "">("");
  const [manualReason, setManualReason] = useState("");
  const [manualExternalPrompt, setManualExternalPrompt] = useState("");
  const [manualCurrency, setManualCurrency] = useState("CNY");
  const [manualPaidAmount, setManualPaidAmount] = useState("");
  const [manualEstimatedAmount, setManualEstimatedAmount] = useState("");
  const [manualBatchId, setManualBatchId] = useState("");
  const manualFileInputRef = useRef<HTMLInputElement | null>(null);

  const parseAmountToCost = (raw: string, currency: string): GenerationCost | undefined => {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    const lower = trimmed.toLowerCase();
    if (lower === "unknown" || lower === "未知" || lower === "未报告" || lower === "n/a") {
      return createUnknownGenerationCost("manually marked unknown");
    }
    const value = Number(trimmed);
    if (!Number.isFinite(value) || value < 0) return undefined;
    return createKnownGenerationCost(value, currency.trim().toUpperCase() || "CNY");
  };

  const manualRead = useRef(0);
  useEffect(() => {
    ++manualRead.current;
    setManualCandidateOpen(false);
    setManualMediaUri("");
    setManualExternalPrompt("");
    setManualBatchId("");
    setManualPaidAmount("");
    setManualEstimatedAmount("");
    setManualReason("");
  }, [selectedGenerationRecord?.id, project.id, selectedClipId]);
  const handleManualCandidateFile = (file: File | undefined) => {
    if (!file) return;
    const readId = ++manualRead.current;
    const reader = new FileReader();
    reader.onload = () => {
      if (readId !== manualRead.current) return;
      const dataUrl = typeof reader.result === "string" ? reader.result : "";
      if (!dataUrl) return;
      setManualMediaUri(dataUrl);
      if (file.type.startsWith("video/")) setManualMediaKind("video");
      else if (file.type.startsWith("audio/")) setManualMediaKind("audio");
      else if (file.type.startsWith("image/")) setManualMediaKind("image");
      setManualStatus("generated");
    };
    reader.readAsDataURL(file);
  };

  const handleAddManualCandidate = useCallback(async () => {
    if (!selectedGenerationRecord || selectedShot?.finalized) return;
    try {
      const paidCost = parseAmountToCost(manualPaidAmount, manualCurrency);
      const estimatedCost = parseAmountToCost(manualEstimatedAmount, manualCurrency);
      const externalModifications =
        manualExternalPrompt.trim().length > 0
          ? { prompt: manualExternalPrompt.trim() }
          : undefined;
      const result = addManualGenerationCandidate(
        project,
        selectedGenerationRecord.id,
        manualBatchId || undefined,
        {
          status: manualStatus,
          ...(manualMediaUri.trim().length > 0 ? { mediaUri: manualMediaUri.trim() } : {}),
          ...(manualMediaKind !== "" ? { mediaKind: manualMediaKind } : {}),
          ...(manualReason.trim().length > 0 ? { reason: manualReason.trim() } : {}),
          ...(externalModifications !== undefined ? { externalModifications } : {}),
          ...(paidCost !== undefined ? { paidCost, cost: paidCost } : {}),
          ...(estimatedCost !== undefined ? { estimatedCost } : {}),
          source: "manual",
        },
        { defaultCurrency: manualCurrency.trim().toUpperCase() || "CNY" },
      );
      if (result.duplicate) {
        setGenerationNotice(
          locale === "en-US"
            ? "This candidate already exists; existing status and cost were preserved."
            : "该候选已存在，已保留原有状态与费用，未重复计数。",
        );
        return;
      }
      await saveGenerationEdit(result.project);
      ++manualRead.current;
      setGenerationNotice(
        locale === "en-US"
          ? `Recorded candidate #${result.candidate.index + 1} (${result.candidate.status}).`
          : `已录入候选 #${result.candidate.index + 1}（${result.candidate.status}）。`,
      );
      setManualMediaUri("");
      setManualReason("");
      setManualExternalPrompt("");
      setManualPaidAmount("");
      setManualEstimatedAmount("");
    } catch (err) {
      setGenerationNotice(err instanceof Error ? err.message : String(err));
    }
  }, [
    selectedShot?.finalized,
    selectedGenerationRecord,
    locale,
    manualBatchId,
    manualCurrency,
    manualEstimatedAmount,
    manualExternalPrompt,
    manualMediaKind,
    manualMediaUri,
    manualPaidAmount,
    manualReason,
    manualStatus,
    project,
    saveGenerationEdit,
  ]);

  const handleRevokeAdoption = useCallback(async () => {
    if (!selectedGenerationRecord || selectedShot?.finalized) return;
    try {
      await saveGenerationEdit(revokeGenerationAdoption(project, selectedGenerationRecord.id));
      setGenerationNotice(locale === "en-US" ? "Revoked the active adoption." : "已撤销定版。");
    } catch (err) {
      setGenerationNotice(err instanceof Error ? err.message : String(err));
    }
  }, [selectedShot?.finalized, selectedGenerationRecord, locale, project, saveGenerationEdit]);

  const handleRestoreAdoption = useCallback(async () => {
    if (!selectedGenerationRecord || selectedShot?.finalized) return;
    if (preflightActions && !preflightActions.canAdopt) {
      setGenerationNotice(
        locale === "en-US"
          ? "Blocked compilation cannot restore adoption; fix guardrails first."
          : "编译被防呆规则阻断，不可恢复定版；请先解除冲突。",
      );
      return;
    }
    try {
      await saveGenerationEdit(
        restoreGenerationAdoption(project, selectedGenerationRecord.id, { confirmedByUser: true }),
      );
      setGenerationNotice(locale === "en-US" ? "Restored the revoked adoption." : "已恢复撤销前的定版。");
    } catch (err) {
      setGenerationNotice(err instanceof Error ? err.message : String(err));
    }
  }, [selectedShot?.finalized, selectedGenerationRecord, locale, preflightActions, project, saveGenerationEdit]);

  const handleAdoptCandidate = useCallback(
    async (batchId: string, candidateId: string) => {
      if (!selectedGenerationRecord || selectedShot?.finalized) return;
      if (preflightActions && !preflightActions.canAdopt) {
        setGenerationNotice(
          locale === "en-US"
            ? "Blocked compilation cannot be adopted; fix guardrails first."
            : "编译被防呆规则阻断，不可采纳；请先解除冲突。",
        );
        return;
      }
      try {
        await saveGenerationEdit(
          adoptGenerationCandidate(project, selectedGenerationRecord.id, batchId, candidateId, {
            confirmedByUser: true,
          }),
        );
        setGenerationNotice(
          locale === "en-US" ? "Adopted candidate for this shot." : "已定版该候选。",
        );
      } catch (err) {
        setGenerationNotice(err instanceof Error ? err.message : String(err));
      }
    },
    [selectedShot?.finalized, selectedGenerationRecord, locale, preflightActions, project, saveGenerationEdit],
  );
  const handleRevokeManualResult = async (batchId: string, candidateId: string) => {
    if (!selectedGenerationRecord || selectedShot?.finalized) return;
    try {
      await saveGenerationEdit(revokeManualGenerationCandidate(project, selectedGenerationRecord.id, batchId, candidateId));
      setGenerationNotice(locale === "en-US" ? "Result withdrawn. Receipt and cost retained." : "已撤回结果，回执和费用记录仍保留。");
    } catch (err) {
      setGenerationNotice(err instanceof Error ? err.message : String(err));
    }
  };
  const handleRetryLatestBatch = useCallback(async () => {
    if (!selectedGenerationRecord || selectedShot?.finalized) return;
    const batch = selectedGenerationRecord.batches[selectedGenerationRecord.batches.length - 1];
    if (!batch) return;
    try {
      await saveGenerationEdit(retryGenerationBatch(project, selectedGenerationRecord.id, batch.id));
      setGenerationNotice(
        locale === "en-US" ? "Created retry batch with 4 pending candidates." : "已创建重试批次（4 个待生成候选）。",
      );
    } catch (err) {
      setGenerationNotice(err instanceof Error ? err.message : String(err));
    }
  }, [selectedShot?.finalized, selectedGenerationRecord, locale, project, saveGenerationEdit]);
  const handleAbandonAllCandidates = useCallback(async () => {
    if (!selectedGenerationRecord || selectedShot?.finalized) return;
    try {
      await saveGenerationEdit(abandonAllGenerationCandidates(project, selectedGenerationRecord.id));
      setGenerationNotice(
        locale === "en-US" ? "Abandoned all candidates and revoked adoption." : "已放弃全部候选并撤销定版。",
      );
    } catch (err) {
      setGenerationNotice(err instanceof Error ? err.message : String(err));
    }
  }, [selectedShot?.finalized, selectedGenerationRecord, locale, project, saveGenerationEdit]);
  const handleDeriveNextShot = useCallback(async () => {
    if (!selectedGenerationRecord) return;
    const nextId = `shot-${Date.now()}`;
    try {
      const nextProject = deriveNextShotFromAdoption(project, selectedGenerationRecord.id, {
        newShotId: nextId,
      });
      await saveGenerationEdit(nextProject);
      handleSelectShot(nextId);
      setGenerationNotice(
        locale === "en-US" ? "Derived the next shot from the adopted candidate." : "已从定版候选派生下一镜。",
      );
    } catch (err) {
      setGenerationNotice(err instanceof Error ? err.message : String(err));
    }
  }, [handleSelectShot, selectedGenerationRecord, locale, project, saveGenerationEdit]);

  const stage3dSuspenseFallback = (
    <div
      data-testid="stage3d-loading-fallback"
      className="flex h-full min-h-[240px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-6 text-center text-xs text-[var(--zsx-text-secondary)]"
    >
      <Box className="h-5 w-5 motion-safe:animate-pulse text-[var(--zsx-accent)]" aria-hidden="true" />
      <span>{t("stage3dLoading")}</span>
    </div>
  );

  return (
    <div
      data-testid="studio-view"
      className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-[var(--zsx-bg-canvas)] text-[var(--zsx-text-primary)]"
    >
      {/* Top Studio Action Bar (omitted when embedded inside unified AppShell) */}
      {!hideToolbar && (
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <Film className="h-4 w-4 shrink-0 text-[var(--zsx-accent)]" aria-hidden="true" />
          <h1
            data-testid="studio-project-title"
            className="truncate text-sm font-semibold text-[var(--zsx-text-primary)]"
          >
            {getProjectTitle(project, locale)}
          </h1>
          <Badge variant="muted" className="zsx-mono rounded-full px-2 py-0.5 text-[11px]">
            {t("studioShotsSummary", { count: project.shots.length, totalSec: totalDurationSec })}
          </Badge>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* v0.3 2D/3D/Split Stage Mode Switcher */}
          <nav
            aria-label={t("studioD3SyncLabel")}
            className="inline-flex items-center rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-muted)] p-0.5"
          >
            <Button
              variant={stageMode === "canvas2d" ? "secondary" : "ghost"}
              size="xs"
              data-testid="studio-mode-canvas2d"
              aria-pressed={stageMode === "canvas2d"}
              onClick={() => setStageMode("canvas2d")}
              className={
                stageMode === "canvas2d"
                  ? "bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-primary)] shadow-xs"
                  : ""
              }
            >
              <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t("studioStageMode2D")}</span>
            </Button>
            <Button
              variant={stageMode === "stage3d" ? "secondary" : "ghost"}
              size="xs"
              data-testid="studio-mode-stage3d"
              aria-pressed={stageMode === "stage3d"}
              onClick={() => setStageMode("stage3d")}
              className={
                stageMode === "stage3d"
                  ? "bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-primary)] shadow-xs"
                  : ""
              }
            >
              <Box className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t("studioStageMode3D")}</span>
            </Button>
            <Button
              variant={stageMode === "split" ? "secondary" : "ghost"}
              size="xs"
              data-testid="studio-mode-split"
              aria-pressed={stageMode === "split"}
              onClick={() => setStageMode("split")}
              className={
                stageMode === "split"
                  ? "bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-primary)] shadow-xs"
                  : ""
              }
            >
              <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t("studioStageModeSplit")}</span>
            </Button>
          </nav>

          {cameraSyncToast && (
            <div
              role="status"
              data-testid="studio-camera-sync-toast"
              className="inline-flex max-w-[320px] items-center gap-1 truncate rounded-md border border-[var(--zsx-dim-d3)] bg-[var(--zsx-bg-elevated)] px-2 py-1 text-xs font-medium text-[var(--zsx-dim-d3)]"
              title={cameraSyncToast}
            >
              <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{cameraSyncToast}</span>
            </div>
          )}

          {saveToast && (
            <div
              role="status"
              data-testid="studio-save-toast"
              className="inline-flex items-center gap-1 rounded-md border border-[var(--zsx-support-native)] bg-[var(--zsx-bg-elevated)] px-2 py-1 text-xs font-medium text-[var(--zsx-support-native)]"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{saveToast}</span>
            </div>
          )}

          {persistMemoryOnly && (
            <div
              role="alert"
              data-testid="studio-persist-memory-warning"
              className="inline-flex max-w-[360px] items-center gap-1.5 rounded-md border border-[var(--zsx-warning)] bg-[var(--zsx-warning-soft)] px-2 py-1 text-xs font-medium text-[var(--zsx-warning)]"
            >
              <span>{t("saveStateMemoryOnly")}</span>
              <Button
                variant="outline"
                size="xs"
                data-testid="studio-persist-retry-btn"
                onClick={() => void handleSaveProject()}
              >
                {t("saveStateRetry")}
              </Button>
            </div>
          )}

          <Button
            variant="outline"
            size="sm"
            data-testid="studio-new-project-btn"
            onClick={handleNewDefaultProject}
          >
            <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t("studioNewDefaultProject")}</span>
          </Button>

          <Button
            variant="default"
            size="sm"
            data-testid="studio-save-project-btn"
            disabled={isSaving}
            onClick={() => void handleSaveProject()}
            className="font-semibold"
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{isSaving ? t("studioSaving") : t("studioSaveProject")}</span>
          </Button>
        </div>
      </div>
      )}

      {/* Main 3-Column Studio Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Collapsible Element Drop Sidebar (240px) — hidden in full-canvas 3D Director mode */}
        {stageMode !== "stage3d" && (leftCollapsed ? (
          <div className="flex w-9 shrink-0 flex-col items-center border-r border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] py-2">
            <Button
              variant="ghost"
              size="icon"
              data-testid="studio-left-toggle"
              aria-label={t("studioExpandPanel")}
              title={t("studioExpandPanel")}
              onClick={() => setLeftCollapsed(false)}
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        ) : (
          <aside
            aria-label={t("studioElementsTitle")}
            className="flex w-[240px] shrink-0 flex-col border-r border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)]"
          >
            <div className="flex items-center justify-between border-b border-[var(--zsx-border-subtle)] px-3 py-2">
              <span className="text-xs font-semibold text-[var(--zsx-text-secondary)]">
                {t("studioElementsTitle")}
              </span>
              <Button
                variant="ghost"
                size="icon"
                data-testid="studio-left-toggle"
                aria-label={t("studioCollapsePanel")}
                title={t("studioCollapsePanel")}
                onClick={() => setLeftCollapsed(true)}
                className="h-6 w-6"
              >
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </div>

            <Tabs
              value={paletteTab}
              onValueChange={(v) => setPaletteTab(v as "project" | "camera" | "search")}
              className="flex min-h-0 flex-1 flex-col"
            >
              <div className="border-b border-[var(--zsx-border-subtle)] px-2 pt-2">
                <TabsList className="grid w-full grid-cols-3">
                  <TabsTrigger
                    value="project"
                    data-testid="studio-palette-tab-project"
                    className="px-1.5 text-[11px]"
                  >
                    {t("studioTabProject")}
                  </TabsTrigger>
                  <TabsTrigger
                    value="camera"
                    data-testid="studio-palette-tab-camera"
                    className="px-1.5 text-[11px]"
                  >
                    {t("studioTabCamera")}
                  </TabsTrigger>
                  <TabsTrigger
                    value="search"
                    data-testid="studio-palette-tab-search"
                    className="px-1.5 text-[11px]"
                  >
                    {t("studioTabSearch")}
                  </TabsTrigger>
                </TabsList>
              </div>

              <div className="border-b border-[var(--zsx-border-subtle)] p-2">
                <div className="relative flex items-center">
                  <Search
                    className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-[var(--zsx-text-muted)]"
                    aria-hidden="true"
                  />
                  <Input
                    type="search"
                    data-testid="studio-palette-search-input"
                    value={elementSearch}
                    onChange={(e) => setElementSearch(e.target.value)}
                    placeholder={t("studioElementsSearchPlaceholder")}
                    className="h-7 bg-[var(--zsx-bg-muted)] pl-7"
                  />
                </div>
              </div>

              {dropAlert && (
                <div
                  role="alert"
                  data-testid="studio-drop-guardrail-alert"
                  className="flex items-start gap-1.5 border-b border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2"
                >
                  <div className="min-w-0 flex-1">
                    <GuardrailBadge
                      mode="blocked"
                      locale={locale}
                      reason={`${dropAlert.ruleId}: ${dropAlert.message}`}
                    />
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setDropAlert(null)}
                    aria-label={t("closeLabel")}
                    className="h-5 w-5"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </Button>
                </div>
              )}

              <TabsContent
                value={paletteTab}
                data-testid={`studio-palette-${paletteTab}`}
                className="zsx-scroll flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto p-2"
              >
                {paletteTab === "project" &&
                  (project.characters.length > 0 ||
                    project.scenes.length > 0 ||
                    (project.styleBibleIds?.length ?? 0) > 0) && (
                    <div
                      data-testid="studio-project-packs"
                      className="mb-1 flex flex-col gap-1.5 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2 text-[11px]"
                    >
                      <div className="font-semibold text-[var(--zsx-text-secondary)]">
                        {t("studioProjectPacksTitle")}
                      </div>
                      {project.characters.map((ch) => {
                        const label = locale === "en-US" ? ch.name.en : ch.name.zh;
                        return (
                          <div
                            key={ch.id}
                            data-testid={`studio-project-char-${ch.id}`}
                            className="flex items-center justify-between gap-1.5 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-2 py-1"
                          >
                            <span className="truncate font-medium text-[var(--zsx-text-primary)]">
                              {label}
                            </span>
                            <Button
                              variant="outline"
                              size="xs"
                              disabled={!selectedShot}
                              data-testid={`wire-pack-${ch.id}`}
                              onClick={() =>
                                handleWireProjectPackToShot(ch.id, label, ch.elements, "subject")
                              }
                            >
                              {t("studioWireToShotBtn")}
                            </Button>
                          </div>
                        );
                      })}
                      {project.scenes.map((sc) => {
                        const label =
                          typeof sc.name === "string"
                            ? sc.name
                            : locale === "en-US"
                              ? sc.name.en
                              : sc.name.zh;
                        return (
                          <div
                            key={sc.id}
                            data-testid={`studio-project-scene-${sc.id}`}
                            className="flex items-center justify-between gap-1.5 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-2 py-1"
                          >
                            <span className="truncate font-medium text-[var(--zsx-text-primary)]">
                              {label}
                            </span>
                            <Button
                              variant="outline"
                              size="xs"
                              disabled={!selectedShot}
                              data-testid={`wire-pack-${sc.id}`}
                              onClick={() =>
                                handleWireProjectPackToShot(sc.id, label, sc.elements, "world")
                              }
                            >
                              {t("studioWireToShotBtn")}
                            </Button>
                          </div>
                        );
                      })}
                      {(project.styleBibleIds?.length ?? 0) > 0 && (
                        <div className="flex flex-wrap items-center gap-1 pt-0.5">
                          <span className="text-[10px] text-[var(--zsx-text-muted)]">
                            {t("studioStyleBibleTitle")}:
                          </span>
                          {project.styleBibleIds!.map((id) => {
                            const el = registry.getElement(id);
                            return (
                              <Badge key={id} variant="muted" className="text-[10px]">
                                {el ? (locale === "en-US" ? el.name.en : el.name.zh) : id}
                              </Badge>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                {paletteTab === "search" && elementSearch.trim().length === 0 ? (
                  <p className="rounded-lg border border-dashed border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-3 text-center text-xs leading-relaxed text-[var(--zsx-text-muted)]">
                    {t("studioSearchPromptHint")}
                  </p>
                ) : paletteElements.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-3 text-center text-xs leading-relaxed text-[var(--zsx-text-muted)]">
                    {paletteTab === "project" ? t("studioProjectEmpty") : t("studioSearchEmpty")}
                  </p>
                ) : (
                  paletteElements.map((el) => {
                    const verdict = dropVerdictByElement.get(el.id);
                    const isBlockedDrop = verdict !== undefined && !verdict.allowed;
                    const isForbidden =
                      isBlockedDrop && verdict.ruleId === "RECIPE_FORBID_VIOLATION";
                    const alreadyInShot = Boolean(selectedShot?.elements.includes(el.id));

                    return (
                      <div
                        key={el.id}
                        draggable={!isBlockedDrop}
                        data-studio-element-id={el.id}
                        onDragStart={(e) => {
                          if (isBlockedDrop) {
                            e.preventDefault();
                            return;
                          }
                          e.dataTransfer.setData(ZSX_ELEMENT_DRAG_MIME, el.id);
                          e.dataTransfer.effectAllowed = "copy";
                        }}
                        className={`flex flex-col gap-1.5 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2 text-xs transition-colors hover:border-[var(--zsx-border-strong)] ${
                          isBlockedDrop ? "opacity-45" : ""
                        }`}
                      >
                        <div className="flex items-start justify-between gap-1.5">
                          <div className="flex min-w-0 items-center gap-1">
                            <GripVertical
                              className={`h-3.5 w-3.5 shrink-0 text-[var(--zsx-text-muted)] ${
                                isBlockedDrop ? "cursor-not-allowed" : "cursor-grab"
                              }`}
                              aria-hidden="true"
                            />
                            <DimensionBadge dimension={el.dimension} />
                            <span className="truncate font-medium text-[var(--zsx-text-primary)]">
                              {locale === "en-US" ? el.name.en : el.name.zh}
                            </span>
                          </div>
                        </div>

                        {showSemanticIds && (
                          <div className="zsx-mono truncate text-[10px] text-[var(--zsx-text-muted)]">
                            {el.id}
                          </div>
                        )}

                        {(isForbidden || isBlockedDrop) && verdict && (
                          <GuardrailBadge
                            mode={isForbidden ? "forbid" : "blocked"}
                            locale={locale}
                            reason={verdict.reason ?? verdict.ruleId ?? t("forbiddenByRecipe")}
                          />
                        )}

                        <Button
                          variant="outline"
                          size="xs"
                          data-testid={`studio-add-el-${el.id}`}
                          disabled={!selectedShot || alreadyInShot || isBlockedDrop}
                          onClick={() => handleAddElementToSelectedShot(el.id)}
                        >
                          <Plus className="h-3 w-3" aria-hidden="true" />
                          <span>
                            {selectedShot
                              ? t("studioAddToShot")
                              : t("studioSelectShotFirst")}
                          </span>
                        </Button>
                      </div>
                    );
                  })
                )}
              </TabsContent>
            </Tabs>
          </aside>
        ))}

        {/* Center Storyboard Canvas / 3D Director Stage / Split View */}
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {hideToolbar && cameraSyncToast && (
            <div
              role="status"
              data-testid="studio-camera-sync-toast"
              className="pointer-events-none absolute right-3 top-3 z-20 inline-flex max-w-[320px] items-center gap-1 truncate rounded-md border border-[var(--zsx-dim-d3)] bg-[var(--zsx-bg-panel)] px-2.5 py-1 text-xs font-medium text-[var(--zsx-dim-d3)] shadow-sm"
              title={cameraSyncToast}
            >
              <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{cameraSyncToast}</span>
            </div>
          )}
          <div
            data-testid={
              stageMode === "split"
                ? "studio-split-pane"
                : stageMode === "stage3d"
                  ? "studio-stage3d-pane"
                  : undefined
            }
            className={
              stageMode === "split"
                ? "grid min-h-0 flex-1 grid-rows-2 gap-2 overflow-hidden p-2"
                : stageMode === "stage3d"
                  ? "flex min-h-0 flex-1 flex-col gap-2 overflow-hidden p-2"
                  : "flex min-h-0 flex-1 flex-col overflow-hidden"
            }
          >
            {/* Lazy-mounted persistent StoryboardCanvas: mounts only when visible (so fitView measures real dimensions) and stays reused across 2D/3D/Split */}
            {(hasMountedCanvas2D || stageMode !== "stage3d") && (
              <div
                key="shared-canvas2d-host"
                aria-hidden={stageMode === "stage3d" ? true : undefined}
                className={
                  stageMode === "stage3d"
                    ? "hidden"
                    : stageMode === "split"
                      ? "relative min-h-0 overflow-hidden rounded-xl border border-[var(--zsx-border-subtle)]"
                      : "relative min-h-0 flex-1 overflow-hidden"
                }
              >
                <HiddenAwarePane hidden={stageMode === "stage3d"}>
                  <StoryboardCanvas
                    projectId={project.id}
                    shots={project.shots}
                    defaultSpecs={project.defaultSpecs}
                    narrativeScenes={project.narrativeScenes}
                    sharedAssets={sharedAssets}
                    edges={canvasEdges}
                    shotPositions={shotPositions}
                    shotReadinessById={shotReadinessById}
                    shotThumbnailsById={shotThumbnailsById}
                    playingShotId={isPlaying ? playingShotId : null}
                    selectedShotId={selectedShotId}
                    selectedAssetId={selectedAssetId}
                    registry={registry}
                    locale={locale}
                    showSemanticIds={showSemanticIds}
                    colorMode={colorMode}
                    canUndoReorder={Boolean(previousShotOrder && previousShotOrder.length > 0)}
                    onSelectShot={handleSelectShot}
                    onSelectAsset={handleSelectAsset}
                    onShotsChange={(nextShots) => {
                      updateProject((prev) => ({
                        ...prev,
                        shots: nextShots,
                      }));
                    }}
                    onSharedAssetsChange={handleSharedAssetsChange}
                    onEdgesChange={handleCanvasEdgesChange}
                    onShotPositionsChange={handleShotPositionsChange}
                    onAddSharedAsset={handleCanvasAddSharedAsset}
                    onAddNarrativeScene={handleAddNarrativeScene}
                    onRequestApplyCanvasOrder={handleRequestApplyCanvasOrder}
                    onUndoReorder={handleUndoReorder}
                    onAddElementToShot={() => {
                      setDropAlert(null);
                    }}
                    onGuardrailBlocked={(issue) => {
                      setDropAlert(issue);
                    }}
                    onCopyShotPrompt={(shotId) => void handleCopyShotPrompt(shotId)}
                    onDuplicateShot={handleDuplicateShot}
                    onDeleteShot={handleDeleteShot}
                    onOpenShotStage3D={handleOpenShotStage3D}
                    onDoubleClickShot={(shotId) => {
                      handleSelectShot(shotId);
                      setFocusedShotId(shotId);
                    }}
                  />
                </HiddenAwarePane>
              </div>
            )}

            {stageMode === "stage3d" && project.shots.length > 0 && (
              <div
                key="stage3d-shot-switcher-bar"
                data-testid="stage3d-shot-switcher"
                className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-2.5 py-1.5 text-xs"
              >
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-medium text-[var(--zsx-text-secondary)]">
                    {t("studioStage3DShotSwitcherLabel")}
                  </span>
                  <Button
                    variant="outline"
                    size="xs"
                    data-testid="stage3d-prev-shot-btn"
                    disabled={selectedShotIndex <= 0}
                    onClick={() => {
                      const prevShot = project.shots[selectedShotIndex - 1];
                      if (prevShot) handleSelectShot(prevShot.id);
                    }}
                  >
                    <ChevronLeft className="h-3 w-3" aria-hidden="true" />
                    <span>{t("studioStage3DPrevShot")}</span>
                  </Button>
                  <Select
                    value={selectedShot?.id ?? ""}
                    onValueChange={(val) => handleSelectShot(val)}
                  >
                    <SelectTrigger
                      data-testid="stage3d-shot-select"
                      className="h-7 min-w-[180px] bg-[var(--zsx-bg-elevated)] text-xs"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {project.shots.map((shot, idx) => (
                        <SelectItem key={shot.id} value={shot.id}>
                          #{idx + 1} · {getShotTitle(shot, locale)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    variant="outline"
                    size="xs"
                    data-testid="stage3d-next-shot-btn"
                    disabled={selectedShotIndex < 0 || selectedShotIndex >= project.shots.length - 1}
                    onClick={() => {
                      const nextShot = project.shots[selectedShotIndex + 1];
                      if (nextShot) handleSelectShot(nextShot.id);
                    }}
                  >
                    <span>{t("studioStage3DNextShot")}</span>
                    <ChevronRight className="h-3 w-3" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            )}

            {/* Lazy-mounted persistent Stage3D host reused across stage3d / split / canvas2d (<= 1 live WebGL context) */}
            {(hasMountedStage3D || stageMode !== "canvas2d") && (
              <div
                key="shared-stage3d-host"
                aria-hidden={stageMode === "canvas2d" ? true : undefined}
                className={
                  stageMode === "canvas2d"
                    ? "hidden"
                    : stageMode === "split"
                      ? "zsx-scroll min-h-0 overflow-y-auto"
                      : "flex min-h-0 flex-1 flex-col"
                }
              >
                <HiddenAwarePane hidden={stageMode === "canvas2d"}>
                  {selectedShot ? (
                    <Suspense fallback={stage3dSuspenseFallback}>
                      <LazyStage3DViewport
                        shotId={selectedShot.id}
                        actors={stageActors}
                        cameraPath={activeCameraPath}
                        previewTimeSec={stagePreviewTimeSec}
                        aspectRatio={currentStudioAspect}
                        locale={locale === "zh-CN" ? "zh" : "en"}
                        selectedPresetId={matchedPresetId}
                        previousShotEndState={previousShotEndState}
                        isPlaying={stageMode !== "canvas2d" && isPlaying}
                        onActorsChange={handleStageActorsChange}
                        onCameraPathChange={handleCameraPathChange}
                        onPreviewTimeChange={handleStagePreviewTimeChange}
                        onApplyCameraElements={handleApplyCameraElements}
                        onExportControlPack={handleExportControlPack}
                        onBindControlPackToShot={handleBindControlPackToShot}
                        actorExpressions={derivedShotExpressions?.actorExpressions}
                        reservedActorIds={reservedActorIds}
                        className={stageMode === "stage3d" ? "h-full min-h-0 flex-1" : undefined}
                      />
                    </Suspense>
                  ) : (
                    <div
                      className={
                        stageMode === "split"
                          ? "flex h-full min-h-[180px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-4 text-center"
                          : "flex h-full min-h-[240px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-6 text-center"
                      }
                    >
                      <Box
                        className={
                          stageMode === "split"
                            ? "h-5 w-5 text-[var(--zsx-text-muted)]"
                            : "h-6 w-6 text-[var(--zsx-text-muted)]"
                        }
                        aria-hidden="true"
                      />
                      <p className="text-xs text-[var(--zsx-text-secondary)]">
                        {t("studioStageSelectShotHint")}
                      </p>
                    </div>
                  )}
                </HiddenAwarePane>
              </div>
            )}
          </div>
        </div>

        {/* Right Differentiated Inspector (360px) */}
        <aside
          aria-label={t("studioInspectorTitle")}
          data-testid="studio-inspector"
          className="zsx-scroll flex w-[360px] shrink-0 flex-col overflow-y-auto border-l border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)]"
        >
          {selectedAsset && !selectedShot ? (
            selectedAsset.kind === "image" ? (
              <div
                data-testid="studio-image-inspector"
                className="flex flex-col gap-3.5 p-3"
              >
                <div className="flex items-center justify-between gap-2 border-b border-[var(--zsx-border-subtle)] pb-2.5">
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
                      {t("studioImageInspectorTitle")}
                    </div>
                    <div className="truncate text-sm font-semibold text-[var(--zsx-text-primary)]">
                      {selectedAsset.label}
                    </div>
                  </div>
                  {showSemanticIds && (
                    <Badge variant="muted" className="zsx-mono text-[10px]">
                      {selectedAsset.id}
                    </Badge>
                  )}
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="zsx-studio-image-label"
                    className="text-[11px] font-medium text-[var(--zsx-text-secondary)]"
                  >
                    {t("studioAssetLabelField")}
                  </label>
                  <Input
                    id="zsx-studio-image-label"
                    data-testid="studio-image-label-input"
                    disabled={frozenAsset}
                    value={selectedAsset.label}
                    onChange={(e) =>
                      updateSelectedAsset(selectedAsset.id, (asset) => ({
                        ...asset,
                        label: e.target.value,
                      }))
                    }
                    className="h-8 bg-[var(--zsx-bg-elevated)] text-xs"
                  />
                </div>

                {isRenderableThumbnailUri(selectedAsset.imageUri) && (
                    <div className="aspect-video overflow-hidden rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-muted)]">
                      <img
                        src={selectedAsset.imageUri}
                        alt={selectedAsset.label}
                        className="h-full w-full object-cover"
                      />
                    </div>
                  )}

                <div className="flex flex-col gap-1.5">
                  <input
                    ref={imageUploadInputRef}
                    type="file"
                    accept="image/*"
                    data-testid="studio-image-file-input"
                    disabled={frozenAsset}
                    className="hidden"
                    onChange={(e) => handleImageFileChange(selectedAsset.id, e)}
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={frozenAsset}
                    onClick={() => imageUploadInputRef.current?.click()}
                  >
                    <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t("studioImageUploadBtn")}</span>
                  </Button>
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="zsx-studio-image-uri"
                    className="text-[11px] font-medium text-[var(--zsx-text-secondary)]"
                  >
                    {t("studioImageUriField")}
                  </label>
                  <Input
                    id="zsx-studio-image-uri"
                    data-testid="studio-image-uri-input"
                    disabled={frozenAsset}
                    value={selectedAsset.imageUri ?? ""}
                    onChange={(e) =>
                      updateSelectedAsset(selectedAsset.id, (asset) => ({
                        ...asset,
                        imageUri: e.target.value,
                      }))
                    }
                    className="zsx-mono h-8 bg-[var(--zsx-bg-elevated)] text-xs"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-medium text-[var(--zsx-text-secondary)]">
                    {t("studioImagePortRoleField")}
                  </span>
                  {(() => {
                    const outgoing = canvasEdges.filter((e) => e.source === selectedAsset.id);
                    if (outgoing.length === 0) {
                      return (
                        <p className="rounded-md border border-dashed border-[var(--zsx-border-subtle)] p-2 text-[11px] text-[var(--zsx-text-muted)]">
                          {t("studioImageNoConnections")}
                        </p>
                      );
                    }
                    return outgoing.map((edge) => {
                      const targetShot = project.shots.find((s) => s.id === edge.target);
                      const roleValue =
                        edge.portType === "first_frame" || edge.portType === "last_frame"
                          ? edge.portType
                          : "ref_image";
                      return (
                        <div
                          key={edge.id}
                          className="flex items-center justify-between gap-2 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2"
                        >
                          <span className="truncate text-xs text-[var(--zsx-text-primary)]">
                            {targetShot ? getShotTitle(targetShot, locale) : edge.target}
                          </span>
                          <Select
                            value={roleValue}
                            disabled={targetShot?.finalized}
                            onValueChange={(val) =>
                              handleImageEdgePortChange(
                                edge.id,
                                val as "first_frame" | "last_frame" | "ref_image",
                              )
                            }
                          >
                            <SelectTrigger className="h-7 w-28 text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="first_frame">{t("portType.first_frame")}</SelectItem>
                              <SelectItem value="last_frame">{t("portType.last_frame")}</SelectItem>
                              <SelectItem value="ref_image">{t("portType.ref_image")}</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                      );
                    });
                  })()}
                </div>

                <Button
                  variant="danger"
                  size="sm"
                  data-testid="studio-delete-asset-btn"
                  disabled={!canDetach}
                  onClick={() => handleDeleteAsset(selectedAsset.id)}
                >
                  {frozenAsset ? <Unlink className="h-3.5 w-3.5" aria-hidden="true" /> : <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />}
                  <span>{assetRemovalLabel}</span>
                </Button>
              </div>
            ) : (
              <div
                data-testid="studio-asset-inspector"
                className="flex flex-col gap-3.5 p-3"
              >
                <div className="flex items-center justify-between gap-2 border-b border-[var(--zsx-border-subtle)] pb-2.5">
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
                      {t("studioAssetInspectorTitle")}
                    </div>
                    <div className="truncate text-sm font-semibold text-[var(--zsx-text-primary)]">
                      {selectedAsset.label}
                    </div>
                  </div>
                  <Badge variant="accent" className="zsx-mono shrink-0 text-[10px]">
                    {t("studioConnectedShotsCount", {
                      count: canvasEdges.filter((e) => e.source === selectedAsset.id).length,
                    })}
                  </Badge>
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="zsx-studio-asset-label"
                    className="text-[11px] font-medium text-[var(--zsx-text-secondary)]"
                  >
                    {t("studioAssetLabelField")}
                  </label>
                  <Input
                    id="zsx-studio-asset-label"
                    data-testid="studio-asset-label-input"
                    value={selectedAsset.label}
                    onChange={(e) =>
                      updateSelectedAsset(selectedAsset.id, (asset) => ({
                        ...asset,
                        label: e.target.value,
                      }))
                    }
                    className="h-8 bg-[var(--zsx-bg-elevated)] text-xs"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-medium text-[var(--zsx-text-secondary)]">
                    {t("studioAssetElementsLabel")} ({selectedAsset.elementIds?.length ?? 0})
                  </span>
                  {selectedAsset.elementIds && selectedAsset.elementIds.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {selectedAsset.elementIds.map((elId) => {
                        const el = registry.getElement(elId);
                        return (
                          <span
                            key={elId}
                            className="inline-flex items-center gap-1 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-1.5 py-0.5 text-[11px] text-[var(--zsx-text-primary)]"
                          >
                            {el && <DimensionBadge dimension={el.dimension} />}
                            <span className="max-w-[160px] truncate">
                              {el ? (locale === "en-US" ? el.name.en : el.name.zh) : elId}
                            </span>
                            <button
                              type="button"
                              data-testid={`studio-asset-remove-el-${elId}`}
                              aria-label={t("removeElementAria", { id: elId })}
                              onClick={() =>
                                updateSelectedAsset(selectedAsset.id, (asset) => ({
                                  ...asset,
                                  elementIds: (asset.elementIds ?? []).filter(
                                    (item) => item !== elId,
                                  ),
                                }))
                              }
                              className="rounded p-0.5 text-[var(--zsx-text-muted)] hover:bg-[var(--zsx-bg-muted)] hover:text-[var(--zsx-text-primary)]"
                            >
                              <X className="h-3 w-3" aria-hidden="true" />
                            </button>
                          </span>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="rounded-md border border-dashed border-[var(--zsx-border-subtle)] p-2 text-[11px] text-[var(--zsx-text-muted)]">
                      {t("studioAssetNoElements")}
                    </p>
                  )}
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="relative flex items-center">
                    <Search
                      className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-[var(--zsx-text-muted)]"
                      aria-hidden="true"
                    />
                    <Input
                      type="search"
                      data-testid="studio-asset-el-search"
                      value={assetElSearch}
                      onChange={(e) => setAssetElSearch(e.target.value)}
                      placeholder={t("studioAssetSearchPlaceholder")}
                      className="h-7 bg-[var(--zsx-bg-muted)] pl-7 text-xs"
                    />
                  </div>
                  <div className="zsx-scroll flex max-h-48 flex-col gap-1 overflow-y-auto rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-1.5">
                    {assetPickerElements.map((el) => {
                      const alreadyAdded = Boolean(selectedAsset.elementIds?.includes(el.id));
                      return (
                        <button
                          key={el.id}
                          type="button"
                          data-testid={`studio-asset-add-el-${el.id}`}
                          disabled={alreadyAdded}
                          onClick={() =>
                            updateSelectedAsset(selectedAsset.id, (asset) => ({
                              ...asset,
                              elementIds: [...(asset.elementIds ?? []), el.id],
                            }))
                          }
                          className="flex items-center justify-between gap-2 rounded px-2 py-1 text-left text-xs transition-colors hover:bg-[var(--zsx-bg-muted)] disabled:opacity-45"
                        >
                          <span className="flex min-w-0 items-center gap-1.5">
                            <DimensionBadge dimension={el.dimension} />
                            <span className="truncate text-[var(--zsx-text-primary)]">
                              {locale === "en-US" ? el.name.en : el.name.zh}
                            </span>
                          </span>
                          <Plus className="h-3 w-3 shrink-0 text-[var(--zsx-accent)]" aria-hidden="true" />
                        </button>
                      );
                    })}
                  </div>
                </div>

                <Button
                  variant="danger"
                  size="sm"
                  data-testid="studio-delete-asset-btn"
                  disabled={!canDetach}
                  onClick={() => handleDeleteAsset(selectedAsset.id)}
                >
                  {frozenAsset ? <Unlink className="h-3.5 w-3.5" aria-hidden="true" /> : <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />}
                  <span>{assetRemovalLabel}</span>
                </Button>
              </div>
            )
          ) : !selectedShot || !effectiveCompileResult ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
              <Sparkles className="h-6 w-6 text-[var(--zsx-text-muted)]" aria-hidden="true" />
              <h2 className="text-xs font-semibold text-[var(--zsx-text-primary)]">
                {t("studioNoShotSelectedTitle")}
              </h2>
              <p className="text-xs leading-relaxed text-[var(--zsx-text-secondary)]">
                {t("studioNoShotSelectedHint")}
              </p>
            </div>
          ) : (
            <div className="flex flex-col">
              {/* Shot Header & Quick Recipe / D4 Controls */}
              <div className="flex flex-col gap-3 border-b border-[var(--zsx-border-subtle)] p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
                      {t("studioInspectorTitle")}
                    </div>
                    <div className="truncate text-sm font-semibold text-[var(--zsx-text-primary)]">
                      {getShotTitle(selectedShot, locale)}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {showSemanticIds && (
                      <Badge variant="muted" className="zsx-mono text-[11px]">
                        {selectedShot.id}
                      </Badge>
                    )}
                    <Badge
                      variant="accent"
                      data-testid="studio-shot-duration-badge"
                      className="zsx-mono text-[11px] font-semibold"
                    >
                      {selectedShot.durationSec}s
                    </Badge>
                  </div>
                </div>

                {/* Narrative Scene Assignment (Independent from reusable SceneSpec) */}
                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="zsx-studio-narrative-scene"
                      className="text-[11px] font-medium text-[var(--zsx-text-secondary)]"
                    >
                      {t("studioNarrativeSceneLabel")}
                    </label>
                    <button
                      type="button"
                      data-testid="studio-inspector-add-scene-btn"
                      onClick={handleAddNarrativeScene}
                      className="text-[10px] font-medium text-[var(--zsx-accent)] hover:underline"
                    >
                      {t("studioAddNarrativeSceneBtn")}
                    </button>
                  </div>
                  <Select
                    value={selectedShot.narrativeSceneId ?? UNASSIGNED_SCENE_VALUE}
                    onValueChange={(val) =>
                      handleChangeShotNarrativeScene(
                        selectedShot.id,
                        val === UNASSIGNED_SCENE_VALUE ? undefined : val,
                      )
                    }
                  >
                    <SelectTrigger
                      id="zsx-studio-narrative-scene"
                      data-testid="studio-narrative-scene-select"
                      className="h-8 bg-[var(--zsx-bg-elevated)] text-xs"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={UNASSIGNED_SCENE_VALUE}>
                        {t("studioNarrativeSceneUnassigned")}
                      </SelectItem>
                      {(project.narrativeScenes ?? []).map((group) => (
                        <SelectItem key={group.id} value={group.id}>
                          {typeof group.name === "string"
                            ? group.name
                            : locale === "en-US"
                              ? group.name.en
                              : group.name.zh}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {/* Recipe Switcher */}
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="zsx-studio-recipe"
                    className="text-[11px] font-medium text-[var(--zsx-text-secondary)]"
                  >
                    {t("studioRecipeLabel")}
                  </label>
                  <Select
                    value={selectedShot.recipeId ?? NO_RECIPE_VALUE}
                    onValueChange={(val) =>
                      handleShotRecipeChange(val === NO_RECIPE_VALUE ? "" : val)
                    }
                  >
                    <SelectTrigger
                      id="zsx-studio-recipe"
                      data-testid="studio-recipe-select"
                      data-value={selectedShot.recipeId ?? ""}
                      className="h-8 bg-[var(--zsx-bg-elevated)] text-xs"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NO_RECIPE_VALUE}>{t("studioNoRecipe")}</SelectItem>
                      {recipes.map((recipe) => (
                        <SelectItem key={recipe.id} value={recipe.id}>
                          {locale === "en-US" ? recipe.name.en : recipe.name.zh} ({recipe.id})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {selectedShot.recipeIds?.map(id => (
                  <Button key={id} size="xs" variant="outline" disabled={selectedShot.finalized}
                    onClick={() => updateSelectedShot(shot => ({ ...shot, recipeIds: shot.recipeIds?.filter(other => other !== id) }), "preserve")}>
                    {id} · {locale === "en-US" ? "Remove" : "移除"}
                  </Button>
                ))}
                {recipeSlots.map(slot => {
                  if (slot === "frame_a" || slot === "frame_b" || slot === "first_frame" || slot === "reference_image") return null;
                  const labels = {
                    outfit: ["目标服饰", "Target outfit"], scene: ["目标场景", "Target scene"],
                    world: ["目标世界", "Target world"], new_form: ["新形态", "New form"],
                    scene_b: ["转场终点", "Destination"], audio: ["口型音频", "Lip-sync audio"],
                    ref_video: ["动作或原片视频", "Reference video"],
                  };
                  return (
                    <label key={slot} className="flex flex-col gap-1 text-xs">
                      {labels[slot][locale === "en-US" ? 1 : 0]}
                      {slot === "ref_video" || slot === "audio" ? (
                        <select className="rounded border bg-[var(--zsx-bg-elevated)] p-1"
                          data-testid={"recipe-" + slot} disabled={selectedShot.finalized}
                          value={selectedShot.recipeMedia?.[slot] ?? ""}
                          onChange={event => {
                            const value = event.currentTarget.value;
                            updateSelectedShot(shot => ({ ...shot, recipeMedia: { ...shot.recipeMedia, [slot]: value || undefined } }), "preserve");
                          }}>
                          <option value="">{locale === "en-US" ? "Choose project media" : "选择工程素材"}</option>
                          {project.mediaAssets?.filter(asset => asset.kind === (slot === "audio" ? "audio" : "video"))
                            .map(asset => <option key={asset.id} value={asset.id}>{asset.id} · {asset.license_status ?? "?"}</option>)}
                        </select>
                      ) : (
                        <input className="rounded border bg-[var(--zsx-bg-elevated)] p-1"
                          data-testid={"recipe-" + slot} disabled={selectedShot.finalized}
                          value={selectedShot.recipeInputs?.[slot] ?? ""}
                          onChange={event => {
                            const value = event.currentTarget.value;
                            updateSelectedShot(shot => ({ ...shot, recipeInputs: { ...shot.recipeInputs, [slot]: value } }), "preserve");
                          }} />
                      )}
                    </label>
                  );
                })}

                {/* D4 Aspect Ratio & Input Mode (respects FORCE_LOCK) */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="zsx-studio-aspect"
                        className="text-[11px] font-medium text-[var(--zsx-text-secondary)]"
                      >
                        {t("d4AspectRatio")}
                      </label>
                      {lockedAspect && (
                        <Lock
                          className="h-3 w-3 text-[var(--zsx-lock)]"
                          aria-hidden="true"
                        />
                      )}
                    </div>
                    <Select
                      value={currentStudioAspect}
                      disabled={Boolean(lockedAspect)}
                      onValueChange={(val) => handleShotSpecsPatch({ aspect_ratio: val })}
                    >
                      <SelectTrigger
                        id="zsx-studio-aspect"
                        data-testid="studio-d4-aspect"
                        data-value={currentStudioAspect}
                        disabled={Boolean(lockedAspect)}
                        className="zsx-mono h-8 bg-[var(--zsx-bg-elevated)] text-xs"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {ASPECT_RATIO_OPTIONS.map((ratio) => (
                          <SelectItem key={ratio} value={ratio}>
                            {ratio === "adaptive" ? t("aspectRatioAdaptive") : ratio}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex flex-col gap-1">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="zsx-studio-mode"
                        className="text-[11px] font-medium text-[var(--zsx-text-secondary)]"
                      >
                        {t("d4InputMode")}
                      </label>
                      {lockedInputMode && (
                        <Lock
                          className="h-3 w-3 text-[var(--zsx-lock)]"
                          aria-hidden="true"
                        />
                      )}
                    </div>
                    <Select
                      value={currentStudioMode}
                      disabled={Boolean(lockedInputMode)}
                      onValueChange={(val) =>
                        handleShotSpecsPatch({ input_mode: val as InputMode })
                      }
                    >
                      <SelectTrigger
                        id="zsx-studio-mode"
                        data-testid="studio-d4-mode"
                        data-value={currentStudioMode}
                        disabled={Boolean(lockedInputMode)}
                        className="zsx-mono h-8 bg-[var(--zsx-bg-elevated)] text-xs"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {INPUT_MODE_OPTIONS.map((mode) => (
                          <SelectItem key={mode} value={mode}>
                            {t(`inputMode.${mode}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {(lockedAspect || lockedInputMode) && (
                  <GuardrailBadge
                    mode="force_lock"
                    locale={locale}
                    reason={t("lockedByRecipeDetail", { details: studioLockDetails })}
                  />
                )}
              </div>

              <section
                data-testid="studio-linked-assets"
                className="flex flex-col gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--zsx-text-primary)]">
                    <Link2 className="h-3.5 w-3.5 text-[var(--zsx-accent)]" aria-hidden="true" />
                    <span>{t("studioLinkedAssetsTitle")}</span>
                    <Badge variant="muted" className="zsx-mono text-[10px]">
                      {resolvedBindings?.linkedAssets.length ?? 0}
                    </Badge>
                  </div>
                  <Button
                    variant="outline"
                    size="xs"
                    data-testid="studio-quick-link-ref-btn"
                    onClick={handleQuickLinkReferenceImage}
                    className="text-[11px]"
                  >
                    <ImagePlus className="h-3 w-3 text-[var(--zsx-accent)]" aria-hidden="true" />
                    <span>{t("studioQuickLinkRefBtn")}</span>
                  </Button>
                </div>

                {resolvedBindings && resolvedBindings.linkedAssets.length > 0 ? (
                  <ul className="flex flex-col gap-1.5">
                    {resolvedBindings.linkedAssets.map((item) => (
                      <li
                        key={item.edgeId}
                        data-testid={`linked-asset-${item.assetId}`}
                        className="flex items-center justify-between gap-2 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-2 py-1 text-[11px]"
                      >
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate font-medium text-[var(--zsx-text-primary)]">
                            {item.label}
                          </span>
                          <Badge variant="muted" className="zsx-mono shrink-0 text-[10px]">
                            {t(`portType.${item.referenceRole ?? item.portType}`)}
                          </Badge>
                          {item.needsRebind && (
                            <Badge
                              variant="warning"
                              data-testid={`linked-asset-rebind-${item.assetId}`}
                              className="shrink-0 text-[10px]"
                            >
                              {t("studioNeedsRebindBadge")}
                            </Badge>
                          )}
                          {item.addedElementCount > 0 && (
                            <span className="zsx-mono shrink-0 text-[10px] text-[var(--zsx-accent)]">
                              +{item.addedElementCount}
                            </span>
                          )}
                        </div>
                        {(() => {
                          const asset = project.canvasBindings?.assets.find(a => a.id === item.assetId);
                          if (asset?.kind !== "image" || !asset.imageUri) return null;
                          const fixed = asset.license_status === "restricted" || selectedShot.finalized;
                          const en = locale === "en-US";
                          return (
                            <select
                              aria-label={(en ? "License for this use " : "本次用途的授权 ") + asset.label}
                              data-testid="linked-image-license"
                              className="min-w-0 max-w-32 rounded border bg-[var(--zsx-bg-panel)] text-xs"
                              disabled={fixed}
                              value={asset.license_status ?? "unknown"}
                              onChange={event => {
                                const status = event.currentTarget.value;
                                if (status !== "unknown" && status !== "unverified" && status !== "verified" && status !== "restricted") return;
                                const uri = asset.imageUri!;
                                const sha256 = contentSha256OfDataUrl(uri);
                                updateSelectedAsset(asset.id, current => ({
                                  ...current, license_status: status, version: asset.version ?? "1",
                                  source: asset.source ?? (uri.startsWith("data:") ? "embedded" : "url"),
                                  ...(sha256 ? { sha256 } : {}),
                                }));
                              }}
                            >
                              <option value="unknown">{en ? "License unknown" : "授权未知"}</option>
                              <option value="unverified">{en ? "To verify" : "待核实"}</option>
                              <option value="verified">{en ? "License verified" : "本用途授权已核实"}</option>
                              <option value="restricted">{en ? "Restricted" : "受限"}</option>
                            </select>
                          );
                        })()}
                        <Button
                          variant="ghost"
                          size="xs"
                          data-testid={`unlink-edge-${item.edgeId}`}
                          disabled={selectedShot.finalized}
                          aria-label={`${t("studioUnlinkAsset")}: ${item.label}`}
                          onClick={() => handleUnlinkCanvasEdge(item.edgeId)}
                          className="h-5 px-1.5 text-[10px] text-[var(--zsx-text-muted)] hover:text-[var(--zsx-blocked)]"
                        >
                          <Unlink className="h-3 w-3" aria-hidden="true" />
                          <span>{t("studioUnlinkAsset")}</span>
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[11px] text-[var(--zsx-text-muted)]">
                    {t("studioLinkedAssetsEmpty")}
                  </p>
                )}
              </section>

              <div className="p-3 pt-0">
                {placements.length > 1 && <label className="mb-2 flex items-center justify-between gap-2 text-xs">
                  {locale === "en-US" ? "Timeline clip" : "时间线片段"}
                  <select data-testid="studio-clip-select" value={selectedClipId}
                    className="max-w-52 rounded border bg-[var(--zsx-bg-elevated)] p-1.5"
                    onChange={event => { setChosenClipId(event.target.value); handleSelectShot(selectedShot.id, event.target.value); }}>
                    {placements.map((clip, index) => <option value={clip.clipId} key={clip.clipId}>
                      #{index + 1} · {clip.startSec}s → {clip.startSec + clip.durationSec}s · {clip.durationSec}s
                    </option>)}
                  </select>
                </label>}
                <ShotDirectorControls
                  shot={fastDirectorShot ?? selectedShot}
                  currentMode={currentStudioMode}
                  linkedAssets={resolvedBindings?.linkedAssets ?? []}
                  canInheritPrevFrame={selectedShotIndex > 0}
                  transitionIn={
                    selectedClip?.transitionIn
                  }
                  onPatchSpecs={handleShotSpecsPatch}
                  onBindFrameSlot={handleBindFrameSlot}
                  onInheritPrevShotFrame={handleInheritPrevShotFrame}
                  onUpdateDialogue={handleUpdateDialogue}
                  onChangeTransitionIn={handleChangeTransitionIn}
                  onSaveRetake={handleSaveRetake}
                  onRestoreRetake={handleRestoreRetake}
                  onDeleteRetake={handleDeleteRetake}
                  testIdPrefix="studio"
                />
              </div>

              {/* Subject Group & Facial Expression Provenance / Binding Controls */}
              {derivedShotExpressions &&
                (derivedShotExpressions.groupRows.length > 0 ||
                  derivedShotExpressions.unassignedExpressionIds.length > 0 ||
                  derivedShotExpressions.packInheritedInFlatIds.length > 0 ||
                  expressionEditNotice !== null) && (
                  <section
                    data-testid="studio-expression-bindings"
                    aria-label={t("studioExprBindingsTitle")}
                    className="mx-3 mb-3 flex flex-col gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--zsx-text-primary)]">
                        {t("studioExprBindingsTitle")}
                      </span>
                      <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                        {derivedShotExpressions.hasExplicitGroups
                          ? t("studioExprSourceGroup")
                          : t("studioExprSourcePack")}
                      </Badge>
                    </div>

                    {expressionEditNotice && (
                      <p
                        role="status"
                        data-testid="studio-expression-notice"
                        className="rounded border border-[var(--zsx-warning)]/50 bg-[var(--zsx-warning-soft)] px-2 py-1 text-[11px] text-[var(--zsx-warning)]"
                      >
                        {expressionEditNotice}
                      </p>
                    )}

                    {derivedShotExpressions.groupRows.map((row) => {
                      const matchedActor = row.binding.actor
                        ? stageActors.find((a) => a.id === row.binding.actor!.actorId)
                        : undefined;
                      const statusText = (() => {
                        switch (row.binding.status) {
                          case "matched_actor_id":
                          case "matched_pack_id":
                            return t("studioExprBoundTo", {
                              actor: matchedActor?.name ?? row.binding.actor!.actorId,
                            });
                          case "actor_not_found":
                            return t("studioExprStatusActorNotFound", {
                              actor: row.actorId ?? row.groupId,
                            });
                          case "key_conflict":
                            return t("studioExprStatusKeyConflict");
                          case "ambiguous_binding":
                            return t("studioExprStatusAmbiguous");
                          case "duplicate_actor_id":
                            return t("studioExprStatusDuplicate");
                          case "unresolved":
                          default:
                            return t("studioExprStatusUnresolved");
                        }
                      })();
                      const isMatched =
                        row.binding.status === "matched_actor_id" ||
                        row.binding.status === "matched_pack_id";
                      return (
                        <div
                          key={`${row.groupId}-${row.groupIndex}`}
                          data-testid={`expr-group-row-${row.groupId}`}
                          className="flex flex-col gap-1.5 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1">
                            <span className="font-medium text-[var(--zsx-text-primary)]">
                              {matchedActor?.name ?? row.actorId ?? row.groupId}
                            </span>
                            <span
                              className={
                                isMatched
                                  ? "text-[10px] text-[var(--zsx-text-secondary)]"
                                  : "text-[10px] font-medium text-[var(--zsx-warning)]"
                              }
                            >
                              {statusText}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <label
                              htmlFor={`expr-mode-${row.groupId}`}
                              className="text-[10px] text-[var(--zsx-text-secondary)]"
                            >
                              {t("studioExprModeLabel")}
                            </label>
                            <select
                              id={`expr-mode-${row.groupId}`}
                              data-testid={`expr-mode-${row.groupId}`}
                              aria-label={`${t("studioExprModeLabel")}: ${row.groupId}`}
                              value={
                                selectedShot?.subjectGroups?.find((g) => g.id === row.groupId)
                                  ?.expressionMode ?? "inherit"
                              }
                              onChange={(e) =>
                                handleSetGroupExpressionMode(
                                  row.groupIndex,
                                  e.target.value as NonNullable<ShotSubjectGroup["expressionMode"]>,
                                )
                              }
                              className="rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-1.5 py-0.5 text-[11px] text-[var(--zsx-text-primary)]"
                            >
                              <option value="inherit">{t("studioExprModeInherit")}</option>
                              <option value="override">{t("studioExprModeOverride")}</option>
                              <option value="clear">{t("studioExprModeClear")}</option>
                              <option value="neutral">{t("studioExprModeNeutral")}</option>
                            </select>
                          </div>

                          {!isMatched && stageActors.length > 0 && (
                            <select
                              data-testid={`bind-group-actor-${row.groupId}`}
                              aria-label={`${t("studioExprBindToActor")}: ${row.groupId}`}
                              value=""
                              onChange={(e) => {
                                const val = e.target.value;
                                if (val) {
                                  handleBindGroupToActor(row.groupIndex, val);
                                }
                              }}
                              className="rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-1.5 py-1 text-[11px] text-[var(--zsx-text-primary)]"
                            >
                              <option value="">{t("studioExprBindActorPlaceholder")}</option>
                              {stageActors.map((actor) => (
                                <option key={actor.id} value={actor.id}>
                                  {actor.name ?? actor.id} ({actor.id})
                                </option>
                              ))}
                            </select>
                          )}

                          {row.expressionIds.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {row.expressionIds.map((exprId) => {
                                const el = registry.getElement(exprId);
                                const label = el
                                  ? locale === "en-US"
                                    ? el.name.en
                                    : el.name.zh
                                  : exprId;
                                return (
                                  <span
                                    key={exprId}
                                    className="inline-flex items-center gap-1 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-1.5 py-0.5 text-[11px]"
                                  >
                                    <span>{label}</span>
                                    <button
                                      type="button"
                                      data-testid={`remove-group-expr-${row.groupIndex}-${exprId}`}
                                      aria-label={`${t("studioExprRemoveFromActor")}: ${label}`}
                                      onClick={() =>
                                        handleRemoveExpressionFromGroup(row.groupIndex, exprId)
                                      }
                                      className="rounded p-0.5 text-[var(--zsx-text-muted)] hover:text-[var(--zsx-blocked)]"
                                    >
                                      <X className="h-2.5 w-2.5" aria-hidden="true" />
                                    </button>
                                  </span>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {derivedShotExpressions.packInheritedInFlatIds.length > 0 && (
                      <div
                        data-testid="studio-expr-pack-inherited-notice"
                        className="rounded border border-[var(--zsx-warning)]/40 bg-[var(--zsx-warning-soft)] px-2 py-1 text-[11px] text-[var(--zsx-warning)]"
                      >
                        <p>{t("studioExprPackInheritedNotice")}</p>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {derivedShotExpressions.packInheritedInFlatIds.map((exprId) => {
                            const el = registry.getElement(exprId);
                            return (
                              <code key={exprId} className="zsx-mono text-[10px]">
                                {el ? (locale === "en-US" ? el.name.en : el.name.zh) : exprId}
                              </code>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {derivedShotExpressions.unassignedExpressionIds.length > 0 && (
                      <div
                        data-testid="studio-expr-unassigned-notice"
                        className="flex flex-col gap-1.5 rounded border border-[var(--zsx-border-strong)] bg-[var(--zsx-bg-panel)] p-2 text-[11px]"
                      >
                        <span className="text-[var(--zsx-text-secondary)]">
                          {t("studioExprFlatUnassignedNotice")}
                        </span>
                        {derivedShotExpressions.unassignedExpressionIds.map((exprId) => {
                          const el = registry.getElement(exprId);
                          const label = el
                            ? locale === "en-US"
                              ? el.name.en
                              : el.name.zh
                            : exprId;
                          return (
                            <div key={exprId} className="flex items-center justify-between gap-2">
                              <span className="truncate font-medium text-[var(--zsx-text-primary)]">
                                {label}
                              </span>
                              {stageActors.length > 0 && (
                                <select
                                  data-testid={`assign-flat-expr-${exprId}`}
                                  aria-label={`${t("studioExprBindToActor")}: ${label}`}
                                  value=""
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    if (val) {
                                      handleAssignFlatExpressionToActor(exprId, val);
                                    }
                                  }}
                                  className="rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-1.5 py-0.5 text-[10px]"
                                >
                                  <option value="">{t("studioExprBindActorPlaceholder")}</option>
                                  {stageActors.map((actor) => (
                                    <option key={actor.id} value={actor.id}>
                                      {actor.name ?? actor.id}
                                    </option>
                                  ))}
                                </select>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                )}

              {/* A4 five-mode preflight & capability disclosure */}
              {modePreflight && preflightActions && (
                <section
                  data-testid="studio-mode-preflight"
                  aria-label={locale === "en-US" ? "Mode preflight" : "模式预检"}
                  className="mx-3 mb-3 flex flex-col gap-1.5 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2.5 text-[11px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--zsx-text-primary)]">
                      {locale === "en-US" ? "Mode Preflight" : "模式预检"}
                    </span>
                    <Badge
                      variant={modePreflight.compileStatus === "compiled" ? "success" : "danger"}
                      className="h-4 px-1.5 text-[10px]"
                    >
                      {modePreflight.compileStatus === "compiled"
                        ? locale === "en-US" ? "Compiled" : "可编译"
                        : locale === "en-US" ? "Blocked" : "已阻断"}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-[10px] text-[var(--zsx-text-secondary)]">
                    {modePreflight.requestedMode && modePreflight.requestedMode !== modePreflight.mode && (
                      <span data-testid="preflight-requested-mode">
                        {locale === "en-US" ? "Requested: " : "原意："}{modePreflight.requestedMode}
                      </span>
                    )}
                    <span data-testid="preflight-mode">{modePreflight.mode}</span>
                    <span data-testid="preflight-clip-duration">{selectedClip?.durationSec ?? selectedShot?.durationSec}s → {effectiveCompileResult && (readCompiledDuration(effectiveCompileResult) ?? effectiveTiming?.duration_sec)}s</span>
                    <span data-testid="preflight-model">{modePreflight.effectiveModel}@{modePreflight.effectiveVersion}</span>
                    {modePreflight.routedFromModel && (
                      <span data-testid="preflight-routed-from">
                        {locale === "en-US" ? "Routed from: " : "路由自："}{modePreflight.routedFromModel}
                      </span>
                    )}
                    <span data-testid="preflight-measured">
                      {locale === "en-US" ? "Measured: " : "实测："}{modePreflight.measuredStatus}
                    </span>
                    <span data-testid="preflight-local-exec">
                      {locale === "en-US" ? "Runtime: " : "当前端："}
                      {modePreflight.localExecution.executable
                        ? locale === "en-US" ? "executable" : "可执行"
                        : locale === "en-US" ? "export only" : "仅导出交接"}
                    </span>
                  </div>
                  <p className="text-[10px] text-[var(--zsx-text-muted)]">
                    {locale === "en-US"
                      ? (modePreflight.measuredReasonEn ?? modePreflight.measuredReason)
                      : modePreflight.measuredReason}
                  </p>
                  <p data-testid="preflight-local-reason" className="text-[10px] text-[var(--zsx-text-muted)]">
                    {locale === "en-US"
                      ? (modePreflight.localExecution.reasonEn ?? modePreflight.localExecution.reason)
                      : modePreflight.localExecution.reason}
                  </p>
                  {modePreflight.modeNotes.map((note, idx) => (
                    <p
                      key={`${note.code}-${idx}`}
                      data-preflight-note={note.code}
                      className={
                        note.severity === "warning"
                          ? "text-[var(--zsx-warning)]"
                          : "text-[var(--zsx-text-secondary)]"
                      }
                    >
                      {locale === "en-US" ? (note.messageEn ?? note.message) : note.message}
                    </p>
                  ))}
                  <div className="flex max-h-48 flex-wrap gap-1 overflow-y-auto">
                    {modePreflight.requirementDispositions.map((d, idx) => (
                      <span
                        key={`${d.label}-${idx}`}
                        data-preflight-destination={d.destination}
                        data-preflight-handling={d.handling ?? ""}
                        title={locale === "en-US" ? (d.noteEn ?? d.note ?? "") : (d.note ?? "")}
                        className="rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-1.5 py-0.5 text-[10px]"
                      >
                        {(locale === "en-US" ? (d.labelEn ?? d.label) : d.label)} → {d.destination}
                        {d.handling && d.handling !== "prompt" && d.handling !== "native" ? ` (${d.handling})` : ""}
                        {d.support === "unannotated" && (
                          <span className="text-[var(--zsx-text-secondary)]"> · {t("supportUnannotated", { lng: locale })}</span>
                        )}
                      </span>
                    ))}
                  </div>
                  <div className="text-[10px] text-[var(--zsx-text-muted)]">
                    {locale === "en-US"
                      ? `Production exports: ${modePreflight.exports.filter((e) => e.available).map((e) => e.id).join(", ")}`
                      : `可导出：${modePreflight.exports.filter((e) => e.available).map((e) => e.id).join("、")}`}
                  </div>
                  {!preflightActions.canCopy && (
                    <p data-testid="preflight-copy-blocked" className="text-[var(--zsx-warning)]">
                      {preflightActions.reasons.copy}
                    </p>
                  )}
                  {preflightActions.canEditDraft && (
                    <p data-testid="preflight-draft-editable" className="text-[10px] text-[var(--zsx-text-muted)]">
                      {locale === "en-US" ? "Draft remains editable and savable." : "草稿仍可编辑与保存。"}
                    </p>
                  )}
                </section>
              )}

              {modePreflight && selectedShot && spatialCompileResult && (
                <OfflineDispatchPanel
                  key={JSON.stringify([project.id, selectedShot.id, selectedClipId, modePreflight.effectiveVersion, modePreflight.mode])}
                  locale={locale}
                  project={project}
                  shot={selectedShot}
                  clipId={selectedClipId}
                  preflight={modePreflight}
                  compiledLexicon={lexiconMetadata}
                  hasReferences={Boolean(spatialCompileResult.built.references.length ||
                    spatialCompileResult.built.unresolvedReferenceUris.length || spatialCompileResult.built.compileInput.hasReferenceAssets)}
                  refinement={activeRefineAdoption?.recompileResult.valid
                    ? { id: activeRefineAdoption.id, prompt: activeRefineAdoption.refinedPrompt } : undefined}
                />
              )}

              {/* A5 generation records, manual candidate entry, adoption and continuation */}
              {selectedShot && (
                <section
                  data-testid="studio-generation-records"
                  aria-label={locale === "en-US" ? "Generation records" : "生成记录"}
                  className="mx-3 mb-3 flex flex-col gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2.5 text-[11px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--zsx-text-primary)]">
                      {locale === "en-US" ? "Generation Records" : "生成记录"}
                    </span>
                    <Button
                      variant="outline"
                      size="xs"
                      data-testid="generation-capture-btn"
                      disabled={!!selectedShot.finalized || !effectiveCompileResult || !!productionFailure(effectiveCompileResult) || (preflightActions ? !preflightActions.canAdopt : false)}
                      onClick={handleCreateGenerationRecord}
                    >
                      {locale === "en-US" ? "Capture conditions" : "固化生成条件"}
                    </Button>
                  </div>
                  {generationNotice && (
                    <p role="status" data-testid="generation-notice" className="text-[var(--zsx-warning)]">
                      {generationNotice}
                    </p>
                  )}
                  {selectedGenerationRecord ? (
                    <>
                      {selectedGenerationRecords.length > 1 && <label className="grid min-w-0 gap-1">
                        {locale === "en-US" ? "Request history for this segment" : "本片段的生成记录"}
                        <select data-testid="generation-record-select" className="min-w-0 max-w-full" value={selectedGenerationRecord.id}
                          onChange={event => { setHistoryRecordId(event.target.value); setGenerationNotice(null); }}>
                          {selectedGenerationRecords.map(record => (
                            <option key={record.id} value={record.id}>{record.createdAt} · {record.request.modelVersion ?? record.request.routedModel} · {record.fingerprint.slice(0, 10)} · {record.batches.length} {locale === "en-US" ? "batches" : "批"}</option>
                          ))}
                        </select>
                      </label>}
                      <p data-testid="generation-record-id" className="zsx-mono text-[10px] text-[var(--zsx-text-secondary)]">
                        {selectedGenerationRecord.id} · {selectedGenerationRecord.request.targetModel}@{selectedGenerationRecord.request.modelVersion ?? "-"}
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        <Button variant="outline" size="xs" data-testid="generation-start-batch-btn" onClick={handleStartGenerationBatch}>
                          {locale === "en-US" ? "Start batch" : "新建批次"}
                        </Button>
                        <Button
                          variant="outline"
                          size="xs"
                          data-testid="generation-manual-entry-toggle"
                          aria-expanded={manualCandidateOpen}
                          onClick={() => { ++manualRead.current; setManualCandidateOpen((v) => !v); }}
                        >
                          {locale === "en-US" ? "Add manual candidate" : "手工录入候选"}
                        </Button>
                        <Button variant="outline" size="xs" data-testid="generation-retry-btn" onClick={handleRetryLatestBatch}>
                          {locale === "en-US" ? "Retry" : "重试"}
                        </Button>
                        <Button variant="outline" size="xs" data-testid="generation-abandon-btn" onClick={handleAbandonAllCandidates}>
                          {locale === "en-US" ? "Abandon all" : "全部放弃"}
                        </Button>
                        <Button
                          variant="outline"
                          size="xs"
                          data-testid="generation-revoke-btn"
                          disabled={!getActiveAdoption(selectedGenerationRecord)}
                          onClick={handleRevokeAdoption}
                        >
                          {locale === "en-US" ? "Revoke adoption" : "撤销定版"}
                        </Button>
                        <Button
                          variant="outline"
                          size="xs"
                          data-testid="generation-restore-btn"
                          disabled={
                            !selectedGenerationRecord.adoptionHistory.some((a) => a.revokedAt !== undefined) ||
                            (preflightActions ? !preflightActions.canAdopt : false)
                          }
                          onClick={handleRestoreAdoption}
                        >
                          {locale === "en-US" ? "Restore adoption" : "恢复定版"}
                        </Button>
                        <Button
                          variant="outline"
                          size="xs"
                          data-testid="generation-derive-next-btn"
                          disabled={!getActiveAdoption(selectedGenerationRecord)}
                          onClick={handleDeriveNextShot}
                        >
                          {locale === "en-US" ? "Derive next shot" : "派生下一镜"}
                        </Button>
                      </div>
                      {manualCandidateOpen && (
                        <div
                          data-testid="generation-manual-form"
                          className="flex flex-col gap-1.5 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-2 text-[10px]"
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <label className="flex items-center gap-1">
                              <span>{locale === "en-US" ? "Status" : "状态"}</span>
                              <select
                                data-testid="manual-candidate-status"
                                value={manualStatus}
                                onChange={(e) => setManualStatus(e.target.value as ManualCandidateStatus)}
                                className="rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-1 py-0.5"
                              >
                                <option value="generated">{locale === "en-US" ? "generated" : "已生成"}</option>
                                <option value="failed">{locale === "en-US" ? "failed" : "失败"}</option>
                                <option value="abandoned">{locale === "en-US" ? "abandoned" : "放弃"}</option>
                              </select>
                            </label>
                            <label className="flex items-center gap-1">
                              <span>{locale === "en-US" ? "Batch" : "批次"}</span>
                              <select
                                data-testid="manual-candidate-batch"
                                value={manualBatchId}
                                onChange={(e) => { ++manualRead.current; setManualBatchId(e.target.value); }}
                                className="max-w-[150px] rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-1 py-0.5"
                              >
                                <option value="">{locale === "en-US" ? "latest" : "最新批次"}</option>
                                {selectedGenerationRecord.batches.map((b) => (
                                  <option key={b.id} value={b.id}>{b.id}</option>
                                ))}
                              </select>
                            </label>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Button
                              variant="outline"
                              size="xs"
                              data-testid="manual-candidate-pick-file"
                              onClick={() => manualFileInputRef.current?.click()}
                            >
                              {locale === "en-US" ? "Pick local image/video" : "选择本地图片/视频"}
                            </Button>
                            <input
                              ref={manualFileInputRef}
                              type="file"
                              accept="image/*,video/*,audio/*"
                              data-testid="manual-candidate-file-input"
                              className="hidden"
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                e.target.value = "";
                                handleManualCandidateFile(file);
                              }}
                            />
                            <input
                              data-testid="manual-candidate-uri"
                              placeholder={locale === "en-US" ? "media URI or data URL" : "媒体 URI 或 data URL"}
                              value={manualMediaUri}
                              onChange={(e) => { ++manualRead.current; setManualMediaUri(e.target.value); }}
                              className="min-w-0 flex-1 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-1 py-0.5"
                            />
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <input
                              data-testid="manual-candidate-reason"
                              placeholder={locale === "en-US" ? "reason / failure reason" : "采用/失败/放弃原因"}
                              value={manualReason}
                              onChange={(e) => setManualReason(e.target.value)}
                              className="min-w-0 flex-1 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-1 py-0.5"
                            />
                            <input
                              data-testid="manual-candidate-external-prompt"
                              placeholder={locale === "en-US" ? "actual external prompt (optional)" : "外部实际修改后的 prompt（可选）"}
                              value={manualExternalPrompt}
                              onChange={(e) => setManualExternalPrompt(e.target.value)}
                              className="min-w-0 flex-1 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-1 py-0.5"
                            />
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <label className="flex items-center gap-1">
                              <span>{locale === "en-US" ? "Paid" : "实付"}</span>
                              <input
                                data-testid="manual-candidate-paid"
                                placeholder={locale === "en-US" ? "amount or unknown" : "金额或 未知"}
                                value={manualPaidAmount}
                                onChange={(e) => setManualPaidAmount(e.target.value)}
                                className="w-24 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-1 py-0.5"
                              />
                            </label>
                            <label className="flex items-center gap-1">
                              <span>{locale === "en-US" ? "Estimated" : "估计"}</span>
                              <input
                                data-testid="manual-candidate-estimated"
                                placeholder={locale === "en-US" ? "amount or unknown" : "金额或 未知"}
                                value={manualEstimatedAmount}
                                onChange={(e) => setManualEstimatedAmount(e.target.value)}
                                className="w-24 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-1 py-0.5"
                              />
                            </label>
                            <label className="flex items-center gap-1">
                              <span>{locale === "en-US" ? "Currency" : "币种"}</span>
                              <input
                                data-testid="manual-candidate-currency"
                                value={manualCurrency}
                                onChange={(e) => setManualCurrency(e.target.value)}
                                className="w-16 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-1 py-0.5"
                              />
                            </label>
                            <Button
                              variant="default"
                              size="xs"
                              data-testid="manual-candidate-add-btn"
                              onClick={handleAddManualCandidate}
                            >
                              {locale === "en-US" ? "Record candidate" : "录入候选"}
                            </Button>
                          </div>
                        </div>
                      )}
                      {selectedGenerationRecord.batches.map((batch) => (
                        <div key={batch.id} data-testid={`generation-batch-${batch.id}`} className="flex flex-col gap-1 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-1.5">
                          <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--zsx-text-secondary)]">
                            <span className="zsx-mono">{batch.id}</span>
                            <span data-testid={`generation-batch-cost-${batch.id}`}>
                              {batch.taskStatus} · {batch.cost.known ? `${batch.cost.amount} ${batch.cost.currency}` : (locale === "en-US" ? "cost unknown" : "费用未知")}
                            </span>
                          </div>
                          {batch.candidates.map((candidate) => (
                            <div key={candidate.id} data-testid={`generation-candidate-${candidate.id}`} className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-[10px]">
                              <span className="zsx-mono">
                                #{candidate.index + 1} · {candidate.status}
                                {candidate.cost?.known ? ` · ${candidate.cost.amount} ${candidate.cost.currency}` : ""}
                              </span>
                              <Button
                                variant="outline"
                                size="xs"
                                data-testid={`generation-adopt-${candidate.id}`}
                                disabled={
                                  selectedShot.finalized ||
                                  (candidate.status !== "generated" && candidate.status !== "adopted") ||
                                  !candidate.mediaUri ||
                                  (preflightActions ? !preflightActions.canAdopt : false)
                                }
                                onClick={() => handleAdoptCandidate(batch.id, candidate.id)}
                              >
                                {candidate.status === "adopted" ? (locale === "en-US" ? "Adopted" : "已定版") : (locale === "en-US" ? "Adopt" : "定版")}
                              </Button>
                              {candidate.receiptId && candidate.source !== "provider" && candidate.status === "generated" && !selectedShot.finalized && (
                                <Button variant="outline" size="xs" data-testid={"generation-withdraw-" + candidate.id}
                                  onClick={() => { void handleRevokeManualResult(batch.id, candidate.id); }}>
                                  {locale === "en-US" ? "Withdraw result" : "撤回结果"}
                                </Button>
                              )}
                              {(candidate.receiptId || candidate.externalModifications) && (
                                <details className="min-w-0 basis-full" data-testid={"generation-receipt-" + candidate.id}>
                                  <summary className="cursor-pointer break-all">{locale === "en-US" ? "Compare result" : "对照结果"} · {candidate.receiptId}</summary>
                                  <ExternalResultComparison isEn={locale === "en-US"} original={selectedGenerationRecord.request}
                                    reported={candidate} current={effectiveCompileResult ?? undefined} />
                                </details>
                              )}
                            </div>
                          ))}
                        </div>
                      ))}
                      {getAdoptedCandidate(selectedGenerationRecord) && (
                        <p data-testid="generation-adopted-summary" className="text-[10px] text-[var(--zsx-support-native)]">
                          {locale === "en-US" ? "Adopted: " : "已定版："}{getAdoptedCandidate(selectedGenerationRecord)?.id}
                        </p>
                      )}
                      {(() => {
                        const metrics = computeProjectGenerationMetrics(project);
                        return (
                          <p data-testid="generation-metrics" className="zsx-mono text-[10px] text-[var(--zsx-text-muted)]">
                            {locale === "en-US"
                              ? `first-round adoption ${metrics.firstRoundDirectAdoptionRate === null ? "n/a" : Math.round(metrics.firstRoundDirectAdoptionRate * 100) + "%"} · candidates/finalized ${metrics.candidatesPerFinalizedShot ?? "n/a"} · known cost ${Object.entries(metrics.knownCostByCurrency).map(([c, a]) => `${a} ${c}`).join(", ") || "unknown"} · coverage ${metrics.knownCostCoverage === null ? "n/a" : `${metrics.knownCostBatchCount}/${metrics.totalBillGroupCount}`}`
                              : `首轮直接采用率 ${metrics.firstRoundDirectAdoptionRate === null ? "无" : Math.round(metrics.firstRoundDirectAdoptionRate * 100) + "%"} · 每定版镜头候选 ${metrics.candidatesPerFinalizedShot ?? "无"} · 已知成本 ${Object.entries(metrics.knownCostByCurrency).map(([c, a]) => `${a} ${c}`).join("、") || "未知"} · 费用覆盖 ${metrics.knownCostCoverage === null ? "无" : `${metrics.knownCostBatchCount}/${metrics.totalBillGroupCount}`}`}
                          </p>
                        );
                      })()}
                    </>
                  ) : (
                    <p className="text-[10px] text-[var(--zsx-text-muted)]">
                      {locale === "en-US"
                        ? "No generation record yet; capture conditions before external generation."
                        : "暂无生成记录；外部生成前请先固化生成条件。"}
                    </p>
                  )}
                </section>
              )}

              {selectedShot && (
                <VideoReversePanel
                  key={JSON.stringify([project.id, selectedShot.id, selectedClipId])}
                  clipId={selectedClipId}
                  locale={locale}
                  project={project}
                  shot={selectedShot}
                  onProjectChange={(updater) => updateProject(updater)}
                />
              )}
              {selectedShot && (
                <LocalVideoRetakePanel
                  key={JSON.stringify([project.id, selectedShot.id, hydrationRevision])}
                  locale={locale}
                  project={project}
                  shotId={selectedShot.id}
                  clipId={selectedClipId}
                  preservedUnknown={preservedUnknown}
                  onCommitProject={onCommitProject}
                  onProjectChange={(updater) => updateProject(updater, "preserve")}
                />
              )}
              {selectedShot && (
                <LocalImageRetakePanel
                  preservedUnknown={preservedUnknown}
                  key={`local-retake:${project.id}:${selectedShot.id}`}
                  locale={locale}
                  project={project}
                  shot={selectedShot}
                  onProjectChange={(updater) => updateProject(updater)}
                />
              )}
              <EpisodicAssetPanel
                key={`episodes:${project.id}`}
                locale={locale}
                project={project}
                registry={registry}
                onProjectChange={(updater) => updateProject(updater)}
              />
              <TaskQueuePanel
                compiledLexiconRef={compiledLexiconRef}
                sequence={deliverySequence}
                currentShotId={selectedShotId}
                currentClipId={selectedClipId}
                onCommitProject={commitSnapshot}
                key={`tasks:${project.id}`}
                locale={locale}
                project={project}
                registry={registry}
              />

              {/* Reuse CompilerPanel directly for live compilation of selected shot */}
              {selectedShot && (
                <section
                  data-testid="studio-semantic-layers"
                  className="mx-3 mb-3 flex flex-col gap-2"
                >
                  <SemanticLayerEditor
                    locale={locale}
                    shot={selectedShot}
                    project={project}
                    onChange={(updater) => updateSelectedShot(updater)}
                  />
                </section>
              )}
              <div className="mx-3 mb-3 flex items-center justify-end">
                <Button
                  variant="outline"
                  size="xs"
                  data-testid="studio-open-workflow-import-btn"
                  onClick={() => setWorkflowDialogOpen(true)}
                >
                  <span>{locale === "en-US" ? "Workflow import (B3)" : "工作流导入（B3）"}</span>
                </Button>
              </div>
              <WorkflowImportDialog
                open={workflowDialogOpen}
                locale={locale}
                project={project}
                onClose={() => setWorkflowDialogOpen(false)}
                onProjectChange={updater => {
                  const next = updater(project);
                  return next === project ? Promise.resolve(true) : commitSnapshot(project, next);
                }}
              />
              <CompilerPanel
                key={selectedShot.id}
                locale={locale}
                registry={registry}
                targetModel={selectedShotModel}
                onTargetModelChange={handleShotModelChange}
                modelVersion={selectedShotVersion}
                modelVersions={activeModelVersions}
                onModelVersionChange={handleStudioModelVersionChange}
                wanDuration={effectiveCompileResult.model === "wan"
                  ? timelineClips.find((clip) => clip.shotId === selectedShot.id) : undefined}
                selectedElementIds={selectedShot.elements}
                freeText={
                  locale === "en-US"
                    ? (selectedShot.freeText?.en ?? selectedShot.freeText?.zh ?? "")
                    : (selectedShot.freeText?.zh ?? selectedShot.freeText?.en ?? "")
                }
                onFreeTextChange={(nextText) => {
                  updateSelectedShot((shot) => {
                    const trimmed = nextText.trim();
                    if (!trimmed) {
                      const { freeText: _omitted, ...rest } = shot;
                      return rest;
                    }
                    return {
                      ...shot,
                      freeText: {
                        zh: nextText,
                        en: nextText,
                      },
                    };
                  });
                }}
                onRemoveElement={(id) => {
                  const canonicalTarget = registry.getElement(id)?.id ?? id;
                  const keepId = (rawId: string) =>
                    rawId !== id && (registry.getElement(rawId)?.id ?? rawId) !== canonicalTarget;
                  updateSelectedShot((shot) => ({
                    ...shot,
                    elements: shot.elements.filter(keepId),
                    ...(shot.subjectGroups
                      ? {
                          subjectGroups: shot.subjectGroups
                            .map((g) => ({
                              ...g,
                              ...(g.anchorId && !keepId(g.anchorId) ? { anchorId: null } : {}),
                              ...(g.traitIds ? { traitIds: g.traitIds.filter(keepId) } : {}),
                              ...(g.lookIds ? { lookIds: g.lookIds.filter(keepId) } : {}),
                              ...(g.actionIds ? { actionIds: g.actionIds.filter(keepId) } : {}),
                              ...(g.voiceIds ? { voiceIds: g.voiceIds.filter(keepId) } : {}),
                            }))
                            .filter(
                              (g) =>
                                Boolean(g.anchorId) ||
                                (g.traitIds?.length ?? 0) > 0 ||
                                (g.lookIds?.length ?? 0) > 0 ||
                                (g.actionIds?.length ?? 0) > 0 ||
                                (g.voiceIds?.length ?? 0) > 0,
                            ),
                        }
                      : {}),
                  }));
                }}
                activeRecipes={activeRecipes}
                onRemoveRecipe={() => handleShotRecipeChange("")}
                onClearAll={() => {
                  updateSelectedShot((shot) => {
                    const { recipeId: _r, subjectGroups: _s, freeText: _f, ...rest } = shot;
                    return {
                      ...rest,
                      elements: [],
                    };
                  });
                }}
                compileResult={effectiveCompileResult}
                onResolveConflicts={handleResolveConflicts}
                showSemanticIds={showSemanticIds}
                aiRefineSettings={aiRefineSettings}
                onOpenAiSettings={onOpenAiSettings}
                persistedRefineAdoptions={(project.refineAdoptions ?? []).filter(
                  (a) => a.shotId === selectedShot.id && (!a.clipId || a.clipId === selectedClipId),
                )}
                project={project}
                desktopAiAdapter={getDesktopPlatformBridge()?.aiRefine}
                requestKey={refinementKey}
                refinementSaveIssue={refinementSaveIssue}
                refineInput={spatialCompileResult?.built.compileInput}
                baselineFingerprint={refinement?.liveFingerprint}
                localMedia={refinement?.media.items}
                renderLocalPreview={id => {
                  const uri = refinement?.media.previews.get(id);
                  return uri ? <img data-testid="reverse-inference-local-preview" src={uri}
                    className="max-h-36 max-w-full rounded object-contain"
                    alt={locale === "en-US" ? "Selected local frame" : "选中的本地图像"} /> : null;
                }}
                activeRefinement={activeRefineAdoption ?? null}
                deliveryWarnings={deliveryResult?.warnings}
                deliveryContext={{ projectId: project.id, shotId: selectedShot.id, clipId: selectedClipId,
                  references: spatialCompileResult?.built.references }}
                affectedClips={placements.length > 1 && refinement && <>
                  {locale === "en-US" ? "Apply to " : "本次采纳用于片段 "}
                  {refinement.affected.filter(c => shareRefinement || c.id === selectedClipId).map(c => c.label).join("、")}
                  {refinement.affected.length > 1 && !refinementReadOnly && !selectedShot.finalized && (
                    <label className="ml-2">
                      <input type="checkbox" checked={shareRefinement} data-testid="compiler-share-refinement"
                        onChange={event => setSharedRefinementKey(event.target.checked ? refinement.key : "")} />
                      {locale === "en-US" ? " Share with matching clips" : " 与同条件片段共用"}
                    </label>
                  )}
                </>}
                reviewCandidate={raw => {
                  if (!spatialCompileResult || selectedShot.finalized) {
                    return { prompt: raw, reasons: [locale === "en-US" ? "Derive an editable draft first." : "请先派生可编辑草稿。"], requiresConfirmation: false };
                  }
                  return candidatePreview(reviewRefinedPrompt(registry, spatialCompileResult.built.compileInput, raw), raw);
                }}
                onAdoptRefinement={refinementReadOnly ? undefined : adoptText}
                onRestoreBaseline={refinementReadOnly || selectedShot.finalized ? undefined : () => commitSnapshot(project,
                  chooseRefinement(project, selectedShot.id, selectedClipId, null))}
              />
            </div>
          )}
        </aside>
      </div>

      {/* Bottom Compact/Expandable Timeline Player */}
      <StudioTimelineController
        clips={timelineClips}
        totalDurationSec={totalDurationSec}
        externalTimeSec={currentTimeSec}
        seekNonce={seekNonce}
        isPlaying={isPlaying}
        selectedShotId={selectedShotId}
        warnings={localizedDurationWarnings}
        locale={locale}
        onPlayingChange={handleTimelinePlayingChange}
        onPlayingShotChange={setPlayingShotId}
        onSyncTimeRef={handleTimelineSyncTime}
        onSelectShot={handleSelectShot}
        onResizeClip={handleTimelineResizeClip}
        onReorderClips={handleTimelineReorder}
        onAddKeyframe={handleTimelineAddKeyframe}
        onUpdateKeyframe={handleTimelineUpdateKeyframe}
        onRemoveKeyframe={handleTimelineRemoveKeyframe}
      />

      {/* Real Local Image File Picker for Frame Slots & Canvas Image Cards */}
      <input
        ref={frameUploadInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        data-testid="studio-frame-upload-input"
        className="hidden"
        onChange={handleFrameFileSelected}
      />

      {/* Explicit Reorder Confirmation Dialog (Old vs New Shot Numbers) */}
      <NativeDialog
        open={Boolean(pendingReorderDiff)}
        onClose={() => setPendingReorderIds(null)}
        title={t("studioReorderDialogTitle")}
        maxWidthClassName="max-w-lg"
        closeLabel={t("studioReorderCancelBtn")}
        footer={
          <div className="flex w-full items-center justify-end gap-2">
            <Button
              variant="outline"
              size="sm"
              data-testid="reorder-cancel-btn"
              onClick={() => setPendingReorderIds(null)}
            >
              <span>{t("studioReorderCancelBtn")}</span>
            </Button>
            <Button
              variant="default"
              size="sm"
              data-testid="reorder-confirm-btn"
              onClick={handleConfirmApplyCanvasOrder}
            >
              <span>{t("studioReorderConfirmBtn")}</span>
            </Button>
          </div>
        }
      >
        {pendingReorderDiff && (
          <div data-testid="reorder-confirm-dialog" className="flex flex-col gap-3">
            <p className="text-xs leading-relaxed text-[var(--zsx-text-secondary)]">
              {t("studioReorderDialogDesc")}
            </p>
            <div className="zsx-scroll max-h-64 overflow-y-auto rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)]">
              <ul className="divide-y divide-[var(--zsx-border-subtle)] text-xs">
                {pendingReorderDiff.entries.map((entry) => {
                  const shot = project.shots.find((s) => s.id === entry.shotId);
                  const moved = entry.oldIndex !== entry.newIndex;
                  return (
                    <li
                      key={entry.shotId}
                      data-testid={`reorder-diff-row-${entry.shotId}`}
                      className="flex items-center justify-between gap-2 px-3 py-1.5"
                    >
                      <span className="truncate font-medium text-[var(--zsx-text-primary)]">
                        {shot ? getShotTitle(shot, locale) : entry.shotId}
                      </span>
                      <span
                        className={
                          moved
                            ? "zsx-mono shrink-0 font-semibold text-[var(--zsx-accent)]"
                            : "zsx-mono shrink-0 text-[var(--zsx-text-muted)]"
                        }
                      >
                        #{entry.oldIndex} → #{entry.newIndex}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        )}
      </NativeDialog>

      <ShotFocusDialog
        open={Boolean(focusedShotId && selectedShot && focusedShotId === selectedShot.id)}
        shot={fastDirectorShot ?? selectedShot}
        locale={locale}
        registry={registry}
        targetModel={selectedShotModel}
        effectiveAspect={currentStudioAspect}
        effectiveMode={currentStudioMode}
        compileResult={focusedCopyItem?.compileResult ?? deliveryResult}
        linkedAssetLabels={resolvedBindings?.linkedAssets.map((a) => a.label) ?? []}
        linkedAssets={resolvedBindings?.linkedAssets ?? []}
        canInheritPrevFrame={selectedShotIndex > 0}
        transitionIn={
          selectedShot
            ? selectedClip?.transitionIn
            : undefined
        }
        showSemanticIds={showSemanticIds}
        onClose={() => setFocusedShotId(null)}
        onRenameShot={(shotId, nextTitle) => {
          updateProject((prev) => ({
            ...prev,
            shots: prev.shots.map((s) => {
              if (s.id !== shotId) {
                return s;
              }
              const prevName =
                typeof s.name === "object" && s.name
                  ? s.name
                  : { zh: nextTitle, en: nextTitle };
              return {
                ...s,
                name:
                  locale === "en-US"
                    ? { ...prevName, en: nextTitle }
                    : { ...prevName, zh: nextTitle },
              };
            }),
          }));
        }}
        onChangeModel={handleShotModelChange}
        onPatchSpecs={handleShotSpecsPatch}
        onResizeDuration={handleTimelineResizeClip}
        onRemoveElement={(shotId, elementId) => {
          const canonicalTarget = registry.getElement(elementId)?.id ?? elementId;
          const keepId = (rawId: string) =>
            rawId !== elementId && (registry.getElement(rawId)?.id ?? rawId) !== canonicalTarget;
          updateProject((prev) => ({
            ...prev,
            shots: prev.shots.map((s) =>
              s.id === shotId
                ? {
                    ...s,
                    elements: s.elements.filter(keepId),
                    ...(s.subjectGroups
                      ? {
                          subjectGroups: s.subjectGroups
                            .map((g) => ({
                              ...g,
                              ...(g.anchorId && !keepId(g.anchorId) ? { anchorId: null } : {}),
                              ...(g.traitIds ? { traitIds: g.traitIds.filter(keepId) } : {}),
                              ...(g.lookIds ? { lookIds: g.lookIds.filter(keepId) } : {}),
                              ...(g.actionIds ? { actionIds: g.actionIds.filter(keepId) } : {}),
                              ...(g.voiceIds ? { voiceIds: g.voiceIds.filter(keepId) } : {}),
                            }))
                            .filter(
                              (g) =>
                                Boolean(g.anchorId) ||
                                (g.traitIds?.length ?? 0) > 0 ||
                                (g.lookIds?.length ?? 0) > 0 ||
                                (g.actionIds?.length ?? 0) > 0 ||
                                (g.voiceIds?.length ?? 0) > 0,
                            ),
                        }
                      : {}),
                  }
                : s,
            ),
          }));
        }}
        onBindFrameSlot={handleBindFrameSlot}
        onInheritPrevShotFrame={handleInheritPrevShotFrame}
        onUpdateDialogue={handleUpdateDialogue}
        onChangeTransitionIn={handleChangeTransitionIn}
        onSaveRetake={handleSaveRetake}
        onRestoreRetake={handleRestoreRetake}
        onDeleteRetake={handleDeleteRetake}
        onCopyPrompt={focusedCopyItem ? handleCopyShotPrompt : undefined}
        onOpenStage3D={handleOpenShotStage3D}
      />
    </div>
  );
}
