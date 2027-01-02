/**
 * Lexicon provenance, digest, dependency usage and compile-source metadata shared by
 * Web UI, project archives (`Project.lexiconRef` / `availableLexiconRef` / `compiledLexiconRef`)
 * and generation records.
 *
 * R11 separation:
 * - original requirement lexicon: `Project.lexiconRef` (never overwritten by loading/switching)
 * - currently available lexicon: `Project.availableLexiconRef`
 * - actual compilation source: `Project.compiledLexiconRef`
 */
import type { LexiconBundleInput, LexiconRegistry } from "@zsx/lexicon";
import { createLexiconRegistry } from "@zsx/lexicon";
import { isActiveTargetModel, resolveModelVersion } from "@zsx/compiler";
import {
  sha256Hex,
  type ModelProfile,
  type Project,
  type ProjectLexiconRef,
  type Recipe,
  type ShotSubjectGroup,
} from "@zsx/spec";

export type LexiconSourceKind = "starter" | "local" | "imported" | "custom";

export interface LexiconReferenceIds {
  readonly starterElementIds: readonly string[];
  readonly starterRecipeIds: readonly string[];
  readonly starterModelIds: readonly string[];
}

export interface LexiconMetadata {
  readonly source: LexiconSourceKind;
  readonly version: string;
  readonly digest: string;
  readonly elementsCount: number;
  readonly specsCount: number;
  readonly recipesCount: number;
  readonly modelsCount: number;
  readonly modelProfileVersions: Readonly<Record<string, string>>;
  readonly missingElementIds: readonly string[];
  readonly missingRecipeIds: readonly string[];
  readonly missingModelIds: readonly string[];
  readonly note?: string;
}

export interface BuildLexiconMetadataOptions {
  readonly version?: string;
  readonly digest?: string;
  readonly note?: string;
  /** True when local entries were merged with missing starter fallback entries. */
  readonly starterFallbackAdded?: boolean;
}

export const DEFAULT_LEXICON_VERSION = "0.1.0";

export function createLexiconReference(bundle: LexiconBundleInput): LexiconReferenceIds {
  return {
    starterElementIds: bundle.elements.map((el) => el.id),
    starterRecipeIds: bundle.recipes.map((rcp) => rcp.id),
    starterModelIds: bundle.models.map((model) => model.id),
  };
}

/** Stable JSON serialization (object keys sorted) so digests do not depend on parse order. */
export function canonicalLexiconJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalLexiconJson(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${canonicalLexiconJson(record[key])}`)
    .join(",")}}`;
}

/** Deterministic SHA-256 digest of a lexicon bundle (keys canonicalized). */
export function lexiconDigest(bundle: LexiconBundleInput): string {
  return sha256Hex(canonicalLexiconJson(bundle));
}

export function resolveModelProfileVersion(model: ModelProfile): string {
  const preferred = model.versions.find((entry) => entry.isDefault) ?? model.versions[0];
  return preferred?.version ?? "unknown";
}

function computeMetadata(
  bundle: LexiconBundleInput,
  source: LexiconSourceKind,
  reference: LexiconReferenceIds,
  options: BuildLexiconMetadataOptions,
): LexiconMetadata {
  const elementIds = new Set(bundle.elements.map((el) => el.id));
  const recipeIds = new Set(bundle.recipes.map((rcp) => rcp.id));
  const modelIds = new Set<string>(bundle.models.map((model) => String(model.id)));
  const modelProfileVersions: Record<string, string> = {};
  for (const model of bundle.models) {
    modelProfileVersions[model.id] = resolveModelProfileVersion(model);
  }
  const notes: string[] = [];
  if (options.note) notes.push(options.note);
  if (options.starterFallbackAdded) notes.push("starter fallback entries added");
  const note = notes.length > 0 ? notes.join("; ") : undefined;
  return {
    source,
    version: options.version ?? DEFAULT_LEXICON_VERSION,
    digest: options.digest ?? lexiconDigest(bundle),
    elementsCount: bundle.elements.length,
    specsCount: bundle.specs.length,
    recipesCount: bundle.recipes.length,
    modelsCount: bundle.models.length,
    modelProfileVersions,
    missingElementIds: reference.starterElementIds.filter((id) => !elementIds.has(id)),
    missingRecipeIds: reference.starterRecipeIds.filter((id) => !recipeIds.has(id)),
    missingModelIds: reference.starterModelIds.filter((id) => !modelIds.has(id)),
    ...(note !== undefined ? { note } : {}),
  };
}

const metadataCache = new WeakMap<LexiconBundleInput, Map<string, LexiconMetadata>>();

/**
 * Build lexicon metadata for `Project.lexiconRef` and Settings UI. Results are cached
 * per bundle identity because hashing the full 4k+ element lexicon is non-trivial.
 */
export function buildLexiconMetadataWithReference(
  bundle: LexiconBundleInput,
  source: LexiconSourceKind,
  reference: LexiconReferenceIds,
  options: BuildLexiconMetadataOptions = {},
): LexiconMetadata {
  const cacheKey = `${source}:${options.version ?? ""}:${options.note ?? ""}:${options.starterFallbackAdded ? 1 : 0}:${options.digest ?? ""}`;
  const cached = metadataCache.get(bundle)?.get(cacheKey);
  if (cached) return cached;
  const metadata = computeMetadata(bundle, source, reference, options);
  let byKey = metadataCache.get(bundle);
  if (!byKey) {
    byKey = new Map();
    metadataCache.set(bundle, byKey);
  }
  byKey.set(cacheKey, metadata);
  return metadata;
}

export function isLexiconSourceKind(value: unknown): value is LexiconSourceKind {
  return value === "starter" || value === "local" || value === "imported" || value === "custom";
}

/* -------------------------------------------------------------------------- */
/* Lexicon references (Project.lexiconRef / available / compiled)              */
/* -------------------------------------------------------------------------- */

