import type { CanonicalReference, InputMode } from "@zsx/spec";
import { classifyProjectMediaUri, containsPrivateDeliveryData } from "@zsx/spec";
import { getModelAdapter } from "../adapters/index.js";
import type { CompileResult, CompileWarning, RoutedContext } from "../types.js";
import { detectD4LeakInFreeText, pickMsg, resolveMessageLanguage } from "./helpers.js";
import { commercialUseIssue } from "./media.js";
import { selectElementPhrase } from "./rules.js";
import { recipeProductionIssues } from "./recipe-inputs.js";

/** Single source for reference requirements in both production and the draft checklist. */
export const MODE_REQUIRED_ROLES: Readonly<Record<InputMode, readonly CanonicalReference["role"][]>> = {
  t2v: [], t2i: [], i2v: ["first_frame"], flf2v: ["first_frame", "last_frame"],
  r2v: ["reference_image"], i2i: ["reference_image"], v2v: ["base_video"], edit: ["base_video"],
};

export function productionFailure(result: CompileResult): string | undefined {
  if (result.blocked.length) return result.blocked.map(b => b.ruleId).join(", ");
  if (result.productionIssues?.length) return result.productionIssues.map(issue => issue.message).join(" · ");
  if (!result.prompt.trim()) return "Compiled prompt is empty.";
  return undefined;
}

/** Check rendered text, including the negative payload actually carried by CLI adapters. */
export function renderedTextIssue(result: Pick<CompileResult, "prompt" | "negative" | "params">) {
  const texts = [result.prompt, result.negative];
  for (const [key, value] of Object.entries(result.params)) {
    if (/negative|^cli_flags/.test(key)) {
      for (const part of Array.isArray(value) ? value : [value]) {
        if (typeof part !== "string") continue;
        if (key.startsWith("cli_flags")) {
          const start = part.indexOf("--no ");
          if (start >= 0) texts.push(part.slice(start + 5));
        } else texts.push(part);
      }
    }
  }
  for (const text of texts) {
    if (!text) continue;
    if (detectD4LeakInFreeText(text)) return "D4_SPEC_IN_RENDERED_TEXT";
    if (containsPrivateDeliveryData(text)) return "SENSITIVE_MEDIA_IN_TEXT";
  }
  return undefined;
}

function hasCreativeContent(ctx: RoutedContext, prompt: string): boolean {
  if (!prompt.replace(/\[[^\]\n]+\]/g, "").trim()) return false;
  const { references, segments, freeText, dialogue, ...rest } = ctx.input.canonicalOverrides ?? {};
  if (references?.length) return true;
  if (!segments?.length) {
    if (freeText?.zh?.trim() || freeText?.en?.trim() || ctx.recipes.length ||
        ctx.elements.some(el => el.dimension !== "SND")) return true;
    if (!ctx.elements.length && !dialogue?.length) return false;
  }

  // Audio may be dropped and segments may replace other slots. Compare with the same
  // adapter's empty template, keeping timing, language, negative hints and track settings.
  const template = getModelAdapter(ctx.model).render({
    ...ctx, elements: [], recipes: [],
    input: {
      ...ctx.input, elementIds: [], subjectGroups: [], spatialDirectives: [],
      canonicalOverrides: {
        ...rest,
        segments: segments?.map(({ index, startSec, endSec }) => ({ index, startSec, endSec })),
      },
    },
  });
  return prompt !== template.prompt;
}

