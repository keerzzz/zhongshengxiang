import {
  clampAspectRatio,
  clampVersionedDuration,
  collectNormalizedSlots,
  resolvePromptLanguage,
} from "../pipeline/rules.js";
import { resolveMessageLanguage } from "../pipeline/helpers.js";
import type { CompileWarning, ModelAdapter, RoutedContext } from "../types.js";
import {
  TEMPLATE_AMBIENCE,
  buildAudioParts,
  collectModelParamBindings,
  finalizePromptSections,
  joinNonEmpty,
  templateAmbienceWarning,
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

    const duration = clampVersionedDuration("pika", ctx, warnings, msgLang);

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
        joinNonEmpty(slots.referencesText, " "),
        joinNonEmpty([...slots.style, ...slots.texture], ", "),
        joinNonEmpty([...slots.scene, ...slots.era, ...slots.timeWeather, ...slots.lighting, ...slots.color], ", "),
        joinNonEmpty([...slots.subject, ...slots.look, ...slots.action], " "),
        joinNonEmpty([...slots.fx, ...slots.speed, ...slots.other, ...slots.positiveAnchors, slots.freeText], ", "),
      ],
      ". ",
    );

    const cameraLine = joinNonEmpty(
      [
        ...slots.shot,
        ...slots.angle,
        ...slots.cameraMove,
        ...slots.lens,
        ...slots.edit,
        ratioClamp.compositionHint ?? "",
      ],
      ", ",
    );

    const sections: Array<{ readonly priority: number; readonly text: string }> = [
      { priority: 1, text: sceneLine },
      { priority: 1, text: slots.segmentsText.length > 0 ? slots.segmentsText.join("\n") : cameraLine },
    ];

    let usesTemplateAmbience = false;
    if (!isPika25) {
      const audio = buildAudioParts(slots, ctx, "en");
      for (const d of audio.dialogue) {
        sections.push({ priority: 1, text: d });
      }
      const soundLine = joinNonEmpty([...audio.ambience, ...audio.sfx], ", ");
      usesTemplateAmbience = !soundLine;
      sections.push({
        priority: 2,
        text: soundLine ? `Sound: ${soundLine}.` : TEMPLATE_AMBIENCE.pika,
      });
      sections.push({
        priority: 2,
        text: `Music: ${audio.music || "No music."}`,
      });
      sections.push({
        priority: 2,
        text: joinNonEmpty([
          "No subtitles. No other text.",
          ...slots.inlineExclusions.filter((clause) => clause !== "No subtitles"),
        ], " "),
      });
    } else if (slots.inlineExclusions.length > 0) {
      sections.push({ priority: 2, text: joinNonEmpty(slots.inlineExclusions, ". ") });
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

    if (usesTemplateAmbience && prompt.includes(TEMPLATE_AMBIENCE.pika)) {
      warnings.push(templateAmbienceWarning(ctx));
    }
    const pikaffectBindings = collectModelParamBindings(ctx.elements, "pika", ctx.recipes);
    let pikaffect: unknown;
    for (const b of pikaffectBindings) {
      if (typeof b === "object" && b !== null && "pikaffect" in b) {
        pikaffect = (b as Record<string, unknown>)["pikaffect"];
        break;
      }
    }
    if (pikaffect === undefined) {
      for (const r of ctx.recipes) {
        const tpl = r.native_templates?.["pika"];
        if (tpl && typeof tpl === "object" && tpl.template_name) {
          pikaffect = tpl.template_name;
          break;
        }
      }
    }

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
