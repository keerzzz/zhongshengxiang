import type { Element, Recipe, SupportLevel } from "@zsx/spec";
import {
  clampAspectRatio,
  collectNormalizedSlots,
  enforceLengthBudget,
  formatDialogueLine,
  resolvePromptLanguage,
  sanitizeStrictlyPositive,
  type PromptContext,
} from "../pipeline/rules.js";
import { elementMatchesToken, pickMsg, resolveMessageLanguage } from "../pipeline/helpers.js";
import type {
  AdapterRenderOutput,
  CompileWarning,
  NegativeHandlingMode,
  NormalizedSlots,
  PromptLanguage,
  RoutedContext,
  TargetModelId,
} from "../types.js";

export function joinNonEmpty(parts: readonly string[], separator: string): string {
  return parts
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
    .join(separator);
}

// Wan and Veo label the whole group. Some SND phrases already carry that same label.
export function formatSoundGroup(
  label: "音效" | "SFX" | "Ambient noise",
  parts: readonly string[],
): string {
  const prefix = new RegExp("^" + label + "\\s*[:：]\\s*", "i");
  const body = joinNonEmpty(parts.map((part) => part.replace(prefix, "")), label === "音效" ? "，" : ", ");
  return body ? label + (label === "音效" ? "：" : ": ") + body : "";
}

export const TEMPLATE_AMBIENCE = {
  hailuo: "overall_soundscape: Natural subtle ambience.",
  pika: "Sound: subtle natural ambience.",
};

function isAudioMuted(ctx: RoutedContext): boolean {
  const audio = ctx.specs.audio_track_spec;
  return audio?.enabled === false || audio?.mode === "mute";
}

export function templateAmbienceWarning(ctx: RoutedContext): CompileWarning {
  const muted = isAudioMuted(ctx);
  return {
    code: "TEMPLATE_AMBIENCE_IN_PROMPT",
    message: pickMsg(resolveMessageLanguage(ctx.input),
      muted ? "已选静音，正文仍保留模板的环境音描述，请核对。" : "模板在正文中补入了环境音描述。",
      muted ? "Mute is selected. The prompt still includes the template's ambience description. Check the result."
        : "The template supplied the ambience description in the prompt.",
    ),
    field: "sound",
  };
}

/** The renderer and complete-body review must apply the same versioned budget. */
export function resolvePromptLengthLimit(ctx: PromptContext, defaultLimit: number): number {
  switch (ctx.model) {
    case "kling":
      return ctx.ignoredParams.includes("negative_prompt")
        ? resolvePromptLanguage("bilingual", ctx) === "en" ? 26000 : 11000
        : 2500;
    case "wan":
      return ctx.modelVersion.includes("2.2") ? 800 : ctx.modelVersion.includes("2.6") ? 1500 : defaultLimit;
    case "hailuo":
      return ctx.ignoredParams.includes("audio") ? 2000 : defaultLimit;
    case "vidu":
      return ctx.modelVersion.toLowerCase().includes("q2") ? 5000 : defaultLimit;
    default:
      return defaultLimit;
  }
}

/**
 * Checks whether the compiled prompt is in I2V mode with a first frame reference.
 */
export function isI2vMode(ctx: RoutedContext): boolean {
  return ctx.specs.input_mode === "i2v";
}

/**
 * Maps `(aspectRatio, resolution)` into a pixel size string using `*` or `x` separator.
 */
export function resolvePixelSize(
  aspectRatio: string,
  resolution: string | undefined,
  sep: "*" | "x" = "*",
): string {
  const isHigh = resolution === "1080p" || resolution === "2k" || resolution === "4k";
  const shortSide = isHigh ? 1080 : 720;
  const longSide = isHigh ? 1920 : 1280;

  switch (aspectRatio) {
    case "9:16":
      return `${shortSide}${sep}${longSide}`;
    case "16:9":
      return `${longSide}${sep}${shortSide}`;
    case "1:1":
      return isHigh ? `1024${sep}1024` : `768${sep}768`;
    case "4:3":
      return isHigh ? `1440${sep}1080` : `960${sep}720`;
    case "3:4":
      return isHigh ? `1080${sep}1440` : `720${sep}960`;
    case "21:9":
      return isHigh ? `2520${sep}1080` : `1680${sep}720`;
    default:
      return `${longSide}${sep}${shortSide}`;
  }
}

