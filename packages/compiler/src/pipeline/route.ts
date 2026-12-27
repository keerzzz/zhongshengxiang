import type { LexiconRegistry } from "@zsx/lexicon";
import type { ModelProfile, SupportLevel, TargetModelId } from "@zsx/spec";
import type {
  ExpandedContext,
  RoutedContext,
  VersionGateConfig,
} from "../types.js";
import { pickMsg, pushUniqueWarning, resolveMessageLanguage } from "./helpers.js";

const ACTIVE_TARGET_MODELS = new Set<TargetModelId>([
  "kling",
  "seedance",
  "hailuo",
  "vidu",
  "wan",
  "pixverse",
  "veo",
  "runway",
  "luma",
  "pika",
  "midjourney",
  "seedream",
  "nano_banana",
  "gpt_image",
  "flux",
  "qwen_image",
]);

export const DEFAULT_MODEL_VERSIONS: Record<TargetModelId, string> = {
  kling: "4.0",
  seedance: "2.5",
  hailuo: "H3",
  vidu: "Q3",
  wan: "3.0",
  pixverse: "V6",
  veo: "3.1",
  runway: "Gen-4.5",
  luma: "Ray-3.2",
  pika: "H3-Flex",
  midjourney: "v7",
  seedream: "4.0",
  nano_banana: "2.0",
  gpt_image: "1.5",
  flux: "pro-1.1",
  qwen_image: "max",
};

export const RETIRED_LIFECYCLE_FALLBACK: Record<string, readonly TargetModelId[]> = {
  sora_2: ["kling", "veo"],
  "sora-2": ["kling", "veo"],
  sora2: ["kling", "veo"],
  sora: ["kling", "veo"],
};

export const VERSION_GATES: Partial<Record<TargetModelId, readonly VersionGateConfig[]>> = {
  vidu: [
    {
      versionPattern: /q[23]/i,
      ignores: ["style", "movement_amplitude", "bgm"],
      warningCode: "VIDU_SILENT_DEPRECATED_PARAMS",
      warningMessage:
        "Vidu Q2/Q3 silently ignores style, movement_amplitude, and bgm API fields; converted to prose.",
    },
  ],
  seedance: [
    {
      versionPattern: /(?:^|[^0-9])2(?:[._][05]|x)/i,
      ignores: ["camera_fixed"],
      warningCode: "SEEDANCE_CAMERA_FIXED_IGNORED",
      warningMessage:
        "Seedance 2.0/2.5 ignores camera_fixed API parameter; reinforced in Chinese prose instead.",
    },
  ],
  pixverse: [
    {
      versionPattern: /(?:v6|c1)/i,
      ignores: ["negative_prompt"],
      warningCode: "PIXVERSE_V6_NEGATIVE_TO_POSITIVE",
      warningMessage:
        "PixVerse V6/C1 does not support negative_prompt; negative constraints were rewritten into positive phrasing.",
    },
  ],
    kling: [
      {
        versionPattern: /4[._]\d/i,
        ignores: ["camera_control", "cfg_scale", "negative_prompt"],
        warningCode: "KLING_V4_LEGACY_PARAMS_IGNORED",
        warningMessage:
          "Kling 4.0 ignores legacy camera_control, cfg_scale, and negative_prompt fields; normalized into structured prose.",
      },
    ],
  hailuo: [
    {
      versionPattern: /(?:2[._]3|02|director)/i,
      ignores: ["audio"],
      warningCode: "HAILUO_23_AUDIO_UNSUPPORTED",
      warningMessage: "Hailuo 2.3 has no native audio; sound slots will be dropped.",
    },
  ],
  pika: [
    {
      versionPattern: /2[._]5/i,
      ignores: ["audio"],
      warningCode: "PIKA_25_AUDIO_UNSUPPORTED",
      warningMessage: "Pika 2.5 is silent (no audio); sound slots will be dropped.",
    },
  ],
};

export function resolveIgnoredParams(model: TargetModelId, modelVersion = DEFAULT_MODEL_VERSIONS[model]): string[] {
  const gates = VERSION_GATES[model] ?? [];
  const ignoredParams: string[] = [];
  for (const gate of gates) {
    if (gate.versionPattern.test(modelVersion)) {
      for (const field of gate.ignores) {
        if (!ignoredParams.includes(field)) {
          ignoredParams.push(field);
        }
      }
    }
  }
  return ignoredParams;
}

export function isActiveTargetModel(id: string): id is TargetModelId {
  return ACTIVE_TARGET_MODELS.has(id as TargetModelId);
}

function pickFallbackModel(
  candidates: readonly string[],
  compatibleModels: readonly string[] | undefined,
  forbidModels: readonly string[] = [],
): TargetModelId {
  const forbiddenLower = new Set(forbidModels.map((m) => m.toLowerCase()));
  const activeCandidates = candidates.filter(
    (c): c is TargetModelId => isActiveTargetModel(c) && !forbiddenLower.has(c.toLowerCase()),
  );
  if (compatibleModels && compatibleModels.length > 0) {
    const matched = activeCandidates.find((c) => compatibleModels.includes(c));
    if (matched) {
      return matched;
    }
  }
  if (activeCandidates.length > 0) {
    return activeCandidates[0]!;
  }
  const safeDefault = Array.from(ACTIVE_TARGET_MODELS).find(
    (m) => !forbiddenLower.has(m.toLowerCase()),
  );
  return safeDefault ?? "kling";
}

