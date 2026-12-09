import type {
  CharacterPack,
  ElementId,
  Project,
  ReferenceAsset,
  SceneSpec,
  VrmBodyParams,
} from "@zsx/spec";
import type { Locale } from "../i18n.js";
import {
  getElementAssetRole,
  isEnsembleInteractionElement,
  type AssetSelectionState,
} from "./selection-cardinality.js";

export type ProjectAssetKind = "character" | "scene";

export interface AssetUsageReference {
  readonly sourceKind:
    | "shot_character_pack"
    | "shot_stage_blocking"
    | "canvas_asset"
    | "canvas_edge";
  readonly shotId?: string | undefined;
  readonly shotLabel?: string | undefined;
  readonly canvasAssetId?: string | undefined;
  readonly edgeId?: string | undefined;
}

export interface UpdateCharacterPackPatch {
  readonly name: string;
  readonly ageStage: VrmBodyParams["ageStage"];
  readonly refImageUri?: string | undefined;
  readonly elementIds?: readonly ElementId[] | undefined;
  readonly defaultVoiceId?: ElementId | undefined;
}

export interface UpdateScenePackPatch {
  readonly name: string;
  readonly refImageUri?: string | undefined;
  readonly elementIds?: readonly ElementId[] | undefined;
}

export interface ActiveSubjectPackExtraction {
  readonly subjectId: string | null;
  readonly elements: ElementId[];
  readonly defaultVoiceId?: ElementId | undefined;
}

const VALID_ELEMENT_ID_RE = /^(D1|D2|D3|SND)\./;

const STYLE_BIBLE_PREFIXES = [
  "D3.ART.",
  "D3.GENRE.",
  "D3.STYLE.",
  "D3.LIGHT.",
  "D3.COLOR.",
  "D3.LOOK.",
  "D3.MAT.",
] as const;

export const AGE_STAGE_HEIGHT_MAP: Record<VrmBodyParams["ageStage"], number> = {
  child: 1.25,
  teen: 1.58,
  adult: 1.72,
  elder: 1.66,
};

function toValidElementIds(ids: readonly (string | null | undefined)[]): ElementId[] {
  const seen = new Set<string>();
  const out: ElementId[] = [];
  for (const raw of ids) {
    if (!raw || !VALID_ELEMENT_ID_RE.test(raw) || seen.has(raw)) {
      continue;
    }
    seen.add(raw);
    out.push(raw as ElementId);
  }
  return out;
}

function resolveShotLabel(
  shot: Project["shots"][number] | undefined,
  locale: Locale,
): string | undefined {
  if (!shot) {
    return undefined;
  }
  if (!shot.name) {
    return shot.id;
  }
  if (typeof shot.name === "string") {
    return shot.name;
  }
  return locale === "en-US" ? shot.name.en : shot.name.zh;
}

/**
 * Extracts only the currently active subject's elements (and optional first subject voice ID)
 * for saving a `CharacterPack`. Never falls back to unrelated subjects or global elements.
 */
export function extractActiveSubjectPackElements(
  selectionState: AssetSelectionState,
): ActiveSubjectPackExtraction {
  if (selectionState.subjects.length === 0) {
    return { subjectId: null, elements: [] };
  }
  const active =
    selectionState.subjects.find((s) => s.id === selectionState.activeSubjectId) ??
    selectionState.subjects[0];
  if (!active) {
    return { subjectId: null, elements: [] };
  }
  const elements = toValidElementIds([
    active.anchorId,
    ...active.traitIds,
    ...active.lookIds,
    ...active.actionIds,
  ]);
  const validVoices = toValidElementIds(active.voiceIds);
  const defaultVoiceId = validVoices[0];
  return {
    subjectId: active.id,
    elements,
    ...(defaultVoiceId !== undefined ? { defaultVoiceId } : {}),
  };
}

/**
 * Extracts only scene-scoped world elements (excluding ensemble interaction actions)
 * for saving a `SceneSpec`. Never falls back to subject or camera elements.
 */
export function extractScenePackElements(selectionState: AssetSelectionState): ElementId[] {
  const sceneIds = selectionState.globalElementIds.filter(
    (id) => !isEnsembleInteractionElement(id) && getElementAssetRole(id).scope === "scene",
  );
  return toValidElementIds(sceneIds);
}

/**
 * Extracts only style / art / light / color / look / material D3 elements
 * for updating `project.styleBibleIds`.
 */
export function extractStyleBibleElements(selectionState: AssetSelectionState): ElementId[] {
  const styleIds = selectionState.globalElementIds.filter((id) =>
    STYLE_BIBLE_PREFIXES.some((prefix) => id.startsWith(prefix)),
  );
  return toValidElementIds(styleIds);
}

/**
 * Scans all project references to a character or scene pack, including legacy canvas bindings
 * where `asset.id === packId` or `edge.source === packId` without an explicit `characterPackId`/`sceneSpecId`.
 */
