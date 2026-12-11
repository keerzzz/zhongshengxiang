import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import {
  createCompiler,
  getElementAssetRole,
  listModelAdapters,
  RETIRED_LIFECYCLE_FALLBACK,
  type CompileInput,
  type CompileResult,
  type NegativeHandlingMode,
  type PromptLanguage,
  type SubjectGroupInput,
} from "@zsx/compiler";
import type { LexiconQuery, LexiconRegistry } from "@zsx/lexicon";
import {
  CanonicalPromptSchema,
  ElementDimensionSchema,
  SpatialSubjectDirectiveSchema,
  SpecSchema,
  TierSchema,
  validateLayerIsolation,
  type BilingualText,
  type ConflictRules,
  type Element,
  type LifecycleState,
  type ModelConstraints,
  type ModelLanguageProfile,
  type ModelNativeCapabilities,
  type ModelVersionEntry,
  type Recipe,
  type SupportLevel,
  type Tier,
} from "@zsx/spec";
import { z } from "zod";
import { sanitizeError, sanitizeText } from "./sanitize.js";

export type McpToolName = "search_elements" | "compile_prompt" | "get_recipe" | "list_models";

export interface McpCompileTool {
  (input: CompileInput): Promise<CompileResult>;
}

export type McpElementSearchArgs = LexiconQuery & {
  readonly query?: string;
  readonly limit?: number;
};

export interface TrimmedElementSummary {
  readonly id: string;
  readonly alias_ids?: readonly string[];
  readonly dimension: Element["dimension"];
  readonly field: string;
  readonly path: readonly string[];
  readonly name: BilingualText;
  readonly prompt: BilingualText;
  readonly tier?: Tier;
  readonly lifecycle: LifecycleState;
  readonly support?: Readonly<Record<string, SupportLevel>>;
}

export interface SearchElementsResult {
  readonly total: number;
  readonly returned: number;
  readonly items: readonly TrimmedElementSummary[];
}

export interface NormalizedConflictRules {
  readonly FORCE_LOCK: Readonly<Record<string, unknown>>;
  readonly FORBID: readonly string[];
  readonly RECOMMEND_LOCK?: ConflictRules["RECOMMEND_LOCK"] | undefined;
  readonly LIFECYCLE_FALLBACK?: ConflictRules["LIFECYCLE_FALLBACK"] | undefined;
  readonly FORBID_MODELS?: readonly string[] | undefined;
  readonly FORBID_RECIPES?: readonly string[] | undefined;
  readonly [key: string]: unknown;
}

export type PublicRecipeSummary = Omit<Recipe, "sources">;

export type GetRecipeResult =
  | {
      readonly found: true;
      readonly recipe: PublicRecipeSummary;
      readonly resolvedElements: readonly TrimmedElementSummary[];
      readonly conflictRules: NormalizedConflictRules;
    }
  | {
      readonly found: false;
      readonly error: string;
    };

export interface McpModelSummary {
  readonly id: string;
  readonly modality: "video" | "image" | "multimodal";
  readonly vendor?: string;
  readonly name?: BilingualText;
  readonly lifecycle: LifecycleState;
  readonly defaultVersion: string;
  readonly versions?: readonly ModelVersionEntry[];
  readonly language: ModelLanguageProfile;
  readonly maxLengthChars?: number;
  readonly negativeMode?: NegativeHandlingMode;
  readonly supportsAudio?: boolean;
  readonly supportsMultiShot?: boolean;
  readonly constraints?: ModelConstraints;
  readonly nativeCapabilities?: ModelNativeCapabilities;
  readonly fallbackModels?: readonly string[];
  readonly routingHint?: string;
}

export interface ListModelsResult {
  readonly total: number;
  readonly models: readonly McpModelSummary[];
}

export interface McpToolHandlerMap {
  search_elements(args: McpElementSearchArgs): Promise<SearchElementsResult>;
  compile_prompt(args: CompileInput): Promise<CompileResult>;
  get_recipe(args: { recipeIdOrAlias: string }): Promise<GetRecipeResult>;
  list_models(args?: { includeRetired?: boolean }): Promise<ListModelsResult>;
}