export interface ToProjectLexiconRefOptions {
  /** Project usage; when provided missing lists can reflect real project dependencies. */
  readonly usage?: ProjectLexiconUsage | undefined;
  /** "metadata" = starter completeness gaps; "usage" = project dependencies; "combined" = union. */
  readonly missingSource?: "metadata" | "usage" | "combined" | undefined;
  readonly note?: string | undefined;
}

function unionStrings(...lists: ReadonlyArray<readonly string[] | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of lists) {
    for (const item of list ?? []) {
      if (!seen.has(item)) {
        seen.add(item);
        out.push(item);
      }
    }
  }
  return out;
}

/** Converts metadata to the persisted `ProjectLexiconRef` shape. */
export function toProjectLexiconRef(
  metadata: LexiconMetadata,
  options: ToProjectLexiconRefOptions = {},
): ProjectLexiconRef {
  const usage = options.usage;
  const missingSource = options.missingSource ?? (usage ? "usage" : "metadata");
  const missingElementIds =
    missingSource === "metadata"
      ? [...metadata.missingElementIds]
      : missingSource === "usage"
        ? [...(usage?.missingElementIds ?? [])]
        : unionStrings(metadata.missingElementIds, usage?.missingElementIds);
  const missingRecipeIds =
    missingSource === "metadata"
      ? [...metadata.missingRecipeIds]
      : missingSource === "usage"
        ? [...(usage?.missingRecipeIds ?? [])]
        : unionStrings(metadata.missingRecipeIds, usage?.missingRecipeIds);
  const missingModelIds =
    missingSource === "metadata"
      ? [...metadata.missingModelIds]
      : missingSource === "usage"
        ? [...(usage?.missingModelIds ?? [])]
        : unionStrings(metadata.missingModelIds, usage?.missingModelIds);
  const notes: string[] = [];
  if (metadata.note) notes.push(metadata.note);
  if (options.note) notes.push(options.note);
  const note = notes.length > 0 ? notes.join("; ") : undefined;
  return {
    source: metadata.source,
    version: metadata.version,
    digest: metadata.digest,
    elementsCount: metadata.elementsCount,
    specsCount: metadata.specsCount,
    recipesCount: metadata.recipesCount,
    modelsCount: metadata.modelsCount,
    modelProfileVersions: { ...metadata.modelProfileVersions },
    missingElementIds,
    missingRecipeIds,
    missingModelIds,
    ...(note !== undefined ? { note } : {}),
  };
}

function cloneProjectLexiconRef(ref: ProjectLexiconRef): ProjectLexiconRef {
  return {
    source: ref.source,
    version: ref.version,
    digest: ref.digest,
    elementsCount: ref.elementsCount,
    specsCount: ref.specsCount,
    recipesCount: ref.recipesCount,
    modelsCount: ref.modelsCount,
    ...(ref.modelProfileVersions !== undefined
      ? { modelProfileVersions: { ...ref.modelProfileVersions } }
      : {}),
    ...(ref.missingElementIds !== undefined ? { missingElementIds: [...ref.missingElementIds] } : {}),
    ...(ref.missingRecipeIds !== undefined ? { missingRecipeIds: [...ref.missingRecipeIds] } : {}),
    ...(ref.missingModelIds !== undefined ? { missingModelIds: [...ref.missingModelIds] } : {}),
    ...(ref.note !== undefined ? { note: ref.note } : {}),
  };
}

/** Builds a ProjectLexiconRef from an existing project ref (digest/source preserved). */
export function projectLexiconRefFromExisting(
  ref: ProjectLexiconRef,
  options: ToProjectLexiconRefOptions = {},
): ProjectLexiconRef {
  const usage = options.usage;
  const missingSource = options.missingSource ?? (usage ? "usage" : "metadata");
  const pick = (existing: readonly string[] | undefined, usageIds: readonly string[] | undefined): string[] => {
    if (missingSource === "usage") return [...(usageIds ?? [])];
    if (missingSource === "combined") return unionStrings(existing, usageIds);
    return [...(existing ?? [])];
  };
  const base = cloneProjectLexiconRef(ref);
  const notes: string[] = [];
  if (ref.note) notes.push(ref.note);
  if (options.note) notes.push(options.note);
  const note = notes.length > 0 ? notes.join("; ") : undefined;
  return {
    ...base,
    missingElementIds: pick(ref.missingElementIds, usage?.missingElementIds),
    missingRecipeIds: pick(ref.missingRecipeIds, usage?.missingRecipeIds),
    missingModelIds: pick(ref.missingModelIds, usage?.missingModelIds),
    ...(note !== undefined ? { note } : {}),
  };
}

/* -------------------------------------------------------------------------- */
/* Project dependency usage (R11)                                             */
/* -------------------------------------------------------------------------- */

export type LexiconDependencyKind = "element" | "recipe" | "model" | "model_version";

export interface LexiconDependency {
  readonly kind: LexiconDependencyKind;
  readonly id: string;
  readonly ownerKind: string;
  readonly ownerId: string;
  readonly ownerIndex: number;
  readonly field: string;
  readonly requiredVersion?: string | undefined;
}

export interface MissingLexiconDependency extends LexiconDependency {
  readonly availableVersion?: string | undefined;
}

export interface AffectedLexiconOwner {
  /** Stable owner identifier, e.g. `shot:shot-1`, `character:char-1`, `project`. */
  readonly id: string;
  readonly ownerKind: string;
  readonly ownerId: string;
  readonly missingElementIds: readonly string[];
  readonly missingRecipeIds: readonly string[];
  readonly missingModelIds: readonly string[];
  readonly missingModelVersions: Readonly<Record<string, { readonly required: string; readonly available?: string | undefined }>>;
  readonly fields: readonly string[];
}

export interface MissingModelVersion {
  readonly required: string;
  readonly available?: string | undefined;
}

