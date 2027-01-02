import {
  QWEN_TEXT_IMAGE, WAN_TEXT_VIDEO, detectD4LeakInFreeText, resolveShotMediaTimingParams,
} from "@zsx/compiler";
import {
  TaskDispatchBindingSchema, sha256Hex, validateDispatchBinding,
  type Project, type Shot, type TaskDispatchBinding,
} from "@zsx/spec";
import { canonicalJson, computeShotRevision, deepFreeze } from "./generation-records.js";
import { applyPreflightActionGate, type ModePreflightResult } from "./mode-preflight.js";
import { toProjectLexiconRef, type LexiconMetadata } from "./lexicon-info.js";
import type { DesktopTaskQueueSubmitPayload } from "./platform-bridge.js";

export interface OfflineInput {
  project: Project;
  shot: Shot;
  clipId?: string | undefined;
  preflight: ModePreflightResult;
  compiledLexicon: LexiconMetadata;
  hasReferences: boolean;
  language: "zh" | "en";
  budgetFen: number;
  copies: number;
  refinement?: { id: string; prompt: string } | undefined;
}

// A text-only rehearsal. No endpoints, credentials or media handles are accepted.
export function prepareOfflineDispatch(input: OfflineInput) {
  const { project, shot, preflight, budgetFen, copies, refinement } = input;
  const { compiled, effectiveVersion: version, mode } = preflight;
  const { params, model, negative } = compiled;
  const prompt = refinement?.prompt ?? compiled.prompt;
  if (preflight.compileStatus !== "compiled" || compiled.blocked.length ||
      !prompt.trim() || detectD4LeakInFreeText(prompt) || detectD4LeakInFreeText(negative)) {
    return { error: "blocked" } as const;
  }
  const image = model === "qwen_image" && version === QWEN_TEXT_IMAGE && mode === "t2i";
  const video = model === "wan" && version === WAN_TEXT_VIDEO && mode === "t2v";
  if ((!image && !video) || params.model !== version || model !== preflight.effectiveModel ||
      preflight.requestedModel !== model || preflight.requestedVersion !== version ||
      preflight.requestedMode !== mode || compiled.routedFromModel || !project.shots.includes(shot)) {
    return { error: "route" } as const;
  }
  const placements = project.timeline.clips.filter((item) => item.shotId === shot.id);
  const matches = input.clipId === undefined ? placements
    : placements.filter((item) => item.clipId === input.clipId);
  const clip = matches[0];
  if (matches.length > 1 || (input.clipId !== undefined && !clip) ||
      (clip?.clipId !== undefined && project.timeline.clips.filter((item) => item.clipId === clip.clipId).length !== 1)) {
    return { error: "target" } as const;
  }
  const clipId = clip?.clipId;
  if (input.hasReferences || shot.controlPack || shot.videoIntent?.keepOriginalClip || shot.derivedFromGeneration?.mediaUri ||
      shot.keyframes.some((frame) => frame.imageUri) || shot.videoAnalysis?.keyframes.some((frame) => frame.imageUri) ||
      shot.semanticLayers?.some((layer) => !layer.hidden && (layer.referenceAssetId || layer.referenceUri)) ||
      project.characters.some((actor) => shot.characterPackIds?.includes(actor.id) && actor.refs.length > 0) ||
      /(?:https?:|file:|data:|blob:|oss:|sk-[\w-]{6,}|bearer\s|api[_-]?key|access[_-]?token|signature[=:]|[\\/]home[\\/])/i.test(canonicalJson([prompt, negative, params]))) {
    return { error: "media" } as const;
  }
  if (!applyPreflightActionGate(preflight, "exportProduction").allowed) return { error: "blocked" } as const;
  const { duration, resolution, ratio, seed, size } = params;
  const seconds = typeof duration === "number" ? duration : 0;
  const [width = 0, height = 0] = typeof size === "string" ? size.split("*").map(Number) : [];
  // Qwen's official limit is expressed in provider tokens, which this offline
  // client cannot count. Keep a local 1300 UTF-16-code-unit ceiling so the
  // rehearsal does not treat the generic 4000-character adapter limit as API
  // validation. This does not certify provider acceptance.
  if (prompt.length > (image ? 1300 : 5000) || (negative?.length ?? 0) > 500 ||
      (seed !== undefined && (typeof seed !== "number" || !Number.isInteger(seed) || seed < 0 || seed > 2147483647)) ||
      (image && (typeof size !== "string" || !/^\d+\*\d+$/.test(size) || width * height < 512 ** 2 ||
        width * height > 2048 ** 2 || width / height < 0.25 || width / height > 4)) ||
      (video && (resolution !== "720P" && resolution !== "1080P" || typeof ratio !== "string" ||
        !["16:9", "9:16", "1:1", "4:3", "3:4"].includes(ratio) ||
        !Number.isInteger(seconds) || seconds < 2 || seconds > 15 || seconds !== (clip?.durationSec ?? shot.durationSec)))) {
    return { error: "parameters" } as const;
  }
  const quoteFen = image ? 50 : (resolution === "720P" ? 60 : 100) * seconds;
  if (copies !== 1 || !Number.isSafeInteger(budgetFen) || budgetFen < quoteFen) {
    return { error: "budget", quoteFen } as const;
  }
  // Whitelist the two documented body shapes. C3 editing metadata stays local.
  const common = { prompt_extend: false, ...(seed === undefined ? {} : { seed }) };
  const neg = negative ? { negative_prompt: negative } : {};
  const body = image ? {
    model: version,
    input: { messages: [{ role: "user", content: [{ text: prompt }] }] },
    parameters: { ...common, ...neg, n: copies, size },
  } : {
    model: version, input: { prompt, ...neg }, parameters: { ...common, duration, resolution, ratio },
  };
  // Saving an imported project may add its original lexiconRef for the first time.
  // Bind the vocabulary actually used for this compile on both sides of a reload.
  const source = { ...project, lexiconRef: toProjectLexiconRef(input.compiledLexicon) };
  const request = {
    provider: "aliyun-bailian", region: "cn-beijing", version, mode, language: input.language,
    projectId: project.id, shotId: shot.id, clipId, model, body,
    revision: computeShotRevision(source, shot, { targetModel: model, modelVersion: version, clipId }),
    layers: sha256Hex(canonicalJson(shot.semanticLayers ?? [])),
    refinementId: refinement?.id, timing: video ? resolveShotMediaTimingParams(project, shot, { clipId }) : undefined,
    scope: "offline_text_only", operator: "user", allowedMedia: [], copies, budgetFen, quoteFen, currency: "CNY",
    allowNetwork: false, allowPaid: false,
  } as const;
  const conditions = {
    projectId: project.id, shotId: shot.id,
    targetModel: model, routedModel: model, modelVersion: version, inputMode: mode, language: input.language,
    prompt, negative, params: structuredClone({ ...params, ...request.timing }), ...(video ? { durationSec: seconds } : {}),
    budgetLimit: { known: true, maxAmount: budgetFen / 100, currency: "CNY" },
    authorizationScope: { projectId: project.id, shotId: shot.id, allowPaid: false, allowNetwork: false, operator: "user" },
  };
  const fingerprint = sha256Hex(canonicalJson({ request, conditions }));
  const binding = TaskDispatchBindingSchema.parse({
    ...conditions, idempotencyKey: "d1:" + fingerprint, requestFingerprint: fingerprint,
  });
  if (!validateDispatchBinding(binding).allowed) return { error: "blocked" } as const;
  return deepFreeze({ request, binding, quoteFen });
}

