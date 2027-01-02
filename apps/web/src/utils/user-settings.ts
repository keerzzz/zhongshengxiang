import { DEFAULT_MODEL_VERSIONS, QWEN_TEXT_IMAGE, WAN_TEXT_VIDEO } from "@zsx/compiler";
import type { TargetModelId } from "@zsx/spec";
import { MODEL_CATALOG, type ModelCatalogEntry } from "../data/starter-lexicon.js";
import type { Locale } from "../i18n.js";
import { isDesktopRefineRuntime } from "./platform-bridge.js";

export const USER_SETTINGS_STORAGE_KEY = "zsx-user-settings";
export const SESSION_API_KEY_STORAGE_KEY = "zsx-session-ai-api-key";

export const MODEL_VERSIONS_BY_MODEL: Partial<Record<TargetModelId, readonly string[]>> = {
  kling: ["4.0", "3.0", "4.0-flash"],
  veo: ["3.1", "3.0"],
  seedance: ["2.5", "2.0", "2.5-flash"],
  pixverse: [DEFAULT_MODEL_VERSIONS.pixverse, "V6"],
  hailuo: ["H3", "2.3"],
  qwen_image: [DEFAULT_MODEL_VERSIONS.qwen_image, QWEN_TEXT_IMAGE],
  wan: [DEFAULT_MODEL_VERSIONS.wan, WAN_TEXT_VIDEO],
};

export const MULTI_VERSION_MODELS: readonly TargetModelId[] = [
  "kling",
  "veo",
  "seedance",
  "pixverse",
  "hailuo",
  "qwen_image",
  "wan",
];

export type AiRefineMode = "proxy" | "direct";

export interface AiRefineSettings {
  readonly mode: AiRefineMode;
  /** Without a preference, ordinary refinement streams and region steps request JSON. */
  readonly protocol?: "sse" | "json" | undefined;
  readonly proxyEndpoint: string;
  readonly directBaseUrl: string;
  readonly model: string;
  readonly apiKey: string;
  readonly rememberApiKey?: boolean | undefined;
}

export const DEFAULT_AI_REFINE_SETTINGS: AiRefineSettings = {
  mode: "proxy",
  proxyEndpoint: "/api/ai/refine",
  directBaseUrl: "https://api.openai.com/v1",
  model: "gpt-4o-mini",
  apiKey: "",
  rememberApiKey: false,
};

export interface UserSettings {
  readonly showSemanticIds: boolean;
  readonly defaultModel: TargetModelId;
  readonly modelVersions: Partial<Record<TargetModelId, string>>;
  readonly aiRefine: AiRefineSettings;
}

export const DEFAULT_USER_SETTINGS: UserSettings = {
  showSemanticIds: false,
  defaultModel: "kling",
  modelVersions: {},
  aiRefine: DEFAULT_AI_REFINE_SETTINGS,
};

const VALID_MODEL_IDS = new Set<string>(MODEL_CATALOG.map((m) => m.id));

/**
 * Returns supported version choices for a target model (`MODEL_VERSIONS_BY_MODEL` override
 * or single canonical default version from `@zsx/compiler`).
 */
export function getSupportedVersions(modelId: TargetModelId): readonly string[] {
  const versions = MODEL_VERSIONS_BY_MODEL[modelId];
  if (versions && versions.length > 0) {
    return versions;
  }
  return [DEFAULT_MODEL_VERSIONS[modelId]];
}

/**
 * Resolves the effective version string for `modelId` given `userSettings.modelVersions`.
 */
export function resolveModelVersion(
  modelId: TargetModelId,
  settings: UserSettings,
): string {
  const supported = getSupportedVersions(modelId);
  const configured = settings.modelVersions[modelId];
  if (configured && (supported.includes(configured) || isLegacyModelLabel(modelId, configured))) {
    return configured;
  }
  return supported[0] ?? DEFAULT_MODEL_VERSIONS[modelId];
}

// Preserve old combined labels for the compiler to explain a changed request before reuse.
function isLegacyModelLabel(model: TargetModelId, value: string): boolean {
  return (model === "kling" || model === "seedance" || model === "pixverse") &&
    /\d/.test(value) && /[/(),…]/.test(value);
}

const MULTI_VERSION_MODEL_SET = new Set<TargetModelId>(MULTI_VERSION_MODELS);

/**
 * Formats a model's localized display label, dynamically reflecting the active
 * configured version for multi-version models (`kling`, `veo`, `seedance`, `hailuo`).
 */
export function getModelDisplayLabel(
  model: ModelCatalogEntry,
  locale: Locale,
  configuredVersions?: Partial<Record<TargetModelId, string>>,
): string {
  if (MULTI_VERSION_MODEL_SET.has(model.id)) {
    const supported = MODEL_VERSIONS_BY_MODEL[model.id];
    const configured = configuredVersions?.[model.id];
    const effectiveVersion =
      configured && supported?.includes(configured)
        ? configured
        : (supported?.[0] ?? DEFAULT_MODEL_VERSIONS[model.id]);
    const brand = locale === "en-US" ? model.brandEn : model.brandZh;
    return `${brand} ${effectiveVersion}`;
  }
  return locale === "en-US" ? model.labelEn : model.labelZh;
}