/**
 * Extracts clean `api_param_bindings[model]` values from selected elements and active recipes.
 */
export function collectModelParamBindings(
  elements: readonly Element[],
  model: TargetModelId,
  recipes: readonly Recipe[] = [],
): unknown[] {
  const results: unknown[] = [];
  for (const el of elements) {
    const val = el.api_param_bindings?.[model];
    if (val !== undefined) {
      results.push(val);
    }
  }
  for (const r of recipes) {
    const val = r.api_param_bindings?.[model];
    if (val !== undefined) {
      results.push(val);
    }
    const tpl = r.native_templates?.[model];
    if (tpl && typeof tpl === "object" && tpl.params) {
      results.push(tpl.params);
    }
  }
  return results;
}

/**
 * Checks whether any element matches a static camera token.
 */
export function hasStaticCamera(elements: readonly Element[]): boolean {
  return elements.some(
    (el) =>
      elementMatchesToken(el, "D3.MOVE.STATIC.locked") ||
      elementMatchesToken(el, "static"),
  );
}

/**
 * Resolves standard PixVerse-style 5 enum styles from elements.
 */
export function detectStyleEnum(
  elements: readonly Element[],
): "anime" | "3d_animation" | "clay" | "comic" | "cyberpunk" | undefined {
  for (const el of elements) {
    const bag = `${el.id} ${el.name.en} ${el.prompt.en}`.toLowerCase();
    if (bag.includes("cyberpunk")) return "cyberpunk";
    if (bag.includes("clay") || bag.includes("黏土")) return "clay";
    if (bag.includes("comic") || bag.includes("漫画")) return "comic";
    if (bag.includes("3d") || bag.includes("pixar") || bag.includes("cg")) return "3d_animation";
    if (
      bag.includes("anime") ||
      bag.includes("ghibli") ||
      bag.includes("2d animated") ||
      bag.includes("动画")
    ) {
      return "anime";
    }
  }
  return undefined;
}

/**
 * Builds dialogue + sound effect + ambience + music sentences for audio-capable models.
 */
export function buildAudioParts(
  slots: NormalizedSlots,
  ctx: RoutedContext,
  lang: PromptLanguage,
): {
  readonly dialogue: string[];
  readonly sfx: string[];
  readonly ambience: string[];
  readonly music: string;
} {
  const audioSpec = ctx.specs.audio_track_spec;
  if (isAudioMuted(ctx)) {
    return {
      dialogue: [],
      sfx: [],
      ambience: [],
      music: lang === "zh" ? "无背景音乐，无台词" : "No background music. No dialogue.",
    };
  }

  const dialogue = slots.dialogueLines.map((line) =>
    formatDialogueLine(line, ctx.model, lang),
  );
  if (slots.voice.length > 0 && dialogue.length === 0) {
    dialogue.push(...slots.voice);
  }

  const sfx = [...slots.sfx];
  const ambience = [...slots.ambience];

  let music = "";
  if (slots.music.length > 0) {
    music = joinNonEmpty(slots.music, lang === "zh" ? "，" : ", ");
  } else if (audioSpec?.has_bgm === false || audioSpec?.mode === "sfx_only") {
    music = lang === "zh" ? "无背景音乐" : "No music";
  } else if (audioSpec?.has_bgm === true) {
    music = lang === "zh" ? "搭配轻柔背景配乐" : "subtle background score";
  }

  return { dialogue, sfx, ambience, music };
}

/**
 * Shared builder for standard video prompt assembly with priority-ordered budget enforcement.
 */
export function finalizePromptSections(
  sections: Array<{ readonly priority: number; readonly text: string }>,
  joiner: string,
  maxLengthChars: number,
  warnings: CompileWarning[],
  model: TargetModelId,
  strictPositive = false,
  msgLang: PromptLanguage = "en",
): string {
  const assembled = enforceLengthBudget(
    sections,
    joiner,
    maxLengthChars,
    warnings,
    model,
    msgLang,
  );
  return strictPositive ? sanitizeStrictlyPositive(assembled) : assembled;
}

