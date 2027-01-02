import { isMetaAnnotationText } from "@zsx/lexicon";
import type { CanonicalReference, CanonicalSegment, DialogueLine, Element, Recipe } from "@zsx/spec";
import type {
  CameraSpeedLevel,
  CompileInput,
  CompileWarning,
  NegativeHandlingMode,
  NormalizedSlots,
  PromptLanguage,
  RoutedContext,
  TargetModelId,
} from "../types.js";
import { DEFAULT_MODEL_VERSIONS, resolveIgnoredParams } from "./route.js";
import { bindRecipeInputs, RECIPE_INPUT_SLOTS } from "./recipe-inputs.js";
import { isHumanAgeElement, isHumanRoleTraitElement } from "./cardinality.js";
import { buildElementTextBag, pickMsg, pushUniqueWarning, resolveMessageLanguage } from "./helpers.js";
import {
  findExpressionWordInFreeText,
  hasNonHumanSubjectElements,
  isExpressionElementId,
  sanitizeElementPhraseText,
  stripHumanSkinTextureForNonHuman,
} from "./subject-consistency.js";
import {
  formatGazeIntentPhrase,
  formatSpatialDirectivePhrase,
  isDirectCameraGazeElement,
  isOffAxisDialogueElement,
  resolveSpatialDirectiveBindings,
} from "./spatial.js";

// --- R2: 5-tier Speed Vocabulary ---
export const CAMERA_SPEED_VOCAB: Record<CameraSpeedLevel, { readonly zh: string; readonly en: string }> = {
  very_slow: { zh: "极缓慢地", en: "very slow" },
  slow: { zh: "缓慢", en: "slow" },
  medium: { zh: "匀速", en: "steady" },
  fast: { zh: "快速", en: "fast" },
  crash: { zh: "急速", en: "sudden crash" },
};

// --- R4: IP / Studio / Living Artist Descriptive Rewrites ---
interface IpStyleRewriteRule {
  readonly pattern: RegExp;
  readonly label: string;
  readonly zh: string;
  readonly en: string;
}

const IP_STYLE_REWRITE_RULES: readonly IpStyleRewriteRule[] = [
  {
    pattern:
      /(?:studio\s+ghibli(?:\s+anime)?(?:\s+style)?|ghibli-?inspired(?:\s+style)?|ghibli-?style|ghibli(?:\s+style)?|吉卜力(?:式|风|动画)?(?:风格)?|宫崎骏(?:式|风|风格)?)/i,
    label: "Ghibli / Miyazaki",
    zh: "手绘2D动画电影风格，柔和水彩背景，温暖自然光",
    en: "hand-drawn 2D animated film style, soft watercolor-painted backgrounds, gentle natural light",
  },
  {
    pattern: /(?:pixar-?style|pixar(?:\s+3d)?(?:\s+style)?|皮克斯(?:式|风|风格)?)/i,
    label: "Pixar",
    zh: "风格化3D CG动画电影质感，柔和次表面散射材质与饱满表情",
    en: "stylized 3D CG animated feature look with soft subsurface scattering and expressive forms",
  },
  {
    pattern: /(?:disney-?style|disney(?:\s+animation)?(?:\s+style)?|迪士尼(?:式|风|风格)?)/i,
    label: "Disney",
    zh: "经典院线动画风格，流畅轮廓线条与丰富舞台光影",
    en: "classic theatrical animated film style with fluid silhouettes and rich theatrical lighting",
  },
  {
    pattern: /(?:makoto\s+shinkai(?:\s+style)?|shinkai(?:\s+style)?|新海诚(?:式|风|风格)?)/i,
    label: "Makoto Shinkai",
    zh: "高对比通透日系动画风格，细腻云层光束与精致写实建筑细节",
    en: "luminous Japanese animation style with radiant sky light shafts and crisp architectural detail",
  },
];

// --- R11: Banned Abstract Terms Replacement ---
interface AbstractReplacementRule {
  readonly pattern: RegExp;
  readonly zh: string;
  readonly en: string;
}

const ABSTRACT_TERM_RULES: readonly AbstractReplacementRule[] = [
  {
    pattern: /电影感/g,
    zh: "浅景深与明暗对比光影",
    en: "shallow depth of field with directional contrast lighting",
  },
  {
    pattern: /高级感/g,
    zh: "干净构图与细腻材质细节",
    en: "clean composition with refined material texture",
  },
  {
    pattern: /氛围感/g,
    zh: "层次柔和的环境散射光",
    en: "layered ambient light and soft atmospheric haze",
  },
  {
    pattern: /大片感/g,
    zh: "宏阔景深与强烈主辅光层次",
    en: "broad spatial depth with dramatic key-to-fill contrast",
  },
  {
    pattern: /\bcinematic\s+(?:look|feel|vibe|quality)\b/gi,
    zh: "浅景深与明暗对比光影",
    en: "shallow depth of field with directional contrast lighting",
  },
  {
    pattern: /\bpremium(?:\s+(?:feel|look|quality))?\b/gi,
    zh: "干净构图与细腻材质细节",
    en: "clean composition with finely rendered surface detail",
  },
  {
    pattern: /\bbeautiful\b/gi,
    zh: "均衡构图与自然通透光影",
    en: "balanced framing with clear natural light",
  },
  {
    pattern: /\bstunning\b/gi,
    zh: "清晰层次与精准光影轮廓",
    en: "crisp layered depth and sculpted rim lighting",
  },
  {
    pattern: /\baesthetic\b/gi,
    zh: "和谐色彩配比与克制构图",
    en: "harmonious color palette and deliberate framing",
  },
  {
    pattern: /\batmospheric\b/gi,
    zh: "空气透视感与柔和光线层次",
    en: "layered aerial perspective and soft light falloff",
  },
];

// --- R10: Language Resolution ---
export type PromptContext = Pick<RoutedContext, "model" | "modelVersion" | "ignoredParams"> & {
  readonly input: Pick<CompileInput, "language" | "canonicalOverrides">;
};

export function resolvePromptLanguage(
  preferred: PromptLanguage | "bilingual",
  ctx: PromptContext,
): PromptLanguage {
  if (ctx.model === "hailuo" && ctx.ignoredParams.includes("audio")) return "zh";
  const requested = ctx.input.language ?? ctx.input.canonicalOverrides?.language;
  if (preferred === "zh") {
    return "zh";
  }
  if (preferred === "en") {
    return "en";
  }
  if (requested === "zh") {
    return "zh";
  }
  return "en";
}

function matchesTargetScript(text: string, lang: PromptLanguage): boolean {
  const hasCjk = /[\u4e00-\u9fff]/.test(text);
  const hasLatin = /[a-zA-Z]{3,}/.test(text);
  if (lang === "zh") {
    return hasCjk;
  }
  return hasLatin && !hasCjk;
}

/**
 * R10: Selects element prompt text strictly from pre-authored bilingual `prompt` or clean
 * per-model `overrides` without runtime machine translation.
 */
export function selectElementPhrase(
  el: Element,
  model: TargetModelId,
  lang: PromptLanguage,
  warnings: CompileWarning[],
  msgLang: PromptLanguage = lang,
): string {
  const overridePrompt = el.overrides?.[model]?.prompt?.trim();
  let chosen: string;
  if (
    overridePrompt &&
    overridePrompt.length > 0 &&
    !isMetaAnnotationText(overridePrompt) &&
    matchesTargetScript(overridePrompt, lang)
  ) {
    chosen = overridePrompt;
  } else {
    chosen = el.prompt[lang];
  }

  // A3: Strip internal authoring notes and D4 spec tokens from element text.
  chosen = sanitizeElementPhraseText(chosen, lang, warnings, msgLang, el.field);

  // R4: Descriptive style rewrite for IP / studio / living artist names
  chosen = applyR4IpStyleRewrite(chosen, lang, warnings, msgLang);

  // R11: Replace banned abstract terms with concrete visual descriptors
  chosen = applyR11AbstractReplacement(chosen, lang, warnings, msgLang);

  return chosen.trim();
}

export function applyR4IpStyleRewrite(
  text: string,
  lang: PromptLanguage,
  warnings: CompileWarning[],
  msgLang: PromptLanguage = lang,
): string {
  let out = text;
  for (const rule of IP_STYLE_REWRITE_RULES) {
    const globalRe = new RegExp(rule.pattern.source, "gi");
    const replaced = out.replace(globalRe, lang === "zh" ? rule.zh : rule.en);
    if (replaced !== out) {
      pushUniqueWarning(warnings, {
        code: "R4_IP_STYLE_REWRITTEN",
        message: pickMsg(
          msgLang,
          `已按 R4 规范将 IP/工作室参考「${rule.label}」改写为纯视觉风格描述。`,
          `IP/studio reference "${rule.label}" was rewritten to descriptive visual style per R4.`,
        ),
        field: "style",
      });
      out = replaced;
    }
  }
  return out;
}