export interface ProjectLexiconUsage {
  readonly requiredElementIds: readonly string[];
  readonly requiredRecipeIds: readonly string[];
  readonly requiredModelIds: readonly string[];
  readonly requiredModelVersions: Readonly<Record<string, string>>;
  readonly missingElementIds: readonly string[];
  readonly missingRecipeIds: readonly string[];
  readonly missingModelIds: readonly string[];
  readonly missingModelVersions: Readonly<Record<string, MissingModelVersion>>;
  /** Total number of missing project requirements (IDs + version mismatches). */
  readonly missingCount: number;
  readonly complete: boolean;
  readonly dependencies: readonly LexiconDependency[];
  readonly missing: readonly MissingLexiconDependency[];
  readonly affectedOwners: readonly AffectedLexiconOwner[];
  readonly affectedOwnerIds: readonly string[];
  /** Missing element ID -> affected owner IDs. */
  readonly missingElementOwners: Readonly<Record<string, readonly string[]>>;
  /** Missing recipe ID -> affected owner IDs. */
  readonly missingRecipeOwners: Readonly<Record<string, readonly string[]>>;
  /** Missing model ID -> affected owner IDs. */
  readonly missingModelOwners: Readonly<Record<string, readonly string[]>>;
  readonly notes: readonly string[];
}

export interface AvailableLexiconIds {
  readonly elementIds: readonly string[];
  readonly recipeIds?: readonly string[] | undefined;
  readonly modelIds?: readonly string[] | undefined;
  readonly modelProfileVersions?: Readonly<Record<string, string>> | undefined;
  /** Optional alias -> canonical ID maps (bundles and registries provide these). */
  readonly elementAliasMap?: Readonly<Record<string, string>> | undefined;
  readonly recipeAliasMap?: Readonly<Record<string, string>> | undefined;
  readonly recipes?: ReadonlyArray<Recipe> | undefined;
}

export type LexiconAvailabilityInput = LexiconBundleInput | LexiconRegistry | AvailableLexiconIds;

/**
 * Fallback usage when no bundle/registry/ID list is supplied: treats metadata's recorded
 * missing lists as the requirement gaps. Callers should pass a bundle for real dependency
 * traversal (characters, subject groups, scenes, recipes, bindings, models, generation records).
 */
function usageFromMetadata(metadata: LexiconMetadata): ProjectLexiconUsage {
  const missing = [
    ...metadata.missingElementIds.map((id) => ({ kind: "element" as const, id, ownerKind: "metadata", ownerId: "metadata", ownerIndex: 0, field: "missingElementIds" })),
    ...metadata.missingRecipeIds.map((id) => ({ kind: "recipe" as const, id, ownerKind: "metadata", ownerId: "metadata", ownerIndex: 0, field: "missingRecipeIds" })),
    ...metadata.missingModelIds.map((id) => ({ kind: "model" as const, id, ownerKind: "metadata", ownerId: "metadata", ownerIndex: 0, field: "missingModelIds" })),
  ];
  const missingCount =
    metadata.missingElementIds.length + metadata.missingRecipeIds.length + metadata.missingModelIds.length;
  return {
    requiredElementIds: [...metadata.missingElementIds],
    requiredRecipeIds: [...metadata.missingRecipeIds],
    requiredModelIds: [...metadata.missingModelIds],
    requiredModelVersions: {},
    missingElementIds: [...metadata.missingElementIds],
    missingRecipeIds: [...metadata.missingRecipeIds],
    missingModelIds: [...metadata.missingModelIds],
    missingModelVersions: {},
    missingCount,
    complete: missingCount === 0,
    dependencies: missing,
    missing,
    affectedOwners: [],
    affectedOwnerIds: [],
    missingElementOwners: {},
    missingRecipeOwners: {},
    missingModelOwners: {},
    notes: ["usage computed from lexicon metadata only; pass a lexicon bundle to traverse project dependencies"],
  };
}

function resolveUsageFor(
  project: Project,
  bundle: LexiconAvailabilityInput | undefined,
  metadata: LexiconMetadata,
  usage?: ProjectLexiconUsage,
): ProjectLexiconUsage {
  if (usage) return usage;
  if (bundle) return computeProjectLexiconUsage(project, bundle);
  return usageFromMetadata(metadata);
}

interface ResolvedAvailability {
  readonly elementIds: Set<string>;
  readonly recipeIds: Set<string>;
  readonly modelIds: Set<string>;
  readonly modelProfileVersions: Record<string, string>;
  readonly recipes: Map<string, Recipe>;
  readonly elementCanonical: Map<string, string>;
  readonly recipeCanonical: Map<string, string>;
}

function recipeElementIds(recipe: Recipe): string[] {
  const bindings = recipe.elements;
  if (Array.isArray(bindings)) return [...bindings];
  const ids: string[] = [];
  for (const value of Object.values(bindings) as Array<string | string[]>) {
    if (Array.isArray(value)) ids.push(...value);
    else ids.push(value);
  }
  return ids;
}

function isBundleInput(input: LexiconAvailabilityInput): input is LexiconBundleInput {
  return Array.isArray((input as LexiconBundleInput).elements) && Array.isArray((input as LexiconBundleInput).models);
}

function isRegistryInput(input: LexiconAvailabilityInput): input is LexiconRegistry {
  return typeof (input as LexiconRegistry).searchElements === "function" && typeof (input as LexiconRegistry).listRecipes === "function";
}

