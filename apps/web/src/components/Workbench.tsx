import { createCompiler } from "@zsx/compiler";
import { createLexiconRegistry, type LexiconBundleInput } from "@zsx/lexicon";
import type {
  ElementDimension,
  ElementId,
  Project,
  RecipeId,
  Shot,
  Spec,
  TargetModelId,
  Tier,
} from "@zsx/spec";
import { clampClipDuration } from "@zsx/timeline";
import { AppShell, DimensionBadge, ThemeToggle } from "@zsx/ui";
import {
  Box,
  Check,
  Clapperboard,
  Columns2,
  Command,
  FileUp,
  FolderPlus,
  Languages,
  Layers,
  PanelLeft,
  PanelRight,
  Save,
  Send,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import {
  CAT_SNOW_NIGHT_PRESET_ELEMENTS,
  loadWebLexicon,
  STARTER_LEXICON_BUNDLE,
  validateAndParseLexiconBundle,
  type LexiconSourceKind,
} from "../data/starter-lexicon.js";
import { WEB_MESSAGES, type Locale } from "../i18n.js";
import {
  createDefaultStudioProject,
  createLocalProjectStore,
} from "../store/local-project-store.js";
import { AssetDetailDialog, type InspectableAsset } from "./AssetDetailDialog.js";
import { CommandDialog } from "./CommandDialog.js";
import { CompilerPanel } from "./CompilerPanel.js";
import { ElementGrid } from "./ElementGrid.js";
import { FilterSidebar } from "./FilterSidebar.js";
import { alignProjectTimeline, StudioView, type StudioStageMode } from "./StudioView.js";

export type WorkbenchViewMode = "library" | "studio";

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
  return route.stageMode === "stage3d" ? "/stage3d" : "/studio";
}

