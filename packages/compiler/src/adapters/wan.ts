import {
  clampAspectRatio,
  clampDurationRange,
  collectNormalizedSlots,
  resolvePromptLanguage,
} from "../pipeline/rules.js";
import { resolveMessageLanguage } from "../pipeline/helpers.js";
import type { CompileWarning, ModelAdapter, RoutedContext } from "../types.js";
import {
  buildAudioParts,
  finalizePromptSections,
  joinNonEmpty,
  resolvePixelSize,
} from "./shared.js";

export const WAN_TEXT_VIDEO = "wan2.7-t2v-2026-06-12";

const WAN_ASPECT_RATIOS = ["16:9", "9:16", "1:1", "4:3", "3:4"] as const;

export const wanAdapter: ModelAdapter = {
  id: "wan",
  modality: "video",
  defaultVersion: "3.0",
  preferredLanguage: "zh",
  maxLengthChars: 5000,
  negativeMode: "dedicated_field",
  supportsAudio: true,
  supportsMultiShot: true,

  render(ctx: RoutedContext) {
    const warnings: CompileWarning[] = [...ctx.warnings];
    const msgLang = resolveMessageLanguage(ctx.input);
    const lang = resolvePromptLanguage("zh", ctx);
    const maxLen = ctx.modelVersion.includes("2.2")
      ? 800
      : ctx.modelVersion.includes("2.6")
        ? 1500
        : 5000;

    const slots = collectNormalizedSlots(
      ctx,
      lang,
      "dedicated_field",
      { supportsAudio: true },
      warnings,
    );

    const duration = clampDurationRange(
      ctx.specs.duration_and_fps?.duration_sec,
      2,
      15,
      5,
      warnings,
      "wan",
      msgLang,
    );
    const ratioClamp = clampAspectRatio(
      ctx.specs.aspect_ratio,
      WAN_ASPECT_RATIOS,
      "9:16",
      warnings,
      "wan",
      msgLang,
    );

    const audio = buildAudioParts(slots, ctx, "zh");
    const audioDesc = joinNonEmpty(
      [
        ...audio.dialogue,
        audio.ambience.length + audio.sfx.length > 0
          ? `音效：${joinNonEmpty([...audio.sfx, ...audio.ambience], "，")}`
          : "",
        audio.music || "无背景音乐",
      ],
      "，",
    );

    const subjectHead = joinNonEmpty([...slots.subject, ...slots.look], "");
    const sceneHead = joinNonEmpty([...slots.era, ...slots.scene], "，");
    const actionTail = joinNonEmpty([...slots.action, ...slots.positiveAnchors, slots.freeText], "，");
    const subjectSceneClause =
      subjectHead && sceneHead
        ? `${subjectHead}在${sceneHead}`
        : subjectHead
          ? subjectHead
          : sceneHead
            ? `在${sceneHead}`
            : "";

    const subjectSceneAction =
      slots.segmentsText.length > 0
        ? joinNonEmpty([subjectSceneClause, slots.segmentsText.join("，")], "。")
        : joinNonEmpty([subjectSceneClause, actionTail], "，");

    const cinematographyAndStyle = joinNonEmpty(
      [
        ...slots.fx,
        ...slots.speed,
        ...slots.edit,
        ...slots.other,
        ...slots.lighting,
        ...slots.timeWeather,
        ...slots.shot,
        ...slots.angle,
        ...slots.lens,
        ...slots.cameraMove,
        ...slots.color,
        ...slots.style,
        ...slots.texture,
        ratioClamp.compositionHint ?? "",
      ],
      "，",
    );

    const singleShotTail = slots.segmentsText.length <= 1 ? "生成单镜头。" : "";

    const prompt = finalizePromptSections(
      [
        { priority: 2, text: joinNonEmpty(slots.referencesText, "，") },
        { priority: 1, text: subjectSceneAction ? `${subjectSceneAction}。` : "" },
        { priority: 2, text: cinematographyAndStyle ? `${cinematographyAndStyle}。` : "" },
        { priority: 2, text: audioDesc ? `${audioDesc}。` : "" },
        { priority: 2, text: singleShotTail },
      ],
      "",
      maxLen,
      warnings,
      "wan",
      false,
      msgLang,
    );

    const rawNeg = slots.negativeItems[0];
    const negative = rawNeg ? rawNeg.slice(0, 500) : undefined;
    const size = resolvePixelSize(
      ratioClamp.ratio,
      ctx.specs.resolution_and_quality?.resolution,
      "*",
    );

    const wanVerMatch = /\b(3\.0|2\.7|2\.6|2\.5|2\.2|2\.1)\b/.exec(ctx.modelVersion);
    const wanModelId = /^wan-[a-z0-9._-]+$/i.test(ctx.modelVersion.trim())
      ? ctx.modelVersion.trim()
      : `wan-${wanVerMatch?.[1] ?? "3.0"}`;

    const params: Record<string, unknown> = {
      ...(ctx.modelVersion === WAN_TEXT_VIDEO ? {
        model: WAN_TEXT_VIDEO,
        ratio: ratioClamp.ratio,
        resolution: ctx.specs.resolution_and_quality?.resolution?.toUpperCase() ?? "720P",
      } : { model: wanModelId, size }),
      duration,
      prompt_extend: false,
      ...(negative !== undefined ? { negative_prompt: negative } : {}),
      ...(ctx.specs.seed !== undefined ? { seed: ctx.specs.seed } : {}),
    };

    return {
      prompt,
      ...(negative !== undefined ? { negative } : {}),
      params,
      warnings,
    };
  },
};