export function qualifyDraft(ctx: RoutedContext, result: CompileResult, image: boolean): CompileWarning[] {
  const { input, specs } = ctx;
  const issues = [...(input.bindingIssues ?? []), ...recipeProductionIssues(ctx, result)];
  const lang = resolveMessageLanguage(input);
  const issue = (code: string, zh: string, en: string) =>
    issues.push({ code, message: pickMsg(lang, zh, en) });
  const mode = specs.input_mode ?? (image ? "t2i" : "t2v");
  const refs = input.canonicalOverrides?.references ?? [];
  const caps = ctx.profile?.nativeCapabilities;
  const commercial = specs.rights_and_compliance?.commercial_license_tier === "commercial";
  const missing = MODE_REQUIRED_ROLES[mode].filter(role => !refs.some(r => r.role === role && r.uri.trim()));
  for (const role of missing) {
    issue("REQUIRED_INPUT_MISSING", mode + " 缺少 " + role, mode + " requires " + role);
  }
  for (const ref of refs) {
    const name = ref.id ?? ref.role;
    const portability = classifyProjectMediaUri(ref.uri);
    if (portability.sensitive || portability.reasonCode === "local_path" || portability.relinkStatus === "missing") {
      if (!issues.some(i => i.code === "MEDIA_RELINK_REQUIRED")) {
        issue("MEDIA_RELINK_REQUIRED", "请重连 " + name, "Relink " + name);
      }
    }
    const field = ref.id ? ref.role + "/" + ref.id : ref.role;
    // Project bindings already account for matching sources and identify the shot as well.
    if (input.bindingIssues?.some(i => i.code.startsWith("MEDIA_") &&
        (ref.id ? i.field?.endsWith("/" + field) : i.field?.includes("/" + ref.role + "/")))) continue;
    const limited = commercial && commercialUseIssue([ref], field, lang);
    if (ref.licenseStatus === "restricted") {
      issue("MEDIA_RESTRICTED", "素材受限 " + name, "Restricted media " + name);
    } else if (limited) {
      issues.push(limited);
    } else if (commercial && ref.licenseStatus !== "verified") {
      issue("MEDIA_LICENSE_UNCONFIRMED", "请核实商用许可 " + name, "Verify commercial permission for " + name);
    }
  }
  if (image !== (mode === "t2i" || mode === "i2i") || mode === "edit" || mode === "v2v" ||
      (mode === "flf2v" && caps?.firstLastFrame === false) ||
      (mode === "r2v" && caps?.referenceAssets === false)) {
    issue("UNSUPPORTED_INPUT_MODE", ctx.model + " 未提供 " + mode + " 生产通道", ctx.model + " cannot deliver " + mode);
  }
  if (!hasCreativeContent(ctx, result.prompt)) {
    issue("MISSING_CREATIVE_CONTENT", "请补充创作内容。", "Add creative content before delivery.");
  }
  if (/\{[a-z][a-z0-9_]*\}/i.test(result.prompt + (result.negative ?? ""))) {
    issue("UNBOUND_TEMPLATE", "请补齐未绑定的模板字段。", "Bind the remaining template fields.");
  }
  for (const warning of result.warnings) {
    if (warning.code === "MODEL_VERSION_RESELECT" || warning.code === "UNKNOWN_RECIPE_ID" ||
        (warning.code.startsWith("UNKNOWN_") && /D1\.ROLE\.|D2\.SCENE\./.test(warning.message))) {
      issues.push(warning);
    }
  }
  for (const group of input.subjectGroups ?? []) {
    if (group.anchorId && !ctx.elements.some(el => el.id === group.anchorId || el.alias_ids?.includes(group.anchorId!))) {
      issue("MISSING_SUBJECT", "无法保留主体 " + group.id, "Missing subject " + group.id);
    }
  }
  if (result.warnings.some(w => w.code === "R12_PROMPT_TRUNCATED")) {
    issues.push(...protectedContentIssues(ctx, result.prompt));
  }
  return issues;
}

/** Only check authored anchors, protected strings and unambiguous action ownership.
 * Wording differences with no exact span remain subject to user review. */
export function protectedContentIssues(ctx: RoutedContext, text: string): CompileWarning[] {
  const { input, elements, model } = ctx;
  const lang = resolveMessageLanguage(input);
  const issues: CompileWarning[] = [];
  function missing(code: string, detail: string) {
    issues.push({ code, message: pickMsg(lang, "请保留原稿的", "Preserve the original ") + detail });
  }
  if (/\{[a-z][a-z0-9_]*\}/i.test(text)) missing("UNBOUND_TEMPLATE", pickMsg(lang, "已填内容", "bound fields"));
  const required = [...(input.protectedText ?? []), ...(input.canonicalOverrides?.dialogue ?? []).map(d => d.text)];
  let end = 0;
  for (const phrase of required) {
    const index = text.indexOf(phrase, end);
    if (index < 0) {
      missing("PROTECTED_TEXT_MISSING", pickMsg(lang, "锁定文字与对白", "locked content and dialogue"));
      break;
    }
    end = index + phrase.length;
  }
  const body = text.toLowerCase();
  const location = (el: typeof elements[number]) => {
    const names = [el.name.zh, el.name.en].flatMap(name => name.split(/[（(]/)[0]!.split("/"));
    const terms = [...names, ...(["en", "zh"] as const).map(l => selectElementPhrase(el, model, l, []))];
    return Math.min(...terms.filter(Boolean).map(term => body.indexOf(term.toLowerCase())).filter(i => i >= 0));
  };
  const anchors = elements.filter(el => el.id.startsWith("D1.ROLE."));
  for (const anchor of anchors) {
    if (!Number.isFinite(location(anchor))) missing("SUBJECT_IDENTITY_MISSING", anchor.name[lang]);
    // This published identity includes the wardrobe. A plain tabby is a different asset.
    else if (anchor.id === "D1.ROLE.ANIMAL.cat_orange" &&
        !/红色?(?:针织|毛线)?围巾|red (?:knitted |knit |woolen )?scarf/i.test(text)) {
      missing("SUBJECT_IDENTITY_MISSING", anchor.name[lang]);
    }
  }
  const groups = (input.subjectGroups ?? []).flatMap(group => {
    const anchor = anchors.find(el => el.id === group.anchorId || el.alias_ids?.includes(group.anchorId ?? ""));
    return anchor ? [{ group, start: location(anchor) }] : [];
  }).sort((a, b) => a.start - b.start);
  if (groups.length > 1) {
    for (const [i, { group, start }] of groups.entries()) {
      for (const id of group.actionIds ?? []) {
        const action = elements.find(el => el.id === id || el.alias_ids?.includes(id));
        const at = action ? location(action) : Infinity;
        if (!Number.isFinite(at) || groups.some(g => g.start === start && g.group !== group)) {
          missing("ACTION_REVIEW_REQUIRED", group.id + " · " + id);
        } else if ((at < start || at >= (groups[i + 1]?.start ?? Infinity)) &&
            groups.filter(g => g.group.actionIds?.includes(id)).length === 1) {
          missing("ACTION_OWNER_CHANGED", group.id + " · " + id);
        }
      }
    }
  }
  return issues;
}
