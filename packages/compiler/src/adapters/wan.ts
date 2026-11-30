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

    const subjectSceneAction =
      slots.segmentsText.length > 0
        ? `${joinNonEmpty([...slots.subject, ...slots.look], "")}在${joinNonEmpty(slots.scene, "，")}。${slots.segmentsText.join("，")}`
        : `${joinNonEmpty([...slots.subject, ...slots.look], "")}${slots.scene.length > 0 ? `在${joinNonEmpty(slots.scene, "，")}，` : "，"}${joinNonEmpty([...slots.action, slots.freeText], "，")}`;

    const cinematographyAndStyle = joinNonEmpty(
      [
        ...slots.fx,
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

    const params: Record<string, unknown> = {
      model: `wan-${ctx.modelVersion}`,
      duration,
      size,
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
