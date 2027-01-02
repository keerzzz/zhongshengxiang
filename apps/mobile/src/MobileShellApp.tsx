import { createCompiler, getModelAdapter, type CompileResult, type TargetModelId } from "@zsx/compiler";
import type { LexiconRegistry } from "@zsx/lexicon";
import type { Element, Project, Recipe } from "@zsx/spec";
import { findActiveClipAtTime, getTotalDurationSec, TimelinePlayer } from "@zsx/timeline";
import { Badge, Button, ThemeToggle } from "@zsx/ui";
import {
  AlertTriangle,
  BookOpen,
  Check,
  Copy,
  Film,
  ImagePlus,
  Languages,
  Layers,
  Pause,
  Play,
  ShieldAlert,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import {
  buildMobileTimelineClips,
  canCopyMobileCompiledResult,
  createDefaultMobileShareBridge,
  inspectMobileShotMedia,
  isDecodableEmbeddedImageUri,
  MOBILE_READONLY_CAPABILITY_SCOPE,
  parseMobileReadonlyProject,
  type MobileLocale,
  type MobileShareBridge,
  type MobileTabId,
} from "./contract.js";
import { mobileI18n } from "./i18n.js";

export interface MobileShellAppProps {
  readonly registry: LexiconRegistry;
  readonly initialProject?: Project | undefined;
  readonly initialTab?: MobileTabId | undefined;
  readonly initialLocale?: MobileLocale | undefined;
  readonly shareBridge?: MobileShareBridge | undefined;
}

const MOBILE_MODELS: readonly { readonly id: TargetModelId; readonly label: string }[] = [
  { id: "kling", label: "Kling 4.0" },
  { id: "seedance", label: "Seedance 2.5" },
  { id: "veo", label: "Veo 3.1" },
  { id: "runway", label: "Runway Gen-4.5" },
  { id: "midjourney", label: "Midjourney v7" },
];

const DIMENSIONS: readonly ("ALL" | "D1" | "D2" | "D3" | "SND")[] = ["ALL", "D1", "D2", "D3", "SND"];
const PLAYBACK_TICK_MS = 50;

interface LocalAlbumPreview {
  readonly localUri: string;
  readonly label: string;
}

function resolveLabel(
  name: string | { readonly zh: string; readonly en: string } | undefined,
  fallback: string,
  en: boolean,
): string {
  if (!name) return fallback;
  if (typeof name === "string") return name;
  return en ? name.en || name.zh : name.zh || name.en;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Failed to read image data URL"));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error("File read failed"));
    reader.readAsDataURL(file);
  });
}

