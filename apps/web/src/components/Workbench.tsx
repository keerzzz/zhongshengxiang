import {
  isHumanSubjectPack,
  resolveExistingSubjectGroupsForAppend,
} from "../utils/actor-expressions.js";
import {
  ProjectArchiveError,
  getDesktopPlatformBridge,
  openProjectArchiveDetailed,
} from "../utils/platform-bridge.js";
import type { ProjectCompatibilityReport } from "@zsx/spec";
import { createCompiler, expandRecipes, productionFailure, reviewRefinedPrompt, type CompileInput } from "@zsx/compiler";
import type { ReviewedEdit } from "../utils/refine-review.js";
import { candidatePreview, creativeFingerprint, recordRefineAdoption, retireChangedSelections } from "../utils/refine-adoption.js";
import { canonicalJson } from "../utils/generation-records.js";
import { compileShotWithSpatial } from "../utils/shot-spatial-compile.js";
import { createC2LexiconRegistry } from "../utils/episodic-assets.js";
import { createLexiconRegistry, type LexiconBundleInput } from "@zsx/lexicon";
import {
  ProjectSchema,
  type CanvasAssetSpec,
  type CanvasBindings,
  type CanvasEdgeSpec,
  type CharacterPack,
  type ElementId,
  type Project,
  type RecipeId,
  type SceneSpec,
  type Shot,
  type Spec,
  type TargetModelId,
  type Tier,
} from "@zsx/spec";
import { clampClipDuration } from "@zsx/timeline";
import {
  AppShell,
  Badge,
  Button,
  NativeDialog,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@zsx/ui";
import {
  ArrowLeft,
  Box,
  Check,
  Clapperboard,
  Columns2,
  Command,
  Download,
  FolderPlus,
  Layers,
  PanelLeft,
  PanelRight,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Save,
  Send,
  Settings,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import {
  Suspense,
  lazy,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import { I18nextProvider, useTranslation } from "react-i18next";
import {
  CAT_SNOW_NIGHT_PRESET_ELEMENTS,
  buildLexiconMetadata,
  loadWebLexicon,
  MODEL_CATALOG,
  STARTER_LEXICON_BUNDLE,
  validateAndParseLexiconBundle,
  type LexiconSourceKind,
} from "../data/starter-lexicon.js";
import {
  applyProjectLexiconProvenance,
  resolveCompiledLexiconRef,
  upgradeProjectLexiconRef,
  type LexiconMetadata,
} from "../utils/lexicon-info.js";
import { prepareProjectArchive, syncProjectMediaManifest } from "../utils/media-manifest.js";
import {
  readStoredLocale,
  setAppLocale,
  webI18n,
  type Locale,
} from "../i18n.js";
import { transferFileHint } from "../utils/workflow-import.js";
import {
  MAX_IMPORT_JSON_BYTES,
  createDefaultStudioProject,
  createLocalProjectStore,
  readActiveProjectId,
  writeActiveProjectId,
  type PersistProjectResult,
  type ProjectWithRevision,
} from "../store/local-project-store.js";
import {
  AGE_STAGE_HEIGHT_MAP,
  extractActiveSubjectPackElements,
  extractScenePackElements,
  extractStyleBibleElements,
  mergeUpdatedCharacterPack,
  mergeUpdatedScenePack,
} from "../utils/project-asset-refs.js";
import {
  EMPTY_ASSET_SELECTION_STATE,
  applyAssetAction,
  flattenSelectionStateToIds,
  getElementAssetRole,
  hydrateSelectionStateFromIds,
  isElementApplicableToModality,
  mergeElementsWithCardinality,
  resolveUnifiedElementAction,
  type AssetActionKind,
  type AssetSelectionState,
} from "../utils/selection-cardinality.js";
import {
  addElementsToCustomCategory,
  createCustomCategory,
  deleteCustomCategory,
  readCustomCategories,
  renameCustomCategory,
  saveCustomCategories,
  type CustomCategory,
} from "../utils/custom-categories.js";
import { alignProjectTimeline, identifyTimelineClips, isViduRunwayOrLuma, readCompiledDuration, usesCompiledDuration, type StudioStageMode } from "../utils/project-timeline.js";
import { computeLibraryFacets, type LibraryScope, type LibrarySupport } from "../utils/taxonomy.js";
import {
  readUserSettings,
  resolveModelVersion,
  saveUserSettings,
  type UserSettings,
} from "../utils/user-settings.js";
import type { InspectableAsset } from "./AssetDetailDialog.js";
import { CompilerPanel } from "./CompilerPanel.js";
import { ElementGrid, resolveElementForbiddenReason } from "./ElementGrid.js";
import { FilterSidebar } from "./FilterSidebar.js";
import {
  LibraryFilterHeader,
  type LibraryPrimaryTab,
  type LibraryViewDensity,
} from "./LibraryFilterHeader.js";
import { ProjectAssetsView } from "./ProjectAssetsView.js";
import { RecipeGrid } from "./RecipeGrid.js";
import {
  SaveProjectPackDialog,
  type SaveCharacterPackPayload,
  type SavePackDialogMode,
  type SaveScenePackPayload,
  type SaveStyleBiblePayload,
} from "./SaveProjectPackDialog.js";
import { SelectionDock } from "./SelectionDock.js";

const LazyStudioView = lazy(async () => {
  const mod = await import("./StudioView.js");
  return { default: mod.StudioView };
});
const LazyExportView = lazy(async () => {
  const mod = await import("./ExportView.js");
  return { default: mod.ExportView };
});
const LazySettingsView = lazy(async () => {
  const mod = await import("./SettingsView.js");
  return { default: mod.SettingsView };
});
const LazyAssetDetailDialog = lazy(async () => {
  const mod = await import("./AssetDetailDialog.js");
  return { default: mod.AssetDetailDialog };
});
const LazyCommandDialog = lazy(async () => {
  const mod = await import("./CommandDialog.js");
  return { default: mod.CommandDialog };
});

export type WorkbenchViewMode = "library" | "studio" | "export" | "settings";

export interface WorkbenchProps {
  readonly defaultLocale?: Locale | undefined;
  readonly initialBundle?: LexiconBundleInput | undefined;
  readonly initialTargetModel?: TargetModelId | undefined;
  readonly initialSelectedElementIds?: readonly string[] | undefined;
  readonly initialRecipeIds?: readonly string[] | undefined;
  readonly skipAutoFetch?: boolean | undefined;
  readonly initialView?: WorkbenchViewMode | undefined;
  readonly initialStageMode?: StudioStageMode | undefined;
}

interface WorkbenchRouteState {
  readonly view: WorkbenchViewMode;
  readonly stageMode: StudioStageMode;
}

const DEFAULT_SPECS: Spec = {
  id: "SPC.WORKBENCH.ACTIVE",
  layer: "spec",
  dimension: "D4",
  prompt_injection_allowed: false,
  input_mode: "t2v",
  aspect_ratio: "16:9",
  duration_and_fps: {
    duration_sec: 5,
  },
  rights_and_compliance: {
    commercial_license_tier: "commercial",
  },
};

function getTargetPathForRoute(route: WorkbenchRouteState): string {
  if (route.view === "library") {
    return "/";
  }
  if (route.view === "export") {
    return "/export";
  }
  if (route.view === "settings") {
    return "/settings";
  }
  return route.stageMode === "stage3d" ? "/stage3d" : "/studio";
}

function readRouteFromLocation(): WorkbenchRouteState {
  if (typeof window === "undefined") {
    return { view: "library", stageMode: "canvas2d" };
  }
  const hash = window.location.hash;
  if (
    hash === "#/studio" ||
    hash === "#/stage3d" ||
    hash === "#/export" ||
    hash === "#/library" ||
    hash === "#/settings"
  ) {
    const migratedPath =
      hash === "#/stage3d"
        ? "/stage3d"
        : hash === "#/studio"
          ? "/studio"
          : hash === "#/export"
            ? "/export"
            : hash === "#/settings"
              ? "/settings"
              : "/";
    try {
      window.history.replaceState(null, "", migratedPath);
    } catch {
      // Ignore history write restrictions
    }
  }
  const pathname = window.location.pathname;
  if (pathname.startsWith("/settings")) {
    return { view: "settings", stageMode: "canvas2d" };
  }
  if (pathname.startsWith("/export")) {
    return { view: "export", stageMode: "canvas2d" };
  }
  if (pathname.startsWith("/stage3d")) {
    return { view: "studio", stageMode: "stage3d" };
  }
  if (pathname.startsWith("/studio")) {
    return { view: "studio", stageMode: "canvas2d" };
  }
  return { view: "library", stageMode: "canvas2d" };
}

function writePathForRoute(route: WorkbenchRouteState, replace = false): void {
  if (typeof window === "undefined") {
    return;
  }
  const targetPath = getTargetPathForRoute(route);
  if (window.location.pathname !== targetPath || window.location.hash !== "") {
    try {
      if (replace) {
        window.history.replaceState(null, "", targetPath);
      } else {
        window.history.pushState(null, "", targetPath);
      }
    } catch {
      // Ignore history write restrictions
    }
  }
}

function readEffectiveColorMode(): "light" | "dark" {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return "dark";
  }
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta?.content === "light") {
    return "light";
  }
  if (meta?.content === "dark") {
    return "dark";
  }
  if (typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  return "dark";
}

function WorkbenchInner({
  defaultLocale,
  initialBundle,
  initialTargetModel,
  initialSelectedElementIds,
  initialRecipeIds,
  skipAutoFetch = false,
  initialView,
  initialStageMode,
}: WorkbenchProps) {
  const { t } = useTranslation();
  const [locale, setLocale] = useState<Locale>(() => defaultLocale ?? readStoredLocale());
  const [userSettings, setUserSettings] = useState<UserSettings>(() => readUserSettings());
  const updateUserSettings = useCallback((next: UserSettings) => {
    setUserSettings(next);
    saveUserSettings(next);
  }, []);
  const [viewMode, setViewMode] = useState<WorkbenchViewMode>(
    () => initialView ?? readRouteFromLocation().view,
  );
  const [studioStageMode, setStudioStageMode] = useState<StudioStageMode>(
    () => initialStageMode ?? readRouteFromLocation().stageMode,
  );
  const [routeHistory, setRouteHistory] = useState<WorkbenchRouteState[]>([]);
  const [customCategories, setCustomCategories] = useState<CustomCategory[]>(() =>
    readCustomCategories(),
  );
  const [activeCustomCategoryId, setActiveCustomCategoryId] = useState<string | null>(null);
  const [studioResetNonce, setStudioResetNonce] = useState(0);
  const [studioHydrationRevision, setStudioHydrationRevision] = useState(0);
  const [isSavingStudio, setIsSavingStudio] = useState(false);
  const [studioSaveToast, setStudioSaveToast] = useState<string | null>(null);
  const [persistStatus, setPersistStatus] = useState<PersistProjectResult | null>(null);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [projectCompatibility, setProjectCompatibility] = useState<{
    readonly report: ProjectCompatibilityReport;
    readonly readOnly: boolean;
  } | null>(null);
  // A growth write must finish before its draft becomes the current project.
  const pendingCommits = useRef(new WeakSet<Project>());
  const [saveConflict, setSaveConflict] = useState<{
    readonly localProject: Project;
    readonly latestProject?: Project | undefined;
    readonly currentRevision?: number | undefined;
  } | null>(null);
  const preservedUnknownRef = useRef<Readonly<Record<string, unknown>> | undefined>(undefined);
  const [studioImportError, setStudioImportError] = useState<string | null>(null);
  const [cardinalityNotice, setCardinalityNotice] = useState<string | null>(null);
  const [undoSnapshot, setUndoSnapshot] = useState<AssetSelectionState | null>(null);
  const [pendingNewSubject, setPendingNewSubject] = useState(false);
  const [packDialogMode, setPackDialogMode] = useState<SavePackDialogMode | null>(null);
  const [editingCharacter, setEditingCharacter] = useState<CharacterPack | null>(null);
  const [editingScene, setEditingScene] = useState<SceneSpec | null>(null);
  const [multiSubjectSendOpen, setMultiSubjectSendOpen] = useState(false);
  const [colorMode, setColorMode] = useState<"light" | "dark">(() =>
    readEffectiveColorMode(),
  );

  const [bundle, setBundle] = useState<LexiconBundleInput>(
    initialBundle ?? STARTER_LEXICON_BUNDLE,
  );
  const [lexiconSource, setLexiconSource] = useState<LexiconSourceKind>("starter");
  const [lexiconMetadata, setLexiconMetadata] = useState<LexiconMetadata>(() =>
    buildLexiconMetadata(initialBundle ?? STARTER_LEXICON_BUNDLE, "starter"),
  );
  const [lexiconMissingReason, setLexiconMissingReason] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);

  const [searchText, setSearchText] = useState("");
  const [activeTab, setActiveTab] = useState<LibraryPrimaryTab>("D1");
  const [scope, setScope] = useState<LibraryScope>("D1");
  const [l1Key, setL1Key] = useState<string | null>(null);
  const [l2Key, setL2Key] = useState<string | null>(null);
  const [l3Key, setL3Key] = useState<string | null>(null);
  const [recipeGroupKey, setRecipeGroupKey] = useState<string | null>(null);
  const [tierFilter, setTierFilter] = useState<Tier | "ALL">("ALL");
  const [supportFilter, setSupportFilter] = useState<LibrarySupport | "ALL">("ALL");
  const [imageApplicableOnly, setImageApplicableOnly] = useState(false);
  const [density, setDensity] = useState<LibraryViewDensity>("grid");
  const [specs, setSpecs] = useState<Spec>(DEFAULT_SPECS);

  const [targetModel, setTargetModel] = useState<TargetModelId>(
    () => initialTargetModel ?? readUserSettings().defaultModel,
  );
  const [selectionState, setSelectionState] = useState<AssetSelectionState>(() =>
    initialSelectedElementIds
      ? hydrateSelectionStateFromIds(initialSelectedElementIds)
      : EMPTY_ASSET_SELECTION_STATE,
  );
  const selectedElementIds = useMemo(
    () => flattenSelectionStateToIds(selectionState),
    [selectionState],
  );
  const [freeText, setFreeText] = useState("");
  const [activeRecipeIds, setActiveRecipeIds] = useState<string[]>(() =>
    initialRecipeIds ? [...initialRecipeIds] : [],
  );

  const projectStore = useMemo(() => createLocalProjectStore(), []);
  const [studioProject, setStudioProject] = useState<Project>(() =>
    createDefaultStudioProject(),
  );
  const usesVersionedAssets = Boolean(studioProject.assetVersions?.length);
  const registry = useMemo(
    () => usesVersionedAssets ? createC2LexiconRegistry(bundle) : createLexiconRegistry(bundle),
    [bundle, usesVersionedAssets],
  );
  const exportLexiconRef = useMemo(() => viewMode === "export"
    ? resolveCompiledLexiconRef(studioProject, { compiledMetadata: lexiconMetadata, bundle })
    : undefined, [viewMode, studioProject, lexiconMetadata, bundle]);
  const studioProjectRef = useRef<Project>(studioProject);
  studioProjectRef.current = studioProject;
  const [studioSelectedShotId, setStudioSelectedShotId] = useState<string | null>(
    () => studioProject.shots[0]?.id ?? null,
  );
  const projectModifiedRef = useRef(false);
  // Each opening (including a same-ID import) owns its revision and read-only state.
  // Already queued writes keep that object even when a different project becomes active.
  const projectSelectionRef = useRef<{ revision: number | undefined; readOnly: boolean; saves?: Promise<void> }>({
    revision: undefined, readOnly: false,
  });
  const renderedSelection = projectSelectionRef.current;
  const projectOriginRef = useRef<"untouched_demo" | "persisted">("untouched_demo");
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const reportPersistResult = useCallback(
    (res: PersistProjectResult) => {
      setPersistStatus(res);
      if (res.durable) {
        setStudioSaveToast(t("studioSavedToast"));
        setHasUnsavedChanges(false);
      } else {
        setStudioSaveToast(null);
        setHasUnsavedChanges(true);
      }
      return res;
    },
    [t],
  );
  const lexiconMetadataRef = useRef<LexiconMetadata>(lexiconMetadata);
  lexiconMetadataRef.current = lexiconMetadata;
  const bundleRef = useRef<LexiconBundleInput>(bundle);
  bundleRef.current = bundle;
  // A2: auto-save must stay synchronous/cheap. Lexicon provenance is pure metadata;
  // media manifest hashing (data URL decode + SHA-256) is computed on explicit save/export
  // so a reload immediately after an edit never races an unfinished digest pass.
  const attachProjectMetadata = useCallback(
    async (
      project: Project,
      options?: {
        readonly includeMediaManifest?: boolean | undefined;
      },
    ): Promise<Project> => {
      // R11: keep the project original requirement lexicon (`lexiconRef`) untouched on save,
      // record the currently available lexicon (`availableLexiconRef`) and real dependency gaps,
      // and only replace the original after explicit user confirmation.
      const withLexicon: Project = applyProjectLexiconProvenance(
        project,
        lexiconMetadataRef.current,
        {
          bundle: bundleRef.current,
        },
      );
      if (!options?.includeMediaManifest) {
        return withLexicon;
      }
      try {
        return await syncProjectMediaManifest(withLexicon);
      } catch {
        // Media manifest is best-effort metadata; never block saving the project draft.
        return withLexicon;
      }
    },
    [],
  );
  const saveProjectSnapshot = useCallback(
    (
      project: Project,
      options?: {
        readonly includeMediaManifest?: boolean | undefined;
        readonly opening?: { readonly preservedUnknown?: Readonly<Record<string, unknown>> | undefined } | undefined;
        readonly previous?: Project | undefined;
      },
    ): Promise<PersistProjectResult> => {
      const selection = projectSelectionRef.current;
      // Each edit already queues its own save. A second timer could overwrite a later
      // manual save of the same snapshot, including the freshly computed media manifest.
      if (!options?.opening && !options?.previous) setHasUnsavedChanges(true);
      const unknown = options?.opening ? options.opening.preservedUnknown : preservedUnknownRef.current;
      const run = async (): Promise<PersistProjectResult> => {
        if (!mountedRef.current) {
          return { ok: false, durable: false, backend: "memory", reason: "storage_unavailable" };
        }
        if (selection.readOnly && !options?.opening) {
          if (selection === projectSelectionRef.current) setHasUnsavedChanges(true);
          return {
            ok: false,
            durable: false,
            backend: "memory",
            reason: "storage_unavailable",
            errorMessage: "Compatibility-mode project; save an explicit compatibility copy instead.",
          };
        }
        let res: PersistProjectResult;
        try {
          const enriched = await attachProjectMetadata(project, options);
          if (!options?.previous && !options?.opening && selection === projectSelectionRef.current &&
              studioProjectRef.current !== project && studioProjectRef.current.id === project.id) {
            return { ok: false, durable: false, backend: "memory", reason: "stale_revision" };
          }
          if (options?.previous || options?.includeMediaManifest || options?.opening) {
            const { budget } = await prepareProjectArchive(enriched, { mode: "backup", preservedUnknown: unknown });
            if (!budget.withinLimit) throw new ProjectArchiveError("Backup exceeds 25 MiB.", { code: "too_large" });
          }
          if (options?.opening && selection !== projectSelectionRef.current) {
            return { ok: false, durable: false, backend: "memory", reason: "stale_revision" };
          }
          if (options?.previous &&
              (selection !== projectSelectionRef.current || options.previous !== studioProjectRef.current)) {
            return { ok: false, durable: false, backend: "memory", reason: "stale_revision" };
          }
          res = await projectStore.saveProjectWithStatus(enriched, {
            baseRevision: options?.opening ? 0 : selection.revision, activate: false, preservedUnknown: unknown,
          });
        } catch (err) {
          res = {
            ok: false,
            durable: false,
            backend: "memory",
            reason: err instanceof ProjectArchiveError && err.code === "too_large" ? "too_large" : "storage_unavailable",
            errorMessage: err instanceof Error ? err.message : String(err),
          };
        }
        // An import owns a new revision. Do not advance the currently open document.
        if (options?.opening) {
          if (!res.durable && res.reason !== "stale_revision") projectStore.discardMemoryDraft?.(project.id);
          return res;
        }
        if (res.durable && res.revision !== undefined) selection.revision = res.revision;
        if (!mountedRef.current || selection !== projectSelectionRef.current) return res;
        if (!options?.previous && studioProjectRef.current !== project) return res;
        if (options?.previous) {
          if (options.previous !== studioProjectRef.current) return { ...res, ok: false, durable: false };
          if (res.durable) {
            projectModifiedRef.current = false;
            studioProjectRef.current = project;
            setStudioProject(project);
          } else {
            projectStore.discardMemoryDraft?.(project.id);
          }
        }
        if (res.durable) writeActiveProjectId(project.id);
        if (res.reason === "stale_revision") {
          // R02: never overwrite the newer draft; keep this tab draft in memory and let the user
          // save a copy or reload the latest stored version.
          setSaveConflict({
            localProject: options?.previous ?? project,
            ...(res.latestProject !== undefined ? { latestProject: res.latestProject } : {}),
            ...(res.currentRevision !== undefined ? { currentRevision: res.currentRevision } : {}),
          });
          setStudioSaveToast(null);
          setHasUnsavedChanges(true);
          return res;
        }
        if (res.ok) {
          setSaveConflict(null);
        }
        return reportPersistResult(res);
      };
      if (options?.opening && project.id !== studioProjectRef.current.id) return run();
      const queued = (selection.saves ?? Promise.resolve()).then(run, run);
      selection.saves = queued.then(() => undefined, () => undefined);
      return queued;
    },
    [attachProjectMetadata, projectStore, reportPersistResult],
  );
  // Growth writes are published only after the same project revision was saved.
  const commitProject = useCallback(async (previous: Project, next: Project) => {
    if (studioProjectRef.current !== previous || previous.id !== next.id ||
        projectSelectionRef.current.readOnly || saveConflict) return false;
    if (pendingCommits.current.has(previous)) return false;
    const selection = projectSelectionRef.current;
    pendingCommits.current.add(previous);
    try {
      const draft = retireChangedSelections(previous, identifyTimelineClips(next), registry);
      const result = await saveProjectSnapshot(draft, { previous });
      return result.durable && selection === projectSelectionRef.current;
    } finally {
      pendingCommits.current.delete(previous);
    }
  }, [registry, saveConflict, saveProjectSnapshot]);
  const [hasEngagedStudio, setHasEngagedStudio] = useState(
    () => initialView === "studio",
  );

  const [bannerVisible, setBannerVisible] = useState(true);
  const [commandOpen, setCommandOpen] = useState(false);
  const [inspectTarget, setInspectTarget] = useState<InspectableAsset | null>(null);
  const [drawer, setDrawer] = useState<"left" | "right" | null>(null);
  const hasDirectory = viewMode === "library" && activeTab !== "PROJECT";
  const rightDrawerOpen = drawer === "right";
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const compilerToggle = useRef<HTMLButtonElement>(null);
  const compilerDrawerTrigger = useRef<HTMLButtonElement>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const projectArchiveInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setAppLocale(locale);
    if (typeof document !== "undefined") {
      document.documentElement.lang = locale;
      document.title = webI18n.t("documentTitle", { lng: locale });
    }
  }, [locale]);

  // Hydrate active persisted project (supporting non-default IDs, imported projects, and saved demo ID)
  const restoreCompatibility = useCallback((entry?: ProjectWithRevision) => {
    const report = entry?.report;
    const restricted = Boolean(report && (report.kind !== "current" || !report.canEditSafely));
    preservedUnknownRef.current = entry?.preservedUnknown;
    setProjectCompatibility(restricted && report ? { report, readOnly: report.kind === "future" } : null);
    return restricted;
  }, []);

  useEffect(() => {
    const preferredId = readActiveProjectId();
    if (skipAutoFetch && !preferredId) {
      return;
    }
    let active = true;
    const selectionAtStart = projectSelectionRef.current;
    const hydrate = async () => {
      const savedActiveId = readActiveProjectId();
      let restored: Project | undefined;
      let stored: ProjectWithRevision | undefined;
      if (savedActiveId) {
        stored = await projectStore.getProjectWithRevision(savedActiveId);
        restored = stored?.project;
        if (!restored) {
          restored = await projectStore.getProject(savedActiveId);
        }
      }
      if (!restored) {
        const allSaved = await projectStore.listProjects();
        if (allSaved.length > 0) {
          const chosen =
            (savedActiveId ? allSaved.find((p) => p.id === savedActiveId) : undefined) ??
            allSaved.find((p) => p.id !== "proj-cat-snow-night") ??
            allSaved[0];
          restored = chosen;
          if (chosen) {
            stored = await projectStore.getProjectWithRevision(chosen.id);
            restored = stored?.project ?? chosen;
          }
        }
      }
      if (
        active &&
        restored &&
        !projectModifiedRef.current &&
        projectSelectionRef.current === selectionAtStart
      ) {
        projectOriginRef.current = "persisted";
        writeActiveProjectId(restored.id);
        const readOnly = restoreCompatibility(stored);
        projectSelectionRef.current = { revision: stored?.revision, readOnly };
        setSaveConflict(null);
        const editable = readOnly ? restored : identifyTimelineClips(restored);
        studioProjectRef.current = editable;
        setStudioProject(editable);
        setStudioSelectedShotId((prevSelected) =>
          prevSelected && editable.shots.some((s) => s.id === prevSelected)
            ? prevSelected
            : (editable.shots[0]?.id ?? null),
        );
        if (editable.id !== "proj-cat-snow-night") {
          setHasEngagedStudio(true);
        }
        setStudioHydrationRevision((rev) => rev + 1);
      }
    };
    void hydrate();
    return () => {
      active = false;
    };
  }, [projectStore, restoreCompatibility, skipAutoFetch]);

  // Warn before closing or leaving while changes are unsaved or only in memory.
  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!hasUnsavedChanges && persistStatus?.durable !== false) {
        return;
      }
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [hasUnsavedChanges, persistStatus]);

  // Clean History API routing + browser Back/Forward synchronization
  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    if (initialView === undefined && initialStageMode === undefined) {
      writePathForRoute({ view: viewMode, stageMode: studioStageMode }, true);
    }
    const handlePopState = () => {
      const next = readRouteFromLocation();
      setViewMode(next.view);
      setStudioStageMode(next.stageMode);
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  // Each durable write returns a fresh result even when the success text stays the same.
  useEffect(() => {
    if (!studioSaveToast) {
      return;
    }
    const timer = window.setTimeout(() => setStudioSaveToast(null), 2400);
    return () => window.clearTimeout(timer);
  }, [studioSaveToast, persistStatus]);

  useEffect(() => {
    if (!studioImportError) {
      return;
    }
    const timer = window.setTimeout(() => setStudioImportError(null), 4000);
    return () => window.clearTimeout(timer);
  }, [studioImportError]);

  useEffect(() => {
    if (!cardinalityNotice) {
      return;
    }
    const timer = window.setTimeout(() => setCardinalityNotice(null), 2600);
    return () => window.clearTimeout(timer);
  }, [cardinalityNotice]);

  // Track <meta name="color-scheme"> mutations from ThemeToggle
  useEffect(() => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") {
      return;
    }
    const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    if (!meta) {
      return;
    }
    const observer = new MutationObserver(() => {
      setColorMode(readEffectiveColorMode());
    });
    observer.observe(meta, { attributes: true, attributeFilter: ["content"] });
    return () => observer.disconnect();
  }, []);

  // Try loading /__zsx_local_lexicon.json in Vite dev mode; static prod falls back automatically
  useEffect(() => {
    if (skipAutoFetch || initialBundle) {
      return;
    }
    let active = true;
    void loadWebLexicon().then((loaded) => {
      if (!active) return;
      setBundle(loaded.bundle);
      setLexiconSource(loaded.source);
      setLexiconMetadata(loaded.metadata);
      setLexiconMissingReason(loaded.missingReason ?? null);
    });
    return () => {
      active = false;
    };
  }, [initialBundle, skipAutoFetch]);

  // Global Cmd+K / Ctrl+K shortcut
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCommandOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const switchRoute = (next: WorkbenchRouteState) => {
    if (next.view !== viewMode || next.stageMode !== studioStageMode) {
      setRouteHistory((prev) => [...prev, { view: viewMode, stageMode: studioStageMode }]);
    }
    setViewMode(next.view);
    setStudioStageMode(next.stageMode);
    writePathForRoute(next);
  };

  const handleStepBack = () => {
    const prevRoute = routeHistory[routeHistory.length - 1];
    if (!prevRoute) {
      return;
    }
    setRouteHistory((prev) => prev.slice(0, -1));
    setViewMode(prevRoute.view);
    setStudioStageMode(prevRoute.stageMode);
    writePathForRoute(prevRoute);
  };

  const handleStudioStageModeChange = (nextMode: StudioStageMode) => {
    if (nextMode !== studioStageMode) {
      setRouteHistory((prev) => [...prev, { view: viewMode, stageMode: studioStageMode }]);
    }
    setStudioStageMode(nextMode);
    writePathForRoute({ view: "studio", stageMode: nextMode });
  };

  const handleReloadLatestProject = useCallback(async () => {
    if (!saveConflict) return;
    const selection = projectSelectionRef.current;
    projectStore.discardMemoryDraft?.(saveConflict.localProject.id);
    const withRev = await projectStore.getProjectWithRevision(saveConflict.localProject.id);
    const loaded = withRev?.project ?? saveConflict.latestProject;
    if (!loaded || selection !== projectSelectionRef.current) return;
    const readOnly = restoreCompatibility(withRev);
    const latest = readOnly ? loaded : identifyTimelineClips(loaded);
    projectSelectionRef.current = {
      revision: withRev?.revision ?? saveConflict.currentRevision, readOnly,
    };
    writeActiveProjectId(latest.id);
    setSaveConflict(null);
    setPersistStatus(null);
    projectModifiedRef.current = false;
    projectOriginRef.current = "persisted";
    studioProjectRef.current = latest;
    setStudioProject(latest);
    setStudioSelectedShotId(latest.shots[0]?.id ?? null);
    setStudioHydrationRevision((rev) => rev + 1);
    setStudioResetNonce((n) => n + 1);
    setHasUnsavedChanges(false);
    setStudioSaveToast(t("studioSaveConflictReloadedToast", {
      defaultValue: locale === "en-US" ? "Reloaded the latest stored draft." : "已重新加载最新持久稿。",
    }));
  }, [locale, projectStore, restoreCompatibility, saveConflict, t]);

  const handleSaveConflictCopy = useCallback(async () => {
    if (!saveConflict) return;
    const selection = projectSelectionRef.current;
    const base = saveConflict.localProject;
    const copyId = `${base.id}-copy-${Date.now().toString(36)}`;
    const copyName = {
      zh: `${typeof base.name === "string" ? base.name : base.name.zh}（副本）`,
      en: `${typeof base.name === "string" ? base.name : base.name.en} (copy)`,
    };
    const copy: Project = { ...base, id: copyId, name: copyName };
    const res = await saveProjectSnapshot(copy, { opening: {} });
    if (selection !== projectSelectionRef.current) return;
    reportPersistResult(res);
    if (res.durable && selection === projectSelectionRef.current) {
      setSaveConflict(null);
      writeActiveProjectId(copy.id);
      preservedUnknownRef.current = undefined;
      projectSelectionRef.current = { revision: res.revision, readOnly: false };
      projectModifiedRef.current = false;
      studioProjectRef.current = copy;
      setStudioProject(copy);
      setHasUnsavedChanges(false);
      setStudioSaveToast(t("studioSaveConflictSavedCopyToast", {
        defaultValue: locale === "en-US" ? "Saved this draft as a separate copy." : "已将当前草稿另存为副本。",
      }));
    }
  }, [locale, reportPersistResult, saveConflict, saveProjectSnapshot, t]);

  const handleConfirmLexiconUpgrade = useCallback(() => {
    const upgraded = upgradeProjectLexiconRef(
      studioProjectRef.current,
      lexiconMetadataRef.current,
      { bundle: bundleRef.current },
    );
    void commitProject(studioProjectRef.current, upgraded);
  }, [commitProject]);

  const handleSaveStudioProject = async () => {
    if (projectSelectionRef.current.readOnly) {
      setStudioImportError(
        projectCompatibility?.readOnly
          ? t("projectFutureVersionDesc")
          : t("projectSaveCompatCopyHint", {
              defaultValue:
                locale === "en-US"
                  ? "Unknown fields are preserved only when you export a compatibility copy."
                  : "未知字段仅在导出兼容副本时原样保留，请使用另存兼容副本。",
            }),
      );
      return;
    }
    projectModifiedRef.current = true;
    projectOriginRef.current = "persisted";
    setHasEngagedStudio(true);
    setIsSavingStudio(true);
    try {
      await saveProjectSnapshot(studioProjectRef.current, { includeMediaManifest: true });
    } finally {
      setIsSavingStudio(false);
    }
  };

  const handleNewStudioProject = () => {
    projectSelectionRef.current = { revision: undefined, readOnly: false };
    projectModifiedRef.current = true;
    projectOriginRef.current = "untouched_demo";
    preservedUnknownRef.current = undefined;
    setProjectCompatibility(null);
    setStudioImportError(null);
    setHasEngagedStudio(true);
    const fresh = createDefaultStudioProject();
    setSaveConflict(null);
    studioProjectRef.current = fresh;
    setStudioProject(fresh);
    setStudioSelectedShotId(fresh.shots[0]?.id ?? null);
    setStudioHydrationRevision((rev) => rev + 1);
    setStudioResetNonce((n) => n + 1);
    setHasUnsavedChanges(true);
    void saveProjectSnapshot(fresh);
  };

  const handleImportProject = useCallback(
    async (
      imported: Project,
      meta?: {
        readonly preservedUnknown?: Readonly<Record<string, unknown>> | undefined;
        readonly readonlyOnly?: boolean | undefined;
        readonly report?: ProjectCompatibilityReport | undefined;
        readonly preserveCompatibility?: boolean | undefined;
        readonly relink?: boolean | undefined;
      },
    ) => {
      let validated = ProjectSchema.parse(imported);
      const report = meta?.report;
      const isRelink = Boolean(meta?.relink);
      const isCompatibilityMode = Boolean(
        meta?.readonlyOnly ||
          (report
            ? report.kind === "future" ||
              report.kind === "legacy" ||
              report.unknownPaths.length > 0 ||
              !report.canEditSafely
            : meta?.preservedUnknown !== undefined),
      );
      const selection = projectSelectionRef.current;
      let opened: PersistProjectResult | undefined;
      if (!isCompatibilityMode) {
        validated = identifyTimelineClips(validated);
        if (isRelink) {
          if (studioProjectRef.current !== studioProject) return false;
          const saved = await commitProject(studioProject, validated);
          return saved ? undefined : false;
        }
        // The first write and the base-revision check must be atomic. Until then the
        // previous project remains active and no editor can race a revision-zero save.
        opened = await saveProjectSnapshot(validated, { opening: { preservedUnknown: meta?.preservedUnknown } });
        if (selection !== projectSelectionRef.current || !mountedRef.current) return false;
        if (opened.reason === "too_large") throw new ProjectArchiveError("Backup exceeds 25 MiB.", { code: "too_large" });
        if (!opened.durable && opened.reason !== "stale_revision") {
          throw new Error(opened.errorMessage ?? opened.reason ?? "storage_unavailable");
        }
      }
      if (!isRelink) {
        projectSelectionRef.current = { revision: opened?.revision ?? 0, readOnly: isCompatibilityMode };
        setSaveConflict(opened?.reason === "stale_revision" ? {
          localProject: validated, latestProject: opened.latestProject, currentRevision: opened.currentRevision,
        } : null);
      }
      projectModifiedRef.current = false;
      projectOriginRef.current = "persisted";
      setHasEngagedStudio(true);
      preservedUnknownRef.current = meta?.preservedUnknown;
      const needsCompatibilityBanner = Boolean(
        report &&
          (meta?.readonlyOnly ||
            report.kind === "future" ||
            report.kind === "legacy" ||
            report.unknownPaths.length > 0),
      );
      // R04: relinking an already-open compatibility draft must keep its compatibility banner
      // (and read-only guard) instead of clearing it as if it were a clean import.
      setProjectCompatibility((prev) => {
        if (needsCompatibilityBanner && report) {
          return { report, readOnly: Boolean(meta?.readonlyOnly) };
        }
        if (isRelink && prev) {
          return prev;
        }
        return null;
      });
      studioProjectRef.current = validated;
      setStudioProject(validated);
      setStudioSelectedShotId(validated.shots[0]?.id ?? null);
      setStudioHydrationRevision((rev) => rev + 1);
      setStudioResetNonce((n) => n + 1);
      if (opened?.durable) {
        writeActiveProjectId(validated.id);
        reportPersistResult(opened);
      } else {
        setPersistStatus(null);
        setStudioSaveToast(null);
        setHasUnsavedChanges(true);
        if (opened?.reason === "stale_revision") return false;
      }
      return undefined;
    },
    [commitProject, reportPersistResult, saveProjectSnapshot, studioProject],
  );

  const handleTopBarImportProjectFile = async (file?: File) => {
    try {
      const detailed = await openProjectArchiveDetailed(file);
      if (!detailed) {
        setStudioImportError(t("projectOpenCancelled"));
        return;
      }
      const parsed = detailed.project;
      const opened = await handleImportProject(parsed, {
        ...(detailed.preservedUnknown !== undefined
          ? { preservedUnknown: detailed.preservedUnknown }
          : {}),
        report: detailed.report,
        readonlyOnly: false,
      });
      const importedTitle =
        typeof parsed.name === "string"
          ? parsed.name
          : locale === "en-US"
            ? parsed.name.en
            : parsed.name.zh;
      if (viewMode !== "studio") {
        switchRoute({ view: "studio", stageMode: "canvas2d" });
      }
      setStudioImportError(null);
      if (opened === false) return;
      if (detailed.report.unknownPaths.length > 0) {
        setStudioSaveToast(
          t("projectUnknownFieldsNotice", { count: detailed.report.unknownPaths.length }),
        );
      } else if (detailed.report.kind === "legacy") {
        setStudioSaveToast(t("projectLegacyMigratedNotice", { version: detailed.report.version }));
      } else {
        setStudioSaveToast(
          t("exportImportSuccess", { title: importedTitle, shots: parsed.shots.length }),
        );
      }
    } catch (err) {
      if (err instanceof ProjectArchiveError) {
        if (err.code === "future_version" && err.readOnlyProject && err.report?.kind === "future") {
          await handleImportProject(err.readOnlyProject, {
            preservedUnknown: err.preservedUnknown,
            report: err.report,
            readonlyOnly: true,
          });
          if (viewMode !== "studio") switchRoute({ view: "studio", stageMode: "canvas2d" });
          setStudioImportError(t("projectFutureVersionTitle"));
          return;
        }
        if (err.code === "too_large") {
          setStudioImportError(t("fileTooLargeError", { maxMb: 25 }));
          return;
        }
      }
      setStudioImportError(
        t("exportImportFailed", {
          reason: (err instanceof ProjectArchiveError && err.rawText ? transferFileHint(err.rawText, "project", locale === "en-US") : undefined)
            ?? (err instanceof Error ? err.message : String(err)),
        }),
      );
    }
  };

  const compiler = useMemo(() => createCompiler(registry), [registry]);

  const activeElements = useMemo(() => registry.searchElements({}), [registry]);
  const recipes = useMemo(() => registry.listRecipes(), [registry]);
  const deferredSearchText = useDeferredValue(searchText);

  const isCrossScopeSearch =
    searchText.trim().length > 0 && activeTab !== "PROJECT" && scope !== "RCP";

  const facets = useMemo(
    () =>
      computeLibraryFacets({
        elements: activeElements,
        recipes,
        targetModel,
        scope: isCrossScopeSearch ? "ALL" : scope,
        l1Key: isCrossScopeSearch ? null : l1Key,
        l2Key: isCrossScopeSearch ? null : l2Key,
        l3Key: isCrossScopeSearch ? null : l3Key,
        recipeGroupKey,
        tierFilter,
        supportFilter,
        searchText: deferredSearchText,
      }),
    [
      activeElements,
      deferredSearchText,
      isCrossScopeSearch,
      l1Key,
      l2Key,
      l3Key,
      recipeGroupKey,
      recipes,
      scope,
      supportFilter,
      targetModel,
      tierFilter,
    ],
  );

  // When searching while filtered to `core`, report hidden extended matches so user can expand in 1 click.
  const hiddenExtendedSearchCount = useMemo(() => {
    if (!isCrossScopeSearch || tierFilter !== "core") {
      return 0;
    }
    const extendedOnly = computeLibraryFacets({
      elements: activeElements,
      recipes,
      targetModel,
      scope: "ALL",
      l1Key: null,
      l2Key: null,
      l3Key: null,
      recipeGroupKey: null,
      tierFilter: "extended",
      supportFilter,
      searchText,
    });
    return extendedOnly.filteredElements.length;
  }, [activeElements, isCrossScopeSearch, recipes, searchText, supportFilter, targetModel, tierFilter]);

  const activeCustomCategory = useMemo(
    () =>
      activeCustomCategoryId
        ? customCategories.find((cat) => cat.id === activeCustomCategoryId) ?? null
        : null,
    [activeCustomCategoryId, customCategories],
  );

  const targetModality = MODEL_CATALOG.find((m) => m.id === targetModel)?.group ?? "video";
  const displayedElements = useMemo(() => {
    let base = facets.filteredElements;
    if (activeCustomCategory) {
      const allowed = new Set(activeCustomCategory.elementIds);
      base = base.filter((el) => allowed.has(el.id));
    }
    if (targetModality !== "image" || !imageApplicableOnly) {
      return base;
    }
    return base.filter((el) => isElementApplicableToModality(el, "image"));
  }, [activeCustomCategory, facets.filteredElements, imageApplicableOnly, targetModality]);

  const activeRecipes = useMemo(
    () =>
      activeRecipeIds
        .map((id) => registry.getRecipe(id))
        .filter((r): r is NonNullable<typeof r> => Boolean(r)),
    [activeRecipeIds, registry],
  );

  const activeModelVersion = resolveModelVersion(targetModel, userSettings);

  const handleModelVersionChange = useCallback(
    (nextVersion: string) => {
      updateUserSettings({
        ...userSettings,
        modelVersions: {
          ...userSettings.modelVersions,
          [targetModel]: nextVersion,
        },
      });
    },
    [targetModel, updateUserSettings, userSettings],
  );

  const handleStudioModelVersionChange = useCallback(
    (model: TargetModelId, nextVersion: string) => {
      updateUserSettings({
        ...userSettings,
        modelVersions: {
          ...userSettings.modelVersions,
          [model]: nextVersion,
        },
      });
    },
    [updateUserSettings, userSettings],
  );

  const handleInspectElementById = useCallback(
    (id: string) => {
      const found = registry.getElement(id);
      if (found) {
        setInspectTarget({ kind: "element", asset: found });
      }
    },
    [registry],
  );

  const handleInspectRecipeById = useCallback(
    (id: string) => {
      const found = registry.getRecipe(id);
      if (found) {
        setInspectTarget({ kind: "recipe", asset: found });
      }
    },
    [registry],
  );

  const orderedRecipes = activeRecipeIds.filter((id): id is RecipeId => id.startsWith("RCP."));
  const primaryRecipeId = orderedRecipes[0];
  const wanDuration = useMemo(() => {
    if (targetModel !== "wan") return undefined;
    const { specs: expanded } = expandRecipes({ elementIds: [], recipeIds: activeRecipeIds, specs, targetModel }, registry);
    return clampClipDuration(specs.duration_and_fps?.duration_sec ?? 5, targetModel, {
      modelVersion: activeModelVersion, inputMode: expanded.input_mode ?? "t2v",
    });
  }, [activeModelVersion, activeRecipeIds, registry, specs, targetModel]);

  // Authoritative compilation solely through @zsx/compiler
  const compileInput = useMemo<CompileInput>(
    () => ({
        elementIds: selectedElementIds,
        ...(selectionState.subjects.length > 0 ? { subjectGroups: selectionState.subjects } : {}),
        recipeIds: activeRecipeIds,
        specs: wanDuration?.clamped
          ? { ...specs, duration_and_fps: { ...specs.duration_and_fps, duration_sec: wanDuration.durationSec } }
          : specs,
        targetModel,
        ...(activeModelVersion ? { modelVersion: activeModelVersion } : {}),
        ...(freeText.trim().length > 0
          ? {
              canonicalOverrides: {
                freeText: {
                  zh: freeText.trim(),
                  en: freeText.trim(),
                },
              },
            }
          : {}),
        language: locale === "zh-CN" ? "zh" : "en",
      }),
    [
      activeModelVersion,
      activeRecipeIds,
      freeText,
      locale,
      selectedElementIds,
      selectionState.subjects,
      specs,
      targetModel,
      wanDuration,
    ],
  );

  const compileResult = useMemo(() => compiler.compile(compileInput), [compiler, compileInput]);
  const libraryKey = useMemo(() => JSON.stringify([lexiconMetadata.version, lexiconMetadata.digest,
    creativeFingerprint(registry, compileInput)]), [compileInput, lexiconMetadata, registry]);
  const [libraryVersion, setLibraryVersion] = useState<{
    id: string; refinedPrompt: string; key: string; edit: ReviewedEdit;
  } | null>(null);
  const libraryActive = libraryVersion?.key === libraryKey ? libraryVersion : null;
  useEffect(() => {
    if (libraryVersion && !libraryActive) setLibraryVersion(null);
  }, [libraryActive, libraryVersion]);
  const reviewLibraryText = (raw: string) =>
    candidatePreview(reviewRefinedPrompt(registry, compileInput, raw), raw);
  const libraryDelivery = useMemo(() => libraryActive
    ? { ...reviewRefinedPrompt(registry, compileInput, libraryActive.refinedPrompt), refineAdoptionId: libraryActive.id }
    : compileResult, [compileInput, compileResult, libraryActive, registry]);

  const lockedSlots = compileResult.lockedSlots ?? {};
  const forbiddenIds = compileResult.forbiddenIds ?? [];

  const handleSelectScope = (nextScope: LibraryScope) => {
    setScope(nextScope);
    if (nextScope !== "ALL") {
      setActiveTab(nextScope);
    }
    setL1Key(null);
    setL2Key(null);
    setL3Key(null);
    setRecipeGroupKey(null);
  };

  const handleSelectPrimaryTab = (tab: LibraryPrimaryTab) => {
    setActiveTab(tab);
    if (tab === "PROJECT") {
      return;
    }
    setScope(tab);
    setL1Key(null);
    setL2Key(null);
    setL3Key(null);
    setRecipeGroupKey(null);
    setActiveCustomCategoryId(null);
  };

  const handleSelectL1 = (nextL1Key: string) => {
    if (activeTab === "PROJECT") {
      setActiveTab(scope === "ALL" ? "D1" : scope);
    }
    if (scope === "RCP") {
      setScope("D1");
      setActiveTab("D1");
    }
    setL1Key(nextL1Key);
    setL2Key(null);
    setL3Key(null);
    setRecipeGroupKey(null);
  };

  const handleSelectL2 = (nextL1Key: string, nextL2Key: string) => {
    if (activeTab === "PROJECT") {
      setActiveTab(scope === "ALL" ? "D1" : scope);
    }
    if (scope === "RCP") {
      setScope("D1");
      setActiveTab("D1");
    }
    setL1Key(nextL1Key);
    setL2Key(nextL2Key);
    setL3Key(null);
    setRecipeGroupKey(null);
  };

  const handleClearDirectory = () => {
    setL1Key(null);
    setL2Key(null);
    setL3Key(null);
    setRecipeGroupKey(null);
  };

  const handleClearAllFilters = () => {
    handleClearDirectory();
    setActiveCustomCategoryId(null);
    setTierFilter("ALL");
    setSupportFilter("ALL");
    setImageApplicableOnly(false);
    setSearchText("");
  };

  const updateCustomCategoriesState = useCallback((next: CustomCategory[]) => {
    setCustomCategories(next);
    saveCustomCategories(next);
  }, []);

  const handleCreateCustomCategory = useCallback(
    (name: string) => {
      const { next } = createCustomCategory(customCategories, name);
      updateCustomCategoriesState(next);
    },
    [customCategories, updateCustomCategoriesState],
  );

  const handleRenameCustomCategory = useCallback(
    (id: string, nextName: string) => {
      updateCustomCategoriesState(renameCustomCategory(customCategories, id, nextName));
    },
    [customCategories, updateCustomCategoriesState],
  );

  const handleDeleteCustomCategory = useCallback(
    (id: string) => {
      updateCustomCategoriesState(deleteCustomCategory(customCategories, id));
      if (activeCustomCategoryId === id) {
        setActiveCustomCategoryId(null);
      }
    },
    [activeCustomCategoryId, customCategories, updateCustomCategoriesState],
  );

  const handleAddSelectedToCustomCategory = useCallback(
    (categoryId: string) => {
      if (selectedElementIds.length === 0) {
        return;
      }
      updateCustomCategoriesState(
        addElementsToCustomCategory(customCategories, categoryId, selectedElementIds),
      );
    },
    [customCategories, selectedElementIds, updateCustomCategoriesState],
  );

  const projectEditQueue = useRef(Promise.resolve());
  const updateAndPersistProject = useCallback(
    (updater: (prev: Project) => Project): Promise<PersistProjectResult> => {
      const selection = projectSelectionRef.current;
      const pending = projectEditQueue.current.then(() => {
        if (selection !== projectSelectionRef.current) {
          return { ok: false, durable: false, backend: "memory", reason: "stale_revision" } as const;
        }
        const previous = studioProjectRef.current;
        const next = retireChangedSelections(previous, ProjectSchema.parse(updater(previous)), registry);
        return saveProjectSnapshot(next, { previous });
      });
      projectEditQueue.current = pending.then(() => undefined, () => undefined);
      return pending;
    },
    [registry, saveProjectSnapshot],
  );

  const activeSubjectPack = useMemo(
    () => extractActiveSubjectPackElements(selectionState),
    [selectionState],
  );
  const scenePackElements = useMemo(
    () => extractScenePackElements(selectionState),
    [selectionState],
  );
  const styleBibleCandidates = useMemo(
    () => extractStyleBibleElements(selectionState),
    [selectionState],
  );

  const canSaveCharacterPack = activeSubjectPack.elements.length > 0;
  const canSaveScenePack = scenePackElements.length > 0;
  const canSaveStyleBible = styleBibleCandidates.length > 0;

  const getDefaultPackName = useCallback(
    (mode: "character" | "scene"): string => {
      const ids = mode === "character" ? activeSubjectPack.elements : scenePackElements;
      const firstEl = ids[0] ? registry.getElement(ids[0]) : undefined;
      if (firstEl) {
        return locale === "en-US" ? firstEl.name.en : firstEl.name.zh;
      }
      return mode === "character"
        ? `${t("projectBibleCharDefault")} #${studioProject.characters.length + 1}`
        : `${t("projectBibleSceneDefault")} #${studioProject.scenes.length + 1}`;
    },
    [
      activeSubjectPack.elements,
      locale,
      registry,
      scenePackElements,
      studioProject.characters.length,
      studioProject.scenes.length,
      t,
    ],
  );

  const handleOpenCreatePackDialog = useCallback((mode: SavePackDialogMode) => {
    setEditingCharacter(null);
    setEditingScene(null);
    setPackDialogMode(mode);
  }, []);

  const ensureCanvasBindings = useCallback(
    (prev: Project): CanvasBindings => {
      if (prev.canvasBindings) {
        return {
          assets: [...prev.canvasBindings.assets],
          edges: [...prev.canvasBindings.edges],
        };
      }
      const assets: CanvasAssetSpec[] = [];
      const edges: CanvasEdgeSpec[] = [];
      const addedAssetIds = new Set<string>();
      for (const shot of prev.shots) {
        for (const packId of shot.characterPackIds ?? []) {
          const pack = prev.characters.find((c) => c.id === packId);
          if (!pack) {
            continue;
          }
          if (!addedAssetIds.has(pack.id)) {
            addedAssetIds.add(pack.id);
            assets.push({
              id: pack.id,
              kind: "asset",
              label: locale === "en-US" ? pack.name.en : pack.name.zh,
              elementIds: [...pack.elements],
              characterPackId: pack.id,
            });
          }
          edges.push({
            id: `edge:${pack.id}->${shot.id}:subject`,
            source: pack.id,
            target: shot.id,
            portType: "subject",
          });
        }
      }
      return { assets, edges };
    },
    [locale],
  );

  const handleSubmitCharacterPack = useCallback(
    async (payload: SaveCharacterPackPayload): Promise<PersistProjectResult> => {
      const res = await updateAndPersistProject((prev) => {
        if (payload.editingId) {
          const editingId = payload.editingId;
          const nextCharacters = prev.characters.map((existing) =>
            existing.id === editingId
              ? mergeUpdatedCharacterPack(existing, {
                  name: payload.name,
                  ageStage: payload.ageStage,
                  refImageUri: payload.refImageUri,
                  elementIds: payload.elementIds,
                  defaultVoiceId: payload.defaultVoiceId,
                })
              : existing,
          );
          const nextCanvasBindings = prev.canvasBindings
            ? {
                ...prev.canvasBindings,
                assets: prev.canvasBindings.assets.map((asset) =>
                  asset.characterPackId === editingId || asset.id === editingId
                    ? {
                        ...asset,
                        label: payload.name,
                        elementIds: [...payload.elementIds],
                      }
                    : asset,
                ),
              }
            : undefined;
          return {
            ...prev,
            characters: nextCharacters,
            ...(nextCanvasBindings !== undefined ? { canvasBindings: nextCanvasBindings } : {}),
          };
        }
        const id = `char-${Date.now().toString(36)}-${prev.characters.length + 1}`;
        const humanPack = isHumanSubjectPack({ elements: payload.elementIds });
        const pack: CharacterPack = {
          id,
          name: { zh: payload.name, en: payload.name },
          elements: payload.elementIds,
          ...(payload.defaultVoiceId !== undefined
            ? { defaultVoiceId: payload.defaultVoiceId }
            : {}),
          refs: payload.refImageUri
            ? [
                {
                  id: `ref-${id}-front`,
                  kind: "image",
                  uri: payload.refImageUri,
                  role: "front",
                },
              ]
            : [],
          // R10: only human packs persist humanoid body/age params.
          ...(humanPack
            ? {
                vrmParams: {
                  ageStage: payload.ageStage,
                  heightMeters: AGE_STAGE_HEIGHT_MAP[payload.ageStage],
                },
              }
            : {}),
        };
        return {
          ...prev,
          characters: [...prev.characters, pack],
        };
      });
      if (payload.editingId) {
        setStudioResetNonce((n) => n + 1);
      }
      if (res.durable) {
        setImportNotice(t("packSavedSuccessToast"));
      }
      return res;
    },
    [t, updateAndPersistProject],
  );

  const handleSubmitScenePack = useCallback(
    async (payload: SaveScenePackPayload): Promise<PersistProjectResult> => {
      const res = await updateAndPersistProject((prev) => {
        if (payload.editingId) {
          const editingId = payload.editingId;
          const nextScenes = prev.scenes.map((existing) =>
            existing.id === editingId
              ? mergeUpdatedScenePack(existing, {
                  name: payload.name,
                  refImageUri: payload.refImageUri,
                  elementIds: payload.elementIds,
                })
              : existing,
          );
          const nextCanvasBindings = prev.canvasBindings
            ? {
                ...prev.canvasBindings,
                assets: prev.canvasBindings.assets.map((asset) =>
                  asset.sceneSpecId === editingId || asset.id === editingId
                    ? {
                        ...asset,
                        label: payload.name,
                        elementIds: [...payload.elementIds],
                      }
                    : asset,
                ),
              }
            : undefined;
          return {
            ...prev,
            scenes: nextScenes,
            ...(nextCanvasBindings !== undefined ? { canvasBindings: nextCanvasBindings } : {}),
          };
        }
        const id = `scene-${Date.now().toString(36)}-${prev.scenes.length + 1}`;
        const scene: SceneSpec = {
          id,
          name: { zh: payload.name, en: payload.name },
          elements: payload.elementIds,
          ...(payload.refImageUri
            ? {
                refs: [
                  {
                    id: `ref-${id}-front`,
                    kind: "image" as const,
                    uri: payload.refImageUri,
                    role: "front" as const,
                  },
                ],
              }
            : {}),
        };
        return {
          ...prev,
          scenes: [...prev.scenes, scene],
        };
      });
      if (payload.editingId) {
        setStudioResetNonce((n) => n + 1);
      }
      if (res.durable) {
        setImportNotice(t("packSavedSuccessToast"));
      }
      return res;
    },
    [t, updateAndPersistProject],
  );

  const handleBindCharacterToShot = useCallback(
    async (pack: CharacterPack): Promise<PersistProjectResult> => {
      let boundShotId = studioSelectedShotId ?? "";
      let boundShotLabel = "";
      const packLabel = locale === "en-US" ? pack.name.en : pack.name.zh;
      const res = await updateAndPersistProject((prev) => {
        let baseShots = prev.shots;
        let targetShot =
          baseShots.find((s) => s.id === studioSelectedShotId) ?? baseShots[0] ?? null;
        if (!targetShot) {
          targetShot = {
            id: "shot-1",
            name: { zh: "镜 1：新建镜头", en: "Shot 1: New Shot" },
            elements: [],
            specs: {
              input_mode: specs.input_mode ?? "t2v",
              aspect_ratio: specs.aspect_ratio ?? "16:9",
              duration_and_fps: { duration_sec: 5 },
            },
            durationSec: 5,
            targetModel,
            keyframes: [],
          };
          baseShots = [targetShot];
        }
        boundShotId = targetShot.id;
        boundShotLabel =
          typeof targetShot.name === "string"
            ? targetShot.name
            : targetShot.name
              ? locale === "en-US"
                ? targetShot.name.en
                : targetShot.name.zh
              : targetShot.id;

        const existingPackIds = targetShot.characterPackIds ?? [];
        const nextPackIds = existingPackIds.includes(pack.id)
          ? existingPackIds
          : [...existingPackIds, pack.id];
        const nextShots = baseShots.map((shot) =>
          shot.id === targetShot.id ? { ...shot, characterPackIds: nextPackIds } : shot,
        );

        const bindings = ensureCanvasBindings(prev);
        const existingAsset = bindings.assets.find(
          (a) => a.characterPackId === pack.id || a.id === pack.id,
        );
        const assetId = existingAsset?.id ?? pack.id;
        const nextAssets: CanvasAssetSpec[] = existingAsset
          ? bindings.assets.map((a) =>
              a.id === existingAsset.id
                ? {
                    ...a,
                    label: packLabel,
                    elementIds: [...pack.elements],
                    characterPackId: pack.id,
                  }
                : a,
            )
          : [
              ...bindings.assets,
              {
                id: pack.id,
                kind: "asset",
                label: packLabel,
                elementIds: [...pack.elements],
                characterPackId: pack.id,
              },
            ];
        const alreadyLinked = bindings.edges.some(
          (e) =>
            (e.source === assetId || e.source === pack.id) &&
            e.target === targetShot.id &&
            e.portType === "subject",
        );
        const nextEdges: CanvasEdgeSpec[] = alreadyLinked
          ? bindings.edges
          : [
              ...bindings.edges,
              {
                id: `edge:${assetId}->${targetShot.id}:subject`,
                source: assetId,
                target: targetShot.id,
                portType: "subject",
              },
            ];

        return alignProjectTimeline({
          ...prev,
          shots: nextShots,
          canvasBindings: {
            assets: nextAssets,
            edges: nextEdges,
          },
        });
      });

      setHasEngagedStudio(true);
      if (boundShotId) {
        setStudioSelectedShotId(boundShotId);
      }
      setStudioResetNonce((n) => n + 1);
      if (res.durable) {
        setImportNotice(
          t("projectAssetsBoundToast", { name: packLabel, shot: boundShotLabel || boundShotId }),
        );
      }
      return res;
    },
    [
      ensureCanvasBindings,
      locale,
      specs.aspect_ratio,
      specs.input_mode,
      studioSelectedShotId,
      t,
      targetModel,
      updateAndPersistProject,
    ],
  );

  const handleBindSceneToShot = useCallback(
    async (scene: SceneSpec): Promise<PersistProjectResult> => {
      let boundShotId = studioSelectedShotId ?? "";
      let boundShotLabel = "";
      const sceneLabel =
        typeof scene.name === "string"
          ? scene.name
          : locale === "en-US"
            ? scene.name.en
            : scene.name.zh;
      const res = await updateAndPersistProject((prev) => {
        let baseShots = prev.shots;
        let targetShot =
          baseShots.find((s) => s.id === studioSelectedShotId) ?? baseShots[0] ?? null;
        if (!targetShot) {
          targetShot = {
            id: "shot-1",
            name: { zh: "镜 1：新建镜头", en: "Shot 1: New Shot" },
            elements: [],
            specs: {
              input_mode: specs.input_mode ?? "t2v",
              aspect_ratio: specs.aspect_ratio ?? "16:9",
              duration_and_fps: { duration_sec: 5 },
            },
            durationSec: 5,
            targetModel,
            keyframes: [],
          };
          baseShots = [targetShot];
        }
        boundShotId = targetShot.id;
        boundShotLabel =
          typeof targetShot.name === "string"
            ? targetShot.name
            : targetShot.name
              ? locale === "en-US"
                ? targetShot.name.en
                : targetShot.name.zh
              : targetShot.id;

        const bindings = ensureCanvasBindings(prev);
        const existingAsset = bindings.assets.find(
          (a) => a.sceneSpecId === scene.id || a.id === scene.id,
        );
        const assetId = existingAsset?.id ?? scene.id;
        const nextAssets: CanvasAssetSpec[] = existingAsset
          ? bindings.assets.map((a) =>
              a.id === existingAsset.id
                ? {
                    ...a,
                    label: sceneLabel,
                    elementIds: [...scene.elements],
                    sceneSpecId: scene.id,
                  }
                : a,
            )
          : [
              ...bindings.assets,
              {
                id: scene.id,
                kind: "asset",
                label: sceneLabel,
                elementIds: [...scene.elements],
                sceneSpecId: scene.id,
              },
            ];
        const filteredEdges = bindings.edges.filter(
          (e) => !(e.target === targetShot.id && e.portType === "world"),
        );
        const nextEdges: CanvasEdgeSpec[] = [
          ...filteredEdges,
          {
            id: `edge:${assetId}->${targetShot.id}:world`,
            source: assetId,
            target: targetShot.id,
            portType: "world",
          },
        ];

        return alignProjectTimeline({
          ...prev,
          shots: baseShots,
          canvasBindings: {
            assets: nextAssets,
            edges: nextEdges,
          },
        });
      });

      setHasEngagedStudio(true);
      if (boundShotId) {
        setStudioSelectedShotId(boundShotId);
      }
      setStudioResetNonce((n) => n + 1);
      if (res.durable) {
        setImportNotice(
          t("projectAssetsBoundToast", { name: sceneLabel, shot: boundShotLabel || boundShotId }),
        );
      }
      return res;
    },
    [
      ensureCanvasBindings,
      locale,
      specs.aspect_ratio,
      specs.input_mode,
      studioSelectedShotId,
      t,
      targetModel,
      updateAndPersistProject,
    ],
  );

  const handleSubmitStyleBible = useCallback(
    async (payload: SaveStyleBiblePayload): Promise<PersistProjectResult> => {
      const res = await updateAndPersistProject((prev) => ({
        ...prev,
        styleBibleIds:
          payload.strategy === "replace"
            ? [...payload.elementIds]
            : Array.from(new Set([...(prev.styleBibleIds ?? []), ...payload.elementIds])),
      }));
      if (res.durable) {
        setImportNotice(t("packSavedSuccessToast"));
      }
      return res;
    },
    [t, updateAndPersistProject],
  );

  const handleRemoveCharacterPack = useCallback(
    async (id: string): Promise<PersistProjectResult> =>
      updateAndPersistProject((prev) => ({
        ...prev,
        characters: prev.characters.filter((c) => c.id !== id),
      })),
    [updateAndPersistProject],
  );

  const handleRemoveScenePack = useCallback(
    async (id: string): Promise<PersistProjectResult> =>
      updateAndPersistProject((prev) => ({
        ...prev,
        scenes: prev.scenes.filter((s) => s.id !== id),
      })),
    [updateAndPersistProject],
  );

  const handleRemoveStyleBibleElement = useCallback(
    async (id: ElementId): Promise<PersistProjectResult> =>
      updateAndPersistProject((prev) => ({
        ...prev,
        styleBibleIds: (prev.styleBibleIds ?? []).filter((item) => item !== id),
      })),
    [updateAndPersistProject],
  );

  const handleClearStyleBible = useCallback(
    async (): Promise<PersistProjectResult> =>
      updateAndPersistProject((prev) => ({
        ...prev,
        styleBibleIds: [],
      })),
    [updateAndPersistProject],
  );

  const isElementForbiddenNow = useCallback(
    (id: string): boolean => {
      const el = registry.getElement(id);
      if (!el) {
        return false;
      }
      return Boolean(resolveElementForbiddenReason(el, forbiddenIds, activeRecipes, locale));
    },
    [activeRecipes, forbiddenIds, locale, registry],
  );

  const handleAssetAction = useCallback(
    (id: string, action: AssetActionKind, subjectId?: string) => {
      if (action !== "remove" && isElementForbiddenNow(id)) {
        return;
      }
      if (action === "new_subject") {
        setPendingNewSubject(false);
      }
      setSelectionState((prev) => {
        const result = applyAssetAction(prev, id, action, subjectId);
        const activeIdx = Math.max(
          0,
          result.nextState.subjects.findIndex(
            (s) => s.id === result.nextState.activeSubjectId,
          ),
        );
        const targetLabel = t("subjectLabelIndex", { index: activeIdx + 1 });

        if (result.notice === "replaced_slot" && result.replacedId) {
          setUndoSnapshot(prev);
          const prevEl = registry.getElement(result.replacedId);
          const nextEl = registry.getElement(id);
          const prevName = prevEl
            ? locale === "en-US"
              ? prevEl.name.en
              : prevEl.name.zh
            : result.replacedId;
          const nextName = nextEl
            ? locale === "en-US"
              ? nextEl.name.en
              : nextEl.name.zh
            : id;
          setCardinalityNotice(
            t("cardinalityReplacedToast", { previous: prevName, next: nextName }),
          );
        } else {
          setUndoSnapshot(null);
          if (result.notice === "created_subject") {
            setCardinalityNotice(t("subjectCreatedToast", { target: targetLabel }));
          } else if (result.notice === "missing_subject_placeholder") {
            setCardinalityNotice(t("missingSubjectPlaceholderToast", { target: targetLabel }));
          } else if (result.notice === "cross_species_hint") {
            setCardinalityNotice(t("crossSpeciesHintToast", { target: targetLabel }));
          }
        }
      return result.nextState;
      });
    },
    [isElementForbiddenNow, locale, registry, t],
  );

  const handleUndoReplace = useCallback(() => {
    if (!undoSnapshot) {
      return;
    }
    setSelectionState(undoSnapshot);
    setUndoSnapshot(null);
    setCardinalityNotice(t("undoRestoredToast"));
  }, [t, undoSnapshot]);

  const toggleElement = useCallback(
    (id: string) => {
      const resolved = resolveUnifiedElementAction(selectionState, id, {
        isForbidden: isElementForbiddenNow(id),
        pendingNewSubject,
      });
      if (resolved.blockedByForbid) {
        return;
      }
      handleAssetAction(id, resolved.action, resolved.targetSubjectId);
    },
    [handleAssetAction, isElementForbiddenNow, pendingNewSubject, selectionState],
  );

  const handleLoadCharacterCopy = useCallback(
    (pack: CharacterPack) => {
      const allIds: string[] = [
        ...pack.elements,
        ...(pack.defaultVoiceId ? [pack.defaultVoiceId] : []),
      ];
      let skippedForbid = 0;
      setSelectionState((prev) => {
        let next = prev;
        let createdTargetId: string | undefined;
        for (const id of allIds) {
          if (isElementForbiddenNow(id)) {
            skippedForbid += 1;
            continue;
          }
          const desc = getElementAssetRole(id);
          if (desc.scope === "subject" && !createdTargetId) {
            const act: AssetActionKind =
              next.subjects.length === 0
                ? desc.isSubjectEntity
                  ? "select"
                  : "insert"
                : desc.isSubjectEntity
                  ? "new_subject"
                  : "insert";
            const res = applyAssetAction(next, id, act);
            next = res.nextState;
            createdTargetId = next.activeSubjectId ?? next.subjects.at(-1)?.id;
          } else if (desc.scope === "subject") {
            next = applyAssetAction(next, id, "insert", createdTargetId).nextState;
          } else {
            next = applyAssetAction(next, id, desc.role === "anchor" ? "select" : "insert").nextState;
          }
        }
        return next;
      });
      setUndoSnapshot(null);
      const packName = locale === "en-US" ? pack.name.en : pack.name.zh;
      setImportNotice(
        skippedForbid > 0
          ? t("loadedCopyBlockedForbidToast", { name: packName, count: skippedForbid })
          : t("loadedCopyToast", { name: packName }),
      );
    },
    [isElementForbiddenNow, locale, t],
  );

  const handleLoadSceneCopy = useCallback(
    (scene: SceneSpec) => {
      let skippedForbid = 0;
      setSelectionState((prev) => {
        let next = prev;
        for (const id of scene.elements) {
          if (isElementForbiddenNow(id)) {
            skippedForbid += 1;
            continue;
          }
          const desc = getElementAssetRole(id);
          next = applyAssetAction(next, id, desc.role === "anchor" ? "select" : "insert").nextState;
        }
        return next;
      });
      setUndoSnapshot(null);
      const sceneName =
        typeof scene.name === "string"
          ? scene.name
          : locale === "en-US"
            ? scene.name.en
            : scene.name.zh;
      setImportNotice(
        skippedForbid > 0
          ? t("loadedCopyBlockedForbidToast", { name: sceneName, count: skippedForbid })
          : t("loadedCopyToast", { name: sceneName }),
      );
    },
    [isElementForbiddenNow, locale, t],
  );

  const handleLoadStyleCopy = useCallback(
    (elementIds: readonly ElementId[]) => {
      let skippedForbid = 0;
      setSelectionState((prev) => {
        let next = prev;
        for (const id of elementIds) {
          if (isElementForbiddenNow(id)) {
            skippedForbid += 1;
            continue;
          }
          const desc = getElementAssetRole(id);
          next = applyAssetAction(next, id, desc.role === "anchor" ? "select" : "insert").nextState;
        }
        return next;
      });
      setUndoSnapshot(null);
      const styleLabel = t("projectBibleStyleLabel");
      setImportNotice(
        skippedForbid > 0
          ? t("loadedCopyBlockedForbidToast", { name: styleLabel, count: skippedForbid })
          : t("loadedCopyToast", { name: styleLabel }),
      );
    },
    [isElementForbiddenNow, t],
  );

  const toggleRecipe = (id: string) => {
    setActiveRecipeIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const applyCatPreset = () => {
    setSelectionState(hydrateSelectionStateFromIds(CAT_SNOW_NIGHT_PRESET_ELEMENTS));
    setUndoSnapshot(null);
    setCardinalityNotice(null);
    setActiveRecipeIds([]);
    setFreeText("");
    setSpecs((prev) => ({
      ...prev,
      input_mode: "t2v",
      aspect_ratio: "9:16",
      duration_and_fps: { duration_sec: 5 },
    }));
  };

  const handleResolveConflicts = (conflictingIds: readonly string[]) => {
    if (conflictingIds.length === 0) {
      setActiveRecipeIds([]);
      return;
    }
    const conflictSet = new Set(conflictingIds);
    const hasElementConflict = selectedElementIds.some((id) => conflictSet.has(id));
    if (hasElementConflict) {
      setUndoSnapshot(null);
      setCardinalityNotice(null);
      setSelectionState((prev) => {
        let next = prev;
        for (const cid of conflictSet) {
          next = applyAssetAction(next, cid, "remove").nextState;
        }
        return next;
      });
    }
    const hasRecipeConflict = activeRecipeIds.some((id) => conflictSet.has(id));
    if (hasRecipeConflict && !hasElementConflict) {
      setActiveRecipeIds((prev) => prev.filter((id) => !conflictSet.has(id)));
    }
    if (conflictSet.has(targetModel)) {
      setTargetModel("kling");
    }
  };

  const useCompiledDuration = usesCompiledDuration(compileResult.model) || compileResult.model === "wan";
  const lockConflict = compileResult.blocked.find(issue => issue.ruleId === "RECIPE_LOCK_CONFLICT");
  const sendBlocked = Boolean(lockConflict) || (useCompiledDuration && compileResult.blocked.length > 0);
  const newShotDuration = () => {
    if (wanDuration && compileResult.model === "wan") return wanDuration.durationSec;
    const compiledDuration = readCompiledDuration(compileResult);
    if (compiledDuration !== undefined) return compiledDuration;
    const requestedDuration = specs.duration_and_fps?.duration_sec ?? 5;
    const hasRef =
      specs.input_mode === "i2v" ||
      specs.input_mode === "flf2v" ||
      specs.input_mode === "r2v";
    return clampClipDuration(requestedDuration, targetModel, {
      modelVersion: activeModelVersion,
      inputMode: specs.input_mode,
      hasReferenceAssets: hasRef,
    }).durationSec;
  };

  // A new storyboard shot must earn its own adoption. Compare the destination's actual request,
  // including model, parameters, ordered subject ownership and recipes, before transferring text.
  const transferLibraryDraft = (next: Project, shot: Shot) => {
    if (!libraryActive) return next;
    const language = locale === "zh-CN" ? "zh" : "en";
    const { built, result } = compileShotWithSpatial(compiler, next, shot, registry, { language });
    const shape = (input: CompileInput) => canonicalJson({
      groups: input.subjectGroups?.map(g => [g.anchorId, g.traitIds ?? [], g.lookIds ?? [],
        g.actionIds ?? [], g.voiceIds ?? [], g.expressionMode ?? "inherit"]) ?? [],
      recipes: input.recipeIds ?? [], text: input.canonicalOverrides?.freeText,
      refs: input.canonicalOverrides?.references ?? [], dialogue: input.canonicalOverrides?.dialogue ?? [],
    });
    if (productionFailure(result) || result.prompt !== compileResult.prompt || result.negative !== compileResult.negative ||
        result.model !== compileResult.model || result.modelVersion !== compileResult.modelVersion ||
        canonicalJson(result.params) !== canonicalJson(compileResult.params) || shape(built.compileInput) !== shape(compileInput)) {
      return next;
    }
    const adoption = recordRefineAdoption(next, {
      project: next, shotId: shot.id, registry, targetModel: result.model, modelVersion: result.modelVersion,
      language, baselinePrompt: result.prompt, refinedPrompt: libraryActive.refinedPrompt,
      source: libraryActive.edit.source, structuredChanges: libraryActive.edit.structuredChanges,
    });
    return adoption.ok && adoption.adoption.refinedPrompt === libraryActive.refinedPrompt ? adoption.project : next;
  };

  const executeFlatSendToNewShot = () => {
    const shouldReplaceUntouchedDemo =
      projectOriginRef.current === "untouched_demo" &&
      !projectModifiedRef.current &&
      initialView !== "studio" &&
      studioProjectRef.current.id === "proj-cat-snow-night";
    projectModifiedRef.current = true;
    projectOriginRef.current = "persisted";
    setHasEngagedStudio(true);
    const durationSec = newShotDuration();

    const validElements = selectedElementIds.filter((id): id is ElementId =>
      /^(D1|D2|D3|SND)\./.test(id),
    );
    const trimmedFreeText = freeText.trim();
    const validSubjectGroups: NonNullable<Shot["subjectGroups"]> = selectionState.subjects
      .map((sub) => {
        const traitIds = sub.traitIds.filter((id): id is ElementId =>
          /^(D1|D2|D3|SND)\./.test(id),
        );
        const lookIds = sub.lookIds.filter((id): id is ElementId =>
          /^(D1|D2|D3|SND)\./.test(id),
        );
        const actionIds = sub.actionIds.filter((id): id is ElementId =>
          /^(D1|D2|D3|SND)\./.test(id),
        );
        const voiceIds = sub.voiceIds.filter((id): id is ElementId =>
          /^(D1|D2|D3|SND)\./.test(id),
        );
        const anchorId =
          sub.anchorId && /^(D1|D2|D3|SND)\./.test(sub.anchorId)
            ? (sub.anchorId as ElementId)
            : undefined;
        if (
          !anchorId &&
          traitIds.length === 0 &&
          lookIds.length === 0 &&
          actionIds.length === 0 &&
          voiceIds.length === 0
        ) {
          return null;
        }
        return {
          id: sub.id,
          ...(anchorId ? { anchorId } : {}),
          ...(traitIds.length > 0 ? { traitIds } : {}),
          ...(lookIds.length > 0 ? { lookIds } : {}),
          ...(actionIds.length > 0 ? { actionIds } : {}),
          ...(voiceIds.length > 0 ? { voiceIds } : {}),
        };
      })
      .filter((g): g is NonNullable<typeof g> => g !== null);

    const buildShot = (idx: number): Shot => ({
      id: `shot-${idx}`,
      name: {
        zh: `镜 ${idx}：编译台导入`,
        en: `Shot ${idx}: From Workbench`,
      },
      elements: validElements,
      ...(validSubjectGroups.length > 0 ? { subjectGroups: validSubjectGroups } : {}),
      ...(trimmedFreeText
        ? { freeText: { zh: trimmedFreeText, en: trimmedFreeText } }
        : {}),
      ...(primaryRecipeId !== undefined ? { recipeId: primaryRecipeId } : {}),
      ...(orderedRecipes.length > 1 ? { recipeIds: orderedRecipes.slice(1) } : {}),
      ...(activeModelVersion ? { modelVersion: activeModelVersion } : {}),
      specs: {
        ...(specs.input_mode !== undefined ? { input_mode: specs.input_mode } : {}),
        ...(specs.aspect_ratio !== undefined ? { aspect_ratio: specs.aspect_ratio } : {}),
        duration_and_fps: {
          ...specs.duration_and_fps,
          duration_sec: durationSec,
        },
        ...(specs.rights_and_compliance !== undefined
          ? { rights_and_compliance: specs.rights_and_compliance }
          : {}),
      },
      durationSec,
      targetModel,
      keyframes: [],
    });

    if (shouldReplaceUntouchedDemo) {
      const firstShot = buildShot(1);
      const prev = studioProjectRef.current;
      const nextAspect =
        specs.aspect_ratio && specs.aspect_ratio !== "adaptive"
          ? specs.aspect_ratio
          : prev.timeline.aspectRatio;
      const destination = alignProjectTimeline({
        ...prev,
        id: "proj-workbench-studio",
        name: {
          zh: "编译台分镜工程",
          en: "Workbench Studio Project",
        },
        characters: [],
        scenes: [],
        shots: [firstShot],
        timeline: {
          ...prev.timeline,
          aspectRatio: nextAspect,
          clips: [],
        },
      });
      const nextProject = transferLibraryDraft(destination, firstShot);
      projectSelectionRef.current = { revision: undefined, readOnly: false };
      studioProjectRef.current = nextProject;
      setStudioProject(nextProject);
      setStudioSelectedShotId(firstShot.id);
      setStudioResetNonce((n) => n + 1);
      writeActiveProjectId(nextProject.id);
      void saveProjectSnapshot(nextProject);
      switchRoute({ view: "studio", stageMode: "canvas2d" });
      return;
    }

    const prev = studioProjectRef.current;
    const existingIds = new Set(prev.shots.map((s) => s.id));
    let idx = prev.shots.length + 1;
    while (existingIds.has(`shot-${idx}`)) {
      idx += 1;
    }
    const newShot = buildShot(idx);
    const destination = alignProjectTimeline({
      ...prev,
      shots: [...prev.shots, newShot],
    }, useCompiledDuration ? "append" : "align");
    const nextProject = transferLibraryDraft(destination, newShot);
    studioProjectRef.current = nextProject;
    setStudioProject(nextProject);
    setStudioSelectedShotId(newShot.id);
    writeActiveProjectId(nextProject.id);
    void saveProjectSnapshot(nextProject);

    switchRoute({ view: "studio", stageMode: "canvas2d" });
  };

  const handleConfirmMultiSubjectAutoBind = () => {
    setMultiSubjectSendOpen(false);
    const shouldReplaceUntouchedDemo =
      projectOriginRef.current === "untouched_demo" &&
      !projectModifiedRef.current &&
      initialView !== "studio" &&
      studioProjectRef.current.id === "proj-cat-snow-night";
    projectModifiedRef.current = true;
    projectOriginRef.current = "persisted";
    setHasEngagedStudio(true);

    const durationSec = newShotDuration();
    const globalElements = selectionState.globalElementIds.filter((id): id is ElementId =>
      /^(D1|D2|D3|SND)\./.test(id),
    );

    const prev = studioProjectRef.current;
    const baseCharCount = shouldReplaceUntouchedDemo ? 0 : prev.characters.length;
    const stamp = Date.now().toString(36);
    const createdPacks: CharacterPack[] = [];

    for (let i = 0; i < selectionState.subjects.length; i += 1) {
      const subj = selectionState.subjects[i]!;
      const rawIds = [subj.anchorId, ...subj.traitIds, ...subj.lookIds, ...subj.actionIds];
      const seen = new Set<string>();
      const packElements: ElementId[] = [];
      for (const raw of rawIds) {
        if (raw && /^(D1|D2|D3|SND)\./.test(raw) && !seen.has(raw)) {
          seen.add(raw);
          packElements.push(raw as ElementId);
        }
      }
      if (packElements.length === 0) {
        continue;
      }
      const validVoice = subj.voiceIds.find((id): id is ElementId =>
        /^(D1|D2|D3|SND)\./.test(id),
      );
      const anchorEl = subj.anchorId ? registry.getElement(subj.anchorId) : undefined;
      const firstTraitEl = subj.traitIds[0] ? registry.getElement(subj.traitIds[0]) : undefined;
      const zhName = anchorEl
        ? firstTraitEl
          ? `${anchorEl.name.zh}·${firstTraitEl.name.zh}`
          : `${anchorEl.name.zh} #${i + 1}`
        : `${t("projectBibleCharDefault")} #${baseCharCount + i + 1}`;
      const enName = anchorEl
        ? firstTraitEl
          ? `${anchorEl.name.en} · ${firstTraitEl.name.en}`
          : `${anchorEl.name.en} #${i + 1}`
        : `Character #${baseCharCount + i + 1}`;
      const humanPack = isHumanSubjectPack({ elements: packElements });
      createdPacks.push({
        id: `char-${stamp}-${baseCharCount + i + 1}`,
        name: { zh: zhName, en: enName },
        elements: packElements,
        ...(validVoice !== undefined ? { defaultVoiceId: validVoice } : {}),
        refs: [],
        // R10: non-human subjects (animals/plants/robots/fantasy/objects) must not inherit
        // adult human age or humanoid body defaults; humans keep the explicit default.
        ...(humanPack
          ? { vrmParams: { ageStage: "adult" as const, heightMeters: AGE_STAGE_HEIGHT_MAP.adult } }
          : {}),
      });
    }

    const packIds = createdPacks.map((p) => p.id);
    const buildBoundShot = (idx: number): Shot => ({
      id: `shot-${idx}`,
      name: {
        zh: `镜 ${idx}：编译台导入`,
        en: `Shot ${idx}: From Workbench`,
      },
      elements: globalElements,
      characterPackIds: packIds,
      ...(primaryRecipeId !== undefined ? { recipeId: primaryRecipeId } : {}),
      ...(orderedRecipes.length > 1 ? { recipeIds: orderedRecipes.slice(1) } : {}),
      ...(activeModelVersion ? { modelVersion: activeModelVersion } : {}),
      specs: {
        ...(specs.input_mode !== undefined ? { input_mode: specs.input_mode } : {}),
        ...(specs.aspect_ratio !== undefined ? { aspect_ratio: specs.aspect_ratio } : {}),
        duration_and_fps: {
          ...specs.duration_and_fps,
          duration_sec: durationSec,
        },
        ...(specs.rights_and_compliance !== undefined
          ? { rights_and_compliance: specs.rights_and_compliance }
          : {}),
      },
      durationSec,
      targetModel,
      keyframes: [],
    });

    const newAssets: CanvasAssetSpec[] = createdPacks.map((pack) => ({
      id: pack.id,
      kind: "asset",
      label: locale === "en-US" ? pack.name.en : pack.name.zh,
      elementIds: [...pack.elements],
      characterPackId: pack.id,
    }));

    if (shouldReplaceUntouchedDemo) {
      const firstShot = buildBoundShot(1);
      const nextAspect =
        specs.aspect_ratio && specs.aspect_ratio !== "adaptive"
          ? specs.aspect_ratio
          : prev.timeline.aspectRatio;
      const newEdges: CanvasEdgeSpec[] = createdPacks.map((pack) => ({
        id: `edge:${pack.id}->${firstShot.id}:subject`,
        source: pack.id,
        target: firstShot.id,
        portType: "subject",
      }));
      const destination = alignProjectTimeline({
        ...prev,
        id: "proj-workbench-studio",
        name: {
          zh: "编译台分镜工程",
          en: "Workbench Studio Project",
        },
        characters: createdPacks,
        scenes: [],
        shots: [firstShot],
        canvasBindings: {
          assets: newAssets,
          edges: newEdges,
        },
        timeline: {
          ...prev.timeline,
          aspectRatio: nextAspect,
          clips: [],
        },
      });
      const nextProject = transferLibraryDraft(destination, firstShot);
      projectSelectionRef.current = { revision: undefined, readOnly: false };
      studioProjectRef.current = nextProject;
      setStudioProject(nextProject);
      setStudioSelectedShotId(firstShot.id);
      setStudioResetNonce((n) => n + 1);
      writeActiveProjectId(nextProject.id);
      void saveProjectSnapshot(nextProject);
      switchRoute({ view: "studio", stageMode: "canvas2d" });
      return;
    }

    const existingIds = new Set(prev.shots.map((s) => s.id));
    let idx = prev.shots.length + 1;
    while (existingIds.has(`shot-${idx}`)) {
      idx += 1;
    }
    const newShot = buildBoundShot(idx);
    const bindings = ensureCanvasBindings(prev);
    const newEdges: CanvasEdgeSpec[] = createdPacks.map((pack) => ({
      id: `edge:${pack.id}->${newShot.id}:subject`,
      source: pack.id,
      target: newShot.id,
      portType: "subject",
    }));
    const destination = alignProjectTimeline({
      ...prev,
      characters: [...prev.characters, ...createdPacks],
      shots: [...prev.shots, newShot],
      canvasBindings: {
        assets: [...bindings.assets, ...newAssets],
        edges: [...bindings.edges, ...newEdges],
      },
    }, useCompiledDuration ? "append" : "align");
    const nextProject = transferLibraryDraft(destination, newShot);
    studioProjectRef.current = nextProject;
    setStudioProject(nextProject);
    setStudioSelectedShotId(newShot.id);
    setStudioResetNonce((n) => n + 1);
    writeActiveProjectId(nextProject.id);
    void saveProjectSnapshot(nextProject);
    switchRoute({ view: "studio", stageMode: "canvas2d" });
  };

  const handleSendToNewShot = () => {
    if (sendBlocked) return;
    if (selectionState.subjects.length >= 2) {
      setMultiSubjectSendOpen(true);
      return;
    }
    executeFlatSendToNewShot();
  };

  const targetAppendShot =
    hasEngagedStudio ||
    projectOriginRef.current === "persisted" ||
    studioProject.id !== "proj-cat-snow-night"
      ? (studioProject.shots.find((s) => s.id === studioSelectedShotId) ??
        studioProject.shots[0] ??
        null)
      : null;

  const targetAppendShotLabel = targetAppendShot
    ? typeof targetAppendShot.name === "string"
      ? targetAppendShot.name
      : targetAppendShot.name
        ? locale === "en-US"
          ? targetAppendShot.name.en
          : targetAppendShot.name.zh
        : targetAppendShot.id
    : null;

  const hasAppendableAssets =
    selectedElementIds.some((id) => /^(D1|D2|D3|SND)\./.test(id)) ||
    primaryRecipeId !== undefined ||
    freeText.trim().length > 0;

  const canAppendToCurrentShot = Boolean(targetAppendShot && !targetAppendShot.finalized && hasAppendableAssets && !(isViduRunwayOrLuma(compileResult.model) && sendBlocked));

  const handleAppendToCurrentShot = () => {
    if (!targetAppendShot || !canAppendToCurrentShot) {
      return;
    }
    projectModifiedRef.current = true;
    setHasEngagedStudio(true);
    const validElements = selectedElementIds.filter((id): id is ElementId =>
      /^(D1|D2|D3|SND)\./.test(id),
    );
    const trimmedFreeText = freeText.trim();
    const appendedGroups: NonNullable<Shot["subjectGroups"]> = selectionState.subjects
      .map((sub) => {
        const traitIds = sub.traitIds.filter((id): id is ElementId =>
          /^(D1|D2|D3|SND)\./.test(id),
        );
        const lookIds = sub.lookIds.filter((id): id is ElementId =>
          /^(D1|D2|D3|SND)\./.test(id),
        );
        const actionIds = sub.actionIds.filter((id): id is ElementId =>
          /^(D1|D2|D3|SND)\./.test(id),
        );
        const voiceIds = sub.voiceIds.filter((id): id is ElementId =>
          /^(D1|D2|D3|SND)\./.test(id),
        );
        const anchorId =
          sub.anchorId && /^(D1|D2|D3|SND)\./.test(sub.anchorId)
            ? (sub.anchorId as ElementId)
            : undefined;
        if (
          !anchorId &&
          traitIds.length === 0 &&
          lookIds.length === 0 &&
          actionIds.length === 0 &&
          voiceIds.length === 0
        ) {
          return null;
        }
        return {
          id: sub.id,
          ...(anchorId ? { anchorId } : {}),
          ...(traitIds.length > 0 ? { traitIds } : {}),
          ...(lookIds.length > 0 ? { lookIds } : {}),
          ...(actionIds.length > 0 ? { actionIds } : {}),
          ...(voiceIds.length > 0 ? { voiceIds } : {}),
        };
      })
      .filter((g): g is NonNullable<typeof g> => g !== null);
    const targetShotId = targetAppendShot.id;

    const prev = studioProjectRef.current;
    // Appending content edits one shot without changing any timeline placement.
    const nextProject = {
      ...prev,
      shots: prev.shots.map((shot) => {
        if (shot.id !== targetShotId) {
          return shot;
        }
        // Preserve existing multi-subject characters when appending new D1.ROLE roles,
        // while letting single-slot scene/camera/audio axes replace cleanly.
        const subjectRoleIds = validElements.filter(
          (id) => getElementAssetRole(id).isSubjectEntity,
        );
        const nonRoleIds = validElements.filter(
          (id) => !getElementAssetRole(id).isSubjectEntity,
        );
        let nextElements: string[] = [...shot.elements];
        for (const roleId of subjectRoleIds) {
          if (!nextElements.includes(roleId)) {
            nextElements.push(roleId);
          }
        }
        if (nonRoleIds.length > 0) {
          nextElements = mergeElementsWithCardinality(nextElements, nonRoleIds);
        }
        const mergedElements = nextElements.filter((id): id is ElementId =>
          /^(D1|D2|D3|SND)\./.test(id),
        );
        const existingGroups: NonNullable<Shot["subjectGroups"]> =
          appendedGroups.length > 0
            ? resolveExistingSubjectGroupsForAppend(prev, shot, registry)
            : (shot.subjectGroups ?? []);
        const mergedGroups =
          appendedGroups.length > 0
            ? [...existingGroups, ...appendedGroups]
            : shot.subjectGroups;
        const mergedFreeText = trimmedFreeText
          ? {
              zh: shot.freeText?.zh
                ? `${shot.freeText.zh}；${trimmedFreeText}`
                : trimmedFreeText,
              en: shot.freeText?.en
                ? `${shot.freeText.en}; ${trimmedFreeText}`
                : trimmedFreeText,
            }
          : shot.freeText;
        return {
          ...shot,
          elements: mergedElements,
          ...(mergedGroups && mergedGroups.length > 0 ? { subjectGroups: mergedGroups } : {}),
          ...(mergedFreeText ? { freeText: mergedFreeText } : {}),
          ...(!shot.recipeId && primaryRecipeId ? { recipeId: primaryRecipeId } : {}),
          ...(orderedRecipes.length ? {
            recipeIds: [...new Set([...(shot.recipeIds ?? []), ...orderedRecipes])]
              .filter(id => id !== (shot.recipeId ?? primaryRecipeId)),
          } : {}),
        };
      }),
    };
    projectOriginRef.current = "persisted";
    studioProjectRef.current = nextProject;
    setStudioProject(nextProject);
    setStudioSelectedShotId(targetShotId);
    writeActiveProjectId(nextProject.id);
    void saveProjectSnapshot(nextProject);
    switchRoute({ view: "studio", stageMode: "canvas2d" });
  };

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }
    if (file.size > MAX_IMPORT_JSON_BYTES) {
      setImportNotice(t("fileTooLargeError", { maxMb: 25 }));
      return;
    }
    try {
      const text = await file.text();
      const raw: unknown = JSON.parse(text);
      const parsed = validateAndParseLexiconBundle(raw);
      if (!parsed.ok) {
        setImportNotice(t("importFailed", { reason: parsed.error }));
        return;
      }
      setBundle(parsed.bundle);
      setLexiconSource("imported");
      setLexiconMetadata(
        buildLexiconMetadata(parsed.bundle, "imported", {
          ...(parsed.version !== undefined ? { version: parsed.version } : {}),
          ...(parsed.digest !== undefined ? { digest: parsed.digest } : {}),
        }),
      );
      setLexiconMissingReason(null);
      setImportNotice(t("importSuccess", { count: parsed.bundle.elements.length }));
    } catch (err) {
      setImportNotice(
        t("importFailed", {
          reason: err instanceof Error ? err.message : "Invalid JSON",
        }),
      );
    }
  };

  const sourceBadgeLabel =
    lexiconSource === "local"
      ? t("lexiconLocalBadge")
      : lexiconSource === "imported"
        ? t("lexiconImportedBadge")
        : lexiconSource === "custom"
          ? t("lexiconCustomBadge", { defaultValue: locale === "en-US" ? "Custom Lexicon" : "自定义词库" })
          : t("lexiconStarterBadge");

  const studioProjectTitle =
    typeof studioProject.name === "string"
      ? studioProject.name
      : locale === "en-US"
        ? studioProject.name.en
        : studioProject.name.zh;
  const studioTotalDurationSec =
    Math.round(studioProject.shots.reduce((sum, s) => sum + s.durationSec, 0) * 100) / 100;

  const isLibraryRoute = viewMode === "library";
  const isStudio2DRoute = viewMode === "studio" && studioStageMode !== "stage3d";
  const isStage3DRoute = viewMode === "studio" && studioStageMode === "stage3d";
  const isExportRoute = viewMode === "export";
  const isSettingsRoute = viewMode === "settings";

  const railItemClass = (active: boolean) =>
    `flex h-auto w-full flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 text-[10px] font-medium ${
      active
        ? "bg-[var(--zsx-accent-soft)] text-[var(--zsx-accent)] hover:bg-[var(--zsx-accent-soft)] hover:text-[var(--zsx-accent)]"
        : "text-[var(--zsx-text-secondary)] hover:bg-[var(--zsx-bg-muted)] hover:text-[var(--zsx-text-primary)]"
    }`;

  const activityRail = (
    <>
      <div className="flex w-full flex-col items-center gap-1.5 px-1.5">
        <Button
          variant="ghost"
          size="sm"
          data-testid="view-tab-library"
          aria-pressed={isLibraryRoute}
          aria-current={isLibraryRoute ? "page" : undefined}
          title={t("viewLibrary")}
          onClick={() => switchRoute({ view: "library", stageMode: "canvas2d" })}
          className={railItemClass(isLibraryRoute)}
        >
          <Layers className="h-4 w-4" aria-hidden="true" />
          <span className="truncate">{t("railLibrary")}</span>
        </Button>

        <Button
          variant="ghost"
          size="sm"
          data-testid="view-tab-studio"
          aria-pressed={isStudio2DRoute}
          aria-current={isStudio2DRoute ? "page" : undefined}
          title={t("viewStudio")}
          onClick={() => switchRoute({ view: "studio", stageMode: "canvas2d" })}
          className={railItemClass(isStudio2DRoute)}
        >
          <Clapperboard className="h-4 w-4" aria-hidden="true" />
          <span className="truncate">{t("railStudio")}</span>
        </Button>

        <Button
          variant="ghost"
          size="sm"
          data-testid="view-tab-stage3d"
          aria-pressed={isStage3DRoute}
          aria-current={isStage3DRoute ? "page" : undefined}
          title={t("studioStageMode3D")}
          onClick={() => switchRoute({ view: "studio", stageMode: "stage3d" })}
          className={railItemClass(isStage3DRoute)}
        >
          <Box className="h-4 w-4" aria-hidden="true" />
          <span className="truncate">{t("railStage3D")}</span>
        </Button>

        <Button
          variant="ghost"
          size="sm"
          data-testid="view-tab-export"
          aria-pressed={isExportRoute}
          aria-current={isExportRoute ? "page" : undefined}
          title={t("viewExport")}
          onClick={() => switchRoute({ view: "export", stageMode: "canvas2d" })}
          className={railItemClass(isExportRoute)}
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          <span className="truncate">{t("railExport")}</span>
        </Button>
      </div>

      <div className="flex w-full flex-col items-center gap-1.5 border-t border-[var(--zsx-border-subtle)] px-1.5 pt-2">
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => void handleImportFile(e)}
        />
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              data-testid="view-tab-settings"
              aria-pressed={isSettingsRoute}
              aria-current={isSettingsRoute ? "page" : undefined}
              onClick={() => switchRoute({ view: "settings", stageMode: "canvas2d" })}
              className={railItemClass(isSettingsRoute)}
            >
              <Settings className="h-4 w-4" aria-hidden="true" />
              <span className="truncate">{t("railSettings")}</span>
            </Button>
          </TooltipTrigger>
          <TooltipContent side="right">{t("viewSettings")}</TooltipContent>
        </Tooltip>
      </div>
    </>
  );

  const clearSelection = () => {
    setSelectionState(EMPTY_ASSET_SELECTION_STATE);
    setActiveRecipeIds([]);
    setFreeText("");
    setPendingNewSubject(false);
    setUndoSnapshot(null);
    // The clear button disappears. Inside the drawer AppShell already restores focus.
    if (!rightDrawerOpen) {
      const trigger = window.matchMedia?.("(width < 80rem)").matches ? compilerDrawerTrigger : compilerToggle;
      trigger.current?.focus();
    }
  };

  const topBar = (
    <div className="flex w-full items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        {hasDirectory && (
          <Button
            variant="outline"
            size="sm"
            aria-expanded={drawer === "left"}
            onClick={() => setDrawer("left")}
            aria-label={t("filtersToggle")}
            className="xl:hidden"
          >
            <PanelLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">{t("filtersToggle")}</span>
          </Button>
        )}

        {routeHistory.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            data-testid="step-back-btn"
            aria-label={t("stepBackBtn")}
            onClick={handleStepBack}
            className="gap-1 text-xs"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">{t("stepBackBtn")}</span>
          </Button>
        )}

        <span className="hidden shrink-0 text-sm font-bold tracking-tight text-[var(--zsx-text-primary)] xl:inline">
          {t("brandTitle")}
        </span>
        <span className="hidden text-xs text-[var(--zsx-text-muted)] xl:inline" aria-hidden="true">
          /
        </span>

        {viewMode === "library" ? (
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="truncate text-xs font-semibold text-[var(--zsx-text-primary)]">
              {t("viewLibrary")}
            </h1>
            <Badge
              variant="muted"
              className="zsx-mono hidden rounded-full border border-[var(--zsx-border-subtle)] px-2 py-0.5 text-[11px] lg:inline-flex"
            >
              {sourceBadgeLabel} · {bundle.elements.length}
            </Badge>
          </div>
        ) : viewMode === "export" ? (
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="truncate text-xs font-semibold text-[var(--zsx-text-primary)]">
              {t("viewExport")}
            </h1>
          </div>
        ) : viewMode === "settings" ? (
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="truncate text-xs font-semibold text-[var(--zsx-text-primary)]">
              {t("viewSettings")}
            </h1>
          </div>
        ) : (
          <div className="flex min-w-0 items-center gap-2">
            <h1
              data-testid="studio-project-title"
              className="truncate text-xs font-semibold text-[var(--zsx-text-primary)]"
            >
              {studioProjectTitle}
            </h1>
            <Badge
              variant="muted"
              className="zsx-mono hidden rounded-full border border-[var(--zsx-border-subtle)] px-2 py-0.5 text-[11px] sm:inline-flex"
            >
              {t("studioShotsSummary", {
                count: studioProject.shots.length,
                totalSec: studioTotalDurationSec,
              })}
            </Badge>
          </div>
        )}
      </div>

      <div className="flex items-center gap-1.5">
        <input
          ref={projectArchiveInputRef}
          type="file"
          accept=".zsx.json,.json,application/json"
          data-testid="topbar-import-project-input"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void handleTopBarImportProjectFile(file);
          }}
        />
        {saveConflict && (
          <div
            role="alert"
            data-testid="studio-save-conflict-warning"
            className="inline-flex max-w-[520px] items-center gap-1.5 rounded-md border border-[var(--zsx-warning)] bg-[var(--zsx-warning-soft)] px-2 py-1 text-xs font-medium text-[var(--zsx-warning)]"
          >
            <span>
              {t("studioSaveConflictTitle", {
                defaultValue:
                  locale === "en-US"
                    ? "A newer version was saved elsewhere; both drafts are kept."
                    : "检测到较新版本，已保留双方稿件。",
              })}
            </span>
            <Button
              variant="outline"
              size="xs"
              data-testid="studio-save-conflict-save-copy-btn"
              onClick={() => void handleSaveConflictCopy()}
            >
              {t("studioSaveConflictSaveCopyBtn", {
                defaultValue: locale === "en-US" ? "Save copy" : "另存副本",
              })}
            </Button>
            <Button
              variant="ghost"
              size="xs"
              data-testid="studio-save-conflict-reload-btn"
              onClick={() => void handleReloadLatestProject()}
            >
              {t("studioSaveConflictReloadBtn", {
                defaultValue: locale === "en-US" ? "Reload latest" : "重新加载最新稿",
              })}
            </Button>
          </div>
        )}
        {studioImportError && (
          <div
            role="alert"
            data-testid="studio-import-error-toast"
            className="inline-flex items-center gap-1 rounded-md border border-[var(--zsx-blocked)] bg-[var(--zsx-bg-elevated)] px-2 py-1 text-xs font-medium text-[var(--zsx-blocked)]"
          >
            <span>{studioImportError}</span>
          </div>
        )}
        {persistStatus && !persistStatus.durable && (
          <div
            role="alert"
            data-testid="studio-persist-memory-warning"
            className="inline-flex max-w-[420px] items-center gap-1.5 rounded-md border border-[var(--zsx-warning)] bg-[var(--zsx-warning-soft)] px-2 py-1 text-xs font-medium text-[var(--zsx-warning)]"
            title={t("saveStateMemoryOnly")}
          >
            <span>{t("saveStateMemoryOnly")}</span>
            <Button
              variant="outline"
              size="xs"
              data-testid="studio-persist-retry-btn"
              onClick={() => void saveProjectSnapshot(studioProjectRef.current)}
            >
              {t("saveStateRetry")}
            </Button>
            <Button
              variant="ghost"
              size="xs"
              data-testid="studio-persist-backup-btn"
              onClick={() => switchRoute({ view: "export", stageMode: "canvas2d" })}
            >
              {t("saveStateBackup")}
            </Button>
          </div>
        )}
        {projectCompatibility && (
          <div
            role="status"
            data-testid="studio-project-compatibility"
            className="inline-flex max-w-[460px] items-center gap-1.5 rounded-md border border-[var(--zsx-warning)] bg-[var(--zsx-warning-soft)] px-2 py-1 text-xs font-medium text-[var(--zsx-warning)]"
            title={
              projectCompatibility.readOnly
                ? t("projectFutureVersionDesc")
                : t("projectUnknownFieldsNotice", {
                    count: projectCompatibility.report.unknownPaths.length,
                  })
            }
          >
            <span>
              {projectCompatibility.readOnly
                ? t("projectFutureVersionTitle")
                : t("projectUnknownFieldsNotice", {
                    count: projectCompatibility.report.unknownPaths.length,
                  })}
            </span>
            <Button
              variant="outline"
              size="xs"
              data-testid="studio-project-compat-save-btn"
              onClick={() => switchRoute({ view: "export", stageMode: "canvas2d" })}
            >
              {t("projectSaveCompatCopy")}
            </Button>
          </div>
        )}
        {viewMode === "studio" && (
          <>
            {studioSaveToast && (
              <div
                role="status"
                data-testid="studio-save-toast"
                className="inline-flex items-center gap-1 rounded-md border border-[var(--zsx-support-native)] bg-[var(--zsx-bg-elevated)] px-2 py-1 text-xs font-medium text-[var(--zsx-support-native)]"
              >
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{studioSaveToast}</span>
              </div>
            )}

            <Button
              variant={studioStageMode === "split" ? "secondary" : "outline"}
              size="sm"
              data-testid="studio-mode-split"
              aria-pressed={studioStageMode === "split"}
              onClick={() =>
                handleStudioStageModeChange(
                  studioStageMode === "split" ? "canvas2d" : "split",
                )
              }
              className={
                studioStageMode === "split"
                  ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)]"
                  : ""
              }
            >
              <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">{t("studioStageModeSplit")}</span>
            </Button>

            <Button
              variant="outline"
              size="sm"
              data-testid="studio-new-project-btn"
              onClick={handleNewStudioProject}
            >
              <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden md:inline">{t("studioNewDefaultProject")}</span>
            </Button>
          </>
        )}

        {viewMode !== "export" && (
          <Button
            variant="outline"
            size="sm"
            data-testid="topbar-import-project-btn"
            aria-label={t("studioImportProject")}
            onClick={() => {
              if (getDesktopPlatformBridge()) void handleTopBarImportProjectFile();
              else projectArchiveInputRef.current?.click();
            }}
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden md:inline">{t("studioImportProject")}</span>
          </Button>
        )}

        {viewMode === "studio" && (
          <Button
            variant="default"
            size="sm"
            data-testid="studio-save-project-btn"
            disabled={isSavingStudio}
            onClick={() => void handleSaveStudioProject()}
            className="font-semibold"
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{isSavingStudio ? t("studioSaving") : t("studioSaveProject")}</span>
          </Button>
        )}

        <Button
          variant="outline"
          size="sm"
          onClick={() => setCommandOpen(true)}
          aria-label={t("commandButton")}
        >
          <Command className="h-3.5 w-3.5 text-[var(--zsx-text-secondary)]" aria-hidden="true" />
          <span className="hidden md:inline">{t("commandButton")}</span>
          <kbd className="zsx-mono rounded bg-[var(--zsx-bg-muted)] px-1 text-[10px] text-[var(--zsx-text-secondary)]">
            ⌘K
          </kbd>
        </Button>

        {viewMode === "library" && (
          <>
            <Button
              variant="outline"
              size="sm"
              data-testid="toggle-right-inspector-btn"
              ref={compilerToggle}
              aria-pressed={!rightCollapsed}
              onClick={() => setRightCollapsed((collapsed) => !collapsed)}
              className="hidden xl:inline-flex"
            >
              {rightCollapsed ? (
                <PanelRightOpen className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <PanelRightClose className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{rightCollapsed ? t("expandCompiler") : t("collapseCompiler")}</span>
            </Button>

            <Button
              variant="secondary"
              size="sm"
              onClick={() => setDrawer("right")}
              ref={compilerDrawerTrigger}
              aria-expanded={rightDrawerOpen}
              aria-label={t("compilerToggle")}
              className="border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] xl:hidden"
            >
              <PanelRight className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">{t("compilerToggle")}</span>
            </Button>
          </>
        )}
      </div>
    </div>
  );

  return (
    <>
      <AppShell
        fullHeight
        topBar={topBar}
        activityRail={activityRail}
        locale={locale}
        leftDrawerOpen={drawer === "left"}
        onLeftDrawerClose={() => setDrawer(null)}
        rightDrawerOpen={rightDrawerOpen}
        onRightDrawerClose={() => setDrawer(null)}
        leftDrawerLabel={t("filtersToggle")}
        rightDrawerLabel={t("compilerToggle")}
        leftFilter={
          hasDirectory ? (
            <FilterSidebar
              locale={locale}
              scope={scope}
              l1Key={l1Key}
              l2Key={l2Key}
              recipeGroupKey={recipeGroupKey}
              dimensionCounts={facets.dimensionCounts}
              l1Tree={facets.l1Tree}
              recipeGroups={facets.recipeGroups}
              customCategories={customCategories}
              activeCustomCategoryId={activeCustomCategoryId}
              selectedElementIds={selectedElementIds}
              onSelectScope={handleSelectScope}
              onSelectL1={handleSelectL1}
              onSelectL2={handleSelectL2}
              onSelectRecipeGroup={setRecipeGroupKey}
              onSelectCustomCategory={setActiveCustomCategoryId}
              onCreateCustomCategory={handleCreateCustomCategory}
              onRenameCustomCategory={handleRenameCustomCategory}
              onDeleteCustomCategory={handleDeleteCustomCategory}
              onAddSelectedToCustomCategory={handleAddSelectedToCustomCategory}
            />
          ) : undefined
        }
        rightInspector={
          viewMode === "library" && (!rightCollapsed || rightDrawerOpen) ? (
            <div className="flex flex-col">
              <CompilerPanel
                locale={locale}
                registry={registry}
                targetModel={targetModel}
                onTargetModelChange={setTargetModel}
                modelVersion={activeModelVersion}
                modelVersions={userSettings.modelVersions}
                onModelVersionChange={handleModelVersionChange}
                wanDuration={wanDuration}
                specs={specs}
                onSpecsChange={setSpecs}
                lockedSlots={lockedSlots}
                selectedElementIds={selectedElementIds}
                selectionState={selectionState}
                onSelectActiveSubject={(subjectId) =>
                  setSelectionState((prev) => ({ ...prev, activeSubjectId: subjectId }))
                }
                pendingNewSubject={pendingNewSubject}
                onStartAddNewSubject={() => {
                  setPendingNewSubject(true);
                  setActiveTab("D1");
                  setScope("D1");
                }}
                onCancelAddNewSubject={() => setPendingNewSubject(false)}
                canSaveCharacterPack={canSaveCharacterPack}
                canSaveScenePack={canSaveScenePack}
                canSaveStyleBible={canSaveStyleBible}
                onRequestSaveCharacterPack={() => handleOpenCreatePackDialog("character")}
                onRequestSaveScenePack={() => handleOpenCreatePackDialog("scene")}
                onRequestSaveStyleBible={() => handleOpenCreatePackDialog("style")}
                onRemoveElement={(id, subjectId) => handleAssetAction(id, "remove", subjectId)}
                activeRecipes={activeRecipes}
                onRemoveRecipe={(id) =>
                  setActiveRecipeIds((prev) => prev.filter((item) => item !== id))
                }
                onInspectElement={handleInspectElementById}
                onInspectRecipe={handleInspectRecipeById}
                onFocusDimension={(dim) => handleSelectPrimaryTab(dim)}
                freeText={freeText}
                onFreeTextChange={setFreeText}
                aiRefineSettings={userSettings.aiRefine}
                onOpenAiSettings={() =>
                  switchRoute({ view: "settings", stageMode: studioStageMode })
                }
                onClearAll={clearSelection}
                compileResult={compileResult}
                activeRefinement={libraryActive}
                deliveryWarnings={libraryDelivery.warnings}
                desktopAiAdapter={getDesktopPlatformBridge()?.aiRefine}
                refineInput={compileInput}
                requestKey={libraryKey}
                reviewCandidate={reviewLibraryText}
                onAdoptRefinement={(raw, edit) => {
                  const review = reviewLibraryText(raw);
                  if (review.reasons.length || edit.baselinePrompt !== compileResult.prompt ||
                      edit.requestKey !== libraryKey || review.prompt !== edit.finalPrompt) return false;
                  setLibraryVersion({ key: libraryKey, id: "draft-" + crypto.randomUUID().slice(0, 8),
                    refinedPrompt: review.prompt, edit });
                  return true;
                }}
                onRestoreBaseline={() => { setLibraryVersion(null); return true; }}
                onResolveConflicts={handleResolveConflicts}
                showSemanticIds={userSettings.showSemanticIds}
              />
              <div className="flex flex-col gap-1.5 border-t border-[var(--zsx-border-subtle)] px-3 py-2.5">
                <Button
                  variant="secondary"
                  size="md"
                  data-testid="send-to-studio-btn"
                  disabled={sendBlocked}
                  onClick={handleSendToNewShot}
                  className="w-full border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] font-semibold hover:bg-[var(--zsx-accent)] hover:text-[var(--zsx-accent-fg)]"
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t("sendToNewShot")}</span>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!canAppendToCurrentShot}
                  title={
                    !targetAppendShotLabel
                      ? t("appendNeedShotTooltip")
                      : !hasAppendableAssets
                        ? t("appendNeedSelectionTooltip")
                        : t("appendToNamedShot", { name: targetAppendShotLabel })
                  }
                  data-testid="append-to-studio-btn"
                  onClick={handleAppendToCurrentShot}
                  className="w-full"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="truncate">
                    {targetAppendShotLabel
                      ? t("appendToNamedShot", { name: targetAppendShotLabel })
                      : t("appendToCurrentShot")}
                  </span>
                </Button>
              </div>
            </div>
          ) : undefined
        }
      >
        {viewMode === "studio" ? (
          <Suspense fallback={<div className="flex flex-1 items-center justify-center p-6 text-xs text-[var(--zsx-text-muted)]">Loading Studio…</div>}>
            <LazyStudioView
              key={studioResetNonce}
              hideToolbar
              hydrationRevision={studioHydrationRevision}
              refinementReadOnly={projectCompatibility !== null}
              refinementSaveIssue={
                saveConflict ? t("refineSaveConflict") :
                persistStatus?.reason === "too_large" ? t("refineSaveTooLarge") :
                persistStatus?.reason === "quota_exceeded" ? t("refineSaveQuota") : undefined
              }
              preservedUnknown={preservedUnknownRef.current}
              stageMode={studioStageMode}
              onStageModeChange={handleStudioStageModeChange}
              locale={locale}
              registry={registry}
              project={studioProject}
              lexiconMetadata={lexiconMetadata}
              bundle={bundle}
              onCommitProject={commitProject}
              onProjectChange={(draft) => {
                const next = retireChangedSelections(studioProjectRef.current, draft, registry);
                projectModifiedRef.current = true;
                projectOriginRef.current = "persisted";
                setHasEngagedStudio(true);
                studioProjectRef.current = next;
                setStudioProject(next);
                if (!projectSelectionRef.current.readOnly) {
                  writeActiveProjectId(next.id);
                }
                void saveProjectSnapshot(next);
              }}
              selectedShotId={studioSelectedShotId}
              onSelectShot={setStudioSelectedShotId}
              projectStore={projectStore}
              colorMode={colorMode}
              showSemanticIds={userSettings.showSemanticIds}
              modelVersions={userSettings.modelVersions}
              onModelVersionChange={handleStudioModelVersionChange}
              aiRefineSettings={userSettings.aiRefine}
              onOpenAiSettings={() =>
                switchRoute({ view: "settings", stageMode: studioStageMode })
              }
            />
          </Suspense>
        ) : viewMode === "export" ? (
          <Suspense fallback={<div className="flex flex-1 items-center justify-center p-6 text-xs text-[var(--zsx-text-muted)]">Loading Export…</div>}>
            <LazyExportView
              compiledLexiconRef={exportLexiconRef}
              onCommitProject={commitProject}
              locale={locale}
              project={studioProject}
              registry={registry}
              modelVersions={userSettings.modelVersions}
              onBackToStudio={() => switchRoute({ view: "studio", stageMode: "canvas2d" })}
              onJumpToShot={(shotId, stageMode) => {
                setStudioSelectedShotId(shotId);
                switchRoute({ view: "studio", stageMode });
              }}
              onImportProject={(project, meta) => {
                // A relink replaces a full snapshot. A newer edit or import supersedes it.
                if (meta?.relink && studioProjectRef.current !== studioProject) return false;
                return handleImportProject(project, meta);
              }}
              preservedUnknown={preservedUnknownRef.current}
              compatibility={projectCompatibility}
            />
          </Suspense>
        ) : viewMode === "settings" ? (
          <Suspense fallback={<div className="flex flex-1 items-center justify-center p-6 text-xs text-[var(--zsx-text-muted)]">Loading Settings…</div>}>
            <LazySettingsView
              locale={locale}
              onLocaleChange={setLocale}
              userSettings={userSettings}
              onUserSettingsChange={updateUserSettings}
              onDefaultModelSelected={setTargetModel}
              bundle={bundle}
              lexiconSource={lexiconSource}
              lexiconMetadata={lexiconMetadata}
              importNotice={lexiconMissingReason ? `${importNotice ? `${importNotice} · ` : ""}${lexiconMissingReason}` : importNotice}
              onDismissImportNotice={() => setImportNotice(null)}
              onTriggerImportFile={() => fileInputRef.current?.click()}
              project={studioProject}
              onConfirmLexiconUpgrade={handleConfirmLexiconUpgrade}
            />
          </Suspense>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="zsx-scroll flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4 [&>:last-child]:min-h-44">
            {importNotice && (
              <div
                role="status"
                className="flex shrink-0 items-center justify-between gap-2 rounded-lg border border-[var(--zsx-border-strong)] bg-[var(--zsx-bg-elevated)] px-3 py-2 text-xs text-[var(--zsx-text-primary)]"
              >
                <span>{importNotice}</span>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setImportNotice(null)}
                  aria-label={t("closeLabel")}
                  className="h-6 w-6"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
            )}

            {cardinalityNotice && (
              <div
                role="status"
                data-testid="cardinality-notice"
                className="flex shrink-0 items-center justify-between gap-2 rounded-lg border border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] px-3 py-1.5 text-xs text-[var(--zsx-text-primary)]"
              >
                <span>{cardinalityNotice}</span>
                <div className="flex items-center gap-1.5">
                  {undoSnapshot && (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      data-testid="undo-cardinality-replace-btn"
                      onClick={handleUndoReplace}
                    >
                      {t("undoReplaceBtn")}
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => {
                      setCardinalityNotice(null);
                      setUndoSnapshot(null);
                    }}
                    aria-label={t("closeLabel")}
                    className="h-5 w-5"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            )}

            {bannerVisible && (
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-3.5 py-2.5">
                <div className="flex min-w-0 flex-auto basis-60 items-center gap-2 text-xs [overflow-wrap:anywhere]">
                  <Sparkles className="h-4 w-4 shrink-0 text-[var(--zsx-accent)]" aria-hidden="true" />
                  <div className="min-w-0">
                    <span className="mr-2 font-semibold text-[var(--zsx-text-primary)]">
                      {t("bannerTitle")}
                    </span>
                    <span className="text-[var(--zsx-text-secondary)]">{t("bannerBody")}</span>
                  </div>
                </div>
                <div className="flex max-w-full items-center gap-2">
                  <Button variant="default" size="sm" className="h-auto shrink py-1 whitespace-normal" onClick={applyCatPreset}>
                    {t("bannerPresetBtn")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setBannerVisible(false)}
                    aria-label={t("bannerDismiss")}
                    className="h-6 w-6"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            )}

            <LibraryFilterHeader
              locale={locale}
              activeTab={activeTab}
              scope={scope}
              l1Key={l1Key}
              l2Key={l2Key}
              l3Key={l3Key}
              recipeGroupKey={recipeGroupKey}
              tierFilter={tierFilter}
              supportFilter={supportFilter}
              targetModality={targetModality}
              imageApplicableOnly={imageApplicableOnly}
              activeCustomCategory={activeCustomCategory}
              searchText={searchText}
              isCrossScopeSearch={isCrossScopeSearch}
              hiddenExtendedSearchCount={hiddenExtendedSearchCount}
              density={density}
              resultCount={
                scope === "RCP"
                  ? facets.filteredRecipes.length
                  : displayedElements.length
              }
              projectAssetCount={
                studioProject.characters.length +
                studioProject.scenes.length +
                (studioProject.styleBibleIds?.length ?? 0)
              }
              dimensionCounts={facets.dimensionCounts}
              l1Tree={facets.l1Tree}
              l3Options={facets.l3Options}
              recipeGroups={facets.recipeGroups}
              tierCounts={facets.tierCounts}
              supportCounts={facets.supportCounts}
              onSelectPrimaryTab={handleSelectPrimaryTab}
              onSearchTextChange={setSearchText}
              onClearSearchAndRestore={() => setSearchText("")}
              onIncludeExtendedInSearch={() => setTierFilter("ALL")}
              onSelectL1={handleSelectL1}
              onSelectL2={handleSelectL2}
              onSelectL3={setL3Key}
              onSelectRecipeGroup={setRecipeGroupKey}
              onTierFilterChange={setTierFilter}
              onSupportFilterChange={setSupportFilter}
              onImageApplicableOnlyChange={setImageApplicableOnly}
              onClearCustomCategory={() => setActiveCustomCategoryId(null)}
              onDensityChange={setDensity}
              onClearDirectory={handleClearDirectory}
              onClearAllFilters={handleClearAllFilters}
            />

            {activeTab === "PROJECT" ? (
              <ProjectAssetsView
                locale={locale}
                project={studioProject}
                registry={registry}
                customCategories={customCategories}
                selectedElementIds={selectedElementIds}
                onLoadCharacterCopy={handleLoadCharacterCopy}
                onLoadSceneCopy={handleLoadSceneCopy}
                onLoadStyleCopy={handleLoadStyleCopy}
                onBindCharacterToShot={handleBindCharacterToShot}
                onBindSceneToShot={handleBindSceneToShot}
                onEditCharacter={(pack) => {
                  setEditingScene(null);
                  setEditingCharacter(pack);
                  setPackDialogMode("character");
                }}
                onEditScene={(scene) => {
                  setEditingCharacter(null);
                  setEditingScene(scene);
                  setPackDialogMode("scene");
                }}
                onDeleteCharacter={handleRemoveCharacterPack}
                onDeleteScene={handleRemoveScenePack}
                onRemoveStyleBibleElement={handleRemoveStyleBibleElement}
                onClearStyleBible={handleClearStyleBible}
                onOpenStudio={() => switchRoute({ view: "studio", stageMode: "canvas2d" })}
                onJumpToCustomCategory={(categoryId) => {
                  setActiveCustomCategoryId(categoryId);
                  setActiveTab(scope === "ALL" ? "D1" : scope);
                  setScope("ALL");
                }}
                onCreateCustomCategory={handleCreateCustomCategory}
                onRenameCustomCategory={handleRenameCustomCategory}
                onDeleteCustomCategory={handleDeleteCustomCategory}
                onAddSelectedToCustomCategory={handleAddSelectedToCustomCategory}
                onUpdateProject={async (updater) => {
                  // File reads can outlive this view. Only a different selection invalidates them.
                  if (projectSelectionRef.current !== renderedSelection) return false;
                  return (await updateAndPersistProject(updater)).durable;
                }}
              />
            ) : scope === "RCP" ? (
              <RecipeGrid
                locale={locale}
                recipes={facets.filteredRecipes}
                activeRecipeIds={activeRecipeIds}
                targetModel={targetModel}
                density={density}
                showSemanticIds={userSettings.showSemanticIds}
                onToggleRecipe={toggleRecipe}
                onInspectRecipe={handleInspectRecipeById}
                onResetFilters={handleClearAllFilters}
              />
            ) : (
              <ElementGrid
                locale={locale}
                elements={displayedElements}
                selectedElementIds={selectedElementIds}
                selectionState={selectionState}
                registry={registry}
                targetModel={targetModel}
                forbiddenIds={forbiddenIds}
                lockedSlots={lockedSlots}
                activeRecipes={activeRecipes}
                density={density}
                showSemanticIds={userSettings.showSemanticIds}
                showDimensionBadges={isCrossScopeSearch}
                groupByL3={!isCrossScopeSearch && l2Key !== null && l3Key === null}
                pendingNewSubject={pendingNewSubject}
                onCancelPendingNewSubject={() => setPendingNewSubject(false)}
                onToggleElement={toggleElement}
                onAssetAction={handleAssetAction}
                onSelectActiveSubject={(subjectId) =>
                  setSelectionState((prev) => ({ ...prev, activeSubjectId: subjectId }))
                }
                onInspectElement={handleInspectElementById}
                onResetFilters={handleClearAllFilters}
              />
            )}
            </div>

            <SelectionDock
              locale={locale}
              registry={registry}
              selectedElementIds={selectedElementIds}
              selectionState={selectionState}
              activeRecipes={activeRecipes}
              compileResult={libraryDelivery}
              alwaysVisible={rightCollapsed}
              onRemoveElement={(id, subjectId) => handleAssetAction(id, "remove", subjectId)}
              onRemoveRecipe={(id) =>
                setActiveRecipeIds((prev) => prev.filter((item) => item !== id))
              }
              onInspectElement={(id, subjectId) => {
                if (subjectId !== undefined) {
                  setSelectionState((prev) => ({ ...prev, activeSubjectId: subjectId }));
                }
                handleInspectElementById(id);
              }}
              onInspectRecipe={handleInspectRecipeById}
              onClearAll={clearSelection}
              onOpenCompiler={() => {
                if (window.matchMedia?.("(width < 80rem)").matches) setDrawer("right");
                else setRightCollapsed(false);
              }}
              onOpenSavePack={
                canSaveCharacterPack
                  ? () => handleOpenCreatePackDialog("character")
                  : canSaveScenePack
                    ? () => handleOpenCreatePackDialog("scene")
                    : canSaveStyleBible
                      ? () => handleOpenCreatePackDialog("style")
                      : undefined
              }
            />
          </div>
        )}
      </AppShell>

      <NativeDialog
        open={multiSubjectSendOpen}
        onClose={() => setMultiSubjectSendOpen(false)}
        title={t("multiSubjectDialogTitle")}
        subtitle={t("multiSubjectDialogSubtitle", { count: selectionState.subjects.length })}
        closeLabel={t("closeLabel")}
        maxWidthClassName="max-w-lg"
        footer={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-testid="multi-subject-flat-send-btn"
              disabled={sendBlocked}
              onClick={() => {
                setMultiSubjectSendOpen(false);
                executeFlatSendToNewShot();
              }}
            >
              {t("multiSubjectFlatSendBtn")}
            </Button>
            <Button
              type="button"
              variant="default"
              size="sm"
              data-testid="multi-subject-auto-bind-btn"
              disabled={sendBlocked}
              onClick={handleConfirmMultiSubjectAutoBind}
              className="gap-1.5 font-semibold"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              {t("multiSubjectAutoBindBtn")}
            </Button>
          </div>
        }
      >
        {multiSubjectSendOpen && (
          <div className="space-y-3" data-testid="multi-subject-send-dialog">
            <p className="text-xs leading-relaxed text-[var(--zsx-text-secondary)]">
              {t("multiSubjectDialogDesc")}
            </p>
            <ul className="space-y-1.5">
              {selectionState.subjects.map((subj, idx) => {
                const ids = [subj.anchorId, ...subj.traitIds, ...subj.lookIds, ...subj.actionIds]
                  .filter((id): id is string => Boolean(id));
                const labels = ids.map((id) => {
                  const el = registry.getElement(id);
                  return el ? (locale === "en-US" ? el.name.en : el.name.zh) : id;
                });
                return (
                  <li
                    key={subj.id}
                    className="flex flex-wrap items-center gap-1.5 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-2.5 py-2 text-xs"
                  >
                    <Badge variant="outline" className="text-[10px]">
                      {t("subjectLabelIndex", { index: idx + 1 })}
                    </Badge>
                    <span className="text-[var(--zsx-text-primary)]">
                      {labels.join(" · ")}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </NativeDialog>

      <SaveProjectPackDialog
        open={packDialogMode !== null}
        mode={packDialogMode}
        locale={locale}
        registry={registry}
        editingCharacter={editingCharacter}
        editingScene={editingScene}
        candidateElementIds={
          packDialogMode === "character"
            ? activeSubjectPack.elements
            : packDialogMode === "scene"
              ? scenePackElements
              : styleBibleCandidates
        }
        candidateDefaultVoiceId={activeSubjectPack.defaultVoiceId}
        existingStyleBibleIds={studioProject.styleBibleIds ?? []}
        defaultName={
          packDialogMode === "scene" ? getDefaultPackName("scene") : getDefaultPackName("character")
        }
        onClose={() => {
          setPackDialogMode(null);
          setEditingCharacter(null);
          setEditingScene(null);
        }}
        onNavigateExport={() => switchRoute({ view: "export", stageMode: "canvas2d" })}
        onSubmitCharacter={handleSubmitCharacterPack}
        onSubmitScene={handleSubmitScenePack}
        onSubmitStyle={handleSubmitStyleBible}
      />

      {inspectTarget !== null && (
        <Suspense fallback={null}>
          <LazyAssetDetailDialog
            open
            target={inspectTarget}
            locale={locale}
            compiler={compiler}
            registry={registry}
            specs={specs}
            selectedModel={targetModel}
            modelVersion={activeModelVersion}
            modelVersions={userSettings.modelVersions}
            selectedElementIds={selectedElementIds}
            selectionState={selectionState}
            pendingNewSubject={pendingNewSubject}
            activeRecipeIds={activeRecipeIds}
            forbiddenReason={
              inspectTarget.kind === "element"
                ? resolveElementForbiddenReason(
                    inspectTarget.asset,
                    forbiddenIds,
                    activeRecipes,
                    locale,
                  )
                : undefined
            }
            showSemanticIds={userSettings.showSemanticIds}
            onClose={() => setInspectTarget(null)}
            onNavigate={(next) => setInspectTarget(next)}
            onToggleSelect={(item) => {
              if (item.kind === "recipe") {
                toggleRecipe(item.asset.id);
              } else {
                toggleElement(item.asset.id);
              }
            }}
            onSyncTargetModel={(model) => setTargetModel(model)}
            onInspectElementById={handleInspectElementById}
          />
        </Suspense>
      )}

      {commandOpen && (
        <Suspense fallback={null}>
          <LazyCommandDialog
            open
            locale={locale}
            registry={registry}
            modelVersions={userSettings.modelVersions}
            forbiddenIds={forbiddenIds}
            activeRecipes={activeRecipes}
            onClose={() => setCommandOpen(false)}
            onSelectElement={toggleElement}
            onSelectRecipe={toggleRecipe}
            onSelectModel={setTargetModel}
          />
        </Suspense>
      )}
    </>
  );
}

/**
 * Unified Web workbench shell wrapped with `I18nextProvider` and Radix `TooltipProvider`.
 */
export function Workbench(props: WorkbenchProps) {
  return (
    <I18nextProvider i18n={webI18n}>
      <TooltipProvider delayDuration={250}>
        <WorkbenchInner {...props} />
      </TooltipProvider>
    </I18nextProvider>
  );
}

/**
 * Root Web Application entry component.
 */
export function App() {
  return <Workbench />;
}
