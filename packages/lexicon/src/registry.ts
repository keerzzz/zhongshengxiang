import {
  ElementSchema,
  ModelProfileSchema,
  RecipeSchema,
  SpecItemSchema,
  validateLayerIsolation,
  type Element,
  type ModelProfile,
  type Recipe,
  type Spec,
  type SpecItem,
  type Tier,
} from "@zsx/spec";

export interface LexiconQuery {
  readonly text?: string;
  readonly dimension?: Element["dimension"];
  readonly tier?: Tier;
  readonly model?: string;
  readonly field?: string;
  readonly includeDeprecated?: boolean;
}

export interface LexiconBundleInput {
  readonly elements: readonly Element[];
  readonly specs: readonly SpecItem[];
  readonly recipes: readonly Recipe[];
  readonly models: readonly ModelProfile[];
}

export interface IntegrityValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly stats: {
    readonly elementsCount: number;
    readonly specsCount: number;
    readonly recipesCount: number;
    readonly modelsCount: number;
    readonly aliasIndexCount: number;
  };
}

export interface LexiconRegistry {
  getElement(idOrAlias: string): Element | undefined;
  searchElements(query: LexiconQuery): Element[];
  getRecipe(idOrAlias: string): Recipe | undefined;
  listRecipes(): Recipe[];
  getSpecItem(idOrAlias: string): Spec | undefined;
  listSpecs(): SpecItem[];
  listModelProfiles(): ModelProfile[];
  getModelProfile(id: string): ModelProfile | undefined;
  validateIntegrity(): IntegrityValidationResult;
}

function collectRecipeElementRefs(recipe: Recipe): string[] {
  if (Array.isArray(recipe.elements)) {
    return recipe.elements;
  }
  const refs: string[] = [];
  for (const val of Object.values(recipe.elements)) {
    if (Array.isArray(val)) {
      refs.push(...val);
    } else if (typeof val === "string") {
      refs.push(val);
    }
  }
  return refs;
}

/**
 * Validates global ID uniqueness, alias consistency, layer isolation,
 * `@zsx/spec` schema compliance, recipe element references, and RATIO spec isolation.
 */
