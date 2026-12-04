import { z } from "zod";

/**
 * Semantic dotted primary ID pattern:
 * Uppercase prefix segment followed by one or more alphanumeric/underscore segments.
 * Disallows empty segments, leading/trailing dots, whitespace, or wildcards.
 */
export const SEMANTIC_ID_REGEX = /^[A-Z][A-Z0-9_]*(?:\.[A-Za-z0-9_]+)+$/;

/**
 * Layer-specific semantic ID patterns serialized directly into JSON Schema `pattern`.
 */
export const ELEMENT_ID_REGEX = /^(?:D1|D2|D3|SND)(?:\.[A-Za-z0-9_]+)+$/;
export const SPEC_ID_REGEX = /^SPC(?:\.[A-Za-z0-9_]+)+$/;
export const RECIPE_ID_REGEX = /^RCP(?:\.[A-Za-z0-9_]+)+$/;

/**
 * Allowed keys inside `conflict_rules` (serialized into JSON Schema `propertyNames.pattern`).
 */
export const CONFLICT_RULE_KEY_REGEX =
  /^(?:FORCE_LOCK|FORBID|RECOMMEND_LOCK|LIFECYCLE_FALLBACK|FORBID_MODELS|FORBID_RECIPES|REPLACE_FOR_[A-Za-z0-9_]+)$/;

/**
 * Safe asset URI guard blocking executable schemes (`javascript:`, `vbscript:`, `data:text/html`).
 */
export const SAFE_ASSET_URI_REGEX = /^(?!(?:javascript|vbscript):|data:text\/html)/i;

/**
 * Standard SemVer 2.0.0 pattern.
 */
export const SEMVER_REGEX =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

/**
 * Standard aspect ratio (`W:H`) or `"adaptive"`.
 */
export const ASPECT_RATIO_REGEX = /^(?:\d+:\d+|adaptive)$/;

const REPLACE_FOR_KEY_REGEX = /^REPLACE_FOR_[A-Za-z0-9_]+$/;

const KNOWN_CONFLICT_RULE_KEYS = new Set([
  "FORCE_LOCK",
  "FORBID",
  "RECOMMEND_LOCK",
  "LIFECYCLE_FALLBACK",
  "FORBID_MODELS",
  "FORBID_RECIPES",
]);

export const LayerKindSchema = z.enum(["element", "spec", "recipe"]);
export type LayerKind = z.infer<typeof LayerKindSchema>;

export const ElementDimensionSchema = z.enum(["D1", "D2", "D3", "SND"]);
export type ElementDimension = z.infer<typeof ElementDimensionSchema>;

export const DimensionKindSchema = z.enum(["D1", "D2", "D3", "SND", "D4", "RCP"]);
export type DimensionKind = z.infer<typeof DimensionKindSchema>;

export const SupportLevelSchema = z.enum(["native", "prompt", "prompt-weak", "unsupported"]);
export type SupportLevel = z.infer<typeof SupportLevelSchema>;

export const LifecycleStateSchema = z.enum(["active", "deprecated", "retired"]);
export type LifecycleState = z.infer<typeof LifecycleStateSchema>;

export const TierSchema = z.enum(["core", "extended"]);
export type Tier = z.infer<typeof TierSchema>;

export const TargetModelIdSchema = z.enum([
  "kling",
  "seedance",
  "hailuo",
  "vidu",
  "wan",
  "pixverse",
  "veo",
  "runway",
  "luma",
  "pika",
  "midjourney",
  "seedream",
  "nano_banana",
  "gpt_image",
  "flux",
  "qwen_image",
]);
export type TargetModelId = z.infer<typeof TargetModelIdSchema>;

export const BilingualTextSchema = z.object({
  zh: z.string().trim().min(1, "Chinese text must be non-empty"),
  en: z.string().trim().min(1, "English text must be non-empty"),
});
export type BilingualText = z.infer<typeof BilingualTextSchema>;

export const SemverSchema = z
  .string()
  .regex(SEMVER_REGEX, "Version must follow semantic versioning (e.g. 0.1.0)");
export type Semver = z.infer<typeof SemverSchema>;

export const SemanticIdSchema = z
  .string()
  .regex(
    SEMANTIC_ID_REGEX,
    "ID must use dot-separated non-empty segments starting with an uppercase prefix (e.g. D3.MOVE.DOLLY.push_in)",
  );
export type SemanticId = z.infer<typeof SemanticIdSchema>;

export const ElementIdSchema = z
  .string()
  .regex(ELEMENT_ID_REGEX, 'Element ID must start with "D1.", "D2.", "D3.", or "SND."');
export type ElementId = z.infer<typeof ElementIdSchema>;

export const SpecIdSchema = z
  .string()
  .regex(SPEC_ID_REGEX, 'Spec ID must start with "SPC."');
export type SpecId = z.infer<typeof SpecIdSchema>;

export const RecipeIdSchema = z
  .string()
  .regex(RECIPE_ID_REGEX, 'Recipe ID must start with "RCP."');
export type RecipeId = z.infer<typeof RecipeIdSchema>;

export const SafeAssetUriSchema = z
  .string()
  .trim()
  .min(1)
  .regex(SAFE_ASSET_URI_REGEX, "Unsafe executable URI scheme is forbidden");
export type SafeAssetUri = z.infer<typeof SafeAssetUriSchema>;

export const AspectRatioSchema = z
  .string()
  .regex(ASPECT_RATIO_REGEX, 'Aspect ratio must be "W:H" (e.g. "16:9") or "adaptive"');
export type AspectRatio = z.infer<typeof AspectRatioSchema>;

export const SafetySchema = z.object({
  nsfw: z.boolean().optional(),
  likeness: z.boolean().optional(),
  ip: z.boolean().optional(),
});
export type Safety = z.infer<typeof SafetySchema>;

export const ModelOverrideSchema = z.object({
  prompt: z.string(),
  notes: z.string().optional(),
});
export type ModelOverride = z.infer<typeof ModelOverrideSchema>;

const ReplaceForValueSchema = z.union([
  z.string().trim().min(1),
  z.array(z.string().trim().min(1)),
  z.record(z.string().min(1), z.unknown()),
]);

export const ConflictRulesSchema = z
  .object({
    FORCE_LOCK: z.record(z.string().min(1), z.unknown()).optional(),
    FORBID: z.array(z.string().trim().min(1)).optional(),
    RECOMMEND_LOCK: z
      .union([z.record(z.string().min(1), z.unknown()), z.array(z.string().trim().min(1))])
      .optional(),
    LIFECYCLE_FALLBACK: z
      .union([
        z.string().trim().min(1),
        z.array(z.string().trim().min(1)),
        z.record(
          z.string().min(1),
          z.union([z.string().trim().min(1), z.array(z.string().trim().min(1))]),
        ),
      ])
      .optional(),
    FORBID_MODELS: z.array(z.string().trim().min(1)).optional(),
    FORBID_RECIPES: z.array(z.string().trim().min(1)).optional(),
  })
  .catchall(ReplaceForValueSchema)
  .superRefine((rules, ctx) => {
    for (const key of Object.keys(rules)) {
      if (!KNOWN_CONFLICT_RULE_KEYS.has(key) && !REPLACE_FOR_KEY_REGEX.test(key)) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: `Unknown conflict rule key "${key}". Custom keys must match REPLACE_FOR_<model>.`,
        });
      }
    }
  });
export type ConflictRules = z.infer<typeof ConflictRulesSchema>;
