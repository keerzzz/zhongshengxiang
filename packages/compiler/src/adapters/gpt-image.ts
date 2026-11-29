import type { ModelAdapter, RoutedContext } from "../types.js";
import { renderImageAdapter } from "./shared.js";

const GPT_IMAGE_RATIOS = ["1:1", "3:2", "2:3", "16:9", "9:16"] as const;

function mapGptImageSize(ratio: string): string {
  if (ratio === "9:16" || ratio === "2:3") return "1024x1536";
  if (ratio === "16:9" || ratio === "3:2") return "1536x1024";
  return "1024x1024";
}

export const gptImageAdapter: ModelAdapter = {
  id: "gpt_image",
  modality: "image",
  defaultVersion: "1.5",
  preferredLanguage: "en",
  maxLengthChars: 4000,
  negativeMode: "positive_rewrite",
  supportsAudio: false,
  supportsMultiShot: false,

  render(ctx: RoutedContext) {
    return renderImageAdapter(ctx, {
      id: "gpt_image",
      modelTag: "gpt-image-1.5",
      preferredLanguage: "en",
      maxLengthChars: 4000,
      negativeMode: "positive_rewrite",
      allowedRatios: GPT_IMAGE_RATIOS,
      defaultRatio: "1:1",
      buildParams: (routedCtx, ratio) => ({
        model: "gpt-image-1.5",
        size: mapGptImageSize(ratio),
        quality: routedCtx.specs.resolution_and_quality?.quality_tier ?? "high",
        ...(routedCtx.specs.seed !== undefined ? { seed: routedCtx.specs.seed } : {}),
      }),
    });
  },
};