export const SearchElementsArgsSchema = z.object({
  query: z.string().optional(),
  text: z.string().optional(),
  dimension: ElementDimensionSchema.optional(),
  tier: TierSchema.optional(),
  model: z.string().trim().min(1).optional(),
  field: z.string().trim().min(1).optional(),
  includeDeprecated: z.boolean().optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

const StrictSpecInputSchema = z
  .record(z.string(), z.unknown())
  .superRefine((raw, ctx) => {
    const iso = validateLayerIsolation(raw);
    if (!iso.valid) {
      for (const err of iso.errors) {
        ctx.addIssue({
          code: "custom",
          message: err,
        });
      }
    }
    const parsed = SpecSchema.safeParse(raw);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        ctx.addIssue({
          code: "custom",
          path: issue.path,
          message: issue.message,
        });
      }
    }
  })
  .transform((raw) => SpecSchema.parse(raw));

export const SubjectGroupInputSchema = z.object({
  id: z.string().trim().min(1).optional(),
  actorId: z.string().trim().min(1).optional(),
  characterPackId: z.string().trim().min(1).optional(),
  anchorId: z.string().trim().min(1).nullable().optional(),
  traitIds: z.array(z.string().trim().min(1)).optional(),
  lookIds: z.array(z.string().trim().min(1)).optional(),
  actionIds: z.array(z.string().trim().min(1)).optional(),
  voiceIds: z.array(z.string().trim().min(1)).optional(),
  /** Legacy compatibility field: elements are routed by role into traitIds/lookIds/actionIds/voiceIds. */
  attachmentIds: z.array(z.string().trim().min(1)).optional(),
  /** Legacy compatibility alias for traitIds. */
  roleTraitIds: z.array(z.string().trim().min(1)).optional(),
});

const FlexibleFreeTextSchema = z
  .union([
    z.string(),
    z.object({
      zh: z.string().optional(),
      en: z.string().optional(),
    }),
  ])
  .transform((val) =>
    typeof val === "string"
      ? { zh: val, en: val }
      : { zh: val.zh ?? val.en ?? "", en: val.en ?? val.zh ?? "" },
  );

const FlexibleCanonicalOverridesSchema = CanonicalPromptSchema.partial()
  .omit({ freeText: true })
  .extend({
    freeText: FlexibleFreeTextSchema.optional(),
  });

export const CompilePromptArgsSchema = z.object({
  elementIds: z.array(z.string().trim().min(1)),
  subjectGroups: z.array(SubjectGroupInputSchema).optional(),
  spatialDirectives: z.array(SpatialSubjectDirectiveSchema).optional(),
  recipeIds: z.array(z.string().trim().min(1)).optional(),
  specs: StrictSpecInputSchema,
  targetModel: z.string().trim().min(1),
  modelVersion: z.string().trim().min(1).optional(),
  canonicalOverrides: FlexibleCanonicalOverridesSchema.optional(),
  freeText: FlexibleFreeTextSchema.optional(),
  firstFrameShotHint: z.string().optional(),
  hasReferenceAssets: z.boolean().optional(),
  language: z.enum(["zh", "en", "bilingual"]).optional(),
  templateId: z.string().trim().min(1).optional(),
});

export const GetRecipeArgsSchema = z.object({
  recipeIdOrAlias: z.string().trim().min(1),
});

export const ListModelsArgsSchema = z.object({
  includeRetired: z.boolean().optional(),
});

