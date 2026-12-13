import { validateLexiconIntegrity, type LexiconBundleInput } from "@zsx/lexicon";
import type { TargetModelId } from "@zsx/spec";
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
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { MODEL_CATALOG, type LexiconSourceKind } from "../data/starter-lexicon.js";
import type { Locale } from "../i18n.js";
import { getDesktopPlatformBridge } from "../utils/platform-bridge.js";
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
  readonly importNotice: string | null;
  readonly onDismissImportNotice: () => void;
  readonly onTriggerImportFile: () => void;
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
  importNotice,
  onDismissImportNotice,
  onTriggerImportFile,
}: SettingsViewProps) {
  const { t } = useTranslation();
  const [updateCheckMessage, setUpdateCheckMessage] = useState<string | null>(null);
  const [updateCheckOk, setUpdateCheckOk] = useState(true);
  const [showApiKey, setShowApiKey] = useState(false);
  const [aiStatusMessage, setAiStatusMessage] = useState<string | null>(null);
  const [aiStatusOk, setAiStatusOk] = useState(true);
  const desktopBridge = getDesktopPlatformBridge();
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

  const handleValidateAiConfig = () => {
    const ai = userSettings.aiRefine;
    const isDirect = ai.mode === "direct";
    const endpoint = isDirect ? ai.directBaseUrl.trim() : ai.proxyEndpoint.trim();
    const hasValidProxy =
      endpoint.startsWith("/") || /^https?:\/\/.+/i.test(endpoint);
    const hasValidDirect = /^https?:\/\/.+/i.test(endpoint);

    if (isDirect && !hasValidDirect) {
      setAiStatusOk(false);
      setAiStatusMessage(t("settingsAiValidInvalidEndpoint"));
      return;
    }
    if (!isDirect && !hasValidProxy) {
      setAiStatusOk(false);
      setAiStatusMessage(t("settingsAiValidInvalidEndpoint"));
      return;
    }
    if (!isDirect && !ai.apiKey.trim()) {
      setAiStatusOk(true);
      setAiStatusMessage(t("settingsAiValidProxyNoKey"));
      return;
    }
    setAiStatusOk(true);
    setAiStatusMessage(
      t("settingsAiValidReady", {
        mode: isDirect ? t("settingsAiModeDirect") : t("settingsAiModeProxy"),
      }),
    );
  };

  const sourceLabel =
    lexiconSource === "local"
      ? t("lexiconLocalBadge")
      : lexiconSource === "imported"
        ? t("lexiconImportedBadge")
        : t("lexiconStarterBadge");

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

          {/* Card 5: AI Director Refine (Dual-Mode SSE) */}
          <section
            data-testid="settings-ai-card"
            className="flex flex-col justify-between gap-4 rounded-xl border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-4 md:col-span-2"
          >
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--zsx-text-primary)]">
                <Sparkles className="h-4 w-4 text-[var(--zsx-accent)]" aria-hidden="true" />
                <h3>{t("settingsAiTitle")}</h3>
              </div>
              <p className="text-xs leading-relaxed text-[var(--zsx-text-secondary)]">
                {t(desktopBridge ? "settingsDesktopAiNote" : "settingsAiDesc")}
              </p>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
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

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="zsx-settings-ai-model"
                  className="text-xs font-medium text-[var(--zsx-text-primary)]"
                >
                  {t("settingsAiModelLabel")}
                </label>
                <Input
                  id="zsx-settings-ai-model"
                  data-testid="settings-ai-model-input"
                  value={userSettings.aiRefine.model}
                  onChange={(e) => updateAiRefine({ model: e.target.value })}
                  className="zsx-mono h-8 text-xs"
                />
              </div>

              {userSettings.aiRefine.mode === "proxy" && (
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
                  {t("settingsAiApiKeyLabel")}
                </label>
                {desktopBridge ? (
                  <div className="flex flex-col gap-2" data-testid="settings-desktop-keychain-panel">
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
                        {keychainError === "unavailable" ? t("settingsDesktopKeyError") : keychainError}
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
                        placeholder={t("settingsAiApiKeyPlaceholder")}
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
                {!desktopBridge && t("settingsAiSecurityNote")}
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
