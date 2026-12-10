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
  finalizePromptSections,
  hasStaticCamera,
  joinNonEmpty,
} from "./shared.js";

const SEEDANCE_ASPECT_RATIOS = ["16:9", "4:3", "1:1", "3:4", "9:16", "21:9", "adaptive"] as const;

export const seedanceAdapter: ModelAdapter = {
  id: "seedance",
  modality: "video",
  defaultVersion: "2.5",
  preferredLanguage: "zh",
  maxLengthChars: 3500,
  negativeMode: "inline_selective",
  supportsAudio: true,
  supportsMultiShot: true,

  render(ctx: RoutedContext) {
    const warnings: CompileWarning[] = [...ctx.warnings];
    const msgLang = resolveMessageLanguage(ctx.input);
    const lang = resolvePromptLanguage("zh", ctx);
    const slots = collectNormalizedSlots(
      ctx,
      lang,
      "inline_selective",
      { supportsAudio: true },
      warnings,
    );

    const maxDur = ctx.modelVersion.includes("1.") ? 12 : ctx.modelVersion.includes("2.0") ? 15 : 30;
    const minDur = ctx.modelVersion.includes("1.0") ? 2 : 4;
    const duration = clampDurationRange(
      ctx.specs.duration_and_fps?.duration_sec,
      minDur,
      maxDur,
      5,
      warnings,
      "seedance",
      msgLang,
    );

    const ratioClamp = clampAspectRatio(
      ctx.specs.aspect_ratio,
      SEEDANCE_ASPECT_RATIOS,
      "9:16",
      warnings,
      "seedance",
      msgLang,
    );

    const ignoresCameraFixed = ctx.ignoredParams.includes("camera_fixed");
    const isStatic = hasStaticCamera(ctx.elements);
    if (ignoresCameraFixed && isStatic) {
      pushUniqueWarning(warnings, {
        code: "SEEDANCE_CAMERA_FIXED_IGNORED",
        message: pickMsg(
          msgLang,
          "即梦 Seedance 2.0/2.5 会忽略 camera_fixed API 参数，已在中文提示词中强化固定机位描述。",
          "Seedance 2.0/2.5 ignores camera_fixed API parameter; reinforced in Chinese prose.",
        ),
        field: "camera_fixed",
      });
    }

    const refLine =
      slots.referencesText.length > 0
        ? `[素材指代] ${slots.referencesText.join("；")}。`
        : "";

    const summaryLine = joinNonEmpty(
      [
        joinNonEmpty(slots.style, "，"),
        joinNonEmpty([...slots.scene, ...slots.era, ...slots.timeWeather], "，"),
        ...(slots.segmentsText.length > 0
          ? [joinNonEmpty([...slots.subject, ...slots.look, ...slots.action], "")]
          : []),
        ratioClamp.compositionHint ?? "",
      ],
      "，",
    );

    const timelineBody =
      slots.segmentsText.length > 0
        ? slots.segmentsText.join("\n")
        : joinNonEmpty(
            [
              joinNonEmpty([...slots.shot, ...slots.angle, ...slots.cameraMove, ...slots.edit], "，"),
              isStatic && ignoresCameraFixed ? "固定镜头，机位全程不动" : "",
              joinNonEmpty([...slots.subject, ...slots.look, ...slots.action], ""),
              joinNonEmpty([...slots.fx, ...slots.speed, ...slots.other], "，"),
              slots.freeText,
            ],
            "。",
          );

    const audio = buildAudioParts(slots, ctx, "zh");
    const bgmForbidden =
      ctx.specs.audio_track_spec?.has_bgm === false ||
      ctx.specs.audio_track_spec?.mode === "sfx_only" ||
      slots.inlineExclusions.some((e) => e.includes("背景音乐") || e.includes("bgm"));

    const dialogueLine = joinNonEmpty(audio.dialogue, "，");
    const nonDialogueAudioLine = joinNonEmpty(
      [
        ...audio.ambience,
        ...audio.sfx,
        bgmForbidden ? "无bgm，无背景音乐，只生成环境音和动作音" : audio.music,
      ],
      "，",
    );

    const closingLine = joinNonEmpty(
      [
        ...slots.positiveAnchors,
        joinNonEmpty([...slots.lighting, ...slots.color, ...slots.lens, ...slots.texture], "，"),
        nonDialogueAudioLine,
        ...slots.inlineExclusions,
        bgmForbidden ? "无配乐，不要背景音乐" : "",
      ],
      "。",
    );

    const prompt = finalizePromptSections(
      [
        { priority: 2, text: refLine },
        { priority: 1, text: summaryLine ? `${summaryLine}。` : "" },
        { priority: 1, text: timelineBody },
        { priority: 1, text: dialogueLine },
        { priority: 3, text: closingLine },
      ],
      "\n",
      3500,
      warnings,
      "seedance",
      false,
      msgLang,
    );

    const verNum = /\b(2\.5|2\.0|1\.5|1\.0)\b/.exec(ctx.modelVersion)?.[1] ?? "2.5";
    const isFlash = /flash/i.test(ctx.input.modelVersion ?? "");
    const seedanceModelId = /^seedance-[a-z0-9._-]+$/i.test(ctx.modelVersion.trim())
      ? ctx.modelVersion.trim()
      : `seedance-${verNum}${isFlash ? "-flash" : ""}`;

    const params: Record<string, unknown> = {
      model: seedanceModelId,
      ratio: ratioClamp.ratio,
      duration,
      resolution: ctx.specs.resolution_and_quality?.resolution ?? "1080p",
      ...(ctx.specs.seed !== undefined ? { seed: ctx.specs.seed } : {}),
      ...(!ignoresCameraFixed && isStatic ? { camera_fixed: true } : {}),
    };

    return { prompt, params, warnings };
  },
};
