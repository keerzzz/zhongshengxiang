/**
 * A3 subject / expression / style consistency helpers shared by the compiler
 * pipeline and Web workbench. Pure functions only (no DOM/React/platform deps).
 */
import type { Element, InputMode } from "@zsx/spec";
import type { CompileWarning, PromptLanguage } from "../types.js";
import { pickMsg, pushUniqueWarning } from "./helpers.js";

export type SubjectExpressionMode = "inherit" | "override" | "clear" | "neutral";

export type ElementCategory =
  | "subject"
  | "emotion"
  | "action"
  | "world"
  | "visual_style"
  | "narrative_genre"
  | "theme"
  | "lighting"
  | "color"
  | "material"
  | "photography_language"
  | "sound"
  | "other";

const HUMAN_ROLE_PREFIX = "D1.ROLE.HUMAN.";
const HUMAN_GROUP_PREFIXES = ["D1.ROLE.GROUP.RELATION", "D1.ROLE.GROUP.FORMATION"];
const NON_HUMAN_ROLE_PREFIXES = [
  "D1.ROLE.ANIMAL.",
  "D1.ROLE.OBJECT.",
  "D1.ROLE.SCIFI.",
  "D1.ROLE.FANTASY.",
  "D1.ROLE.TOON.",
] as const;

const HUMAN_ONLY_TRAIT_PREFIXES = [
  "D1.ROLE.HUMAN.AGE",
  "D1.ROLE.HUMAN.GENDER",
  "D1.ROLE.HUMAN.BODY",
  "D1.ROLE.HUMAN.ETHNIC",
  "D1.LOOK.SKIN_TONE",
  "D1.LOOK.FACE_SHAPE",
  "D1.LOOK.FACE_EYES",
  "D1.LOOK.FACE_EYECOLOR",
  "D1.LOOK.HAIR_LEN",
  "D1.LOOK.HAIR_COLOR",
  "D1.LOOK.HAIR_TEX",
  "D1.LOOK.HAIR_BANGS",
  "D1.LOOK.FACIAL_HAIR",
] as const;

const EXPRESSION_WORD_RE =
  /(?:微笑|笑容|笑|大笑|浅笑|傻笑|哭笑|哭泣|流泪|落泪|皱眉|皱眉|撇嘴|瞪眼|闭眼|眨眼|吐舌|嘟嘴|咧嘴|smil(?:e|ing|ed)|grin(?:ning)?|laugh(?:ing|ter)?|cry(?:ing)?|tear(?:s|ful)?|frown(?:ing)?|wink(?:ing)?|pout(?:ing)?)/i;

export function isExpressionElementId(id: string): boolean {
  const trimmed = id.trim();
  return trimmed.startsWith("D1.ACT.EXPR.");
}

export function isHumanRoleElementId(id: string): boolean {
  const trimmed = id.trim();
  if (trimmed.startsWith(HUMAN_ROLE_PREFIX)) return true;
  return HUMAN_GROUP_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}

export function isNonHumanRoleElementId(id: string): boolean {
  const trimmed = id.trim();
  if (isHumanRoleElementId(trimmed)) return false;
  if (NON_HUMAN_ROLE_PREFIXES.some((prefix) => trimmed.startsWith(prefix))) return true;
  return trimmed.startsWith("D1.ROLE.GROUP.");
}

/** True when an element is a human-only age/gender/body/skin trait that must not attach to non-humans. */
export function isHumanOnlyTraitElementId(id: string): boolean {
  const trimmed = id.trim();
  return HUMAN_ONLY_TRAIT_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}

/** True when any flat element or anchor identifies a non-human subject (and no human anchor exists). */
export function hasNonHumanSubjectElements(elementIds: readonly string[]): boolean {
  let hasHuman = false;
  let hasNonHuman = false;
  for (const id of elementIds) {
    if (isHumanRoleElementId(id)) hasHuman = true;
    else if (isNonHumanRoleElementId(id)) hasNonHuman = true;
  }
  return hasNonHuman && !hasHuman;
}

const META_PAREN_RE =
  /\s*[（(][^（）()]*(?:官方|official|no matching style|listed in|deepmind guide|4\.0 style)[^（）()]*[）)]/gi;
const BILINGUAL_H3_RE = /^(.*?)（2\.3）\s*\/\s*H3:\s*(.*)$/s;

const D4_ELEMENT_TOKEN_RULES: ReadonlyArray<{ readonly re: RegExp; readonly replacement: string; readonly label: string }> = [
  { re: /\b12\s*fps\b/gi, replacement: "", label: "12 fps" },
  { re: /\b24\s*fps\b/gi, replacement: "natural motion", label: "24fps" },
  { re: /\b(?:30|60|120)\s*fps\b/gi, replacement: "high-frame-rate", label: "fps token" },
  { re: /\b(?:4K|8K|ultra-?HD)\b/gi, replacement: "high-definition", label: "resolution token" },
  { re: /12\s*帧(?:每秒|\/s)?/g, replacement: "逐帧", label: "12帧" },
  { re: /24\s*帧(?:每秒|\/s)?/g, replacement: "自然流畅动态", label: "24帧" },
  { re: /(?:30|60|120)\s*帧(?:每秒|\/s)?/g, replacement: "高帧率", label: "帧率" },
];

/**
 * Strips internal authoring notes (e.g. "(4.0 official example)", "（官方词典）")
 * and D4 spec tokens (e.g. "12 fps", "24fps", "4K") from an element phrase while
 * emitting explicit warnings. `35mm` film language is intentionally preserved.
 */