/**
 * Reads persisted user preferences from `localStorage`, returning safe defaults in SSR/Node.
 */
export function readUserSettings(): UserSettings {
  if (typeof window === "undefined") {
    return DEFAULT_USER_SETTINGS;
  }
  try {
    const desktopNative = isDesktopRefineRuntime();
    let sessionKey = "";
    try {
      if (!desktopNative) sessionKey = window.sessionStorage?.getItem(SESSION_API_KEY_STORAGE_KEY) ?? "";
    } catch {
      sessionKey = "";
    }

    const raw = window.localStorage.getItem(USER_SETTINGS_STORAGE_KEY);
    if (!raw) {
      return sessionKey
        ? {
            ...DEFAULT_USER_SETTINGS,
            aiRefine: {
              ...DEFAULT_AI_REFINE_SETTINGS,
              apiKey: sessionKey,
            },
          }
        : DEFAULT_USER_SETTINGS;
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return DEFAULT_USER_SETTINGS;
    }
    const obj = parsed as Record<string, unknown>;
    const showSemanticIds = obj["showSemanticIds"] === true;
    const rawDefaultModel = obj["defaultModel"];
    const defaultModel: TargetModelId =
      typeof rawDefaultModel === "string" && VALID_MODEL_IDS.has(rawDefaultModel)
        ? (rawDefaultModel as TargetModelId)
        : "kling";

    const modelVersions: Partial<Record<TargetModelId, string>> = {};
    const rawVersions = obj["modelVersions"];
    if (typeof rawVersions === "object" && rawVersions !== null && !Array.isArray(rawVersions)) {
      for (const [k, v] of Object.entries(rawVersions as Record<string, unknown>)) {
        if (!VALID_MODEL_IDS.has(k) || typeof v !== "string") {
          continue;
        }
        const modelId = k as TargetModelId;
        if (getSupportedVersions(modelId).includes(v) || isLegacyModelLabel(modelId, v)) {
          modelVersions[modelId] = v;
        }
      }
    }

    const rawAiRefine = obj["aiRefine"];
    let aiRefine: AiRefineSettings = sessionKey
      ? { ...DEFAULT_AI_REFINE_SETTINGS, apiKey: sessionKey }
      : DEFAULT_AI_REFINE_SETTINGS;
    if (typeof rawAiRefine === "object" && rawAiRefine !== null && !Array.isArray(rawAiRefine)) {
      const ar = rawAiRefine as Record<string, unknown>;
      const rememberApiKey = !desktopNative && ar["rememberApiKey"] === true;
      const persistedKey = !desktopNative && typeof ar["apiKey"] === "string" ? ar["apiKey"] : "";
      aiRefine = {
        mode: ar["mode"] === "direct" ? "direct" : "proxy",
        ...(ar["protocol"] === "json" || ar["protocol"] === "sse"
          ? { protocol: ar["protocol"] }
          : {}),
        proxyEndpoint:
          typeof ar["proxyEndpoint"] === "string" && ar["proxyEndpoint"].trim().length > 0
            ? ar["proxyEndpoint"].trim()
            : DEFAULT_AI_REFINE_SETTINGS.proxyEndpoint,
        directBaseUrl:
          typeof ar["directBaseUrl"] === "string" && ar["directBaseUrl"].trim().length > 0
            ? ar["directBaseUrl"].trim()
            : DEFAULT_AI_REFINE_SETTINGS.directBaseUrl,
        model:
          typeof ar["model"] === "string" && ar["model"].trim().length > 0
            ? ar["model"].trim()
            : DEFAULT_AI_REFINE_SETTINGS.model,
        apiKey: rememberApiKey ? persistedKey : sessionKey,
        rememberApiKey,
      };
    }

    return {
      showSemanticIds,
      defaultModel,
      modelVersions,
      aiRefine,
    };
  } catch {
    return DEFAULT_USER_SETTINGS;
  }
}

/**
 * Persists user preferences cleanly. By default, `aiRefine.apiKey` is stored only
 * in `sessionStorage` unless `aiRefine.rememberApiKey` is explicitly enabled.
 */
export function saveUserSettings(next: UserSettings): void {
  if (typeof window === "undefined") {
    return;
  }
  const desktopNative = isDesktopRefineRuntime();
  const rememberKey = !desktopNative && next.aiRefine.rememberApiKey === true;
  try {
    if (desktopNative || rememberKey) {
      window.sessionStorage?.removeItem(SESSION_API_KEY_STORAGE_KEY);
    } else if (next.aiRefine.apiKey) {
      window.sessionStorage?.setItem(SESSION_API_KEY_STORAGE_KEY, next.aiRefine.apiKey);
    } else {
      window.sessionStorage?.removeItem(SESSION_API_KEY_STORAGE_KEY);
    }
  } catch {
    // Ignore sessionStorage errors in restricted browsing contexts
  }

  try {
    const persistedPayload: UserSettings =
      rememberKey
        ? next
        : {
            ...next,
            aiRefine: {
              ...next.aiRefine,
              apiKey: "",
              rememberApiKey: false,
            },
          };
    window.localStorage.setItem(USER_SETTINGS_STORAGE_KEY, JSON.stringify(persistedPayload));
  } catch {
    // Ignore storage write errors in restricted browsing contexts
  }
}
