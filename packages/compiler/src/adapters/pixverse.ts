import {
  clampAspectRatio,
  clampDurationDiscrete,
  clampDurationRange,
  collectNormalizedSlots,
  resolvePromptLanguage,
} from "../pipeline/rules.js";
import { pickMsg, pushUniqueWarning, resolveMessageLanguage } from "../pipeline/helpers.js";
import type { CompileWarning, ModelAdapter, RoutedContext } from "../types.js";
import {
  buildAudioParts,
  collectModelParamBindings,
  detectStyleEnum,
  finalizePromptSections,
  joinNonEmpty,
  markNativeSupport,
} from "./shared.js";

const PIXVERSE_V6_RATIOS = ["16:9", "9:16", "4:3", "3:4", "1:1", "2:3", "3:2", "21:9"] as const;
const PIXVERSE_V5_RATIOS = ["16:9", "9:16", "4:3", "3:4", "1:1"] as const;

const PIXVERSE_CAMERA_ENUM = new Set<string>([
  "horizontal_left",
  "horizontal_right",
  "vertical_up",
  "vertical_down",
  "zoom_in",
  "zoom_out",
  "crane_up",
  "quickly_zoom_in",
  "quickly_zoom_out",
  "smooth_zoom_in",
  "camera_rotation",
  "robo_arm",
  "super_dolly_out",
  "whip_pan",
  "hitchcock",
  "left_follow",
  "right_follow",
  "pan_left",
  "pan_right",
  "fix_bg",
]);

function extractPixverseCameraMove(ctx: RoutedContext): string | undefined {
  const fromSpec = ctx.specs.model_compatibility?.api_feature_bindings?.["camera_movement"];
  if (typeof fromSpec === "string" && PIXVERSE_CAMERA_ENUM.has(fromSpec)) {
    return fromSpec;
  }
  const bindings = collectModelParamBindings(ctx.elements, "pixverse", ctx.recipes);
  for (const b of bindings) {
    if (typeof b === "string") {
      const m = /camera_movement=([a-z0-9_]+)/.exec(b);
      if (m?.[1] && PIXVERSE_CAMERA_ENUM.has(m[1])) {
        return m[1];
      }
    } else if (typeof b === "object" && b !== null) {
      const cam = (b as Record<string, unknown>)["camera_movement"];
      if (typeof cam === "string" && PIXVERSE_CAMERA_ENUM.has(cam)) {
        return cam;
      }
    }
  }
  return undefined;
}

