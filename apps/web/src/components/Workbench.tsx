import { createCompiler } from "@zsx/compiler";
import { createLexiconRegistry, type LexiconBundleInput } from "@zsx/lexicon";
import {
  ProjectSchema,
  type CharacterPack,
  type ElementId,
  type Project,
  type RecipeId,
  type SceneSpec,
  type Shot,
  type Spec,
  type SupportLevel,
  type TargetModelId,
  type Tier,
  type VrmBodyParams,
} from "@zsx/spec";
import { clampClipDuration } from "@zsx/timeline";
import {
  AppShell,
  Badge,
  Button,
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
  loadWebLexicon,
  MODEL_CATALOG,
  STARTER_LEXICON_BUNDLE,
  validateAndParseLexiconBundle,
  type LexiconSourceKind,
} from "../data/starter-lexicon.js";
import {
  readStoredLocale,
  setAppLocale,
  webI18n,
  type Locale,
} from "../i18n.js";
import {
  MAX_IMPORT_JSON_BYTES,
  createDefaultStudioProject,
  createLocalProjectStore,
  readActiveProjectId,
} from "../store/local-project-store.js";
import {
  EMPTY_ASSET_SELECTION_STATE,
  applyAssetAction,
  flattenSelectionStateToIds,
  getElementAssetRole,
  hydrateSelectionStateFromIds,
  isElementApplicableToModality,
  isElementSelectedInActiveScope,
  mergeElementsWithCardinality,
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
import { alignProjectTimeline, type StudioStageMode } from "../utils/project-timeline.js";
import { computeLibraryFacets, type LibraryScope } from "../utils/taxonomy.js";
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
import { LibraryFilterHeader, type LibraryViewDensity } from "./LibraryFilterHeader.js";
import {
  ProjectBibleBar,
  type SaveCharacterPackInput,
  type SaveScenePackInput,
} from "./ProjectBibleBar.js";
import { RecipeGrid } from "./RecipeGrid.js";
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
  const [isSavingStudio, setIsSavingStudio] = useState(false);
  const [studioSaveToast, setStudioSaveToast] = useState<string | null>(null);
  const [cardinalityNotice, setCardinalityNotice] = useState<string | null>(null);
  const [colorMode, setColorMode] = useState<"light" | "dark">(() =>
    readEffectiveColorMode(),
  );

  const [bundle, setBundle] = useState<LexiconBundleInput>(
    initialBundle ?? STARTER_LEXICON_BUNDLE,
  );
  const [lexiconSource, setLexiconSource] = useState<LexiconSourceKind>("starter");
  const [importNotice, setImportNotice] = useState<string | null>(null);

  const [searchText, setSearchText] = useState("");
  const [scope, setScope] = useState<LibraryScope>("ALL");
  const [l1Key, setL1Key] = useState<string | null>(null);
  const [l2Key, setL2Key] = useState<string | null>(null);
  const [l3Key, setL3Key] = useState<string | null>(null);
  const [recipeGroupKey, setRecipeGroupKey] = useState<string | null>(null);
  const [tierFilter, setTierFilter] = useState<Tier | "ALL">("ALL");
  const [supportFilter, setSupportFilter] = useState<SupportLevel | "ALL">("ALL");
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
  const [studioSelectedShotId, setStudioSelectedShotId] = useState<string | null>(
    () => studioProject.shots[0]?.id ?? null,
  );
  const projectModifiedRef = useRef(false);
  const [hasEngagedStudio, setHasEngagedStudio] = useState(
    () => initialView === "studio",
  );

  const [bannerVisible, setBannerVisible] = useState(true);
  const [commandOpen, setCommandOpen] = useState(false);
  const [inspectTarget, setInspectTarget] = useState<InspectableAsset | null>(null);
  const [leftDrawerOpen, setLeftDrawerOpen] = useState(false);
  const [rightDrawerOpen, setRightDrawerOpen] = useState(false);
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setAppLocale(locale);
    if (typeof document !== "undefined") {
      document.documentElement.lang = locale;
      document.title = webI18n.t("documentTitle", { lng: locale });
    }
  }, [locale]);

  // Hydrate last active saved project (falling back to default demo or first stored project)
  useEffect(() => {
    const preferredId = readActiveProjectId();
    if (skipAutoFetch && !preferredId) {
      return;
    }
    let active = true;
    void (async () => {
      let saved = preferredId ? await projectStore.getProject(preferredId) : undefined;
      if (!saved) {
        saved = await projectStore.getProject("proj-cat-snow-night");
      }
      if (!saved) {
        const all = await projectStore.listProjects();
        saved = all[0];
      }
      if (active && saved && !projectModifiedRef.current) {
        setStudioProject(saved);
        setStudioSelectedShotId(saved.shots[0]?.id ?? null);
        setStudioResetNonce((n) => n + 1);
        if (saved.id !== "proj-cat-snow-night") {
          setHasEngagedStudio(true);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [projectStore, skipAutoFetch]);

  // Debounced auto-save when studioProject is modified by user
  useEffect(() => {
    if (!projectModifiedRef.current) {
      return;
    }
    const timer = window.setTimeout(() => {
      void projectStore.saveProject(studioProject).catch(() => {
        setStudioSaveToast(t("storageQuotaError"));
      });
    }, 450);
    return () => window.clearTimeout(timer);
  }, [projectStore, studioProject, t]);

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

  useEffect(() => {
    if (!studioSaveToast) {
      return;
    }
    const timer = window.setTimeout(() => setStudioSaveToast(null), 2400);
    return () => window.clearTimeout(timer);
  }, [studioSaveToast]);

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
      if (active && loaded.source === "local") {
        setBundle(loaded.bundle);
        setLexiconSource("local");
      }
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

  const handleSaveStudioProject = async () => {
    projectModifiedRef.current = true;
    setHasEngagedStudio(true);
    setIsSavingStudio(true);
    try {
      await projectStore.saveProject(studioProject);
      setStudioSaveToast(t("studioSavedToast"));
    } catch {
      setStudioSaveToast(t("storageQuotaError"));
    } finally {
      setIsSavingStudio(false);
    }
  };

  const handleNewStudioProject = () => {
    projectModifiedRef.current = true;
    setHasEngagedStudio(true);
    const fresh = createDefaultStudioProject();
    setStudioProject(fresh);
    setStudioSelectedShotId(fresh.shots[0]?.id ?? null);
    setStudioResetNonce((n) => n + 1);
    void projectStore.saveProject(fresh).catch(() => {
      setStudioSaveToast(t("storageQuotaError"));
    });
  };

  const registry = useMemo(() => createLexiconRegistry(bundle), [bundle]);
  const compiler = useMemo(() => createCompiler(registry), [registry]);

  const activeElements = useMemo(() => registry.searchElements({}), [registry]);
  const recipes = useMemo(() => registry.listRecipes(), [registry]);
  const deferredSearchText = useDeferredValue(searchText);

  const facets = useMemo(
    () =>
      computeLibraryFacets({
        elements: activeElements,
        recipes,
        targetModel,
        scope,
        l1Key,
        l2Key,
        l3Key,
        recipeGroupKey,
        tierFilter,
        supportFilter,
        searchText: deferredSearchText,
      }),
    [
      activeElements,
      deferredSearchText,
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

  // Authoritative compilation solely through @zsx/compiler
  const compileResult = useMemo(
    () =>
      compiler.compile({
        elementIds: selectedElementIds,
        ...(selectionState.subjects.length > 0 ? { subjectGroups: selectionState.subjects } : {}),
        recipeIds: activeRecipeIds,
        specs,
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
      compiler,
      freeText,
      locale,
      selectedElementIds,
      selectionState.subjects,
      specs,
      targetModel,
    ],
  );

  const lockedSlots = compileResult.lockedSlots ?? {};
  const forbiddenIds = compileResult.forbiddenIds ?? [];

  const handleSelectScope = (nextScope: LibraryScope) => {
    setScope(nextScope);
    setL1Key(null);
    setL2Key(null);
    setL3Key(null);
    setRecipeGroupKey(null);
  };

  const handleSelectL1 = (nextL1Key: string) => {
    if (scope === "RCP") {
      setScope("ALL");
    }
    setL1Key(nextL1Key);
    setL2Key(null);
    setL3Key(null);
    setRecipeGroupKey(null);
  };

  const handleSelectL2 = (nextL1Key: string, nextL2Key: string) => {
    if (scope === "RCP") {
      setScope("ALL");
    }
    setL1Key(nextL1Key);
    setL2Key(nextL2Key);
    setL3Key(null);
    setRecipeGroupKey(null);
  };

  const handleClearDirectory = () => {
    setScope("ALL");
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

  const updateAndPersistProject = useCallback(
    (updater: (prev: Project) => Project) => {
      projectModifiedRef.current = true;
      setStudioProject((prev) => {
        const next = ProjectSchema.parse(updater(prev));
        void projectStore.saveProject(next);
        return next;
      });
    },
    [projectStore],
  );

  const AGE_HEIGHT_MAP: Record<VrmBodyParams["ageStage"], number> = {
    child: 1.25,
    teen: 1.58,
    adult: 1.72,
    elder: 1.66,
  };

  const handleSaveCharacterPack = useCallback(
    (input: SaveCharacterPackInput) => {
      updateAndPersistProject((prev) => {
        const id = `char-${Date.now().toString(36)}-${prev.characters.length + 1}`;
        const pack: CharacterPack = {
          id,
          name: { zh: input.name, en: input.name },
          elements: input.elementIds,
          refs: input.refImageUri
            ? [
                {
                  id: `ref-${id}`,
                  kind: "image",
                  uri: input.refImageUri,
                  role: "front",
                },
              ]
            : [],
          vrmParams: {
            ageStage: input.ageStage,
            heightMeters: AGE_HEIGHT_MAP[input.ageStage],
          },
        };
        return {
          ...prev,
          characters: [...prev.characters, pack],
        };
      });
    },
    [updateAndPersistProject],
  );

  const handleSaveScenePack = useCallback(
    (input: SaveScenePackInput) => {
      updateAndPersistProject((prev) => {
        const id = `scene-${Date.now().toString(36)}-${prev.scenes.length + 1}`;
        const scene: SceneSpec = {
          id,
          name: { zh: input.name, en: input.name },
          elements: input.elementIds,
          ...(input.refImageUri
            ? {
                refs: [
                  {
                    id: `ref-${id}`,
                    kind: "image" as const,
                    uri: input.refImageUri,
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
    },
    [updateAndPersistProject],
  );

  const handleSaveStyleBible = useCallback(
    (elementIds: ElementId[]) => {
      updateAndPersistProject((prev) => ({
        ...prev,
        styleBibleIds: Array.from(new Set([...(prev.styleBibleIds ?? []), ...elementIds])),
      }));
    },
    [updateAndPersistProject],
  );

  const handleRemoveCharacterPack = useCallback(
    (id: string) => {
      updateAndPersistProject((prev) => ({
        ...prev,
        characters: prev.characters.filter((c) => c.id !== id),
      }));
    },
    [updateAndPersistProject],
  );

  const handleRemoveScenePack = useCallback(
    (id: string) => {
      updateAndPersistProject((prev) => ({
        ...prev,
        scenes: prev.scenes.filter((s) => s.id !== id),
      }));
    },
    [updateAndPersistProject],
  );

  const handleAssetAction = useCallback(
    (id: string, action: AssetActionKind, subjectId?: string) => {
      if (action !== "remove") {
        const candidateEl = registry.getElement(id);
        if (
          candidateEl &&
          resolveElementForbiddenReason(candidateEl, forbiddenIds, activeRecipes, locale)
        ) {
          return;
        }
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
        } else if (result.notice === "created_subject") {
          setCardinalityNotice(t("subjectCreatedToast", { target: targetLabel }));
        } else if (result.notice === "missing_subject_placeholder") {
          setCardinalityNotice(t("missingSubjectPlaceholderToast", { target: targetLabel }));
        } else if (result.notice === "cross_species_hint") {
          setCardinalityNotice(t("crossSpeciesHintToast", { target: targetLabel }));
        }
      return result.nextState;
      });
    },
    [activeRecipes, forbiddenIds, locale, registry, t],
  );

  const toggleElement = useCallback(
    (id: string) => {
      const desc = getElementAssetRole(id);
      const selectedInActive = isElementSelectedInActiveScope(selectionState, id);
      let action: AssetActionKind;
      if (selectedInActive) {
        action = "remove";
      } else if (desc.scope === "subject") {
        action = desc.isSubjectEntity ? "select" : "insert";
      } else {
        action = desc.role === "anchor" ? "select" : "insert";
      }
      handleAssetAction(id, action);
    },
    [handleAssetAction, selectionState],
  );

  const toggleRecipe = (id: string) => {
    setActiveRecipeIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const applyCatPreset = () => {
    setSelectionState(hydrateSelectionStateFromIds(CAT_SNOW_NIGHT_PRESET_ELEMENTS));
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

  const handleSendToNewShot = () => {
    const shouldReplaceUntouchedDemo =
      !projectModifiedRef.current &&
      initialView !== "studio" &&
      studioProject.id === "proj-cat-snow-night";
    projectModifiedRef.current = true;
    setHasEngagedStudio(true);
    const requestedDuration = specs.duration_and_fps?.duration_sec ?? 5;
    const hasRef =
      specs.input_mode === "i2v" ||
      specs.input_mode === "flf2v" ||
      specs.input_mode === "r2v";
    const clamped = clampClipDuration(requestedDuration, targetModel, {
      hasReferenceAssets: hasRef,
    });

    const validElements = selectedElementIds.filter((id): id is ElementId =>
      /^(D1|D2|D3|SND)\./.test(id),
    );
    const primaryRecipeId = activeRecipeIds.find((id): id is RecipeId =>
      id.startsWith("RCP."),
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
      specs: {
        ...(specs.input_mode !== undefined ? { input_mode: specs.input_mode } : {}),
        ...(specs.aspect_ratio !== undefined ? { aspect_ratio: specs.aspect_ratio } : {}),
        duration_and_fps: {
          ...specs.duration_and_fps,
          duration_sec: clamped.durationSec,
        },
        ...(specs.rights_and_compliance !== undefined
          ? { rights_and_compliance: specs.rights_and_compliance }
          : {}),
      },
      durationSec: clamped.durationSec,
      targetModel,
      keyframes: [],
    });

    if (shouldReplaceUntouchedDemo) {
      const firstShot = buildShot(1);
      const nextAspect =
        specs.aspect_ratio && specs.aspect_ratio !== "adaptive"
          ? specs.aspect_ratio
          : studioProject.timeline.aspectRatio;
      setStudioSelectedShotId(firstShot.id);
      setStudioResetNonce((n) => n + 1);
      setStudioProject((prev) => {
        const nextProj = alignProjectTimeline({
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
        void projectStore.saveProject(nextProj).catch(() => {});
        return nextProj;
      });
      switchRoute({ view: "studio", stageMode: "canvas2d" });
      return;
    }

    setStudioProject((prev) => {
      const existingIds = new Set(prev.shots.map((s) => s.id));
      let idx = prev.shots.length + 1;
      while (existingIds.has(`shot-${idx}`)) {
        idx += 1;
      }
      const newShot = buildShot(idx);
      setStudioSelectedShotId(newShot.id);
      const nextProj = alignProjectTimeline({
        ...prev,
        shots: [...prev.shots, newShot],
      });
      void projectStore.saveProject(nextProj).catch(() => {});
      return nextProj;
    });

    switchRoute({ view: "studio", stageMode: "canvas2d" });
  };

  const targetAppendShot =
    hasEngagedStudio || studioProject.id !== "proj-cat-snow-night"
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
    activeRecipeIds.some((id) => id.startsWith("RCP.")) ||
    freeText.trim().length > 0;

  const canAppendToCurrentShot = Boolean(targetAppendShot && hasAppendableAssets);

  const handleAppendToCurrentShot = () => {
    if (!targetAppendShot || !hasAppendableAssets) {
      return;
    }
    projectModifiedRef.current = true;
    setHasEngagedStudio(true);
    const validElements = selectedElementIds.filter((id): id is ElementId =>
      /^(D1|D2|D3|SND)\./.test(id),
    );
    const primaryRecipeId = activeRecipeIds.find((id): id is RecipeId =>
      id.startsWith("RCP."),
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

    setStudioProject((prev) => {
      const nextProj = alignProjectTimeline({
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
          const mergedGroups =
            appendedGroups.length > 0
              ? [...(shot.subjectGroups ?? []), ...appendedGroups]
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
          };
        }),
      });
      void projectStore.saveProject(nextProj).catch(() => {});
      return nextProj;
    });
    setStudioSelectedShotId(targetShotId);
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

  const topBar = (
    <div className="flex w-full items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        {viewMode === "library" && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => setLeftDrawerOpen((v) => !v)}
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
            onClick={handleStepBack}
            className="gap-1 text-xs"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t("stepBackBtn")}</span>
          </Button>
        )}

        <span className="shrink-0 text-sm font-bold tracking-tight text-[var(--zsx-text-primary)]">
          {t("brandTitle")}
        </span>
        <span className="text-xs text-[var(--zsx-text-muted)]" aria-hidden="true">
          /
        </span>

        {viewMode === "library" ? (
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="truncate text-xs font-semibold text-[var(--zsx-text-primary)]">
              {t("viewLibrary")}
            </h1>
            <Badge
              variant="muted"
              className="zsx-mono hidden rounded-full border border-[var(--zsx-border-subtle)] px-2 py-0.5 text-[11px] sm:inline-flex"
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
          </>
        )}

        <Button
          variant="outline"
          size="sm"
          onClick={() => setCommandOpen(true)}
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
              aria-pressed={!rightCollapsed}
              onClick={() => {
                const nextCollapsed = !rightCollapsed;
                setRightCollapsed(nextCollapsed);
                if (nextCollapsed) {
                  setRightDrawerOpen(false);
                }
              }}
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
              onClick={() => setRightDrawerOpen((v) => !v)}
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
        leftDrawerOpen={leftDrawerOpen}
        onLeftDrawerClose={() => setLeftDrawerOpen(false)}
        rightDrawerOpen={rightDrawerOpen}
        onRightDrawerClose={() => setRightDrawerOpen(false)}
        leftDrawerLabel={t("filtersToggle")}
        rightDrawerLabel={t("compilerToggle")}
        leftFilter={
          viewMode === "library" ? (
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
                specs={specs}
                onSpecsChange={setSpecs}
                lockedSlots={lockedSlots}
                selectedElementIds={selectedElementIds}
                selectionState={selectionState}
                onSelectActiveSubject={(subjectId) =>
                  setSelectionState((prev) => ({ ...prev, activeSubjectId: subjectId }))
                }
                onRemoveElement={(id, subjectId) => handleAssetAction(id, "remove", subjectId)}
                activeRecipes={activeRecipes}
                onRemoveRecipe={(id) =>
                  setActiveRecipeIds((prev) => prev.filter((item) => item !== id))
                }
                onInspectElement={handleInspectElementById}
                onInspectRecipe={handleInspectRecipeById}
                onFocusDimension={(dim) => handleSelectScope(dim)}
                freeText={freeText}
                onFreeTextChange={setFreeText}
                aiRefineSettings={userSettings.aiRefine}
                onOpenAiSettings={() =>
                  switchRoute({ view: "settings", stageMode: studioStageMode })
                }
                onClearAll={() => {
                  setSelectionState(EMPTY_ASSET_SELECTION_STATE);
                  setActiveRecipeIds([]);
                  setFreeText("");
                }}
                compileResult={compileResult}
                onResolveConflicts={handleResolveConflicts}
                showSemanticIds={userSettings.showSemanticIds}
              />
              <div className="flex flex-col gap-1.5 border-t border-[var(--zsx-border-subtle)] px-3 py-2.5">
                <Button
                  variant="secondary"
                  size="md"
                  data-testid="send-to-studio-btn"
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
              stageMode={studioStageMode}
              onStageModeChange={handleStudioStageModeChange}
              locale={locale}
              registry={registry}
              project={studioProject}
              onProjectChange={(next) => {
                projectModifiedRef.current = true;
                setHasEngagedStudio(true);
                setStudioProject(next);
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
              locale={locale}
              project={studioProject}
              registry={registry}
              modelVersions={userSettings.modelVersions}
              onBackToStudio={() => switchRoute({ view: "studio", stageMode: "canvas2d" })}
              onJumpToShot={(shotId, stageMode) => {
                setStudioSelectedShotId(shotId);
                switchRoute({ view: "studio", stageMode });
              }}
              onImportProject={async (imported) => {
                const validated = ProjectSchema.parse(imported);
                projectModifiedRef.current = true;
                setHasEngagedStudio(true);
                setStudioProject(validated);
                setStudioSelectedShotId(validated.shots[0]?.id ?? null);
                setStudioResetNonce((n) => n + 1);
                await projectStore.saveProject(validated);
              }}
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
              importNotice={importNotice}
              onDismissImportNotice={() => setImportNotice(null)}
              onTriggerImportFile={() => fileInputRef.current?.click()}
            />
          </Suspense>
        ) : (
          <div className="relative flex min-h-0 flex-1 flex-col">
            <div
              className={`flex min-h-0 flex-1 flex-col gap-3 p-4 ${
                rightCollapsed && (selectedElementIds.length > 0 || activeRecipes.length > 0)
                  ? "pb-24"
                  : ""
              }`}
            >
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
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setCardinalityNotice(null)}
                  aria-label={t("closeLabel")}
                  className="h-5 w-5"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </Button>
              </div>
            )}

            {bannerVisible && (
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-3.5 py-2.5">
                <div className="flex min-w-0 flex-1 items-center gap-2 text-xs">
                  <Sparkles className="h-4 w-4 shrink-0 text-[var(--zsx-accent)]" aria-hidden="true" />
                  <div className="min-w-0">
                    <span className="mr-2 font-semibold text-[var(--zsx-text-primary)]">
                      {t("bannerTitle")}
                    </span>
                    <span className="text-[var(--zsx-text-secondary)]">{t("bannerBody")}</span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Button variant="default" size="sm" onClick={applyCatPreset}>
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

            <ProjectBibleBar
              locale={locale}
              project={studioProject}
              registry={registry}
              selectedElementIds={selectedElementIds}
              onSaveCharacterPack={handleSaveCharacterPack}
              onSaveScenePack={handleSaveScenePack}
              onSaveStyleBible={handleSaveStyleBible}
              onRemoveCharacterPack={handleRemoveCharacterPack}
              onRemoveScenePack={handleRemoveScenePack}
            />

            <LibraryFilterHeader
              locale={locale}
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
              density={density}
              specs={specs}
              lockedSlots={lockedSlots}
              resultCount={
                scope === "RCP"
                  ? facets.filteredRecipes.length
                  : displayedElements.length
              }
              l1Tree={facets.l1Tree}
              l3Options={facets.l3Options}
              recipeGroups={facets.recipeGroups}
              tierCounts={facets.tierCounts}
              supportCounts={facets.supportCounts}
              onSearchTextChange={setSearchText}
              onSelectScope={handleSelectScope}
              onSelectL1={handleSelectL1}
              onSelectL2={handleSelectL2}
              onSelectL3={setL3Key}
              onTierFilterChange={setTierFilter}
              onSupportFilterChange={setSupportFilter}
              onImageApplicableOnlyChange={setImageApplicableOnly}
              onClearCustomCategory={() => setActiveCustomCategoryId(null)}
              onDensityChange={setDensity}
              onClearDirectory={handleClearDirectory}
              onClearAllFilters={handleClearAllFilters}
            />

            {scope === "RCP" ? (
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
                groupByL3={l2Key !== null && l3Key === null}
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

            {!rightDrawerOpen && (
              <SelectionDock
                locale={locale}
                registry={registry}
                selectedElementIds={selectedElementIds}
                activeRecipes={activeRecipes}
                compileResult={compileResult}
                alwaysVisible={rightCollapsed}
                onRemoveElement={(id) => handleAssetAction(id, "remove")}
                onRemoveRecipe={(id) =>
                  setActiveRecipeIds((prev) => prev.filter((item) => item !== id))
                }
                onInspectElement={handleInspectElementById}
                onInspectRecipe={handleInspectRecipeById}
                onClearAll={() => {
                  setSelectionState(EMPTY_ASSET_SELECTION_STATE);
                  setActiveRecipeIds([]);
                  setFreeText("");
                }}
                onOpenCompiler={() => {
                  setRightCollapsed(false);
                  if (typeof window !== "undefined" && window.innerWidth < 1280) {
                    setRightDrawerOpen(true);
                  }
                }}
              />
            )}
          </div>
        )}
      </AppShell>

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
