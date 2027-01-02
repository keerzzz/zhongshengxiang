import {
  clampAspectRatio,
  clampVersionedDuration,
  collectNormalizedSlots,
  resolvePromptLanguage,
} from "../pipeline/rules.js";
import { elementMatchesToken, resolveMessageLanguage } from "../pipeline/helpers.js";
import type { CompileWarning, ModelAdapter, RoutedContext } from "../types.js";
import {
  TEMPLATE_AMBIENCE,
  buildAudioParts,
  collectModelParamBindings,
  finalizePromptSections,
  joinNonEmpty,
  markNativeSupport,
  resolvePromptLengthLimit,
  templateAmbienceWarning,
} from "./shared.js";

const HAILUO_H3_RATIOS = ["adaptive", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16"] as const;

const HAILUO_BRACKET_WHITELIST = new Set<string>([
  "[Truck left]",
  "[Truck right]",
  "[Pan left]",
  "[Pan right]",
  "[Push in]",
  "[Pull out]",
  "[Pedestal up]",
  "[Pedestal down]",
  "[Tilt up]",
  "[Tilt down]",
  "[Zoom in]",
  "[Zoom out]",
  "[Shake]",
  "[Tracking shot]",
  "[Static shot]",
  "[左移]",
  "[右移]",
  "[左摇]",
  "[右摇]",
  "[推进]",
  "[拉远]",
  "[上升]",
  "[下降]",
  "[上摇]",
  "[下摇]",
  "[变焦推近]",
  "[变焦拉远]",
  "[晃动]",
  "[跟随]",
  "[固定]",
]);

function extractHailuoBracketCommands(ctx: RoutedContext): string[] {
  const bindings = collectModelParamBindings(ctx.elements, "hailuo");
  const cmds: string[] = [];
  for (const b of bindings) {
    if (typeof b === "string" && HAILUO_BRACKET_WHITELIST.has(b.trim())) {
      cmds.push(b.trim());
    }
  }
  return cmds.slice(0, 3);
}

export const hailuoAdapter: ModelAdapter = {
  id: "hailuo",
  modality: "video",
  defaultVersion: "H3",
  preferredLanguage: "en",
  maxLengthChars: 7000,
  negativeMode: "inline_selective",
  supportsAudio: true,
  supportsMultiShot: true,

  render(ctx: RoutedContext) {
    const warnings: CompileWarning[] = [...ctx.warnings];
    const msgLang = resolveMessageLanguage(ctx.input);
    const is23 = ctx.ignoredParams.includes("audio");

    const lang = resolvePromptLanguage(hailuoAdapter.preferredLanguage, ctx);
    if (is23) {
      const slots = collectNormalizedSlots(
        ctx,
        lang,
        "inline_selective",
        { supportsAudio: false },
        warnings,
      );
      const duration = clampVersionedDuration("hailuo", ctx, warnings, msgLang);
      const cmds = extractHailuoBracketCommands(ctx);
      const bracketSuffix = cmds.length > 0 ? cmds.join("") : "";

      const prompt = finalizePromptSections(
        [
          { priority: 2, text: joinNonEmpty(slots.referencesText, "；") },
          { priority: 2, text: joinNonEmpty([...slots.style, ...slots.texture], "，") },
          { priority: 2, text: joinNonEmpty([...slots.scene, ...slots.era, ...slots.timeWeather], "，") },
          {
            priority: 1,
            text: `${joinNonEmpty([...slots.subject, ...slots.look, ...slots.action], "")}${bracketSuffix}`,
          },
          {
            priority: 3,
            text: joinNonEmpty(
              [
                ...slots.shot,
                ...slots.angle,
                ...slots.lens,
                ...slots.speed,
                ...slots.edit,
                ...slots.lighting,
                ...slots.color,
                ...slots.fx,
                ...slots.other,
              ],
              "，",
            ),
          },
          { priority: 2, text: joinNonEmpty([...slots.positiveAnchors, slots.freeText, ...slots.inlineExclusions], "，") },
        ],
        "，",
        resolvePromptLengthLimit(ctx, hailuoAdapter.maxLengthChars),
        warnings,
        "hailuo",
        false,
        msgLang,
      );

      return {
        prompt,
        params: {
          model: "MiniMax-Hailuo-2.3",
          duration,
          resolution: ctx.specs.resolution_and_quality?.resolution ?? "1080P",
          prompt_optimizer: false,
        },
        warnings,
        supportSummary: markNativeSupport(ctx, (el) =>
          typeof el.api_param_bindings?.["hailuo"] === "string" &&
          HAILUO_BRACKET_WHITELIST.has(el.api_param_bindings["hailuo"].trim()),
        ),
      };
    }

    // MiniMax H3 (default) — 3-field English output, NO D4 duration/ratio inside prompt text!
    const slots = collectNormalizedSlots(
      ctx,
      lang,
      "inline_selective",
      { supportsAudio: true },
      warnings,
    );

    const duration = clampVersionedDuration("hailuo", ctx, warnings, msgLang);
    const ratioClamp = clampAspectRatio(
      ctx.specs.aspect_ratio,
      HAILUO_H3_RATIOS,
      "16:9",
      warnings,
      "hailuo",
      msgLang,
    );

    const audio = buildAudioParts(slots, ctx, "en");
    const shotHeader = joinNonEmpty(
      [
        ...slots.shot,
        ...slots.angle,
        ...slots.lens,
        ratioClamp.compositionHint ?? "",
      ],
      ", ",
    );

    const multimodalBody =
      slots.segmentsText.length > 0
        ? joinNonEmpty(
            [
              joinNonEmpty(slots.referencesText, " "),
              joinNonEmpty([...slots.style, ...slots.texture], ", "),
              joinNonEmpty([...slots.scene, ...slots.era, ...slots.timeWeather, ...slots.lighting, ...slots.color], ", "),
              ...slots.segmentsText,
              ...audio.dialogue,
            ],
            " ",
          )
        : joinNonEmpty(
            [
              joinNonEmpty(slots.referencesText, " "),
              joinNonEmpty([...slots.style, ...slots.texture], ", "),
              joinNonEmpty([...slots.scene, ...slots.era, ...slots.timeWeather, ...slots.lighting, ...slots.color], ", "),
              shotHeader ? `[Shot 1] ${shotHeader}.` : "[Shot 1]",
              joinNonEmpty([...slots.subject, ...slots.look], " "),
              joinNonEmpty(slots.action, ", "),
              joinNonEmpty([...slots.cameraMove, ...slots.speed, ...slots.edit], ", "),
              joinNonEmpty([...slots.fx, ...slots.other, ...slots.positiveAnchors], ", "),
              slots.freeText,
              ...audio.dialogue,
              ...slots.inlineExclusions,
            ],
            " ",
          );

    const soundscape = joinNonEmpty([...audio.ambience, ...audio.sfx], "; ");
    const musicText = audio.music || "N/A";

    const prompt = finalizePromptSections(
      [
        { priority: 1, text: `integrated_multimodal_description: ${multimodalBody}` },
        { priority: 2, text: soundscape ? `overall_soundscape: ${soundscape}` : TEMPLATE_AMBIENCE.hailuo },
        { priority: 3, text: `non_diegetic_music: ${musicText}` },
      ],
      "\n",
      resolvePromptLengthLimit(ctx, hailuoAdapter.maxLengthChars),
      warnings,
      "hailuo",
      false,
      msgLang,
    );

    if (!soundscape && prompt.includes(TEMPLATE_AMBIENCE.hailuo)) {
      warnings.push(templateAmbienceWarning(ctx));
    }
    return {
      prompt,
      params: {
        model: "MiniMax-H3",
        duration,
        ratio: ratioClamp.ratio,
        resolution: ctx.specs.resolution_and_quality?.resolution ?? "1080p",
      },
      warnings,
      supportSummary: markNativeSupport(ctx, (el) =>
        elementMatchesToken(el, "D3.MOVE.STATIC.locked"),
      ),
    };
  },
};
