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

export * from "./types.js";
export {
  EMPTY_ASSET_SELECTION_STATE,
  applyAssetAction,
  flattenSelectionStateToIds,
  getElementAssetRole,
  getElementSelectionMode,
  getExclusiveSlotGroup,
  hydrateSelectionStateFromIds,
  isElementApplicableToModality,
  isElementSelectedInActiveScope,
  isElementSelectedInState,
  isEnsembleInteractionElement,
  isGlobalVoiceElement,
  mergeElementSelections,
  toggleElementSelection,
  type ApplyAssetActionResult,
  type AssetActionKind,
  type AssetActionNotice,
  type AssetScope,
  type AssetSelectionState,
  type ElementAssetRole,
  type ElementRoleDescriptor,
  type ElementSelectionMode,
  type SelectionToggleResult,
  type SubjectGroupState,
} from "./pipeline/cardinality.js";
export { expandRecipes } from "./pipeline/expand-recipes.js";
export { validateGuardrails } from "./pipeline/guardrails.js";
export {
  DEFAULT_MODEL_VERSIONS,
  RETIRED_LIFECYCLE_FALLBACK,
  VERSION_GATES,
  isActiveTargetModel,
  routeModel,
} from "./pipeline/route.js";
export {
  CAMERA_SPEED_VOCAB,
  applyR11AbstractReplacement,
  applyR4IpStyleRewrite,
  clampAspectRatio,
  clampDurationDiscrete,
  clampDurationRange,
  collectNormalizedSlots,
  composeSubjectIdentity,
  enforceLengthBudget,
  formatDialogueLine,
  formatReferences,
  formatSegments,
  normalizeNegatives,
  resolvePromptLanguage,
  resolveRecipeFallbackPrompt,
  sanitizeStrictlyPositive,
  selectElementPhrase,
} from "./pipeline/rules.js";
export { getModelAdapter, listModelAdapters, MODEL_ADAPTERS } from "./adapters/index.js";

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
    params: rendered.params,
    warnings: rendered.warnings ?? ctx.warnings,
    blocked: ctx.blocked,
    ...(hasLocks ? { lockedSlots: ctx.lockedSlots } : {}),
    ...(ctx.forbiddenIds.length > 0 ? { forbiddenIds: ctx.forbiddenIds } : {}),
    supportSummary: rendered.supportSummary ?? ctx.supportSummary,
  };
}

/**
 * Creates a stateless, pure cross-model `PromptCompiler` backed by `@zsx/lexicon`.
 * Pipeline: `expandRecipes -> validateGuardrails -> routeModel -> renderModel`.
 */
export function createCompiler(registry: LexiconRegistry): PromptCompiler {
  return {
    compile(input: CompileInput): CompileResult {
      const expanded = expandRecipes(input, registry);
      const validated = validateGuardrails(expanded);
      const routed = routeModel(validated, registry);
      return renderModel(routed);
    },
  };
}
