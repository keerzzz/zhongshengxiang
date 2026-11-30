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
  Clapperboard,
  Command,
  FileUp,
  Languages,
  Layers,
  PanelLeft,
  PanelRight,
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
import { alignProjectTimeline, StudioView } from "./StudioView.js";

export type WorkbenchViewMode = "library" | "studio";

export interface WorkbenchProps {
  readonly defaultLocale?: Locale | undefined;
  readonly initialBundle?: LexiconBundleInput | undefined;
  readonly initialTargetModel?: TargetModelId | undefined;
  readonly initialSelectedElementIds?: readonly string[] | undefined;
  readonly initialRecipeIds?: readonly string[] | undefined;
  readonly skipAutoFetch?: boolean | undefined;
  readonly initialView?: WorkbenchViewMode | undefined;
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

function readViewFromHash(): WorkbenchViewMode {
  if (typeof window === "undefined") {
    return "library";
  }
  return window.location.hash === "#/studio" ? "studio" : "library";
}

function writeHashForView(view: WorkbenchViewMode): void {
  if (typeof window === "undefined") {
    return;
  }
  const targetHash = view === "studio" ? "#/studio" : "#/library";
  if (window.location.hash !== targetHash) {
    try {
      window.location.hash = targetHash;
    } catch {
      // Ignore hash write restrictions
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
}: WorkbenchProps) {
  const [locale, setLocale] = useState<Locale>(defaultLocale);
  const [viewMode, setViewMode] = useState<WorkbenchViewMode>(
    () => initialView ?? readViewFromHash(),
  );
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

  // Bidirectional sync with window.location.hash
  useEffect(() => {
    if (initialView === undefined) {
      writeHashForView(viewMode);
    }
  }, [initialView, viewMode]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const handleHashChange = () => {
      setViewMode(readViewFromHash());
    };
    window.addEventListener("hashchange", handleHashChange);
    return () => window.removeEventListener("hashchange", handleHashChange);
  }, []);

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

  const switchView = (next: WorkbenchViewMode) => {
    setViewMode(next);
    writeHashForView(next);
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

    switchView("studio");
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

  const topBar = (
    <div className="flex w-full items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2.5">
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

        <div className="flex min-w-0 items-baseline gap-2">
          <span className="truncate text-sm font-bold tracking-tight text-[var(--zsx-text-primary)]">
            {messages.brandTitle}
          </span>
          <span className="hidden truncate text-xs text-[var(--zsx-text-secondary)] md:inline">
            {messages.brandSub}
          </span>
        </div>

        {/* Two-View Switcher Capsule: 词库编译台 <-> 分镜工作室 */}
        <nav
          aria-label="Workspace view"
          className="inline-flex items-center rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-muted)] p-0.5"
        >
          <button
            type="button"
            data-testid="view-tab-library"
            aria-pressed={viewMode === "library"}
            onClick={() => switchView("library")}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
              viewMode === "library"
                ? "bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-primary)] shadow-xs"
                : "text-[var(--zsx-text-secondary)] hover:text-[var(--zsx-text-primary)]"
            }`}
          >
            <Layers className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{messages.viewLibrary}</span>
          </button>
          <button
            type="button"
            data-testid="view-tab-studio"
            aria-pressed={viewMode === "studio"}
            onClick={() => switchView("studio")}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
              viewMode === "studio"
                ? "bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-primary)] shadow-xs"
                : "text-[var(--zsx-text-secondary)] hover:text-[var(--zsx-text-primary)]"
            }`}
          >
            <Clapperboard className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{messages.viewStudio}</span>
          </button>
        </nav>

        <span className="zsx-mono hidden rounded-full border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-muted)] px-2 py-0.5 text-[11px] text-[var(--zsx-text-secondary)] lg:inline-flex">
          {sourceBadgeLabel} · {bundle.elements.length}
        </span>
      </div>

      <div className="flex items-center gap-1.5">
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
          className="hidden items-center gap-1 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-2 py-1 text-xs font-medium text-[var(--zsx-text-secondary)] hover:border-[var(--zsx-border-strong)] hover:text-[var(--zsx-text-primary)] sm:inline-flex"
        >
          <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{messages.importLexicon}</span>
        </button>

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

        <button
          type="button"
          onClick={() => setLocale((l) => (l === "zh-CN" ? "en-US" : "zh-CN"))}
          aria-label="Toggle language"
          className="inline-flex items-center gap-1 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-2 py-1 text-xs font-medium text-[var(--zsx-text-primary)] hover:border-[var(--zsx-border-strong)]"
        >
          <Languages className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="zsx-mono">{locale === "zh-CN" ? "中/EN" : "EN/中"}</span>
        </button>

        <ThemeToggle locale={locale} />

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
      {viewMode === "studio" ? (
        <div className="flex h-dvh w-full flex-col overflow-hidden bg-[var(--zsx-bg-canvas)] text-[var(--zsx-text-primary)]">
          <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center border-b border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-3">
            {topBar}
          </header>
          <div className="min-h-0 flex-1">
            <StudioView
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
          </div>
        </div>
      ) : (
        <AppShell
          topBar={topBar}
          leftDrawerOpen={leftDrawerOpen}
          onLeftDrawerClose={() => setLeftDrawerOpen(false)}
          rightDrawerOpen={rightDrawerOpen}
          onRightDrawerClose={() => setRightDrawerOpen(false)}
          leftDrawerLabel={messages.filtersToggle}
          rightDrawerLabel={messages.compilerToggle}
          leftFilter={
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
          }
          rightInspector={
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
          }
        >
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
        </AppShell>
      )}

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
