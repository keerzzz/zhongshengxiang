import type { ModelAdapter, RoutedContext } from "../types.js";
import { renderImageAdapter } from "./shared.js";

const FLUX_RATIOS = ["1:1", "16:9", "9:16", "4:3", "3:4", "21:9", "3:2", "2:3"] as const;

export const fluxAdapter: ModelAdapter = {
  id: "flux",
  modality: "image",
  defaultVersion: "pro-1.1",
  preferredLanguage: "en",
  maxLengthChars: 4000,
  negativeMode: "positive_rewrite",
  supportsAudio: false,
  supportsMultiShot: false,

  render(ctx: RoutedContext) {
    return renderImageAdapter(ctx, {
      id: "flux",
      modelTag: "flux-pro-1.1",
      preferredLanguage: "en",
      maxLengthChars: 4000,
      negativeMode: "positive_rewrite",
      allowedRatios: FLUX_RATIOS,
      defaultRatio: "16:9",
      buildParams: (routedCtx, ratio) => ({
        model: "flux-pro-1.1",
        aspect_ratio: ratio,
        output_format: "png",
        ...(routedCtx.specs.seed !== undefined ? { seed: routedCtx.specs.seed } : {}),
      }),
    });
  },
};