export function markNativeSupport(
  ctx: RoutedContext,
  predicate: (el: Element) => boolean,
): Record<string, SupportLevel> {
  const summary: Record<string, SupportLevel> = { ...ctx.supportSummary };
  for (const el of ctx.elements) {
    if (predicate(el)) {
      summary[el.id] = "native";
    }
  }
  return summary;
}

export interface ImageAdapterConfig {
  readonly id: TargetModelId;
  readonly modelTag: string;
  readonly preferredLanguage: PromptLanguage | "bilingual";
  readonly maxLengthChars: number;
  readonly negativeMode: NegativeHandlingMode;
  readonly allowedRatios: readonly string[];
  readonly defaultRatio: string;
  readonly styleSeparator?: string;
  readonly buildParams: (
    ctx: RoutedContext,
    ratio: string,
    slots: NormalizedSlots,
  ) => Record<string, unknown>;
}

/**
 * Shared renderer for all 6 image adapters (`midjourney`, `seedream`, `nano_banana`,
 * `gpt_image`, `flux`, `qwen_image`), isolating D4 params cleanly from prompt text.
 */
export function renderImageAdapter(
  ctx: RoutedContext,
  config: ImageAdapterConfig,
): AdapterRenderOutput {
  const warnings: CompileWarning[] = [...ctx.warnings];
  const msgLang = resolveMessageLanguage(ctx.input);
  const lang = resolvePromptLanguage(config.preferredLanguage, ctx);
  const slots = collectNormalizedSlots(
    ctx,
    lang,
    config.negativeMode,
    { supportsAudio: false, dropCameraMoveForImage: true },
    warnings,
  );

  const ratioClamp = clampAspectRatio(
    ctx.specs.aspect_ratio,
    config.allowedRatios,
    config.defaultRatio,
    warnings,
    config.id,
    msgLang,
  );

  const sep = config.styleSeparator ?? (lang === "zh" ? "，" : ", ");
  const subjectBlock = joinNonEmpty([...slots.subject, ...slots.look], sep);
  const actionBlock = joinNonEmpty(slots.action, sep);
  const sceneBlock = joinNonEmpty([...slots.scene, ...slots.timeWeather], sep);
  const styleBlock = joinNonEmpty([...slots.style, ...slots.texture], sep);
  const lightColorBlock = joinNonEmpty([...slots.lighting, ...slots.color], sep);
  const framingBlock = joinNonEmpty(
    [
      ...slots.shot,
      ...slots.angle,
      ...slots.lens,
      ...(ratioClamp.compositionHint ? [ratioClamp.compositionHint] : []),
    ],
    sep,
  );

  const sections: Array<{ readonly priority: number; readonly text: string }> = [
    { priority: 1, text: subjectBlock },
    { priority: 1, text: actionBlock },
    { priority: 2, text: sceneBlock },
    { priority: 2, text: slots.freeText },
    { priority: 2, text: styleBlock },
    { priority: 3, text: lightColorBlock },
    { priority: 3, text: framingBlock },
    { priority: 4, text: joinNonEmpty(slots.era, sep) },
    { priority: 5, text: joinNonEmpty([...slots.fx, ...slots.other], sep) },
    { priority: 2, text: joinNonEmpty(slots.positiveAnchors, sep) },
    { priority: 2, text: joinNonEmpty(slots.referencesText, sep) },
  ];

  const prompt = finalizePromptSections(
    sections,
    sep,
    config.maxLengthChars,
    warnings,
    config.id,
    config.negativeMode === "positive_rewrite",
    msgLang,
  );

  const negative =
    config.negativeMode === "dedicated_field" && slots.negativeItems.length > 0
      ? slots.negativeItems.join(lang === "zh" ? "，" : ", ")
      : undefined;

  const params = config.buildParams(ctx, ratioClamp.ratio, slots);

  return {
    prompt,
    ...(negative !== undefined ? { negative } : {}),
    params,
    warnings,
  };
}