export function applyR11AbstractReplacement(
  text: string,
  lang: PromptLanguage,
  warnings: CompileWarning[],
  msgLang: PromptLanguage = lang,
): string {
  let out = text;
  for (const rule of ABSTRACT_TERM_RULES) {
    const flags = rule.pattern.flags.includes("g")
      ? rule.pattern.flags
      : `${rule.pattern.flags}g`;
    const globalRe = new RegExp(rule.pattern.source, flags);
    const replaced = out.replace(globalRe, lang === "zh" ? rule.zh : rule.en);
    if (replaced !== out) {
      out = replaced;
      pushUniqueWarning(warnings, {
        code: "R11_ABSTRACT_TERM_REPLACED",
        message: pickMsg(
          msgLang,
          "已按 R11 规范将抽象质感/氛围词汇替换为具体可视的画面描述。",
          "Abstract quality/mood term was replaced with concrete visual description per R11.",
        ),
        field: "prompt",
      });
    }
  }
  return out;
}

// --- R5: Negative Handling (3 Camps + Positive Rewrite) ---
interface PositiveRewriteEntry {
  readonly match: RegExp;
  readonly zh: string;
  readonly en: string;
  readonly isAudioOrSubtitle: boolean;
}

const NEGATIVE_REWRITE_TABLE: readonly PositiveRewriteEntry[] = [
  {
    match: /(?:subtitles?|字幕)/i,
    zh: "不要字幕",
    en: "No subtitles",
    isAudioOrSubtitle: true,
  },
  {
    match: /(?:bgm|background\s*music|背景音乐|配乐)/i,
    zh: "无背景音乐",
    en: "No background music",
    isAudioOrSubtitle: true,
  },
  {
    match: /(?:no\s*dialogue|无对白|台词)/i,
    zh: "无对白",
    en: "No dialogue",
    isAudioOrSubtitle: true,
  },
  {
    match: /(?:on-?screen\s*text|\btext\b|watermark|文字|水印)/i,
    zh: "纯净画面无遮挡",
    en: "clean, unobstructed frame",
    isAudioOrSubtitle: false,
  },
  {
    match: /(?:blur(?:ry)?|模糊|低画质|low\s*quality|worst\s*quality)/i,
    zh: "清晰锐利高细节画面",
    en: "sharp focus with crisp detail",
    isAudioOrSubtitle: false,
  },
  {
    match: /(?:shake|shaky|抖动|晃动)/i,
    zh: "画面平稳顺滑",
    en: "smooth, steady camera motion",
    isAudioOrSubtitle: false,
  },
  {
    match: /(?:extra\s+\w+|duplicates?|多余)/i,
    zh: "画面中只有唯一主体",
    en: "a single sole subject in frame",
    isAudioOrSubtitle: false,
  },
  {
    match: /(?:people|crowd|crowded|行人|路人)/i,
    zh: "空旷无路人的场景",
    en: "a serene, empty setting",
    isAudioOrSubtitle: false,
  },
  {
    match: /(?:distort(?:ed|ion)?|deform(?:ed|ation)?|warp(?:ed|ing)?|morph(?:ing)?|畸变|变形|崩坏)/i,
    zh: "主体结构比例自然准确",
    en: "anatomically accurate natural proportions",
    isAudioOrSubtitle: false,
  },
  {
    match: /(?:flicker(?:ing)?|jitter|strobe|闪烁|频闪)/i,
    zh: "光线连续稳定",
    en: "temporally consistent steady lighting",
    isAudioOrSubtitle: false,
  },
];

const DEDICATED_NEGATIVE_ZH_MAP: Record<string, string> = {
  subtitles: "字幕",
  "no subtitles": "字幕",
  text: "文字",
  "on-screen text": "屏幕文字",
  watermark: "水印",
  blurry: "模糊",
  blur: "模糊",
  "low quality": "低质量",
  "extra cats": "多余的猫",
  "extra fingers": "多余的手指",
};

/**
 * Rewrites negated defect clauses into positive phrasing and removes any remaining
 * unmapped English negation clauses (`no X`, `not X`, `without X`) without ever leaving
 * the negated defect noun intact for strict positive-only models (Runway Gen-4.5, Luma Ray 3.2).
 */
