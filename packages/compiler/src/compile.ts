import type { LexiconRegistry } from "@zsx/lexicon";
import { getModelAdapter } from "./adapters/index.js";
import { TEMPLATE_AMBIENCE, finalizePromptSections, resolvePromptLengthLimit } from "./adapters/shared.js";
import { expandRecipes } from "./pipeline/expand-recipes.js";
import { validateGuardrails } from "./pipeline/guardrails.js";
import { resolveIgnoredParams, routeModel } from "./pipeline/route.js";
import { productionFailure, protectedContentIssues, qualifyDraft, renderedTextIssue } from "./pipeline/production.js";
import { detectD4LeakInFreeText, pickMsg, resolveMessageLanguage } from "./pipeline/helpers.js";
import { applyR4IpStyleRewrite, applyR11AbstractReplacement, reconcileNegativeWarnings, resolvePromptLanguage } from "./pipeline/rules.js";
import type {
  CompileInput,
  CompileResult,
  PromptCompiler,
  RoutedContext,
} from "./types.js";

/**
 * Stage ④: Renders a validated & routed context through the target model adapter.
 * Fail-closed: returns empty `prompt` and `params` when `ctx.blocked.length > 0`.
 */
export function renderModel(ctx: RoutedContext): CompileResult {
  const hasLocks = Object.keys(ctx.lockedSlots).length > 0;

  if (ctx.blocked.length > 0) {
    return {
      model: ctx.model,
      modelVersion: ctx.modelVersion,
      ...(ctx.routedFromModel !== undefined ? { routedFromModel: ctx.routedFromModel } : {}),
      prompt: "",
      params: {},
      warnings: ctx.warnings,
      blocked: ctx.blocked,
      ...(hasLocks ? { lockedSlots: ctx.lockedSlots } : {}),
      ...(ctx.forbiddenIds.length > 0 ? { forbiddenIds: ctx.forbiddenIds } : {}),
      supportSummary: ctx.supportSummary,
    };
  }

  const adapter = getModelAdapter(ctx.model);
  const rendered = adapter.render(ctx);
  const warnings = rendered.warnings ?? ctx.warnings;
  const promptWarnings = warnings.some((w) => w.code === "R12_PROMPT_TRUNCATED")
    ? reconcileNegativeWarnings(ctx, rendered.prompt, warnings)
    : warnings;

  const result: CompileResult = {
    model: ctx.model,
    modelVersion: ctx.modelVersion,
    ...(ctx.routedFromModel !== undefined ? { routedFromModel: ctx.routedFromModel } : {}),
    prompt: rendered.prompt,
    ...(rendered.negative !== undefined ? { negative: rendered.negative } : {}),
    params: ctx.input.mediaTiming !== undefined ? { ...rendered.params, ...ctx.input.mediaTiming } : rendered.params,
    warnings: [...promptWarnings, ...(ctx.input.bindingWarnings ?? [])],
    blocked: ctx.blocked,
    ...(hasLocks ? { lockedSlots: ctx.lockedSlots } : {}),
    ...(ctx.forbiddenIds.length > 0 ? { forbiddenIds: ctx.forbiddenIds } : {}),
    supportSummary: rendered.supportSummary ?? ctx.supportSummary,
  };
  const invalid = renderedTextIssue(result);
  if (invalid) {
    return renderModel({ ...ctx, blocked: [{ ruleId: invalid, message: pickMsg(
      resolveMessageLanguage(ctx.input), "正文或负向含规格或敏感地址。", "Remove specifications or sensitive URLs from prompt text.",
    ) }] });
  }
  const productionIssues = qualifyDraft(ctx, result, adapter.modality === "image");
  return productionIssues.length ? { ...result, productionIssues,
    warnings: [...new Set([...result.warnings, ...productionIssues])] } : result;
}

/**
 * Creates a stateless, pure cross-model `PromptCompiler` backed by `@zsx/lexicon`.
 * Pipeline: `expandRecipes -> routeModel -> validateGuardrails(routed) -> renderModel`
 * so retired-model lifecycle fallbacks are always validated against the final routed target model.
 */
export function createCompiler(registry: LexiconRegistry): PromptCompiler {
  return {
    compile(input: CompileInput): CompileResult {
      return renderModel(prepareContext(registry, input));
    },
  };
}

function prepareContext(registry: LexiconRegistry, input: CompileInput): RoutedContext {
  const routed = routeModel(expandRecipes(input, registry), registry);
  const creativeText = [...(input.canonicalOverrides?.negativeHints ?? []), ...Object.values(input.recipeInputs ?? {})];
  if (creativeText.some(text => detectD4LeakInFreeText(text))) {
    routed.blocked.push({
      ruleId: "D4_SPEC_IN_FREETEXT_FORBIDDEN",
      message: pickMsg(resolveMessageLanguage(input), "负向或配方文字含规格参数。", "Remove specifications from negative or recipe text."),
    });
  }
  return validateGuardrails(routed, { model: routed.model, modelVersion: routed.modelVersion });
}

