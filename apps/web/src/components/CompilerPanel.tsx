import { getModelAdapter, type CompileResult } from "@zsx/compiler";
import type { LexiconRegistry } from "@zsx/lexicon";
import type { InputMode, Recipe, RefineAdoption, Spec, TargetModelId } from "@zsx/spec";
import { getDurationRuleForModel, type ClampClipDurationResult, type TimelineClip } from "@zsx/timeline";
import {
  Badge,
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  DimensionBadge,
  GuardrailBadge,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Tabs,
  TabsList,
  TabsTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@zsx/ui";
import {
  Check,
  ChevronDown,
  Copy,
  Lock,
  MapPin,
  Palette,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserPlus,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { MODEL_CATALOG } from "../data/starter-lexicon.js";
import type { Locale } from "../i18n.js";
import { isViduRunwayOrLuma, readCompiledDuration, usesCompiledDuration } from "../utils/project-timeline.js";
import {
  getElementAssetRole,
  isEnsembleInteractionElement,
  type AssetSelectionState,
} from "../utils/selection-cardinality.js";
import {
  DEFAULT_AI_REFINE_SETTINGS,
  MODEL_VERSIONS_BY_MODEL,
  getModelDisplayLabel,
  type AiRefineSettings,
} from "../utils/user-settings.js";
import { AiRefineDrawer } from "./AiRefineDrawer.js";
import { CopyFallback, useCopyFeedback } from "./CopyFeedback.js";
import { ReverseInferenceDialog, type ReverseInferenceAdoptPayload } from "./ReverseInferenceDialog.js";
import type { DesktopAiRefineAdapter } from "../utils/platform-bridge.js";

const ASPECT_RATIO_OPTIONS = ["16:9", "9:16", "1:1", "21:9", "4:3", "3:4", "adaptive"] as const;
const COPY_BUTTON_DISABLED_CLASS =
  "disabled:border-[var(--zsx-border-subtle)] disabled:bg-[var(--zsx-bg-muted)] disabled:text-[var(--zsx-text-secondary)] disabled:opacity-100";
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

export interface CompilerPanelProps {
  readonly locale: Locale;
  readonly registry: LexiconRegistry;
  readonly targetModel: TargetModelId;
  readonly onTargetModelChange: (model: TargetModelId) => void;
  readonly modelVersion?: string | undefined;
  readonly modelVersions?: Partial<Record<TargetModelId, string>> | undefined;
  readonly onModelVersionChange?: ((version: string) => void) | undefined;
  readonly wanDuration?: ClampClipDurationResult | TimelineClip | undefined;
  readonly specs?: Spec | undefined;
  readonly onSpecsChange?: ((next: Spec) => void) | undefined;
  readonly lockedSlots?: Readonly<Record<string, unknown>> | undefined;
  readonly selectedElementIds: readonly string[];
  readonly selectionState?: AssetSelectionState | undefined;
  readonly onSelectActiveSubject?: ((subjectId: string) => void) | undefined;
  readonly pendingNewSubject?: boolean | undefined;
  readonly onStartAddNewSubject?: (() => void) | undefined;
  readonly onCancelAddNewSubject?: (() => void) | undefined;
  readonly canSaveCharacterPack?: boolean | undefined;
  readonly canSaveScenePack?: boolean | undefined;
  readonly canSaveStyleBible?: boolean | undefined;
  readonly onRequestSaveCharacterPack?: (() => void) | undefined;
  readonly onRequestSaveScenePack?: (() => void) | undefined;
  readonly onRequestSaveStyleBible?: (() => void) | undefined;
  readonly onRemoveElement: (id: string, subjectId?: string) => void;
  readonly activeRecipes: readonly Recipe[];
  readonly onRemoveRecipe: (id: string) => void;
  readonly onInspectElement?: ((id: string) => void) | undefined;
  readonly onInspectRecipe?: ((id: string) => void) | undefined;
  readonly onFocusDimension?: ((dim: "D1" | "D2" | "D3") => void) | undefined;
  readonly freeText?: string | undefined;
  readonly onFreeTextChange?: ((next: string) => void) | undefined;
  readonly aiRefineSettings?: AiRefineSettings | undefined;
  readonly onOpenAiSettings?: (() => void) | undefined;
  readonly onClearAll: () => void;
  readonly compileResult: CompileResult;
  readonly onResolveConflicts: (conflictingIds: readonly string[]) => void;
  readonly showSemanticIds?: boolean | undefined;
  /** Persists an adopted AI refinement into Project.refineAdoptions via deterministic recompile. */
  readonly onAdoptRefinement?: ((refinedPrompt: string, baselinePrompt: string) => boolean | void) | undefined;
  /** Previously persisted adoption records for this shot, newest last. */
  readonly persistedRefineAdoptions?: readonly RefineAdoption[] | undefined;
  /** B2: project + desktop adapter for region reverse inference. */
  readonly project?: import("@zsx/spec").Project | undefined;
  readonly desktopAiAdapter?: DesktopAiRefineAdapter | undefined;
  /** B2: persists structured reverse-inference adoption with region analysis. */
  readonly onAdoptReverseInference?: ((payload: ReverseInferenceAdoptPayload, baselinePrompt: string) => boolean | void) | undefined;
}

/**
 * Right live compiler panel (360px desktop width) consuming `@zsx/compiler` outputs.
 */
export function CompilerPanel({
  locale,
  registry,
  targetModel,
  onTargetModelChange,
  modelVersion,
  modelVersions,
  onModelVersionChange,
  wanDuration,
  specs,
  onSpecsChange,
  lockedSlots,
  selectedElementIds,
  selectionState,
  onSelectActiveSubject,
  pendingNewSubject = false,
  onStartAddNewSubject,
  onCancelAddNewSubject,
  canSaveCharacterPack = false,
  canSaveScenePack = false,
  canSaveStyleBible = false,
  onRequestSaveCharacterPack,
  onRequestSaveScenePack,
  onRequestSaveStyleBible,
  onRemoveElement,
  activeRecipes,
  onRemoveRecipe,
  onInspectElement,
  onInspectRecipe,
  onFocusDimension,
  freeText,
  onFreeTextChange,
  aiRefineSettings,
  onOpenAiSettings,
  onClearAll,
  compileResult,
  onResolveConflicts,
  showSemanticIds = false,
  onAdoptRefinement,
  persistedRefineAdoptions,
  project,
  desktopAiAdapter,
  onAdoptReverseInference,
}: CompilerPanelProps) {
  const { t } = useTranslation();
  const [d4Open, setD4Open] = useState(false);
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [reverseDialogOpen, setReverseDialogOpen] = useState(false);
  const [adoptedRefine, setAdoptedRefine] = useState<{
    readonly text: string;
    readonly baselineSnapshot: string;
    readonly id?: string | undefined;
    readonly baselineFingerprint?: string | undefined;
  } | null>(null);
  const [viewingBaseline, setViewingBaseline] = useState(false);
  const [rebindConfirmed, setRebindConfirmed] = useState(false);

  // R08: on mount / when the persisted list changes (e.g. after reopen), restore the latest
  // persisted adoption as the active version so copy/capture/export/reopen use the same text.
  useEffect(() => {
    if (!persistedRefineAdoptions || persistedRefineAdoptions.length === 0) {
      return;
    }
    const latest = persistedRefineAdoptions[persistedRefineAdoptions.length - 1];
    if (!latest) return;
    setAdoptedRefine((prev) => {
      if (prev?.id === latest.id) return prev;
      return {
        text: latest.refinedPrompt,
        baselineSnapshot: latest.baselinePrompt,
        id: latest.id,
        ...(latest.baselineFingerprint !== undefined
          ? { baselineFingerprint: latest.baselineFingerprint }
          : {}),
      };
    });
    setViewingBaseline(false);
  }, [persistedRefineAdoptions]);
  const [modelTab, setModelTab] = useState<"video" | "image">(() => {
    const found = MODEL_CATALOG.find((m) => m.id === targetModel);
    return found?.group ?? "video";
  });

  useEffect(() => {
    const found = MODEL_CATALOG.find((m) => m.id === targetModel);
    if (found) {
      setModelTab(found.group);
    }
  }, [targetModel]);

  const effectiveModelVersions = useMemo<Partial<Record<TargetModelId, string>>>(
    () => ({
      ...modelVersions,
      ...(modelVersion ? { [targetModel]: modelVersion } : {}),
    }),
    [modelVersion, modelVersions, targetModel],
  );

  const isBlocked = compileResult.blocked.length > 0;
  const visibleModels = MODEL_CATALOG.filter((m) => m.group === modelTab);
  const supportedVersions = MODEL_VERSIONS_BY_MODEL[targetModel];
  const configuredActiveVersion = effectiveModelVersions[targetModel];
  const effectiveVersion =
    configuredActiveVersion && supportedVersions?.includes(configuredActiveVersion)
      ? configuredActiveVersion
      : supportedVersions?.[0];
  const activeModelEntry = MODEL_CATALOG.find((m) => m.id === targetModel);
  const currentBrand = activeModelEntry
    ? locale === "en-US"
      ? activeModelEntry.brandEn
      : activeModelEntry.brandZh
    : targetModel;
  const paramsJson = JSON.stringify(compileResult.params, null, 2);

  const lockedAspect =
    typeof lockedSlots?.["aspect_ratio"] === "string"
      ? lockedSlots["aspect_ratio"]
      : undefined;
  const lockedInputMode =
    typeof lockedSlots?.["input_mode"] === "string"
      ? lockedSlots["input_mode"]
      : undefined;
  const isD4Open = d4Open || Boolean(lockedAspect || lockedInputMode);
  const currentAspect = lockedAspect ?? specs?.aspect_ratio ?? "16:9";
  const currentMode = (lockedInputMode as InputMode | undefined) ?? specs?.input_mode ?? "t2v";
  const durationModel = compileResult.model;
  const useCompiledDuration = usesCompiledDuration(durationModel);
  const durationRule = useCompiledDuration
    ? getDurationRuleForModel(durationModel, {
      modelVersion,
      fallbackModelVersion: registry.getModelProfile(durationModel)?.versions.find((version) => version.isDefault)?.version,
      inputMode: currentMode,
    })
    : undefined;
  const discreteTiers = wanDuration?.allowedDurations ??
    (durationRule?.kind === "discrete" ? durationRule.allowedDurations : undefined);
  const sliderTiers = durationModel === "hailuo" || durationModel === "veo" || durationModel === "wan" || durationModel === "luma"
    ? discreteTiers : undefined;
  const minDuration = durationRule?.kind === "range" ? durationRule.minDurationSec : wanDuration?.minDurationSec ?? sliderTiers?.[0] ?? 3;
  const maxDuration = durationRule?.kind === "range" ? durationRule.maxDurationSec : wanDuration?.maxDurationSec ?? sliderTiers?.at(-1) ?? 15;
  const presets = discreteTiers ?? [4, 5, 6, 8, 10].filter((sec) => sec >= minDuration && sec <= maxDuration);
  const showDurationHint = isViduRunwayOrLuma(durationModel);
  // Keep the original request for R8 warnings and fast validation until the user edits it.
  const currentDuration = wanDuration?.durationSec ?? readCompiledDuration(compileResult) ?? specs?.duration_and_fps?.duration_sec ?? 5;
  const wanFinalized = wanDuration && "shotId" in wanDuration &&
    project?.shots.some((shot) => shot.id === wanDuration.shotId && shot.finalized);
  const isCommercial = specs?.rights_and_compliance?.commercial_license_tier === "commercial";
  const lockDetails = [
    lockedAspect ? t("lockedSlotAspect", { value: lockedAspect }) : "",
    lockedInputMode ? t("lockedSlotMode", { value: lockedInputMode }) : "",
  ]
    .filter(Boolean)
    .join(locale === "en-US" ? ", " : "、");

  const updateAspectRatio = (ratio: string) => {
    if (!specs || !onSpecsChange) {
      return;
    }
    onSpecsChange({
      ...specs,
      aspect_ratio: ratio,
    });
  };

  const updateInputMode = (mode: InputMode) => {
    if (!specs || !onSpecsChange) {
      return;
    }
    onSpecsChange({
      ...specs,
      input_mode: mode,
    });
  };

  const updateDuration = (sec: number) => {
    if (!specs || !onSpecsChange) {
      return;
    }
    const clamped = Math.max(1, Math.min(30, Math.round(sec)));
    onSpecsChange({
      ...specs,
      duration_and_fps: {
        ...specs.duration_and_fps,
        duration_sec: clamped,
      },
    });
  };

  const toggleCommercial = (checked: boolean) => {
    if (!specs || !onSpecsChange) {
      return;
    }
    onSpecsChange({
      ...specs,
      rights_and_compliance: {
        ...specs.rights_and_compliance,
        commercial_license_tier: checked ? "commercial" : "non_commercial",
      },
    });
  };

  const handleResolveAll = () => {
    const ids = new Set<string>();
    for (const issue of compileResult.blocked) {
      for (const cid of issue.conflictingIds ?? []) {
        ids.add(cid);
      }
    }
    onResolveConflicts(Array.from(ids));
  };

  useEffect(() => {
    if (selectedElementIds.length === 0 && activeRecipes.length === 0 && !freeText?.trim()) {
      setAdoptedRefine(null);
      setViewingBaseline(false);
    }
  }, [activeRecipes.length, freeText, selectedElementIds.length]);

  const effectiveAiSettings = aiRefineSettings ?? DEFAULT_AI_REFINE_SETTINGS;
  const targetModelLabel = activeModelEntry
    ? getModelDisplayLabel(activeModelEntry, locale, effectiveModelVersions)
    : targetModel;
  const adapterMeta = getModelAdapter(targetModel);
  const refineLanguage: "zh" | "en" =
    adapterMeta.preferredLanguage === "bilingual"
      ? locale === "en-US"
        ? "en"
        : "zh"
      : adapterMeta.preferredLanguage;

  const subjectSummary = useMemo(() => {
    const getName = (id: string) => {
      const el = registry.getElement(id);
      return el ? (locale === "en-US" ? el.name.en : el.name.zh) : id;
    };
    if (selectionState && selectionState.subjects.length > 0) {
      return selectionState.subjects
        .map((sub, idx) => {
          const anchor = sub.anchorId ? getName(sub.anchorId) : t("subjectUnassignedAnchor");
          const attrs = [
            ...sub.traitIds,
            ...sub.lookIds,
            ...sub.actionIds,
            ...sub.voiceIds,
          ].map(getName);
          return `Subject #${idx + 1}: ${anchor}${attrs.length > 0 ? ` [${attrs.join(", ")}]` : ""}`;
        })
        .join("\n");
    }
    return selectedElementIds.map(getName).join(", ");
  }, [locale, registry, selectedElementIds, selectionState, t]);

  const isAdoptedStale = Boolean(
    adoptedRefine && adoptedRefine.baselineSnapshot !== compileResult.prompt,
  );
  // R08: stale adoption cannot be treated as active for copy/capture/display until reconfirmed;
  // the deterministic compiler output remains authoritative while a persisted adoption is stale.
  const isAdoptedActive = Boolean(adoptedRefine && !viewingBaseline && (!isAdoptedStale || rebindConfirmed));
  const displayedPromptText = isAdoptedActive ? adoptedRefine!.text : compileResult.prompt;
  const { copyText, copiedKey, failedText } = useCopyFeedback(compileResult, displayedPromptText);
  const handleCopy = (label: string, text: string) => {
    if (!isBlocked) void copyText(label, text);
  };
  const showZeroD4VerifiedBadge = !isBlocked && !isAdoptedActive;

  const hasSubjectAnchor = selectionState
    ? selectionState.subjects.some((s) => s.anchorId !== null)
    : selectedElementIds.some((id) => id.startsWith("D1.ROLE."));
  const hasSceneAnchor = selectedElementIds.some(
    (id) => id.startsWith("D2.SCENE.") || id.startsWith("D2.ERA."),
  );
  const hasCameraAnchor = selectedElementIds.some((id) => {
    const role = getElementAssetRole(id);
    return role.scope === "camera" && role.role === "anchor";
  });

  const globalInteractionIds = useMemo(
    () =>
      (selectionState?.globalElementIds ?? []).filter((id) => isEnsembleInteractionElement(id)),
    [selectionState?.globalElementIds],
  );
  const globalSceneIds = useMemo(
    () =>
      (selectionState?.globalElementIds ?? []).filter(
        (id) => !isEnsembleInteractionElement(id) && getElementAssetRole(id).scope === "scene",
      ),
    [selectionState?.globalElementIds],
  );
  const globalCameraIds = useMemo(
    () =>
      (selectionState?.globalElementIds ?? []).filter(
        (id) => getElementAssetRole(id).scope === "camera",
      ),
    [selectionState?.globalElementIds],
  );
  const globalAudioIds = useMemo(
    () =>
      (selectionState?.globalElementIds ?? []).filter(
        (id) => getElementAssetRole(id).scope === "audio",
      ),
    [selectionState?.globalElementIds],
  );

  const renderElementChip = (id: string, subjectId?: string) => {
    const el = registry.getElement(id);
    const elLabel = el ? (locale === "en-US" ? el.name.en : el.name.zh) : id;
    return (
      <span
        key={subjectId ? `${subjectId}:${id}` : id}
        className="inline-flex items-center gap-1 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-1.5 py-0.5 text-[11px] text-[var(--zsx-text-primary)]"
      >
        {el && <DimensionBadge dimension={el.dimension} />}
        {onInspectElement && el ? (
          <button
            type="button"
            data-inspect-element-id={id}
            onClick={() => onInspectElement(id)}
            className="max-w-[140px] truncate text-left hover:text-[var(--zsx-accent)] hover:underline focus-visible:outline-none focus-visible:underline"
          >
            {elLabel}
          </button>
        ) : (
          <span className="max-w-[140px] truncate">{elLabel}</span>
        )}
        <button
          type="button"
          data-remove-element-id={id}
          onClick={() => onRemoveElement(id, subjectId)}
          aria-label={t("removeElementAria", { id })}
          className="rounded p-0.5 text-[var(--zsx-text-secondary)] hover:bg-[var(--zsx-bg-muted)] hover:text-[var(--zsx-text-primary)]"
        >
          <X className="h-3 w-3" aria-hidden="true" />
        </button>
      </span>
    );
  };

  return (
    <div className="flex flex-col gap-3.5 p-3">
      {/* Header + clear */}
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
          {t("compilerTitle")}
        </h2>
        {(selectedElementIds.length > 0 || activeRecipes.length > 0 || Boolean(freeText?.trim())) && (
          <Button variant="ghost" size="xs" onClick={onClearAll} className="px-1.5">
            <Trash2 className="h-3 w-3" aria-hidden="true" />
            <span>{t("clearSelection")}</span>
          </Button>
        )}
      </div>

      {/* Skeleton Completeness Bar (soft guidance) */}
      <div
        data-testid="skeleton-status-bar"
        className="flex flex-wrap items-center gap-1.5 text-[11px]"
      >
        {(
          [
            ["D1", hasSubjectAnchor, t("skeletonSubject")],
            ["D2", hasSceneAnchor, t("skeletonScene")],
            ["D3", hasCameraAnchor, t("skeletonCamera")],
          ] as const
        ).map(([dim, ready, label]) => (
          <button
            key={dim}
            type="button"
            data-skeleton-dim={dim}
            data-skeleton-ready={ready ? "true" : "false"}
            onClick={() => onFocusDimension?.(dim)}
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 leading-none transition-colors ${
              ready
                ? "border-[color-mix(in_srgb,var(--zsx-support-native)_40%,transparent)] bg-[color-mix(in_srgb,var(--zsx-support-native)_10%,transparent)] text-[var(--zsx-support-native)]"
                : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] text-[var(--zsx-text-muted)] hover:border-[var(--zsx-border-strong)] hover:text-[var(--zsx-text-primary)]"
            }`}
          >
            <span>{ready ? "✓" : "○"}</span>
            <span>{label}</span>
          </button>
        ))}
      </div>

      {/* Selected Elements & Active Recipes Tree */}
      <div data-testid="compiler-selected-section" className="flex flex-col gap-2">
        {activeRecipes.length > 0 && (
          <div className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-[var(--zsx-text-secondary)]">
              {t("activeRecipesLabel")}
            </span>
            <div className="flex flex-wrap gap-1">
              {activeRecipes.map((recipe) => {
                const recipeLabel = locale === "en-US" ? recipe.name.en : recipe.name.zh;
                return (
                  <span
                    key={recipe.id}
                    className="inline-flex items-center gap-1 rounded-full border border-[var(--zsx-dim-rcp)] bg-[var(--zsx-bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--zsx-text-primary)]"
                  >
                    <DimensionBadge dimension="RCP" />
                    {onInspectRecipe ? (
                      <button
                        type="button"
                        data-inspect-recipe-id={recipe.id}
                        onClick={() => onInspectRecipe(recipe.id)}
                        className="max-w-[160px] truncate text-left hover:text-[var(--zsx-accent)] hover:underline focus-visible:outline-none focus-visible:underline"
                      >
                        {recipeLabel}
                      </button>
                    ) : (
                      <span className="max-w-[160px] truncate">{recipeLabel}</span>
                    )}
                    {recipe.conflict_rules?.FORCE_LOCK && (
                      <Lock className="h-3 w-3 text-[var(--zsx-lock)]" aria-hidden="true" />
                    )}
                    <button
                      type="button"
                      data-remove-recipe-id={recipe.id}
                      onClick={() => onRemoveRecipe(recipe.id)}
                      aria-label={t("removeRecipeAria", { id: recipe.id })}
                      className="rounded-full p-0.5 text-[var(--zsx-text-secondary)] hover:bg-[var(--zsx-bg-muted)] hover:text-[var(--zsx-text-primary)]"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </span>
                );
              })}
            </div>
          </div>
        )}

        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-[var(--zsx-text-secondary)]">
              {t("selectedAssetsLabel")} ({selectedElementIds.length})
            </span>
            {selectionState &&
              selectionState.subjects.length > 0 &&
              onStartAddNewSubject && (
                <Button
                  type="button"
                  variant={pendingNewSubject ? "secondary" : "ghost"}
                  size="xs"
                  data-testid="add-new-subject-btn"
                  aria-pressed={pendingNewSubject}
                  onClick={() =>
                    pendingNewSubject ? onCancelAddNewSubject?.() : onStartAddNewSubject()
                  }
                  className={`h-6 gap-1 px-1.5 text-[11px] ${
                    pendingNewSubject ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)]" : ""
                  }`}
                >
                  <UserPlus className="h-3 w-3" aria-hidden="true" />
                  <span>
                    {pendingNewSubject ? t("pendingNewSubjectCancel") : t("addNewSubjectBtn")}
                  </span>
                </Button>
              )}
          </div>
          {selectedElementIds.length === 0 && activeRecipes.length === 0 ? (
            <p className="rounded-md border border-dashed border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2.5 text-xs text-[var(--zsx-text-muted)]">
              {t("noSelectionHint")}
            </p>
          ) : selectionState ? (
            <div data-testid="selected-assets-tree" className="flex flex-col gap-1.5">
              {selectionState.subjects.map((sub, idx) => {
                const isActiveSub =
                  (selectionState.activeSubjectId ?? selectionState.subjects[0]?.id) === sub.id;
                const attachmentIds = [
                  ...sub.traitIds,
                  ...sub.lookIds,
                  ...sub.actionIds,
                  ...sub.voiceIds,
                ];
                return (
                  <div
                    key={sub.id}
                    data-testid={`subject-group-${sub.id}`}
                    className={`flex flex-col gap-1.5 rounded-lg border p-2 transition-colors ${
                      sub.anchorId === null
                        ? "border-dashed border-[var(--zsx-warning)] bg-[var(--zsx-warning-soft)]"
                        : isActiveSub
                          ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)]"
                          : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)]"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <button
                        type="button"
                        onClick={() => onSelectActiveSubject?.(sub.id)}
                        className="text-left text-[11px] font-semibold text-[var(--zsx-text-primary)] hover:text-[var(--zsx-accent)]"
                      >
                        {t("subjectLabelIndex", { index: idx + 1 })}
                      </button>
                      {sub.anchorId ? (
                        renderElementChip(sub.anchorId, sub.id)
                      ) : (
                        <span className="text-[11px] text-[var(--zsx-warning)]">
                          {t("subjectPlaceholderDropHint", { count: attachmentIds.length })}
                        </span>
                      )}
                    </div>
                    {attachmentIds.length > 0 && (
                      <div className="flex flex-wrap gap-1 border-l-2 border-[var(--zsx-border-strong)] pl-2">
                        {attachmentIds.map((aid) => renderElementChip(aid, sub.id))}
                      </div>
                    )}
                  </div>
                );
              })}

              {globalInteractionIds.length > 0 && (
                <div
                  data-testid="global-interaction-group"
                  className="flex flex-col gap-1 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2"
                >
                  <span className="text-[11px] font-medium text-[var(--zsx-text-secondary)]">
                    {t("globalInteractionGroupLabel")}
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {globalInteractionIds.map((gid) => renderElementChip(gid))}
                  </div>
                </div>
              )}

              {globalSceneIds.length > 0 && (
                <div className="flex flex-col gap-1 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2">
                  <span className="text-[11px] font-medium text-[var(--zsx-text-secondary)]">
                    {t("globalSceneGroupLabel")}
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {globalSceneIds.map((gid) => renderElementChip(gid))}
                  </div>
                </div>
              )}

              {globalCameraIds.length > 0 && (
                <div className="flex flex-col gap-1 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2">
                  <span className="text-[11px] font-medium text-[var(--zsx-text-secondary)]">
                    {t("globalCameraGroupLabel")}
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {globalCameraIds.map((gid) => renderElementChip(gid))}
                  </div>
                </div>
              )}

              {globalAudioIds.length > 0 && (
                <div
                  data-testid="global-audio-group"
                  className="flex flex-col gap-1 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2"
                >
                  <span className="text-[11px] font-medium text-[var(--zsx-text-secondary)]">
                    {t("globalAudioGroupLabel")}
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {globalAudioIds.map((gid) => renderElementChip(gid))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap gap-1">
              {selectedElementIds.map((id) => renderElementChip(id))}
            </div>
          )}

          {(onRequestSaveCharacterPack || onRequestSaveScenePack || onRequestSaveStyleBible) && (
            <div
              data-testid="compiler-save-pack-bar"
              className="mt-1 flex flex-col gap-1.5 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2"
            >
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--zsx-text-muted)]">
                {t("compilerSavePackTitle")}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {onRequestSaveCharacterPack && (
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    data-testid="save-character-pack-btn"
                    disabled={!canSaveCharacterPack}
                    title={
                      canSaveCharacterPack
                        ? t("saveCharacterPackBtn")
                        : t("saveCharacterDisabledHint")
                    }
                    onClick={onRequestSaveCharacterPack}
                    className="gap-1 text-[11px]"
                  >
                    <UserPlus className="h-3 w-3" aria-hidden="true" />
                    <span>{t("saveCharacterPackBtn")}</span>
                  </Button>
                )}
                {onRequestSaveScenePack && (
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    data-testid="save-scene-pack-btn"
                    disabled={!canSaveScenePack}
                    title={
                      canSaveScenePack ? t("saveScenePackBtn") : t("saveSceneDisabledHint")
                    }
                    onClick={onRequestSaveScenePack}
                    className="gap-1 text-[11px]"
                  >
                    <MapPin className="h-3 w-3" aria-hidden="true" />
                    <span>{t("saveScenePackBtn")}</span>
                  </Button>
                )}
                {onRequestSaveStyleBible && (
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    data-testid="save-style-bible-btn"
                    disabled={!canSaveStyleBible}
                    title={
                      canSaveStyleBible ? t("saveStyleBibleBtn") : t("saveStyleDisabledHint")
                    }
                    onClick={onRequestSaveStyleBible}
                    className="gap-1 text-[11px]"
                  >
                    <Palette className="h-3 w-3" aria-hidden="true" />
                    <span>{t("saveStyleBibleBtn")}</span>
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 16 Model Switcher (10 Video + 6 Image tabs) */}
      <div
        data-testid="compiler-model-switcher"
        className="flex flex-col gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2"
      >
        <Tabs value={modelTab} onValueChange={(v) => setModelTab(v as "video" | "image")}>
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="video" className="h-6 py-0 text-[11px] leading-none">
              {t("videoModelsGroup")}
            </TabsTrigger>
            <TabsTrigger value="image" className="h-6 py-0 text-[11px] leading-none">
              {t("imageModelsGroup")}
            </TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="grid grid-cols-2 gap-1">
          {visibleModels.map((model) => {
            const active = targetModel === model.id;
            return (
              <Button
                key={model.id}
                variant={active ? "default" : "outline"}
                size="xs"
                aria-pressed={active}
                data-model-id={model.id}
                onClick={() => onTargetModelChange(model.id)}
                className="min-w-0 justify-start text-left"
              >
                <span className="truncate py-0.5">
                  {getModelDisplayLabel(model, locale, effectiveModelVersions)}
                </span>
              </Button>
            );
          })}
        </div>

        {supportedVersions && supportedVersions.length > 1 && effectiveVersion && onModelVersionChange && (
          <div
            data-testid="compiler-model-version-bar"
            className="flex items-center justify-between gap-2 border-t border-[var(--zsx-border-subtle)] pt-2"
          >
            <span className="truncate text-[11px] font-medium text-[var(--zsx-text-secondary)]">
              {currentBrand} {t("modelVersionShort")}
            </span>
            <div className="flex shrink-0 items-center gap-1">
              {supportedVersions.map((ver) => {
                const isVerActive = effectiveVersion === ver;
                return (
                  <Button
                    key={ver}
                    variant={isVerActive ? "default" : "outline"}
                    size="xs"
                    data-testid={`compiler-version-opt-${ver}`}
                    aria-describedby={wanDuration ? "zsx-wan-duration-hint" : undefined}
                    title={ver}
                    aria-pressed={isVerActive}
                    onClick={() => onModelVersionChange(ver)}
                    className="zsx-mono"
                  >
                    {ver.startsWith("wan2.") || ver.startsWith("qwen-image-") ? ver.split("-").slice(-3).join("-") : "v" + ver}
                  </Button>
                );
              })}
            </div>
          </div>
        )}
        {showDurationHint && (
          <p id="zsx-model-duration-hint" data-testid="model-duration-hint" aria-live="polite"
            className="text-[11px] leading-relaxed text-[var(--zsx-text-secondary)]">
            {t(discreteTiers ? "modelDurationTiers" : "modelDurationRange", { min: minDuration, max: maxDuration })}
          </p>
        )}
        {wanDuration && (
          <p id="zsx-wan-duration-hint" data-testid="wan-duration-hint" aria-live="polite"
            className="text-[11px] leading-relaxed text-[var(--zsx-text-secondary)]">
            {wanFinalized ? t("wanDurationFinalized", { seconds: currentDuration }) : discreteTiers
              ? t("wanDurationTiers", { first: discreteTiers[0], last: discreteTiers.at(-1) })
              : t("wanDurationRange", { min: minDuration, max: maxDuration })}
            {"clamped" in wanDuration && wanDuration.clamped && (
              <> {t("wanDurationAdjusted", { requested: specs?.duration_and_fps?.duration_sec, actual: currentDuration })}</>
            )}
            {!wanFinalized && "shotId" in wanDuration && (discreteTiers
              ? !discreteTiers.includes(currentDuration)
              : !Number.isInteger(currentDuration) || currentDuration < minDuration || currentDuration > maxDuration) && (
              <> {t("wanDurationKept", { seconds: currentDuration })}</>
            )}
          </p>
        )}
      </div>

      {/* Collapsible D4 Spec Isolation Bar (Library workbench only) */}
      {specs && onSpecsChange && (
        <Collapsible open={isD4Open} onOpenChange={(open) => setD4Open(open)}>
          <Tooltip>
            <TooltipTrigger asChild>
              <CollapsibleTrigger asChild>
                <button
                  type="button"
                  data-testid="d4-collapsible-trigger"
                  aria-label={
                    isD4Open
                      ? t("d4SectionTitle")
                      : `${t("d4SectionTitle")} · ${currentAspect} · ${currentMode.toUpperCase()} · ${currentDuration}s`
                  }
                  className="flex w-full items-center justify-between gap-1.5 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-2.5 py-1.5 text-left transition-colors hover:border-[var(--zsx-border-strong)]"
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    <DimensionBadge dimension="D4" />
                    <span className="zsx-mono truncate text-[11px] text-[var(--zsx-dim-d4)]">
                      {currentAspect} · {currentMode.toUpperCase()} · {currentDuration}s
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {(lockedAspect || lockedInputMode) && (
                      <Lock
                        className="h-3 w-3 text-[var(--zsx-lock)]"
                        strokeWidth={2}
                        aria-hidden="true"
                      />
                    )}
                    <ChevronDown
                      className={`h-3.5 w-3.5 text-[var(--zsx-text-muted)] motion-safe:transition-transform ${
                        isD4Open ? "rotate-180" : ""
                      }`}
                      aria-hidden="true"
                    />
                  </div>
                </button>
              </CollapsibleTrigger>
            </TooltipTrigger>
            <TooltipContent side="left">{t("d4Tooltip")}</TooltipContent>
          </Tooltip>

          <CollapsibleContent className="pt-2">
            <section
              aria-label={t("d4SectionTitle")}
              className="flex flex-col gap-2.5 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2.5"
            >
              <div className="flex items-center justify-between gap-1.5">
                <h3 className="text-xs font-semibold text-[var(--zsx-text-primary)]">
                  {t("d4SectionTitle")}
                </h3>
                <Badge
                  variant="muted"
                  className="border border-[var(--zsx-border-subtle)] py-0.5 text-[10px] text-[var(--zsx-dim-d4)]"
                >
                  {t("d4SectionBadge")}
                </Badge>
              </div>
              <p className="text-[11px] leading-relaxed text-[var(--zsx-text-muted)]">
                {t("d4SectionHint")}
              </p>

              {/* Aspect Ratio */}
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="zsx-d4-aspect"
                    className="text-[11px] font-medium text-[var(--zsx-text-secondary)]"
                  >
                    {t("d4AspectRatio")}
                  </label>
                  {lockedAspect && (
                    <Badge variant="warning" className="text-[10px]">
                      <Lock className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                      {t("lockedTag")}
                    </Badge>
                  )}
                </div>
                <Select
                  value={currentAspect}
                  disabled={Boolean(lockedAspect)}
                  onValueChange={updateAspectRatio}
                >
                  <SelectTrigger
                    id="zsx-d4-aspect"
                    data-value={currentAspect}
                    disabled={Boolean(lockedAspect)}
                    className="zsx-mono h-8 text-xs"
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

              {/* Input Mode */}
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="zsx-d4-mode"
                    className="text-[11px] font-medium text-[var(--zsx-text-secondary)]"
                  >
                    {t("d4InputMode")}
                  </label>
                  {lockedInputMode && (
                    <Badge variant="warning" className="text-[10px]">
                      <Lock className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                      {t("lockedTag")}
                    </Badge>
                  )}
                </div>
                <Select
                  value={currentMode}
                  disabled={Boolean(lockedInputMode)}
                  onValueChange={(val) => updateInputMode(val as InputMode)}
                >
                  <SelectTrigger
                    id="zsx-d4-mode"
                    data-value={currentMode}
                    disabled={Boolean(lockedInputMode)}
                    className="zsx-mono h-8 text-xs"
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

              {/* Duration Slider + Presets */}
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="zsx-d4-duration"
                    className="text-[11px] font-medium text-[var(--zsx-text-secondary)]"
                  >
                    {t("d4DurationSec")}
                  </label>
                  <span className="zsx-mono text-xs font-semibold text-[var(--zsx-text-primary)]">
                    {currentDuration}s
                  </span>
                </div>
                <input
                  id="zsx-d4-duration"
                  aria-describedby={wanDuration ? "zsx-wan-duration-hint" : showDurationHint ? "zsx-model-duration-hint" : undefined}
                  type="range"
                  min={minDuration}
                  max={maxDuration}
                  step={sliderTiers?.[1] !== undefined ? sliderTiers[1] - minDuration : 1}
                  value={currentDuration}
                  onChange={(e) => updateDuration(Number(e.target.value))}
                  className="w-full accent-[var(--zsx-accent)]"
                />
                <div className="flex justify-between gap-1">
                  {presets.map((presetSec) => (
                    <Button
                      key={presetSec}
                      aria-pressed={currentDuration === presetSec}
                      variant={currentDuration === presetSec ? "default" : "outline"}
                      size="xs"
                      onClick={() => updateDuration(presetSec)}
                      className="zsx-mono flex-1 px-1 text-[10px]"
                    >
                      {presetSec}s
                    </Button>
                  ))}
                </div>
              </div>

              {/* Commercial Only Switch */}
              <div className="flex items-center justify-between gap-2 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-2 py-1.5 text-xs">
                <label
                  htmlFor="zsx-d4-commercial"
                  className="flex cursor-pointer items-center gap-1.5 text-[var(--zsx-text-primary)]"
                >
                  <ShieldCheck
                    className="h-3.5 w-3.5 text-[var(--zsx-support-native)]"
                    aria-hidden="true"
                  />
                  <span>{t("d4CommercialOnly")}</span>
                </label>
                <Switch
                  id="zsx-d4-commercial"
                  checked={isCommercial}
                  onCheckedChange={toggleCommercial}
                />
              </div>

              {(lockedAspect || lockedInputMode) && (
                <GuardrailBadge
                  mode="force_lock"
                  locale={locale}
                  reason={t("lockedByRecipeDetail", { details: lockDetails })}
                />
              )}
            </section>
          </CollapsibleContent>
        </Collapsible>
      )}

      {/* Blocked Banner */}
      {isBlocked && (
        <div
          role="alert"
          data-compiler-blocked="true"
          className="flex flex-col gap-2 rounded-lg border border-[var(--zsx-blocked)] bg-[var(--zsx-blocked-soft)] p-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--zsx-blocked)]">
              {t("blockedBannerTitle")}
            </span>
            <Button variant="danger" size="xs" onClick={handleResolveAll}>
              {t("unblockAction")}
            </Button>
          </div>
          <div className="flex flex-col gap-1.5">
            {compileResult.blocked.map((issue, idx) => {
              const fixSuffix = issue.suggestedFix
                ? locale === "zh-CN"
                  ? `（${issue.suggestedFix}）`
                  : ` (${issue.suggestedFix})`
                : "";
              return (
                <div key={`${issue.ruleId}-${idx}`} data-blocked-rule={issue.ruleId}>
                  <GuardrailBadge
                    mode="blocked"
                    locale={locale}
                    reason={
                      showSemanticIds
                        ? `${issue.ruleId}: ${issue.message}${fixSuffix}`
                        : `${issue.message}${fixSuffix}`
                    }
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Warnings */}
      {compileResult.warnings.length > 0 && (
        <div className="flex flex-col gap-1.5" aria-label={t("warningsTitle")}>
          {compileResult.warnings.map((w, idx) => (
            <div key={`${w.code}-${idx}`} data-warning-code={w.code}>
              <GuardrailBadge
                mode="warning"
                locale={locale}
                reason={showSemanticIds ? `${w.code}: ${w.message}` : w.message}
              />
            </div>
          ))}
        </div>
      )}

      {/* Story & Detail Supplement (freeText) */}
      {onFreeTextChange && (
        <section className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="zsx-compiler-freetext"
              className="text-xs font-semibold text-[var(--zsx-text-primary)]"
            >
              {t("freeTextLabel")}
            </label>
            {Boolean(freeText && freeText.trim().length > 0) && (
              <Button
                variant="ghost"
                size="xs"
                data-testid="compiler-freetext-clear-btn"
                onClick={() => onFreeTextChange("")}
              >
                {t("freeTextClear")}
              </Button>
            )}
          </div>
          <textarea
            id="zsx-compiler-freetext"
            data-testid="compiler-freetext-input"
            rows={2}
            value={freeText ?? ""}
            onChange={(e) => onFreeTextChange(e.target.value)}
            placeholder={t("freeTextPlaceholder")}
            className="zsx-scroll w-full resize-y rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] px-2.5 py-1.5 text-xs leading-relaxed text-[var(--zsx-text-primary)] placeholder:text-[var(--zsx-text-muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--zsx-accent)]"
          />
        </section>
      )}

      {/* Compiled Prompt */}
      <section className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5">
            <h3 className="text-xs font-semibold text-[var(--zsx-text-primary)]">
              {t("promptSectionTitle")}
            </h3>
            {adoptedRefine && !viewingBaseline && (
              <Badge
                variant="accent"
                data-testid="compiler-ai-adopted-badge"
                className="rounded-full px-2 py-0.5 text-[10px]"
              >
                {t("aiRefineAdoptedBadge")}
              </Badge>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            {showZeroD4VerifiedBadge && (
              <Badge variant="success" className="rounded-full px-2 py-0.5 text-[10px]">
                <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                {t("zeroD4Verified")}
              </Badge>
            )}
            <Button
              variant="outline"
              size="xs"
              data-testid="compiler-ai-refine-btn"
              disabled={isBlocked || !compileResult.prompt}
              onClick={() => setAiDrawerOpen(true)}
            >
              <Sparkles className="h-3 w-3 text-[var(--zsx-accent)]" aria-hidden="true" />
              <span>{t("aiRefineBtn")}</span>
            </Button>
            {project && (
              <Button
                variant="outline"
                size="xs"
                data-testid="compiler-reverse-inference-btn"
                disabled={isBlocked || !compileResult.prompt}
                onClick={() => setReverseDialogOpen(true)}
              >
                <Sparkles className="h-3 w-3 text-[var(--zsx-accent)]" aria-hidden="true" />
                <span>{locale === "en-US" ? "Region reverse" : "区域反推"}</span>
              </Button>
            )}
          </div>
        </div>

        {adoptedRefine && (
          <div
            data-testid="compiler-ai-status-bar"
            className="flex flex-wrap items-center justify-between gap-1.5 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-2 py-1 text-[11px]"
          >
            <span
              data-testid="compiler-ai-status-text"
              className={
                isAdoptedStale && !rebindConfirmed
                  ? "text-[var(--zsx-warning)]"
                  : "text-[var(--zsx-text-secondary)]"
              }
            >
              {isAdoptedStale && !rebindConfirmed
                ? t("aiRefineBaselineChangedBanner", {
                    defaultValue:
                      locale === "en-US"
                        ? "Baseline changed; reconfirm before using this refinement."
                        : "基线已变化，请重新确认后再使用该润色。",
                  })
                : t("aiRefineAdoptedBadge")}
              {adoptedRefine.id && (
                <span className="zsx-mono ml-1 text-[10px] opacity-80">
                  {t("aiRefineUsedVersion", {
                    version: adoptedRefine.id,
                    defaultValue: locale === "en-US" ? `Used: ${adoptedRefine.id}` : `使用版本：${adoptedRefine.id}`,
                  })}
                </span>
              )}
            </span>
            <div className="flex items-center gap-1">
              {isAdoptedStale && !rebindConfirmed && (
                <Button
                  variant="outline"
                  size="xs"
                  data-testid="compiler-ai-rebind-btn"
                  onClick={() => {
                    setRebindConfirmed(true);
                    setAdoptedRefine((prev) =>
                      prev
                        ? {
                            ...prev,
                            baselineSnapshot: compileResult.prompt,
                            text: compileResult.prompt,
                          }
                        : prev,
                    );
                  }}
                >
                  {t("aiRefineRebindBtn", {
                    defaultValue: locale === "en-US" ? "Reconfirm baseline" : "重新确认基线",
                  })}
                </Button>
              )}
              <Button
                variant="ghost"
                size="xs"
                data-testid="compiler-ai-toggle-view-btn"
                onClick={() => setViewingBaseline((v) => !v)}
              >
                {viewingBaseline ? t("aiRefineSwitchToRefined") : t("aiRefineViewBaseline")}
              </Button>
              <Button
                variant="ghost"
                size="xs"
                data-testid="compiler-ai-restore-btn"
                onClick={() => {
                  setAdoptedRefine(null);
                  setViewingBaseline(false);
                  setRebindConfirmed(false);
                }}
              >
                {t("aiRefineRestoreBtn")}
              </Button>
            </div>
          </div>
        )}

        {persistedRefineAdoptions && persistedRefineAdoptions.length > 0 && (
          <div
            data-testid="compiler-refine-adoptions"
            className="rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-2 py-1 text-[11px] text-[var(--zsx-text-secondary)]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-[var(--zsx-text-primary)]">
                {t("aiRefinePersistedCount", {
                  count: persistedRefineAdoptions.length,
                  defaultValue:
                    locale === "en-US"
                      ? `${persistedRefineAdoptions.length} refinement adoption(s) persisted`
                      : `已持久保存 ${persistedRefineAdoptions.length} 次润色采纳`,
                })}
              </span>
              <span className="zsx-mono text-[10px]">
                {persistedRefineAdoptions.at(-1)?.id}
              </span>
            </div>
          </div>
        )}

        <pre
          data-testid="compiled-prompt"
          className="zsx-scroll max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] p-2.5 text-xs leading-relaxed text-[var(--zsx-text-primary)]"
        >
          {displayedPromptText || (isBlocked ? "—" : "")}
        </pre>
      </section>

      {/* Negative Prompt */}
      {compileResult.negative && (
        <section className="flex flex-col gap-1">
          <h3 className="text-xs font-semibold text-[var(--zsx-text-secondary)]">
            {t("negativeSectionTitle")}
          </h3>
          <pre className="zsx-scroll max-h-24 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] p-2 text-xs text-[var(--zsx-text-secondary)]">
            {compileResult.negative}
          </pre>
        </section>
      )}

      {/* Params JSON */}
      <section className="flex flex-col gap-1.5">
        <h3 className="text-xs font-semibold text-[var(--zsx-text-primary)]">
          {t("paramsSectionTitle")}
        </h3>
        <pre
          data-testid="compiled-params"
          className="zsx-mono zsx-scroll max-h-48 overflow-auto rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] p-2.5 text-[11px] leading-relaxed text-[var(--zsx-text-secondary)]"
        >
          {paramsJson}
        </pre>
      </section>

      {/* Copy Actions */}
      <div className="flex flex-col gap-1.5 pt-1">
        <div className="grid grid-cols-2 gap-1.5">
          <Button
            variant="default"
            size="sm"
            data-testid="copy-prompt-btn"
            disabled={isBlocked || !displayedPromptText}
            onClick={() => handleCopy(t("copyTargetPrompt"), displayedPromptText)}
            className={`font-semibold text-[var(--zsx-accent-on-solid)] ${COPY_BUTTON_DISABLED_CLASS}`}
          >
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t("copyPrompt")}</span>
          </Button>
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="inline-flex">
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="copy-params-btn"
                  disabled={isBlocked}
                  onClick={() => handleCopy(t("copyTargetParams"), paramsJson)}
                  className={`w-full font-semibold ${COPY_BUTTON_DISABLED_CLASS}`}
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t("copyParams")}</span>
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent>{t("copyParamsTooltip")}</TooltipContent>
          </Tooltip>
        </div>

        <Button
          variant="outline"
          size="sm"
          data-testid="copy-full-btn"
          disabled={isBlocked}
          onClick={() =>
            handleCopy(t("copyTargetJson"), JSON.stringify(compileResult, null, 2))
          }
          className={`text-[var(--zsx-text-secondary)] ${COPY_BUTTON_DISABLED_CLASS}`}
        >
          <Copy className="h-3 w-3" aria-hidden="true" />
          <span>{t("copyFullJson")}</span>
        </Button>

        {isBlocked && (
          <p className="text-center text-[11px] text-[var(--zsx-blocked)]">
            {t("copyDisabledBlocked")}
          </p>
        )}

        {!isBlocked && failedText && <CopyFallback text={failedText} />}
        {!isBlocked && copiedKey && (
          <div
            role="status"
            className="inline-flex items-center justify-center gap-1 rounded-md border border-[var(--zsx-success)] bg-[var(--zsx-bg-elevated)] px-2 py-1 text-xs font-medium text-[var(--zsx-success)]"
          >
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t("copiedToast", { target: copiedKey })}</span>
          </div>
        )}
      </div>

      <AiRefineDrawer
        open={aiDrawerOpen}
        locale={locale}
        baselinePrompt={compileResult.prompt}
        targetModel={targetModel}
        targetModelLabel={targetModelLabel}
        language={refineLanguage}
        maxLengthChars={adapterMeta.maxLengthChars}
        subjectSummary={subjectSummary}
        aiSettings={effectiveAiSettings}
        onClose={() => setAiDrawerOpen(false)}
        onOpenSettings={onOpenAiSettings}
        onAdopt={(refinedPrompt) => {
          // LLM output is only a candidate; deterministic recompile + persistence decides validity.
          const persisted = onAdoptRefinement?.(refinedPrompt, compileResult.prompt);
          if (persisted === false) {
            return;
          }
          setAdoptedRefine({
            text: refinedPrompt,
            baselineSnapshot: compileResult.prompt,
          });
          setViewingBaseline(false);
        }}
      />
      {project && (
        <ReverseInferenceDialog
          open={reverseDialogOpen}
          locale={locale}
          project={project}
          baselinePrompt={compileResult.prompt}
          targetModel={targetModel}
          targetModelLabel={targetModelLabel}
          aiSettings={effectiveAiSettings}
          {...(desktopAiAdapter ? { desktopAdapter: desktopAiAdapter } : {})}
          onClose={() => setReverseDialogOpen(false)}
          onAdopt={(payload) => {
            const ok = onAdoptReverseInference?.(payload, compileResult.prompt);
            if (ok === false) {
              return false;
            }
            setAdoptedRefine({
              text: payload.refinedPrompt,
              baselineSnapshot: compileResult.prompt,
            });
            setViewingBaseline(false);
            return true;
          }}
        />
      )}
    </div>
  );
}
