import {
  clampAspectRatio,
  clampDurationDiscrete,
  collectNormalizedSlots,
  resolvePromptLanguage,
} from "../pipeline/rules.js";
import { resolveMessageLanguage } from "../pipeline/helpers.js";
import type { CompileWarning, ModelAdapter, RoutedContext } from "../types.js";
import { buildAudioParts, finalizePromptSections, joinNonEmpty } from "./shared.js";

const VEO_ASPECT_RATIOS = ["16:9", "9:16"] as const;

export const veoAdapter: ModelAdapter = {
  id: "veo",
  modality: "video",
  defaultVersion: "3.1",
  preferredLanguage: "en",
  maxLengthChars: 2000,
  negativeMode: "dedicated_field",
  supportsAudio: true,
  supportsMultiShot: false,

  render(ctx: RoutedContext) {
    const warnings: CompileWarning[] = [...ctx.warnings];
    const msgLang = resolveMessageLanguage(ctx.input);
    const lang = resolvePromptLanguage("en", ctx);
    const slots = collectNormalizedSlots(
      ctx,
      lang,
      "dedicated_field",
      { supportsAudio: true },
      warnings,
    );

    const hasRefImages = (ctx.input.canonicalOverrides?.references ?? []).some(
      (r) => r.role === "reference_image",
    );
    const durationSeconds = hasRefImages
      ? clampDurationDiscrete(ctx.specs.duration_and_fps?.duration_sec, [8], 8, warnings, "veo", msgLang)
      : clampDurationDiscrete(
          ctx.specs.duration_and_fps?.duration_sec,
          [4, 6, 8],
          6,
          warnings,
          "veo",
          msgLang,
        );

    const ratioClamp = clampAspectRatio(
      ctx.specs.aspect_ratio,
      VEO_ASPECT_RATIOS,
      "16:9",
      warnings,
      "veo",
      msgLang,
    );

    const cinematography = joinNonEmpty(
      [
        ...slots.shot,
        ...slots.angle,
        ...slots.cameraMove,
        ...slots.lens,
        ...slots.speed,
        ...slots.edit,
        ratioClamp.compositionHint ?? "",
      ],
      ", ",
    );
    const subjectActionContext = joinNonEmpty(
      [
        joinNonEmpty(slots.referencesText, " "),
        joinNonEmpty([...slots.subject, ...slots.look], " "),
        joinNonEmpty(slots.action, ", "),
        joinNonEmpty([...slots.scene, ...slots.era, ...slots.timeWeather], ", "),
        slots.freeText,
      ],
      " ",
    );
    const styleAmbiance = joinNonEmpty(
      [
        ...slots.lighting,
        ...slots.color,
        ...slots.style,
        ...slots.texture,
        ...slots.fx,
        ...slots.other,
        ...slots.positiveAnchors,
      ],
      ", ",
    );

    const audio = buildAudioParts(slots, ctx, "en");
    const audioLines = joinNonEmpty(
      [
        ...audio.dialogue,
        audio.sfx.length > 0 ? `SFX: ${joinNonEmpty(audio.sfx, ", ")}` : "",
        audio.ambience.length > 0 ? `Ambient noise: ${joinNonEmpty(audio.ambience, ", ")}` : "",
        audio.music || "No music",
      ],
      ". ",
    );

    const prompt = finalizePromptSections(
      [
        { priority: 1, text: cinematography ? `${cinematography}.` : "" },
        { priority: 1, text: subjectActionContext ? `${subjectActionContext}.` : "" },
        { priority: 2, text: styleAmbiance ? `${styleAmbiance}.` : "" },
        { priority: 2, text: audioLines ? `${audioLines}.` : "" },
      ],
      " ",
      2000,
      warnings,
      "veo",
      false,
      msgLang,
    );

    const rawVer = ctx.modelVersion.trim();
    const matchedMajorMinor = /\b(\d+\.\d+)\b/.exec(rawVer)?.[1];
    const veoModelId = /^veo-\d/i.test(rawVer)
      ? rawVer
      : `veo-${matchedMajorMinor ?? "3.1"}-generate-001`;

    const negativePrompt = slots.negativeItems[0];
    const params: Record<string, unknown> = {
      model: veoModelId,
      aspectRatio: ratioClamp.ratio,
      durationSeconds,
      resolution: ctx.specs.resolution_and_quality?.resolution ?? "1080p",
      ...(negativePrompt !== undefined ? { negativePrompt } : {}),
      ...(ctx.specs.seed !== undefined ? { seed: ctx.specs.seed } : {}),
    };

    return {
      prompt,
      ...(negativePrompt !== undefined ? { negative: negativePrompt } : {}),
      params,
      warnings,
    };
  },
};
