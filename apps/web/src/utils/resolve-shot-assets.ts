import {
  resolveShotPortAvailability,
  type CanvasEdgeRecord,
  type SharedCanvasAsset,
} from "@zsx/canvas";
import {
  buildSubjectGroupFromCharacterPack,
  expandRecipes,
  isLegacyPlaceholderImageUri,
  isUsableImageUri,
  resolveShotContinuityFrameUri,
  type SubjectGroupInput,
} from "@zsx/compiler";
import type { LexiconRegistry } from "@zsx/lexicon";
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
    trimmed.startsWith("http://") ||
    trimmed.startsWith("https://") ||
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

function hasBuiltinShotReferenceAssets(shot: Shot, effectiveInputMode: InputMode): boolean {
  if (effectiveInputMode === "t2v" || effectiveInputMode === "t2i") {
    return false;
  }
  if (
    effectiveInputMode === "i2v" ||
    effectiveInputMode === "flf2v" ||
    effectiveInputMode === "r2v" ||
    effectiveInputMode === "i2i"
  ) {
    return true;
  }
  return shot.keyframes.some((kf) => isUsableImageUri(kf.imageUri));
}

function isElementAllowedForPort(
  elId: string,
  portType: CanvasEdgeRecord["portType"],
): boolean {
  if (portType === "subject") return elId.startsWith("D1.");
  if (portType === "world") return elId.startsWith("D2.");
  if (portType === "style") return elId.startsWith("D3.");
  if (portType === "sound") return elId.startsWith("SND.");
  return true;
}