export const MCP_TOOL_DEFINITIONS: readonly Tool[] = [
  {
    name: "search_elements",
    description:
      "Search ZhongShengXiang D1/D2/D3/SND standardized prompt elements by text/query, dimension, tier, field, or target model support.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Keyword to search in element id, bilingual name/prompt, aliases, or path.",
        },
        text: {
          type: "string",
          description: "Alias for query; used if query is not provided.",
        },
        dimension: {
          type: "string",
          enum: ["D1", "D2", "D3", "SND"],
          description: "Element dimension filter (D1 subject/action, D2 world, D3 aesthetics/camera, SND sound).",
        },
        tier: {
          type: "string",
          enum: ["core", "extended"],
          description: "Lexicon tier filter.",
        },
        model: {
          type: "string",
          description: "Filter out elements unsupported or forbidden by the given model ID.",
        },
        field: {
          type: "string",
          description: "Exact field filter such as 1.1_role or 3.5_camera.",
        },
        includeDeprecated: {
          type: "boolean",
          description: "Include deprecated/retired elements when true (default false).",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 100,
          default: 20,
          description: "Maximum number of items to return (default 20, max 100).",
        },
      },
    },
  },
  {
    name: "compile_prompt",
    description:
      "Run the 4-stage ZhongShengXiang cross-model prompt compiler (expandRecipes -> validateGuardrails -> routeModel -> renderModel). Enforces strict D4 spec isolation and never bypasses blocked guardrails.",
    inputSchema: {
      type: "object",
      required: ["elementIds", "specs", "targetModel"],
      properties: {
        elementIds: {
          type: "array",
          items: { type: "string" },
          description: "Selected D1/D2/D3/SND element IDs or legacy aliases.",
        },
        subjectGroups: {
          type: "array",
          description:
            "Optional multi-character subject groups binding traits/look/actions/voice and actor instance keys (actorId/characterPackId) to a role anchor. Compatible with both structured fields (traitIds/lookIds/actionIds/voiceIds) and legacy attachmentIds/roleTraitIds.",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              actorId: { type: "string" },
              characterPackId: { type: "string" },
              anchorId: { type: ["string", "null"] },
              traitIds: { type: "array", items: { type: "string" } },
              lookIds: { type: "array", items: { type: "string" } },
              actionIds: { type: "array", items: { type: "string" } },
              voiceIds: { type: "array", items: { type: "string" } },
              attachmentIds: {
                type: "array",
                items: { type: "string" },
              },
              roleTraitIds: {
                type: "array",
                items: { type: "string" },
              },
            },
          },
        },
        spatialDirectives: {
          type: "array",
          description:
            "Optional pre-projected per-actor spatial directives keyed by non-empty actorId (single-shot spatial cues; cross-shot diagnostics are not evaluated in single-shot MCP calls).",
          items: {
            type: "object",
            required: ["actorId", "screenZone", "depthLayer", "bodyHeading"],
            properties: {
              actorId: { type: "string" },
              characterPackId: { type: "string" },
              screenZone: { type: "string", enum: ["left", "center", "right", "offscreen"] },
              depthLayer: { type: "string", enum: ["foreground", "midground", "background"] },
              bodyHeading: {
                type: "string",
                enum: [
                  "facing_camera",
                  "three_quarter_left",
                  "three_quarter_right",
                  "profile_left",
                  "profile_right",
                  "back_three_quarter_left",
                  "back_three_quarter_right",
                  "back_to_camera",
                ],
              },
              gazeIntent: { type: "string", enum: ["to_camera", "off_camera", "partner"] },
            },
          },
        },
        recipeIds: {
          type: "array",
          items: { type: "string" },
          description: "Optional RCP.* recipe IDs or aliases to expand.",
        },
        specs: {
          type: "object",
          required: ["id", "layer", "prompt_injection_allowed"],
          description:
            "D4 specification object (must have id starting with SPC., layer='spec', and prompt_injection_allowed=false).",
          properties: {
            id: { type: "string" },
            layer: { type: "string", enum: ["spec"] },
            dimension: { type: "string", enum: ["D4"] },
            prompt_injection_allowed: { type: "boolean", enum: [false] },
            input_mode: {
              type: "string",
              enum: ["t2v", "i2v", "flf2v", "r2v", "v2v", "edit", "t2i", "i2i"],
            },
            aspect_ratio: { type: "string" },
            duration_and_fps: { type: "object" },
            resolution_and_quality: { type: "object" },
            ai_reusability: { type: "object" },
            audio_track_spec: { type: "object" },
            rights_and_compliance: { type: "object" },
            model_compatibility: { type: "object" },
            seed: { type: "integer" },
          },
        },
        targetModel: {
          type: "string",
          description: "Target video or image model ID (e.g. kling, veo, midjourney, or retired sora_2 for automatic fallback).",
        },
        modelVersion: { type: "string" },
        canonicalOverrides: { type: "object" },
        firstFrameShotHint: { type: "string" },
        hasReferenceAssets: { type: "boolean" },
        language: { type: "string", enum: ["zh", "en", "bilingual"] },
        templateId: { type: "string" },
      },
    },
  },
  {
    name: "get_recipe",
    description:
      "Retrieve a ZhongShengXiang recipe by primary RCP.* ID or legacy alias, including resolved bound elements and FORCE_LOCK / FORBID conflict rules.",
    inputSchema: {
      type: "object",
      required: ["recipeIdOrAlias"],
      properties: {
        recipeIdOrAlias: {
          type: "string",
          description: "Recipe primary ID (e.g. RCP.009) or alias ID (e.g. RCP.squish_it).",
        },
      },
    },
  },
  {
    name: "list_models",
    description:
      "List all 16 supported video and image models with adapter capabilities, versions, language preferences, and optional retired model fallback hints.",
    inputSchema: {
      type: "object",
      properties: {
        includeRetired: {
          type: "boolean",
          default: false,
          description: "When true, includes retired models such as sora_2 with LIFECYCLE_FALLBACK routing hints.",
        },
      },
    },
  },
];

