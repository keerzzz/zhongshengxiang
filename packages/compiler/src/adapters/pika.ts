import {
  clampAspectRatio,
  clampDurationDiscrete,
  clampDurationRange,
  collectNormalizedSlots,
  resolvePromptLanguage,
} from "../pipeline/rules.js";
import { resolveMessageLanguage } from "../pipeline/helpers.js";
import type { CompileWarning, ModelAdapter, RoutedContext } from "../types.js";
import {
  buildAudioParts,
  collectModelParamBindings,
  finalizePromptSections,
  joinNonEmpty,
} from "./shared.js";

const PIKA_ASPECT_RATIOS = ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"] as const;

export const pikaAdapter: ModelAdapter = {
  id: "pika",
  modality: "video",
  defaultVersion: "H3-Flex",
  preferredLanguage: "en",
  maxLengthChars: 4000,
  negativeMode: "inline_selective",
  supportsAudio: true,
  supportsMultiShot: true,

  render(ctx: RoutedContext) {
    const warnings: CompileWarning[] = [...ctx.warnings];
    const msgLang = resolveMessageLanguage(ctx.input);
    const lang = resolvePromptLanguage("en", ctx);
    const isPika25 = ctx.ignoredParams.includes("audio");
    const slots = collectNormalizedSlots(
      ctx,
      lang,
      "inline_selective",
      { supportsAudio: !isPika25 },
      warnings,
    );

    const duration = isPika25
      ? clampDurationDiscrete(ctx.specs.duration_and_fps?.duration_sec, [5, 10], 5, warnings, "pika", msgLang)
      : clampDurationRange(ctx.specs.duration_and_fps?.duration_sec, 5, 15, 5, warnings, "pika", msgLang);

    const ratioClamp = clampAspectRatio(
      ctx.specs.aspect_ratio,
      PIKA_ASPECT_RATIOS,
      "16:9",
      warnings,
      "pika",
      msgLang,
    );

    const sceneLine = joinNonEmpty(
      [
        joinNonEmpty(slots.style, ", "),
        joinNonEmpty([...slots.scene, ...slots.timeWeather, ...slots.lighting, ...slots.color], ", "),
        joinNonEmpty([...slots.subject, ...slots.look, ...slots.action], " "),
        joinNonEmpty([...slots.fx, ...slots.positiveAnchors, slots.freeText], ", "),
      ],
      ". ",
    );

    const cameraLine = joinNonEmpty(
      [...slots.shot, ...slots.angle, ...slots.cameraMove, ...slots.lens, ratioClamp.compositionHint ?? ""],
      ", ",
    );

    const sections: Array<{ readonly priority: number; readonly text: string }> = [
      { priority: 1, text: sceneLine },
      { priority: 1, text: slots.segmentsText.length > 0 ? slots.segmentsText.join("\n") : cameraLine },
    ];

    if (!isPika25) {
      const audio = buildAudioParts(slots, ctx, "en");
      for (const d of audio.dialogue) {
        sections.push({ priority: 1, text: d });
      }
      const soundLine = joinNonEmpty([...audio.ambience, ...audio.sfx], ", ");
      sections.push({
        priority: 2,
        text: `Sound: ${soundLine || "subtle natural ambience"}.`,
      });
      sections.push({
        priority: 2,
        text: `Music: ${audio.music || "No music."}`,
      });
      sections.push({ priority: 2, text: "No subtitles. No other text." });
    }

    const prompt = finalizePromptSections(
      sections,
      "\n",
      4000,
      warnings,
      "pika",
      false,
      msgLang,
    );

    const pikaffectBindings = collectModelParamBindings(ctx.elements, "pika");
    const pikaffect =
      typeof pikaffectBindings[0] === "object" && pikaffectBindings[0] !== null
        ? (pikaffectBindings[0] as Record<string, unknown>)["pikaffect"]
        : undefined;

    return {
      prompt,
      params: {
        model: isPika25 ? "pika-2.5" : "pika-h3-flex",
        duration,
        aspect_ratio: ratioClamp.ratio,
        resolution: ctx.specs.resolution_and_quality?.resolution ?? "1080p",
        ...(pikaffect !== undefined ? { pikaffect } : {}),
      },
      warnings,
    };
  },
};