export function MobileShellApp({
  registry,
  initialProject,
  initialTab = "lexicon",
  initialLocale = "zh-CN",
  shareBridge,
}: MobileShellAppProps) {
  const hasCustomShareBridge = shareBridge !== undefined;
  const bridge = useMemo(() => shareBridge ?? createDefaultMobileShareBridge(), [shareBridge]);
  const compiler = useMemo(() => createCompiler(registry), [registry]);

  const [activeTab, setActiveTab] = useState<MobileTabId>(initialTab);
  const [locale, setLocale] = useState<MobileLocale>(initialLocale);
  const [searchQuery, setSearchQuery] = useState("");
  const [dimension, setDimension] = useState<"ALL" | "D1" | "D2" | "D3" | "SND">("ALL");
  const [selectedIds, setSelectedIds] = useState<string[]>([
    "D1.ROLE.HUMAN.AGE.young_adult",
    "D1.ACT.EXPR.BASIC.JOY.smile_soft",
  ]);
  const [activeRecipeId, setActiveRecipeId] = useState<string | null>(null);
  const [targetModel, setTargetModel] = useState<TargetModelId>("kling");
  const [sheetElement, setSheetElement] = useState<Element | null>(null);
  const [project, setProject] = useState<Project | null>(initialProject ?? null);
  const [notice, setNotice] = useState<{
    kind: "ok" | "err";
    key: "copied" | "copyFailed" | "blocked" | "loaded" | "invalidProject";
    values?: Record<string, string | number>;
  } | null>(null);
  const [albumNote, setAlbumNote] = useState<"albumReady" | "albumCancelled" | "albumFailed" | "albumInvalid" | null>(null);
  const [albumPreview, setAlbumPreview] = useState<LocalAlbumPreview | null>(null);
  const [failedUris, setFailedUris] = useState<ReadonlySet<string>>(() => new Set());
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const albumFileInputRef = useRef<HTMLInputElement | null>(null);
  const isEn = locale === "en-US";
  const t = useMemo(() => mobileI18n.getFixedT(locale), [locale]);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = t("title");
  }, [locale, t]);

  useEffect(() => {
    const input = albumFileInputRef.current;
    const cancelled = () => setAlbumNote("albumCancelled");
    input?.addEventListener("cancel", cancelled);
    return () => input?.removeEventListener("cancel", cancelled);
  }, []);

  const elements = useMemo(
    () =>
      registry.searchElements({
        ...(searchQuery.trim() ? { text: searchQuery.trim() } : {}),
        ...(dimension !== "ALL" ? { dimension } : {}),
      }),
    [dimension, registry, searchQuery],
  );

  const recipes: readonly Recipe[] = useMemo(() => registry.listRecipes(), [registry]);

  const compiled: CompileResult = useMemo(
    () =>
      compiler.compile({
        elementIds: selectedIds,
        ...(activeRecipeId ? { recipeIds: [activeRecipeId] } : {}),
        specs: {
          id: "SPC.MOBILE.COMPILE",
          layer: "spec",
          dimension: "D4",
          prompt_injection_allowed: false,
          input_mode: getModelAdapter(targetModel).modality === "image" ? "t2i" : "t2v",
          aspect_ratio: "9:16",
          duration_and_fps: { duration_sec: 5 },
        },
        targetModel,
        language: isEn ? "en" : "zh",
      }),
    [activeRecipeId, compiler, isEn, selectedIds, targetModel],
  );

  const copyGate = useMemo(() => canCopyMobileCompiledResult(compiled), [compiled]);

  // F4 fix: Build clips strictly from project.timeline.clips (sorted by startSec & clip.durationSec),
  // falling back to project.shots only when timeline.clips is empty.
  const timelineClips = useMemo(
    () => buildMobileTimelineClips(project, locale),
    [locale, project],
  );

  const totalDurationSec = useMemo(() => getTotalDurationSec(timelineClips), [timelineClips]);
  const activeClipInfo = useMemo(
    () => findActiveClipAtTime(timelineClips, currentTimeSec),
    [currentTimeSec, timelineClips],
  );
  const activePreviewShot = useMemo(() => {
    if (!project) return undefined;
    const activeShotId = activeClipInfo?.clip.shotId ?? timelineClips[0]?.shotId;
    if (activeShotId) {
      return project.shots.find((s) => s.id === activeShotId);
    }
    return project.shots[0];
  }, [activeClipInfo, project, timelineClips]);

  useEffect(() => {
    if (!isPlaying) return;
    let previous = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      const elapsed = (now - previous) / 1000;
      previous = now;
      setCurrentTimeSec((time) => Math.min(time + elapsed, totalDurationSec));
    }, PLAYBACK_TICK_MS);
    const pauseWhenHidden = () => {
      if (document.hidden) setIsPlaying(false);
    };
    document.addEventListener("visibilitychange", pauseWhenHidden);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", pauseWhenHidden);
    };
  }, [isPlaying, totalDurationSec]);

  useEffect(() => {
    if (currentTimeSec >= totalDurationSec) setIsPlaying(false);
  }, [currentTimeSec, totalDurationSec]);

  const handleTogglePlay = () => {
    if (totalDurationSec <= 0) return;
    if (!isPlaying && currentTimeSec >= totalDurationSec) setCurrentTimeSec(0);
    setIsPlaying(!isPlaying);
  };

  const markImageBroken = useCallback((uri: string) => {
    setFailedUris((prev) => prev.has(uri) ? prev : new Set(prev).add(uri));
  }, []);

  const toggleElementId = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const handleCopyPrompt = async () => {
    if (!copyGate.allowed) {
      setNotice({ kind: "err", key: "blocked" });
      return;
    }
    setNotice(null);
    try {
      await bridge.copyPromptToClipboard(compiled.prompt, compiled.model);
      setNotice({ kind: "ok", key: "copied", values: { model: compiled.model } });
    } catch {
      setNotice({ kind: "err", key: "copyFailed" });
    }
  };

  const handleImportProjectFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const parsed = parseMobileReadonlyProject(await file.text());
      bridge.openProjectSummary(parsed);
      setProject(parsed);
      setFailedUris(new Set());
      setAlbumPreview(null);
      setAlbumNote(null);
      setCurrentTimeSec(0);
      setIsPlaying(false);
      setActiveTab("storyboard");
      setNotice({ kind: "ok", key: "loaded", values: { shots: parsed.shots.length } });
    } catch {
      setNotice({ kind: "err", key: "invalidProject" });
    }
  };

  const handleAlbumFileInputChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      setAlbumNote("albumCancelled");
      return;
    }
    try {
      const localUri = await readFileAsDataUrl(file);
      if (!isDecodableEmbeddedImageUri(localUri)) {
        setAlbumNote("albumInvalid");
        return;
      }
      setAlbumNote(null);
      setAlbumPreview({ localUri, label: file.name });
    } catch {
      setAlbumNote("albumFailed");
    }
  };

  const handleAlbumImport = async () => {
    if (!hasCustomShareBridge) {
      albumFileInputRef.current?.click();
      return;
    }
    try {
      const picked = await bridge.importPhotoFromAlbum();
      if (!picked) {
        setAlbumNote("albumCancelled");
        return;
      }
      if (!/^(data:image\/|blob:|file:|content:)/i.test(picked.localUri)) {
        setAlbumNote("albumInvalid");
        return;
      }
      setAlbumNote(null);
      setAlbumPreview({ localUri: picked.localUri, label: `${picked.width}×${picked.height}` });
    } catch {
      setAlbumNote("albumFailed");
    }
  };

  const sceneNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const ns of project?.narrativeScenes ?? []) {
      map.set(ns.id, resolveLabel(ns.name, ns.id, isEn));
    }
    return map;
  }, [isEn, project]);

  const activePreviewMedia = useMemo(
    () => activePreviewShot ? inspectMobileShotMedia(activePreviewShot, project ?? undefined, locale, failedUris) : null,
    [activePreviewShot, failedUris, locale, project],
  );

  return (
    <div
      data-testid="mobile-shell-root"
      data-readonly-scope={MOBILE_READONLY_CAPABILITY_SCOPE.status}
      className="mx-auto flex min-h-screen max-w-md flex-col bg-[var(--zsx-bg-canvas)] text-[var(--zsx-text-primary)]"
    >
      {/* Top 48px Header */}
      <header className="sticky top-0 z-20 flex h-12 items-center justify-between border-b border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-semibold tracking-tight max-[360px]:text-xs">
            {t("brand")}
          </span>
          <Badge variant="muted" className="zsx-mono text-[10px]">
            {t("readonly")}
          </Badge>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            size="sm"
            variant="ghost"
            className="w-8 px-0"
            data-testid="mobile-import-project-btn"
            onClick={() => fileInputRef.current?.click()}
            aria-label={t("open")}
          >
            <Upload className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="w-8 px-0"
            data-testid="mobile-lang-toggle"
            onClick={() => setLocale((l) => (l === "zh-CN" ? "en-US" : "zh-CN"))}
            aria-label={t("language")}
          >
            <Languages className="h-4 w-4" aria-hidden="true" />
          </Button>
          {/* F7 fix: Reuse @zsx/ui ThemeToggle connected directly to <meta name="color-scheme"> and tokens.css */}
          <ThemeToggle locale={locale} />
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.zsx.json"
            data-testid="mobile-project-file-input"
            className="hidden"
            onChange={(e) => void handleImportProjectFile(e)}
          />
          <input
            ref={albumFileInputRef}
            type="file"
            accept="image/*"
            data-testid="mobile-album-file-input"
            className="hidden"
            onChange={(e) => void handleAlbumFileInputChange(e)}
          />
        </div>
      </header>

      {notice && (
        <div
          role={notice.kind === "err" ? "alert" : "status"}
          data-testid="mobile-status-banner"
          className={`border-b px-3 py-2 text-xs ${
            notice.kind === "err"
              ? "border-[var(--zsx-blocked)]/50 bg-[var(--zsx-blocked-soft)] text-[var(--zsx-blocked)]"
              : "border-[var(--zsx-accent)]/40 bg-[var(--zsx-accent-soft)] text-[var(--zsx-text-primary)]"
          }`}
        >
          {t(notice.key, notice.values ?? {})}
        </div>
      )}

      {/* Main Content Area */}
      <main className="flex-1 overflow-y-auto px-3 py-3 pb-20">
        {activeTab === "lexicon" && (
          <section data-testid="mobile-tab-panel-lexicon" className="flex flex-col gap-3">
            <input
              type="search"
              data-testid="mobile-lexicon-search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label={t("search")}
              placeholder={t("search")}
              className="w-full rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-3 py-2 text-xs"
            />
            <div className="flex flex-wrap gap-1.5">
              {DIMENSIONS.map((dim) => (
                <button
                  key={dim}
                  type="button"
                  onClick={() => setDimension(dim)}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${
                    dimension === dim
                      ? "bg-[var(--zsx-accent)] text-white"
                      : "bg-[var(--zsx-bg-elevated)] text-[var(--zsx-text-secondary)]"
                  }`}
                >
                  {dim}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2" data-testid="mobile-lexicon-grid">
              {elements.map((el) => {
                const selected = selectedIds.includes(el.id);
                return (
                  <button
                    key={el.id}
                    type="button"
                    data-testid={`mobile-el-card-${el.id}`}
                    onClick={() => setSheetElement(el)}
                    className={`flex flex-col items-start gap-1 rounded-xl border p-2.5 text-left ${
                      selected
                        ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)]"
                        : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)]"
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-1">
                      <Badge variant="muted" className="text-[10px]">
                        {el.dimension}
                      </Badge>
                      {selected && <Check className="h-3.5 w-3.5 text-[var(--zsx-accent)]" />}
                    </div>
                    <span className="line-clamp-2 text-xs font-medium">
                      {isEn ? el.name.en : el.name.zh}
                    </span>
                  </button>
                );
              })}
            </div>

            {sheetElement && (
              <div
                role="dialog"
                aria-label={t("detail")}
                data-testid="mobile-element-sheet"
                className="fixed inset-x-0 bottom-14 z-30 mx-auto max-w-md rounded-t-2xl border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-4 shadow-xl"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold">
                      {isEn ? sheetElement.name.en : sheetElement.name.zh}
                    </div>
                    <div className="zsx-mono text-[10px] text-[var(--zsx-text-secondary)]">
                      {sheetElement.id}
                    </div>
                  </div>
                  <Button size="sm" variant="ghost" onClick={() => setSheetElement(null)}>
                    {t("close")}
                  </Button>
                </div>
                <p className="mt-2 text-xs text-[var(--zsx-text-secondary)]">
                  {isEn ? sheetElement.prompt.en : sheetElement.prompt.zh}
                </p>
                <div className="mt-3 flex gap-2">
                  <Button
                    size="sm"
                    variant="default"
                    data-testid="mobile-sheet-toggle-select"
                    onClick={() => toggleElementId(sheetElement.id)}
                    className="flex-1"
                  >
                    {t(selectedIds.includes(sheetElement.id) ? "remove" : "add")}
                  </Button>
                </div>
              </div>
            )}
          </section>
        )}

        {activeTab === "recipes" && (
          <section data-testid="mobile-tab-panel-recipes" className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-1.5">
              {MOBILE_MODELS.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  data-testid={`mobile-model-btn-${m.id}`}
                  onClick={() => setTargetModel(m.id)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-medium ${
                    targetModel === m.id
                      ? "bg-[var(--zsx-accent)] text-white"
                      : "bg-[var(--zsx-bg-elevated)] text-[var(--zsx-text-secondary)]"
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <div className="flex flex-col gap-2">
              {recipes.map((recipe) => {
                const active = activeRecipeId === recipe.id;
                return (
                  <button
                    key={recipe.id}
                    type="button"
                    data-testid={`mobile-recipe-card-${recipe.id}`}
                    onClick={() => setActiveRecipeId(active ? null : recipe.id)}
                    className={`flex items-center justify-between rounded-xl border px-3 py-2.5 text-left ${
                      active
                        ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)]"
                        : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)]"
                    }`}
                  >
                    <div>
                      <div className="text-xs font-semibold">
                        {isEn ? recipe.name.en : recipe.name.zh}
                      </div>
                      <div className="zsx-mono text-[10px] text-[var(--zsx-text-secondary)]">
                        {recipe.id}
                      </div>
                    </div>
                    <Badge variant={active ? "default" : "muted"} className="text-[10px]">
                      {active ? (t("active")) : t("apply")}
                    </Badge>
                  </button>
                );
              })}
            </div>

            {!copyGate.allowed && (
              <div
                role="alert"
                data-testid="mobile-blocked-alert"
                className="flex items-start gap-2 rounded-xl border border-[var(--zsx-blocked)]/60 bg-[var(--zsx-blocked-soft)] p-3 text-xs text-[var(--zsx-blocked)]"
              >
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <div>
                  {compiled.blocked.length
                    ? compiled.blocked.map((b) => `${b.ruleId}: ${b.message}`).join(" · ")
                    : copyGate.reason}
                </div>
              </div>
            )}

            <div className="rounded-xl border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-3">
              <div className="mb-1 text-[11px] font-semibold text-[var(--zsx-text-secondary)]">
                {t("compiled")}
              </div>
              <pre
                data-testid="mobile-compiled-prompt"
                className="whitespace-pre-wrap break-words text-xs"
              >
                {compiled.prompt || (t("empty"))}
              </pre>
            </div>

            <Button
              size="sm"
              variant="default"
              disabled={!copyGate.allowed}
              data-testid="mobile-copy-prompt-btn"
              onClick={() => void handleCopyPrompt()}
              className="w-full gap-1.5"
            >
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t("copy")}</span>
            </Button>

            {notice?.key === "copyFailed" && copyGate.allowed && (
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="zsx-mobile-manual-copy"
                  className="text-[11px] text-[var(--zsx-text-secondary)]"
                >
                  {t("manual")}
                </label>
                <textarea
                  id="zsx-mobile-manual-copy"
                  data-testid="mobile-manual-copy-box"
                  readOnly
                  rows={3}
                  value={compiled.prompt}
                  className="w-full rounded-lg border border-[var(--zsx-border-strong)] bg-[var(--zsx-bg-elevated)] p-2 text-xs"
                />
              </div>
            )}
          </section>
        )}

        {activeTab === "storyboard" && (
          <section data-testid="mobile-tab-panel-storyboard" className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold">
                {project
                  ? `${resolveLabel(project.name, project.id, isEn)} (${project.shots.length})`
                  : t("noProject")}
              </div>
              <Button
                size="sm"
                variant="outline"
                data-testid="mobile-album-import-btn"
                onClick={() => void handleAlbumImport()}
                className="gap-1 text-xs"
              >
                <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t("album")}</span>
              </Button>
            </div>

            {albumNote && (
              <div
                data-testid="mobile-album-note"
                role="status"
                className="rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-3 py-2 text-xs text-[var(--zsx-text-secondary)]"
              >
                {t(albumNote)}
              </div>
            )}

            {/* F6 fix: Real local-only readonly album preview card (never mutates project or uploads) */}
            {albumPreview && (
              <div
                data-testid="mobile-album-preview-card"
                className="flex items-center gap-3 rounded-xl border border-[var(--zsx-accent)]/40 bg-[var(--zsx-bg-elevated)] p-2.5"
              >
                <img
                  key={albumPreview.localUri}
                  src={albumPreview.localUri}
                  onLoad={() => setAlbumNote("albumReady")}
                  onError={() => {
                    setAlbumPreview(null);
                    setAlbumNote("albumInvalid");
                  }}
                  alt={albumPreview.label}
                  data-testid="mobile-album-preview-img"
                  className="h-16 w-12 rounded-md object-cover"
                />
                <div className="min-w-0 flex-1 text-xs">
                  <div className="truncate font-medium">{albumPreview.label}</div>
                  <div className="text-[11px] text-[var(--zsx-text-secondary)]">
                    {t("photo")}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={t("dismiss")}
                  onClick={() => { setAlbumPreview(null); setAlbumNote(null); }}
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
            )}

            {!project ? (
              <div className="rounded-xl border border-dashed border-[var(--zsx-border-subtle)] p-6 text-center text-xs text-[var(--zsx-text-secondary)]">
                {t("storyboardHint")}
              </div>
            ) : (
              <div className="flex flex-col gap-3" data-testid="mobile-storyboard-list">
                {project.shots.map((shot, idx) => {
                  const media = inspectMobileShotMedia(shot, project, locale, failedUris);
                  const sceneLabel = shot.narrativeSceneId
                    ? sceneNameMap.get(shot.narrativeSceneId) ?? shot.narrativeSceneId
                    : t("unassigned");
                  const badgeShort = media.kind === "ready" ? "" : t(media.kind);
                  return (
                    <article
                      key={shot.id}
                      data-testid={`mobile-shot-card-${shot.id}`}
                      className="overflow-hidden rounded-xl border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)]"
                    >
                      <div className="flex items-center justify-between border-b border-[var(--zsx-border-subtle)] px-3 py-2 text-xs">
                        <span className="font-semibold">
                          #{idx + 1} {resolveLabel(shot.name, shot.id, isEn)}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <Badge variant="muted" className="text-[10px]">
                            {sceneLabel}
                          </Badge>
                          <span className="zsx-mono text-[10px] text-[var(--zsx-text-secondary)]">
                            {shot.durationSec}s
                          </span>
                        </div>
                      </div>
                      <div className="flex gap-3 p-3">
                        <div className="flex aspect-[9/16] w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[var(--zsx-bg-canvas)]">
                          {media.kind === "ready" && media.previewUri ? (
                            <img
                              src={media.previewUri}
                              alt={resolveLabel(shot.name, shot.id, isEn)}
                              data-testid={`mobile-shot-img-${shot.id}`}
                              onError={(event) => markImageBroken(event.currentTarget.src)}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div
                              data-testid={`mobile-media-warning-${shot.id}`}
                              className="flex flex-col items-center gap-1 p-1 text-center text-[10px] text-[var(--zsx-warning)]"
                            >
                              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                              <span>{badgeShort}</span>
                            </div>
                          )}
                        </div>
                        <div className="flex min-w-0 flex-1 flex-col gap-1 text-xs">
                          <div className="zsx-mono text-[10px] text-[var(--zsx-text-secondary)]">
                            {(shot.targetModel ?? "kling").toUpperCase()} ·{" "}
                            {shot.specs.aspect_ratio ?? "9:16"}
                          </div>
                          {shot.freeText && (
                            <p className="line-clamp-3 text-xs text-[var(--zsx-text-primary)]">
                              {isEn
                                ? shot.freeText.en ?? shot.freeText.zh
                                : shot.freeText.zh ?? shot.freeText.en}
                            </p>
                          )}
                          {media.kind !== "ready" && (
                            <p className="text-[11px] text-[var(--zsx-warning)]">{media.message}</p>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {activeTab === "preview" && (
          <section data-testid="mobile-tab-panel-preview" className="flex flex-col gap-3">
            {!project || timelineClips.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--zsx-border-subtle)] p-6 text-center text-xs text-[var(--zsx-text-secondary)]">
                {t(project ? "noClips" : "previewHint")}
              </div>
            ) : (
              <>
                <button
                  type="button"
                  data-testid="mobile-preview-play-toggle"
                  aria-label={isPlaying ? t("pause") : t("play")}
                  onClick={handleTogglePlay}
                  className="relative mx-auto flex aspect-[9/16] w-56 flex-col items-center justify-center overflow-hidden rounded-2xl border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] text-center"
                >
                  {activePreviewShot && activePreviewMedia?.kind === "ready" && activePreviewMedia.previewUri ? (
                    <img
                      key={activePreviewShot.id}
                      src={activePreviewMedia.previewUri}
                      alt={resolveLabel(activePreviewShot.name, activePreviewShot.id, isEn)}
                      data-testid="mobile-preview-media-img"
                      onError={(event) => markImageBroken(event.currentTarget.src)}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span
                      data-testid="mobile-preview-media-fallback"
                      className="flex flex-col items-center gap-1.5 px-4 text-xs text-[var(--zsx-warning)]"
                    >
                      <AlertTriangle className="h-5 w-5" aria-hidden="true" />
                      <span>{activePreviewMedia?.message}</span>
                    </span>
                  )}
                  {activePreviewShot && (
                    <span className="absolute inset-x-0 bottom-0 flex items-center gap-2 bg-black/70 px-3 py-2 text-left text-white">
                      {isPlaying ? <Pause className="size-4 shrink-0" /> : <Play className="size-4 shrink-0" />}
                      <span className="sr-only">{isPlaying ? t("pause") : t("play")}</span>
                      <span className="min-w-0">
                        <span className="block truncate text-xs font-semibold" data-testid="mobile-preview-active-shot">
                          {resolveLabel(activePreviewShot.name, activePreviewShot.id, isEn)}
                        </span>
                        <span className="zsx-mono mt-0.5 block text-[10px] opacity-85" data-testid="mobile-preview-timecode">
                          {currentTimeSec.toFixed(1)}s / {totalDurationSec.toFixed(1)}s
                        </span>
                      </span>
                    </span>
                  )}
                </button>

                <TimelinePlayer
                  clips={timelineClips}
                  currentTimeSec={currentTimeSec}
                  isPlaying={isPlaying}
                  readOnly={true}
                  locale={locale}
                  onTogglePlay={handleTogglePlay}
                  onSeek={setCurrentTimeSec}
                />
              </>
            )}
          </section>
        )}
      </main>

      {/* Bottom 56px 4-Tab Bar */}
      <nav
        aria-label={t("navigation")}
        className="fixed inset-x-0 bottom-0 z-20 mx-auto grid h-14 max-w-md grid-cols-4 border-t border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)]"
      >
        {(
          [
            { id: "lexicon", label: t("lexicon"), Icon: BookOpen },
            { id: "recipes", label: t("recipes"), Icon: Sparkles },
            { id: "storyboard", label: t("storyboard"), Icon: Layers },
            { id: "preview", label: t("preview"), Icon: Film },
          ] as const
        ).map(({ id, label, Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              data-testid={`mobile-tab-${id}`}
              aria-current={active ? "page" : undefined}
              onClick={() => {
                if (id !== "preview") setIsPlaying(false);
                setActiveTab(id);
              }}
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] ${
                active ? "font-semibold text-[var(--zsx-accent)]" : "text-[var(--zsx-text-secondary)]"
              }`}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