function deriveFirstFrameShotHint(
  sourceShot: Shot,
  registry?: LexiconRegistry,
): string | undefined {
  let candidateIds: readonly string[] = sourceShot.elements;
  if (registry && sourceShot.recipeId) {
    const expanded = expandRecipes(
      {
        elementIds: [...sourceShot.elements],
        recipeIds: [sourceShot.recipeId],
        specs: {
          ...sourceShot.specs,
          id: sourceShot.specs.id ?? `SPC.SHOT.${sourceShot.id.replace(/[^A-Za-z0-9_]/g, "_") || "SRC"}`,
          layer: "spec",
          prompt_injection_allowed: false,
        },
        targetModel: sourceShot.targetModel ?? "kling",
      },
      registry,
    );
    candidateIds = expanded.elements.map((e) => e.id);
  }
  const shotSizeId = candidateIds.find((id) => id.startsWith("D3.SHOT."));
  if (!shotSizeId) {
    return undefined;
  }
  const el = registry?.getElement(shotSizeId);
  if (!el) {
    return shotSizeId;
  }
  return `${el.id} ${el.name.zh} ${el.name.en}`;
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
  const assetById = new Map<string, ResolvableCanvasAsset>();
  for (const asset of sharedAssets) {
    assetById.set(asset.id, asset);
  }
  const shotById = new Map<string, Shot>();
  for (const candidate of options?.shots ?? []) {
    shotById.set(candidate.id, candidate);
  }
  const characterById = new Map<string, CharacterPack>();
  for (const char of options?.characters ?? []) {
    characterById.set(char.id, char);
  }
  const sceneById = new Map<string, SceneSpec>();
  for (const scene of options?.scenes ?? []) {
    sceneById.set(scene.id, scene);
  }

  const incomingEdges = edges.filter((edge) => edge.target === shot.id);
  const preRecipeIds: string[] = shot.recipeId ? [shot.recipeId] : [];
  for (const edge of incomingEdges) {
    const asset = assetById.get(edge.source);
    if (asset?.kind === "recipe" && asset.recipeId && !preRecipeIds.includes(asset.recipeId)) {
      preRecipeIds.push(asset.recipeId);
    }
  }
  const baseInputMode: InputMode =
    shot.specs.input_mode ?? options?.defaultSpecs?.input_mode ?? "t2v";
  let inputMode: InputMode = baseInputMode;
  if (options?.registry && preRecipeIds.length > 0) {
    const expanded = expandRecipes(
      {
        elementIds: [],
        recipeIds: preRecipeIds,
        specs: {
          ...options?.defaultSpecs,
          ...shot.specs,
          id:
            shot.specs.id ??
            `SPC.SHOT.${shot.id.replace(/[^A-Za-z0-9_]/g, "_") || "PRE"}`,
          layer: "spec",
          prompt_injection_allowed: false,
          input_mode: baseInputMode,
        },
        targetModel: shot.targetModel ?? "kling",
      },
      options.registry,
    );
    inputMode = (expanded.specs.input_mode ?? baseInputMode) as InputMode;
  }
  const effectiveShotForPorts: Shot =
    inputMode !== shot.specs.input_mode
      ? { ...shot, specs: { ...shot.specs, input_mode: inputMode } }
      : shot;
  const portAvailability = resolveShotPortAvailability(
    effectiveShotForPorts,
    options?.defaultSpecs,
  );
  const mergedElementIds: ElementId[] = [];
  const subjectGroups: SubjectGroupInput[] = [];
  const elementSet = new Set<string>();
  const inheritedElementIds: string[] = [];

  const pushElement = (elId: string, inherited: boolean) => {
    if (!elementSet.has(elId)) {
      elementSet.add(elId);
      mergedElementIds.push(elId as ElementId);
      if (inherited) {
        inheritedElementIds.push(elId);
      }
      return true;
    }
    return false;
  };

  const references: CanonicalReference[] = [];
  const pushReferenceUnique = (ref: CanonicalReference) => {
    if (!references.some((existing) => existing.role === ref.role && existing.uri === ref.uri)) {
      references.push(ref);
    }
  };

  const appliedCharacterIds = new Set<string>();
  const applyCharacterPack = (charPack: CharacterPack): number => {
    if (appliedCharacterIds.has(charPack.id)) {
      return 0;
    }
    appliedCharacterIds.add(charPack.id);
    let added = 0;
    for (const elId of charPack.elements) {
      if (pushElement(elId, true)) {
        added += 1;
      }
    }
    if (charPack.defaultVoiceId && pushElement(charPack.defaultVoiceId, true)) {
      added += 1;
    }
    const group = buildSubjectGroupFromCharacterPack(charPack);
    if (group) {
      subjectGroups.push(group);
    }
    if (inputMode !== "t2i") {
      const charLabel = resolveCharacterLabel(charPack, locale);
      for (const ref of charPack.refs) {
        if (ref.kind === "image" && isUsableImageUri(ref.uri)) {
          pushReferenceUnique({
            role: "reference_image",
            uri: ref.uri.trim(),
            label: charLabel,
            keep: charLabel,
          });
        }
      }
    }
    return added;
  };

  // Match compileProjectSequence ordering: styleBible -> shot.characterPackIds -> shot.elements -> canvas edges
  for (const styleId of options?.styleBibleIds ?? []) {
    pushElement(styleId, true);
  }
  for (const charId of shot.characterPackIds ?? []) {
    const charPack = characterById.get(charId);
    if (charPack) {
      applyCharacterPack(charPack);
    }
  }
  if (shot.sceneSpecId) {
    const sceneSpec = sceneById.get(shot.sceneSpecId);
    if (sceneSpec) {
      for (const elId of sceneSpec.elements) {
        pushElement(elId, true);
      }
    }
  }
  for (const elId of shot.elements) {
    pushElement(elId, false);
  }

  const mergedRecipeIds: string[] = shot.recipeId ? [shot.recipeId] : [];
  const recipeSet = new Set<string>(mergedRecipeIds);

  const linkedAssets: LinkedAssetSummary[] = [];
  const continuitySourceShotIds: string[] = [];
  let firstFrameShotHint: string | undefined;
  let boundFirstFrameThumb: string | undefined;
  let boundLastFrameThumb: string | undefined;
  let boundRefImageThumb: string | undefined;

  for (const edge of incomingEdges) {
    const asset = assetById.get(edge.source);
    if (asset) {
      let addedElementCount = 0;
      let referenceRole: CanonicalReference["role"] | undefined;
      let linkedRecipeId: string | undefined;
      let resolvedImageUri: string | undefined;
      let needsRebind = false;

      const linkedChar =
        asset.kind === "asset"
          ? characterById.get(asset.characterPackId ?? asset.id)
          : undefined;
      const linkedScene =
        asset.kind === "asset"
          ? sceneById.get(asset.sceneSpecId ?? asset.id)
          : undefined;

      if (linkedChar) {
        addedElementCount += applyCharacterPack(linkedChar);
      }
      if (linkedScene) {
        for (const elId of linkedScene.elements) {
          if (pushElement(elId, true)) {
            addedElementCount += 1;
          }
        }
        if (linkedScene.refs && portAvailability.ref_image) {
          for (const ref of linkedScene.refs) {
            if (ref.kind === "image" && isUsableImageUri(ref.uri)) {
              pushReferenceUnique({
                role: "reference_image",
                uri: ref.uri.trim(),
                label: asset.label,
              });
            }
          }
        }
      }
      // Authoritative live-binding rule: only use node's static `asset.elementIds` snapshot
      // when the node is NOT bound to a live CharacterPack or SceneSpec.
      if (!linkedChar && !linkedScene && (asset.kind === "asset" || asset.kind === "prompt") && asset.elementIds) {
        for (const elId of asset.elementIds) {
          if (!isElementAllowedForPort(elId, edge.portType)) {
            continue;
          }
          if (pushElement(elId, true)) {
            addedElementCount += 1;
          }
        }
      }

      if (asset.kind === "recipe" && asset.recipeId) {
        linkedRecipeId = asset.recipeId;
        if (!recipeSet.has(asset.recipeId)) {
          recipeSet.add(asset.recipeId);
          mergedRecipeIds.push(asset.recipeId);
        }
      }

      if (
        asset.kind === "image" &&
        ((edge.portType === "ref_image" && inputMode !== "t2i") ||
          portAvailability[edge.portType])
      ) {
        const rawUri: string | undefined = asset.imageUri?.trim() || undefined;
        if (isUsableImageUri(rawUri)) {
          const uri = rawUri;
          resolvedImageUri = uri;
          referenceRole = mapPortToReferenceRole(edge.portType);
          pushReferenceUnique(
            referenceRole === "reference_image"
              ? {
                  role: referenceRole,
                  uri,
                  label: asset.label,
                  keep: asset.label,
                }
              : {
                  role: referenceRole,
                  uri,
                  label: asset.label,
                },
          );
          if (isRenderableThumbnailUri(uri)) {
            if (edge.portType === "first_frame" && !boundFirstFrameThumb) {
              boundFirstFrameThumb = uri;
            } else if (edge.portType === "last_frame" && !boundLastFrameThumb) {
              boundLastFrameThumb = uri;
            } else if (edge.portType === "ref_image" && !boundRefImageThumb) {
              boundRefImageThumb = uri;
            }
          }
        } else if (!rawUri || isLegacyPlaceholderImageUri(rawUri)) {
          needsRebind = true;
        }
      }

      const liveLabel = linkedChar
        ? resolveCharacterLabel(linkedChar, locale)
        : linkedScene
          ? typeof linkedScene.name === "string"
            ? linkedScene.name
            : locale === "en-US"
              ? linkedScene.name.en
              : linkedScene.name.zh
          : asset.label;

      linkedAssets.push({
        edgeId: edge.id,
        assetId: asset.id,
        kind: asset.kind,
        label: liveLabel,
        portType: edge.portType,
        addedElementCount,
        ...(referenceRole !== undefined ? { referenceRole } : {}),
        ...(linkedRecipeId !== undefined ? { recipeId: linkedRecipeId } : {}),
        ...(resolvedImageUri !== undefined ? { imageUri: resolvedImageUri } : {}),
        ...(needsRebind ? { needsRebind: true } : {}),
      });
      continue;
    }

    // Legacy direct edge.source === characterPackId / sceneSpecId without canvasBindings.assets record
    const directChar = characterById.get(edge.source);
    if (directChar) {
      const added = applyCharacterPack(directChar);
      linkedAssets.push({
        edgeId: edge.id,
        assetId: directChar.id,
        kind: "asset",
        label: resolveCharacterLabel(directChar, locale),
        portType: edge.portType,
        addedElementCount: added,
      });
      continue;
    }

    const directScene = sceneById.get(edge.source);
    if (directScene) {
      let added = 0;
      for (const elId of directScene.elements) {
        if (pushElement(elId, true)) {
          added += 1;
        }
      }
      linkedAssets.push({
        edgeId: edge.id,
        assetId: directScene.id,
        kind: "asset",
        label:
          typeof directScene.name === "string"
            ? directScene.name
            : locale === "en-US"
              ? directScene.name.en
              : directScene.name.zh,
        portType: edge.portType,
        addedElementCount: added,
      });
      continue;
    }

    const sourceShot = shotById.get(edge.source);
    if (sourceShot) {
      let continuityUri: string | undefined;
      if (edge.portType === "first_frame") {
        const derivedHint = deriveFirstFrameShotHint(sourceShot, options?.registry);
        if (derivedHint) {
          firstFrameShotHint = derivedHint;
        }
        if (portAvailability.first_frame) {
          continuityUri = resolveShotContinuityFrameUri(sourceShot, assetById, edges);
          if (continuityUri && !references.some((r) => r.role === "first_frame")) {
            references.push({
              role: "first_frame",
              uri: continuityUri,
              label: `continuity:${sourceShot.id}`,
            });
          }
          if (isRenderableThumbnailUri(continuityUri) && !boundFirstFrameThumb) {
            boundFirstFrameThumb = continuityUri;
          }
        }
      } else if (edge.portType === "canonical_prompt") {
        if (!continuitySourceShotIds.includes(sourceShot.id)) {
          continuitySourceShotIds.push(sourceShot.id);
        }
      }

      linkedAssets.push({
        edgeId: edge.id,
        assetId: sourceShot.id,
        kind: "shot",
        label: resolveShotDisplayLabel(sourceShot),
        portType: edge.portType,
        addedElementCount: 0,
        ...(edge.portType === "first_frame" && continuityUri
          ? { referenceRole: "first_frame" as const, imageUri: continuityUri }
          : {}),
      });
    }
  }

  const controlPackFirstThumb = isRenderableThumbnailUri(shot.controlPack?.firstFrameUri)
    ? shot.controlPack.firstFrameUri.trim()
    : undefined;
  const controlPackLastThumb = isRenderableThumbnailUri(shot.controlPack?.lastFrameUri)
    ? shot.controlPack.lastFrameUri.trim()
    : undefined;

  const firstFrameThumbnailUri =
    boundFirstFrameThumb ?? boundRefImageThumb ?? controlPackFirstThumb;
  const firstFrameIsSchematic =
    !boundFirstFrameThumb && !boundRefImageThumb && Boolean(controlPackFirstThumb);
  const lastFrameThumbnailUri = boundLastFrameThumb ?? controlPackLastThumb;

  const hasReferenceAssets =
    references.length > 0 || hasBuiltinShotReferenceAssets(shot, inputMode);

  const effectiveSubjectGroups: SubjectGroupInput[] =
    shot.subjectGroups && shot.subjectGroups.length > 0 ? shot.subjectGroups : subjectGroups;

  return {
    mergedElementIds,
    subjectGroups: effectiveSubjectGroups,
    inheritedElementIds,
    mergedRecipeIds,
    references,
    hasReferenceAssets,
    linkedAssets,
    ...(firstFrameShotHint !== undefined ? { firstFrameShotHint } : {}),
    continuitySourceShotIds,
    ...(firstFrameThumbnailUri !== undefined ? { firstFrameThumbnailUri } : {}),
    ...(lastFrameThumbnailUri !== undefined ? { lastFrameThumbnailUri } : {}),
    ...(firstFrameIsSchematic ? { firstFrameIsSchematic: true } : {}),
    effectiveInputMode: inputMode,
  };
}
