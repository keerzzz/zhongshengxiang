import {
  REGISTERED_CAMERA_D3_IDS,
  type CameraAnalysisResult,
  type CameraKeyframe,
  type ControlPackExportSpec,
} from "@zsx/camera";
import {
  StoryboardCanvas,
  ZSX_ELEMENT_DRAG_MIME,
  validateDropElementOnShot,
  type CanvasEdgeRecord,
  type CanvasGuardrailAlert,
  type DropElementValidationResult,
  type SharedCanvasAsset,
} from "@zsx/canvas";
import { createCompiler, type CompileResult, type CompileWarning } from "@zsx/compiler";
import { createLexiconRegistry, type LexiconRegistry } from "@zsx/lexicon";
import type {
  ElementId,
  InputMode,
  Project,
  RecipeId,
  Shot,
  ShotKeyframe,
  TargetModelId,
} from "@zsx/spec";
import {
  AGE_STAGE_PRESETS,
  CAMERA_PATH_PRESETS,
  Stage3DViewport,
  clampVrmBodyParams,
  exportControlPack,
  type StageActor,
  type StageExportResult,
} from "@zsx/stage3d";
import {
  TimelinePlayer,
  clampClipDuration,
  clampKeyframeOffset,
  findActiveClipAtTime,
  getDurationRuleForModel,
  getTotalDurationSec,
  type TimelineClip,
  type TimelineKeyframe,
  type TimelineKeyframePayloadType,
} from "@zsx/timeline";
import { DimensionBadge, GuardrailBadge } from "@zsx/ui";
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
  Unlink,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MODEL_CATALOG, STARTER_LEXICON_BUNDLE } from "../data/starter-lexicon.js";
import { WEB_MESSAGES, type Locale, type WebMessages } from "../i18n.js";
import type { LocalProjectStore } from "../index.js";
import {
  createDefaultStudioProject,
  createLocalProjectStore,
} from "../store/local-project-store.js";
import { resolveShotCompileBindings } from "../utils/resolve-shot-assets.js";
import { CompilerPanel } from "./CompilerPanel.js";

export type StudioStageMode = "canvas2d" | "stage3d" | "split";

export interface StudioViewProps {
  readonly locale?: Locale | undefined;
  readonly messages?: WebMessages | undefined;
  readonly registry?: LexiconRegistry | undefined;
  readonly project?: Project | undefined;
  readonly onProjectChange?: ((next: Project) => void) | undefined;
  readonly selectedShotId?: string | null | undefined;
  readonly onSelectShot?: ((shotId: string | null) => void) | undefined;
  readonly projectStore?: LocalProjectStore | undefined;
  readonly colorMode?: "light" | "dark" | undefined;
  readonly initialStageMode?: StudioStageMode | undefined;
  readonly stageMode?: StudioStageMode | undefined;
  readonly onStageModeChange?: ((mode: StudioStageMode) => void) | undefined;
  readonly hideToolbar?: boolean | undefined;
}

const ASPECT_RATIO_OPTIONS = ["16:9", "9:16", "1:1", "21:9", "4:3", "3:4", "adaptive"] as const;
const STUDIO_ELEMENTS_PAGE_SIZE = 40;
const INPUT_MODE_OPTIONS: readonly InputMode[] = [
  "t2v",
  "i2v",
  "flf2v",
  "r2v",
  "t2i",
  "i2i",
];
const KEYFRAME_NOTE_RE = /^\[(pose|camera|expression|image)\]\s*(.*)$/;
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

function toTimelineKeyframe(kf: ShotKeyframe, index: number): TimelineKeyframe {
  const note = kf.promptNote ?? "";
  const match = KEYFRAME_NOTE_RE.exec(note);
  const payloadType: TimelineKeyframePayloadType = match?.[1]
    ? (match[1] as TimelineKeyframePayloadType)
    : kf.imageUri
      ? "image"
      : "camera";
  const label = match?.[2]?.trim() || note.trim() || `${payloadType} @ ${kf.timeSec}s`;
  return {
    id: `kf-${index}-${kf.timeSec}`,
    timeOffsetSec: kf.timeSec,
    label,
    payloadType,
  };
}

function toShotKeyframes(kfs: readonly TimelineKeyframe[]): ShotKeyframe[] {
  return [...kfs]
    .sort((a, b) => a.timeOffsetSec - b.timeOffsetSec)
    .map((kf) => ({
      timeSec: kf.timeOffsetSec,
      promptNote: `[${kf.payloadType}] ${kf.label}`,
    }));
}

export function alignProjectTimeline(project: Project): Project {
  let cursor = 0;
  const clips = project.shots.map((shot) => {
    const startSec = Math.round(cursor * 100) / 100;
    cursor += shot.durationSec;
    return {
      shotId: shot.id,
      startSec,
      durationSec: shot.durationSec,
      trackIndex: 0,
    };
  });
  return {
    ...project,
    timeline: {
      ...project.timeline,
      clips,
    },
  };
}

