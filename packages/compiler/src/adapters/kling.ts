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
  collectModelParamBindings,
  finalizePromptSections,
  joinNonEmpty,
} from "./shared.js";

const KLING_ASPECT_RATIOS = ["21:9", "16:9", "9:16", "1:1", "4:3", "3:4", "adaptive"] as const;

export const klingAdapter: ModelAdapter = {
  id: "kling",
  modality: "multimodal",
  defaultVersion: "4.0",
  preferredLanguage: "bilingual",
  maxLengthChars: 11000,
  negativeMode: "inline_selective",
  supportsAudio: true,
  supportsMultiShot: true,

  render(ctx: RoutedContext) {
    const warnings: CompileWarning[] = [...ctx.warnings];
    const msgLang = resolveMessageLanguage(ctx.input);
    const lang = resolvePromptLanguage("bilingual", ctx);
    const isV4 = ctx.ignoredParams.includes("negative_prompt");
    const maxLen = isV4 ? (lang === "en" ? 26000 : 11000) : 2500;

    const negativeMode = isV4 ? "inline_selective" : "dedicated_field";
    const slots = collectNormalizedSlots(
      ctx,
      lang,
      negativeMode,
      { supportsAudio: true },
      warnings,
    );

    const hasLegacyCameraBinding = ctx.elements.some(
      (e) => e.api_param_bindings?.["kling"] !== undefined,
    );
    if (
      isV4 &&
      (hasLegacyCameraBinding || (ctx.input.canonicalOverrides?.negativeHints?.length ?? 0) > 0)
    ) {
      pushUniqueWarning(warnings, {
        code: "KLING_V4_LEGACY_PARAMS_IGNORED",
        message: pickMsg(
          msgLang,
          "可灵 4.0 已忽略旧版 camera_control / cfg_scale / negative_prompt 参数，运镜与约束已自动改写为结构化自然语言。",
          "Kling 4.0 ignores legacy camera_control, cfg_scale, and negative_prompt fields; normalized into structured prose.",
        ),
        field: "modelVersion",
      });
    }

    const isFlash = /flash/i.test(ctx.input.modelVersion ?? "");
    const duration = clampDurationRange(
      ctx.specs.duration_and_fps?.duration_sec,
      3,
      isFlash ? 20 : 30,
      5,
      warnings,
      "kling",
      msgLang,
    );
    const ratioClamp = clampAspectRatio(
      ctx.specs.aspect_ratio,
      KLING_ASPECT_RATIOS,
      "16:9",
      warnings,
      "kling",
      msgLang,
    );

    const sep = lang === "zh" ? "，" : ", ";
    const assetRolesLine =
      slots.referencesText.length > 0
        ? `[Asset Roles] ${slots.referencesText.join(" ")}`
        : "";

    const overallParts = [
      joinNonEmpty([...slots.scene, ...slots.era, ...slots.timeWeather], sep),
      slots.segmentsText.length > 0 && slots.spatialAnchorSummary.length > 0
        ? `${lang === "zh" ? "主体空间站位：" : "Subject blocking: "}${slots.spatialAnchorSummary.join(lang === "zh" ? "；" : "; ")}`
        : "",
      slots.style.length > 0
        ? `${lang === "zh" ? "视觉风格：" : "Visual style: "}${joinNonEmpty(slots.style, sep)}`
        : "",
      slots.lighting.length > 0
        ? `${lang === "zh" ? "光影：" : "Lighting: "}${joinNonEmpty(slots.lighting, sep)}`
        : "",
      slots.color.length > 0
        ? `${lang === "zh" ? "色彩：" : "Color: "}${joinNonEmpty(slots.color, sep)}`
        : "",
      slots.shot.length + slots.angle.length + slots.lens.length > 0
        ? `${lang === "zh" ? "镜头基调：" : "Camera tone: "}${joinNonEmpty([...slots.shot, ...slots.angle, ...slots.lens], sep)}`
        : "",
      slots.texture.length > 0 ? joinNonEmpty(slots.texture, sep) : "",
      ratioClamp.compositionHint ?? "",
    ];
    const overallBody = joinNonEmpty(overallParts, lang === "zh" ? "。" : ". ");
    const overallBlock = overallBody ? `[Overall Settings] ${overallBody}` : "";

    const subjectText = joinNonEmpty(slots.subject, lang === "zh" ? "、" : ", ");
    const lookText = joinNonEmpty(slots.look, sep);
    const subjectLookLine = joinNonEmpty([subjectText, lookText], lang === "zh" ? "，" : ", ");

    const seqBody =
      slots.segmentsText.length > 0
        ? slots.segmentsText.join("\n")
        : joinNonEmpty(
            [
              subjectLookLine,
              joinNonEmpty(slots.action, sep),
              slots.cameraMove.length > 0
                ? `${lang === "zh" ? "运镜：" : "Camera: "}${joinNonEmpty(slots.cameraMove, sep)}`
                : "",
              joinNonEmpty(
                [...slots.fx, ...slots.speed, ...slots.edit, ...slots.other, ...slots.positiveAnchors],
                sep,
              ),
              slots.freeText,
            ],
            lang === "zh" ? "，" : ". ",
          );
    const seqBlock = seqBody ? `[Sequence of Events]\n${seqBody}` : "";

    const audio = buildAudioParts(slots, ctx, lang);
    const audioParts = [
      ...audio.dialogue,
      ...audio.ambience,
      ...audio.sfx,
      audio.music,
      ...slots.inlineExclusions,
    ];
    const audioBody = joinNonEmpty(audioParts, lang === "zh" ? "。" : ". ");
    const audioBlock = audioBody ? `[Audio] ${audioBody}` : "";

    const prompt = finalizePromptSections(
      [
        { priority: 2, text: assetRolesLine },
        { priority: 2, text: overallBlock },
        { priority: 1, text: seqBlock },
        { priority: 2, text: audioBlock },
      ],
      "\n",
      maxLen,
      warnings,
      "kling",
      false,
      msgLang,
    );

    const resolution = ctx.specs.resolution_and_quality?.resolution ?? "1080p";
    const dynamicRange = ctx.specs.resolution_and_quality?.dynamic_range;

    const legacyBindings = collectModelParamBindings(ctx.elements, "kling");
    const legacyCamType =
      typeof legacyBindings[0] === "string" ? legacyBindings[0] : undefined;

    const legacyVerMatch = /\bv?(\d+(?:\.\d+)?)\b/i.exec(ctx.modelVersion);
    const klingLegacyModel = ctx.modelVersion.startsWith("kling-")
      ? ctx.modelVersion
      : legacyVerMatch?.[1]
        ? `kling-${legacyVerMatch[1]}`
        : `kling-${ctx.modelVersion}`;

    const params: Record<string, unknown> = isV4
      ? {
          model: isFlash ? "kling-4.0-flash" : "kling-4.0",
          settings: {
            duration,
            aspect_ratio: ratioClamp.ratio,
            resolution,
            ...(dynamicRange !== undefined ? { dynamic_range: dynamicRange } : {}),
          },
          ...(ctx.input.canonicalOverrides?.references?.length
            ? {
                contents: ctx.input.canonicalOverrides.references.map((r) => ({
                  role: r.role,
                  uri: r.uri,
                })),
              }
            : {}),
        }
      : {
          model: klingLegacyModel,
          duration,
          aspect_ratio: ratioClamp.ratio,
          mode: ctx.specs.duration_and_fps?.speed_mode === "pro" ? "pro" : "std",
          ...(legacyCamType !== undefined ? { camera_control: { type: legacyCamType } } : {}),
          ...(slots.negativeItems.length > 0
            ? { negative_prompt: slots.negativeItems[0] }
            : {}),
        };

    const negative = !isV4 ? slots.negativeItems[0] : undefined;

    return {
      prompt,
      ...(negative !== undefined ? { negative } : {}),
      params,
      warnings,
    };
  },
};
