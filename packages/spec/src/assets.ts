import { z } from "zod";
import {
  BilingualTextSchema,
  ConflictRulesSchema,
  ElementDimensionSchema,
  ElementIdSchema,
  LifecycleStateSchema,
  ModelOverrideSchema,
  RecipeIdSchema,
  SafetySchema,
  SemverSchema,
  SpecIdSchema,
  SupportLevelSchema,
  TierSchema,
  type ElementDimension,
  type LayerKind,
} from "./primitives.js";
import { SpecMetadataFields, SpecMetadataSchema } from "./spec-metadata.js";

const ELEMENT_PREFIX_BY_DIMENSION: Record<ElementDimension, string> = {
  D1: "D1.",
  D2: "D2.",
  D3: "D3.",
  SND: "SND.",
};

const SharedBaseAssetFields = {
  alias_ids: z.array(z.string().trim().min(1)).optional(),
  field: z.string().trim().min(1),
  path: z.array(z.string().trim().min(1)).min(1),
  name: BilingualTextSchema,
  support: z.record(z.string().min(1), SupportLevelSchema).optional(),
  api_param_bindings: z.record(z.string().min(1), z.unknown()).optional(),
  conflict_rules: ConflictRulesSchema.optional(),
  tier: TierSchema.optional(),
  lifecycle: LifecycleStateSchema,
  safety: SafetySchema.optional(),
  examples: z.string().optional(),
  sources: z.array(z.string().trim().min(1)).optional(),
  version: SemverSchema,
} as const;

export const ElementSchema = z
  .object({
    id: ElementIdSchema,
    ...SharedBaseAssetFields,
    overrides: z.record(z.string().min(1), ModelOverrideSchema).optional(),
    layer: z.literal("element"),
    dimension: ElementDimensionSchema,
    prompt: BilingualTextSchema,
    prompt_injection_allowed: z.literal(true),
  })
  .superRefine((val, ctx) => {
    const expectedPrefix = ELEMENT_PREFIX_BY_DIMENSION[val.dimension];
    if (!val.id.startsWith(expectedPrefix)) {
      ctx.addIssue({
        code: "custom",
        path: ["id"],
        message: `Element id "${val.id}" must start with "${expectedPrefix}" for dimension "${val.dimension}"`,
      });
    }
  });
export type Element = z.infer<typeof ElementSchema>;

export const SpecItemSchema = z
  .object({
    id: SpecIdSchema,
    ...SharedBaseAssetFields,
    layer: z.literal("spec"),
    dimension: z.literal("D4"),
    prompt_injection_allowed: z.literal(false),
    metadata: SpecMetadataSchema.optional(),
  })
  .strict();
export type SpecItem = z.infer<typeof SpecItemSchema>;

/**
 * Unified Spec schema compatible with both L2 dictionary items (`@zsx/lexicon`)
 * and D4 compilation spec payloads (`@zsx/compiler`).
 * Strictly forbids `prompt` and `overrides` fields so D4 never carries prompt text.
 */
export const SpecSchema = z
  .object({
    id: SpecIdSchema,
    alias_ids: z.array(z.string().trim().min(1)).optional(),
    layer: z.literal("spec"),
    dimension: z.literal("D4").optional(),
    prompt_injection_allowed: z.literal(false),
    field: z.string().trim().min(1).optional(),
    path: z.array(z.string().trim().min(1)).min(1).optional(),
    name: BilingualTextSchema.optional(),
    support: z.record(z.string().min(1), SupportLevelSchema).optional(),
    api_param_bindings: z.record(z.string().min(1), z.unknown()).optional(),
    conflict_rules: ConflictRulesSchema.optional(),
    tier: TierSchema.optional(),
    lifecycle: LifecycleStateSchema.optional(),
    safety: SafetySchema.optional(),
    examples: z.string().optional(),
    sources: z.array(z.string().trim().min(1)).optional(),
    version: SemverSchema.optional(),
    metadata: SpecMetadataSchema.optional(),
    ...SpecMetadataFields,
  })
  .strict();
export type Spec = z.infer<typeof SpecSchema>;

export const NativeTemplateBindingSchema = z.union([
  z.string().trim().min(1),
  z.object({
    mode: z.enum(["native_template", "native_template+prompt", "prompt"]),
    template_id: z.string().trim().min(1).optional(),
    template_name: z.string().trim().min(1).optional(),
    params: z.record(z.string().min(1), z.unknown()).optional(),
    fallback_prompt: BilingualTextSchema.optional(),
  }),
]);
export type NativeTemplateBinding = z.infer<typeof NativeTemplateBindingSchema>;

export const RecipeElementBindingsSchema = z.union([
  z.array(ElementIdSchema),
  z.record(z.string().min(1), z.union([ElementIdSchema, z.array(ElementIdSchema)])),
]);
export type RecipeElementBindings = z.infer<typeof RecipeElementBindingsSchema>;