function deriveSharedAssets(project: Project, locale: Locale): SharedCanvasAsset[] {
  const charAssets: SharedCanvasAsset[] = project.characters.map((char, idx) => ({
    id: char.id,
    kind: "asset",
    label: locale === "en-US" ? char.name.en : char.name.zh,
    elementIds: char.elements,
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
      if (scene.elements.some((elId) => shotElSet.has(elId))) {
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

function deriveStageActorsForShot(
  project: Project,
  shot: Shot | null,
  locale: Locale,
): StageActor[] {
  const packIds = shot?.characterPackIds ?? [];
  const matchedChars =
    packIds.length > 0
      ? project.characters.filter((c) => packIds.includes(c.id))
      : project.characters;
  const sourceChars = matchedChars.length > 0 ? matchedChars : project.characters;

  if (sourceChars.length === 0) {
    return [
      {
        id: "actor-default",
        name: locale === "en-US" ? "Lead Actor" : "主角替身",
        vrmUrl: "",
        bodyParams: clampVrmBodyParams(AGE_STAGE_PRESETS.adult),
        position: [0, 0, 0],
        rotationYDeg: 0,
        poseId: "idle",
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
    return {
      id: char.id,
      name: locale === "en-US" ? char.name.en : char.name.zh,
      vrmUrl: char.vrmParams?.vrmUrl ?? vrmRef ?? "",
      bodyParams: clampVrmBodyParams(rawParams),
      position: [offset, 0, 0],
      rotationYDeg: 0,
      poseId: "idle",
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
  locale = "zh-CN",
  messages: providedMessages,
  registry: providedRegistry,
  project: controlledProject,
  onProjectChange,
  selectedShotId: controlledSelectedShotId,
  onSelectShot,
  projectStore: providedStore,
  colorMode = "dark",
  initialStageMode = "canvas2d",
  stageMode: controlledStageMode,
  onStageModeChange,
  hideToolbar = false,
}: StudioViewProps) {
  const messages = providedMessages ?? WEB_MESSAGES[locale];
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
  const project = controlledProject ?? internalProject;

  const updateProject = useCallback(
    (updater: Project | ((prev: Project) => Project)) => {
      if (controlledProject !== undefined) {
        const next =
          typeof updater === "function" ? updater(controlledProject) : updater;
        onProjectChange?.(alignProjectTimeline(next));
      } else {
        setInternalProject((prev) => {
          const next = typeof updater === "function" ? updater(prev) : updater;
          const aligned = alignProjectTimeline(next);
          onProjectChange?.(aligned);
          return aligned;
        });
      }
    },
    [controlledProject, onProjectChange],
  );

  const [internalSelectedShotId, setInternalSelectedShotId] = useState<string | null>(
    () => project.shots[0]?.id ?? null,
  );
  const selectedShotId =
    controlledSelectedShotId !== undefined
      ? controlledSelectedShotId
      : internalSelectedShotId;

  const handleSelectShot = useCallback(
    (shotId: string | null) => {
      if (controlledSelectedShotId === undefined) {
        setInternalSelectedShotId(shotId);
      }
      onSelectShot?.(shotId);
    },
    [controlledSelectedShotId, onSelectShot],
  );

  const [sharedAssets, setSharedAssets] = useState<SharedCanvasAsset[]>(() =>
    deriveSharedAssets(project, locale),
  );
  const [canvasEdges, setCanvasEdges] = useState<CanvasEdgeRecord[]>(() =>
    deriveCanvasEdges(project),
  );

  const prevProjectIdRef = useRef(project.id);

  // Sync derived asset labels when locale or project metadata changes while keeping custom canvas assets
  useEffect(() => {
    const projectChanged = prevProjectIdRef.current !== project.id;
    prevProjectIdRef.current = project.id;
    setSharedAssets((prev) => {
      const nextDerived = deriveSharedAssets(project, locale);
      if (projectChanged) {
        return nextDerived;
      }
      const derivedIds = new Set(nextDerived.map((a) => a.id));
      const prevPosMap = new Map(prev.map((a) => [a.id, a.position]));
      const syncedDerived = nextDerived.map((asset) => ({
        ...asset,
        position: prevPosMap.get(asset.id) ?? asset.position,
      }));
      const customAssets = prev.filter((asset) => !derivedIds.has(asset.id));
      return [...syncedDerived, ...customAssets];
    });
  }, [locale, project.id, project.characters, project.scenes]);

  // Keep edges clean when shots are added/removed externally (e.g. "Send to Studio Shot")
  useEffect(() => {
    setCanvasEdges((prev) => {
      const shotIds = new Set(project.shots.map((s) => s.id));
      const assetIds = new Set(sharedAssets.map((a) => a.id));
      const validPrev = prev.filter((e) => shotIds.has(e.target) && assetIds.has(e.source));
      if (validPrev.length === prev.length) {
        return prev;
      }
      return validPrev;
    });
  }, [project.shots, sharedAssets]);

  const [internalStageMode, setInternalStageMode] = useState<StudioStageMode>(
    controlledStageMode ?? initialStageMode,
  );
  const stageMode = controlledStageMode ?? internalStageMode;
  const setStageMode = useCallback(
    (next: StudioStageMode) => {
      if (controlledStageMode === undefined) {
        setInternalStageMode(next);
      }
      onStageModeChange?.(next);
    },
    [controlledStageMode, onStageModeChange],
  );
  const [stageActorsByShot, setStageActorsByShot] = useState<Record<string, StageActor[]>>({});
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [elementSearch, setElementSearch] = useState("");
  const [visibleElementCount, setVisibleElementCount] = useState(STUDIO_ELEMENTS_PAGE_SIZE);
  const [dropAlert, setDropAlert] = useState<CanvasGuardrailAlert | null>(null);
  const [durationWarnings, setDurationWarnings] = useState<CompileWarning[]>([]);
  const [saveToast, setSaveToast] = useState<string | null>(null);
  const [cameraSyncToast, setCameraSyncToast] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);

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

  const timelineClips: TimelineClip[] = useMemo(
    () =>
      project.shots.map((shot) => {
        const model = resolveTargetModel(shot);
        const hasRef = resolveShotCompileBindings(shot, sharedAssets, canvasEdges).hasReferenceAssets;
        const rule = getDurationRuleForModel(model, { hasReferenceAssets: hasRef });
        return {
          shotId: shot.id,
          title: getShotTitle(shot, locale),
          targetModel: model,
          durationSec: shot.durationSec,
          ...(rule.kind === "discrete"
            ? { allowedDurations: [...rule.allowedDurations] }
            : {
                minDurationSec: rule.minDurationSec,
                maxDurationSec: rule.maxDurationSec,
              }),
          hasReferenceAssets: hasRef,
          keyframes: shot.keyframes.map((kf, idx) => toTimelineKeyframe(kf, idx)),
        };
      }),
    [canvasEdges, locale, project.shots, sharedAssets],
  );

  const totalDurationSec = useMemo(
    () => getTotalDurationSec(timelineClips),
    [timelineClips],
  );

  useEffect(() => {
    if (currentTimeSec > totalDurationSec) {
      setCurrentTimeSec(totalDurationSec);
    }
  }, [currentTimeSec, totalDurationSec]);

  useEffect(() => {
    if (!isPlaying) {
      return;
    }
    if (totalDurationSec <= 0) {
      setIsPlaying(false);
      return;
    }
    const timer = window.setInterval(() => {
      setCurrentTimeSec((prev) => {
        const next = Math.round((prev + 0.1) * 100) / 100;
        if (next >= totalDurationSec) {
          setIsPlaying(false);
          return totalDurationSec;
        }
        return next;
      });
    }, 100);
    return () => window.clearInterval(timer);
  }, [isPlaying, totalDurationSec]);

  const handleTogglePlay = useCallback(() => {
    if (totalDurationSec <= 0) {
      setIsPlaying(false);
      return;
    }
    setIsPlaying((prev) => {
      if (!prev && currentTimeSec >= totalDurationSec) {
        setCurrentTimeSec(0);
      }
      return !prev;
    });
  }, [currentTimeSec, totalDurationSec]);

  const filteredElements = useMemo(() => {
    const query = elementSearch.trim();
    return registry.searchElements(query ? { text: query } : {});
  }, [elementSearch, registry]);

  useEffect(() => {
    setVisibleElementCount(STUDIO_ELEMENTS_PAGE_SIZE);
  }, [elementSearch, registry]);

  const visibleElements = useMemo(
    () => filteredElements.slice(0, visibleElementCount),
    [filteredElements, visibleElementCount],
  );

  const dropVerdictByElement = useMemo(() => {
    const map = new Map<string, DropElementValidationResult>();
    if (!selectedShot) {
      return map;
    }
    for (const el of visibleElements) {
      map.set(el.id, validateDropElementOnShot(el.id, selectedShot, registry));
    }
    return map;
  }, [registry, selectedShot, visibleElements]);

  const selectedShotModel = selectedShot ? resolveTargetModel(selectedShot) : "kling";
  const resolvedBindings = useMemo(
    () =>
      selectedShot
        ? resolveShotCompileBindings(selectedShot, sharedAssets, canvasEdges)
        : null,
    [canvasEdges, selectedShot, sharedAssets],
  );

  const rawCompileResult = useMemo<CompileResult | null>(() => {
    if (!selectedShot || !resolvedBindings) {
      return null;
    }
    const sanitizedShotId = selectedShot.id.replace(/[^A-Za-z0-9_]/g, "_") || "ACTIVE";
    return compiler.compile({
      elementIds: resolvedBindings.mergedElementIds,
      ...(resolvedBindings.mergedRecipeIds.length > 0
        ? { recipeIds: resolvedBindings.mergedRecipeIds }
        : {}),
      specs: {
        ...selectedShot.specs,
        id: selectedShot.specs.id ?? `SPC.SHOT.${sanitizedShotId}`,
        layer: "spec",
        prompt_injection_allowed: false,
        duration_and_fps: {
          ...selectedShot.specs.duration_and_fps,
          duration_sec: selectedShot.durationSec,
        },
      },
      targetModel: selectedShotModel,
      ...(resolvedBindings.references.length > 0
        ? { canonicalOverrides: { references: resolvedBindings.references } }
        : {}),
      hasReferenceAssets: resolvedBindings.hasReferenceAssets,
      language: locale === "zh-CN" ? "zh" : "en",
    });
  }, [compiler, locale, resolvedBindings, selectedShot, selectedShotModel]);

  const effectiveCompileResult = useMemo<CompileResult | null>(() => {
    if (!rawCompileResult) {
      return null;
    }
    if (durationWarnings.length === 0) {
      return rawCompileResult;
    }
    const mergedWarnings = [...rawCompileResult.warnings];
    for (const w of durationWarnings) {
      if (!mergedWarnings.some((existing) => existing.code === w.code && existing.message === w.message)) {
        mergedWarnings.push(w);
      }
    }
    return {
      ...rawCompileResult,
      warnings: mergedWarnings,
    };
  }, [durationWarnings, rawCompileResult]);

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
    (updater: (shot: Shot) => Shot) => {
      if (!selectedShotId) {
        return;
      }
      updateProject((prev) => ({
        ...prev,
        shots: prev.shots.map((shot) => (shot.id === selectedShotId ? updater(shot) : shot)),
      }));
    },
    [selectedShotId, updateProject],
  );

  const handleAddElementToSelectedShot = useCallback(
    (elementId: string) => {
      if (!selectedShot) {
        return;
      }
      const verdict = validateDropElementOnShot(elementId, selectedShot, registry);
      if (!verdict.allowed) {
        setDropAlert({
          ruleId: verdict.ruleId ?? "GUARDRAIL_BLOCKED",
          message: verdict.reason ?? "Blocked by guardrail.",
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
    [registry, selectedShot, updateSelectedShot],
  );

  const syncShotDurationsForBindings = useCallback(
    (nextAssets: readonly SharedCanvasAsset[], nextEdges: readonly CanvasEdgeRecord[]) => {
      const nextSelectedWarnings: CompileWarning[] = [];
      let changed = false;
      updateProject((prev) => {
        const nextShots = prev.shots.map((shot) => {
          const model = resolveTargetModel(shot);
          const hasRef = resolveShotCompileBindings(shot, nextAssets, nextEdges).hasReferenceAssets;
          const clamped = clampClipDuration(shot.durationSec, model, {
            hasReferenceAssets: hasRef,
          });
          if (shot.id === selectedShotId) {
            nextSelectedWarnings.push(...clamped.warnings);
          }
          if (clamped.durationSec === shot.durationSec) {
            return shot;
          }
          changed = true;
          return {
            ...shot,
            durationSec: clamped.durationSec,
            specs: {
              ...shot.specs,
              duration_and_fps: {
                ...shot.specs.duration_and_fps,
                duration_sec: clamped.durationSec,
              },
            },
            keyframes: shot.keyframes.map((kf) => ({
              ...kf,
              timeSec: clampKeyframeOffset(kf.timeSec, clamped.durationSec),
            })),
          };
        });
        return changed ? { ...prev, shots: nextShots } : prev;
      });
      if (nextSelectedWarnings.length > 0) {
        setDurationWarnings(nextSelectedWarnings);
      } else {
        setDurationWarnings([]);
      }
    },
    [selectedShotId, updateProject],
  );

  const handleCanvasEdgesChange = useCallback(
    (nextEdges: CanvasEdgeRecord[]) => {
      setCanvasEdges(nextEdges);
      syncShotDurationsForBindings(sharedAssets, nextEdges);
    },
    [sharedAssets, syncShotDurationsForBindings],
  );

  const handleQuickLinkReferenceImage = useCallback(() => {
    if (!selectedShot) {
      return;
    }
    const nextIndex = sharedAssets.filter((asset) => asset.kind === "image").length + 1;
    const assetId = `ref-img-${nextIndex}-${Date.now().toString(36)}`;
    const newAsset: SharedCanvasAsset = {
      id: assetId,
      kind: "image",
      label: locale === "en-US" ? `Reference Frame ${nextIndex}` : `参考图 ${nextIndex}`,
      imageUri: `zsx://studio/ref-${nextIndex}.png`,
      position: { x: 48, y: 60 + sharedAssets.length * 160 },
    };
    const newEdge: CanvasEdgeRecord = {
      id: `edge:${assetId}->${selectedShot.id}:ref_image`,
      source: assetId,
      target: selectedShot.id,
      portType: "ref_image",
      sourceHandle: "source",
      targetHandle: "ref_image",
    };
    const nextAssets = [...sharedAssets, newAsset];
    const nextEdges = [...canvasEdges, newEdge];
    setSharedAssets(nextAssets);
    setCanvasEdges(nextEdges);
    syncShotDurationsForBindings(nextAssets, nextEdges);
  }, [canvasEdges, locale, selectedShot, sharedAssets, syncShotDurationsForBindings]);

  const handleUnlinkCanvasEdge = useCallback(
    (edgeId: string) => {
      const nextEdges = canvasEdges.filter((edge) => edge.id !== edgeId);
      handleCanvasEdgesChange(nextEdges);
    },
    [canvasEdges, handleCanvasEdgesChange],
  );

  const handleShotModelChange = useCallback(
    (nextModel: TargetModelId) => {
      if (!selectedShot) {
        return;
      }
      const hasRef = resolveShotCompileBindings(
        selectedShot,
        sharedAssets,
        canvasEdges,
      ).hasReferenceAssets;
      const clamped = clampClipDuration(selectedShot.durationSec, nextModel, {
        hasReferenceAssets: hasRef,
      });
      setDurationWarnings(clamped.warnings);
      updateSelectedShot((shot) => ({
        ...shot,
        targetModel: nextModel,
        durationSec: clamped.durationSec,
        specs: {
          ...shot.specs,
          duration_and_fps: {
            ...shot.specs.duration_and_fps,
            duration_sec: clamped.durationSec,
          },
        },
        keyframes: shot.keyframes.map((kf) => ({
          ...kf,
          timeSec: clampKeyframeOffset(kf.timeSec, clamped.durationSec),
        })),
      }));
    },
    [canvasEdges, selectedShot, sharedAssets, updateSelectedShot],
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
      });
    },
    [updateSelectedShot],
  );

  const handleShotSpecsPatch = useCallback(
    (patch: { aspect_ratio?: string; input_mode?: InputMode }) => {
      updateSelectedShot((shot) => ({
        ...shot,
        specs: {
          ...shot.specs,
          ...patch,
        },
      }));
    },
    [updateSelectedShot],
  );

  const handleResolveConflicts = useCallback(
    (conflictingIds: readonly string[]) => {
      if (!selectedShot) {
        return;
      }
      if (conflictingIds.length === 0) {
        handleShotRecipeChange("");
        return;
      }
      const conflictSet = new Set(conflictingIds);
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
    [handleShotRecipeChange, selectedShot, updateSelectedShot],
  );

  const handleTimelineResizeClip = useCallback(
    (shotId: string, nextDurationSec: number) => {
      const target = project.shots.find((s) => s.id === shotId);
      if (!target) {
        return;
      }
      const model = resolveTargetModel(target);
      const hasRef = resolveShotCompileBindings(target, sharedAssets, canvasEdges).hasReferenceAssets;
      const clamped = clampClipDuration(nextDurationSec, model, {
        hasReferenceAssets: hasRef,
      });
      setDurationWarnings(clamped.warnings);
      updateProject((prev) => ({
        ...prev,
        shots: prev.shots.map((shot) =>
          shot.id === shotId
            ? {
                ...shot,
                durationSec: clamped.durationSec,
                specs: {
                  ...shot.specs,
                  duration_and_fps: {
                    ...shot.specs.duration_and_fps,
                    duration_sec: clamped.durationSec,
                  },
                },
                keyframes: shot.keyframes.map((kf) => ({
                  ...kf,
                  timeSec: clampKeyframeOffset(kf.timeSec, clamped.durationSec),
                })),
              }
            : shot,
        ),
      }));
    },
    [canvasEdges, project.shots, sharedAssets, updateProject],
  );

  const handleTimelineReorder = useCallback(
    (fromIndex: number, toIndex: number) => {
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
    [updateProject],
  );

  const handleTimelineAddKeyframe = useCallback(
    (shotId: string, keyframe: TimelineKeyframe) => {
      updateProject((prev) => ({
        ...prev,
        shots: prev.shots.map((shot) => {
          if (shot.id !== shotId) {
            return shot;
          }
          const current = shot.keyframes.map((kf, idx) => toTimelineKeyframe(kf, idx));
          const next = [
            ...current,
            {
              ...keyframe,
              timeOffsetSec: clampKeyframeOffset(keyframe.timeOffsetSec, shot.durationSec),
            },
          ];
          return {
            ...shot,
            keyframes: toShotKeyframes(next),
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
          const current = shot.keyframes.map((kf, idx) => toTimelineKeyframe(kf, idx));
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
            keyframes: toShotKeyframes(next),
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
          const current = shot.keyframes.map((kf, idx) => toTimelineKeyframe(kf, idx));
          const next = current.filter((kf) => kf.id !== keyframeId);
          return {
            ...shot,
            keyframes: toShotKeyframes(next),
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
    setStageActorsByShot({});
    setCurrentTimeSec(0);
    setIsPlaying(false);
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
    if (selectedShot && stageActorsByShot[selectedShot.id]) {
      return stageActorsByShot[selectedShot.id]!;
    }
    return deriveStageActorsForShot(project, selectedShot, locale);
  }, [locale, project, selectedShot, stageActorsByShot]);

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

  const handleStageActorsChange = useCallback(
    (nextActors: StageActor[]) => {
      if (!selectedShot) {
        return;
      }
      setStageActorsByShot((prev) => ({
        ...prev,
        [selectedShot.id]: nextActors,
      }));
    },
    [selectedShot],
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
          candidates: filterValidCameraIds([analysis.angleElementId], "D3.ANGLE."),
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
          const verdict = validateDropElementOnShot(candidateId, probeShot, registry);
          if (verdict.allowed) {
            accepted.push(candidateId);
            if (!workingElements.includes(candidateId)) {
              workingElements = [...workingElements, candidateId];
            }
          } else if (!firstBlocked) {
            firstBlocked = {
              ruleId: verdict.ruleId ?? "GUARDRAIL_BLOCKED",
              message: verdict.reason ?? "Blocked by guardrail.",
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
          setCameraSyncToast(messages.studioCameraSyncNoNewNotice);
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
        messages.studioCameraSyncNotice(getShotTitle(selectedShot, locale), appliedIds),
      );
    },
    [locale, messages, registry, selectedShot, updateSelectedShot],
  );

  const handleExportControlPack = useCallback(
    async (spec: ControlPackExportSpec): Promise<StageExportResult> => {
      const result = await exportControlPack(stageActors, activeCameraPath, spec);
      setCameraSyncToast(
        messages.studioControlPackExportedNotice(
          result.manifest.width,
          result.manifest.height,
        ),
      );
      return result;
    },
    [activeCameraPath, messages, stageActors],
  );

  const handleSaveProject = useCallback(async () => {
    setIsSaving(true);
    try {
      const aligned = alignProjectTimeline(project);
      await projectStore.saveProject(aligned);
      setSaveToast(messages.studioSavedToast);
    } finally {
      setIsSaving(false);
    }
  }, [messages.studioSavedToast, project, projectStore]);

  const lockedSlots = effectiveCompileResult?.lockedSlots ?? {};
  const lockedAspect =
    typeof lockedSlots["aspect_ratio"] === "string" ? lockedSlots["aspect_ratio"] : undefined;
  const lockedInputMode =
    typeof lockedSlots["input_mode"] === "string" ? lockedSlots["input_mode"] : undefined;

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
          <span className="zsx-mono rounded-full border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-muted)] px-2 py-0.5 text-[11px] text-[var(--zsx-text-secondary)]">
            {messages.studioShotsSummary(project.shots.length, totalDurationSec)}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* v0.3 2D/3D/Split Stage Mode Switcher */}
          <nav
            aria-label={messages.studioD3SyncLabel}
            className="inline-flex items-center rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-muted)] p-0.5"
          >
            <button
              type="button"
              data-testid="studio-mode-canvas2d"
              aria-pressed={stageMode === "canvas2d"}
              onClick={() => setStageMode("canvas2d")}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                stageMode === "canvas2d"
                  ? "bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-primary)] shadow-xs"
                  : "text-[var(--zsx-text-secondary)] hover:text-[var(--zsx-text-primary)]"
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{messages.studioStageMode2D}</span>
            </button>
            <button
              type="button"
              data-testid="studio-mode-stage3d"
              aria-pressed={stageMode === "stage3d"}
              onClick={() => setStageMode("stage3d")}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                stageMode === "stage3d"
                  ? "bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-primary)] shadow-xs"
                  : "text-[var(--zsx-text-secondary)] hover:text-[var(--zsx-text-primary)]"
              }`}
            >
              <Box className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{messages.studioStageMode3D}</span>
            </button>
            <button
              type="button"
              data-testid="studio-mode-split"
              aria-pressed={stageMode === "split"}
              onClick={() => setStageMode("split")}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                stageMode === "split"
                  ? "bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-primary)] shadow-xs"
                  : "text-[var(--zsx-text-secondary)] hover:text-[var(--zsx-text-primary)]"
              }`}
            >
              <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{messages.studioStageModeSplit}</span>
            </button>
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

          <button
            type="button"
            data-testid="studio-new-project-btn"
            onClick={handleNewDefaultProject}
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-2.5 py-1 text-xs font-medium text-[var(--zsx-text-primary)] transition-colors hover:border-[var(--zsx-border-strong)] hover:bg-[var(--zsx-bg-muted)]"
          >
            <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{messages.studioNewDefaultProject}</span>
          </button>

          <button
            type="button"
            data-testid="studio-save-project-btn"
            disabled={isSaving}
            onClick={() => void handleSaveProject()}
            className="inline-flex items-center gap-1.5 rounded-md bg-[var(--zsx-accent)] px-2.5 py-1 text-xs font-semibold text-[var(--zsx-accent-fg)] transition-colors hover:bg-[var(--zsx-accent-hover)] disabled:opacity-60"
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{isSaving ? messages.studioSaving : messages.studioSaveProject}</span>
          </button>
        </div>
      </div>
      )}

      {/* Main 3-Column Studio Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Collapsible Element Drop Sidebar (240px) */}
        {leftCollapsed ? (
          <div className="flex w-9 shrink-0 flex-col items-center border-r border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] py-2">
            <button
              type="button"
              data-testid="studio-left-toggle"
              aria-label={messages.studioExpandPanel}
              title={messages.studioExpandPanel}
              onClick={() => setLeftCollapsed(false)}
              className="rounded p-1.5 text-[var(--zsx-text-secondary)] hover:bg-[var(--zsx-bg-muted)] hover:text-[var(--zsx-text-primary)]"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ) : (
          <aside
            aria-label={messages.studioElementsTitle}
            className="flex w-[240px] shrink-0 flex-col border-r border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)]"
          >
            <div className="flex items-center justify-between border-b border-[var(--zsx-border-subtle)] px-3 py-2">
              <span className="text-xs font-semibold text-[var(--zsx-text-secondary)]">
                {messages.studioElementsTitle}
              </span>
              <button
                type="button"
                data-testid="studio-left-toggle"
                aria-label={messages.studioCollapsePanel}
                title={messages.studioCollapsePanel}
                onClick={() => setLeftCollapsed(true)}
                className="rounded p-1 text-[var(--zsx-text-secondary)] hover:bg-[var(--zsx-bg-muted)] hover:text-[var(--zsx-text-primary)]"
              >
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="border-b border-[var(--zsx-border-subtle)] p-2">
              <div className="relative flex items-center">
                <Search
                  className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-[var(--zsx-text-muted)]"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={elementSearch}
                  onChange={(e) => setElementSearch(e.target.value)}
                  placeholder={messages.studioElementsSearchPlaceholder}
                  className="w-full rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-muted)] py-1 pl-7 pr-2 text-xs text-[var(--zsx-text-primary)] placeholder:text-[var(--zsx-text-muted)] focus:border-[var(--zsx-accent)] focus:outline-none"
                />
              </div>
            </div>

            {dropAlert && (
              <div
                data-testid="studio-drop-guardrail-alert"
                className="flex items-start gap-1.5 border-b border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2"
              >
                <div className="min-w-0 flex-1">
                  <GuardrailBadge
                    mode="blocked"
                    reason={`${dropAlert.ruleId}: ${dropAlert.message}`}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setDropAlert(null)}
                  aria-label={messages.closeLabel}
                  className="rounded p-0.5 text-[var(--zsx-text-muted)] hover:text-[var(--zsx-text-primary)]"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
            )}

            <div className="zsx-scroll flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto p-2">
              {visibleElements.map((el) => {
                const verdict = dropVerdictByElement.get(el.id);
                const isForbidden =
                  verdict !== undefined &&
                  !verdict.allowed &&
                  verdict.ruleId === "RECIPE_FORBID_VIOLATION";
                const alreadyInShot = Boolean(selectedShot?.elements.includes(el.id));

                return (
                  <div
                    key={el.id}
                    draggable
                    data-studio-element-id={el.id}
                    onDragStart={(e) => {
                      e.dataTransfer.setData(ZSX_ELEMENT_DRAG_MIME, el.id);
                      e.dataTransfer.effectAllowed = "copy";
                    }}
                    className="flex flex-col gap-1.5 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2 text-xs transition-colors hover:border-[var(--zsx-border-strong)]"
                  >
                    <div className="flex items-start justify-between gap-1.5">
                      <div className="flex min-w-0 items-center gap-1">
                        <GripVertical
                          className="h-3.5 w-3.5 shrink-0 cursor-grab text-[var(--zsx-text-muted)]"
                          aria-hidden="true"
                        />
                        <DimensionBadge dimension={el.dimension} />
                        <span className="truncate font-medium text-[var(--zsx-text-primary)]">
                          {locale === "en-US" ? el.name.en : el.name.zh}
                        </span>
                      </div>
                    </div>

                    <div className="zsx-mono truncate text-[10px] text-[var(--zsx-text-muted)]">
                      {el.id}
                    </div>

                    {isForbidden && verdict && (
                      <GuardrailBadge
                        mode="forbid"
                        reason={verdict.reason ?? verdict.ruleId ?? "Forbidden by recipe"}
                      />
                    )}

                    <button
                      type="button"
                      data-testid={`studio-add-el-${el.id}`}
                      disabled={!selectedShot || alreadyInShot}
                      onClick={() => handleAddElementToSelectedShot(el.id)}
                      className="inline-flex items-center justify-center gap-1 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-2 py-1 text-[11px] font-medium text-[var(--zsx-text-primary)] transition-colors hover:border-[var(--zsx-accent)] disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Plus className="h-3 w-3" aria-hidden="true" />
                      <span>
                        {selectedShot
                          ? messages.studioAddToShot
                          : messages.studioSelectShotFirst}
                      </span>
                    </button>
                  </div>
                );
              })}
              {visibleElements.length < filteredElements.length && (
                <button
                  type="button"
                  onClick={() => setVisibleElementCount((c) => c + STUDIO_ELEMENTS_PAGE_SIZE)}
                  className="mt-1 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-2 py-1.5 text-[11px] font-medium text-[var(--zsx-text-primary)] hover:border-[var(--zsx-border-strong)]"
                >
                  {messages.loadMore} ({filteredElements.length - visibleElements.length})
                </button>
              )}
            </div>
          </aside>
        )}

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
          {stageMode === "canvas2d" && (
            <div className="relative min-h-0 flex-1 overflow-hidden">
              <StoryboardCanvas
                projectId={project.id}
                shots={project.shots}
                sharedAssets={sharedAssets}
                edges={canvasEdges}
                selectedShotId={selectedShotId}
                registry={registry}
                locale={locale}
                colorMode={colorMode}
                onSelectShot={handleSelectShot}
                onShotsChange={(nextShots) => {
                  updateProject((prev) => ({
                    ...prev,
                    shots: nextShots,
                  }));
                }}
                onSharedAssetsChange={setSharedAssets}
                onEdgesChange={handleCanvasEdgesChange}
                onAddElementToShot={() => {
                  setDropAlert(null);
                }}
                onGuardrailBlocked={(issue) => {
                  setDropAlert(issue);
                }}
              />
            </div>
          )}

          {stageMode === "stage3d" && (
            <div
              data-testid="studio-stage3d-pane"
              className="zsx-scroll min-h-0 flex-1 overflow-y-auto p-3"
            >
              {selectedShot ? (
                <Stage3DViewport
                  key={selectedShot.id}
                  actors={stageActors}
                  cameraPath={activeCameraPath}
                  previewTimeSec={stagePreviewTimeSec}
                  aspectRatio={selectedShot.specs.aspect_ratio}
                  locale={locale === "zh-CN" ? "zh" : "en"}
                  selectedPresetId={matchedPresetId}
                  onActorsChange={handleStageActorsChange}
                  onCameraPathChange={handleCameraPathChange}
                  onApplyCameraElements={handleApplyCameraElements}
                  onExportControlPack={handleExportControlPack}
                />
              ) : (
                <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-6 text-center">
                  <Box className="h-6 w-6 text-[var(--zsx-text-muted)]" aria-hidden="true" />
                  <p className="text-xs text-[var(--zsx-text-secondary)]">
                    {messages.studioStageSelectShotHint}
                  </p>
                </div>
              )}
            </div>
          )}

          {stageMode === "split" && (
            <div
              data-testid="studio-split-pane"
              className="grid min-h-0 flex-1 grid-rows-2 gap-2 overflow-hidden p-2"
            >
              <div className="relative min-h-0 overflow-hidden rounded-xl border border-[var(--zsx-border-subtle)]">
                <StoryboardCanvas
                  projectId={project.id}
                  shots={project.shots}
                  sharedAssets={sharedAssets}
                  edges={canvasEdges}
                  selectedShotId={selectedShotId}
                  registry={registry}
                  locale={locale}
                  colorMode={colorMode}
                  onSelectShot={handleSelectShot}
                  onShotsChange={(nextShots) => {
                    updateProject((prev) => ({
                      ...prev,
                      shots: nextShots,
                    }));
                  }}
                  onSharedAssetsChange={setSharedAssets}
                  onEdgesChange={handleCanvasEdgesChange}
                  onAddElementToShot={() => {
                    setDropAlert(null);
                  }}
                  onGuardrailBlocked={(issue) => {
                    setDropAlert(issue);
                  }}
                />
              </div>

              <div className="zsx-scroll min-h-0 overflow-y-auto">
                {selectedShot ? (
                  <Stage3DViewport
                    key={selectedShot.id}
                    actors={stageActors}
                    cameraPath={activeCameraPath}
                    previewTimeSec={stagePreviewTimeSec}
                    aspectRatio={selectedShot.specs.aspect_ratio}
                    locale={locale === "zh-CN" ? "zh" : "en"}
                    selectedPresetId={matchedPresetId}
                    onActorsChange={handleStageActorsChange}
                    onCameraPathChange={handleCameraPathChange}
                    onApplyCameraElements={handleApplyCameraElements}
                    onExportControlPack={handleExportControlPack}
                  />
                ) : (
                  <div className="flex h-full min-h-[180px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-4 text-center">
                    <Box className="h-5 w-5 text-[var(--zsx-text-muted)]" aria-hidden="true" />
                    <p className="text-xs text-[var(--zsx-text-secondary)]">
                      {messages.studioStageSelectShotHint}
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right Shot Inspector (360px) */}
        <aside
          aria-label={messages.studioInspectorTitle}
          data-testid="studio-inspector"
          className="zsx-scroll flex w-[360px] shrink-0 flex-col overflow-y-auto border-l border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)]"
        >
          {!selectedShot || !effectiveCompileResult ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
              <Sparkles className="h-6 w-6 text-[var(--zsx-text-muted)]" aria-hidden="true" />
              <h2 className="text-xs font-semibold text-[var(--zsx-text-primary)]">
                {messages.studioNoShotSelectedTitle}
              </h2>
              <p className="text-xs leading-relaxed text-[var(--zsx-text-secondary)]">
                {messages.studioNoShotSelectedHint}
              </p>
            </div>
          ) : (
            <div className="flex flex-col">
              {/* Shot Header & Quick Recipe / D4 Controls */}
              <div className="flex flex-col gap-3 border-b border-[var(--zsx-border-subtle)] p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
                      {messages.studioInspectorTitle}
                    </div>
                    <div className="truncate text-sm font-semibold text-[var(--zsx-text-primary)]">
                      {getShotTitle(selectedShot, locale)}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <span className="zsx-mono rounded bg-[var(--zsx-bg-muted)] px-1.5 py-0.5 text-[11px] text-[var(--zsx-text-secondary)]">
                      {selectedShot.id}
                    </span>
                    <span
                      data-testid="studio-shot-duration-badge"
                      className="zsx-mono rounded bg-[var(--zsx-accent-soft)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--zsx-accent)]"
                    >
                      {selectedShot.durationSec}s
                    </span>
                  </div>
                </div>

                {/* Recipe Switcher */}
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="zsx-studio-recipe"
                    className="text-[11px] font-medium text-[var(--zsx-text-secondary)]"
                  >
                    {messages.studioRecipeLabel}
                  </label>
                  <select
                    id="zsx-studio-recipe"
                    data-testid="studio-recipe-select"
                    value={selectedShot.recipeId ?? ""}
                    onChange={(e) => handleShotRecipeChange(e.target.value)}
                    className="rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-2 py-1 text-xs text-[var(--zsx-text-primary)]"
                  >
                    <option value="">{messages.studioNoRecipe}</option>
                    {recipes.map((recipe) => (
                      <option key={recipe.id} value={recipe.id}>
                        {locale === "en-US" ? recipe.name.en : recipe.name.zh} ({recipe.id})
                      </option>
                    ))}
                  </select>
                </div>

                {/* D4 Aspect Ratio & Input Mode (respects FORCE_LOCK) */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="zsx-studio-aspect"
                        className="text-[11px] font-medium text-[var(--zsx-text-secondary)]"
                      >
                        {messages.d4AspectRatio}
                      </label>
                      {lockedAspect && (
                        <Lock
                          className="h-3 w-3 text-[var(--zsx-lock)]"
                          aria-hidden="true"
                        />
                      )}
                    </div>
                    <select
                      id="zsx-studio-aspect"
                      data-testid="studio-d4-aspect"
                      value={lockedAspect ?? selectedShot.specs.aspect_ratio ?? "16:9"}
                      disabled={Boolean(lockedAspect)}
                      onChange={(e) =>
                        handleShotSpecsPatch({ aspect_ratio: e.target.value })
                      }
                      className="zsx-mono rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-2 py-1 text-xs text-[var(--zsx-text-primary)] disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {ASPECT_RATIO_OPTIONS.map((ratio) => (
                        <option key={ratio} value={ratio}>
                          {ratio}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-col gap-1">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="zsx-studio-mode"
                        className="text-[11px] font-medium text-[var(--zsx-text-secondary)]"
                      >
                        {messages.d4InputMode}
                      </label>
                      {lockedInputMode && (
                        <Lock
                          className="h-3 w-3 text-[var(--zsx-lock)]"
                          aria-hidden="true"
                        />
                      )}
                    </div>
                    <select
                      id="zsx-studio-mode"
                      data-testid="studio-d4-mode"
                      value={
                        (lockedInputMode as InputMode | undefined) ??
                        selectedShot.specs.input_mode ??
                        "t2v"
                      }
                      disabled={Boolean(lockedInputMode)}
                      onChange={(e) =>
                        handleShotSpecsPatch({
                          input_mode: e.target.value as InputMode,
                        })
                      }
                      className="zsx-mono rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-2 py-1 text-xs uppercase text-[var(--zsx-text-primary)] disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {INPUT_MODE_OPTIONS.map((mode) => (
                        <option key={mode} value={mode}>
                          {mode.toUpperCase()}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {(lockedAspect || lockedInputMode) && (
                  <GuardrailBadge
                    mode="force_lock"
                    reason={
                      locale === "en-US"
                        ? `${messages.lockedByRecipe}: ${[
                            lockedAspect ? `aspect_ratio=${lockedAspect}` : "",
                            lockedInputMode ? `input_mode=${lockedInputMode}` : "",
                          ]
                            .filter(Boolean)
                            .join(", ")}`
                        : `${messages.lockedByRecipe}：${[
                            lockedAspect ? `画幅=${lockedAspect}` : "",
                            lockedInputMode ? `模式=${lockedInputMode}` : "",
                          ]
                            .filter(Boolean)
                            .join("、")}`
                    }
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
                    <span>{messages.studioLinkedAssetsTitle}</span>
                    <span className="zsx-mono rounded bg-[var(--zsx-bg-panel)] px-1.5 py-0.5 text-[10px] text-[var(--zsx-text-muted)]">
                      {resolvedBindings?.linkedAssets.length ?? 0}
                    </span>
                  </div>
                  <button
                    type="button"
                    data-testid="studio-quick-link-ref-btn"
                    onClick={handleQuickLinkReferenceImage}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-2 py-1 text-[11px] font-medium text-[var(--zsx-text-primary)] transition hover:border-[var(--zsx-accent)]"
                  >
                    <ImagePlus className="h-3 w-3 text-[var(--zsx-accent)]" aria-hidden="true" />
                    <span>{messages.studioQuickLinkRefBtn}</span>
                  </button>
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
                          <span className="zsx-mono shrink-0 rounded bg-[var(--zsx-bg-elevated)] px-1 py-0.5 text-[10px] text-[var(--zsx-text-muted)]">
                            {item.referenceRole ?? item.portType}
                          </span>
                          {item.addedElementCount > 0 && (
                            <span className="zsx-mono shrink-0 text-[10px] text-[var(--zsx-accent)]">
                              +{item.addedElementCount}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          data-testid={`unlink-edge-${item.edgeId}`}
                          aria-label={`${messages.studioUnlinkAsset}: ${item.label}`}
                          onClick={() => handleUnlinkCanvasEdge(item.edgeId)}
                          className="inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] text-[var(--zsx-text-muted)] transition hover:bg-[var(--zsx-bg-elevated)] hover:text-[var(--zsx-danger)]"
                        >
                          <Unlink className="h-3 w-3" aria-hidden="true" />
                          <span>{messages.studioUnlinkAsset}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[11px] text-[var(--zsx-text-muted)]">
                    {messages.studioLinkedAssetsEmpty}
                  </p>
                )}
              </section>

              {/* Reuse CompilerPanel directly for live compilation of selected shot */}
              <CompilerPanel
                locale={locale}
                messages={messages}
                registry={registry}
                targetModel={selectedShotModel}
                onTargetModelChange={handleShotModelChange}
                selectedElementIds={selectedShot.elements}
                onRemoveElement={(id) => {
                  updateSelectedShot((shot) => ({
                    ...shot,
                    elements: shot.elements.filter((elId) => elId !== id),
                  }));
                }}
                activeRecipes={activeRecipes}
                onRemoveRecipe={() => handleShotRecipeChange("")}
                onClearAll={() => {
                  updateSelectedShot((shot) => {
                    const { recipeId: _omitted, ...rest } = shot;
                    return {
                      ...rest,
                      elements: [],
                    };
                  });
                }}
                compileResult={effectiveCompileResult}
                onResolveConflicts={handleResolveConflicts}
              />
            </div>
          )}
        </aside>
      </div>

      {/* Bottom Compact/Expandable Timeline Player */}
      <TimelinePlayer
        clips={timelineClips}
        currentTimeSec={currentTimeSec}
        isPlaying={isPlaying}
        selectedShotId={selectedShotId}
        warnings={durationWarnings}
        locale={locale}
        onSelectShot={handleSelectShot}
        onSeek={(timeSec) => {
          setIsPlaying(false);
          setCurrentTimeSec(Math.max(0, Math.min(timeSec, totalDurationSec)));
        }}
        onTogglePlay={handleTogglePlay}
        onResizeClip={handleTimelineResizeClip}
        onReorderClips={handleTimelineReorder}
        onAddKeyframe={handleTimelineAddKeyframe}
        onUpdateKeyframe={handleTimelineUpdateKeyframe}
        onRemoveKeyframe={handleTimelineRemoveKeyframe}
      />
    </div>
  );
}
