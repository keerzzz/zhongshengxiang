import {
  clampAspectRatio,
  clampDurationRange,
  collectNormalizedSlots,
  resolvePromptLanguage,
} from "../pipeline/rules.js";
import { pickMsg, pushUniqueWarning, resolveMessageLanguage } from "../pipeline/helpers.js";
import type { CompileWarning, ModelAdapter, RoutedContext } from "../types.js";
import {
  buildAudioParts,
  detectStyleEnum,
  finalizePromptSections,
  joinNonEmpty,
  resolvePromptLengthLimit,
} from "./shared.js";

const VIDU_ASPECT_RATIOS = ["16:9", "9:16", "3:4", "4:3", "1:1"] as const;

function motionAmplitudeToProse(level: unknown): string | undefined {
  if (level === 1 || level === "small") return "小动态";
  if (level === 2 || level === "medium") return "中等动态";
  if (level === 3 || level === "large") return "大动态";
  return undefined;
}

export const viduAdapter: ModelAdapter = {
  id: "vidu",
  modality: "video",
  defaultVersion: "Q3",
  preferredLanguage: "zh",
  maxLengthChars: 20000,
  negativeMode: "inline_selective",
  supportsAudio: true,
  supportsMultiShot: true,

  render(ctx: RoutedContext) {
    const warnings: CompileWarning[] = [...ctx.warnings];
    const msgLang = resolveMessageLanguage(ctx.input);
    const lang = resolvePromptLanguage("zh", ctx);
    const maxLen = resolvePromptLengthLimit(ctx, viduAdapter.maxLengthChars);
    const isSilentDeprecated =
      ctx.ignoredParams.includes("style") ||
      ctx.ignoredParams.includes("movement_amplitude") ||
      ctx.ignoredParams.includes("bgm");

    const slots = collectNormalizedSlots(
      ctx,
      lang,
      "inline_selective",
      { supportsAudio: true },
      warnings,
    );

    const motionLevel = ctx.specs.ai_reusability?.motion_amplitude_level;
    const hasBgmSpec = ctx.specs.audio_track_spec?.has_bgm !== undefined;
    const styleEnum = detectStyleEnum(ctx.elements);

    if (
      isSilentDeprecated &&
      (styleEnum !== undefined ||
        slots.style.length > 0 ||
        motionLevel !== undefined ||
        hasBgmSpec)
    ) {
      pushUniqueWarning(warnings, {
        code: "VIDU_SILENT_DEPRECATED_PARAMS",
        message: pickMsg(
          msgLang,
          "Vidu Q2/Q3 会静默忽略 style、movement_amplitude 与 bgm 参数，已自动改写为中文自然语言提示词。",
          "Vidu Q2/Q3 silently ignores style, movement_amplitude, and bgm parameters; injected as Chinese prose instead.",
        ),
        field: "modelVersion",
      });
    }

    const duration = clampDurationRange(
      ctx.specs.duration_and_fps?.duration_sec,
      1,
      16,
      5,
      warnings,
      "vidu",
      msgLang,
    );
    const ratioClamp = clampAspectRatio(
      ctx.specs.aspect_ratio,
      VIDU_ASPECT_RATIOS,
      "9:16",
      warnings,
      "vidu",
      msgLang,
    );

    const sceneParagraph = joinNonEmpty(
      [
        ...slots.scene,
        ...slots.era,
        ...slots.timeWeather,
        ...slots.lighting,
        ...slots.color,
        ...slots.style,
        ...slots.texture,
        ratioClamp.compositionHint ?? "",
      ],
      "，",
    );

    const subjectParagraph = joinNonEmpty(
      [...slots.subject, ...slots.look, ...slots.positiveAnchors],
      "，",
    );

    const motionProse = motionAmplitudeToProse(motionLevel);
    const actionParagraph =
      slots.segmentsText.length > 0
        ? slots.segmentsText.join(" ")
        : joinNonEmpty(
            [...slots.action, ...slots.fx, ...slots.speed, ...slots.other, motionProse ?? "", slots.freeText],
            "，",
          );

    const cameraParagraph = joinNonEmpty(
      [...slots.shot, ...slots.angle, ...slots.cameraMove, ...slots.lens, ...slots.edit],
      "，",
    );

    const audio = buildAudioParts(slots, ctx, "zh");
    const envSounds = joinNonEmpty([...audio.ambience, ...audio.sfx], "、");
    const audioParagraph = joinNonEmpty(
      [
        envSounds ? `环境音：${envSounds}` : "",
        ...audio.dialogue,
        audio.music ? `背景音乐：${audio.music}` : "无背景音乐",
        ...slots.inlineExclusions,
      ],
      "；",
    );

    const prompt = finalizePromptSections(
      [
        { priority: 2, text: joinNonEmpty(slots.referencesText, "；") },
        { priority: 2, text: sceneParagraph ? `${sceneParagraph}。` : "" },
        { priority: 1, text: subjectParagraph ? `${subjectParagraph}。` : "" },
        { priority: 1, text: actionParagraph ? `${actionParagraph}。` : "" },
        { priority: 1, text: cameraParagraph ? `${cameraParagraph}。` : "" },
        { priority: 2, text: audioParagraph ? `${audioParagraph}。` : "" },
      ],
      "\n",
      maxLen,
      warnings,
      "vidu",
      false,
      msgLang,
    );

    const resRaw = ctx.specs.resolution_and_quality?.resolution ?? "1080p";
    const resolution =
      resRaw === "540p" || resRaw === "720p" || resRaw === "1080p" ? resRaw : "1080p";

    const verLower = ctx.modelVersion.toLowerCase();
    const viduModelId = verLower.includes("q1")
      ? "viduq1"
      : verLower.includes("q2")
        ? "viduq2-pro"
        : "viduq3-pro";

    const params: Record<string, unknown> = {
      model: viduModelId,
      duration,
      aspect_ratio: ratioClamp.ratio,
      resolution,
      audio: ctx.specs.audio_track_spec?.enabled ?? true,
      ...(ctx.specs.seed !== undefined ? { seed: ctx.specs.seed } : {}),
      // Only Q1 supports style/movement_amplitude/bgm natively
      ...(!isSilentDeprecated && styleEnum === "anime" ? { style: "anime" } : {}),
    };

    return { prompt, params, warnings };
  },
};