export function validateLexiconIntegrity(bundle: LexiconBundleInput): IntegrityValidationResult {
  const errors: string[] = [];
  const globalIds = new Set<string>();
  const elementIds = new Set<string>();
  const elementAliases = new Set<string>();
  const aliasOwnerMap = new Map<string, string>();
  let aliasIndexCount = 0;

  const registerIdAndAliases = (
    id: string | undefined,
    aliases: readonly string[] | undefined,
    kind: string,
  ): void => {
    if (!id || typeof id !== "string") {
      errors.push(`Missing or non-string primary asset id in ${kind}`);
      return;
    }
    if (globalIds.has(id)) {
      errors.push(`Duplicate global asset id "${id}" detected in ${kind}`);
    } else {
      globalIds.add(id);
    }
    if (aliases) {
      for (const alias of aliases) {
        aliasIndexCount += 1;
        if (kind === "elements") {
          elementAliases.add(alias);
        }
        const existingOwner = aliasOwnerMap.get(alias);
        if (existingOwner && existingOwner !== id) {
          errors.push(`Alias collision: "${alias}" claims both "${existingOwner}" and "${id}"`);
        } else {
          aliasOwnerMap.set(alias, id);
        }
      }
    }
  };

  for (const el of bundle.elements) {
    registerIdAndAliases(el?.id, el?.alias_ids, "elements");
    if (typeof el?.id === "string") {
      elementIds.add(el.id);
      if (el.id.includes(".RATIO.") || el.field === "4.3_aspect_ratio") {
        errors.push(`Spec leakage: aspect-ratio item "${el.id}" must not reside in elements`);
      }
    }

    const iso = validateLayerIsolation(el);
    if (!iso.valid) {
      errors.push(`Element "${el.id}" layer isolation failed: ${iso.errors.join("; ")}`);
    }

    const parsed = ElementSchema.safeParse(el);
    if (!parsed.success) {
      errors.push(`Element "${el.id}" schema invalid: ${parsed.error.issues[0]?.message ?? "unknown"}`);
    }
  }

  for (const spec of bundle.specs) {
    registerIdAndAliases(spec.id, spec.alias_ids, "specs");

    const iso = validateLayerIsolation(spec);
    if (!iso.valid) {
      errors.push(`Spec "${spec.id}" layer isolation failed: ${iso.errors.join("; ")}`);
    }

    const parsed = SpecItemSchema.safeParse(spec);
    if (!parsed.success) {
      errors.push(`Spec "${spec.id}" schema invalid: ${parsed.error.issues[0]?.message ?? "unknown"}`);
    }
  }

  for (const recipe of bundle.recipes) {
    registerIdAndAliases(recipe.id, recipe.alias_ids, "recipes");

    const iso = validateLayerIsolation(recipe);
    if (!iso.valid) {
      errors.push(`Recipe "${recipe.id}" layer isolation failed: ${iso.errors.join("; ")}`);
    }

    const parsed = RecipeSchema.safeParse(recipe);
    if (!parsed.success) {
      errors.push(`Recipe "${recipe.id}" schema invalid: ${parsed.error.issues[0]?.message ?? "unknown"}`);
    }

    for (const refId of collectRecipeElementRefs(recipe)) {
      if (!elementIds.has(refId) && !elementAliases.has(refId)) {
        errors.push(`Recipe "${recipe.id}" references missing element "${refId}"`);
      }
    }
  }

  const modelIds = new Set<string>();
  for (const model of bundle.models) {
    if (modelIds.has(model.id)) {
      errors.push(`Duplicate model profile id "${model.id}"`);
    } else {
      modelIds.add(model.id);
    }

    const parsed = ModelProfileSchema.safeParse(model);
    if (!parsed.success) {
      errors.push(`ModelProfile "${model.id}" schema invalid: ${parsed.error.issues[0]?.message ?? "unknown"}`);
    }
  }

  // Ensure no alias collides with a different asset's primary ID
  for (const [alias, ownerId] of aliasOwnerMap.entries()) {
    if (globalIds.has(alias) && alias !== ownerId) {
      errors.push(`Alias "${alias}" (owned by "${ownerId}") conflicts with primary asset id`);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    stats: {
      elementsCount: bundle.elements.length,
      specsCount: bundle.specs.length,
      recipesCount: bundle.recipes.length,
      modelsCount: bundle.models.length,
      aliasIndexCount,
    },
  };
}

/**
 * Creates an in-memory indexed `@zsx/lexicon` registry with O(1) ID/alias lookups
 * and multi-criteria search. Zero Node `fs` dependencies.
 */
export function createLexiconRegistry(bundle: LexiconBundleInput): LexiconRegistry {
  const elementsById = new Map<string, Element>();
  const elementsByAlias = new Map<string, Element>();
  for (const el of bundle.elements) {
    elementsById.set(el.id, el);
    if (el.alias_ids) {
      for (const alias of el.alias_ids) {
        elementsByAlias.set(alias, el);
      }
    }
  }

  const specsById = new Map<string, SpecItem>();
  const specsByAlias = new Map<string, SpecItem>();
  for (const spec of bundle.specs) {
    specsById.set(spec.id, spec);
    if (spec.alias_ids) {
      for (const alias of spec.alias_ids) {
        specsByAlias.set(alias, spec);
      }
    }
  }

  const recipesById = new Map<string, Recipe>();
  const recipesByAlias = new Map<string, Recipe>();
  for (const recipe of bundle.recipes) {
    recipesById.set(recipe.id, recipe);
    if (recipe.alias_ids) {
      for (const alias of recipe.alias_ids) {
        recipesByAlias.set(alias, recipe);
      }
    }
  }

  const modelsById = new Map<string, ModelProfile>();
  for (const model of bundle.models) {
    modelsById.set(model.id, model);
  }

  return {
    getElement(idOrAlias: string): Element | undefined {
      return elementsById.get(idOrAlias) ?? elementsByAlias.get(idOrAlias);
    },

    searchElements(query: LexiconQuery): Element[] {
      const needle = query.text?.trim().toLowerCase();
      const results: Element[] = [];

      for (const el of bundle.elements) {
        if (!query.includeDeprecated && el.lifecycle !== "active") {
          continue;
        }
        if (query.dimension && el.dimension !== query.dimension) {
          continue;
        }
        if (query.tier && el.tier !== query.tier) {
          continue;
        }
        if (query.field && el.field !== query.field) {
          continue;
        }
        if (query.model) {
          const sup = el.support?.[query.model];
          if (sup === "unsupported") {
            continue;
          }
          if (el.conflict_rules?.FORBID_MODELS?.includes(query.model)) {
            continue;
          }
        }
        if (needle) {
          const haystack = [
            el.id,
            el.name.zh,
            el.name.en,
            el.prompt.zh,
            el.prompt.en,
            ...(el.alias_ids ?? []),
            ...el.path,
          ]
            .join(" ")
            .toLowerCase();
          if (!haystack.includes(needle)) {
            continue;
          }
        }
        results.push(el);
      }

      return results;
    },

    getRecipe(idOrAlias: string): Recipe | undefined {
      return recipesById.get(idOrAlias) ?? recipesByAlias.get(idOrAlias);
    },

    listRecipes(): Recipe[] {
      return [...bundle.recipes];
    },

    getSpecItem(idOrAlias: string): Spec | undefined {
      return specsById.get(idOrAlias) ?? specsByAlias.get(idOrAlias);
    },

    listSpecs(): SpecItem[] {
      return [...bundle.specs];
    },

    listModelProfiles(): ModelProfile[] {
      return [...bundle.models];
    },

    getModelProfile(id: string): ModelProfile | undefined {
      return modelsById.get(id);
    },

    validateIntegrity(): IntegrityValidationResult {
      return validateLexiconIntegrity(bundle);
    },
  };
}
