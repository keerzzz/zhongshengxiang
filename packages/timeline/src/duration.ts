import {
  WAN_TEXT_VIDEO,
  clampDurationDiscrete,
  clampDurationRange,
  type CompileWarning,
  type TargetModelId,
} from "@zsx/compiler";
import type { InputMode } from "@zsx/spec";

export interface DiscreteDurationRule {
  readonly kind: "discrete";
  readonly model: TargetModelId;
  readonly modality: "video";
  readonly allowedDurations: readonly number[];
  readonly defaultDurationSec: number;
  readonly lockedByReferenceAssets?: boolean | undefined;
}

export interface RangeDurationRule {
  readonly kind: "range";
  readonly model: TargetModelId;
  readonly modality: "video" | "image";
  readonly minDurationSec: number;
  readonly maxDurationSec: number;
  readonly defaultDurationSec: number;
}

export type ModelDurationRule = DiscreteDurationRule | RangeDurationRule;

export interface DurationClampOptions {
  readonly modelVersion?: string | undefined;
  readonly inputMode?: InputMode | undefined;
  readonly hasReferenceAssets?: boolean | undefined;
}

export interface ClampClipDurationResult {
  readonly durationSec: number;
  readonly clamped: boolean;
  readonly warnings: CompileWarning[];
  readonly allowedDurations?: readonly number[];
  readonly minDurationSec?: number;
  readonly maxDurationSec?: number;
}

export const MODEL_DURATION_RULES: Record<TargetModelId, ModelDurationRule> = {
  // Video discrete models
  veo: {
    kind: "discrete",
    model: "veo",
    modality: "video",
    allowedDurations: [4, 6, 8],
    defaultDurationSec: 6,
  },
  hailuo: {
    kind: "discrete",
    model: "hailuo",
    modality: "video",
    allowedDurations: [6, 10],
    defaultDurationSec: 6,
  },
  luma: {
    kind: "discrete",
    model: "luma",
    modality: "video",
    allowedDurations: [5, 10],
    defaultDurationSec: 5,
  },
  wan: {
    kind: "discrete",
    model: "wan",
    modality: "video",
    allowedDurations: [5, 10],
    defaultDurationSec: 5,
  },
  pixverse: {
    kind: "discrete",
    model: "pixverse",
    modality: "video",
    allowedDurations: [5, 8],
    defaultDurationSec: 5,
  },
  pika: {
    kind: "discrete",
    model: "pika",
    modality: "video",
    allowedDurations: [5, 10],
    defaultDurationSec: 5,
  },

  // Video continuous range models
  kling: {
    kind: "range",
    model: "kling",
    modality: "video",
    minDurationSec: 3,
    maxDurationSec: 30,
    defaultDurationSec: 5,
  },
  seedance: {
    kind: "range",
    model: "seedance",
    modality: "video",
    minDurationSec: 2,
    maxDurationSec: 30,
    defaultDurationSec: 5,
  },
  vidu: {
    kind: "range",
    model: "vidu",
    modality: "video",
    minDurationSec: 1,
    maxDurationSec: 16,
    defaultDurationSec: 5,
  },
  runway: {
    kind: "range",
    model: "runway",
    modality: "video",
    minDurationSec: 2,
    maxDurationSec: 10,
    defaultDurationSec: 5,
  },

  // Image model preview placeholder durations
  midjourney: {
    kind: "range",
    model: "midjourney",
    modality: "image",
    minDurationSec: 1,
    maxDurationSec: 10,
    defaultDurationSec: 3,
  },
  seedream: {
    kind: "range",
    model: "seedream",
    modality: "image",
    minDurationSec: 1,
    maxDurationSec: 10,
    defaultDurationSec: 3,
  },
  nano_banana: {
    kind: "range",
    model: "nano_banana",
    modality: "image",
    minDurationSec: 1,
    maxDurationSec: 10,
    defaultDurationSec: 3,
  },
  gpt_image: {
    kind: "range",
    model: "gpt_image",
    modality: "image",
    minDurationSec: 1,
    maxDurationSec: 10,
    defaultDurationSec: 3,
  },
  flux: {
    kind: "range",
    model: "flux",
    modality: "image",
    minDurationSec: 1,
    maxDurationSec: 10,
    defaultDurationSec: 3,
  },
  qwen_image: {
    kind: "range",
    model: "qwen_image",
    modality: "image",
    minDurationSec: 1,
    maxDurationSec: 10,
    defaultDurationSec: 3,
  },
};

