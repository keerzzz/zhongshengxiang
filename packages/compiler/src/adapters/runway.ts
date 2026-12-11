import {
  clampDurationRange,
  collectNormalizedSlots,
  resolvePromptLanguage,
} from "../pipeline/rules.js";
import { pickMsg, pushUniqueWarning, resolveMessageLanguage } from "../pipeline/helpers.js";
import type { CompileWarning, ModelAdapter, PromptLanguage, RoutedContext } from "../types.js";
import {
  finalizePromptSections,
  hasStaticCamera,
  isI2vMode,
  joinNonEmpty,
} from "./shared.js";

const RUNWAY_STATIC_SENTENCE =
  "The camera is entirely motionless for the duration of the scene, with movement only occurring from the subject.";

function mapRunwayRatio(
  aspectRatio: string | undefined,
  isI2v: boolean,
  warnings: CompileWarning[],
  msgLang: PromptLanguage,
): string {
  switch (aspectRatio) {
    case "9:16":
      return "720:1280";
    case "16:9":
    case undefined:
      return "1280:720";
    case "4:3":
      if (isI2v) return "1104:832";
      break;
    case "3:4":
      if (isI2v) return "832:1104";
      break;
    case "1:1":
      if (isI2v) return "960:960";
      break;
    case "21:9":
      if (isI2v) return "1584:672";
      break;
    case "9:21":
      if (isI2v) return "672:1584";
      break;
  }
  pushUniqueWarning(warnings, {
    code: "R8_ASPECT_RATIO_CLAMPED",
    message: pickMsg(
      msgLang,
      `Runway Gen-4.5 文生视频仅支持 16:9 与 9:16，已在生成参数中将「${aspectRatio}」自动调整。`,
      `Runway Gen-4.5 T2V supports only 16:9/9:16; clamped "${aspectRatio}" in params.`,
    ),
    field: "specs.aspect_ratio",
  });
  return aspectRatio === "3:4" || aspectRatio === "9:21" ? "720:1280" : "1280:720";
}

export const runwayAdapter: ModelAdapter = {
  id: "runway",
  modality: "video",
  defaultVersion: "Gen-4.5",
  preferredLanguage: "en",
  maxLengthChars: 1000,
  negativeMode: "positive_rewrite",
  supportsAudio: false,
  supportsMultiShot: false,

  render(ctx: RoutedContext) {
    const warnings: CompileWarning[] = [...ctx.warnings];
    const msgLang = resolveMessageLanguage(ctx.input);
    const lang = resolvePromptLanguage("en", ctx);
    const slots = collectNormalizedSlots(
      ctx,
      lang,
      "positive_rewrite",
      { supportsAudio: false },
      warnings,
    );

    const i2v = isI2vMode(ctx);
    const duration = clampDurationRange(
      ctx.specs.duration_and_fps?.duration_sec,
      2,
      10,
      5,
      warnings,
      "runway",
      msgLang,
    );
    const ratio = mapRunwayRatio(ctx.specs.aspect_ratio, i2v, warnings, msgLang);
    const isStatic = hasStaticCamera(ctx.elements);

    const cameraLine = isStatic
      ? RUNWAY_STATIC_SENTENCE
      : joinNonEmpty([...slots.cameraMove, ...slots.shot, ...slots.angle, ...slots.speed, ...slots.edit], ", ");

    const actionJoined = joinNonEmpty(slots.action, ", ");
    const multiSubjectI2vMotions = joinNonEmpty(slots.i2vSubjectMotions, "; ");
    const i2vSubjectMotion = actionJoined
      ? /^(?:a|an|the)\s+/i.test(actionJoined) || ctx.recipes.length > 0
        ? actionJoined
        : `the subject ${actionJoined}`
      : multiSubjectI2vMotions;

    const firstFrameRef = ctx.input.canonicalOverrides?.references?.find(
      (r) => r.role === "first_frame",
    );
    if (i2v && (ctx.input.spatialDirectives?.length ?? 0) > 0 && !firstFrameRef) {
      pushUniqueWarning(warnings, {
        code: "RUNWAY_I2V_MISSING_FIRST_FRAME",
        message: pickMsg(
          msgLang,
          "Runway I2V 由首帧（first_frame）承担静态构图与空间站位，但当前输入未绑定首帧媒体引用，已仅输出动作与运镜正文。",
          "Runway I2V relies on first_frame media for static spatial composition, but no first_frame reference was supplied; prompt contains motion and camera cues only.",
        ),
        field: "canonicalOverrides.references",
      });
    }

    const sections = i2v
      ? [
          { priority: 2, text: joinNonEmpty(slots.referencesText, ", ") },
          {
            priority: 1,
            text: i2vSubjectMotion,
          },
          { priority: 1, text: cameraLine },
          {
            priority: 2,
            text: joinNonEmpty([...slots.fx, ...slots.other, ...slots.positiveAnchors, slots.freeText], ", "),
          },
        ]
      : [
          { priority: 2, text: joinNonEmpty(slots.referencesText, ", ") },
          { priority: 1, text: cameraLine },
          {
            priority: 1,
            text: joinNonEmpty(
              [
                joinNonEmpty([...slots.subject, ...slots.look], " "),
                actionJoined,
                slots.scene.length > 0 ? `in ${joinNonEmpty(slots.scene, ", ")}` : "",
                joinNonEmpty(slots.timeWeather, ", "),
              ],
              " ",
            ),
          },
          { priority: 4, text: joinNonEmpty(slots.era, ", ") },
          { priority: 5, text: joinNonEmpty([...slots.fx, ...slots.other], ", ") },
          { priority: 3, text: joinNonEmpty([...slots.lighting, ...slots.color], ", ") },
          { priority: 3, text: joinNonEmpty([...slots.style, ...slots.texture, ...slots.lens], ", ") },
          { priority: 2, text: joinNonEmpty([...slots.positiveAnchors, slots.freeText], ", ") },
        ];

    const prompt = finalizePromptSections(
      sections,
      ". ",
      1000,
      warnings,
      "runway",
      true,
      msgLang,
    );

    return {
      prompt,
      params: {
        model: "gen4.5",
        ratio,
        duration,
        ...(i2v && firstFrameRef !== undefined ? { promptImage: firstFrameRef.uri } : {}),
        ...(ctx.specs.seed !== undefined ? { seed: ctx.specs.seed } : {}),
      },
      warnings,
    };
  },
};