export const pixverseAdapter: ModelAdapter = {
  id: "pixverse",
  modality: "video",
  defaultVersion: "V6",
  preferredLanguage: "en",
  maxLengthChars: 5000,
  negativeMode: "dedicated_field",
  supportsAudio: true,
  supportsMultiShot: true,

  render(ctx: RoutedContext) {
    const warnings: CompileWarning[] = [...ctx.warnings];
    const msgLang = resolveMessageLanguage(ctx.input);
    const lang = resolvePromptLanguage("en", ctx);
    const ignoresNegative = ctx.ignoredParams.includes("negative_prompt");
    const slots = collectNormalizedSlots(
      ctx,
      lang,
      "dedicated_field",
      { supportsAudio: true, ignoreNegativeField: ignoresNegative },
      warnings,
    );

    if (ignoresNegative && (ctx.input.canonicalOverrides?.negativeHints?.length ?? 0) > 0) {
      pushUniqueWarning(warnings, {
        code: "PIXVERSE_V6_NEGATIVE_TO_POSITIVE",
        message: pickMsg(
          msgLang,
          "PixVerse V6/C1 不支持 negative_prompt 参数，已将负面约束自动改写为正向画面描述。",
          "PixVerse V6/C1 ignores negative_prompt; negative constraints were converted to positive anchors.",
        ),
        field: "negativeHints",
      });
    }

    const duration = ignoresNegative
      ? clampDurationRange(ctx.specs.duration_and_fps?.duration_sec, 1, 15, 5, warnings, "pixverse", msgLang)
      : clampDurationDiscrete(
          ctx.specs.duration_and_fps?.duration_sec,
          [5, 8, 10],
          5,
          warnings,
          "pixverse",
          msgLang,
        );

    const ratioClamp = clampAspectRatio(
      ctx.specs.aspect_ratio,
      ignoresNegative ? PIXVERSE_V6_RATIOS : PIXVERSE_V5_RATIOS,
      "16:9",
      warnings,
      "pixverse",
      msgLang,
    );

    const styleEnum = detectStyleEnum(ctx.elements);
    const cameraMoveEnum = extractPixverseCameraMove(ctx);
    const audio = buildAudioParts(slots, ctx, "en");
    const sfxContent = joinNonEmpty([...audio.sfx, ...audio.ambience], ", ");

    const prompt = finalizePromptSections(
      [
        { priority: 2, text: joinNonEmpty(slots.referencesText, ". ") },
        { priority: 2, text: joinNonEmpty(slots.style, ", ") },
        {
          priority: 1,
          text: joinNonEmpty(
            [
              joinNonEmpty([...slots.subject, ...slots.look], " "),
              joinNonEmpty(slots.action, ", "),
              slots.scene.length + slots.era.length > 0
                ? `in ${joinNonEmpty([...slots.era, ...slots.scene], ", ")}`
                : "",
              joinNonEmpty(slots.timeWeather, ", "),
            ],
            " ",
          ),
        },
        {
          priority: 1,
          text: joinNonEmpty(
            [...slots.shot, ...slots.angle, ...slots.lens, ...slots.cameraMove, ...slots.speed, ...slots.edit],
            ", ",
          ),
        },
        {
          priority: 3,
          text: joinNonEmpty(
            [
              ...slots.lighting,
              ...slots.color,
              ...slots.fx,
              ...slots.other,
              ...slots.texture,
              ratioClamp.compositionHint ?? "",
            ],
            ", ",
          ),
        },
        { priority: 2, text: joinNonEmpty([...slots.positiveAnchors, slots.freeText], ", ") },
        {
          priority: 2,
          text: joinNonEmpty([...audio.dialogue, sfxContent, audio.music], ", "),
        },
      ],
      ". ",
      5000,
      warnings,
      "pixverse",
      false,
      msgLang,
    );

    const negative = !ignoresNegative ? slots.negativeItems[0] : undefined;
    const pixVerMatch = /\b(v6(?:-max)?|c1|v5(?:\.\d+)?|v4(?:\.\d+)?)\b/i.exec(ctx.modelVersion);
    const pixModelId = ignoresNegative
      ? (pixVerMatch?.[1]?.toLowerCase() ?? "v6")
      : (pixVerMatch?.[1]?.toLowerCase() ?? ctx.modelVersion);
    const params: Record<string, unknown> = {
      model: pixModelId,
      duration,
      aspect_ratio: ratioClamp.ratio,
      quality: ctx.specs.resolution_and_quality?.resolution ?? "1080p",
      ...(styleEnum !== undefined ? { style: styleEnum } : {}),
      ...(cameraMoveEnum !== undefined ? { camera_movement: cameraMoveEnum } : {}),
      generate_audio_switch: ctx.specs.audio_track_spec?.enabled ?? true,
      ...(sfxContent ? { sound_effect_switch: true, sound_effect_content: sfxContent } : {}),
      ...(slots.segmentsText.length > 1 ? { generate_multi_clip_switch: true } : {}),
      ...(negative !== undefined ? { negative_prompt: negative } : {}),
      ...(ctx.specs.seed !== undefined ? { seed: ctx.specs.seed } : {}),
    };

    const supportSummary = markNativeSupport(
      ctx,
      (el) =>
        (styleEnum !== undefined && el.field === "3.1_art_style") ||
        (cameraMoveEnum !== undefined && el.id.startsWith("D3.MOVE.")),
    );

    return {
      prompt,
      ...(negative !== undefined ? { negative } : {}),
      params,
      warnings,
      supportSummary,
    };
  },
};
