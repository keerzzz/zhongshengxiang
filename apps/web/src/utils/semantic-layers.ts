import type { SemanticLayer, Shot } from "@zsx/spec";

export type SemanticLayerKind = NonNullable<SemanticLayer["layerKind"]>;

export const SEMANTIC_LAYER_KINDS: readonly SemanticLayerKind[] = [
  "subject",
  "background",
  "prop",
  "style",
  "lighting",
  "effect",
  "other",
];

export function listSemanticLayers(shot: Shot): SemanticLayer[] {
  return [...(shot.semanticLayers ?? [])].sort((a, b) => a.order - b.order);
}

export function addSemanticLayer(
  shot: Shot,
  input: { readonly id: string; readonly name: string; readonly group?: string | undefined; readonly layerKind?: SemanticLayerKind | undefined; readonly promptZh?: string | undefined; readonly promptEn?: string | undefined },
): Shot {
  const existing = shot.semanticLayers ?? [];
  if (existing.some((layer) => layer.id === input.id)) {
    return shot;
  }
  const order = existing.reduce((max, layer) => Math.max(max, layer.order), -1) + 1;
  const layer: SemanticLayer = {
    id: input.id,
    name: input.name,
    order,
    ...(input.group ? { group: input.group } : {}),
    ...(input.layerKind ? { layerKind: input.layerKind } : {}),
    ...(input.promptZh || input.promptEn
      ? {
          prompt: {
            ...(input.promptZh ? { zh: input.promptZh } : {}),
            ...(input.promptEn ? { en: input.promptEn } : {}),
          },
        }
      : {}),
  };
  return { ...shot, semanticLayers: [...existing, layer] };
}

export function updateSemanticLayer(
  shot: Shot,
  layerId: string,
  patch: Partial<Omit<SemanticLayer, "id">>,
): Shot {
  const layers = shot.semanticLayers ?? [];
  if (!layers.some((layer) => layer.id === layerId)) return shot;
  return {
    ...shot,
    semanticLayers: layers.map((layer) => (layer.id === layerId ? { ...layer, ...patch } : layer)),
  };
}

export function removeSemanticLayer(shot: Shot, layerId: string): Shot {
  const layers = shot.semanticLayers ?? [];
  if (!layers.some((layer) => layer.id === layerId)) return shot;
  return { ...shot, semanticLayers: layers.filter((layer) => layer.id !== layerId) };
}

export function toggleSemanticLayerHidden(shot: Shot, layerId: string): Shot {
  const layer = (shot.semanticLayers ?? []).find((item) => item.id === layerId);
  if (!layer) return shot;
  return updateSemanticLayer(shot, layerId, { hidden: !layer.hidden });
}

export function toggleSemanticLayerLocked(shot: Shot, layerId: string): Shot {
  const layer = (shot.semanticLayers ?? []).find((item) => item.id === layerId);
  if (!layer) return shot;
  return updateSemanticLayer(shot, layerId, { locked: !layer.locked });
}

/** Reorders a layer by delta while respecting locked layers as fixed anchors. */
export function moveSemanticLayer(shot: Shot, layerId: string, delta: -1 | 1): Shot {
  const layers = listSemanticLayers(shot);
  const index = layers.findIndex((layer) => layer.id === layerId);
  if (index < 0) return shot;
  const current = layers[index]!;
  if (current.locked) return shot;
  let target = index + delta;
  while (target >= 0 && target < layers.length && layers[target]?.locked) {
    target += delta;
  }
  if (target < 0 || target >= layers.length) return shot;
  const reordered = [...layers];
  const [moved] = reordered.splice(index, 1);
  reordered.splice(target, 0, moved!);
  const orderById = new Map(reordered.map((layer, i) => [layer.id, i]));
  return {
    ...shot,
    semanticLayers: (shot.semanticLayers ?? []).map((layer) => ({
      ...layer,
      order: orderById.get(layer.id) ?? layer.order,
    })),
  };
}

/** Groups layers deterministically by group name (ungrouped last). */
export function groupSemanticLayers(shot: Shot): Array<{ readonly group: string | undefined; readonly layers: SemanticLayer[] }> {
  const ordered = listSemanticLayers(shot);
  const groups = new Map<string, SemanticLayer[]>();
  const ungrouped: SemanticLayer[] = [];
  for (const layer of ordered) {
    if (!layer.group) {
      ungrouped.push(layer);
      continue;
    }
    const list = groups.get(layer.group) ?? [];
    list.push(layer);
    groups.set(layer.group, list);
  }
  const out: Array<{ readonly group: string | undefined; readonly layers: SemanticLayer[] }> = [];
  for (const [group, layers] of groups) out.push({ group, layers });
  if (ungrouped.length > 0) out.push({ group: undefined, layers: ungrouped });
  return out;
}

export function bindSemanticLayerReference(
  shot: Shot,
  layerId: string,
  ref: { readonly referenceAssetId?: string | undefined; readonly referenceUri?: string | undefined; readonly referenceSlot?: SemanticLayer["referenceSlot"] | undefined },
): Shot {
  return updateSemanticLayer(shot, layerId, {
    ...(ref.referenceAssetId !== undefined ? { referenceAssetId: ref.referenceAssetId } : {}),
    ...(ref.referenceUri !== undefined ? { referenceUri: ref.referenceUri } : {}),
    ...(ref.referenceSlot !== undefined ? { referenceSlot: ref.referenceSlot } : {}),
  });
}

export function nextSemanticLayerId(shot: Shot): string {
  const used = new Set((shot.semanticLayers ?? []).map((layer) => layer.id));
  let n = 1;
  while (used.has(`layer-${n}`)) n += 1;
  return `layer-${n}`;
}

/** Visible layer prompts in deterministic order (hidden layers excluded). */
export function visibleSemanticLayerPrompts(shot: Shot, language: "zh" | "en"): string[] {
  return listSemanticLayers(shot)
    .filter((layer) => layer.hidden !== true)
    .map((layer) => layer.prompt?.[language]?.trim())
    .filter((text): text is string => Boolean(text));
}