function formatZodValidationError(toolName: McpToolName, error: z.ZodError): Error {
  const details = error.issues
    .map((issue) => {
      const pathStr = issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
      return `${pathStr}${issue.message}`;
    })
    .join("; ");
  return new Error(sanitizeText(`Invalid arguments for "${toolName}": ${details}`));
}

function parseToolArgs<S extends z.ZodTypeAny>(
  toolName: McpToolName,
  schema: S,
  rawArgs: unknown,
): z.infer<S> {
  const parsed = schema.safeParse(rawArgs);
  if (!parsed.success) {
    throw formatZodValidationError(toolName, parsed.error);
  }
  return parsed.data;
}

function toTrimmedElement(el: Element): TrimmedElementSummary {
  return {
    id: el.id,
    ...(el.alias_ids !== undefined ? { alias_ids: el.alias_ids } : {}),
    dimension: el.dimension,
    field: el.field,
    path: el.path,
    name: el.name,
    prompt: el.prompt,
    ...(el.tier !== undefined ? { tier: el.tier } : {}),
    lifecycle: el.lifecycle,
    ...(el.support !== undefined ? { support: el.support } : {}),
  };
}

function toPublicRecipe(recipe: Recipe): PublicRecipeSummary {
  const { sources: _sources, ...publicFields } = recipe;
  return publicFields;
}

function collectRecipeElementIds(recipe: Recipe): string[] {
  if (Array.isArray(recipe.elements)) {
    return [...recipe.elements];
  }
  const ids: string[] = [];
  for (const value of Object.values(recipe.elements)) {
    if (Array.isArray(value)) {
      ids.push(...value);
    } else if (typeof value === "string") {
      ids.push(value);
    }
  }
  return ids;
}

function buildLanguageFallback(preferred: PromptLanguage | "bilingual"): ModelLanguageProfile {
  return {
    preferred,
    supported: preferred === "bilingual" ? ["zh", "en"] : [preferred],
  };
}

function pushUniqueStr(list: string[], value: string): void {
  if (value && !list.includes(value)) {
    list.push(value);
  }
}

