import type { CanvasEdgeRecord, SharedCanvasAsset } from "@zsx/canvas";
import type { CanonicalReference, ElementId, Shot } from "@zsx/spec";

export interface LinkedAssetSummary {
  readonly edgeId: string;
  readonly assetId: string;
  readonly kind: SharedCanvasAsset["kind"];
  readonly label: string;
  readonly portType: CanvasEdgeRecord["portType"];
  readonly addedElementCount: number;
  readonly referenceRole?: CanonicalReference["role"] | undefined;
  readonly recipeId?: string | undefined;
}

export interface ResolvedShotCompileBindings {
  readonly mergedElementIds: ElementId[];
  readonly inheritedElementIds: string[];
  readonly mergedRecipeIds: string[];
  readonly references: CanonicalReference[];
  readonly hasReferenceAssets: boolean;
  readonly linkedAssets: LinkedAssetSummary[];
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
  const mode = shot.specs.input_mode;
  if (mode === "i2v" || mode === "flf2v" || mode === "r2v") {
    return true;
  }
  return shot.keyframes.some((kf) => Boolean(kf.imageUri));
}

/**
 * Resolves all incoming storyboard canvas edges targeting `shot.id` into concrete
 * `@zsx/compiler` inputs (`elementIds`, `recipeIds`, `canonicalOverrides.references`,
 * and `hasReferenceAssets`), without mutating `shot`.
 */
export function resolveShotCompileBindings(
  shot: Shot,
  sharedAssets: readonly SharedCanvasAsset[],
  edges: readonly CanvasEdgeRecord[],
): ResolvedShotCompileBindings {
  const assetById = new Map<string, SharedCanvasAsset>();
  for (const asset of sharedAssets) {
    assetById.set(asset.id, asset);
  }

  const incomingEdges = edges.filter((edge) => edge.target === shot.id);
  const mergedElementIds: ElementId[] = [...shot.elements];
  const elementSet = new Set<string>(shot.elements);
  const inheritedElementIds: string[] = [];

  const mergedRecipeIds: string[] = shot.recipeId ? [shot.recipeId] : [];
  const recipeSet = new Set<string>(mergedRecipeIds);

  const references: CanonicalReference[] = [];
  const linkedAssets: LinkedAssetSummary[] = [];

  for (const edge of incomingEdges) {
    const asset = assetById.get(edge.source);
    if (!asset) {
      continue;
    }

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

    if (asset.kind === "image") {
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
  };
}