export function sanitizeElementPhraseText(
  rawText: string,
  lang: PromptLanguage,
  warnings: CompileWarning[],
  msgLang: PromptLanguage = lang,
  field?: string,
): string {
  let text = rawText;
  const h3 = BILINGUAL_H3_RE.exec(text);
  if (h3) {
    text = (lang === "zh" ? h3[1]! : h3[2]!).trim();
    pushUniqueWarning(warnings, {
      code: "META_ANNOTATION_STRIPPED",
      message: pickMsg(
        msgLang,
        "已剥离元素正文中的内部版本标注（如「（2.3）/ H3:」），仅保留目标语言正文。",
        "Stripped internal version annotation (e.g. \"（2.3）/ H3:\") from element text; kept target-language text only.",
      ),
      ...(field !== undefined ? { field } : {}),
    });
  }
  const beforeMeta = text;
  text = text.replace(META_PAREN_RE, " ");
  if (text !== beforeMeta) {
    pushUniqueWarning(warnings, {
      code: "META_ANNOTATION_STRIPPED",
      message: pickMsg(
        msgLang,
        "已剥离元素正文中的内部说明（如「官方词典」「official example」）。",
        "Stripped internal authoring notes (e.g. \"official example\") from element text.",
      ),
      ...(field !== undefined ? { field } : {}),
    });
  }
  for (const rule of D4_ELEMENT_TOKEN_RULES) {
    if (!rule.re.test(text)) {
      rule.re.lastIndex = 0;
      continue;
    }
    rule.re.lastIndex = 0;
    const replaced = text.replace(rule.re, rule.replacement);
    if (replaced !== text) {
      text = replaced;
      pushUniqueWarning(warnings, {
        code: "D4_TOKEN_STRIPPED_FROM_ELEMENT",
        message: pickMsg(
          msgLang,
          `元素正文中的 D4 规格词「${rule.label}」已剥离；结构化参数仍保留 fps/分辨率。`,
          `D4 spec token \"${rule.label}\" was stripped from element text; structured params keep fps/resolution.`,
        ),
        ...(field !== undefined ? { field } : {}),
      });
    }
  }
  return text
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([，。；,.;])/g, "$1")
    .replace(/([（(])\s+/g, "$1")
    .replace(/\s+([）)])/g, "$1")
    .trim();
}

/** Removes human skin-texture language for non-human subjects (e.g. photoreal style on a sunflower). */
export function stripHumanSkinTextureForNonHuman(
  text: string,
  warnings: CompileWarning[],
  msgLang: PromptLanguage,
  field?: string,
): string {
  const before = text;
  let out = text
    .replace(/[，,]?\s*(?:真实皮肤纹理|皮肤纹理|真人皮肤|real skin texture|human skin texture|skin pores?)/gi, "")
    .replace(/[，,]?\s*(?:超写实|ultra-?realistic)\s*(?=[，,。.]|$)/gi, (m) => m.trim())
    .trim();
  out = out.replace(/^[，,、\s]+|[，,、\s]+$/g, "");
  if (out !== before) {
    pushUniqueWarning(warnings, {
      code: "NONHUMAN_SKIN_TEXTURE_DROPPED",
      message: pickMsg(
        msgLang,
        "非人主体不套用人类皮肤纹理描述，已从正文剥离相关词句。",
        "Non-human subject does not apply human skin-texture wording; removed it from prompt text.",
      ),
      ...(field !== undefined ? { field } : {}),
    });
  }
  return out;
}

/** Maps an element to a fine-grained category without changing the existing adapter slot layout. */
export function classifyElementCategory(el: Pick<Element, "id" | "dimension" | "field">): ElementCategory {
  const id = el.id;
  const field = el.field;
  if (isExpressionElementId(id)) return "emotion";
  if (el.dimension === "D1") {
    if (id.startsWith("D1.ROLE.")) return "subject";
    if (id.startsWith("D1.ACT.")) return "action";
    return "subject";
  }
  if (el.dimension === "D2") {
    if (id.startsWith("D2.FX.") || id.startsWith("D3.FX.")) return "action";
    return "world";
  }
  if (el.dimension === "SND") return "sound";
  if (id.startsWith("D3.ART.") || field === "3.1_art_style") return "visual_style";
  if (id.startsWith("D3.GENRE.") || field === "3.2_genre") return "narrative_genre";
  if (id.startsWith("D3.LIGHT.") || field === "3.3_lighting") return "lighting";
  if (id.startsWith("D3.COLOR.") || field === "3.4_color") return "color";
  if (id.startsWith("D3.MAT.") || id.startsWith("D3.LOOK.") || field === "3.6_texture") return "material";
  if (
    id.startsWith("D3.SHOT.") ||
    id.startsWith("D3.ANGLE.") ||
    id.startsWith("D3.MOVE.") ||
    id.startsWith("D3.LENS.") ||
    id.startsWith("D3.SPEED.") ||
    id.startsWith("D3.EDIT.") ||
    field === "3.5_camera"
  ) {
    return "photography_language";
  }
  return "other";
}

/** Returns the first expression word found in free text, if any. */
export function findExpressionWordInFreeText(text: string | undefined): string | undefined {
  if (!text || !text.trim()) return undefined;
  const m = EXPRESSION_WORD_RE.exec(text);
  return m?.[0];
}

/** True when the given input mode requires a video/audio or frame reference slot. */
export function modeSupportsExpressionOverride(mode: InputMode): boolean {
  return mode === "t2v" || mode === "i2v" || mode === "flf2v" || mode === "r2v" || mode === "v2v" || mode === "edit";
}