function readRouteFromLocation(): WorkbenchRouteState {
  if (typeof window === "undefined") {
    return { view: "library", stageMode: "canvas2d" };
  }
  const hash = window.location.hash;
  if (hash === "#/studio" || hash === "#/stage3d" || hash === "#/library") {
    const migratedPath =
      hash === "#/stage3d" ? "/stage3d" : hash === "#/studio" ? "/studio" : "/";
    try {
      window.history.replaceState(null, "", migratedPath);
    } catch {
      // Ignore history write restrictions
    }
  }
  const pathname = window.location.pathname;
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

/**
 * ZhongShengXiang Web v0.2 unified workbench shell supporting both
 * Lexicon Compiler (`library`) and Storyboard Studio (`studio`) views.
 */
export function Workbench({
  defaultLocale = "zh-CN",
  initialBundle,
  initialTargetModel = "kling",
  initialSelectedElementIds,
  initialRecipeIds,
  skipAutoFetch = false,
  initialView,
  initialStageMode,
}: WorkbenchProps) {
  const [locale, setLocale] = useState<Locale>(defaultLocale);
  const [viewMode, setViewMode] = useState<WorkbenchViewMode>(
    () => initialView ?? readRouteFromLocation().view,
  );
  const [studioStageMode, setStudioStageMode] = useState<StudioStageMode>(
    () => initialStageMode ?? readRouteFromLocation().stageMode,
  );
  const [studioResetNonce, setStudioResetNonce] = useState(0);
  const [isSavingStudio, setIsSavingStudio] = useState(false);
  const [studioSaveToast, setStudioSaveToast] = useState<string | null>(null);
  const [colorMode, setColorMode] = useState<"light" | "dark">(() =>
    readEffectiveColorMode(),
  );

  const [bundle, setBundle] = useState<LexiconBundleInput>(
    initialBundle ?? STARTER_LEXICON_BUNDLE,
  );
  const [lexiconSource, setLexiconSource] = useState<LexiconSourceKind>("starter");
  const [importNotice, setImportNotice] = useState<string | null>(null);

  const [searchText, setSearchText] = useState("");
  const [dimensionFilter, setDimensionFilter] = useState<ElementDimension | "ALL">("ALL");
  const [tierFilter, setTierFilter] = useState<Tier | "ALL">("ALL");
  const [specs, setSpecs] = useState<Spec>(DEFAULT_SPECS);

  const [targetModel, setTargetModel] = useState<TargetModelId>(initialTargetModel);
  const [selectedElementIds, setSelectedElementIds] = useState<string[]>(() =>
    initialSelectedElementIds ? [...initialSelectedElementIds] : [],
  );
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

  const [bannerVisible, setBannerVisible] = useState(true);
  const [commandOpen, setCommandOpen] = useState(false);
  const [inspectTarget, setInspectTarget] = useState<InspectableAsset | null>(null);
  const [leftDrawerOpen, setLeftDrawerOpen] = useState(false);
  const [rightDrawerOpen, setRightDrawerOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const messages = WEB_MESSAGES[locale];

  // Hydrate saved default project if present and user hasn't modified studio yet
  useEffect(() => {
    if (skipAutoFetch) {
      return;
    }
    let active = true;
    void projectStore.getProject("proj-cat-snow-night").then((saved) => {
      if (active && saved && !projectModifiedRef.current) {
        setStudioProject(saved);
        setStudioSelectedShotId(saved.shots[0]?.id ?? null);
      }
    });
    return () => {
      active = false;
    };
  }, [projectStore, skipAutoFetch]);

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
    setViewMode(next.view);
    setStudioStageMode(next.stageMode);
    writePathForRoute(next);
  };

  const handleStudioStageModeChange = (nextMode: StudioStageMode) => {
    setStudioStageMode(nextMode);
    writePathForRoute({ view: "studio", stageMode: nextMode });
  };

  const handleSaveStudioProject = async () => {
    setIsSavingStudio(true);
    try {
      await projectStore.saveProject(studioProject);
      setStudioSaveToast(messages.studioSavedToast);
    } finally {
      setIsSavingStudio(false);
    }
  };

  const handleNewStudioProject = () => {
    projectModifiedRef.current = true;
    const fresh = createDefaultStudioProject();
    setStudioProject(fresh);
    setStudioSelectedShotId(fresh.shots[0]?.id ?? null);
    setStudioResetNonce((n) => n + 1);
  };

  const registry = useMemo(() => createLexiconRegistry(bundle), [bundle]);
  const compiler = useMemo(() => createCompiler(registry), [registry]);

  const filteredElements = useMemo(() => {
    const query: Parameters<typeof registry.searchElements>[0] = {
      ...(searchText.trim() ? { text: searchText } : {}),
      ...(dimensionFilter !== "ALL" ? { dimension: dimensionFilter } : {}),
      ...(tierFilter !== "ALL" ? { tier: tierFilter } : {}),
    };
    return registry.searchElements(query);
  }, [dimensionFilter, registry, searchText, tierFilter]);

  const activeRecipes = useMemo(
    () =>
      activeRecipeIds
        .map((id) => registry.getRecipe(id))
        .filter((r): r is NonNullable<typeof r> => Boolean(r)),
    [activeRecipeIds, registry],
  );

  // Authoritative compilation solely through @zsx/compiler
  const compileResult = useMemo(
    () =>
      compiler.compile({
        elementIds: selectedElementIds,
        recipeIds: activeRecipeIds,
        specs,
        targetModel,
        language: locale === "zh-CN" ? "zh" : "en",
      }),
    [activeRecipeIds, compiler, locale, selectedElementIds, specs, targetModel],
  );

  const lockedSlots = compileResult.lockedSlots ?? {};
  const forbiddenIds = compileResult.forbiddenIds ?? [];
  const recipes = useMemo(() => registry.listRecipes(), [registry]);
  const quickRecipes = useMemo(() => {
    const activeSet = new Set(activeRecipeIds);
    const head = recipes.slice(0, 8);
    const headIds = new Set(head.map((r) => r.id));
    const extras = recipes.filter((r) => activeSet.has(r.id) && !headIds.has(r.id));
    return [...extras, ...head];
  }, [activeRecipeIds, recipes]);

  const toggleElement = (id: string) => {
    setSelectedElementIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const toggleRecipe = (id: string) => {
    setActiveRecipeIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const applyCatPreset = () => {
    setSelectedElementIds([...CAT_SNOW_NIGHT_PRESET_ELEMENTS]);
    setActiveRecipeIds([]);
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
      setSelectedElementIds((prev) => prev.filter((id) => !conflictSet.has(id)));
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
    projectModifiedRef.current = true;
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

    setStudioProject((prev) => {
      const existingIds = new Set(prev.shots.map((s) => s.id));
      let idx = prev.shots.length + 1;
      while (existingIds.has(`shot-${idx}`)) {
        idx += 1;
      }
      const newShotId = `shot-${idx}`;
      const newShot: Shot = {
        id: newShotId,
        name: {
          zh: `镜 ${idx}：编译台导入`,
          en: `Shot ${idx}: From Workbench`,
        },
        elements: validElements,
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
      };
      setStudioSelectedShotId(newShotId);
      return alignProjectTimeline({
        ...prev,
        shots: [...prev.shots, newShot],
      });
    });

    switchRoute({ view: "studio", stageMode: "canvas2d" });
  };

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }
    try {
      const text = await file.text();
      const raw: unknown = JSON.parse(text);
      const parsed = validateAndParseLexiconBundle(raw);
      if (!parsed.ok) {
        setImportNotice(messages.importFailed(parsed.error));
        return;
      }
      setBundle(parsed.bundle);
      setLexiconSource("imported");
      setImportNotice(messages.importSuccess(parsed.bundle.elements.length));
    } catch (err) {
      setImportNotice(
        messages.importFailed(err instanceof Error ? err.message : "Invalid JSON"),
      );
    }
  };

  const sourceBadgeLabel =
    lexiconSource === "local"
      ? messages.lexiconLocalBadge
      : lexiconSource === "imported"
        ? messages.lexiconImportedBadge
        : messages.lexiconStarterBadge;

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

  const railItemClass = (active: boolean) =>
    `flex w-full flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 text-[10px] font-medium transition-colors ${
      active
        ? "bg-[var(--zsx-accent-soft)] text-[var(--zsx-accent)]"
        : "text-[var(--zsx-text-secondary)] hover:bg-[var(--zsx-bg-muted)] hover:text-[var(--zsx-text-primary)]"
    }`;

  const activityRail = (
    <>
      <div className="flex w-full flex-col items-center gap-1.5 px-1.5">
        <button
          type="button"
          data-testid="view-tab-library"
          aria-pressed={isLibraryRoute}
          aria-current={isLibraryRoute ? "page" : undefined}
          title={messages.viewLibrary}
          onClick={() => switchRoute({ view: "library", stageMode: "canvas2d" })}
          className={railItemClass(isLibraryRoute)}
        >
          <Layers className="h-4 w-4" aria-hidden="true" />
          <span className="truncate">{messages.railLibrary}</span>
        </button>

        <button
          type="button"
          data-testid="view-tab-studio"
          aria-pressed={isStudio2DRoute}
          aria-current={isStudio2DRoute ? "page" : undefined}
          title={messages.viewStudio}
          onClick={() => switchRoute({ view: "studio", stageMode: "canvas2d" })}
          className={railItemClass(isStudio2DRoute)}
        >
          <Clapperboard className="h-4 w-4" aria-hidden="true" />
          <span className="truncate">{messages.railStudio}</span>
        </button>

        <button
          type="button"
          data-testid="view-tab-stage3d"
          aria-pressed={isStage3DRoute}
          aria-current={isStage3DRoute ? "page" : undefined}
          title={messages.studioStageMode3D}
          onClick={() => switchRoute({ view: "studio", stageMode: "stage3d" })}
          className={railItemClass(isStage3DRoute)}
        >
          <Box className="h-4 w-4" aria-hidden="true" />
          <span className="truncate">{messages.railStage3D}</span>
        </button>
      </div>

      <div className="flex w-full flex-col items-center gap-1.5 border-t border-[var(--zsx-border-subtle)] px-1.5 pt-2">
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => void handleImportFile(e)}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          aria-label={messages.importLexicon}
          title={`${messages.importLexicon} (${sourceBadgeLabel} · ${bundle.elements.length})`}
          className="flex w-full flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 text-[10px] font-medium text-[var(--zsx-text-secondary)] transition-colors hover:bg-[var(--zsx-bg-muted)] hover:text-[var(--zsx-text-primary)]"
        >
          <FileUp className="h-4 w-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => setLocale((l) => (l === "zh-CN" ? "en-US" : "zh-CN"))}
          aria-label="Toggle language"
          title="Toggle language"
          className="flex w-full flex-col items-center gap-0.5 rounded-lg px-1 py-1 text-[10px] font-medium text-[var(--zsx-text-secondary)] transition-colors hover:bg-[var(--zsx-bg-muted)] hover:text-[var(--zsx-text-primary)]"
        >
          <Languages className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="zsx-mono text-[9px]">{locale === "zh-CN" ? "中" : "EN"}</span>
        </button>

        <ThemeToggle locale={locale} className="px-2 py-1.5" />
      </div>
    </>
  );

  const topBar = (
    <div className="flex w-full items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        {viewMode === "library" && (
          <button
            type="button"
            onClick={() => setLeftDrawerOpen((v) => !v)}
            aria-label={messages.filtersToggle}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-2 py-1 text-xs text-[var(--zsx-text-primary)] xl:hidden"
          >
            <PanelLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">{messages.filtersToggle}</span>
          </button>
        )}

        <span className="shrink-0 text-sm font-bold tracking-tight text-[var(--zsx-text-primary)]">
          {messages.brandTitle}
        </span>
        <span className="text-xs text-[var(--zsx-text-muted)]" aria-hidden="true">
          /
        </span>

        {viewMode === "library" ? (
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="truncate text-xs font-semibold text-[var(--zsx-text-primary)]">
              {messages.viewLibrary}
            </h1>
            <span className="zsx-mono hidden rounded-full border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-muted)] px-2 py-0.5 text-[11px] text-[var(--zsx-text-secondary)] sm:inline-flex">
              {sourceBadgeLabel} · {bundle.elements.length}
            </span>
          </div>
        ) : (
          <div className="flex min-w-0 items-center gap-2">
            <h1
              data-testid="studio-project-title"
              className="truncate text-xs font-semibold text-[var(--zsx-text-primary)]"
            >
              {studioProjectTitle}
            </h1>
            <span className="zsx-mono hidden rounded-full border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-muted)] px-2 py-0.5 text-[11px] text-[var(--zsx-text-secondary)] sm:inline-flex">
              {messages.studioShotsSummary(studioProject.shots.length, studioTotalDurationSec)}
            </span>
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

            <button
              type="button"
              data-testid="studio-mode-split"
              aria-pressed={studioStageMode === "split"}
              onClick={() =>
                handleStudioStageModeChange(
                  studioStageMode === "split" ? "canvas2d" : "split",
                )
              }
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition-colors ${
                studioStageMode === "split"
                  ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] text-[var(--zsx-text-primary)]"
                  : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] text-[var(--zsx-text-secondary)] hover:border-[var(--zsx-border-strong)] hover:text-[var(--zsx-text-primary)]"
              }`}
            >
              <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">{messages.studioStageModeSplit}</span>
            </button>

            <button
              type="button"
              data-testid="studio-new-project-btn"
              onClick={handleNewStudioProject}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-2 py-1 text-xs font-medium text-[var(--zsx-text-primary)] transition-colors hover:border-[var(--zsx-border-strong)] hover:bg-[var(--zsx-bg-muted)]"
            >
              <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden md:inline">{messages.studioNewDefaultProject}</span>
            </button>

            <button
              type="button"
              data-testid="studio-save-project-btn"
              disabled={isSavingStudio}
              onClick={() => void handleSaveStudioProject()}
              className="inline-flex items-center gap-1 rounded-md bg-[var(--zsx-accent)] px-2.5 py-1 text-xs font-semibold text-[var(--zsx-accent-fg)] transition-colors hover:bg-[var(--zsx-accent-hover)] disabled:opacity-60"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isSavingStudio ? messages.studioSaving : messages.studioSaveProject}</span>
            </button>
          </>
        )}

        <button
          type="button"
          onClick={() => setCommandOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-2.5 py-1 text-xs font-medium text-[var(--zsx-text-primary)] hover:border-[var(--zsx-border-strong)]"
        >
          <Command className="h-3.5 w-3.5 text-[var(--zsx-text-secondary)]" aria-hidden="true" />
          <span className="hidden md:inline">{messages.commandButton}</span>
          <kbd className="zsx-mono rounded bg-[var(--zsx-bg-muted)] px-1 text-[10px] text-[var(--zsx-text-secondary)]">
            ⌘K
          </kbd>
        </button>

        {viewMode === "library" && (
          <button
            type="button"
            onClick={() => setRightDrawerOpen((v) => !v)}
            aria-label={messages.compilerToggle}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] px-2 py-1 text-xs font-medium text-[var(--zsx-text-primary)] xl:hidden"
          >
            <PanelRight className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">{messages.compilerToggle}</span>
          </button>
        )}
      </div>
    </div>
  );

  return (
    <>
      <AppShell
        fullHeight={viewMode === "studio"}
        topBar={topBar}
        activityRail={activityRail}
        leftDrawerOpen={leftDrawerOpen}
        onLeftDrawerClose={() => setLeftDrawerOpen(false)}
        rightDrawerOpen={rightDrawerOpen}
        onRightDrawerClose={() => setRightDrawerOpen(false)}
        leftDrawerLabel={messages.filtersToggle}
        rightDrawerLabel={messages.compilerToggle}
        leftFilter={
          viewMode === "library" ? (
            <FilterSidebar
              locale={locale}
              messages={messages}
              searchText={searchText}
              onSearchTextChange={setSearchText}
              dimensionFilter={dimensionFilter}
              onDimensionFilterChange={setDimensionFilter}
              tierFilter={tierFilter}
              onTierFilterChange={setTierFilter}
              specs={specs}
              onSpecsChange={setSpecs}
              lockedSlots={lockedSlots}
            />
          ) : undefined
        }
        rightInspector={
          viewMode === "library" ? (
            <div className="flex flex-col">
              <CompilerPanel
                locale={locale}
                messages={messages}
                registry={registry}
                targetModel={targetModel}
                onTargetModelChange={setTargetModel}
                selectedElementIds={selectedElementIds}
                onRemoveElement={(id) =>
                  setSelectedElementIds((prev) => prev.filter((item) => item !== id))
                }
                activeRecipes={activeRecipes}
                onRemoveRecipe={(id) =>
                  setActiveRecipeIds((prev) => prev.filter((item) => item !== id))
                }
                onClearAll={() => {
                  setSelectedElementIds([]);
                  setActiveRecipeIds([]);
                }}
                compileResult={compileResult}
                onResolveConflicts={handleResolveConflicts}
              />
              <div className="border-t border-[var(--zsx-border-subtle)] px-3 py-2.5">
                <button
                  type="button"
                  data-testid="send-to-studio-btn"
                  onClick={handleSendToNewShot}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] px-3 py-2 text-xs font-semibold text-[var(--zsx-text-primary)] transition-colors hover:bg-[var(--zsx-accent)] hover:text-[var(--zsx-accent-fg)]"
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{messages.sendToNewShot}</span>
                </button>
              </div>
            </div>
          ) : undefined
        }
      >
        {viewMode === "studio" ? (
          <StudioView
            key={studioResetNonce}
            hideToolbar
            stageMode={studioStageMode}
            onStageModeChange={handleStudioStageModeChange}
            locale={locale}
            messages={messages}
            registry={registry}
            project={studioProject}
            onProjectChange={(next) => {
              projectModifiedRef.current = true;
              setStudioProject(next);
            }}
            selectedShotId={studioSelectedShotId}
            onSelectShot={setStudioSelectedShotId}
            projectStore={projectStore}
            colorMode={colorMode}
          />
        ) : (
          <div className="flex flex-col gap-4 p-4">
            {importNotice && (
              <div
                role="status"
                className="flex items-center justify-between gap-2 rounded-lg border border-[var(--zsx-border-strong)] bg-[var(--zsx-bg-elevated)] px-3 py-2 text-xs text-[var(--zsx-text-primary)]"
              >
                <span>{importNotice}</span>
                <button
                  type="button"
                  onClick={() => setImportNotice(null)}
                  aria-label={messages.closeLabel}
                  className="rounded p-0.5 text-[var(--zsx-text-secondary)] hover:text-[var(--zsx-text-primary)]"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            )}

            {bannerVisible && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-3.5 py-2.5">
                <div className="flex min-w-0 flex-1 items-center gap-2 text-xs">
                  <Sparkles className="h-4 w-4 shrink-0 text-[var(--zsx-accent)]" aria-hidden="true" />
                  <div className="min-w-0">
                    <span className="mr-2 font-semibold text-[var(--zsx-text-primary)]">
                      {messages.bannerTitle}
                    </span>
                    <span className="text-[var(--zsx-text-secondary)]">{messages.bannerBody}</span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={applyCatPreset}
                    className="rounded-md bg-[var(--zsx-accent)] px-2.5 py-1 text-xs font-medium text-[var(--zsx-accent-fg)] hover:bg-[var(--zsx-accent-hover)]"
                  >
                    {messages.bannerPresetBtn}
                  </button>
                  <button
                    type="button"
                    onClick={() => setBannerVisible(false)}
                    aria-label={messages.bannerDismiss}
                    className="rounded p-1 text-[var(--zsx-text-secondary)] hover:bg-[var(--zsx-bg-muted)] hover:text-[var(--zsx-text-primary)]"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}

            {/* Quick Recipe Capsules (bounded to 8 + active; rest searchable via Cmd+K) */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-xs font-medium text-[var(--zsx-text-secondary)]">
                {messages.quickRecipesLabel}:
              </span>
              {quickRecipes.map((recipe) => {
                const active = activeRecipeIds.includes(recipe.id);
                return (
                  <div key={recipe.id} className="inline-flex items-center">
                    <button
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleRecipe(recipe.id)}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                        active
                          ? "border-[var(--zsx-dim-rcp)] bg-[var(--zsx-accent-soft)] text-[var(--zsx-text-primary)]"
                          : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] text-[var(--zsx-text-secondary)] hover:border-[var(--zsx-border-strong)] hover:text-[var(--zsx-text-primary)]"
                      }`}
                    >
                      <DimensionBadge dimension="RCP" />
                      <span>{locale === "en-US" ? recipe.name.en : recipe.name.zh}</span>
                    </button>
                  </div>
                );
              })}
              {recipes.length > quickRecipes.length && (
                <button
                  type="button"
                  onClick={() => setCommandOpen(true)}
                  className="zsx-mono rounded-full border border-dashed border-[var(--zsx-border-subtle)] px-2 py-0.5 text-[11px] text-[var(--zsx-text-muted)] hover:border-[var(--zsx-border-strong)] hover:text-[var(--zsx-text-primary)]"
                >
                  +{recipes.length - quickRecipes.length} (⌘K)
                </button>
              )}
            </div>

            <ElementGrid
              locale={locale}
              messages={messages}
              elements={filteredElements}
              selectedElementIds={selectedElementIds}
              targetModel={targetModel}
              forbiddenIds={forbiddenIds}
              lockedSlots={lockedSlots}
              activeRecipes={activeRecipes}
              onToggleElement={toggleElement}
              onInspectElement={(id) => {
                const found = registry.getElement(id);
                if (found) {
                  setInspectTarget({ kind: "element", asset: found });
                }
              }}
              onResetFilters={() => {
                setSearchText("");
                setDimensionFilter("ALL");
                setTierFilter("ALL");
              }}
            />
          </div>
        )}
      </AppShell>

      <AssetDetailDialog
        open={inspectTarget !== null}
        target={inspectTarget}
        locale={locale}
        messages={messages}
        selectedModel={targetModel}
        onClose={() => setInspectTarget(null)}
      />

      <CommandDialog
        open={commandOpen}
        locale={locale}
        messages={messages}
        registry={registry}
        onClose={() => setCommandOpen(false)}
        onSelectElement={toggleElement}
        onSelectRecipe={toggleRecipe}
        onSelectModel={setTargetModel}
      />
    </>
  );
}

/**
 * Root Web Application entry component.
 */
export function App() {
  return <Workbench />;
}
