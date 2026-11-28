import {
  compileStagePrompt,
  evaluateStage,
  exportRealEstate10k,
  runPreflight,
  type ActorLandmarks,
  type PlatformVocabularyMap,
} from "@adt/core";
import { validateRecipe, validateStage, type AdtCardEnvelope, type StagePayload } from "@adt/schema";
import type { QuotaLimiterStore } from "./valkey-lua.js";

/**
 * RSK-BIZ-01 deterministic route whitelist: strictly template retrieval, compile, preflight,
 * signed download, export pack, license terms, certificate verify, complaints & usage.
 * Zero online text-to-image / image-to-video inference or ComfyUI execution routes permitted.
 */
export const ALLOWED_V1_ROUTES = [
  "GET /v1/assets",
  "POST /v1/search/semantic",
  "GET /v1/assets/:id",
  "GET /v1/assets/:id/related",
  "GET /v1/assets/:id/files/:role",
  "POST /v1/recipes",
  "POST /v1/recipes/preflight",
  "POST /v1/stages/compile",
  "POST /v1/exports",
  "POST /v1/decompose",
  "GET /v1/packs",
  "GET /v1/packs/:sku",
  "POST /v1/orders",
  "GET /v1/certificates/:cert_id",
  "GET /v1/licenses/:spdx",
  "POST /v1/complaints",
  "GET /v1/usage",
] as const;

const FORBIDDEN_INFERENCE_PATTERN = /(txt2img|text2img|img2vid|i2v|t2i|infer|generate-image|generate-video|comfyui\/prompt)/i;

export function assertRouteAllowedByRskBiz01(routeSignatures: readonly string[]): void {
  const allowSet = new Set<string>(ALLOWED_V1_ROUTES);
  for (const sig of routeSignatures) {
    if (FORBIDDEN_INFERENCE_PATTERN.test(sig) || !allowSet.has(sig)) {
      throw new Error(`RSK-BIZ-01 violation: unapproved route signature ${sig}`);
    }
  }
}

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail: string;
  rule_code?: string;
}

export interface GatewayHttpResponse<T = unknown> {
  status: number;
  headers: Record<string, string>;
  body: T | ProblemDetails;
}

export function problemDetails(
  status: number,
  slug: string,
  title: string,
  detail: string,
  ruleCode?: string,
  quotaRemaining = 0,
  rateLimit = 60,
): GatewayHttpResponse<ProblemDetails> {
  return {
    status,
    headers: {
      "Content-Type": "application/problem+json; charset=utf-8",
      "X-ADT-Protocol-Version": "0.2",
      "X-Quota-Remaining": String(quotaRemaining),
      "X-RateLimit-Limit": String(rateLimit),
    },
    body: {
      type: `https://adt.zhongshengxiang.cn/problems/${slug}`,
      title,
      status,
      detail,
      ...(ruleCode ? { rule_code: ruleCode } : {}),
    },
  };
}

function okResponse<T>(
  data: T,
  quotaRemaining: number,
  rateLimit: number,
  status = 200,
): GatewayHttpResponse<T> {
  return {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "X-ADT-Protocol-Version": "0.2",
      "X-Quota-Remaining": String(quotaRemaining),
      "X-RateLimit-Limit": String(rateLimit),
    },
    body: data,
  };
}

export function preflightRecipeHandler(
  payload: unknown,
  assetsById: Record<string, AdtCardEnvelope>,
): GatewayHttpResponse {
  const schemaRes = validateRecipe(payload);
  if (!schemaRes.ok || !schemaRes.data) {
    const detail = schemaRes.errors.map((e) => `${e.path}: ${e.message}`).join("; ");
    return problemDetails(422, "schema-validation-failed", "Recipe Schema Validation Failed", detail, "PF_ERR_SCHEMA");
  }
  const pf = runPreflight(schemaRes.data, assetsById);
  if (!pf.ok) {
    const primary = pf.errors[0];
    return problemDetails(
      422,
      "preflight-failed",
      "Recipe Safety Preflight Violation",
      pf.errors.map((e) => e.message).join("; "),
      primary?.code ?? "PF_ERR_PREFLIGHT",
    );
  }
  return okResponse(pf, 0, 60);
}

/**
 * RSK-GEO-01 server recomputation boundary: strips any client/agent-authored `camera.derived`,
 * recomputes camera geometry deterministically, runs preflight, compiles platform prompts,
 * and returns Wan/RealEstate10K trajectory lines.
 */