function resolveAvailability(input: LexiconAvailabilityInput): ResolvedAvailability {
  const elementIds = new Set<string>();
  const recipeIds = new Set<string>();
  const modelIds = new Set<string>();
  const modelProfileVersions: Record<string, string> = {};
  const recipes = new Map<string, Recipe>();
  const elementCanonical = new Map<string, string>();
  const recipeCanonical = new Map<string, string>();
  if (isBundleInput(input)) {
    for (const element of input.elements) {
      elementIds.add(element.id);
      elementCanonical.set(element.id, element.id);
      for (const alias of element.alias_ids ?? []) {
        elementIds.add(alias);
        elementCanonical.set(alias, element.id);
      }
    }
    for (const recipe of input.recipes) {
      recipeIds.add(recipe.id);
      recipeCanonical.set(recipe.id, recipe.id);
      recipes.set(recipe.id, recipe);
      for (const alias of recipe.alias_ids ?? []) {
        recipeIds.add(alias);
        recipeCanonical.set(alias, recipe.id);
      }
    }
    for (const model of input.models) {
      modelIds.add(model.id);
      modelProfileVersions[model.id] = resolveModelProfileVersion(model);
    }
    return { elementIds, recipeIds, modelIds, modelProfileVersions, recipes, elementCanonical, recipeCanonical };
  }
  if (isRegistryInput(input)) {
    for (const element of input.searchElements({ includeDeprecated: true })) {
      elementIds.add(element.id);
      elementCanonical.set(element.id, element.id);
      for (const alias of element.alias_ids ?? []) {
        elementIds.add(alias);
        elementCanonical.set(alias, element.id);
      }
    }
    for (const recipe of input.listRecipes()) {
      recipeIds.add(recipe.id);
      recipeCanonical.set(recipe.id, recipe.id);
      recipes.set(recipe.id, recipe);
      for (const alias of recipe.alias_ids ?? []) {
        recipeIds.add(alias);
        recipeCanonical.set(alias, recipe.id);
      }
    }
    for (const model of input.listModelProfiles()) {
      modelIds.add(model.id);
      modelProfileVersions[model.id] = resolveModelProfileVersion(model);
    }
    return { elementIds, recipeIds, modelIds, modelProfileVersions, recipes, elementCanonical, recipeCanonical };
  }
  for (const id of input.elementIds) {
    elementIds.add(id);
    elementCanonical.set(id, id);
  }
  for (const [alias, canonical] of Object.entries(input.elementAliasMap ?? {})) {
    elementIds.add(alias);
    elementCanonical.set(alias, canonical);
  }
  for (const id of input.recipeIds ?? []) {
    recipeIds.add(id);
    recipeCanonical.set(id, id);
  }
  for (const [alias, canonical] of Object.entries(input.recipeAliasMap ?? {})) {
    recipeIds.add(alias);
    recipeCanonical.set(alias, canonical);
  }
  for (const recipe of input.recipes ?? []) {
    recipes.set(recipe.id, recipe);
  }
  const modelIdsInput = input.modelIds ?? Object.keys(input.modelProfileVersions ?? {});
  for (const id of modelIdsInput) {
    modelIds.add(id);
  }
  Object.assign(modelProfileVersions, input.modelProfileVersions ?? {});
  return { elementIds, recipeIds, modelIds, modelProfileVersions, recipes, elementCanonical, recipeCanonical };
}

function ownerKey(ownerKind: string, ownerId: string): string {
  if (ownerKind === "project" && (ownerId === "project" || ownerId === "project:defaultSpecs" || ownerId === "project:styleBible")) {
    return ownerId === "project" ? "project" : ownerId;
  }
  return ownerId.startsWith(`${ownerKind}:`) ? ownerId : `${ownerKind}:${ownerId}`;
}

interface DependencyCollector {
  readonly dependencies: LexiconDependency[];
  readonly seen: Set<string>;
}

function createCollector(): DependencyCollector {
  return { dependencies: [], seen: new Set() };
}

function addDependency(
  collector: DependencyCollector,
  kind: LexiconDependencyKind,
  id: string,
  ownerKind: string,
  ownerId: string,
  ownerIndex: number,
  field: string,
  requiredVersion?: string,
): void {
  const trimmed = id.trim();
  if (!trimmed) return;
  const key = `${kind}|${trimmed}|${ownerKind}|${ownerId}|${field}|${requiredVersion ?? ""}`;
  if (collector.seen.has(key)) return;
  collector.seen.add(key);
  collector.dependencies.push({
    kind,
    id: trimmed,
    ownerKind,
    ownerId,
    ownerIndex,
    field,
    ...(requiredVersion !== undefined ? { requiredVersion } : {}),
  });
}

function addGroupDependencies(
  collector: DependencyCollector,
  ownerKind: string,
  ownerId: string,
  ownerIndex: number,
  groups: readonly ShotSubjectGroup[] | undefined,
  fieldPrefix: string,
): void {
  for (const group of groups ?? []) {
    if (group.anchorId) {
      addDependency(collector, "element", group.anchorId, ownerKind, ownerId, ownerIndex, `${fieldPrefix}[${group.id}].anchorId`);
    }
    const arrays: Array<[string, readonly string[] | undefined]> = [
      ["traitIds", group.traitIds],
      ["lookIds", group.lookIds],
      ["actionIds", group.actionIds],
      ["voiceIds", group.voiceIds],
    ];
    for (const [name, ids] of arrays) {
      for (const id of ids ?? []) {
        addDependency(collector, "element", id, ownerKind, ownerId, ownerIndex, `${fieldPrefix}[${group.id}].${name}`);
      }
    }
  }
}

interface SpecModelRefs {
  readonly primary?: string | undefined;
  readonly compatible: readonly string[];
  readonly retired: readonly string[];
}

function specModelRefs(specs: { readonly model_compatibility?: { readonly primary_routed_model: string; readonly compatible_models: readonly string[]; readonly retired_fallback_map?: Readonly<Record<string, string>> | undefined } | undefined } | undefined): SpecModelRefs {
  const compatibility = specs?.model_compatibility;
  if (!compatibility) return { compatible: [], retired: [] };
  const retired = Object.values(compatibility.retired_fallback_map ?? {});
  return {
    primary: compatibility.primary_routed_model,
    compatible: compatibility.compatible_models,
    retired,
  };
}

function addSpecModelDependencies(
  collector: DependencyCollector,
  ownerKind: string,
  ownerId: string,
  ownerIndex: number,
  specs: Parameters<typeof specModelRefs>[0],
  fieldPrefix: string,
  versionLookup: Readonly<Record<string, string>>,
): void {
  const refs = specModelRefs(specs);
  const push = (modelId: string | undefined, field: string): void => {
    if (!modelId) return;
    const version = versionLookup[modelId];
    addDependency(collector, "model", modelId, ownerKind, ownerId, ownerIndex, field, version);
  };
  push(refs.primary, `${fieldPrefix}.model_compatibility.primary_routed_model`);
  refs.compatible.forEach((modelId, index) => push(modelId, `${fieldPrefix}.model_compatibility.compatible_models[${index}]`));
  refs.retired.forEach((modelId, index) => push(modelId, `${fieldPrefix}.model_compatibility.retired_fallback_map[${index}]`));
}

