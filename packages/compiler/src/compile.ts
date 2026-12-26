import type { LexiconRegistry } from "@zsx/lexicon";
import { getModelAdapter } from "./adapters/index.js";
import { expandRecipes } from "./pipeline/expand-recipes.js";
import { validateGuardrails } from "./pipeline/guardrails.js";
import { routeModel } from "./pipeline/route.js";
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

  return {
    model: ctx.model,
    ...(ctx.routedFromModel !== undefined ? { routedFromModel: ctx.routedFromModel } : {}),
    prompt: rendered.prompt,
    ...(rendered.negative !== undefined ? { negative: rendered.negative } : {}),
    params: ctx.input.mediaTiming !== undefined ? { ...rendered.params, ...ctx.input.mediaTiming } : rendered.params,
    warnings: rendered.warnings ?? ctx.warnings,
    blocked: ctx.blocked,
    ...(hasLocks ? { lockedSlots: ctx.lockedSlots } : {}),
    ...(ctx.forbiddenIds.length > 0 ? { forbiddenIds: ctx.forbiddenIds } : {}),
    supportSummary: rendered.supportSummary ?? ctx.supportSummary,
  };
}

/**
 * Creates a stateless, pure cross-model `PromptCompiler` backed by `@zsx/lexicon`.
 * Pipeline: `expandRecipes -> routeModel -> validateGuardrails(routed) -> renderModel`
 * so retired-model lifecycle fallbacks are always validated against the final routed target model.
 */
export function createCompiler(registry: LexiconRegistry): PromptCompiler {
  return {
    compile(input: CompileInput): CompileResult {
      const expanded = expandRecipes(input, registry);
      const routed = routeModel(expanded, registry);
      const validated = validateGuardrails(routed, {
        model: routed.model,
        modelVersion: routed.modelVersion,
      });
      return renderModel(validated);
    },
  };
}
