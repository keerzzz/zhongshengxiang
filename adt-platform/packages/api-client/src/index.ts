import type { StagePayload } from "@adt/schema";

export interface ApiProblemDetails {
  type: string;
  title: string;
  status: number;
  detail: string;
  rule_code?: string;
}

export class AdtApiProblemError extends Error {
  readonly status: number;
  readonly problem: ApiProblemDetails;

  constructor(problem: ApiProblemDetails) {
    super(`[${problem.status}] ${problem.title}: ${problem.detail}`);
    this.name = "AdtApiProblemError";
    this.status = problem.status;
    this.problem = problem;
  }
}

export interface AdtApiClientConfig {
  baseUrl: string;
  apiKey?: string;
  token?: string;
  fetchImpl?: typeof fetch;
  onQuotaRemaining?: (remaining: number) => void;
}

export class AdtApiClient {
  private readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly token?: string;
  private readonly fetchImpl: typeof fetch;
  private readonly onQuotaRemaining?: (remaining: number) => void;

  constructor(config: AdtApiClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/$/, "");
    this.apiKey = config.apiKey;
    this.token = config.token;
    this.fetchImpl = config.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.onQuotaRemaining = config.onQuotaRemaining;
  }

  private async request<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (this.apiKey) headers["X-API-Key"] = this.apiKey;
    if (this.token) headers["Authorization"] = `Bearer ${this.token}`;

    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });

    const quotaHdr = res.headers?.get?.("X-Quota-Remaining");
    if (quotaHdr !== null && quotaHdr !== undefined && this.onQuotaRemaining) {
      const parsed = Number(quotaHdr);
      if (!Number.isNaN(parsed)) this.onQuotaRemaining(parsed);
    }

    const payload = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      const normalized: ApiProblemDetails & Record<string, unknown> = {
        ...payload,
        type: typeof payload.type === "string" ? payload.type : "about:blank",
        title: typeof payload.title === "string" ? payload.title : res.statusText || `HTTP ${res.status}`,
        status: typeof payload.status === "number" ? payload.status : res.status,
        detail:
          typeof payload.detail === "string"
            ? payload.detail
            : typeof payload.reason === "string"
              ? payload.reason
              : typeof payload.error === "string"
                ? payload.error
                : JSON.stringify(payload),
        ...(typeof payload.rule_code === "string" ? { rule_code: payload.rule_code } : {}),
      };
      throw new AdtApiProblemError(normalized);
    }
    return payload as T;
  }

  searchAssets(params: { query?: string; age_band?: string; type?: string; limit?: number } = {}) {
    const qs = new URLSearchParams();
    if (params.query) qs.set("query", params.query);
    if (params.age_band) qs.set("age_band", params.age_band);
    if (params.type) qs.set("type", params.type);
    if (params.limit) qs.set("limit", String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return this.request<{ items: Array<Record<string, unknown>> }>("GET", `/v1/assets${suffix}`);
  }

  preflightRecipe(recipe: Record<string, unknown>) {
    return this.request<{ ok: boolean }>("POST", "/v1/recipes/preflight", { recipe });
  }

  compileStage(stage: StagePayload, platforms: string[] = ["general", "kling", "seedance", "vidu", "wan"]) {
    return this.request<{ stage: StagePayload; trajectory_realestate10k: string[]; prompts: Record<string, unknown> }>(
      "POST",
      "/v1/stages/compile",
      { stage, platforms },
    );
  }

  createReservation(input: { sku: string; contact: string; tier_interest: "personal" | "commercial" | "enterprise" }) {
    return this.request<{ reservation_id: string; mode: string; amount_cents: number }>(
      "POST",
      "/v1/reservations",
      input,
    );
  }

  verifyCertificate(certId: string) {
    return this.request<{ valid: boolean; revoked: boolean; certificate_id: string; buyer_display: string }>(
      "GET",
      `/v1/certificates/${encodeURIComponent(certId)}`,
    );
  }

  submitComplaint(input: { reporter_contact: string; target_asset_id: string; reason: string; evidence_urls?: string[] }) {
    return this.request<{ complaint_id: string; status: string; sla_hours: number }>("POST", "/v1/complaints", input);
  }

  getAsset(id: string) {
    return this.request<Record<string, unknown>>("GET", `/v1/assets/${encodeURIComponent(id)}`);
  }

  semanticSearch(input: { query?: string; vector_768?: number[]; limit?: number }) {
    return this.request<{ mode: string; items: Array<Record<string, unknown>> }>(
      "POST",
      "/v1/search/semantic",
      input,
    );
  }

  requestExport(input: { target_id: string; format?: string; cost?: number }) {
    return this.request<{ status: string; produce_id: string; target_id: string; format: string }>(
      "POST",
      "/v1/exports",
      input,
    );
  }

  submitDecompose(input: {
    owner_user_id?: string;
    consent_declared: boolean;
    suspected_minor?: boolean;
    content_safe?: boolean;
  }) {
    return this.request<{
      job_id: string;
      status: string;
      visibility: string;
      privacy_downgraded: boolean;
      retained_modalities: string[];
    }>("POST", "/v1/decompose", input);
  }

  getPacks() {
    return this.request<{ packs: Array<Record<string, unknown>> }>("GET", "/v1/packs");
  }

  getUsage() {
    return this.request<{ key: Record<string, unknown> | null }>("GET", "/v1/usage");
  }

  createOrder(input: {
    order_id?: string;
    user_id: string;
    buyer_display: string;
    sku: string;
    license_tier?: "personal" | "commercial" | "enterprise";
    amount_cents: number;
    asset_ids?: string[];
  }) {
    return this.request<Record<string, unknown>>("POST", "/v1/orders", input);
  }

  refundOrder(orderId: string) {
    return this.request<{ order: Record<string, unknown>; certificate_revoked: boolean }>(
      "POST",
      "/v1/refunds",
      { order_id: orderId },
    );
  }
}