function addRecipeDependencies(
  collector: DependencyCollector,
  recipeId: string,
  ownerKind: string,
  ownerId: string,
  ownerIndex: number,
  field: string,
  availability: ResolvedAvailability,
  versionLookup: Readonly<Record<string, string>>,
): void {
  addDependency(collector, "recipe", recipeId, ownerKind, ownerId, ownerIndex, field);
  const canonical = availability.recipeCanonical.get(recipeId) ?? recipeId;
  const recipe = availability.recipes.get(canonical);
  if (!recipe) return;
  for (const elementId of recipeElementIds(recipe)) {
    addDependency(collector, "element", elementId, ownerKind, ownerId, ownerIndex, `recipe:${recipeId}.elements`);
  }
  addSpecModelDependencies(
    collector,
    ownerKind,
    ownerId,
    ownerIndex,
    recipe.specs,
    `recipe:${recipeId}.specs`,
    versionLookup,
  );
}

function addTargetModelDependency(
  collector: DependencyCollector,
  modelId: string | undefined,
  ownerKind: string,
  ownerId: string,
  ownerIndex: number,
  field: string,
  versionLookup: Readonly<Record<string, string>>,
  explicitVersion?: string,
): void {
  if (!modelId) return;
  const version = explicitVersion ?? versionLookup[modelId];
  addDependency(collector, "model", modelId, ownerKind, ownerId, ownerIndex, field, version);
}

/**
 * Traverses the real project dependencies (characters, subject groups, scenes, recipes,
 * canvas bindings, style bible, generation requests and model versions) and reports which
 * requirements are absent from the currently available lexicon.
 */
