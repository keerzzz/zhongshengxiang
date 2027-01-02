import {
  type CanvasEdgeRecord,
  type SharedCanvasAsset,
} from "@zsx/canvas";
import {
  buildShotCompileInput,
  type BuiltShotCompileInput,
  isLegacyPlaceholderImageUri,
  isUsableImageUri,
  type SubjectGroupInput,
} from "@zsx/compiler";
import { createLexiconRegistry, type LexiconRegistry } from "@zsx/lexicon";
import type {
  CanonicalReference,
  CharacterPack,
  ElementId,
  InputMode,
  Project,
  SceneSpec,
  Shot,
} from "@zsx/spec";

export { isLegacyPlaceholderImageUri, isUsableImageUri };

export interface LinkedAssetSummary {
  readonly edgeId: string;
  readonly assetId: string;
  readonly kind: SharedCanvasAsset["kind"] | "shot";
  readonly label: string;
  readonly portType: CanvasEdgeRecord["portType"];
  readonly addedElementCount: number;
  readonly referenceRole?: CanonicalReference["role"] | undefined;
  readonly recipeId?: string | undefined;
  readonly imageUri?: string | undefined;
  readonly needsRebind?: boolean | undefined;
}

export interface ResolveShotCompileBindingsOptions {
  readonly project?: Project;
  readonly built?: BuiltShotCompileInput;
  readonly shots?: readonly Shot[] | undefined;
  readonly characters?: readonly CharacterPack[] | undefined;
  readonly scenes?: readonly SceneSpec[] | undefined;
  readonly styleBibleIds?: readonly ElementId[] | undefined;
  readonly defaultSpecs?: Project["defaultSpecs"] | undefined;
  readonly registry?: LexiconRegistry | undefined;
  readonly canvasAuthoritative?: boolean | undefined;
  readonly locale?: "zh-CN" | "en-US" | undefined;
}

export interface ResolvedShotCompileBindings {
  readonly mergedElementIds: ElementId[];
  readonly subjectGroups: SubjectGroupInput[];
  readonly inheritedElementIds: string[];
  readonly mergedRecipeIds: string[];
  readonly references: CanonicalReference[];
  readonly hasReferenceAssets: boolean;
  readonly linkedAssets: LinkedAssetSummary[];
  readonly firstFrameShotHint?: string | undefined;
  readonly continuitySourceShotIds: string[];
  readonly firstFrameThumbnailUri?: string | undefined;
  readonly lastFrameThumbnailUri?: string | undefined;
  readonly firstFrameIsSchematic?: boolean | undefined;
  readonly effectiveInputMode: InputMode;
}

export function isRenderableThumbnailUri(uri: string | undefined): uri is string {
  if (!isUsableImageUri(uri)) {
    return false;
  }
  const trimmed = uri.trim();
  return (
    trimmed.startsWith("data:image/") ||
    trimmed.startsWith("blob:")
  );
}

function mapPortToReferenceRole(portType: CanvasEdgeRecord["portType"]): CanonicalReference["role"] {
  if (portType === "first_frame") {
    return "first_frame";
  }
  if (portType === "last_frame") {
    return "last_frame";
  }
  return "reference_image";
}

function resolveShotDisplayLabel(shot: Shot): string {
  if (!shot.name) {
    return shot.id;
  }
  if (typeof shot.name === "string") {
    return shot.name;
  }
  return shot.name.zh || shot.name.en || shot.id;
}

function resolveCharacterLabel(char: CharacterPack, locale: "zh-CN" | "en-US"): string {
  return locale === "en-US" ? char.name.en || char.name.zh : char.name.zh || char.name.en;
}

/**
 * Resolves all incoming storyboard canvas edges targeting `shot.id` (including
 * `shot -> shot` continuity edges), bound `CharacterPack`s (`elements`, `defaultVoiceId`,
 * and real image `refs`), `project.styleBibleIds`, and active port availability
 * into concrete `@zsx/compiler` inputs — matching `compileProjectSequence` rules exactly.
 */
export type ResolvableCanvasAsset = SharedCanvasAsset & {
  readonly characterPackId?: string | undefined;
  readonly sceneSpecId?: string | undefined;
};

