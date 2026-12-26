import type { ModelAdapter, RoutedContext } from "../types.js";
import { renderImageAdapter, resolvePixelSize } from "./shared.js";

export const QWEN_TEXT_IMAGE = "qwen-image-2.0-pro-2026-04-22";

const QWEN_IMAGE_RATIOS = ["1:1", "16:9", "9:16", "4:3", "3:4"] as const;

export const qwenImageAdapter: ModelAdapter = {
  id: "qwen_image",
  modality: "image",
  defaultVersion: "max",
  preferredLanguage: "zh",
  maxLengthChars: 4000,
  negativeMode: "dedicated_field",
  supportsAudio: false,
  supportsMultiShot: false,

  render(ctx: RoutedContext) {
    const model = ctx.modelVersion === QWEN_TEXT_IMAGE ? QWEN_TEXT_IMAGE : "qwen-image-max";
    return renderImageAdapter(ctx, {
      id: "qwen_image",
      modelTag: model,
      preferredLanguage: "zh",
      maxLengthChars: 4000,
      negativeMode: "dedicated_field",
      allowedRatios: QWEN_IMAGE_RATIOS,
      defaultRatio: "9:16",
      buildParams: (routedCtx, ratio, slots) => ({
        model,
        size: resolvePixelSize(ratio, routedCtx.specs.resolution_and_quality?.resolution, "*"),
        prompt_extend: false,
        ...(slots.negativeItems[0] !== undefined
          ? { negative_prompt: slots.negativeItems[0] }
          : {}),
        ...(routedCtx.specs.seed !== undefined ? { seed: routedCtx.specs.seed } : {}),
      }),
    });
  },
};
