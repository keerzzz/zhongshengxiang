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
  const layers = shot.semanticLayers ?? [];
  if (!layers.some((layer) => layer.id === layerId)) return shot;
  return {
    ...shot,
    semanticLayers: layers.map((layer) => {
      if (layer.id !== layerId) return layer;
      const { referenceAssetId: prevAssetId, referenceUri: prevUri, referenceSlot: prevSlot, ...rest } = layer;
      const nextAssetId = "referenceAssetId" in ref ? ref.referenceAssetId : prevAssetId;
      const nextUri = "referenceUri" in ref ? ref.referenceUri : prevUri;
      const nextSlot = "referenceSlot" in ref ? ref.referenceSlot : prevSlot;
      return {
        ...rest,
        ...(nextAssetId !== undefined ? { referenceAssetId: nextAssetId } : {}),
        ...(nextUri !== undefined ? { referenceUri: nextUri } : {}),
        ...(nextSlot !== undefined ? { referenceSlot: nextSlot } : {}),
      };
    }),
  };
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

export interface SemanticLayerAssetOption {
  readonly id: string;
  readonly uri: string;
  readonly label?: string | undefined;
  readonly slot?: SemanticLayer["referenceSlot"] | undefined;
}

function labelOfName(name: unknown, fallback: string): string {
  if (typeof name === "string") return name;
  if (name !== null && typeof name === "object") {
    const record = name as { zh?: unknown; en?: unknown };
    if (typeof record.zh === "string" && record.zh.trim()) return record.zh;
    if (typeof record.en === "string" && record.en.trim()) return record.en;
  }
  return fallback;
}

/** Collects bindable media assets from project media library, character/scene refs and the shot itself. */
export function collectSemanticLayerAssetOptions(
  project: {
    readonly mediaAssets?: readonly { readonly id: string; readonly uri: string; readonly slot?: SemanticLayer["referenceSlot"] | undefined; readonly purpose?: string | undefined }[] | undefined;
    readonly characters?: readonly { readonly id: string; readonly name: unknown; readonly refs?: readonly { readonly id: string; readonly uri: string; readonly slot?: SemanticLayer["referenceSlot"] | undefined }[] | undefined }[] | undefined;
    readonly scenes?: readonly { readonly id: string; readonly name: unknown; readonly refs?: readonly { readonly id: string; readonly uri: string; readonly slot?: SemanticLayer["referenceSlot"] | undefined }[] | undefined }[] | undefined;
  },
  shot?: Shot,
): SemanticLayerAssetOption[] {
  const out: SemanticLayerAssetOption[] = [];
  const seen = new Set<string>();
  const push = (option: SemanticLayerAssetOption) => {
    if (!option.id || !option.uri || seen.has(option.id)) return;
    seen.add(option.id);
    out.push(option);
  };
  for (const asset of project.mediaAssets ?? []) {
    push({
      id: asset.id,
      uri: asset.uri,
      ...(asset.purpose ? { label: `${asset.purpose} · ${asset.id}` } : {}),
      ...(asset.slot !== undefined ? { slot: asset.slot } : {}),
    });
  }
  for (const character of project.characters ?? []) {
    const name = labelOfName(character.name, character.id);
    for (const ref of character.refs ?? []) {
      push({
        id: ref.id,
        uri: ref.uri,
        label: `${name} · ${ref.id}`,
        ...(ref.slot !== undefined ? { slot: ref.slot } : {}),
      });
    }
  }
  for (const scene of project.scenes ?? []) {
    const name = labelOfName(scene.name, scene.id);
    for (const ref of scene.refs ?? []) {
      push({
        id: ref.id,
        uri: ref.uri,
        label: `${name} · ${ref.id}`,
        ...(ref.slot !== undefined ? { slot: ref.slot } : {}),
      });
    }
  }
  for (const keyframe of shot?.keyframes ?? []) {
    if (keyframe.imageUri) {
      push({ id: `keyframe-${keyframe.timeSec}`, uri: keyframe.imageUri });
    }
  }
  if (shot?.controlPack) {
    const controlUris: Array<[string, string | undefined]> = [
      ["first-frame", shot.controlPack.firstFrameUri],
      ["last-frame", shot.controlPack.lastFrameUri],
      ["openpose", shot.controlPack.openPoseUri],
      ["depth", shot.controlPack.depthMapUri],
    ];
    for (const [label, uri] of controlUris) {
      if (uri) push({ id: `control-${label}`, uri });
    }
  }
  return out;
}

/** Moves a layer up/down relative to the global ordered list; locked layers are fixed anchors. */
export function canMoveSemanticLayer(shot: Shot, layerId: string, delta: -1 | 1): boolean {
  const layers = listSemanticLayers(shot);
  const index = layers.findIndex((layer) => layer.id === layerId);
  if (index < 0) return false;
  if (layers[index]?.locked === true) return false;
  let target = index + delta;
  while (target >= 0 && target < layers.length && layers[target]?.locked) {
    target += delta;
  }
  return target >= 0 && target < layers.length;
}
