import type { ModelAdapter, RoutedContext } from "../types.js";
import { renderImageAdapter } from "./shared.js";

const NANO_BANANA_RATIOS = ["1:1", "16:9", "9:16", "4:3", "3:4", "21:9", "3:2", "2:3"] as const;

export const nanoBananaAdapter: ModelAdapter = {
  id: "nano_banana",
  modality: "image",
  defaultVersion: "2.0",
  preferredLanguage: "en",
  maxLengthChars: 4000,
  negativeMode: "positive_rewrite",
  supportsAudio: false,
  supportsMultiShot: false,

  render(ctx: RoutedContext) {
    return renderImageAdapter(ctx, {
      id: "nano_banana",
      modelTag: "nano-banana",
      preferredLanguage: "en",
      maxLengthChars: 4000,
      negativeMode: "positive_rewrite",
      allowedRatios: NANO_BANANA_RATIOS,
      defaultRatio: "16:9",
      buildParams: (routedCtx, ratio) => ({
        model: "nano-banana",
        aspectRatio: ratio,
        imageSize: routedCtx.specs.resolution_and_quality?.resolution ?? "2k",
        ...(routedCtx.specs.seed !== undefined ? { seed: routedCtx.specs.seed } : {}),
      }),
    });
  },
};
