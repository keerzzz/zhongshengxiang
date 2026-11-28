import { AdtApiClient, AdtApiProblemError } from "@adt/api-client";

export interface ApiConnectionSettings {
  baseUrl: string;
  apiKey: string;
  token: string;
}

const STORAGE_KEYS = {
  baseUrl: "adt_api_base_url",
  apiKey: "adt_api_key",
  token: "adt_auth_token",
} as const;

export function getApiConnectionSettings(): ApiConnectionSettings {
  const envBase =
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_ADT_API_BASE_URL ?? "";
  if (typeof window === "undefined") {
    return { baseUrl: envBase, apiKey: "", token: "" };
  }
  return {
    baseUrl: window.localStorage.getItem(STORAGE_KEYS.baseUrl) ?? envBase,
    apiKey: window.localStorage.getItem(STORAGE_KEYS.apiKey) ?? "",
    token: window.localStorage.getItem(STORAGE_KEYS.token) ?? "",
  };
}

export function saveApiConnectionSettings(next: ApiConnectionSettings): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(STORAGE_KEYS.baseUrl, next.baseUrl.trim());
  window.localStorage.setItem(STORAGE_KEYS.apiKey, next.apiKey.trim());
  window.localStorage.setItem(STORAGE_KEYS.token, next.token.trim());
}

export function createWebApiClient(onQuotaRemaining?: (remaining: number) => void): AdtApiClient | null {
  const { baseUrl, apiKey, token } = getApiConnectionSettings();
  if (!baseUrl.trim()) return null;
  return new AdtApiClient({
    baseUrl: baseUrl.trim(),
    ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
    ...(token.trim() ? { token: token.trim() } : {}),
    ...(onQuotaRemaining ? { onQuotaRemaining } : {}),
  });
}

export type GatewayCallResult<T> =
  | { source: "gateway"; data: T }
  | { source: "offline-sim"; data: T; fallbackReason: string };

/**
 * Calls the configured Directus v1-gateway via `@adt/api-client`.
 * Re-throws structured 4xx/422 RFC 9457 Problem Details (e.g. RSK-BIO-01 / RSK-MIN-01),
 * while falling back cleanly to `offlineFallback` when no gateway URL is configured or unreachable.
 */
export async function callGatewayWithFallback<T>(
  invoker: (client: AdtApiClient) => Promise<T>,
  offlineFallback: () => T,
  onQuotaRemaining?: (remaining: number) => void,
): Promise<GatewayCallResult<T>> {
  const client = createWebApiClient(onQuotaRemaining);
  if (!client) {
    return {
      source: "offline-sim",
      data: offlineFallback(),
      fallbackReason: "未配置 VITE_ADT_API_BASE_URL，已使用本地合规模拟响应",
    };
  }
  try {
    const data = await invoker(client);
    return { source: "gateway", data };
  } catch (err) {
    if (err instanceof AdtApiProblemError && err.status >= 400 && err.status < 500 && err.status !== 404) {
      throw err;
    }
    return {
      source: "offline-sim",
      data: offlineFallback(),
      fallbackReason: err instanceof Error ? err.message : "网关不可达，已切换本地合规模拟",
    };
  }
}

export function formatApiError(err: unknown): string {
  if (err instanceof AdtApiProblemError) {
    const code = err.problem.rule_code ? `[${err.problem.rule_code}] ` : "";
    return `${code}${err.problem.title}: ${err.problem.detail}`;
  }
  return err instanceof Error ? err.message : String(err);
}