export function computeProjectLexiconUsage(
  project: Project,
  available: LexiconAvailabilityInput,
): ProjectLexiconUsage {
  const availability = resolveAvailability(available);
  const versionRegistry = isRegistryInput(available) ? available :
    isBundleInput(available) ? createLexiconRegistry({ elements: [], specs: [], recipes: [], models: available.models }) : undefined;
  function matchesModelVersion(model: string, required: string, profileVersion: string | undefined): boolean {
    if (required === profileVersion) return true;
    return versionRegistry !== undefined && profileVersion !== undefined && isActiveTargetModel(model) &&
      resolveModelVersion(versionRegistry, model, required) === resolveModelVersion(versionRegistry, model, profileVersion);
  }
  const collector = createCollector();
  const notes: string[] = [];
  const originalVersions = project.lexiconRef?.modelProfileVersions ?? {};
  const versionLookup: Record<string, string> = { ...originalVersions };
  for (const record of project.generationRecords ?? []) {
    if (record.request.modelVersion && record.request.routedModel) {
      versionLookup[record.request.routedModel] = record.request.modelVersion;
    }
    if (record.request.modelVersion && record.request.targetModel) {
      versionLookup[record.request.targetModel] = record.request.modelVersion;
    }
  }

  project.characters.forEach((pack, ownerIndex) => {
    for (const elementId of pack.elements) {
      addDependency(collector, "element", elementId, "character", pack.id, ownerIndex, "elements");
    }
    addSpecModelDependencies(collector, "character", pack.id, ownerIndex, pack.specs, "specs", versionLookup);
  });
  project.scenes.forEach((scene, ownerIndex) => {
    for (const elementId of scene.elements) {
      addDependency(collector, "element", elementId, "scene", scene.id, ownerIndex, "elements");
    }
  });
  for (const elementId of project.styleBibleIds ?? []) {
    addDependency(collector, "element", elementId, "project", "project", 0, "styleBibleIds");
  }
  addSpecModelDependencies(collector, "project", "project", 0, project.defaultSpecs, "defaultSpecs", versionLookup);
  (project.canvasBindings?.assets ?? []).forEach((asset, ownerIndex) => {
    for (const elementId of asset.elementIds ?? []) {
      addDependency(collector, "element", elementId, "canvas", asset.id, ownerIndex, "elementIds");
    }
    if (asset.recipeId) {
      addRecipeDependencies(collector, asset.recipeId, "canvas", asset.id, ownerIndex, "recipeId", availability, versionLookup);
    }
  });
  project.shots.forEach((shot, ownerIndex) => {
    for (const elementId of shot.elements) {
      addDependency(collector, "element", elementId, "shot", shot.id, ownerIndex, "elements");
    }
    addGroupDependencies(collector, "shot", shot.id, ownerIndex, shot.subjectGroups, "subjectGroups");
    if (shot.recipeId) {
      addRecipeDependencies(collector, shot.recipeId, "shot", shot.id, ownerIndex, "recipeId", availability, versionLookup);
    }
    addTargetModelDependency(collector, shot.targetModel, "shot", shot.id, ownerIndex, "targetModel", versionLookup);
    addSpecModelDependencies(collector, "shot", shot.id, ownerIndex, shot.specs, "specs", versionLookup);
    (shot.retakes ?? []).forEach((retake) => {
      const retakeOwnerId = `${shot.id}:${retake.id}`;
      for (const elementId of retake.elements) {
        addDependency(collector, "element", elementId, "shot_retake", retakeOwnerId, ownerIndex, "elements");
      }
      addGroupDependencies(collector, "shot_retake", retakeOwnerId, ownerIndex, retake.subjectGroups, "subjectGroups");
      addTargetModelDependency(collector, retake.targetModel, "shot_retake", retakeOwnerId, ownerIndex, "targetModel", versionLookup);
      addSpecModelDependencies(collector, "shot_retake", retakeOwnerId, ownerIndex, retake.specs, "specs", versionLookup);
    });
  });
  (project.generationRecords ?? []).forEach((record, ownerIndex) => {
    const ownerId = record.id;
    for (const character of record.request.characters) {
      for (const elementId of character.elements) {
        addDependency(collector, "element", elementId, "generation", ownerId, ownerIndex, `request.characters[${character.id}].elements`);
      }
    }
    for (const scene of record.request.scenes) {
      for (const elementId of scene.elements) {
        addDependency(collector, "element", elementId, "generation", ownerId, ownerIndex, `request.scenes[${scene.id}].elements`);
      }
    }
    for (const elementId of record.request.styleBibleIds) {
      addDependency(collector, "element", elementId, "generation", ownerId, ownerIndex, "request.styleBibleIds");
    }
    addTargetModelDependency(
      collector,
      record.request.routedModel,
      "generation",
      ownerId,
      ownerIndex,
      "request.routedModel",
      versionLookup,
      record.request.modelVersion,
    );
    addTargetModelDependency(
      collector,
      record.request.targetModel,
      "generation",
      ownerId,
      ownerIndex,
      "request.targetModel",
      versionLookup,
      record.request.modelVersion,
    );
  });

  const missing: MissingLexiconDependency[] = [];
  const requiredElementIds: string[] = [];
  const requiredRecipeIds: string[] = [];
  const requiredModelIds: string[] = [];
  const requiredModelVersions: Record<string, string> = {};
  const missingElementIds: string[] = [];
  const missingRecipeIds: string[] = [];
  const missingModelIds: string[] = [];
  const missingModelVersions: Record<string, MissingModelVersion> = {};
  const missingElementOwners: Record<string, string[]> = {};
  const missingRecipeOwners: Record<string, string[]> = {};
  const missingModelOwners: Record<string, string[]> = {};
  const ownerMap = new Map<string, {
    id: string;
    ownerKind: string;
    ownerId: string;
    missingElementIds: string[];
    missingRecipeIds: string[];
    missingModelIds: string[];
    missingModelVersions: Record<string, { required: string; available?: string | undefined }>;
    fields: string[];
  }>();

  const pushUnique = (list: string[], value: string): void => {
    if (!list.includes(value)) list.push(value);
  };
  const markOwner = (dep: LexiconDependency, key: "element" | "recipe" | "model" | "model_version", value: string, extra?: MissingModelVersion): void => {
    const id = ownerKey(dep.ownerKind, dep.ownerId);
    let entry = ownerMap.get(id);
    if (!entry) {
      entry = {
        id,
        ownerKind: dep.ownerKind,
        ownerId: dep.ownerId,
        missingElementIds: [],
        missingRecipeIds: [],
        missingModelIds: [],
        missingModelVersions: {},
        fields: [],
      };
      ownerMap.set(id, entry);
    }
    if (key === "element") pushUnique(entry.missingElementIds, value);
    else if (key === "recipe") pushUnique(entry.missingRecipeIds, value);
    else if (key === "model") pushUnique(entry.missingModelIds, value);
    else if (extra) entry.missingModelVersions[value] = extra;
    pushUnique(entry.fields, dep.field);
  };
  const markMissingOwner = (bucket: Record<string, string[]>, id: string, owner: string): void => {
    const list = bucket[id] ?? (bucket[id] = []);
    pushUnique(list, owner);
  };

  for (const dep of collector.dependencies) {
    const owner = ownerKey(dep.ownerKind, dep.ownerId);
    if (dep.kind === "element") {
      pushUnique(requiredElementIds, dep.id);
      if (!availability.elementIds.has(dep.id)) {
        pushUnique(missingElementIds, dep.id);
        markMissingOwner(missingElementOwners, dep.id, owner);
        markOwner(dep, "element", dep.id);
        missing.push(dep);
      }
      continue;
    }
    if (dep.kind === "recipe") {
      pushUnique(requiredRecipeIds, dep.id);
      if (!availability.recipeIds.has(dep.id)) {
        pushUnique(missingRecipeIds, dep.id);
        markMissingOwner(missingRecipeOwners, dep.id, owner);
        markOwner(dep, "recipe", dep.id);
        missing.push(dep);
      }
      continue;
    }
    if (dep.kind === "model") {
      pushUnique(requiredModelIds, dep.id);
      if (dep.requiredVersion !== undefined) requiredModelVersions[dep.id] = dep.requiredVersion;
      if (!availability.modelIds.has(dep.id)) {
        pushUnique(missingModelIds, dep.id);
        markMissingOwner(missingModelOwners, dep.id, owner);
        markOwner(dep, "model", dep.id);
        missing.push(dep);
        continue;
      }
      if (dep.requiredVersion !== undefined) {
        const availableVersion = availability.modelProfileVersions[dep.id];
        if (!matchesModelVersion(dep.id, dep.requiredVersion, availableVersion)) {
          const info: MissingModelVersion = { required: dep.requiredVersion, available: availableVersion };
          missingModelVersions[dep.id] = info;
          markOwner(dep, "model_version", dep.id, info);
          missing.push({ ...dep, ...(availableVersion !== undefined ? { availableVersion } : {}) });
        }
      }
      continue;
    }
    if (dep.kind === "model_version") {
      pushUnique(requiredModelIds, dep.id);
      if (dep.requiredVersion !== undefined) {
        requiredModelVersions[dep.id] = dep.requiredVersion;
        const availableVersion = availability.modelProfileVersions[dep.id];
        if (!availability.modelIds.has(dep.id)) {
          pushUnique(missingModelIds, dep.id);
          markMissingOwner(missingModelOwners, dep.id, owner);
          markOwner(dep, "model", dep.id);
          missing.push(dep);
        } else if (!matchesModelVersion(dep.id, dep.requiredVersion, availableVersion)) {
          const info: MissingModelVersion = { required: dep.requiredVersion, available: availableVersion };
          missingModelVersions[dep.id] = info;
          markOwner(dep, "model_version", dep.id, info);
          missing.push({ ...dep, ...(availableVersion !== undefined ? { availableVersion } : {}) });
        }
      }
    }
  }

  const missingCount =
    missingElementIds.length + missingRecipeIds.length + missingModelIds.length + Object.keys(missingModelVersions).length;
  if (project.lexiconRef) {
    const recorded =
      (project.lexiconRef.missingElementIds?.length ?? 0) +
      (project.lexiconRef.missingRecipeIds?.length ?? 0) +
      (project.lexiconRef.missingModelIds?.length ?? 0);
    if (recorded > 0) {
      notes.push(`project original lexiconRef recorded ${recorded} missing reference(s)`);
    }
  }
  if (missingCount > 0) {
    notes.push(
      `project requires ${missingCount} reference(s) absent from the currently available lexicon (${availability.elementIds.size} element IDs available)`,
    );
  }
  const affectedOwners = Array.from(ownerMap.values()).sort((a, b) => a.id.localeCompare(b.id));
  return {
    requiredElementIds,
    requiredRecipeIds,
    requiredModelIds,
    requiredModelVersions,
    missingElementIds,
    missingRecipeIds,
    missingModelIds,
    missingModelVersions,
    missingCount,
    complete: missingCount === 0,
    dependencies: collector.dependencies,
    missing,
    affectedOwners,
    affectedOwnerIds: affectedOwners.map((owner) => owner.id),
    missingElementOwners,
    missingRecipeOwners,
    missingModelOwners,
    notes,
  };
}