export function resolveShotCompileBindings(
  shot: Shot,
  sharedAssets: readonly ResolvableCanvasAsset[],
  edges: readonly CanvasEdgeRecord[],
  options?: ResolveShotCompileBindingsOptions,
): ResolvedShotCompileBindings {
  const locale = options?.locale ?? "zh-CN";
  const project: Project = options?.project ?? {
    id: shot.id, name: shot.id, version: "0.1.0",
    timeline: { clips: [] },
    shots: [...(options?.shots ?? [shot])],
    characters: [...(options?.characters ?? [])], scenes: [...(options?.scenes ?? [])],
    styleBibleIds: options?.styleBibleIds && [...options.styleBibleIds],
    defaultSpecs: options?.defaultSpecs,
  };
  const built = options?.built ?? buildShotCompileInput(project, shot, options?.registry ??
    createLexiconRegistry({ elements: [], specs: [], recipes: [], models: [] }), {
    sharedCanvasAssets: sharedAssets.map(a => ({ ...a, elementIds: a.elementIds && [...a.elementIds] })),
    canvasEdges: edges, language: locale === "en-US" ? "en" : "zh",
  });
  // Edge labels and thumbnails are view state. The compiler owns the effective bindings.
  const { references, elementIds, controlPack } = built;
  const inherited = new Set(elementIds.filter(id => !shot.elements.includes(id)));
  const uncounted = new Set(inherited);
  const linkedAssets: LinkedAssetSummary[] = [];
  for (const edge of edges) {
    if (edge.target !== shot.id) continue;
    const asset = sharedAssets.find(a => a.id === edge.source);
    const character = !asset || asset.kind === "asset"
      ? project.characters.find(c => c.id === (asset?.characterPackId ?? edge.source)) : undefined;
    const scene = !asset || asset.kind === "asset"
      ? project.scenes.find(sc => sc.id === (asset?.sceneSpecId ?? edge.source)) : undefined;
    const source = !asset && !character && !scene ? project.shots.find(s => s.id === edge.source) : undefined;
    if (!asset && !character && !scene && !source) continue;
    const label = character ? resolveCharacterLabel(character, locale)
      : scene ? typeof scene.name === "string" ? scene.name : scene.name[locale === "en-US" ? "en" : "zh"]
      : source ? resolveShotDisplayLabel(source) : asset?.label ?? edge.source;
    const ids = character ? [...character.elements, ...(character.defaultVoiceId ? [character.defaultVoiceId] : [])]
      : scene?.elements ?? asset?.elementIds ?? [];
    const role = mapPortToReferenceRole(edge.portType);
    const binding = asset?.kind === "image" || source ? references.find(ref => ref.role === role &&
      (source ? ref.label === "continuity:" + source.id : ref.uri === asset?.imageUri?.trim())) : undefined;
    linkedAssets.push({
      assetId: edge.source, edgeId: edge.id, label, portType: edge.portType,
      kind: source ? "shot" : asset?.kind ?? "asset",
      addedElementCount: ids.filter(id => uncounted.delete(id)).length,
      ...(binding ? { referenceRole: role, imageUri: binding.uri } : {}),
      ...(asset?.recipeId ? { recipeId: asset.recipeId } : {}),
      ...(asset?.kind === "image" && !isUsableImageUri(asset.imageUri) ? { needsRebind: true } : {}),
    });
  }
  const thumb = (role: CanonicalReference["role"]) =>
    references.find(r => r.role === role && isRenderableThumbnailUri(r.uri))?.uri;
  // Show the bound reference as a preview, never as a substitute for a required frame.
  const linkedReference = linkedAssets.find(asset => asset.kind === "image" &&
    asset.referenceRole === "reference_image" && isRenderableThumbnailUri(asset.imageUri));
  const first = thumb("first_frame") ??
    (built.inputMode === "r2v" || built.inputMode === "i2i" ? thumb("reference_image")
      : built.inputMode === "t2v" || built.inputMode === "t2i" ? linkedReference?.imageUri : undefined);
  const firstFrameThumbnailUri = first ??
    (isRenderableThumbnailUri(controlPack?.firstFrameUri) ? controlPack.firstFrameUri : undefined);
  const lastFrameThumbnailUri = thumb("last_frame") ??
    (isRenderableThumbnailUri(controlPack?.lastFrameUri) ? controlPack.lastFrameUri : undefined);
  return {
    mergedElementIds: elementIds, inheritedElementIds: [...inherited],
    subjectGroups: built.effectiveSubjectGroups, mergedRecipeIds: built.compileInput.recipeIds ?? [],
    references, hasReferenceAssets: references.length > 0, linkedAssets,
    firstFrameShotHint: built.compileInput.firstFrameShotHint,
    continuitySourceShotIds: built.continuityDependencies,
    firstFrameThumbnailUri, lastFrameThumbnailUri,
    ...(!first && firstFrameThumbnailUri ? { firstFrameIsSchematic: true } : {}),
    effectiveInputMode: built.inputMode,
  };
}