export function sanitizeStrictlyPositive(text: string): string {
  return text
    // An inline exclusion can be either end of a comma-separated list. Keep the sentence boundary.
    .replace(/,\s*No\s+(?:subtitles|background\s+music|dialogue)(?=[,.]|$)/gi, "")
    .replace(/\bNo\s+(?:subtitles|background\s+music|dialogue)\b[.,]?\s*/gi, "")
    .replace(/\bNo\s+other\s+text\b\.?\s*/gi, "")
    .replace(/\bNo\s+music\b\.?\s*/gi, "")
    .replace(
      /\b(?:no|not|without|never|don't|do\s+not)\s+(?:shaky\s+camera|camera\s+shake|shaky|shake)\b/gi,
      "smooth steady camera motion",
    )
    .replace(
      /\b(?:no|not|without|never|don't|do\s+not)\s+(?:crowds?|crowded|bystanders?|pedestrians?)\b/gi,
      "serene empty setting",
    )
    .replace(
      /\b(?:no|not|without|never|don't|do\s+not)\s+(?:blur(?:ry)?|out\s+of\s+focus|low\s+quality)\b/gi,
      "sharp focus with crisp detail",
    )
    .replace(
      /\b(?:no|not|without|never|don't|do\s+not)\s+(?:distort(?:ion|ed)?|deform(?:ation|ed)?|warping|morphing)\b/gi,
      "anatomically accurate natural proportions",
    )
    .replace(
      /\b(?:no|not|without|never|don't|do\s+not)\s+(?:flicker(?:ing)?|jitter)\b/gi,
      "temporally consistent steady lighting",
    )
    .replace(
      /\b(?:no|not|without|never|don't|do\s+not)\s+(?:text|watermarks?|logos?)\b/gi,
      "clean unobstructed frame",
    )
    .replace(
      /\b(?:no|not|without|never|don't|do\s+not)\s+extra\s+[a-z0-9_-]+\b/gi,
      "a single sole subject in frame",
    )
    // Drop any remaining unmapped negated clause up to punctuation so "no <defect>" never becomes "<defect>"
    .replace(
      /\b(?:without|with\s+no|never|don't|do\s+not|no|not)\s+[a-z0-9_-]+(?:\s+[a-z0-9_-]+){0,3}/gi,
      "",
    )
    .replace(/(?:^|[,;])\s*(?:[,;]\s*)+/g, ", ")
    .replace(/^[,\s;.]+|[,\s]+$/g, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.;])/g, "$1")
    .trim();
}

export interface NormalizedNegatives {
  readonly dedicatedField?: string;
  readonly inlineExclusions: string[];
  readonly positiveAnchors: string[];
  readonly cliNoTerms: string[];
}

function negativeEntry(hint: string) {
  return NEGATIVE_REWRITE_TABLE.find((entry) => entry.match.test(hint));
}

function negativeOutcome(
  entry: PositiveRewriteEntry,
  model: TargetModelId | undefined,
  lang: PromptLanguage,
  retained: boolean,
): CompileWarning {
  const field = "negativeHints";
  if (!retained || (entry.isAudioOrSubtitle && model !== "pixverse")) {
    return {
      code: "R5_EXCLUSION_DROPPED", field,
      message: pickMsg(lang,
        `排除项对应的「${entry.zh}」未写入最终正文，请核对。`,
        `The wording “${entry.en}” for this exclusion is absent from the final prompt. Check the result.`,
      ),
    };
  }
  if (entry.isAudioOrSubtitle) {
    return {
      code: "PIXVERSE_V6_INLINE_EXCLUSION", field,
      message: pickMsg(lang,
        `PixVerse 在正文中保留了排除句「${entry.en}」，未写入独立负向字段。`,
        `PixVerse kept “${entry.en}” as an exclusion in the prompt. There is no separate negative field.`,
      ),
    };
  }
  return {
    code: model === "pixverse" ? "PIXVERSE_V6_NEGATIVE_TO_POSITIVE" : "R5_NEGATIVE_REWRITTEN_POSITIVE",
    field,
    message: pickMsg(lang,
      `正文包含由排除项改写的正向描述「${entry.en}」。`,
      `The prompt includes the positive rewrite “${entry.en}”.`,
    ),
  };
}

/** R12 or a replacement body can remove a phrase that R5 originally emitted. */
export function reconcileNegativeWarnings(
  ctx: RoutedContext,
  prompt: string,
  warnings: CompileWarning[],
): CompileWarning[] {
  const retained = warnings.filter((w) =>
    w.code !== "R5_NEGATIVE_REWRITTEN_POSITIVE" && w.code !== "PIXVERSE_V6_NEGATIVE_TO_POSITIVE" &&
    w.code !== "PIXVERSE_V6_INLINE_EXCLUSION" && w.code !== "R5_EXCLUSION_DROPPED",
  );
  if (retained.length === warnings.length) return warnings;
  const msgLang = resolveMessageLanguage(ctx.input);
  for (const hint of ctx.input.canonicalOverrides?.negativeHints ?? []) {
    const entry = negativeEntry(hint);
    if (entry) {
      // All positive-only renderers and PixVerse use the fixed English phrases in this table.
      const present = new RegExp("\\b" + entry.en + "\\b", "i").test(prompt);
      pushUniqueWarning(retained, negativeOutcome(entry, ctx.model, msgLang, present));
    }
  }
  return retained;
}

export function normalizeNegatives(
  rawHints: readonly string[],
  mode: NegativeHandlingMode,
  lang: PromptLanguage,
  warnings: CompileWarning[],
  options?: {
    readonly model: TargetModelId;
    readonly ignoreNegativeField?: boolean;
    readonly msgLang?: PromptLanguage;
  },
): NormalizedNegatives {
  const hints = Array.from(new Set(rawHints.map((h) => h.trim()).filter(Boolean)));
  if (hints.length === 0) {
    return { inlineExclusions: [], positiveAnchors: [], cliNoTerms: [] };
  }

  const effectiveMode: NegativeHandlingMode =
    options?.ignoreNegativeField && mode === "dedicated_field"
      ? options.model === "pixverse"
        ? "positive_rewrite"
        : "inline_selective"
      : mode;

  if (effectiveMode === "dedicated_field") {
    const mapped = hints.map((h) => {
      if (lang === "zh") {
        const lower = h.toLowerCase();
        return DEDICATED_NEGATIVE_ZH_MAP[lower] ?? h;
      }
      return h;
    });
    const separator = lang === "zh" ? "，" : ", ";
    return {
      dedicatedField: mapped.join(separator),
      inlineExclusions: [],
      positiveAnchors: [],
      cliNoTerms: [],
    };
  }

  if (effectiveMode === "cli_flag_no") {
    const cleanTerms = hints.map((h) => h.replace(/^(?:no|without)\s+/i, "").trim());
    return {
      inlineExclusions: [],
      positiveAnchors: [],
      cliNoTerms: cleanTerms,
    };
  }

  const inlineExclusions: string[] = [];
  const positiveAnchors: string[] = [];

  for (const hint of hints) {
    const matched = negativeEntry(hint);
    if (matched) {
      // Strict adapters would strip a bare exclusion after joining, leaving its separator.
      // PixVerse keeps the existing mixed phrase order when its dedicated field is ignored.
      if (effectiveMode === "positive_rewrite") {
        const retained = !matched.isAudioOrSubtitle || mode === "dedicated_field";
        pushUniqueWarning(warnings, negativeOutcome(matched, options?.model, options?.msgLang ?? lang, retained));
        if (!retained) continue;
      }
      if (effectiveMode === "inline_selective" && matched.isAudioOrSubtitle) {
        const clause = lang === "zh" ? matched.zh : matched.en;
        if (!inlineExclusions.includes(clause)) {
          inlineExclusions.push(clause);
        }
      } else {
        const positive = lang === "zh" ? matched.zh : matched.en;
        if (!positiveAnchors.includes(positive)) {
          positiveAnchors.push(positive);
        }
      }
    } else {
      // Unmapped negative hint: never strip "no" and inject the defect word as a positive anchor!
      const msgLang = options?.msgLang ?? lang;
      pushUniqueWarning(warnings, {
        code: "R5_UNMAPPED_NEGATIVE_DROPPED",
        message: pickMsg(
          msgLang,
          `负面提示「${hint}」在「${options?.model ?? "target"}」无对应正向锚点，已安全剔除避免反向生成缺陷。`,
          `Unmapped negative hint "${hint}" on "${options?.model ?? "target"}" was safely omitted rather than inverted into a positive prompt.`,
        ),
        field: "negativeHints",
      });
    }
  }

  return {
    inlineExclusions,
    positiveAnchors,
    cliNoTerms: [],
  };
}

// --- R6: Dialogue & Audio Formatting ---
export function formatDialogueLine(
  line: DialogueLine,
  model: TargetModelId,
  lang: PromptLanguage,
): string {
  const speaker = line.speaker ?? (lang === "zh" ? "角色" : "A character");
  const emotion = line.emotion ?? (lang === "zh" ? "自然" : "calmly");
  const text = line.text.trim();
  const lineLang = line.language ?? (/[一-鿿]/.test(text) ? "中文" : "English");

  switch (model) {
    case "veo":
      // Colon format without quotes to prevent subtitle rendering
      return `${speaker} says: ${text}`;
    case "seedance":
      return `${speaker}台词（${emotion}）："${text}"`;
    case "hailuo":
      return `<d>${text}</d>`;
    case "vidu":
      return `对白（${speaker}，${lineLang}）：「${text}」`;
    case "wan":
      return `人声：${speaker}说道"${text}"，语气${emotion}`;
    case "pika":
      return `${speaker}, ${emotion}, says "${text}".`;
    case "pixverse":
      return `${speaker} says "${text}"`;
    case "kling":
    default:
      return lang === "zh"
        ? `对白：${speaker}（${emotion}）说："${text}"`
        : `Dialogue: ${speaker} says "${text}" (${emotion}).`;
  }
}

// --- R7: Multi-Shot Segment Formatting ---
export function formatSegments(
  segments: readonly CanonicalSegment[],
  model: TargetModelId,
  lang: PromptLanguage,
  warnings: CompileWarning[],
  msgLang: PromptLanguage = lang,
): string[] {
  if (segments.length === 0) {
    return [];
  }

  const singleShotModels: ReadonlySet<TargetModelId> = new Set([
    "veo",
    "runway",
    "luma",
    "midjourney",
    "seedream",
    "nano_banana",
    "gpt_image",
    "flux",
    "qwen_image",
  ]);

  if (segments.length > 1 && singleShotModels.has(model)) {
    pushUniqueWarning(warnings, {
      code: "R7_MULTISHOT_SPLIT_RECOMMENDED",
      message: pickMsg(
        msgLang,
        `模型「${model}」更适合单镜头连续生成；建议将多镜头分段拆分为多个独立任务，并通过统一主角描述与 seed 保持一致性。`,
        `Model "${model}" works best with a single continuous shot; split multi-shot segments into separate tasks sharing character description and seed.`,
      ),
      field: "canonicalOverrides.segments",
    });
  }

  return segments.map((seg, idx) => {
    const t0 = Math.round(seg.startSec);
    const t1 = Math.round(seg.endSec);
    const body =
      (lang === "zh" ? seg.prompt?.zh ?? seg.prompt?.en : seg.prompt?.en ?? seg.prompt?.zh) ??
      "";
    const r4Body = applyR4IpStyleRewrite(body.trim(), lang, warnings, msgLang);
    const cleanBody = applyR11AbstractReplacement(r4Body, lang, warnings, msgLang);

    switch (model) {
      case "kling":
        return `${t0}–${t1}s | ${cleanBody}`;
      case "seedance":
        return `${t0}-${t1}秒：${cleanBody}`;
      case "hailuo":
        return idx === 0
          ? `[Shot 1] ${cleanBody}`
          : `[Shot ${idx + 1}] At 00:${String(t0).padStart(2, "0")}.000, the camera cuts to ${cleanBody}`;
      case "vidu":
        return `镜头${idx + 1}：${cleanBody}`;
      case "wan":
        return idx === 0
          ? `第1个镜头[${t0}-${t1}秒]${cleanBody}`
          : `第${idx + 1}个镜头[${t0}-${t1}秒]硬切转场，${cleanBody}`;
      case "pika":
        return idx === 0
          ? `[Shot 1] ${cleanBody}`
          : `[Shot ${idx + 1}] at 00:${String(t0).padStart(2, "0")}: ${cleanBody}`;
      default:
        return cleanBody;
    }
  });
}

// --- R9: Reference Assets Formatting ---
export function formatReferences(
  refs: readonly CanonicalReference[],
  model: TargetModelId,
  lang: PromptLanguage,
): string[] {
  if (refs.length === 0) {
    return [];
  }

  return refs.map((ref, idx) => {
    const num = idx + 1;
    if (ref.role === "reference_audio" || ref.role === "voice") {
      const description = ref.role === "voice"
        ? pickMsg(lang, "音色参考", "voice reference")
        : pickMsg(lang, "音频参考", "audio reference");
      const tag = model === "seedance" ? "[音频" + num + "]" :
        model === "wan" ? pickMsg(lang, "音频 ", "Audio ") + num : "@Audio" + num;
      return [tag, description, ref.keep, ref.drop].filter(Boolean).join(" ");
    }
    const keep = ref.keep ?? (lang === "zh" ? "主体特征" : "subject identity");
    const drop = ref.drop ?? (lang === "zh" ? "无关背景" : "original background");

    switch (model) {
      case "kling": {
        const tag =
          ref.role === "reference_video" || ref.role === "feature_video" || ref.role === "base_video"
            ? `@Video${num}`
            : ref.role === "element"
              ? `@Element${num}`
              : `@Image${num}`;
        return `${tag} (${ref.role}): keep ${keep}, drop ${drop}.`;
      }
      case "seedance": {
        const tag = ref.role.includes("video") ? `[视频${num}]` : `@图片${num}`;
        const roleZhMap: Record<string, string> = {
          first_frame: "首帧画面",
          last_frame: "尾帧画面",
          middle_frame: "中间关键帧",
          reference_image: "角色/场景参考图",
          reference_video: "运动参考视频",
          feature_video: "运镜特征视频",
          base_video: "待编辑原视频",
          reference_audio: "参考音频",
          voice: "音色参考",
          element: "主体要素图",
        };
        const roleLabel = lang === "zh" ? (roleZhMap[ref.role] ?? ref.role) : ref.role;
        return `${tag}作为${roleLabel}，保留${keep}，舍弃${drop}`;
      }
      case "wan": {
        const tag = ref.role.includes("video") ? `视频 ${num}` : `图 ${num}`;
        return `${tag}保留${keep}，去除${drop}`;
      }
      case "vidu":
        return `@${num} 保留${keep}，去除${drop}`;
      case "hailuo":
      case "pika": {
        const tag = ref.role.includes("video")
          ? `@Video${num}`
          : `@Image${num}`;
        return `${tag}: keep ${keep}, drop ${drop}.`;
      }
      default:
        return lang === "zh"
          ? `参考${num}保留${keep}，去除${drop}`
          : `Reference ${num}: preserve ${keep}, replace ${drop}.`;
    }
  });
}

// --- R8: Duration & Aspect Ratio Clamping ---
export function clampDurationRange(
  requested: number | undefined,
  min: number,
  max: number,
  defaultSec: number,
  warnings: CompileWarning[],
  model: TargetModelId,
  msgLang: PromptLanguage = "en",
): number {
  if (requested === undefined) {
    return defaultSec;
  }
  const rounded = Math.round(requested);
  if (rounded < min) {
    pushUniqueWarning(warnings, {
      code: "R8_DURATION_CLAMPED",
      message: pickMsg(
        msgLang,
        `${model} 已将时长从 ${requested} 秒限制为最短支持时长 ${min} 秒。`,
        `${model} clamped duration from ${requested}s to minimum ${min}s.`,
      ),
      field: "specs.duration_and_fps.duration_sec",
    });
    return min;
  }
  if (rounded > max) {
    pushUniqueWarning(warnings, {
      code: "R8_DURATION_CLAMPED",
      message: pickMsg(
        msgLang,
        `${model} 已将时长从 ${requested} 秒限制为最长支持时长 ${max} 秒。`,
        `${model} clamped duration from ${requested}s to maximum ${max}s.`,
      ),
      field: "specs.duration_and_fps.duration_sec",
    });
    return max;
  }
  if (rounded !== requested) {
    pushUniqueWarning(warnings, {
      code: "R8_DURATION_CLAMPED",
      message: pickMsg(
        msgLang,
        `${model} 仅支持整数秒档位，已将时长从 ${requested} 秒取整为 ${rounded} 秒。`,
        `${model} requires integer seconds; rounded duration from ${requested}s to ${rounded}s.`,
      ),
      field: "specs.duration_and_fps.duration_sec",
    });
  }
  return rounded;
}

export const LUMA_DURATIONS = [5, 10] as const;

export function nearestDiscreteDuration(
  requested: number,
  allowed: readonly number[],
  defaultSec: number,
): number {
  let best = allowed[0] ?? defaultSec;
  let bestDist = Math.abs(requested - best);
  for (const candidate of allowed) {
    const dist = Math.abs(requested - candidate);
    // On tie (e.g. 5s between 4 and 6), prefer larger safe duration (6s)
    if (dist < bestDist || (dist === bestDist && candidate > best)) {
      best = candidate;
      bestDist = dist;
    }
  }
  return best;
}

export function clampDurationDiscrete(
  requested: number | undefined,
  allowed: readonly number[],
  defaultSec: number,
  warnings: CompileWarning[],
  model: TargetModelId,
  msgLang: PromptLanguage = "en",
): number {
  if (requested === undefined) {
    return defaultSec;
  }
  if (allowed.includes(requested)) {
    return requested;
  }
  const best = nearestDiscreteDuration(requested, allowed, defaultSec);
  pushUniqueWarning(warnings, {
    code: "R8_DURATION_CLAMPED",
    message: pickMsg(
      msgLang,
      `${model} 已将时长从 ${requested} 秒匹配为最接近的支持档位 ${best} 秒。`,
      `${model} clamped duration from ${requested}s to nearest supported value ${best}s.`,
    ),
    field: "specs.duration_and_fps.duration_sec",
  });
  return best;
}

const VERSIONED_DURATION_MODELS = ["pixverse", "pika", "hailuo", "seedance", "kling"] as const;
type VersionedDurationModel = (typeof VERSIONED_DURATION_MODELS)[number];

export function hasVersionedDurationRule(model: TargetModelId): model is VersionedDurationModel {
  return VERSIONED_DURATION_MODELS.some((candidate) => candidate === model);
}

export function isExplicitKlingFlash(requestedVersion: string | undefined): boolean {
  const version = requestedVersion?.trim() ?? "";
  return /flash/i.test(version) && !/[/(),…]|\b(?:latest|legacy|still|GA)\b/i.test(version);
}

function routedDurationRule(
  model: VersionedDurationModel,
  version: string,
  ignoredParams: readonly string[],
) {
  const base = { model, modality: "video", defaultDurationSec: 5 } as const;
  switch (model) {
    case "pixverse":
      return ignoredParams.includes("negative_prompt")
        ? { ...base, kind: "range", minDurationSec: 1, maxDurationSec: 15 } as const
        : { ...base, kind: "discrete", allowedDurations: [5, 8, 10] } as const;
    case "pika":
      return ignoredParams.includes("audio")
        ? { ...base, kind: "discrete", allowedDurations: [5, 10] } as const
        : { ...base, kind: "range", minDurationSec: 5, maxDurationSec: 15 } as const;
    case "hailuo":
      return ignoredParams.includes("audio")
        ? { ...base, kind: "discrete", allowedDurations: [6, 10], defaultDurationSec: 6 } as const
        : { ...base, kind: "range", minDurationSec: 4, maxDurationSec: 15 } as const;
    case "seedance":
      return {
        ...base,
        kind: "range",
        minDurationSec: version.includes("1.0") ? 2 : 4,
        maxDurationSec: version.includes("1.") ? 12 : version.includes("2.0") ? 15 : 30,
      } as const;
    case "kling":
      return { ...base, kind: "range", minDurationSec: 3, maxDurationSec: isExplicitKlingFlash(version) ? 20 : 30 } as const;
    default:
      model satisfies never;
      throw new Error("Unsupported versioned duration model: " + String(model));
  }
}

/** Use the final routed version, accepting legacy profile labels for timeline callers. */
export function getVersionedDurationRule(
  model: VersionedDurationModel,
  requestedVersion?: string,
  fallbackVersion = DEFAULT_MODEL_VERSIONS[model],
) {
  const rawVersion = requestedVersion ?? (model === "kling" ? DEFAULT_MODEL_VERSIONS.kling : fallbackVersion);
  const version = model === "seedance"
    ? /\b(?:1|2)\.\d\b/.exec(rawVersion)?.[0] ?? rawVersion
    : rawVersion;
  return routedDurationRule(model, version, resolveIgnoredParams(model, version));
}

export function clampVersionedDuration(
  model: VersionedDurationModel, ctx: RoutedContext, warnings: CompileWarning[], msgLang: PromptLanguage,
): number {
  const rule = routedDurationRule(model, ctx.modelVersion, ctx.ignoredParams);
  const seconds = ctx.specs.duration_and_fps?.duration_sec;
  return rule.kind === "discrete"
    ? clampDurationDiscrete(seconds, rule.allowedDurations, rule.defaultDurationSec, warnings, model, msgLang)
    : clampDurationRange(seconds, rule.minDurationSec, rule.maxDurationSec, rule.defaultDurationSec, warnings, model, msgLang);
}

export interface AspectClampResult {
  readonly ratio: string;
  readonly clamped: boolean;
  readonly compositionHint?: string;
}

export function clampAspectRatio(
  requested: string | undefined,
  allowed: readonly string[],
  fallback: string,
  warnings: CompileWarning[],
  model: TargetModelId,
  msgLang: PromptLanguage = "en",
): AspectClampResult {
  if (!requested) {
    return { ratio: fallback, clamped: false };
  }
  if (allowed.includes(requested)) {
    return { ratio: requested, clamped: false };
  }

  // Choose orientation-preserving fallback when possible
  let chosen = fallback;
  if (requested === "9:16" || requested === "3:4" || requested === "9:21" || requested === "2:3") {
    chosen = allowed.find((r) => r === "9:16" || r === "3:4") ?? fallback;
  } else if (requested === "21:9" || requested === "16:9" || requested === "4:3" || requested === "3:2") {
    chosen = allowed.find((r) => r === "16:9" || r === "4:3") ?? fallback;
  } else if (requested === "1:1") {
    chosen = allowed.find((r) => r === "1:1") ?? fallback;
  }

  pushUniqueWarning(warnings, {
    code: "R8_ASPECT_RATIO_CLAMPED",
    message: pickMsg(
      msgLang,
      `${model} 不支持画幅比例「${requested}」，已在生成参数中自动调整为「${chosen}」。`,
      `${model} does not support aspect_ratio "${requested}"; clamped to "${chosen}" in params.`,
    ),
    field: "specs.aspect_ratio",
  });

  // Composition guidance WITHOUT injecting D4 ratio numbers into prompt text
  const compositionHint =
    requested === "21:9"
      ? "cinematic widescreen framing"
      : requested === "9:16" || requested === "3:4"
        ? "vertical portrait framing"
        : undefined;

  return {
    ratio: chosen,
    clamped: true,
    ...(compositionHint !== undefined ? { compositionHint } : {}),
  };
}

// --- R12: Length Budget Trimming ---
export function enforceLengthBudget(
  sections: Array<{ readonly priority: number; readonly text: string }>,
  joiner: string,
  maxLengthChars: number,
  warnings: CompileWarning[],
  model: TargetModelId,
  msgLang: PromptLanguage = "en",
): string {
  const assemble = (items: Array<{ readonly priority: number; readonly text: string }>): string =>
    items
      .map((s) => s.text.trim())
      .filter(Boolean)
      .join(joiner);

  const working = [...sections];
  let compiled = assemble(working);
  if (compiled.length <= maxLengthChars) {
    return compiled;
  }

  // Drop lowest priority (higher priority number) optional clauses first; priority <= 1 is protected (subject/action/cameraMove/dialogue)
  const removableIndices = working
    .map((s, idx) => ({ idx, priority: s.priority }))
    .filter((item) => item.priority > 1)
    .sort((a, b) => b.priority - a.priority);

  for (const item of removableIndices) {
    working[item.idx] = { priority: item.priority, text: "" };
    compiled = assemble(working);
    if (compiled.length <= maxLengthChars) {
      pushUniqueWarning(warnings, {
        code: "R12_PROMPT_TRUNCATED",
        message: pickMsg(
          msgLang,
          `${model} 提示词超出 ${maxLengthChars} 字符上限，已按 R12 槽位优先级自动裁剪低优片段。`,
          `${model} prompt exceeded ${maxLengthChars} chars and was trimmed by R12 slot priority.`,
        ),
        field: "prompt",
      });
      return compiled;
    }
  }

  // Hard fallback slice on word/sentence boundary if still over budget
  pushUniqueWarning(warnings, {
    code: "R12_PROMPT_TRUNCATED",
    message: pickMsg(
      msgLang,
      `${model} 提示词超出 ${maxLengthChars} 字符上限，已执行截断处理。`,
      `${model} prompt exceeded ${maxLengthChars} chars and was hard-truncated.`,
    ),
    field: "prompt",
  });
  return compiled.slice(0, maxLengthChars).trimEnd();
}

// --- Slot Collector ---
type ElementSlotKey =
  | "subject"
  | "look"
  | "action"
  | "scene"
  | "era"
  | "timeWeather"
  | "style"
  | "lighting"
  | "color"
  | "fx"
  | "shot"
  | "angle"
  | "cameraMove"
  | "lens"
  | "speed"
  | "edit"
  | "texture"
  | "ambience"
  | "sfx"
  | "voice"
  | "music"
  | "other";

function classifyElementSlot(el: Element): ElementSlotKey {
  const f = el.field;
  const id = el.id;
  if (f === "1.1_role" || id.startsWith("D1.ROLE.")) {
    return "subject";
  }
  if (f === "1.2_look" || id.startsWith("D1.LOOK.")) {
    return "look";
  }
  if (f === "1.3_action" || id.startsWith("D1.ACT.")) {
    return "action";
  }
  if (f === "2.1_scene" || id.startsWith("D2.SCENE.")) {
    return "scene";
  }
  if (f === "2.2_era" || id.startsWith("D2.ERA.")) {
    return "era";
  }
  if (f === "2.3_time" || f === "2.3_atmosphere" || id.startsWith("D2.TIME.") || id.startsWith("D2.WEATHER.")) {
    return "timeWeather";
  }
  if (f === "2.4_vfx" || id.startsWith("D2.FX.") || id.startsWith("D3.FX.")) {
    return "fx";
  }
  if (f === "3.1_art_style" || id.startsWith("D3.ART.")) {
    return "style";
  }
  if (f === "3.2_genre" || id.startsWith("D3.GENRE.")) {
    return "style";
  }
  if (f === "3.3_lighting" || id.startsWith("D3.LIGHT.")) {
    return "lighting";
  }
  if (f === "3.4_color" || id.startsWith("D3.COLOR.")) {
    return "color";
  }
  if (f === "3.6_texture" || id.startsWith("D3.LOOK.") || id.startsWith("D3.MAT.")) {
    return "texture";
  }
  if (id.startsWith("D3.SHOT.")) {
    return "shot";
  }
  if (id.startsWith("D3.ANGLE.")) {
    return "angle";
  }
  if (id.startsWith("D3.MOVE.")) {
    return "cameraMove";
  }
  if (id.startsWith("D3.LENS.")) {
    return "lens";
  }
  if (id.startsWith("D3.SPEED.")) {
    return "speed";
  }
  if (id.startsWith("D3.EDIT.")) {
    return "edit";
  }
  if (f === "3.5_camera") {
    const bag = buildElementTextBag(el);
    if (bag.includes("angle") || bag.includes("机位") || bag.includes("视角")) {
      return "angle";
    }
    if (bag.includes("shot") || bag.includes("景别") || bag.includes("特写") || bag.includes("中景")) {
      return "shot";
    }
    if (bag.includes("lens") || bag.includes("景深") || bag.includes("焦")) {
      return "lens";
    }
    return "cameraMove";
  }
  if (f === "A.3_voice" || id.startsWith("SND.VOICE.")) {
    return "voice";
  }
  if (
    f === "A.1_bgm" ||
    id.startsWith("SND.BGM.") ||
    id.startsWith("SND.MUSIC.") ||
    id.startsWith("SND.MOOD.") ||
    id.startsWith("SND.MIX.")
  ) {
    return "music";
  }
  if (f === "A.2_sfx" || id.startsWith("SND.AMB.") || id.startsWith("SND.SFX.")) {
    return id.startsWith("SND.SFX.") ? "sfx" : "ambience";
  }
  if (f === "A.4_asmr" || id.startsWith("SND.ASMR.")) {
    return "ambience";
  }
  return "other";
}

/**
 * Resolves a recipe's clean `fallback_prompt` for `(model, lang)` with R4/R11 rewrites.
 */
export function resolveRecipeFallbackPrompt(
  recipe: Recipe,
  model: TargetModelId,
  lang: PromptLanguage,
  warnings: CompileWarning[],
  msgLang: PromptLanguage = lang,
  ctx?: RoutedContext,
): string | null {
  const templates = recipe.native_templates;
  if (!templates) {
    return null;
  }

  const orderedEntries = [
    templates[model],
    templates["default"],
    ...Object.values(templates),
  ];

  const titleText = recipe.name[lang].trim();
  const candidates: string[] = [];
  for (const entry of orderedEntries) {
    if (!entry || typeof entry !== "object" || !entry.fallback_prompt) {
      continue;
    }
    const text = entry.fallback_prompt[lang]?.trim();
    if (text) {
      candidates.push(text);
    }
  }

  if (candidates.length === 0) {
    return null;
  }

  const richer = candidates.find((text) => text !== titleText);
  if (!richer) return null;
  let chosen = ctx ? bindRecipeInputs(richer, recipe.id, ctx, lang) : richer;
  if (!chosen) {
    return null;
  }

  chosen = applyR4IpStyleRewrite(chosen, lang, warnings, msgLang);
  chosen = applyR11AbstractReplacement(chosen, lang, warnings, msgLang);
  return chosen.trim() || null;
}

const ZH_SUBJECT_CLASSIFIER_RE = /^(?:一位|一名|一个|一只|一条|一头|一对)\s*/u;
const ZH_GENERIC_AGE_ANCHOR_RE = /^(一[位名个只条头])(.+?)的(?:年轻人|成年人|中年人|老人|人)$/u;
const EN_SUBJECT_ARTICLE_RE = /^(?:a|an|the)\s+/i;

function stripZhSecondaryTrait(raw: string): { readonly kind: "adj" | "noun"; readonly text: string } {
  const noCls = raw.trim().replace(ZH_SUBJECT_CLASSIFIER_RE, "").trim();
  if (noCls.endsWith("的人") && noCls.length > 2) {
    return { kind: "adj", text: noCls.slice(0, -2).trim() };
  }
  return { kind: "noun", text: noCls };
}

function stripEnSecondaryTrait(raw: string): string {
  const noArt = raw.trim().replace(EN_SUBJECT_ARTICLE_RE, "").trim();
  if (/\s+person$/i.test(noArt)) {
    return noArt.replace(/\s+person$/i, "").trim();
  }
  return noArt;
}

/**
 * Fuses a subject anchor element and complementary role traits into a single natural phrase,
 * stripping duplicate leading classifiers (`一位`/`一个`/`a`/`an`).
 */
export function composeSubjectIdentity(
  anchor: Element | undefined,
  traits: readonly Element[],
  model: TargetModelId,
  lang: PromptLanguage,
  warnings: CompileWarning[],
  msgLang: PromptLanguage = lang,
): string {
  const baseOrdered = anchor ? [anchor, ...traits] : [...traits];
  const isHumanGroup =
    !anchor ||
    anchor.id.startsWith("D1.ROLE.HUMAN.") ||
    isHumanAgeElement(anchor.id) ||
    isHumanRoleTraitElement(anchor.id);
  const ageIndex =
    lang === "zh" && isHumanGroup
      ? baseOrdered.findIndex((el) => isHumanAgeElement(el.id))
      : -1;
  const ordered =
    ageIndex > 0
      ? [
          baseOrdered[ageIndex]!,
          ...baseOrdered.slice(0, ageIndex),
          ...baseOrdered.slice(ageIndex + 1),
        ]
      : baseOrdered;
  const phrases: string[] = [];
  for (const el of ordered) {
    const phrase = selectElementPhrase(el, model, lang, warnings, msgLang);
    if (phrase && !phrases.includes(phrase)) {
      phrases.push(phrase);
    }
  }
  if (phrases.length === 0) {
    return "";
  }
  if (phrases.length === 1) {
    return phrases[0]!;
  }

  const primary = phrases[0]!;
  const secondaries = phrases.slice(1);

  if (lang === "zh") {
    const adjMods: string[] = [];
    const nounTraits: string[] = [];
    for (const sec of secondaries) {
      const parsed = stripZhSecondaryTrait(sec);
      if (!parsed.text) continue;
      if (parsed.kind === "adj") {
        adjMods.push(parsed.text);
      } else {
        nounTraits.push(parsed.text);
      }
    }

    const genericMatch = ZH_GENERIC_AGE_ANCHOR_RE.exec(primary);
    if (genericMatch) {
      const cls = genericMatch[1]!;
      const coreMod = genericMatch[2]!;
      const allMods = [coreMod, ...adjMods].filter((m) => m.length > 0);
      if (nounTraits.length > 0) {
        const primaryNoun = nounTraits[0]!;
        const extraNouns = nounTraits.slice(1);
        const modPrefix = allMods.length > 0 ? `${allMods.join("、")}的` : "";
        const extraSuffix = extraNouns.length > 0 ? `（${extraNouns.join("、")}）` : "";
        return `${cls}${modPrefix}${primaryNoun}${extraSuffix}`;
      }
      if (allMods.length > 0) {
        return `${cls}${allMods.join("、")}的年轻人`;
      }
    }

    const mergedSecondaries = [
      ...adjMods.map((m) => `${m}的`),
      ...nounTraits,
    ].filter((s) => s.length > 0);
    return mergedSecondaries.length > 0
      ? `${primary}（${mergedSecondaries.join("，")}）`
      : primary;
  }

  const cleanSecondaries = secondaries
    .map(stripEnSecondaryTrait)
    .filter((s) => s.length > 0);
  return cleanSecondaries.length > 0
    ? `${primary}, ${cleanSecondaries.join(", ")}`
    : primary;
}

function resolveElementFromMap(
  rawId: string,
  byId: ReadonlyMap<string, Element>,
): Element | undefined {
  return byId.get(rawId);
}

function isHumanTraitMergeablePair(elements: readonly Element[]): boolean {
  let hasAgeOrArchetype = false;
  let hasTrait = false;
  for (const el of elements) {
    if (isHumanAgeElement(el.id)) {
      hasAgeOrArchetype = true;
    } else if (isHumanRoleTraitElement(el.id)) {
      hasTrait = true;
    } else {
      // Non-human entity (e.g. wolf_pack, domestic_cat, battle_mecha) must never fuse as single human
      return false;
    }
  }
  return hasAgeOrArchetype && hasTrait;
}

export function collectNormalizedSlots(
  ctx: RoutedContext,
  lang: PromptLanguage,
  negativeMode: NegativeHandlingMode,
  options: {
    readonly supportsAudio: boolean;
    readonly ignoreNegativeField?: boolean;
    readonly dropCameraMoveForImage?: boolean;
  },
  warnings: CompileWarning[],
): NormalizedSlots {
  const slots: {
    subject: string[];
    look: string[];
    action: string[];
    scene: string[];
    era: string[];
    timeWeather: string[];
    style: string[];
    lighting: string[];
    color: string[];
    fx: string[];
    shot: string[];
    angle: string[];
    cameraMove: string[];
    lens: string[];
    speed: string[];
    edit: string[];
    texture: string[];
    ambience: string[];
    sfx: string[];
    voice: string[];
    music: string[];
    other: string[];
  } = {
    subject: [],
    look: [],
    action: [],
    scene: [],
    era: [],
    timeWeather: [],
    style: [],
    lighting: [],
    color: [],
    fx: [],
    shot: [],
    angle: [],
    cameraMove: [],
    lens: [],
    speed: [],
    edit: [],
    texture: [],
    ambience: [],
    sfx: [],
    voice: [],
    music: [],
    other: [],
  };

  const msgLang = resolveMessageLanguage(ctx.input);
  let droppedAudio = false;
  let droppedCameraMove = false;

  const elementById = new Map<string, Element>();
  for (const el of ctx.elements) {
    elementById.set(el.id, el);
    for (const alias of el.alias_ids ?? []) {
      if (!elementById.has(alias)) {
        elementById.set(alias, el);
      }
    }
  }

  const groupedIds = new Set<string>();
  const recipeSubjectIdentities: string[] = [];
  const spatialAnchorSummary: string[] = [];
  const i2vSubjectMotions: string[] = [];

  const spatialBindings = resolveSpatialDirectiveBindings(
    ctx.input.subjectGroups ?? [],
    ctx.input.spatialDirectives,
    warnings,
    msgLang,
  );

  if (ctx.input.subjectGroups && ctx.input.subjectGroups.length > 0) {
    interface ResolvedSubjectGroup {
      readonly sourceIndex: number;
      readonly anchor?: Element | undefined;
      readonly traits: Element[];
      readonly looks: Element[];
      readonly actions: Element[];
      readonly voices: Element[];
      readonly expressionMode: "inherit" | "override" | "clear" | "neutral";
      readonly nonHuman: boolean;
    }
    const resolvedGroups: ResolvedSubjectGroup[] = [];

    for (let groupIdx = 0; groupIdx < ctx.input.subjectGroups.length; groupIdx += 1) {
      const group = ctx.input.subjectGroups[groupIdx]!;
      const anchor = group.anchorId ? resolveElementFromMap(group.anchorId, elementById) : undefined;
      if (anchor) groupedIds.add(anchor.id);

      const traits: Element[] = [];
      for (const tid of group.traitIds ?? []) {
        const el = resolveElementFromMap(tid, elementById);
        if (el) {
          groupedIds.add(el.id);
          traits.push(el);
        }
      }

      const looks: Element[] = [];
      for (const lid of group.lookIds ?? []) {
        const el = resolveElementFromMap(lid, elementById);
        if (el) {
          groupedIds.add(el.id);
          looks.push(el);
        }
      }

      const actions: Element[] = [];
      for (const aid of group.actionIds ?? []) {
        const el = resolveElementFromMap(aid, elementById);
        if (el) {
          groupedIds.add(el.id);
          actions.push(el);
        }
      }

      const voices: Element[] = [];
      for (const vid of group.voiceIds ?? []) {
        const el = resolveElementFromMap(vid, elementById);
        if (el) {
          groupedIds.add(el.id);
          if (!options.supportsAudio) {
            droppedAudio = true;
          } else {
            voices.push(el);
          }
        }
      }

      const expressionMode = group.expressionMode ?? "inherit";
      const nonHuman =
        (anchor !== undefined && !anchor.id.startsWith("D1.ROLE.HUMAN.") && anchor.id.startsWith("D1.ROLE.")) ||
        (anchor === undefined && traits.some((t) => t.id.startsWith("D1.ROLE.") && !t.id.startsWith("D1.ROLE.HUMAN.")));
      if (anchor || traits.length > 0 || looks.length > 0 || actions.length > 0 || voices.length > 0) {
        resolvedGroups.push({ sourceIndex: groupIdx, anchor, traits, looks, actions, voices, expressionMode, nonHuman });
      }
      // R10: cross-species action inference only warns (never blocks) and keeps intentional
      // anthropomorphism possible. Example: golden retriever anchor + cat kneading action.
      if (nonHuman) {
        const roleIds = [
          ...(anchor ? [anchor.id] : []),
          ...traits.map((t) => t.id),
        ];
        const normalizeRoleSpecies = (rid: string): string | undefined => {
          const fiveSeg = /^D1\.ROLE\.ANIMAL\.([A-Z0-9_]+)\./.exec(rid);
          if (fiveSeg?.[1]) {
            const raw = fiveSeg[1];
            if (raw === "PET_DOG") return "DOG";
            if (raw === "PET_CAT") return "CAT";
            return raw;
          }
          const fourSeg = /^D1\.ROLE\.ANIMAL\.([a-z0-9_]+)$/.exec(rid);
          if (fourSeg?.[1]) {
            const slug = fourSeg[1];
            if (slug === "cat" || slug.startsWith("cat_")) return "CAT";
            if (slug === "dog" || slug.startsWith("dog_")) return "DOG";
            if (slug === "bird" || slug.startsWith("bird_")) return "BIRD";
          }
          return undefined;
        };
        const SPECIES_SPECIFIC_ACTION_GROUPS = new Set(["CAT", "DOG", "BIRD"]);
        const species = new Set<string>();
        for (const rid of roleIds) {
          const normalized = normalizeRoleSpecies(rid);
          if (normalized) species.add(normalized);
        }
        if (species.size === 1) {
          const anchorSpecies = [...species][0]!;
          for (const action of actions) {
            const am = /^D1\.ACT\.ANIMAL\.([A-Z0-9_]+)\./.exec(action.id);
            if (
              am?.[1] &&
              SPECIES_SPECIFIC_ACTION_GROUPS.has(am[1]) &&
              am[1] !== anchorSpecies
            ) {
              pushUniqueWarning(warnings, {
                code: "CROSS_SPECIES_ACTION_WARNING",
                message: pickMsg(
                  msgLang,
                  `动作「${action.name.zh}」属于 ${am[1]} 物种，与主体 ${anchorSpecies} 不一致；已保留并提示，若为有意拟人化可忽略。`,
                  `Action "${action.name.en}" belongs to species ${am[1]} but the subject is ${anchorSpecies}; kept with a warning (ignore if intentional anthropomorphism).`,
                ),
                ...(action.field !== undefined ? { field: action.field } : {}),
              });
            }
          }
        }
      }
    }

    const resolveGroupGazeIntent = (
      g: ResolvedSubjectGroup,
      directiveGaze: "to_camera" | "off_camera" | "partner" | undefined,
    ): "to_camera" | "off_camera" | "partner" | undefined => {
      const allGroupElements = [...g.actions, ...g.traits, ...g.looks, ...g.voices];
      // Per-actor explicit camera-gaze exemption takes precedence on that actor only
      if (allGroupElements.some(isDirectCameraGazeElement)) {
        return "to_camera";
      }
      if (allGroupElements.some(isOffAxisDialogueElement)) {
        return "off_camera";
      }
      return directiveGaze;
    };

    const expressionActionPhrases = (
      g: ResolvedSubjectGroup,
      mode: "inherit" | "override" | "clear" | "neutral",
    ): string[] => {
      const expressionElements = g.actions.filter((el) => isExpressionElementId(el.id));
      const nonExpressionElements = g.actions.filter((el) => !isExpressionElementId(el.id));
      const phrases: string[] = [];
      if (mode !== "clear" && mode !== "neutral") {
        for (const el of expressionElements) {
          const phrase = selectElementPhrase(el, ctx.model, lang, warnings, msgLang);
          if (phrase) phrases.push(phrase);
        }
      }
      if (mode === "neutral") {
        phrases.push(lang === "zh" ? "神情平静自然，表情中性" : "calm neutral expression");
      }
      for (const el of nonExpressionElements) {
        const phrase = selectElementPhrase(el, ctx.model, lang, warnings, msgLang);
        if (phrase) phrases.push(phrase);
      }
      return phrases;
    };

    const nonHumanMode = resolvedGroups.some((g) => g.nonHuman);
    if (nonHumanMode) {
      // Non-human subjects never receive human-only age/gender/skin traits.
      for (const g of resolvedGroups) {
        if (!g.nonHuman) continue;
        for (let ti = g.traits.length - 1; ti >= 0; ti -= 1) {
          if (g.traits[ti]!.id.startsWith("D1.LOOK.SKIN_TONE")) {
            g.traits.splice(ti, 1);
          }
        }
      }
    }

    if (resolvedGroups.length === 1) {
      const only = resolvedGroups[0]!;
      const identity = composeSubjectIdentity(
        only.anchor,
        only.traits,
        ctx.model,
        lang,
        warnings,
        msgLang,
      );
      const directive = spatialBindings.directiveByGroupIndex.get(only.sourceIndex);
      const effectiveGaze = resolveGroupGazeIntent(only, directive?.gazeIntent);
      const spatialPhrase = directive
        ? formatSpatialDirectivePhrase(directive, effectiveGaze, lang)
        : "";
      const groupSep = lang === "zh" ? "，" : ", ";
      const subjectWithSpatial = [identity, spatialPhrase].filter(Boolean).join(groupSep);
      if (subjectWithSpatial) {
        slots.subject.push(subjectWithSpatial);
      }
      if (identity) {
        recipeSubjectIdentities.push(identity);
      }
      if (spatialPhrase) {
        spatialAnchorSummary.push(subjectWithSpatial || spatialPhrase);
      }
      for (const el of only.looks) {
        let phrase = selectElementPhrase(el, ctx.model, lang, warnings, msgLang);
        if (only.nonHuman) phrase = stripHumanSkinTextureForNonHuman(phrase, warnings, msgLang, el.field);
        if (phrase) slots.look.push(phrase);
      }
      for (const phrase of expressionActionPhrases(only, only.expressionMode)) {
        slots.action.push(phrase);
      }
      for (const el of only.voices) {
        const phrase = selectElementPhrase(el, ctx.model, lang, warnings, msgLang);
        if (phrase) slots.voice.push(phrase);
      }
    } else if (resolvedGroups.length >= 2) {
      const groupSep = lang === "zh" ? "，" : ", ";
      const clauseStrings: string[] = [];
      for (let i = 0; i < resolvedGroups.length; i += 1) {
        const g = resolvedGroups[i]!;
        const identity = composeSubjectIdentity(
          g.anchor,
          g.traits,
          ctx.model,
          lang,
          warnings,
          msgLang,
        );
        if (identity) {
          recipeSubjectIdentities.push(identity);
        }
        const directive = spatialBindings.directiveByGroupIndex.get(g.sourceIndex);
        const effectiveGaze = resolveGroupGazeIntent(g, directive?.gazeIntent);
        const spatialPhrase = directive
          ? formatSpatialDirectivePhrase(directive, effectiveGaze, lang)
          : "";
        const lookPhrases = g.looks
          .map((el) => {
            const phrase = selectElementPhrase(el, ctx.model, lang, warnings, msgLang);
            return g.nonHuman ? stripHumanSkinTextureForNonHuman(phrase, warnings, msgLang, el.field) : phrase;
          })
          .filter(Boolean);
        const actionPhrases = expressionActionPhrases(g, g.expressionMode);
        const voicePhrases = g.voices
          .map((el) => selectElementPhrase(el, ctx.model, lang, warnings, msgLang))
          .filter(Boolean);
        const body = [
          identity,
          spatialPhrase,
          lookPhrases.join(groupSep),
          actionPhrases.join(groupSep),
          voicePhrases.join(groupSep),
        ]
          .filter((p) => p.length > 0)
          .join(groupSep);
        const label = lang === "zh" ? `主体${i + 1}` : `Subject ${i + 1}`;
        if (body) {
          clauseStrings.push(`${label}${lang === "zh" ? "：" : ": "}${body}`);
        }
        if (spatialPhrase) {
          const anchorBody = [identity, spatialPhrase].filter(Boolean).join(groupSep);
          spatialAnchorSummary.push(`${label}${lang === "zh" ? "：" : ": "}${anchorBody}`);
        }
        const gazeOnlyPhrase =
          actionPhrases.length === 0 ? formatGazeIntentPhrase(effectiveGaze, lang) : "";
        const motionBody = [actionPhrases.join(groupSep), gazeOnlyPhrase]
          .filter((p) => p.length > 0)
          .join(groupSep);
        if (motionBody) {
          const motionLabel = identity ? `${label} (${identity})` : label;
          i2vSubjectMotions.push(`${motionLabel}${lang === "zh" ? "：" : ": "}${motionBody}`);
        }
      }
      if (clauseStrings.length > 0) {
        slots.subject.push(clauseStrings.join(lang === "zh" ? "；" : "; "));
      }
    }
  }

  // R09: when any group carries an explicit non-inherit expressionMode, flat expression elements
  // that were not attributed to a group must not leak back into the prompt (clear/neutral/override).
  const explicitExpressionModeActive =
    (ctx.input.subjectGroups ?? []).length > 0 &&
    (ctx.input.subjectGroups ?? []).every(
      (g) => g.expressionMode !== undefined && g.expressionMode !== "inherit",
    );
  const ungroupedSubjectElements: Element[] = [];
  const nonHumanUngrouped = hasNonHumanSubjectElements(
    ctx.elements
      .filter((el) => !groupedIds.has(el.id))
      .map((el) => el.id),
  );
  // R10: a non-human character pack bound via subjectGroups is still non-human; global style
  // elements (e.g. photoreal "real skin texture") must be stripped on that path too.
  const nonHumanGroupPresent =
    (ctx.input.subjectGroups ?? []).length > 0 &&
    ctx.input.subjectGroups!.some((g) => {
      const anchorId = g.anchorId ?? undefined;
      if (anchorId && anchorId.startsWith("D1.ROLE.") && !anchorId.startsWith("D1.ROLE.HUMAN.")) return true;
      const ids = [...(g.traitIds ?? [])];
      return ids.some((id) => id.startsWith("D1.ROLE.") && !id.startsWith("D1.ROLE.HUMAN."));
    }) &&
    !ctx.input.subjectGroups!.some((g) => (g.anchorId ?? "").startsWith("D1.ROLE.HUMAN."));
  const nonHumanFlatSkinStrip = nonHumanUngrouped || nonHumanGroupPresent;

  for (const el of ctx.elements) {
    if (groupedIds.has(el.id)) {
      continue;
    }
    if (explicitExpressionModeActive && isExpressionElementId(el.id)) {
      // R09: owned by an explicit expression-mode group (clear/neutral/override); never emit flat.
      continue;
    }
    const slotKey = classifyElementSlot(el);
    if (
      !options.supportsAudio &&
      (slotKey === "ambience" || slotKey === "sfx" || slotKey === "voice" || slotKey === "music" || el.dimension === "SND")
    ) {
      droppedAudio = true;
      continue;
    }

    if (options.dropCameraMoveForImage && (slotKey === "cameraMove" || slotKey === "speed" || slotKey === "edit")) {
      droppedCameraMove = true;
      continue;
    }

    if (slotKey === "subject") {
      ungroupedSubjectElements.push(el);
      continue;
    }

    let phrase = selectElementPhrase(el, ctx.model, lang, warnings, msgLang);
    if (nonHumanFlatSkinStrip) {
      phrase = stripHumanSkinTextureForNonHuman(phrase, warnings, msgLang, el.field);
    }
    if (phrase) {
      slots[slotKey].push(phrase);
    }
  }

  if (ungroupedSubjectElements.length > 0) {
    if (
      slots.subject.length === 0 &&
      ungroupedSubjectElements.length >= 2 &&
      isHumanTraitMergeablePair(ungroupedSubjectElements)
    ) {
      const mergedSubject = composeSubjectIdentity(
        ungroupedSubjectElements[0],
        ungroupedSubjectElements.slice(1),
        ctx.model,
        lang,
        warnings,
        msgLang,
      );
      if (mergedSubject) {
        slots.subject.push(mergedSubject);
        recipeSubjectIdentities.push(mergedSubject);
      }
    } else {
      for (const el of ungroupedSubjectElements) {
        const phrase = selectElementPhrase(el, ctx.model, lang, warnings, msgLang);
        if (phrase) {
          slots.subject.push(phrase);
          recipeSubjectIdentities.push(phrase);
        }
      }
    }
  }

  const initialSubjects =
    recipeSubjectIdentities.length > 0 ? recipeSubjectIdentities : [...slots.subject];
  let consumedSubject = false;
  const recipeActionPrompts: string[] = [];
  for (const recipe of ctx.recipes) {
    if (!options.supportsAudio && RECIPE_INPUT_SLOTS[recipe.id]?.includes("audio")) {
      pushUniqueWarning(warnings, {
        code: "RECIPE_INPUT_UNSUPPORTED", field: recipe.id,
        message: recipe.id + " · " + ctx.model + " " + ctx.modelVersion + pickMsg(msgLang,
          " 无法使用口型音频。", " cannot use lip-sync audio."),
      });
    }
    const rawRecipePrompt = resolveRecipeFallbackPrompt(
      recipe,
      ctx.model,
      lang,
      warnings,
      msgLang,
      ctx,
    );
    if (!rawRecipePrompt) {
      continue;
    }

    let expanded = rawRecipePrompt;
    const hasSubject2 = /\{subject2\}/i.test(expanded);
    const hasSubject = /\{subject\}/i.test(expanded);

    if (hasSubject2 && initialSubjects.length < 2) {
      pushUniqueWarning(warnings, {
        code: "RECIPE_INPUT_MISSING", field: "subject2",
        message: recipe.id + pickMsg(msgLang, " 缺少第二主体。", " requires a second subject."),
      });
      continue;
    }
    if (hasSubject || hasSubject2) {
      if (hasSubject2) {
        const primarySubject = initialSubjects[0]!;
        const secondarySubject = initialSubjects.slice(1).join(lang === "zh" ? "、" : ", ");
        expanded = expanded
          .replace(/\{subject\}/gi, () => primarySubject)
          .replace(/\{subject2\}/gi, () => secondarySubject);
      } else {
        const subjectText =
          initialSubjects.length > 0
            ? initialSubjects.join(lang === "zh" ? "、" : ", ")
            : lang === "zh"
              ? "画面中的主体"
              : "the subject";
        expanded = expanded.replace(/\{subject\}/gi, () => subjectText);
      }
      if (initialSubjects.length > 0 && recipeSubjectIdentities.length <= 1) {
        consumedSubject = true;
      }
    }

    recipeActionPrompts.push(expanded);
  }

  if (consumedSubject) {
    slots.subject.length = 0;
  }
  if (recipeActionPrompts.length > 0) {
    slots.action.unshift(...recipeActionPrompts);
  }

  const rawDialogue = ctx.input.canonicalOverrides?.dialogue ?? [];
  const dialogueLines = options.supportsAudio
    ? rawDialogue.map((d) => ({
        speaker: d.speaker ?? (lang === "zh" ? "角色" : "A character"),
        emotion: d.emotion ?? (lang === "zh" ? "自然" : "calmly"),
        text: d.text,
        language: d.language ?? lang,
      }))
    : [];

  if (!options.supportsAudio && (droppedAudio || rawDialogue.length > 0)) {
    pushUniqueWarning(warnings, {
      code: "AUDIO_UNSUPPORTED_DROPPED",
      message: pickMsg(
        msgLang,
        `模型「${ctx.model}」（${ctx.modelVersion}）不支持原生音频，已丢弃声音槽位（SND）与对白。`,
        `Model "${ctx.model}" (${ctx.modelVersion}) does not support native audio; SND slots and dialogue were dropped.`,
      ),
      field: "sound",
    });
  }

  if (droppedCameraMove) {
    pushUniqueWarning(warnings, {
      code: "CAMERA_MOVE_IGNORED_FOR_IMAGE",
      message: pickMsg(
        msgLang,
        `图片模型「${ctx.model}」不支持时序运镜与速度槽位，相关运镜控制已自动忽略。`,
        `Image model "${ctx.model}" ignores temporal camera movement/speed slots.`,
      ),
      field: "camera_move",
    });
  }

  const rawFreeText =
    (lang === "zh"
      ? ctx.input.canonicalOverrides?.freeText?.zh ?? ctx.input.canonicalOverrides?.freeText?.en
      : ctx.input.canonicalOverrides?.freeText?.en ?? ctx.input.canonicalOverrides?.freeText?.zh) ??
    "";
  // A3: free-text expression conflicts with explicit clear/neutral/override must warn without rewriting user text.
  const expressionModeGroups = (ctx.input.subjectGroups ?? []).filter(
    (g) => g.expressionMode === "clear" || g.expressionMode === "neutral" || g.expressionMode === "override",
  );
  if (expressionModeGroups.length > 0) {
    const conflictWord = findExpressionWordInFreeText(rawFreeText);
    if (conflictWord) {
      pushUniqueWarning(warnings, {
        code: "FREETEXT_EXPRESSION_CONFLICT",
        message: pickMsg(
          msgLang,
          `自由文本中的表情词「${conflictWord}」与主体表情语义（clear/neutral/override）可能冲突；已保留原文，请确认。`,
          `Free-text expression word "${conflictWord}" may conflict with subject expression semantics (clear/neutral/override); user text was preserved.`,
        ),
        field: "canonicalOverrides.freeText",
      });
    }
  }
  let freeText = applyR4IpStyleRewrite(rawFreeText.trim(), lang, warnings, msgLang);
  freeText = applyR11AbstractReplacement(freeText, lang, warnings, msgLang);
  if (negativeMode === "positive_rewrite" && freeText) {
    freeText = sanitizeStrictlyPositive(freeText);
  }

  const negResult = normalizeNegatives(
    ctx.input.canonicalOverrides?.negativeHints ?? [],
    negativeMode,
    lang,
    warnings,
    {
      model: ctx.model,
      msgLang,
      ...(options.ignoreNegativeField !== undefined
        ? { ignoreNegativeField: options.ignoreNegativeField }
        : {}),
    },
  );

  const referencesText = formatReferences(
    ctx.input.canonicalOverrides?.references ?? [],
    ctx.model,
    lang,
  );
  const segmentsText = formatSegments(
    ctx.input.canonicalOverrides?.segments ?? [],
    ctx.model,
    lang,
    warnings,
    msgLang,
  );

  return {
    language: lang,
    ...slots,
    freeText,
    negativeItems: negResult.dedicatedField ? [negResult.dedicatedField] : negResult.cliNoTerms,
    inlineExclusions: negResult.inlineExclusions,
    positiveAnchors: negResult.positiveAnchors,
    referencesText,
    dialogueLines,
    segmentsText,
    spatialAnchorSummary,
    i2vSubjectMotions,
  };
}
