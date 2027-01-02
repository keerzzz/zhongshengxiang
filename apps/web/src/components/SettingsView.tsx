import { validateLexiconIntegrity, type LexiconBundleInput } from "@zsx/lexicon";
import type { Project, ProjectLexiconRef, TargetModelId } from "@zsx/spec";
import {
  Badge,
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  ThemeToggle,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@zsx/ui";
import {
  CheckCircle2,
  Cpu,
  Eye,
  EyeOff,
  FileUp,
  Languages,
  Package,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  MODEL_CATALOG,
  buildLexiconMetadata,
  type LexiconSourceKind,
} from "../data/starter-lexicon.js";
import type { Locale } from "../i18n.js";
import {
  buildProjectLexiconProvenance,
  computeProjectLexiconUsage,
  type LexiconMetadata,
  type ProjectLexiconProvenance,
  type ProjectLexiconUsage,
} from "../utils/lexicon-info.js";
import { previewRefineMessages } from "../utils/ai-refine-client.js";
import { getDesktopPlatformBridge, isDesktopRefineRuntime } from "../utils/platform-bridge.js";
import {
  DEFAULT_AI_REFINE_SETTINGS,
  getModelDisplayLabel,
  getSupportedVersions,
  MULTI_VERSION_MODELS,
  resolveModelVersion,
  type AiRefineSettings,
  type UserSettings,
} from "../utils/user-settings.js";

export interface SettingsViewProps {
  readonly locale: Locale;
  readonly onLocaleChange: (next: Locale) => void;
  readonly userSettings: UserSettings;
  readonly onUserSettingsChange: (next: UserSettings) => void;
  readonly onDefaultModelSelected?: ((model: TargetModelId) => void) | undefined;
  readonly bundle: LexiconBundleInput;
  readonly lexiconSource: LexiconSourceKind;
  /** Optional precomputed metadata; falls back to metadata computed from `bundle`. */
  readonly lexiconMetadata?: LexiconMetadata;
  readonly importNotice: string | null;
  readonly onDismissImportNotice: () => void;
  readonly onTriggerImportFile: () => void;
  /** R11: current project; enables real dependency-based missing reference computation. */
  readonly project?: Project | undefined;
  /** R11: precomputed project dependency usage against the available lexicon. */
  readonly projectLexiconUsage?: ProjectLexiconUsage | undefined;
  /** R11: precomputed original/available/compiled provenance snapshot. */
  readonly projectLexiconProvenance?: ProjectLexiconProvenance | undefined;
  /** R11: explicit user confirmation to update the project original requirement lexicon. */
  readonly onConfirmLexiconUpgrade?: (() => void) | undefined;
}

/**
 * Full-page Workbench Settings route (`/settings`) consolidating appearance, language,
 * developer semantic-ID visibility, model defaults, version preferences, and bundle readiness.
 */
export function SettingsView({
  locale,
  onLocaleChange,
  userSettings,
  onUserSettingsChange,
  onDefaultModelSelected,
  bundle,
  lexiconSource,
  lexiconMetadata,
  importNotice,
  onDismissImportNotice,
  onTriggerImportFile,
  project,
  projectLexiconUsage,
  projectLexiconProvenance,
  onConfirmLexiconUpgrade,
}: SettingsViewProps) {
  const { t } = useTranslation();
  const [updateCheckMessage, setUpdateCheckMessage] = useState<string | null>(null);
  const [updateCheckOk, setUpdateCheckOk] = useState(true);
  const [showApiKey, setShowApiKey] = useState(false);
  const [aiStatusMessage, setAiStatusMessage] = useState<string | null>(null);
  const [aiStatusOk, setAiStatusOk] = useState(true);
  const desktopBridge = getDesktopPlatformBridge();
  const missingDesktopBridge = !desktopBridge && isDesktopRefineRuntime();
  const [keychainDraft, setKeychainDraft] = useState("");
  const [keychainStored, setKeychainStored] = useState<boolean | null>(null);
  const [keychainError, setKeychainError] = useState<string | null>(null);
  const keychainRevision = useRef(0);
  const [keychainBusy, setKeychainBusy] = useState(false);

  useEffect(() => {
    if (!desktopBridge) return;
    const revision = ++keychainRevision.current;
    desktopBridge.keychain
      .hasApiKey("ai_refine")
      .then((exists) => {
        if (revision === keychainRevision.current) {
          setKeychainStored(exists);
          setKeychainError(null);
        }
      })
      .catch(() => {
        if (revision === keychainRevision.current) {
          setKeychainStored(false);
          setKeychainError("unavailable");
        }
      });
    return () => {
      keychainRevision.current++;
    };
  }, [desktopBridge]);

  const handleDesktopKeychainSave = async () => {
    if (!desktopBridge) return;
    const secret = keychainDraft.trim();
    if (!secret) {
      setKeychainError(
        locale === "en-US" ? "API key must not be empty." : "API 密钥不能为空。",
      );
      return;
    }
    keychainRevision.current++;
    setKeychainBusy(true);
    setKeychainError(null);
    try {
      await desktopBridge.keychain.setApiKey("ai_refine", secret);
      setKeychainDraft("");
      setKeychainStored(true);
      // Ensure Web settings store holds zero plaintext secret in desktop mode
      onUserSettingsChange({
        ...userSettings,
        aiRefine: {
          ...userSettings.aiRefine,
          apiKey: "",
          rememberApiKey: false,
        },
      });
    } catch {
      // Stop saving on keychain error and never fall back to localStorage/sessionStorage
      setKeychainError("unavailable");
    } finally {
      setKeychainBusy(false);
    }
  };

  const handleDesktopKeychainDelete = async () => {
    if (!desktopBridge) return;
    keychainRevision.current++;
    setKeychainBusy(true);
    setKeychainError(null);
    try {
      await desktopBridge.keychain.deleteApiKey("ai_refine");
      setKeychainStored(false);
    } catch {
      setKeychainError("unavailable");
    } finally {
      setKeychainBusy(false);
    }
  };

  const updateAiRefine = (patch: Partial<AiRefineSettings>) => {
    setAiStatusMessage(null);
    onUserSettingsChange({
      ...userSettings,
      aiRefine: {
        ...userSettings.aiRefine,
        ...patch,
      },
    });
  };

  const isEn = locale === "en-US";
  const handleValidateAiConfig = () => {
    if (desktopBridge) return;
    const ai = userSettings.aiRefine;
    const { issue } = previewRefineMessages(
      { systemPrompt: "", userPrompt: "" },
      ai,
      locale,
      false,
    );
    setAiStatusOk(!issue);
    setAiStatusMessage(
      issue ??
        (ai.mode === "proxy" && !ai.apiKey.trim()
          ? t("settingsAiValidProxyNoKey")
          : isEn
            ? "The format is valid. No request was sent."
            : "配置格式有效，未发送请求。"),
    );
  };

  const sourceLabel =
    lexiconSource === "local"
      ? t("lexiconLocalBadge")
      : lexiconSource === "imported"
        ? t("lexiconImportedBadge")
        : lexiconSource === "custom"
          ? t("lexiconCustomBadge", {
              defaultValue: locale === "en-US" ? "Custom Lexicon" : "自定义词库",
            })
          : t("lexiconStarterBadge");

  const resolvedMetadata = useMemo(
    () => lexiconMetadata ?? buildLexiconMetadata(bundle, lexiconSource),
    [bundle, lexiconMetadata, lexiconSource],
  );
  const resolvedUsage = useMemo<ProjectLexiconUsage | undefined>(() => {
    if (projectLexiconUsage) return projectLexiconUsage;
    if (!project) return undefined;
    return computeProjectLexiconUsage(project, bundle);
  }, [bundle, project, projectLexiconUsage]);
  const resolvedProvenance = useMemo<ProjectLexiconProvenance | undefined>(() => {
    if (projectLexiconProvenance) return projectLexiconProvenance;
    if (!project) return undefined;
    return buildProjectLexiconProvenance(project, resolvedMetadata, {
      bundle,
      ...(resolvedUsage !== undefined ? { usage: resolvedUsage } : {}),
    });
  }, [bundle, project, projectLexiconProvenance, resolvedMetadata, resolvedUsage]);
  const metadataMissingTotal =
    resolvedMetadata.missingElementIds.length +
    resolvedMetadata.missingRecipeIds.length +
    resolvedMetadata.missingModelIds.length;
  const missingElementIds = resolvedUsage
    ? resolvedUsage.missingElementIds
    : resolvedMetadata.missingElementIds;
  const missingRecipeIds = resolvedUsage
    ? resolvedUsage.missingRecipeIds
    : resolvedMetadata.missingRecipeIds;
  const missingModelIds = resolvedUsage
    ? resolvedUsage.missingModelIds
    : resolvedMetadata.missingModelIds;
  const missingModelVersions = resolvedUsage?.missingModelVersions ?? {};
  const missingTotal = resolvedUsage ? resolvedUsage.missingCount : metadataMissingTotal;
  const missingPreview = [
    ...missingElementIds,
    ...missingRecipeIds,
    ...missingModelIds,
    ...Object.keys(missingModelVersions).map((id) => `${id}@${missingModelVersions[id]?.required ?? "?"}`),
  ].slice(0, 6);
  const affectedOwnerIds = resolvedUsage?.affectedOwnerIds ?? [];
  const upgradePending = resolvedProvenance?.upgradePending === true;
  const compiledRef = resolvedProvenance?.compiled ?? null;
  const originalRef: ProjectLexiconRef | null = resolvedProvenance?.original ?? null;
  const availableRef: ProjectLexiconRef | null = resolvedProvenance?.available ?? null;
  const provenanceLabel = (ref: ProjectLexiconRef | null): string => {
    if (!ref) return locale === "en-US" ? "not recorded" : "未记录";
    return `${ref.source} · v${ref.version} · ${ref.digest.slice(0, 12)}`;
  };
  const modelVersionIds = Array.from(
    new Set([
      ...Object.keys(resolvedMetadata.modelProfileVersions),
      ...missingModelIds,
      ...Object.keys(missingModelVersions),
    ]),
  ).sort();

  const handleCheckUpdates = () => {
    const integrity = validateLexiconIntegrity(bundle);
    if (integrity.valid) {
      setUpdateCheckOk(true);
      setUpdateCheckMessage(
        t("settingsBundleUpToDate", {
          elements: bundle.elements.length,
          recipes: bundle.recipes.length,
        }),
      );
    } else {
      setUpdateCheckOk(false);
      setUpdateCheckMessage(
        t("settingsBundleNeedsAttention", {
          errors: integrity.errors.length,
        }),
      );
    }
  };

  const getModelLabel = (modelId: TargetModelId): string => {
    const entry = MODEL_CATALOG.find((m) => m.id === modelId);
    if (!entry) {
      return modelId;
    }
    return getModelDisplayLabel(entry, locale, userSettings.modelVersions);
  };

  return (
    <div
      data-testid="settings-view"
      className="zsx-scroll flex min-h-0 flex-1 flex-col overflow-y-auto p-6"
    >
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
        <div className="flex flex-col gap-1 border-b border-[var(--zsx-border-subtle)] pb-3">
          <h2 className="text-base font-semibold text-[var(--zsx-text-primary)]">
            {t("settingsTitle")}
          </h2>
        </div>

        {importNotice && (
          <div
            role="status"
            data-testid="settings-import-notice"
            className="flex items-center justify-between gap-2 rounded-lg border border-[var(--zsx-border-strong)] bg-[var(--zsx-bg-elevated)] px-3 py-2 text-xs text-[var(--zsx-text-primary)]"
          >
            <span>{importNotice}</span>
            <Button
              variant="ghost"
              size="icon"
              onClick={onDismissImportNotice}
              aria-label={t("closeLabel")}
              className="h-6 w-6"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>
        )}

        <div className="grid gap-4 md:grid-cols-2">
          {/* Card 1: Appearance & Language */}
          <section className="flex flex-col justify-between gap-4 rounded-xl border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-4">
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--zsx-text-primary)]">
                <Languages className="h-4 w-4 text-[var(--zsx-accent)]" aria-hidden="true" />
                <h3>{t("settingsAppearanceTitle")}</h3>
              </div>
              <p className="text-xs leading-relaxed text-[var(--zsx-text-secondary)]">
                {t("settingsAppearanceDesc")}
              </p>
            </div>

            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-3">
                <span className="text-xs font-medium text-[var(--zsx-text-primary)]">
                  {t("settingsLanguageLabel")}
                </span>
                <div className="flex items-center gap-2">
                  <div className="inline-flex items-center gap-1 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-muted)] p-0.5">
                    <Button
                      variant={locale === "zh-CN" ? "default" : "ghost"}
                      size="xs"
                      data-testid="settings-lang-zh"
                      aria-pressed={locale === "zh-CN"}
                      onClick={() => onLocaleChange("zh-CN")}
                    >
                      {t("settingsLangZh")}
                    </Button>
                    <Button
                      variant={locale === "en-US" ? "default" : "ghost"}
                      size="xs"
                      data-testid="settings-lang-en"
                      aria-pressed={locale === "en-US"}
                      onClick={() => onLocaleChange("en-US")}
                    >
                      {t("settingsLangEn")}
                    </Button>
                  </div>
                  <Switch
                    data-testid="language-toggle-btn"
                    aria-label={t("settingsLanguageToggleAria")}
                    checked={locale === "en-US"}
                    onCheckedChange={(checked) => onLocaleChange(checked ? "en-US" : "zh-CN")}
                  />
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-3">
                <span className="text-xs font-medium text-[var(--zsx-text-primary)]">
                  {t("settingsThemeLabel")}
                </span>
                <ThemeToggle locale={locale} showLabel />
              </div>
            </div>
          </section>

          {/* Card 2: Workspace Preferences */}
          <section className="flex flex-col justify-between gap-4 rounded-xl border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-4">
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--zsx-text-primary)]">
                <SlidersHorizontal
                  className="h-4 w-4 text-[var(--zsx-accent)]"
                  aria-hidden="true"
                />
                <h3>{t("settingsPreferencesTitle")}</h3>
              </div>
              <p className="text-xs leading-relaxed text-[var(--zsx-text-secondary)]">
                {t("settingsPreferencesDesc")}
              </p>
            </div>

            <div className="flex flex-col gap-3">
              <div className="flex items-start justify-between gap-3 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-3">
                <div className="flex flex-col gap-0.5">
                  <label
                    htmlFor="zsx-settings-dev-mode"
                    className="cursor-pointer text-xs font-medium text-[var(--zsx-text-primary)]"
                  >
                    {t("settingsDevModeLabel")}
                  </label>
                  <p className="text-[11px] leading-relaxed text-[var(--zsx-text-muted)]">
                    {t("settingsDevModeDesc")}
                  </p>
                </div>
                <Switch
                  id="zsx-settings-dev-mode"
                  data-testid="settings-dev-mode-switch"
                  checked={userSettings.showSemanticIds}
                  onCheckedChange={(checked) =>
                    onUserSettingsChange({
                      ...userSettings,
                      showSemanticIds: checked,
                    })
                  }
                />
              </div>

              <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-3">
                <label
                  htmlFor="zsx-settings-default-model"
                  className="text-xs font-medium text-[var(--zsx-text-primary)]"
                >
                  {t("settingsDefaultModelLabel")}
                </label>
                <Select
                  value={userSettings.defaultModel}
                  onValueChange={(value) => {
                    const nextModel = value as TargetModelId;
                    onUserSettingsChange({
                      ...userSettings,
                      defaultModel: nextModel,
                    });
                    onDefaultModelSelected?.(nextModel);
                  }}
                >
                  <SelectTrigger
                    id="zsx-settings-default-model"
                    data-testid="settings-default-model-select"
                    className="h-8 w-44 text-xs"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {MODEL_CATALOG.map((model) => (
                      <SelectItem key={model.id} value={model.id}>
                        {getModelDisplayLabel(model, locale, userSettings.modelVersions)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </section>

          {/* Card 3: Model Versions */}
          <section className="flex flex-col justify-between gap-4 rounded-xl border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-4">
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--zsx-text-primary)]">
                <Cpu className="h-4 w-4 text-[var(--zsx-accent)]" aria-hidden="true" />
                <h3>{t("settingsVersionsTitle")}</h3>
              </div>
              <p className="text-xs leading-relaxed text-[var(--zsx-text-secondary)]">
                {t("settingsVersionsDesc")}
              </p>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {MULTI_VERSION_MODELS.map((modelId) => {
                const versions = getSupportedVersions(modelId);
                const activeVersion = resolveModelVersion(modelId, userSettings);
                return (
                  <div
                    key={modelId}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-3 py-2"
                  >
                    <span className="truncate text-xs font-medium text-[var(--zsx-text-primary)]">
                      {getModelLabel(modelId)}
                    </span>
                    <Select
                      value={activeVersion}
                      onValueChange={(nextVer) =>
                        onUserSettingsChange({
                          ...userSettings,
                          modelVersions: {
                            ...userSettings.modelVersions,
                            [modelId]: nextVer,
                          },
                        })
                      }
                    >
                      <SelectTrigger
                        data-testid={`settings-version-select-${modelId}`}
                        aria-label={`${getModelLabel(modelId)} ${t("modelVersionLabel")}`}
                        className="zsx-mono h-7 w-20 text-xs"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {versions.map((ver) => (
                          <SelectItem key={ver} value={ver}>
                            {ver}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Card 4: Bundle & Version Readiness */}
          <section
            data-testid="settings-bundle-card"
            className="flex flex-col justify-between gap-4 rounded-xl border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-4"
          >
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--zsx-text-primary)]">
                <Package className="h-4 w-4 text-[var(--zsx-accent)]" aria-hidden="true" />
                <h3>{t("settingsBundleTitle")}</h3>
              </div>
              <p className="text-xs leading-relaxed text-[var(--zsx-text-secondary)]">
                {t("settingsBundleDesc")}
              </p>
            </div>

            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--zsx-text-secondary)]">
                    {t("settingsSpecVersionLabel")}
                  </span>
                  <Badge variant="accent" className="zsx-mono">
                    v0.1.0
                  </Badge>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--zsx-text-secondary)]">
                    {t("settingsActiveSourceLabel")}
                  </span>
                  <Badge variant="outline" className="zsx-mono">
                    {sourceLabel}
                  </Badge>
                </div>
                <div className="zsx-mono text-[11px] text-[var(--zsx-text-muted)]">
                  {t("settingsStatsSummary", {
                    elements: bundle.elements.length,
                    recipes: bundle.recipes.length,
                    models: bundle.models.length,
                  })}
                </div>
                <div
                  data-testid="settings-lexicon-meta"
                  className="flex flex-col gap-2 border-t border-[var(--zsx-border-subtle)] pt-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--zsx-text-secondary)]">
                      {t("settingsLexiconSourceLabel", {
                        defaultValue: locale === "en-US" ? "Lexicon Source" : "词库来源",
                      })}
                    </span>
                    <span
                      data-testid="settings-lexicon-source"
                      className="zsx-mono text-[11px] text-[var(--zsx-text-muted)]"
                    >
                      {sourceLabel}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--zsx-text-secondary)]">
                      {t("settingsLexiconVersionLabel", {
                        defaultValue: locale === "en-US" ? "Lexicon Version" : "词库版本",
                      })}
                    </span>
                    <Badge variant="outline" className="zsx-mono">
                      <span data-testid="settings-lexicon-version">
                        v{resolvedMetadata.version}
                      </span>
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--zsx-text-secondary)]">
                      {t("settingsLexiconDigestLabel", {
                        defaultValue: locale === "en-US" ? "Lexicon Digest" : "词库摘要",
                      })}
                    </span>
                    <span
                      data-testid="settings-lexicon-digest"
                      title={resolvedMetadata.digest}
                      className="zsx-mono text-[11px] text-[var(--zsx-text-muted)]"
                    >
                      {resolvedMetadata.digest.slice(0, 12)}
                    </span>
                  </div>
                  <div
                    data-testid="settings-lexicon-counts"
                    className="zsx-mono text-[11px] text-[var(--zsx-text-muted)]"
                  >
                    {`${resolvedMetadata.elementsCount} elements · ${resolvedMetadata.specsCount} specs · ${resolvedMetadata.recipesCount} recipes · ${resolvedMetadata.modelsCount} models`}
                  </div>
                  <div
                    data-testid="settings-lexicon-missing"
                    className={`zsx-mono text-[11px] ${
                      missingTotal > 0
                        ? "text-[var(--zsx-warning)]"
                        : "text-[var(--zsx-text-muted)]"
                    }`}
                  >
                    {missingTotal === 0
                      ? t("settingsLexiconMissingNone", {
                          defaultValue: locale === "en-US"
                            ? "Missing references: 0 (complete)"
                            : "缺失引用：0（完整）",
                        })
                      : `${
                          locale === "en-US" ? "Missing references" : "缺失引用"
                        }: ${missingTotal} · ${missingPreview.join(", ")}`}
                  </div>
                  {resolvedProvenance && (
                    <div
                      data-testid="settings-lexicon-provenance"
                      className="flex flex-col gap-1 border-t border-[var(--zsx-border-subtle)] pt-2 text-[11px] text-[var(--zsx-text-muted)]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span>
                          {locale === "en-US"
                            ? "Original requirement"
                            : "原始要求词库"}
                        </span>
                        <span
                          data-testid="settings-lexicon-original"
                          className="zsx-mono text-[var(--zsx-text-secondary)]"
                        >
                          {provenanceLabel(originalRef)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span>
                          {locale === "en-US"
                            ? "Available now"
                            : "当前可用词库"}
                        </span>
                        <span
                          data-testid="settings-lexicon-available"
                          className="zsx-mono text-[var(--zsx-text-secondary)]"
                        >
                          {provenanceLabel(availableRef)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span>
                          {locale === "en-US"
                            ? "Compiled source"
                            : "实际编译来源"}
                        </span>
                        <span
                          data-testid="settings-lexicon-compiled"
                          className="zsx-mono text-[var(--zsx-text-secondary)]"
                        >
                          {compiledRef
                            ? provenanceLabel(compiledRef)
                            : locale === "en-US"
                              ? "not compiled yet"
                              : "尚未编译记录"}
                        </span>
                      </div>
                    </div>
                  )}
                  {resolvedProvenance && affectedOwnerIds.length > 0 && (
                    <div
                      data-testid="settings-lexicon-affected"
                      className="zsx-mono text-[11px] text-[var(--zsx-warning)]"
                    >
                      {`${locale === "en-US" ? "Affected owners" : "受影响对象"}: ${affectedOwnerIds.join(", ")}`}
                    </div>
                  )}
                  {upgradePending && (
                    <div
                      data-testid="settings-lexicon-upgrade"
                      className="flex flex-col gap-1.5 rounded-md border border-[var(--zsx-warning)]/50 bg-[var(--zsx-warning-soft)] px-2.5 py-2 text-[11px] text-[var(--zsx-warning)]"
                    >
                      <span>
                        {resolvedProvenance?.upgradeReason ??
                          (locale === "en-US"
                            ? "Available lexicon differs from the project original requirement."
                            : "当前可用词库与工程原始要求词库不一致。")}
                      </span>
                      {onConfirmLexiconUpgrade && (
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          data-testid="settings-lexicon-upgrade-btn"
                          onClick={onConfirmLexiconUpgrade}
                          className="self-start"
                        >
                          {locale === "en-US"
                            ? "Confirm lexicon upgrade"
                            : "确认升级原始词库"}
                        </Button>
                      )}
                    </div>
                  )}
                  <div
                    data-testid="settings-model-profile-versions"
                    className="zsx-mono flex flex-wrap gap-1 text-[10px] text-[var(--zsx-text-muted)]"
                  >
                    {modelVersionIds.map((modelId) => {
                      const version = resolvedMetadata.modelProfileVersions[modelId];
                      return (
                        <span
                          key={modelId}
                          className="rounded border border-[var(--zsx-border-subtle)] px-1 py-0.5"
                        >
                          {`${modelId}: ${version ?? (locale === "en-US" ? "missing" : "缺失")}`}
                        </span>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="outline"
                      size="sm"
                      data-testid="settings-import-btn"
                      onClick={onTriggerImportFile}
                    >
                      <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{t("settingsImportBtn")}</span>
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t("settingsBundleDesc")}</TooltipContent>
                </Tooltip>

                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="settings-check-update-btn"
                  onClick={handleCheckUpdates}
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t("settingsCheckUpdateBtn")}</span>
                </Button>
              </div>

              {updateCheckMessage && (
                <div
                  role="status"
                  data-testid="settings-update-status"
                  className={`flex items-start gap-1.5 rounded-lg border px-2.5 py-2 text-xs ${
                    updateCheckOk
                      ? "border-[var(--zsx-support-native)] bg-[var(--zsx-bg-elevated)] text-[var(--zsx-support-native)]"
                      : "border-[var(--zsx-warning)] bg-[var(--zsx-warning-soft)] text-[var(--zsx-warning)]"
                  }`}
                >
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{updateCheckMessage}</span>
                </div>
              )}
            </div>
          </section>

          {/* Card 5: text refinement. Web protocol choice never changes the native bridge. */}
          <section
            data-testid="settings-ai-card"
            className="flex flex-col justify-between gap-4 rounded-xl border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-4 md:col-span-2"
          >
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--zsx-text-primary)]">
                <Sparkles className="h-4 w-4 text-[var(--zsx-accent)]" aria-hidden="true" />
                <h3>{isEn ? "Text refinement" : "文字润色接口"}</h3>
              </div>
              <p className="text-xs leading-relaxed text-[var(--zsx-text-secondary)]">
                {missingDesktopBridge
                  ? isEn
                    ? "Desktop refinement is unavailable. Reopen the desktop app to reconnect the native bridge."
                    : "桌面润色通道不可用，请重新打开桌面应用以连接原生桥。"
                  : desktopBridge
                  ? isEn
                    ? "Desktop uses the native JSON bridge and the system keychain. Web settings do not select the desktop channel."
                    : "桌面端使用原生 JSON 通道和系统钥匙串，浏览器接入方式不影响桌面请求。"
                  : isEn
                    ? "Choose a trusted proxy or a direct service. A static site needs a separately configured proxy. Changing settings sends no request."
                    : "请选择受信代理或直连服务。静态站点需另配代理。修改设置不会发送请求。"}
              </p>
            </div>

            {!missingDesktopBridge && <>
            <div className="grid gap-3 md:grid-cols-2">
              {!desktopBridge && (
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs font-medium text-[var(--zsx-text-primary)]">
                    {t("settingsAiModeLabel")}
                  </span>
                  <div className="inline-flex w-full items-center gap-1 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-muted)] p-0.5">
                    <Button
                      variant={userSettings.aiRefine.mode === "proxy" ? "default" : "ghost"}
                      size="xs"
                      data-testid="settings-ai-mode-proxy"
                      aria-pressed={userSettings.aiRefine.mode === "proxy"}
                      onClick={() => updateAiRefine({ mode: "proxy" })}
                      className="flex-1"
                    >
                      {t("settingsAiModeProxy")}
                    </Button>
                    <Button
                      variant={userSettings.aiRefine.mode === "direct" ? "default" : "ghost"}
                      size="xs"
                      data-testid="settings-ai-mode-direct"
                      aria-pressed={userSettings.aiRefine.mode === "direct"}
                      onClick={() => updateAiRefine({ mode: "direct" })}
                      className="flex-1"
                    >
                      {t("settingsAiModeDirect")}
                    </Button>
                  </div>
                </div>
              )}

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="zsx-settings-ai-model"
                  className="text-xs font-medium text-[var(--zsx-text-primary)]"
                >
                  {isEn ? "Refinement model" : "润色模型"}
                </label>
                <Input
                  id="zsx-settings-ai-model"
                  data-testid="settings-ai-model-input"
                  value={userSettings.aiRefine.model}
                  onChange={(e) => updateAiRefine({ model: e.target.value })}
                  className="zsx-mono h-8 text-xs"
                />
              </div>

              {!desktopBridge && (
                <label className="flex flex-col gap-1.5 text-xs font-medium text-[var(--zsx-text-primary)]">
                  {isEn ? "Web response format" : "浏览器请求的响应格式"}
                  <select
                    data-testid="settings-ai-protocol"
                    className="h-8 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] px-2"
                    value={userSettings.aiRefine.protocol ?? ""}
                    onChange={(event) => {
                      const value = event.target.value;
                      updateAiRefine({
                        protocol: value === "sse" || value === "json" ? value : undefined,
                      });
                    }}
                  >
                    <option value="">
                      {isEn
                        ? "Default · SSE for prompts, JSON for regions"
                        : "默认 · 普通 SSE，区域 JSON"}
                    </option>
                    <option value="sse">{isEn ? "SSE stream" : "SSE 流式"}</option>
                    <option value="json">{isEn ? "JSON response" : "JSON 非流式"}</option>
                  </select>
                </label>
              )}

              {!desktopBridge && userSettings.aiRefine.mode === "proxy" && (
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="zsx-settings-ai-proxy"
                    className="text-xs font-medium text-[var(--zsx-text-primary)]"
                  >
                    {t("settingsAiProxyEndpointLabel")}
                  </label>
                  <Input
                    id="zsx-settings-ai-proxy"
                    data-testid="settings-ai-proxy-input"
                    value={userSettings.aiRefine.proxyEndpoint}
                    onChange={(e) => updateAiRefine({ proxyEndpoint: e.target.value })}
                    className="zsx-mono h-8 text-xs"
                  />
                </div>
              )}

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="zsx-settings-ai-baseurl"
                  className="text-xs font-medium text-[var(--zsx-text-primary)]"
                >
                  {t("settingsAiDirectBaseUrlLabel")}
                </label>
                <Input
                  id="zsx-settings-ai-baseurl"
                  data-testid="settings-ai-baseurl-input"
                  value={userSettings.aiRefine.directBaseUrl}
                  onChange={(e) => updateAiRefine({ directBaseUrl: e.target.value })}
                  className="zsx-mono h-8 text-xs"
                />
              </div>

              <div
                className={`flex flex-col gap-1.5 ${userSettings.aiRefine.mode === "proxy" ? "" : "md:col-span-2"}`}
              >
                <label
                  htmlFor="zsx-settings-ai-apikey"
                  className="text-xs font-medium text-[var(--zsx-text-primary)]"
                >
                  {desktopBridge
                    ? isEn
                      ? "System keychain"
                      : "系统钥匙串"
                    : t("settingsAiApiKeyLabel")}
                </label>
                {desktopBridge ? (
                  <div
                    className="flex flex-col gap-2"
                    data-testid="settings-desktop-keychain-panel"
                  >
                    <div className="flex items-center gap-1.5">
                      <Input
                        id="zsx-settings-ai-apikey"
                        data-testid="settings-ai-apikey-input"
                        type="password"
                        autoComplete="off"
                        spellCheck={false}
                        disabled={keychainBusy}
                        value={keychainDraft}
                        onChange={(e) => {
                          setKeychainError(null);
                          setKeychainDraft(e.target.value);
                        }}
                        placeholder={
                          locale === "en-US"
                            ? "Stored in OS Keychain (never written to Web storage)"
                            : "仅写入系统钥匙串（绝不写入本地明文存储）"
                        }
                        className="zsx-mono h-8 flex-1 text-xs"
                      />
                      <Button
                        variant="default"
                        size="sm"
                        disabled={keychainBusy}
                        data-testid="settings-keychain-save-btn"
                        onClick={() => void handleDesktopKeychainSave()}
                        className="h-8 shrink-0 text-xs"
                      >
                        {locale === "en-US" ? "Save to Keychain" : "存入钥匙串"}
                      </Button>
                      {keychainStored && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={keychainBusy}
                          data-testid="settings-keychain-delete-btn"
                          onClick={() => void handleDesktopKeychainDelete()}
                          className="h-8 shrink-0 text-xs"
                        >
                          {locale === "en-US" ? "Delete" : "删除"}
                        </Button>
                      )}
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-[var(--zsx-text-secondary)]">
                      <Badge
                        variant={keychainStored ? "default" : "muted"}
                        data-testid="settings-keychain-status-badge"
                      >
                        {keychainStored
                          ? locale === "en-US"
                            ? "OS Keychain: Stored"
                            : "系统钥匙串：已存储"
                          : locale === "en-US"
                            ? "OS Keychain: Not set"
                            : "系统钥匙串：未设置"}
                      </Badge>
                    </div>
                    {keychainError && (
                      <div
                        role="alert"
                        data-testid="settings-keychain-error-alert"
                        className="rounded-md border border-[var(--zsx-blocked)]/50 bg-[var(--zsx-blocked-soft)] px-2.5 py-1.5 text-[11px] text-[var(--zsx-blocked)]"
                      >
                        {keychainError === "unavailable"
                          ? t("settingsDesktopKeyError")
                          : keychainError}
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="flex items-center gap-1.5">
                      <Input
                        id="zsx-settings-ai-apikey"
                        data-testid="settings-ai-apikey-input"
                        type={showApiKey ? "text" : "password"}
                        value={userSettings.aiRefine.apiKey}
                        onChange={(e) => updateAiRefine({ apiKey: e.target.value })}
                        placeholder={
                          isEn ? "Session only by default" : t("settingsAiApiKeyPlaceholder")
                        }
                        className="zsx-mono h-8 flex-1 text-xs"
                      />
                      <Button
                        variant="outline"
                        size="icon"
                        onClick={() => setShowApiKey((v) => !v)}
                        aria-label={
                          showApiKey ? t("settingsHideApiKeyAria") : t("settingsShowApiKeyAria")
                        }
                        className="h-8 w-8 shrink-0"
                      >
                        {showApiKey ? (
                          <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </Button>
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-2">
                      <label
                        htmlFor="zsx-settings-ai-remember-key"
                        className="cursor-pointer text-[11px] text-[var(--zsx-text-secondary)]"
                      >
                        {t("settingsAiRememberKeyLabel")}
                      </label>
                      <Switch
                        id="zsx-settings-ai-remember-key"
                        data-testid="settings-ai-remember-key-switch"
                        checked={userSettings.aiRefine.rememberApiKey === true}
                        onCheckedChange={(checked) => updateAiRefine({ rememberApiKey: checked })}
                      />
                    </div>
                  </>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--zsx-border-subtle)] pt-3">
              <p className="text-[11px] text-[var(--zsx-text-muted)]">
                {!desktopBridge &&
                  (isEn
                    ? "The key stays in this session unless you choose to remember it. Only use a trusted endpoint."
                    : "密钥默认只在当前会话保留，勾选记住后才会持久保存。请仅使用受信端点。")}
              </p>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  data-testid="settings-ai-reset-btn"
                  onClick={() => {
                    setAiStatusMessage(null);
                    onUserSettingsChange({
                      ...userSettings,
                      aiRefine: DEFAULT_AI_REFINE_SETTINGS,
                    });
                  }}
                >
                  {t("settingsAiResetBtn")}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="settings-ai-validate-btn"
                  disabled={!!desktopBridge}
                  onClick={handleValidateAiConfig}
                >
                  {t("settingsAiValidateBtn")}
                </Button>
              </div>
            </div>

            </>}
            {aiStatusMessage && (
              <div
                role="status"
                data-testid="settings-ai-status"
                className={`flex items-start gap-1.5 rounded-lg border px-2.5 py-2 text-xs ${
                  aiStatusOk
                    ? "border-[var(--zsx-support-native)] bg-[var(--zsx-bg-elevated)] text-[var(--zsx-support-native)]"
                    : "border-[var(--zsx-warning)] bg-[var(--zsx-warning-soft)] text-[var(--zsx-warning)]"
                }`}
              >
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{aiStatusMessage}</span>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