function normalizeMcpSubjectGroup(
  group: z.infer<typeof SubjectGroupInputSchema>,
  idx: number,
  registry: LexiconRegistry,
): SubjectGroupInput {
  const traitIds: string[] = [];
  const lookIds: string[] = [];
  const actionIds: string[] = [];
  const voiceIds: string[] = [];

  for (const id of group.traitIds ?? []) pushUniqueStr(traitIds, id);
  for (const id of group.roleTraitIds ?? []) pushUniqueStr(traitIds, id);
  for (const id of group.lookIds ?? []) pushUniqueStr(lookIds, id);
  for (const id of group.actionIds ?? []) pushUniqueStr(actionIds, id);
  for (const id of group.voiceIds ?? []) pushUniqueStr(voiceIds, id);

  // Route legacy `attachmentIds` by canonical element ID/role back to this actor's structured slots
  for (const rawId of group.attachmentIds ?? []) {
    const resolved = registry.getElement(rawId);
    const canonicalId = resolved?.id ?? rawId;
    const desc = getElementAssetRole(canonicalId);
    if (
      canonicalId.startsWith("D1.ACT.") ||
      canonicalId.startsWith("PER.ACT.") ||
      resolved?.field === "1.3_action"
    ) {
      pushUniqueStr(actionIds, rawId);
    } else if (
      canonicalId.startsWith("D1.LOOK.") ||
      canonicalId.startsWith("D1.WEAR.") ||
      canonicalId.startsWith("D1.PROP.") ||
      resolved?.field === "1.2_appearance"
    ) {
      pushUniqueStr(lookIds, rawId);
    } else if (
      canonicalId.startsWith("SND.") ||
      canonicalId.startsWith("AV.SOUND.") ||
      resolved?.dimension === "SND"
    ) {
      pushUniqueStr(voiceIds, rawId);
    } else if (
      canonicalId.startsWith("D1.ROLE.") ||
      canonicalId.startsWith("PER.ROLE.") ||
      desc.isRoleTrait ||
      desc.isSubjectEntity ||
      resolved?.field === "1.1_role"
    ) {
      pushUniqueStr(traitIds, rawId);
    } else {
      pushUniqueStr(lookIds, rawId);
    }
  }

  return {
    id: group.id ?? `subject_${idx + 1}`,
    ...(group.actorId !== undefined ? { actorId: group.actorId } : {}),
    ...(group.characterPackId !== undefined ? { characterPackId: group.characterPackId } : {}),
    ...(group.anchorId !== undefined ? { anchorId: group.anchorId } : {}),
    ...(traitIds.length > 0 ? { traitIds } : {}),
    ...(lookIds.length > 0 ? { lookIds } : {}),
    ...(actionIds.length > 0 ? { actionIds } : {}),
    ...(voiceIds.length > 0 ? { voiceIds } : {}),
  };
}

function normalizeCompileInput(
  parsed: z.infer<typeof CompilePromptArgsSchema>,
  registry: LexiconRegistry,
): CompileInput {
  const mergedOverrides =
    parsed.canonicalOverrides !== undefined || parsed.freeText !== undefined
      ? ({
          ...parsed.canonicalOverrides,
          ...(parsed.canonicalOverrides?.freeText !== undefined
            ? { freeText: parsed.canonicalOverrides.freeText }
            : parsed.freeText !== undefined
              ? { freeText: parsed.freeText }
              : {}),
        } as NonNullable<CompileInput["canonicalOverrides"]>)
      : undefined;

  return {
    elementIds: parsed.elementIds,
    specs: parsed.specs,
    targetModel: parsed.targetModel,
    ...(parsed.subjectGroups !== undefined
      ? {
          subjectGroups: parsed.subjectGroups.map((group, idx) =>
            normalizeMcpSubjectGroup(group, idx, registry),
          ),
        }
      : {}),
    ...(parsed.spatialDirectives !== undefined
      ? { spatialDirectives: parsed.spatialDirectives }
      : {}),
    ...(parsed.recipeIds !== undefined ? { recipeIds: parsed.recipeIds } : {}),
    ...(parsed.modelVersion !== undefined ? { modelVersion: parsed.modelVersion } : {}),
    ...(mergedOverrides !== undefined ? { canonicalOverrides: mergedOverrides } : {}),
    ...(parsed.firstFrameShotHint !== undefined
      ? { firstFrameShotHint: parsed.firstFrameShotHint }
      : {}),
    ...(parsed.hasReferenceAssets !== undefined
      ? { hasReferenceAssets: parsed.hasReferenceAssets }
      : {}),
    ...(parsed.language !== undefined ? { language: parsed.language } : {}),
    ...(parsed.templateId !== undefined ? { templateId: parsed.templateId } : {}),
  };
}