/** Preview the language and character budget of the final routed model, including legacy versions. */
export function resolvePromptFormat(
  result: Pick<CompileResult, "model" | "modelVersion">,
  input: Pick<CompileInput, "language" | "canonicalOverrides">,
) {
  const adapter = getModelAdapter(result.model);
  const modelVersion = result.modelVersion ?? adapter.defaultVersion;
  const ctx = { model: result.model, modelVersion, input, ignoredParams: resolveIgnoredParams(result.model, modelVersion) };
  return {
    language: resolvePromptLanguage(adapter.preferredLanguage, ctx),
    maxLengthChars: resolvePromptLengthLimit(ctx, adapter.maxLengthChars),
  };
}

/** Reviews a complete replacement body against the actual qualified draft, without appending freeText. */
export function reviewRefinedPrompt(registry: LexiconRegistry, input: CompileInput, rawText: string): CompileResult {
  const ctx = prepareContext(registry, input);
  const baseline = renderModel(ctx);
  if (productionFailure(baseline)) return baseline;

  const invalid = renderedTextIssue({ ...baseline, prompt: rawText });
  if (invalid) {
    return renderModel({ ...ctx, blocked: [{
      ruleId: invalid === "D4_SPEC_IN_RENDERED_TEXT" ? "D4_SPEC_IN_FREETEXT_FORBIDDEN" : invalid,
      message: pickMsg(resolveMessageLanguage(input),
        "候选正文或实际负向含规格、凭据或隐私路径。",
        "The candidate or the negative payload contains specifications, credentials, or a private path."),
    }] });
  }

  const adapter = getModelAdapter(ctx.model);
  const lang = resolvePromptLanguage(adapter.preferredLanguage, ctx);
  const msgLang = resolveMessageLanguage(input);
  let warnings = [...baseline.warnings];
  const rewritten = applyR11AbstractReplacement(
    applyR4IpStyleRewrite(rawText.trim(), lang, warnings, msgLang), lang, warnings, msgLang,
  );
  const prompt = finalizePromptSections(
    [{ priority: 1, text: rewritten }], "",
    resolvePromptLengthLimit(ctx, adapter.maxLengthChars), warnings, ctx.model,
    adapter.negativeMode === "positive_rewrite" ||
      (ctx.model === "pixverse" && ctx.ignoredParams.includes("negative_prompt")),
    msgLang,
  );
  if (prompt !== baseline.prompt) {
    // Only refresh our own prompt diagnostics. Asset bindings may supply overlapping codes.
    const bindings = input.bindingWarnings ?? [];
    warnings = reconcileNegativeWarnings(ctx, prompt, warnings.filter((w) => !bindings.includes(w)));
    if ((ctx.model === "hailuo" || ctx.model === "pika") && !prompt.includes(TEMPLATE_AMBIENCE[ctx.model])) {
      warnings = warnings.filter((w) => w.code !== "TEMPLATE_AMBIENCE_IN_PROMPT");
    }
    warnings.push(...bindings);
  }
  // Current adapters keep the body outside params. Preserve their structured parameters and media references.
  const result = { ...baseline, prompt, warnings };
  const finalInvalid = renderedTextIssue(result);
  if (finalInvalid) {
    return renderModel({ ...ctx, blocked: [{ ruleId: finalInvalid, message: pickMsg(msgLang,
      "最终正文或实际负向含规格、凭据或隐私路径。",
      "The final prompt or negative payload contains specifications, credentials, or a private path."),
    }] });
  }
  const observations = protectedContentIssues(ctx, prompt);
  if (rawText.trim() !== prompt) {
    observations.push({ code: "REFINED_PROMPT_REVIEW_REQUIRED", message: pickMsg(msgLang,
      "候选经规范化或裁剪，请重新展示并确认最终正文。",
      "Normalization or trimming changed the candidate. Display and confirm the final prompt again."),
      field: "prompt",
    });
  }
  if (rawText !== prompt && /\{[a-z][a-z0-9_]*\}/i.test(rawText)) {
    observations.push({ code: "UNBOUND_TEMPLATE", message: pickMsg(msgLang, "请先补齐模板。", "Fill all template fields.") });
  }
  const issues = [...qualifyDraft(ctx, result, adapter.modality === "image"),
    ...observations.filter(issue => !issue.code.endsWith("_REVIEW_REQUIRED"))];
  warnings.push(...observations);
  return { ...result, ...(issues.length ? { productionIssues: issues } : {}) };
}
