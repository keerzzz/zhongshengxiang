import type { ModelAdapter, RoutedContext } from "../types.js";
import { renderImageAdapter, resolvePixelSize } from "./shared.js";

const SEEDREAM_RATIOS = ["1:1", "16:9", "9:16", "4:3", "3:4", "21:9", "3:2", "2:3"] as const;

export const seedreamAdapter: ModelAdapter = {
  id: "seedream",
  modality: "image",
  defaultVersion: "4.0",
  preferredLanguage: "zh",
  maxLengthChars: 4000,
  negativeMode: "dedicated_field",
  supportsAudio: false,
  supportsMultiShot: false,

  render(ctx: RoutedContext) {
    return renderImageAdapter(ctx, {
      id: "seedream",
      modelTag: "seedream-4.0",
      preferredLanguage: "zh",
      maxLengthChars: 4000,
      negativeMode: "dedicated_field",
      allowedRatios: SEEDREAM_RATIOS,
      defaultRatio: "9:16",
      buildParams: (routedCtx, ratio, slots) => ({
        model: "seedream-4.0",
        aspect_ratio: ratio,
        size: resolvePixelSize(ratio, routedCtx.specs.resolution_and_quality?.resolution, "x"),
        watermark: false,
        ...(slots.negativeItems[0] ? { negative_prompt: slots.negativeItems[0] } : {}),
        ...(routedCtx.specs.seed !== undefined ? { seed: routedCtx.specs.seed } : {}),
      }),
    });
  },
};
