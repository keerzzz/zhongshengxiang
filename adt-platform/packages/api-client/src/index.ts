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

    const payload = await res.json();
    if (!res.ok) {
      throw new AdtApiProblemError(payload as ApiProblemDetails);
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
}