export const RecipeSchema = z.object({
  id: RecipeIdSchema,
  ...SharedBaseAssetFields,
  overrides: z.record(z.string().min(1), ModelOverrideSchema).optional(),
  layer: z.literal("recipe"),
  dimension: z.literal("RCP"),
  prompt_injection_allowed: z.literal(false),
  elements: RecipeElementBindingsSchema,
  native_templates: z.record(z.string().min(1), NativeTemplateBindingSchema).optional(),
  input_types: z.array(z.string().trim().min(1)).optional(),
  specs: SpecMetadataSchema.optional(),
});
export type Recipe = z.infer<typeof RecipeSchema>;

export const AssetSchema = z.discriminatedUnion("layer", [
  ElementSchema,
  SpecItemSchema,
  RecipeSchema,
]);
export type Asset = z.infer<typeof AssetSchema>;

export interface LayerIsolationResult {
  readonly valid: boolean;
  readonly layer?: LayerKind;
  readonly errors: readonly string[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function describeUnknown(value: unknown): string {
  return typeof value === "object" && value !== null
    ? Object.prototype.toString.call(value)
    : String(value);
}

/**
 * Explicit layer-isolation guard enforcing the top-level zsx-spec invariant:
 * - `element`: `prompt_injection_allowed === true`, dimension in D1/D2/D3/SND, matching ID prefix, non-empty prompt
 * - `spec`: `prompt_injection_allowed === false`, dimension D4 (if set), ID prefix `SPC.`, zero `prompt`/`overrides`
 * - `recipe`: `prompt_injection_allowed === false`, dimension RCP, ID prefix `RCP.`
 */
export function validateLayerIsolation(input: unknown): LayerIsolationResult {
  if (!isPlainObject(input)) {
    return { valid: false, errors: ["Input must be a non-null plain object."] };
  }

  const errors: string[] = [];
  const layer = input["layer"];
  const promptAllowed = input["prompt_injection_allowed"];
  const dimension = input["dimension"];
  const id = input["id"];

  if (layer !== "element" && layer !== "spec" && layer !== "recipe") {
    errors.push(
      `Invalid or missing layer "${describeUnknown(layer)}". Expected "element" | "spec" | "recipe".`,
    );
    if (
      promptAllowed === true &&
      (dimension === "D4" || (typeof id === "string" && id.startsWith("SPC.")))
    ) {
      errors.push("D4/SPC payload cannot set prompt_injection_allowed to true.");
    }
    return { valid: false, errors };
  }

  if (layer === "element") {
    if (promptAllowed !== true) {
      errors.push("Element layer requires prompt_injection_allowed === true.");
    }
    if (dimension !== "D1" && dimension !== "D2" && dimension !== "D3" && dimension !== "SND") {
      errors.push(
        `Element layer requires dimension in ["D1", "D2", "D3", "SND"], got "${describeUnknown(dimension)}".`,
      );
    } else if (typeof id !== "string" || !id.startsWith(ELEMENT_PREFIX_BY_DIMENSION[dimension])) {
      errors.push(
        `Element id "${describeUnknown(id)}" must start with "${ELEMENT_PREFIX_BY_DIMENSION[dimension]}" for dimension "${dimension}".`,
      );
    }
    const promptCheck = BilingualTextSchema.safeParse(input["prompt"]);
    if (!promptCheck.success) {
      errors.push("Element layer requires non-empty bilingual prompt { zh, en }.");
    }
  } else if (layer === "spec") {
    if (promptAllowed !== false) {
      errors.push(
        "Spec layer strictly requires prompt_injection_allowed === false (D4 must never enter prompt text).",
      );
    }
    if (dimension !== undefined && dimension !== "D4") {
      errors.push(`Spec layer dimension must be "D4", got "${describeUnknown(dimension)}".`);
    }
    if (typeof id !== "string" || !id.startsWith("SPC.")) {
      errors.push(`Spec id "${describeUnknown(id)}" must start with "SPC.".`);
    }
    if ("prompt" in input && input["prompt"] !== undefined) {
      errors.push("Spec layer must not contain an injectable prompt field.");
    }
    if ("overrides" in input && input["overrides"] !== undefined) {
      errors.push("Spec layer must not contain model prompt overrides.");
    }
  } else if (layer === "recipe") {
    if (promptAllowed !== false) {
      errors.push("Recipe layer strictly requires prompt_injection_allowed === false.");
    }
    if (dimension !== "RCP") {
      errors.push(`Recipe layer dimension must be "RCP", got "${describeUnknown(dimension)}".`);
    }
    if (typeof id !== "string" || !id.startsWith("RCP.")) {
      errors.push(`Recipe id "${describeUnknown(id)}" must start with "RCP.".`);
    }
  }

  if (errors.length > 0) {
    return { valid: false, layer, errors };
  }

  return { valid: true, layer, errors: [] };
}
