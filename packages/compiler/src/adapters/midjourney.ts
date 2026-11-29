import type { ModelAdapter, RoutedContext } from "../types.js";
import { renderImageAdapter } from "./shared.js";

const MIDJOURNEY_RATIOS = ["1:1", "16:9", "9:16", "4:3", "3:4", "21:9", "3:2", "2:3"] as const;

export const midjourneyAdapter: ModelAdapter = {
  id: "midjourney",
  modality: "image",
  defaultVersion: "v7",
  preferredLanguage: "en",
  maxLengthChars: 4000,
  negativeMode: "cli_flag_no",
  supportsAudio: false,
  supportsMultiShot: false,

  render(ctx: RoutedContext) {
    return renderImageAdapter(ctx, {
      id: "midjourney",
      modelTag: "midjourney-v7",
      preferredLanguage: "en",
      maxLengthChars: 4000,
      negativeMode: "cli_flag_no",
      allowedRatios: MIDJOURNEY_RATIOS,
      defaultRatio: "16:9",
      buildParams: (routedCtx, ratio, slots) => {
        const cliFlags: string[] = [`--ar ${ratio}`, "--v 7"];
        if (routedCtx.specs.seed !== undefined) {
          cliFlags.push(`--seed ${routedCtx.specs.seed}`);
        }
        if (slots.negativeItems.length > 0) {
          cliFlags.push(`--no ${slots.negativeItems.join(", ")}`);
        }
        return {
          model: "midjourney-v7",
          aspect_ratio: ratio,
          cli_flags: cliFlags,
          cli_flags_string: cliFlags.join(" "),
          ...(routedCtx.specs.seed !== undefined ? { seed: routedCtx.specs.seed } : {}),
        };
      },
    });
  },
};