export function compileStageHandler(
  rawBody: {
    stage?: unknown;
    platforms?: string[];
    landmarks_by_slot?: Record<string, ActorLandmarks>;
    vocabulary_map?: PlatformVocabularyMap;
  },
  assetsById: Record<string, AdtCardEnvelope>,
): GatewayHttpResponse {
  const stageInput = rawBody.stage && typeof rawBody.stage === "object"
    ? structuredClone(rawBody.stage as Record<string, unknown>)
    : rawBody.stage;

  // RSK-GEO-01: Never trust agent/client-provided camera.derived; always discard & recompute
  if (stageInput && typeof stageInput === "object" && "camera" in stageInput) {
    const cam = (stageInput as Record<string, unknown>).camera;
    if (cam && typeof cam === "object") {
      delete (cam as Record<string, unknown>).derived;
    }
  }

  const schemaRes = validateStage(stageInput);
  if (!schemaRes.ok || !schemaRes.data) {
    const detail = schemaRes.errors.map((e) => `${e.path}: ${e.message}`).join("; ");
    return problemDetails(422, "schema-validation-failed", "Stage Schema Validation Failed", detail, "PF_ERR_SCHEMA");
  }
  const stage: StagePayload = schemaRes.data;

  const pf = runPreflight(stage, assetsById);
  if (!pf.ok) {
    return problemDetails(
      422,
      "preflight-failed",
      "Minor Safety Preflight Violation",
      pf.errors.map((e) => e.message).join("; "),
      pf.errors[0]?.code ?? "PF_ERR_PREFLIGHT",
    );
  }

  const derived = evaluateStage(stage, rawBody.landmarks_by_slot);
  const platforms = rawBody.platforms?.length ? rawBody.platforms : ["general"];
  const prompts: Record<string, ReturnType<typeof compileStagePrompt>> = {};
  for (const platform of platforms) {
    prompts[platform] = compileStagePrompt(stage, derived, assetsById, {
      platform,
      vocabularyMap: rawBody.vocabulary_map,
    });
  }

  const trajectory = exportRealEstate10k(stage.camera, { target: "wan_fun" }).split("\n");
  return okResponse(
    {
      stage: {
        ...stage,
        camera: {
          ...stage.camera,
          derived,
        },
      },
      preflight: pf,
      prompts,
      trajectory_realestate10k: trajectory,
    },
    0,
    60,
  );
}

export async function meteredExportHandler(
  req: {
    subjectKey: string;
    cost: number;
    rateLimitPerMin: number;
    targetId: string;
    format: string;
  },
  deps: {
    limiter: QuotaLimiterStore;
    enqueueExport: (job: { produceId: string; targetId: string; format: string }) => Promise<void>;
  },
): Promise<GatewayHttpResponse> {
  const rl = await deps.limiter.checkSlidingWindow(`rl:${req.subjectKey}`, req.rateLimitPerMin);
  if (!rl.allowed) {
    return problemDetails(429, "rate-limit-exceeded", "Rate Limit Exceeded", "Sliding window limit reached", "GW_ERR_RATE_LIMIT", 0, req.rateLimitPerMin);
  }

  const quotaKey = `quota:${req.subjectKey}`;
  const reservation = await deps.limiter.reserveQuota(quotaKey, req.cost);
  if (!reservation.allowed) {
    return problemDetails(402, "quota-exhausted", "API Quota Exhausted", "Insufficient remaining export quota", "GW_ERR_QUOTA", reservation.remaining, req.rateLimitPerMin);
  }

  const produceId = `ADT-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  try {
    await deps.enqueueExport({ produceId, targetId: req.targetId, format: req.format });
    return okResponse(
      {
        status: "queued",
        produce_id: produceId,
        target_id: req.targetId,
        format: req.format,
      },
      reservation.remaining,
      req.rateLimitPerMin,
      202,
    );
  } catch (err) {
    // Compensating atomic rollback on worker/S3 failure
    const restored = await deps.limiter.refundQuota(quotaKey, req.cost);
    const msg = err instanceof Error ? err.message : String(err);
    return problemDetails(502, "export-dispatch-failed", "Export Dispatch Failed", `Quota refunded (${restored} remaining): ${msg}`, "GW_ERR_DISPATCH", restored, req.rateLimitPerMin);
  }
}

const FORBIDDEN_DECOMPOSE_KEYS = new Set([
  "face_embedding",
  "face_vector",
  "arcface_embedding",
  "insightface_vector",
  "biometric_id",
  "facial_identity",
]);

/**
 * RSK-BIO-01 decompose gateway guard: requires explicit consent declaration,
 * forbids facial identity vector extraction, and marks suspected minors for privacy downgrade.
 */
export function decomposeRequestHandler(
  rawBody: Record<string, unknown>,
  ownerUserId: string,
): GatewayHttpResponse {
  if (!ownerUserId.trim()) {
    return problemDetails(401, "unauthorized", "Authentication Required", "Pro decompose requires an authenticated user.", "BIO_ERR_AUTH");
  }
  if (rawBody.consent_declared !== true) {
    return problemDetails(
      422,
      "consent-required",
      "Portrait Right Declaration Required",
      "Real-person reference decomposition requires consent_declared=true (RSK-BIO-01).",
      "BIO_ERR_CONSENT_REQUIRED",
    );
  }
  if (rawBody.content_safe === false) {
    return problemDetails(422, "content-safety-rejected", "Content Safety Rejected", "Reference upload rejected by safety filter.", "BIO_ERR_UNSAFE_CONTENT");
  }
  for (const key of Object.keys(rawBody)) {
    if (FORBIDDEN_DECOMPOSE_KEYS.has(key.toLowerCase()) || rawBody.extract_face_embedding === true) {
      return problemDetails(
        422,
        "biometric-forbidden",
        "Facial Biometric Extraction Forbidden",
        "RSK-BIO-01 prohibits extracting or storing facial biometric identity vectors.",
        "BIO_ERR_FACE_EMBEDDING_FORBIDDEN",
      );
    }
  }

  const suspectedMinor = Boolean(rawBody.suspected_minor);
  const jobId = `dec_${Math.random().toString(36).slice(2, 10)}`;
  return okResponse(
    {
      job_id: jobId,
      status: "queued",
      owner_user_id: ownerUserId,
      visibility: "private",
      privacy_downgraded: suspectedMinor,
      retained_modalities: suspectedMinor
        ? ["skeleton_2d_133", "skeleton_3d_vrm", "depth_16bit"]
        : ["rgba_layers", "skeleton_2d_133", "skeleton_3d_vrm", "depth_16bit", "camera_derived"],
      retention_days: 30,
    },
    0,
    60,
    202,
  );
}