export type OfflinePlan = Extract<ReturnType<typeof prepareOfflineDispatch>, { binding: TaskDispatchBinding }>;

/** Queue and IPC keep only the approved digest, not the compiled text, metadata or project snapshot. */
export function offlineReceipt(plan: OfflinePlan, confirmedDigest: string | undefined) {
  const { binding, request } = plan;
  const { idempotencyKey, requestFingerprint, ...conditions } = binding;
  const digest = sha256Hex(canonicalJson({ request, conditions }));
  if (confirmedDigest !== digest || idempotencyKey !== "d1:" + digest || requestFingerprint !== digest ||
      plan.quoteFen !== request.quoteFen || request.quoteFen > request.budgetFen ||
      !validateDispatchBinding(binding).allowed || request.allowNetwork || request.allowPaid || request.copies !== 1 ||
      request.scope !== "offline_text_only" || request.allowedMedia.length || request.operator !== "user") {
    throw new Error("offline_authorization_required");
  }
  const payload = {
    projectId: sha256Hex(request.projectId), shotId: sha256Hex(request.shotId),
    idempotencyKey: binding.idempotencyKey, targetModel: request.model, prompt: "offline:" + digest,
    params: { model: request.version, copies: request.copies, scope: request.scope },
    budgetAmount: request.budgetFen / 100, currency: "CNY", allowPaid: false, allowNetwork: false,
  } satisfies DesktopTaskQueueSubmitPayload;
  return { payload, digest };
}