function isRetiredModelId(id: string, profile: ModelProfile | undefined): boolean {
  const key = id.toLowerCase();
  if (key in RETIRED_LIFECYCLE_FALLBACK) {
    return true;
  }
  return profile?.lifecycle === "retired";
}

/**
 * Stage ③: Resolves retired-model lifecycle fallbacks (`LIFECYCLE_FALLBACK`),
 * detects version gates, and builds per-element `supportSummary`.
 */
export function routeModel(
  ctx: ExpandedContext,
  registry: LexiconRegistry,
): RoutedContext {
  const msgLang = resolveMessageLanguage(ctx.input);
  const warnings = [...ctx.warnings];
  const requestedRaw = ctx.input.targetModel;
  const requestedLower = requestedRaw.toLowerCase();
  const requestedProfile = registry.getModelProfile(requestedRaw);

  let model: TargetModelId;
  let routedFromModel: string | undefined;

  const compat = ctx.specs.model_compatibility;
  const retiredFallbackFromSpec = compat?.retired_fallback_map?.[requestedRaw] ??
    compat?.retired_fallback_map?.[requestedLower];

  if (isRetiredModelId(requestedRaw, requestedProfile)) {
    const candidates = [
      ...(retiredFallbackFromSpec ? [retiredFallbackFromSpec] : []),
      ...(requestedProfile?.fallbackModels ?? []),
      ...(RETIRED_LIFECYCLE_FALLBACK[requestedLower] ?? []),
    ];
    model = pickFallbackModel(candidates, compat?.compatible_models, ctx.forbidModels);
    routedFromModel = requestedRaw;
    pushUniqueWarning(warnings, {
      code: "MODEL_RETIRED_FALLBACK",
      message: pickMsg(
        msgLang,
        `模型「${requestedRaw}」已下线（retired），已依据 LIFECYCLE_FALLBACK 自动路由至「${model}」。`,
        `Model "${requestedRaw}" is retired; automatically routed via LIFECYCLE_FALLBACK to "${model}".`,
      ),
      field: "targetModel",
    });
  } else if (isActiveTargetModel(requestedRaw)) {
    model = requestedRaw;
  } else if (isActiveTargetModel(requestedLower)) {
    model = requestedLower;
  } else {
    model = pickFallbackModel(compat?.compatible_models ?? [], undefined, ctx.forbidModels);
    routedFromModel = requestedRaw;
    pushUniqueWarning(warnings, {
      code: "UNKNOWN_MODEL_FALLBACK",
      message: pickMsg(
        msgLang,
        `未知目标模型「${requestedRaw}」，已自动回退路由至「${model}」。`,
        `Unknown targetModel "${requestedRaw}"; routed to "${model}".`,
      ),
      field: "targetModel",
    });
  }

  // Also check specs.model_compatibility.primary_routed_model if it points to a retired model
  if (compat?.primary_routed_model) {
    const primaryLower = compat.primary_routed_model.toLowerCase();
    const primaryProfile = registry.getModelProfile(compat.primary_routed_model);
    if (
      isRetiredModelId(compat.primary_routed_model, primaryProfile) &&
      primaryLower !== requestedLower
    ) {
      pushUniqueWarning(warnings, {
        code: "PRIMARY_COMPAT_MODEL_RETIRED",
        message: pickMsg(
          msgLang,
          `specs.model_compatibility.primary_routed_model「${compat.primary_routed_model}」已下线，当前改用「${model}」进行编译。`,
          `specs.model_compatibility.primary_routed_model "${compat.primary_routed_model}" is retired; compiling for "${model}".`,
        ),
        field: "specs.model_compatibility.primary_routed_model",
      });
    }
  }

  const profile = registry.getModelProfile(model);
  if (profile?.lifecycle === "deprecated") {
    pushUniqueWarning(warnings, {
      code: "MODEL_DEPRECATED",
      message: pickMsg(
        msgLang,
        `目标模型「${model}」已标记为废弃（deprecated）。`,
        `Target model "${model}" is marked deprecated.`,
      ),
      field: "targetModel",
    });
  }

  const modelVersion =
    ctx.input.modelVersion ??
    profile?.versions.find((v) => v.isDefault)?.version ??
    DEFAULT_MODEL_VERSIONS[model];

  const supportSummary: Record<string, SupportLevel> = {};
  for (const el of ctx.elements) {
    const level = el.support?.[model] ?? "prompt";
    supportSummary[el.id] = level;
  }

  return {
    ...ctx,
    warnings,
    model,
    ...(routedFromModel !== undefined ? { routedFromModel } : {}),
    modelVersion,
    ignoredParams: resolveIgnoredParams(model, modelVersion),
    ...(profile !== undefined ? { profile } : {}),
    supportSummary,
  };
}