export function inspectAssetUsages(
  project: Project,
  kind: ProjectAssetKind,
  assetId: string,
  locale: Locale = "zh-CN",
): AssetUsageReference[] {
  const usages: AssetUsageReference[] = [];
  const shotsById = new Map(project.shots.map((shot) => [shot.id, shot]));

  if (kind === "character") {
    for (const shot of project.shots) {
      const shotLabel = resolveShotLabel(shot, locale);
      if (shot.characterPackIds?.includes(assetId)) {
        usages.push({
          sourceKind: "shot_character_pack",
          shotId: shot.id,
          shotLabel,
        });
      }
      if (shot.stageBlocking?.some((actor) => actor.characterPackId === assetId)) {
        usages.push({
          sourceKind: "shot_stage_blocking",
          shotId: shot.id,
          shotLabel,
        });
      }
    }
  }

  const matchedCanvasAssetIds = new Set<string>();
  for (const asset of project.canvasBindings?.assets ?? []) {
    const matchesExplicit =
      kind === "character" ? asset.characterPackId === assetId : asset.sceneSpecId === assetId;
    const matchesLegacyId = asset.id === assetId;
    if (matchesExplicit || matchesLegacyId) {
      matchedCanvasAssetIds.add(asset.id);
      usages.push({
        sourceKind: "canvas_asset",
        canvasAssetId: asset.id,
      });
    }
  }

  for (const edge of project.canvasBindings?.edges ?? []) {
    const matchesSource = edge.source === assetId || matchedCanvasAssetIds.has(edge.source);
    if (!matchesSource) {
      continue;
    }
    const targetShot = shotsById.get(edge.target);
    usages.push({
      sourceKind: "canvas_edge",
      edgeId: edge.id,
      ...(targetShot
        ? {
            shotId: targetShot.id,
            shotLabel: resolveShotLabel(targetShot, locale),
          }
        : {}),
    });
  }

  return usages;
}

/**
 * Returns the primary preview image URI from a pack's `refs` array (preferring `role === "front"`).
 */
export function getPrimaryRefImageUri(refs: readonly ReferenceAsset[] | undefined): string | undefined {
  if (!refs || refs.length === 0) {
    return undefined;
  }
  const frontImage = refs.find((ref) => ref.kind === "image" && ref.role === "front");
  if (frontImage) {
    return frontImage.uri;
  }
  const anyImage = refs.find((ref) => ref.kind === "image");
  return anyImage?.uri;
}

function mergePrimaryFrontRef(
  existingRefs: readonly ReferenceAsset[] | undefined,
  packId: string,
  nextRefImageUri: string | undefined,
): ReferenceAsset[] {
  const current = [...(existingRefs ?? [])];
  const primaryIdx = current.findIndex(
    (ref) => ref.kind === "image" && (ref.role === "front" || ref.role === undefined),
  );
  const trimmed = nextRefImageUri?.trim() || undefined;

  if (!trimmed) {
    if (primaryIdx < 0) {
      return current;
    }
    return current.filter((_, idx) => idx !== primaryIdx);
  }

  if (primaryIdx >= 0) {
    const prev = current[primaryIdx]!;
    current[primaryIdx] = {
      ...prev,
      uri: trimmed,
      role: prev.role ?? "front",
      // Never auto-verify license on image selection/replacement
      ...(prev.uri === trimmed && prev.license_verified !== undefined
        ? { license_verified: prev.license_verified }
        : { license_verified: undefined }),
    };
    return current;
  }

  return [
    {
      id: `ref-${packId}-front`,
      kind: "image",
      uri: trimmed,
      role: "front",
    },
    ...current,
  ];
}

/**
 * In-place update helper for `CharacterPack` that preserves its stable `id` and all
 * untouched optional fields (multi-angle `refs`, `defaultVoiceId`, `vrmUrl`, ratios, `specs`, `safety`, etc.).
 */
export function mergeUpdatedCharacterPack(
  existing: CharacterPack,
  patch: UpdateCharacterPackPatch,
): CharacterPack {
  const nextRefs = mergePrimaryFrontRef(existing.refs, existing.id, patch.refImageUri);
  const nextHeight =
    existing.vrmParams?.ageStage === patch.ageStage && existing.vrmParams.heightMeters
      ? existing.vrmParams.heightMeters
      : AGE_STAGE_HEIGHT_MAP[patch.ageStage];

  return {
    ...existing,
    id: existing.id,
    name: {
      zh: patch.name,
      en: patch.name,
    },
    ...(patch.elementIds !== undefined ? { elements: [...patch.elementIds] } : {}),
    ...(patch.defaultVoiceId !== undefined ? { defaultVoiceId: patch.defaultVoiceId } : {}),
    refs: nextRefs,
    vrmParams: {
      ...existing.vrmParams,
      ageStage: patch.ageStage,
      heightMeters: nextHeight,
    },
  };
}

/**
 * In-place update helper for `SceneSpec` that preserves its stable `id`, `stage3dPresetId`,
 * and all non-primary `refs`.
 */
export function mergeUpdatedScenePack(
  existing: SceneSpec,
  patch: UpdateScenePackPatch,
): SceneSpec {
  const nextRefs = mergePrimaryFrontRef(existing.refs, existing.id, patch.refImageUri);
  return {
    ...existing,
    id: existing.id,
    name: {
      zh: patch.name,
      en: patch.name,
    },
    ...(patch.elementIds !== undefined ? { elements: [...patch.elementIds] } : {}),
    refs: nextRefs,
  };
}