/* -------------------------------------------------------------------------- */
/* Provenance, upgrade and compile source (R11)                               */
/* -------------------------------------------------------------------------- */

export interface ProjectLexiconProvenance {
  /** Original project requirement lexicon (`Project.lexiconRef`), null when not yet recorded. */
  readonly original: ProjectLexiconRef | null;
  /** Snapshot of the lexicon currently available in this environment. */
  readonly available: ProjectLexiconRef;
  /** Lexicon actually used by the latest compilation, when recorded. */
  readonly compiled: ProjectLexiconRef | null;
  readonly usage: ProjectLexiconUsage;
  /** True when the available lexicon differs from the project original requirement. */
  readonly upgradePending: boolean;
  readonly upgradeReason?: string | undefined;
  /** Missing references for current project dependencies against the available lexicon. */
  readonly missingCount: number;
  readonly complete: boolean;
  /** Count recorded inside the project original `lexiconRef` when it was captured. */
  readonly originalRecordedMissingCount: number;
  readonly notes: readonly string[];
}

export interface BuildProjectLexiconProvenanceOptions {
  readonly bundle?: LexiconAvailabilityInput | undefined;
  readonly compiledMetadata?: LexiconMetadata | null | undefined;
  readonly usage?: ProjectLexiconUsage | undefined;
}

function refsDiffer(a: ProjectLexiconRef, b: ProjectLexiconRef): boolean {
  return (
    a.source !== b.source ||
    a.version !== b.version ||
    a.digest !== b.digest ||
    a.elementsCount !== b.elementsCount ||
    a.specsCount !== b.specsCount ||
    a.recipesCount !== b.recipesCount ||
    a.modelsCount !== b.modelsCount
  );
}

function recordedMissingCount(ref: ProjectLexiconRef | null): number {
  if (!ref) return 0;
  return (ref.missingElementIds?.length ?? 0) + (ref.missingRecipeIds?.length ?? 0) + (ref.missingModelIds?.length ?? 0);
}

export function buildProjectLexiconProvenance(
  project: Project,
  availableMetadata: LexiconMetadata,
  options: BuildProjectLexiconProvenanceOptions = {},
): ProjectLexiconProvenance {
  const usage = resolveUsageFor(project, options.bundle, availableMetadata, options.usage);
  const original = project.lexiconRef ? cloneProjectLexiconRef(project.lexiconRef) : null;
  const available = toProjectLexiconRef(availableMetadata, { missingSource: "metadata" });
  const compiled = project.compiledLexiconRef ? cloneProjectLexiconRef(project.compiledLexiconRef) : null;
  const upgradePending = original !== null && refsDiffer(original, available);
  let upgradeReason: string | undefined;
  if (upgradePending && original) {
    const differences: string[] = [];
    if (original.source !== available.source) differences.push(`source ${original.source} -> ${available.source}`);
    if (original.version !== available.version) differences.push(`version ${original.version} -> ${available.version}`);
    if (original.digest !== available.digest) differences.push("digest changed");
    if (
      original.elementsCount !== available.elementsCount ||
      original.specsCount !== available.specsCount ||
      original.recipesCount !== available.recipesCount ||
      original.modelsCount !== available.modelsCount
    ) {
      differences.push(
        `counts ${original.elementsCount}/${original.specsCount}/${original.recipesCount}/${original.modelsCount} -> ${available.elementsCount}/${available.specsCount}/${available.recipesCount}/${available.modelsCount}`,
      );
    }
    upgradeReason = `available lexicon differs from project original (${differences.join(", ")})`;
  }
  const notes = [...usage.notes];
  if (upgradePending) notes.push("available lexicon differs from project original; confirm explicitly to update original");
  if (usage.missingCount > 0 && original && recordedMissingCount(original) === 0) {
    notes.push("original lexiconRef did not record the currently missing project references");
  }
  return {
    original,
    available,
    compiled,
    usage,
    upgradePending,
    ...(upgradeReason !== undefined ? { upgradeReason } : {}),
    missingCount: usage.missingCount,
    complete: usage.complete,
    originalRecordedMissingCount: recordedMissingCount(original),
    notes,
  };
}

export interface ApplyProjectLexiconProvenanceOptions {
  readonly bundle?: LexiconAvailabilityInput | undefined;
  readonly compiledMetadata?: LexiconMetadata | null | undefined;
  /** Explicit user confirmation required to replace the original requirement lexicon. */
  readonly confirmUpgrade?: boolean | undefined;
  readonly usage?: ProjectLexiconUsage | undefined;
  readonly note?: string | undefined;
}

/**
 * Applies R11 provenance on save: preserves the project original `lexiconRef` by default,
 * records `availableLexiconRef`, and records `compiledLexiconRef` when supplied.
 * Only `confirmUpgrade: true` (explicit user confirmation) replaces the original requirement.
 */
