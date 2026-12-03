import {
  resolveShotPortAvailability,
  type CanvasEdgeRecord,
  type SharedCanvasAsset,
} from "@zsx/canvas";
import type { LexiconRegistry } from "@zsx/lexicon";
import type { CanonicalReference, ElementId, Shot } from "@zsx/spec";

export interface LinkedAssetSummary {
  readonly edgeId: string;
  readonly assetId: string;
  readonly kind: SharedCanvasAsset["kind"] | "shot";
  readonly label: string;
  readonly portType: CanvasEdgeRecord["portType"];
  readonly addedElementCount: number;
  readonly referenceRole?: CanonicalReference["role"] | undefined;
  readonly recipeId?: string | undefined;
}

export interface ResolveShotCompileBindingsOptions {
  readonly shots?: readonly Shot[] | undefined;
  readonly styleBibleIds?: readonly ElementId[] | undefined;
  readonly registry?: LexiconRegistry | undefined;
}

export interface ResolvedShotCompileBindings {
  readonly mergedElementIds: ElementId[];
  readonly inheritedElementIds: string[];
  readonly mergedRecipeIds: string[];
  readonly references: CanonicalReference[];
  readonly hasReferenceAssets: boolean;
  readonly linkedAssets: LinkedAssetSummary[];
  readonly firstFrameShotHint?: string | undefined;
  readonly continuitySourceShotIds: string[];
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

function hasBuiltinShotReferenceAssets(shot: Shot): boolean {
  const mode = shot.specs.input_mode ?? "t2v";
  if (mode === "t2v" || mode === "t2i") {
    return false;
  }
  if (mode === "i2v" || mode === "flf2v" || mode === "r2v" || mode === "i2i") {
    return true;
  }
  return shot.keyframes.some((kf) => Boolean(kf.imageUri));
}

function deriveFirstFrameShotHint(
  sourceShot: Shot,
  registry?: LexiconRegistry,
): string | undefined {
  const shotSizeId = sourceShot.elements.find((id) => id.startsWith("D3.SHOT."));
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

/**
 * Resolves all incoming storyboard canvas edges targeting `shot.id` (including
 * `shot -> shot` continuity edges), `project.styleBibleIds`, and active port availability
 * into concrete `@zsx/compiler` inputs without mutating `shot`.
 */
export function resolveShotCompileBindings(
  shot: Shot,
  sharedAssets: readonly SharedCanvasAsset[],
  edges: readonly CanvasEdgeRecord[],
  options?: ResolveShotCompileBindingsOptions,
): ResolvedShotCompileBindings {
  const assetById = new Map<string, SharedCanvasAsset>();
  for (const asset of sharedAssets) {
    assetById.set(asset.id, asset);
  }
  const shotById = new Map<string, Shot>();
  for (const candidate of options?.shots ?? []) {
    shotById.set(candidate.id, candidate);
  }

  const portAvailability = resolveShotPortAvailability(shot);
  const incomingEdges = edges.filter((edge) => edge.target === shot.id);
  const mergedElementIds: ElementId[] = [...shot.elements];
  const elementSet = new Set<string>(shot.elements);
  const inheritedElementIds: string[] = [];

  for (const styleId of options?.styleBibleIds ?? []) {
    if (!elementSet.has(styleId)) {
      elementSet.add(styleId);
      mergedElementIds.push(styleId);
      inheritedElementIds.push(styleId);
    }
  }

  const mergedRecipeIds: string[] = shot.recipeId ? [shot.recipeId] : [];
  const recipeSet = new Set<string>(mergedRecipeIds);

  const references: CanonicalReference[] = [];
  const linkedAssets: LinkedAssetSummary[] = [];
  const continuitySourceShotIds: string[] = [];
  let firstFrameShotHint: string | undefined;

  for (const edge of incomingEdges) {
    const asset = assetById.get(edge.source);
    if (asset) {
      let addedElementCount = 0;
      let referenceRole: CanonicalReference["role"] | undefined;
      let linkedRecipeId: string | undefined;

      if ((asset.kind === "asset" || asset.kind === "prompt") && asset.elementIds) {
        for (const elId of asset.elementIds) {
          if (!elementSet.has(elId)) {
            elementSet.add(elId);
            mergedElementIds.push(elId as ElementId);
            inheritedElementIds.push(elId);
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
        (edge.portType === "ref_image" || portAvailability[edge.portType])
      ) {
        referenceRole = mapPortToReferenceRole(edge.portType);
        const uri = asset.imageUri?.trim() || `zsx://canvas-asset/${asset.id}`;
        references.push({
          role: referenceRole,
          uri,
          label: asset.label,
          keep: asset.label,
        });
      }

      linkedAssets.push({
        edgeId: edge.id,
        assetId: asset.id,
        kind: asset.kind,
        label: asset.label,
        portType: edge.portType,
        addedElementCount,
        ...(referenceRole !== undefined ? { referenceRole } : {}),
        ...(linkedRecipeId !== undefined ? { recipeId: linkedRecipeId } : {}),
      });
      continue;
    }

    const sourceShot = shotById.get(edge.source);
    if (sourceShot) {
      if (edge.portType === "first_frame") {
        const derivedHint = deriveFirstFrameShotHint(sourceShot, options?.registry);
        if (derivedHint) {
          firstFrameShotHint = derivedHint;
        }
        if (portAvailability.first_frame) {
          const continuityUri =
            sourceShot.controlPack?.lastFrameUri ??
            sourceShot.controlPack?.firstFrameUri ??
            sourceShot.keyframes.at(-1)?.imageUri ??
            `zsx://shot-last-frame/${sourceShot.id}`;
          if (!references.some((r) => r.role === "first_frame")) {
            references.push({
              role: "first_frame",
              uri: continuityUri,
              label: `continuity:${sourceShot.id}`,
            });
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
        ...(edge.portType === "first_frame" ? { referenceRole: "first_frame" } : {}),
      });
    }
  }

  const hasReferenceAssets =
    references.length > 0 || hasBuiltinShotReferenceAssets(shot);

  return {
    mergedElementIds,
    inheritedElementIds,
    mergedRecipeIds,
    references,
    hasReferenceAssets,
    linkedAssets,
    ...(firstFrameShotHint !== undefined ? { firstFrameShotHint } : {}),
    continuitySourceShotIds,
  };
}