export function getDurationRuleForModel(
  model: TargetModelId,
  options?: DurationClampOptions,
): ModelDurationRule {
  if (
    model === "wan" && options?.modelVersion === WAN_TEXT_VIDEO &&
    (options.inputMode ?? "t2v") === "t2v" && !options.hasReferenceAssets
  ) {
    return {
      kind: "range",
      model,
      modality: "video",
      minDurationSec: 2,
      maxDurationSec: 15,
      defaultDurationSec: 5,
    };
  }
  if (model === "veo" && options?.hasReferenceAssets) {
    return {
      kind: "discrete",
      model: "veo",
      modality: "video",
      allowedDurations: [8],
      defaultDurationSec: 8,
      lockedByReferenceAssets: true,
    };
  }
  return MODEL_DURATION_RULES[model];
}

export function getDefaultClipDuration(
  model: TargetModelId,
  options?: DurationClampOptions,
): number {
  return getDurationRuleForModel(model, options).defaultDurationSec;
}

/**
 * Clamps or snaps a requested clip duration to the legal tiers/range of `model`
 * by delegating directly to `@zsx/compiler`'s `clampDurationDiscrete` / `clampDurationRange`.
 * Never injects duration numbers into prompt text.
 */
export function clampClipDuration(
  requestedSec: number,
  model: TargetModelId,
  options?: DurationClampOptions,
): ClampClipDurationResult {
  const rule = getDurationRuleForModel(model, options);
  const warnings: CompileWarning[] = [];
  const finiteRequested = Number.isFinite(requestedSec) ? requestedSec : undefined;

  if (rule.kind === "discrete") {
    const durationSec = clampDurationDiscrete(
      finiteRequested,
      rule.allowedDurations,
      rule.defaultDurationSec,
      warnings,
      model,
    );
    if (finiteRequested === undefined) {
      warnings.push({
        code: "R8_DURATION_CLAMPED",
        message: `${model} clamped non-finite duration to default ${durationSec}s.`,
        field: "specs.duration_and_fps.duration_sec",
      });
    }
    return {
      durationSec,
      clamped: warnings.length > 0 || durationSec !== requestedSec,
      warnings,
      allowedDurations: rule.allowedDurations,
    };
  }

  const durationSec = clampDurationRange(
    finiteRequested,
    rule.minDurationSec,
    rule.maxDurationSec,
    rule.defaultDurationSec,
    warnings,
    model,
  );
  if (finiteRequested === undefined) {
    warnings.push({
      code: "R8_DURATION_CLAMPED",
      message: `${model} clamped non-finite duration to default ${durationSec}s.`,
      field: "specs.duration_and_fps.duration_sec",
    });
  } else if (durationSec !== finiteRequested && warnings.length === 0) {
    warnings.push({
      code: "R8_DURATION_CLAMPED",
      message: `${model} rounded fractional duration ${finiteRequested}s to ${durationSec}s.`,
      field: "specs.duration_and_fps.duration_sec",
    });
  }
  return {
    durationSec,
    clamped: warnings.length > 0 || durationSec !== requestedSec,
    warnings,
    minDurationSec: rule.minDurationSec,
    maxDurationSec: rule.maxDurationSec,
  };
}

/**
 * Clamps keyframe offset into `[0, durationSec]` rounded to two decimal places.
 */
export function clampKeyframeOffset(timeOffsetSec: number, durationSec: number): number {
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    return 0;
  }
  if (!Number.isFinite(timeOffsetSec) || timeOffsetSec <= 0) {
    return 0;
  }
  const bounded = Math.min(timeOffsetSec, durationSec);
  return Math.round(bounded * 100) / 100;
}