function forwardCompileResult(result: CompileResult): CompileResult {
  return {
    model: result.model,
    ...(result.routedFromModel !== undefined
      ? { routedFromModel: result.routedFromModel }
      : {}),
    prompt: result.prompt,
    ...(result.negative !== undefined ? { negative: result.negative } : {}),
    params: result.params,
    warnings: result.warnings,
    blocked: result.blocked,
    ...(result.lockedSlots !== undefined ? { lockedSlots: result.lockedSlots } : {}),
    ...(result.forbiddenIds !== undefined ? { forbiddenIds: result.forbiddenIds } : {}),
    ...(result.supportSummary !== undefined ? { supportSummary: result.supportSummary } : {}),
  };
}

/**
 * Creates the 4 validated MCP tool handlers bound to a `LexiconRegistry`.
 */
export function createMcpToolHandlers(registry: LexiconRegistry): McpToolHandlerMap {
  const compiler = createCompiler(registry);

  return {
    async search_elements(rawArgs: McpElementSearchArgs): Promise<SearchElementsResult> {
      try {
        const args = parseToolArgs("search_elements", SearchElementsArgsSchema, rawArgs ?? {});
        const searchText =
          args.query !== undefined && args.query.trim().length > 0 ? args.query : args.text;

        const query: LexiconQuery = {
          ...(searchText !== undefined ? { text: searchText } : {}),
          ...(args.dimension !== undefined ? { dimension: args.dimension } : {}),
          ...(args.tier !== undefined ? { tier: args.tier } : {}),
          ...(args.model !== undefined ? { model: args.model } : {}),
          ...(args.field !== undefined ? { field: args.field } : {}),
          ...(args.includeDeprecated !== undefined
            ? { includeDeprecated: args.includeDeprecated }
            : {}),
        };

        const matches = registry.searchElements(query);
        const limit = args.limit ?? 20;
        const sliced = matches.slice(0, limit).map(toTrimmedElement);

        return {
          total: matches.length,
          returned: sliced.length,
          items: sliced,
        };
      } catch (error) {
        throw new Error(sanitizeError(error));
      }
    },

    async compile_prompt(rawArgs: CompileInput): Promise<CompileResult> {
      try {
        const args = parseToolArgs("compile_prompt", CompilePromptArgsSchema, rawArgs);
        const compileInput = normalizeCompileInput(args, registry);
        const result = compiler.compile(compileInput);
        return forwardCompileResult(result);
      } catch (error) {
        throw new Error(sanitizeError(error));
      }
    },

    async get_recipe(rawArgs: { recipeIdOrAlias: string }): Promise<GetRecipeResult> {
      try {
        const args = parseToolArgs("get_recipe", GetRecipeArgsSchema, rawArgs);
        const recipe = registry.getRecipe(args.recipeIdOrAlias);
        if (!recipe) {
          return {
            found: false,
            error: sanitizeText(`Recipe "${args.recipeIdOrAlias}" not found.`),
          };
        }

        const seenIds = new Set<string>();
        const resolvedElements: TrimmedElementSummary[] = [];
        for (const elementRef of collectRecipeElementIds(recipe)) {
          const element = registry.getElement(elementRef);
          if (element && !seenIds.has(element.id)) {
            seenIds.add(element.id);
            resolvedElements.push(toTrimmedElement(element));
          }
        }

        const conflictRules: NormalizedConflictRules = {
          ...recipe.conflict_rules,
          FORCE_LOCK: recipe.conflict_rules?.FORCE_LOCK ?? {},
          FORBID: recipe.conflict_rules?.FORBID ?? [],
        };

        return {
          found: true,
          recipe: toPublicRecipe(recipe),
          resolvedElements,
          conflictRules,
        };
      } catch (error) {
        throw new Error(sanitizeError(error));
      }
    },

    async list_models(rawArgs?: { includeRetired?: boolean }): Promise<ListModelsResult> {
      try {
        const args = parseToolArgs("list_models", ListModelsArgsSchema, rawArgs ?? {});
        const includeRetired = args.includeRetired ?? false;

        const adapters = listModelAdapters();
        const seenIds = new Set<string>();
        const models: McpModelSummary[] = [];

        for (const adapter of adapters) {
          seenIds.add(adapter.id);
          const profile = registry.getModelProfile(adapter.id);
          const lifecycle: LifecycleState = profile?.lifecycle ?? "active";
          if (!includeRetired && lifecycle === "retired") {
            continue;
          }

          models.push({
            id: adapter.id,
            modality: profile?.modality ?? adapter.modality,
            ...(profile?.vendor !== undefined ? { vendor: profile.vendor } : {}),
            ...(profile?.name !== undefined ? { name: profile.name } : {}),
            lifecycle,
            defaultVersion: adapter.defaultVersion,
            ...(profile?.versions !== undefined ? { versions: profile.versions } : {}),
            language: profile?.language ?? buildLanguageFallback(adapter.preferredLanguage),
            maxLengthChars: adapter.maxLengthChars,
            negativeMode: adapter.negativeMode,
            supportsAudio: adapter.supportsAudio,
            supportsMultiShot: adapter.supportsMultiShot,
            ...(profile?.constraints !== undefined ? { constraints: profile.constraints } : {}),
            ...(profile?.nativeCapabilities !== undefined
              ? { nativeCapabilities: profile.nativeCapabilities }
              : {}),
            ...(profile?.fallbackModels !== undefined
              ? { fallbackModels: profile.fallbackModels }
              : {}),
          });
        }

        for (const profile of registry.listModelProfiles()) {
          if (seenIds.has(profile.id)) {
            continue;
          }
          if (!includeRetired && profile.lifecycle === "retired") {
            continue;
          }
          seenIds.add(profile.id);
          const defaultVer =
            profile.versions.find((v) => v.isDefault)?.version ??
            profile.versions[0]?.version ??
            "unknown";

          models.push({
            id: profile.id,
            modality: profile.modality,
            ...(profile.vendor !== undefined ? { vendor: profile.vendor } : {}),
            ...(profile.name !== undefined ? { name: profile.name } : {}),
            lifecycle: profile.lifecycle,
            defaultVersion: defaultVer,
            versions: profile.versions,
            language: profile.language,
            ...(profile.constraints !== undefined ? { constraints: profile.constraints } : {}),
            ...(profile.nativeCapabilities !== undefined
              ? { nativeCapabilities: profile.nativeCapabilities }
              : {}),
            ...(profile.fallbackModels !== undefined
              ? { fallbackModels: profile.fallbackModels }
              : {}),
          });
        }

        if (includeRetired && !seenIds.has("sora_2")) {
          const fallbacks = RETIRED_LIFECYCLE_FALLBACK["sora_2"] ?? ["kling", "veo"];
          models.push({
            id: "sora_2",
            modality: "video",
            vendor: "OpenAI",
            name: { zh: "Sora 2（已退役）", en: "Sora 2 (Retired)" },
            lifecycle: "retired",
            defaultVersion: "retired",
            language: { preferred: "en", supported: ["en"] },
            fallbackModels: [...fallbacks],
            routingHint: `Model "sora_2" is retired; LIFECYCLE_FALLBACK routes requests automatically to ${fallbacks.join(" / ")}.`,
          });
        }

        return {
          total: models.length,
          models,
        };
      } catch (error) {
        throw new Error(sanitizeError(error));
      }
    },
  };
}
