import { pickMsg, resolveMessageLanguage } from "../pipeline/helpers.js";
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
    const result = renderImageAdapter(ctx, {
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
    const ratio = ctx.specs.aspect_ratio;
    const size = result.params.size;
    if ((ratio === "9:16" && size === "1024x1536") || (ratio === "16:9" && size === "1536x1024")) {
      result.warnings?.push({
        code: "GPT_IMAGE_SIZE_MAPPED",
        message: pickMsg(resolveMessageLanguage(ctx.input),
          `GPT Image 将 ${ratio} 映射为 ${size}，实际画幅为 ${ratio === "9:16" ? "2:3" : "3:2"}。`,
          `GPT Image maps ${ratio} to ${size}, which has an aspect ratio of ${ratio === "9:16" ? "2:3" : "3:2"}.`,
        ),
        field: "specs.aspect_ratio",
      });
    }
    return result;
  },
};