export function applyProjectLexiconProvenance(
  project: Project,
  availableMetadata: LexiconMetadata,
  options: ApplyProjectLexiconProvenanceOptions = {},
): Project {
  const usage = resolveUsageFor(project, options.bundle, availableMetadata, options.usage);
  const availableRef = toProjectLexiconRef(availableMetadata, { missingSource: "metadata" });
  const originalRef =
    project.lexiconRef && !options.confirmUpgrade
      ? cloneProjectLexiconRef(project.lexiconRef)
      : toProjectLexiconRef(availableMetadata, {
          usage,
          missingSource: "usage",
          ...(options.note !== undefined
            ? { note: options.note }
            : options.confirmUpgrade && project.lexiconRef
              ? { note: "original requirement upgraded by explicit user confirmation" }
              : {}),
        });
  const compiledRef = options.compiledMetadata
    ? toProjectLexiconRef(options.compiledMetadata, { usage, missingSource: "usage" })
    : project.compiledLexiconRef
  return {
    ...project,
    lexiconRef: originalRef,
    availableLexiconRef: availableRef,
    ...(compiledRef !== undefined ? { compiledLexiconRef: cloneProjectLexiconRef(compiledRef) } : {}),
  };
}

export interface ResolveProjectLexiconRefForSaveOptions {
  readonly bundle?: LexiconAvailabilityInput | undefined;
  readonly usage?: ProjectLexiconUsage | undefined;
  readonly confirmUpgrade?: boolean | undefined;
}

/**
 * Resolves the `Project.lexiconRef` to persist: existing original is preserved unless
 * explicit upgrade confirmation is given; projects without provenance record the current
 * available lexicon plus real project missing IDs.
 */
export function resolveProjectLexiconRefForSave(
  project: Project,
  availableMetadata: LexiconMetadata,
  options: ResolveProjectLexiconRefForSaveOptions = {},
): ProjectLexiconRef {
  if (project.lexiconRef && !options.confirmUpgrade) {
    return cloneProjectLexiconRef(project.lexiconRef);
  }
  const usage = resolveUsageFor(project, options.bundle, availableMetadata, options.usage);
  return toProjectLexiconRef(availableMetadata, {
    usage,
    missingSource: "usage",
    ...(options.confirmUpgrade && project.lexiconRef
      ? { note: "original requirement upgraded by explicit user confirmation" }
      : {}),
  });
}

/** Explicitly confirms upgrading the project original requirement to the available lexicon. */
export function upgradeProjectLexiconRef(
  project: Project,
  availableMetadata: LexiconMetadata,
  options: ResolveProjectLexiconRefForSaveOptions & { readonly note?: string | undefined } = {},
): Project {
  return applyProjectLexiconProvenance(project, availableMetadata, {
    ...(options.bundle !== undefined ? { bundle: options.bundle } : {}),
    ...(options.usage !== undefined ? { usage: options.usage } : {}),
    ...(options.note !== undefined ? { note: options.note } : {}),
    confirmUpgrade: true,
  });
}

export interface ResolveCompiledLexiconRefOptions {
  readonly compiledMetadata?: LexiconMetadata | null | undefined;
  readonly availableMetadata?: LexiconMetadata | null | undefined;
  readonly bundle?: LexiconAvailabilityInput | undefined;
  readonly usage?: ProjectLexiconUsage | undefined;
}

/**
 * Resolves the actual compile-source lexicon reference for direct export and generation
 * record capture. Uses compiled metadata when available, otherwise the stored compiled ref,
 * available ref, or original ref. Missing IDs reflect real project dependencies when a
 * bundle/usage is supplied.
 */
export function resolveCompiledLexiconRef(
  project: Project,
  options: ResolveCompiledLexiconRefOptions = {},
): ProjectLexiconRef {
  const metadata = options.compiledMetadata ?? options.availableMetadata ?? null;
  if (metadata) {
    const usage = resolveUsageFor(project, options.bundle, metadata, options.usage);
    const notes: string[] = [];
    if (metadata.note) notes.push(metadata.note);
    if (usage.missingCount > 0) notes.push(`missing references: ${usage.missingCount}`);
    return toProjectLexiconRef(metadata, {
      usage,
      missingSource: "usage",
      ...(notes.length > 0 ? { note: notes.join("; ") } : {}),
    });
  }
  const stored = project.compiledLexiconRef ?? project.availableLexiconRef ?? project.lexiconRef;
  if (!stored) {
    throw new Error("No lexicon source is available to resolve the compiled lexicon reference.");
  }
  const usage = options.usage ?? (options.bundle ? computeProjectLexiconUsage(project, options.bundle) : undefined);
  return projectLexiconRefFromExisting(stored, usage ? { usage, missingSource: "usage" } : {});
}

export interface ApplyCompiledLexiconRefOptions {
  readonly bundle?: LexiconAvailabilityInput | undefined;
  readonly availableMetadata?: LexiconMetadata | null | undefined;
  readonly usage?: ProjectLexiconUsage | undefined;
}

/** Records the lexicon actually used by the latest compilation without touching the original. */
export function applyCompiledLexiconRef(
  project: Project,
  compiledMetadata: LexiconMetadata,
  options: ApplyCompiledLexiconRefOptions = {},
): Project {
  const compiledLexiconRef = resolveCompiledLexiconRef(project, {
    compiledMetadata,
    ...(options.bundle !== undefined ? { bundle: options.bundle } : {}),
    ...(options.availableMetadata !== undefined ? { availableMetadata: options.availableMetadata } : {}),
    ...(options.usage !== undefined ? { usage: options.usage } : {}),
  });
  return {
    ...project,
    ...(options.availableMetadata && !project.availableLexiconRef
      ? { availableLexiconRef: toProjectLexiconRef(options.availableMetadata, { missingSource: "metadata" }) }
      : {}),
    compiledLexiconRef,
  };
}

/** Counts missing entries recorded in a lexicon metadata snapshot (starter completeness gaps). */
export function countLexiconMetadataMissing(metadata: LexiconMetadata): number {
  return metadata.missingElementIds.length + metadata.missingRecipeIds.length + metadata.missingModelIds.length;
}
