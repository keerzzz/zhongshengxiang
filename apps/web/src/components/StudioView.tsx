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
  TimelinePlayer,
  clampClipDuration,
  clampKeyframeOffset,
  getDurationRuleForModel,
  getTotalDurationSec,
  type TimelineClip,
  type TimelineKeyframe,
  type TimelineKeyframePayloadType,
} from "@zsx/timeline";
import { DimensionBadge, GuardrailBadge } from "@zsx/ui";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Film,
  FolderPlus,
  GripVertical,
  Lock,
  Plus,
  Save,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { MODEL_CATALOG, STARTER_LEXICON_BUNDLE } from "../data/starter-lexicon.js";
import { WEB_MESSAGES, type Locale, type WebMessages } from "../i18n.js";
import type { LocalProjectStore } from "../index.js";
import {
  createDefaultStudioProject,
  createLocalProjectStore,
} from "../store/local-project-store.js";
import { CompilerPanel } from "./CompilerPanel.js";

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
}

const ASPECT_RATIO_OPTIONS = ["16:9", "9:16", "1:1", "21:9", "4:3", "3:4", "adaptive"] as const;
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

function shotUsesReferenceAssets(shot: Shot, edges: readonly CanvasEdgeRecord[]): boolean {
  const mode = shot.specs.input_mode;
  if (mode === "i2v" || mode === "flf2v" || mode === "r2v") {
    return true;
  }
  if (shot.keyframes.some((kf) => Boolean(kf.imageUri))) {
    return true;
  }
  return edges.some(
    (edge) =>
      edge.target === shot.id &&
      (edge.portType === "first_frame" ||
        edge.portType === "last_frame" ||
        edge.portType === "ref_image"),
  );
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

/**
 * ZhongShengXiang v0.2 Storyboard Studio integrating `@zsx/canvas`, `@zsx/timeline`,
 * `@zsx/compiler`, and `LocalProjectStore` persistence.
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

  // Sync derived asset labels when locale or project ID changes
  useEffect(() => {
    setSharedAssets((prev) => {
      const nextDerived = deriveSharedAssets(project, locale);
      const prevPosMap = new Map(prev.map((a) => [a.id, a.position]));
      return nextDerived.map((asset) => ({
        ...asset,
        position: prevPosMap.get(asset.id) ?? asset.position,
      }));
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

  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [elementSearch, setElementSearch] = useState("");
  const [dropAlert, setDropAlert] = useState<CanvasGuardrailAlert | null>(null);
  const [durationWarnings, setDurationWarnings] = useState<CompileWarning[]>([]);
  const [saveToast, setSaveToast] = useState<string | null>(null);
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

  const selectedShot = useMemo(
    () => project.shots.find((s) => s.id === selectedShotId) ?? null,
    [project.shots, selectedShotId],
  );

  const timelineClips: TimelineClip[] = useMemo(
    () =>
      project.shots.map((shot) => {
        const model = resolveTargetModel(shot);
        const hasRef = shotUsesReferenceAssets(shot, canvasEdges);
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
    [canvasEdges, locale, project.shots],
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

  const dropVerdictByElement = useMemo(() => {
    const map = new Map<string, DropElementValidationResult>();
    if (!selectedShot) {
      return map;
    }
    for (const el of filteredElements) {
      map.set(el.id, validateDropElementOnShot(el.id, selectedShot, registry));
    }
    return map;
  }, [filteredElements, registry, selectedShot]);

  const selectedShotModel = selectedShot ? resolveTargetModel(selectedShot) : "kling";
  const selectedShotHasRef = selectedShot
    ? shotUsesReferenceAssets(selectedShot, canvasEdges)
    : false;

  const rawCompileResult = useMemo<CompileResult | null>(() => {
    if (!selectedShot) {
      return null;
    }
    const sanitizedShotId = selectedShot.id.replace(/[^A-Za-z0-9_]/g, "_") || "ACTIVE";
    return compiler.compile({
      elementIds: selectedShot.elements,
      ...(selectedShot.recipeId !== undefined ? { recipeIds: [selectedShot.recipeId] } : {}),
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
      hasReferenceAssets: selectedShotHasRef,
      language: locale === "zh-CN" ? "zh" : "en",
    });
  }, [compiler, locale, selectedShot, selectedShotHasRef, selectedShotModel]);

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
    if (!selectedShot?.recipeId) {
      return [];
    }
    const found = registry.getRecipe(selectedShot.recipeId);
    return found ? [found] : [];
  }, [registry, selectedShot?.recipeId]);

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

  const handleShotModelChange = useCallback(
    (nextModel: TargetModelId) => {
      if (!selectedShot) {
        return;
      }
      const hasRef = shotUsesReferenceAssets(selectedShot, canvasEdges);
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
    [canvasEdges, selectedShot, updateSelectedShot],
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
      const hasRef = shotUsesReferenceAssets(target, canvasEdges);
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
    [canvasEdges, project.shots, updateProject],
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
    setCurrentTimeSec(0);
    setIsPlaying(false);
    setSharedAssets(deriveSharedAssets(fresh, locale));
    setCanvasEdges(deriveCanvasEdges(fresh));
    updateProject(fresh);
    handleSelectShot(fresh.shots[0]?.id ?? null);
  }, [handleSelectShot, locale, updateProject]);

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
      {/* Top Studio Action Bar */}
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

        <div className="flex items-center gap-2">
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
              {filteredElements.map((el) => {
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
            </div>
          </aside>
        )}

        {/* Center Storyboard Canvas */}
        <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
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
            onEdgesChange={setCanvasEdges}
            onAddElementToShot={() => {
              setDropAlert(null);
            }}
            onGuardrailBlocked={(issue) => {
              setDropAlert(issue);
            }}
          />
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
