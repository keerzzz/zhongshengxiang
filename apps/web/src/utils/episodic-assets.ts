import {
  AssetDependencyManifestSchema,
  AssetVersionSchema,
  EpisodeSchema,
  NarrativeSceneGroupSchema,
  PhysicalLocationSchema,
  ProjectSchema,
  type AssetDependencyEdge,
  type AssetState,
  type AssetVersion,
  type Episode,
  type NarrativeSceneGroup,
  type PhysicalLocation,
  type Project,
  type Shot,
} from "@zsx/spec";
import { compileProjectSequenceWithSpatial } from "./shot-spatial-compile.js";
import { createLexiconRegistry, type LexiconBundleInput, type LexiconRegistry } from "@zsx/lexicon";
import { mergeLocalWithStarterBundle, STARTER_LEXICON_BUNDLE } from "../data/starter-lexicon.js";

/* -------------------------------------------------------------------------- */
/* Episode -> narrative scene -> physical location -> shot structure          */
/* -------------------------------------------------------------------------- */

export interface EpisodeStructureNode {
  readonly episode: Episode;
  readonly narrativeScenes: readonly NarrativeSceneGroup[];
  readonly locationIds: readonly string[];
  readonly shotIds: readonly string[];
}

/** Groups shots by episode -> narrative scene while keeping physical locations separate. */
export function listEpisodeStructure(project: Project): EpisodeStructureNode[] {
  const episodes = project.episodes ?? [];
  const narrativeScenes = project.narrativeScenes ?? [];
  return episodes
    .slice()
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .map((episode) => {
      const scenes = narrativeScenes
        .filter((scene) => scene.episodeId === episode.id || (episode.narrativeSceneIds ?? []).includes(scene.id))
        .slice()
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
      const locationIds = [...new Set(scenes.map((s) => s.locationId).filter((v): v is string => Boolean(v)))];
      const shotIds = project.shots
        .filter((shot) => shot.episodeId === episode.id || scenes.some((s) => s.id === shot.narrativeSceneId))
        .map((shot) => shot.id);
      return { episode, narrativeScenes: scenes, locationIds, shotIds };
    });
}

/** Resolves the story-causality predecessor for a narrative scene (explicit or by order). */
export function resolveSceneContinuityPredecessor(
  project: Project,
  sceneId: string,
): { readonly predecessorSceneId?: string; readonly reason: string } {
  const scenes = project.narrativeScenes ?? [];
  const scene = scenes.find((s) => s.id === sceneId);
  if (!scene) {
    return { reason: "unknown_scene" };
  }
  if (scene.continuityFromSceneId !== undefined) {
    if (scene.continuityFromSceneId === sceneId) {
      return { reason: "self_reference_rejected" };
    }
    return { predecessorSceneId: scene.continuityFromSceneId, reason: "explicit" };
  }
  if (scene.storyOrder === "flashback" || scene.storyOrder === "parallel") {
    return { reason: "explicit_required" };
  }
  const ordered = scenes.slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const index = ordered.findIndex((s) => s.id === sceneId);
  if (index > 0) {
    return { predecessorSceneId: ordered[index - 1]!.id, reason: "linear_order" };
  }
  return { reason: "first_scene" };
}

/** Adds an episode; rejects duplicate ids. */
export function addEpisode(project: Project, episode: Episode): Project {
  const parsed = EpisodeSchema.parse(episode);
  const existing = project.episodes ?? [];
  if (existing.some((e) => e.id === parsed.id)) {
    return project;
  }
  return { ...project, episodes: [...existing, parsed] };
}

/** Adds a physical location; rejects duplicate ids. */
export function addPhysicalLocation(project: Project, location: PhysicalLocation): Project {
  const parsed = PhysicalLocationSchema.parse(location);
  const existing = project.locations ?? [];
  if (existing.some((l) => l.id === parsed.id)) {
    return project;
  }
  return { ...project, locations: [...existing, parsed] };
}

/** Adds or updates a narrative scene (story scene) referencing a physical location. */
export function upsertNarrativeScene(project: Project, scene: NarrativeSceneGroup): Project {
  const parsed = NarrativeSceneGroupSchema.parse(scene);
  const existing = project.narrativeScenes ?? [];
  const exists = existing.some((s) => s.id === parsed.id);
  return {
    ...project,
    narrativeScenes: exists ? existing.map((s) => (s.id === parsed.id ? parsed : s)) : [...existing, parsed],
  };
}

/** Chooses an explicit continuity anchor for a flashback/parallel scene without touching timeline order. */
export function setSceneContinuityAnchor(
  project: Project,
  sceneId: string,
  continuityFromSceneId: string | undefined,
): Project {
  const scenes = project.narrativeScenes ?? [];
  if (!scenes.some((s) => s.id === sceneId)) return project;
  if (continuityFromSceneId !== undefined && continuityFromSceneId === sceneId) return project;
  if (continuityFromSceneId !== undefined && !scenes.some((s) => s.id === continuityFromSceneId)) return project;
  return {
    ...project,
    narrativeScenes: scenes.map((s) => {
      if (s.id !== sceneId) return s;
      if (continuityFromSceneId === undefined) {
        const { continuityFromSceneId: _removed, ...rest } = s;
        return rest;
      }
      return { ...s, continuityFromSceneId };
    }),
  };
}

/** Organizes shots into episode -> scene -> shot while preserving timeline order. */
export function organizeShotsHierarchy(
  project: Project,
  mapping: Readonly<Record<string, { readonly episodeId?: string; readonly narrativeSceneId?: string }>>,
): Project {
  return {
    ...project,
    shots: project.shots.map((shot) => {
      const entry = mapping[shot.id];
      if (!entry) return shot;
      return {
        ...shot,
        ...(entry.episodeId !== undefined ? { episodeId: entry.episodeId } : {}),
        ...(entry.narrativeSceneId !== undefined ? { narrativeSceneId: entry.narrativeSceneId } : {}),
      };
    }),
  };
}

/* -------------------------------------------------------------------------- */
/* Versioned assets, dependencies and update-impact preview                    */
/* -------------------------------------------------------------------------- */

/** Adds a new immutable asset version and appends it to the project version history. */
export function addAssetVersion(project: Project, version: AssetVersion): Project {
  const parsed = AssetVersionSchema.parse(version);
  const existing = project.assetVersions ?? [];
  if (existing.some((v) => v.id === parsed.id)) {
    return project;
  }
  return { ...project, assetVersions: [...existing, parsed] };
}

/** Returns the newest version for an asset by insertion order (falling back to version string). */
export function getCurrentAssetVersion(project: Project, assetId: string): AssetVersion | undefined {
  const versions = (project.assetVersions ?? []).filter((v) => v.assetId === assetId);
  return versions[versions.length - 1];
}

/** Adds a logical dependency edge (deduped by from/to/kind). */
export function addAssetDependency(project: Project, edge: AssetDependencyEdge): Project {
  const existing = project.assetDependencies ?? [];
  if (existing.some((e) => e.fromAssetId === edge.fromAssetId && e.toAssetId === edge.toAssetId && e.kind === edge.kind)) {
    return project;
  }
  return { ...project, assetDependencies: [...existing, edge] };
}

/** Expands transitive dependency asset ids reachable from a root asset. */
export function collectDependentAssetIds(project: Project, assetId: string): string[] {
  const edges = project.assetDependencies ?? [];
  const result = new Set<string>();
  const queue = [assetId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const edge of edges) {
      if (edge.toAssetId === current && !result.has(edge.fromAssetId)) {
        result.add(edge.fromAssetId);
        queue.push(edge.fromAssetId);
      }
    }
  }
  return [...result];
}

/** Determines which asset versions a shot currently uses (pinned binding, else current version). */
export function resolveShotAssetVersionIds(project: Project, shot: Shot): Record<string, string> {
  const bindings: Record<string, string> = {};
  for (const [assetId, versionId] of Object.entries(shot.assetVersions ?? {})) {
    bindings[assetId] = versionId;
  }
  const shotElementIds = new Set([
    ...shot.elements,
    ...(shot.subjectGroups ?? []).flatMap((g) => [
      ...(g.anchorId ? [g.anchorId] : []),
      ...(g.traitIds ?? []),
      ...(g.lookIds ?? []),
      ...(g.actionIds ?? []),
      ...(g.voiceIds ?? []),
    ]),
  ]);
  for (const version of project.assetVersions ?? []) {
    if (bindings[version.assetId] !== undefined) continue;
    if (version.elements.some((id) => shotElementIds.has(id))) {
      bindings[version.assetId] = version.id;
    }
  }
  return bindings;
}

export interface AssetUpdateImpact {
  readonly assetId: string;
  readonly targetVersionId: string;
  readonly affectedShots: readonly string[];
  readonly finalizedShots: readonly string[];
  readonly updatableShots: readonly string[];
  readonly skippedFinalized: readonly string[];
  readonly affectedScenes: readonly string[];
  readonly affectedEpisodes: readonly string[];
}

/**
 * C2/T17: previews the affected scene/shot scope before publishing a new shared asset version.
 * Finalized shots are always reported as skipped and never silently rewritten.
 */
export function previewAssetUpdateImpact(
  project: Project,
  assetId: string,
  targetVersionId: string,
): AssetUpdateImpact {
  const affected: string[] = [];
  const finalized: string[] = [];
  const updatable: string[] = [];
  const scenes = new Set<string>();
  const episodes = new Set<string>();
  const targetVersion = (project.assetVersions ?? []).find((v) => v.id === targetVersionId);
  const directAssetIds = new Set([assetId, ...collectDependentAssetIds(project, assetId)]);
  for (const shot of project.shots) {
    const bindings = resolveShotAssetVersionIds(project, shot);
    const matchesDirect = Object.keys(bindings).some((id) => directAssetIds.has(id));
    const matchesElements = targetVersion
      ? targetVersion.elements.some((el) => shot.elements.includes(el))
      : false;
    if (!matchesDirect && !matchesElements) continue;
    affected.push(shot.id);
    if (shot.finalized) {
      finalized.push(shot.id);
    } else {
      updatable.push(shot.id);
    }
    if (shot.narrativeSceneId) scenes.add(shot.narrativeSceneId);
    if (shot.episodeId) episodes.add(shot.episodeId);
  }
  return {
    assetId,
    targetVersionId,
    affectedShots: affected,
    finalizedShots: finalized,
    updatableShots: updatable,
    skippedFinalized: finalized,
    affectedScenes: [...scenes],
    affectedEpisodes: [...episodes],
  };
}

/** Applies a shared asset version update only to the selected non-finalized shots. */
export function applyAssetVersionUpdate(
  project: Project,
  assetId: string,
  targetVersionId: string,
  selectedShotIds: readonly string[],
): { readonly project: Project; readonly updatedShots: readonly string[]; readonly skippedFinalized: readonly string[]; readonly skippedUnselected: readonly string[] } {
  const impact = previewAssetUpdateImpact(project, assetId, targetVersionId);
  const selected = new Set(selectedShotIds);
  const skippedFinalized: string[] = [];
  const skippedUnselected: string[] = [];
  const updatedShots: string[] = [];
  const shots = project.shots.map((shot) => {
    if (!impact.affectedShots.includes(shot.id)) return shot;
    if (shot.finalized) {
      skippedFinalized.push(shot.id);
      return shot;
    }
    if (!selected.has(shot.id)) {
      skippedUnselected.push(shot.id);
      return shot;
    }
    updatedShots.push(shot.id);
    return {
      ...shot,
      assetVersions: { ...(shot.assetVersions ?? {}), [assetId]: targetVersionId },
    };
  });
  return {
    project: { ...project, shots },
    updatedShots,
    skippedFinalized,
    skippedUnselected,
  };
}

/** Marks a shot finalized and pins its current asset versions; history becomes immutable. */
export function finalizeShot(project: Project, shotId: string, finalizedAt: string): Project {
  return {
    ...project,
    shots: project.shots.map((shot) => {
      if (shot.id !== shotId || shot.finalized) return shot;
      return {
        ...shot,
        finalized: true,
        finalizedAt,
        assetVersions: { ...resolveShotAssetVersionIds(project, shot), ...(shot.assetVersions ?? {}) },
      };
    }),
  };
}

/** Sets start/end story state overrides on a non-finalized shot. */
export function setShotAssetStateOverride(
  project: Project,
  shotId: string,
  assetId: string,
  state: AssetState,
): Project {
  return {
    ...project,
    shots: project.shots.map((shot) => {
      if (shot.id !== shotId || shot.finalized) return shot;
      const current = shot.assetStateOverrides?.[assetId] ?? {};
      const merged: AssetState = {
        ...current,
        ...state,
      };
      return {
        ...shot,
        assetStateOverrides: { ...(shot.assetStateOverrides ?? {}), [assetId]: merged },
      };
    }),
  };
}

/** Builds a standalone dependency manifest (logical components + edges + shot bindings). */
export function buildAssetDependencyManifest(project: Project, generatedAt: string) {
  const assetIds = [...new Set((project.assetVersions ?? []).map((v) => v.assetId))];
  const assets = assetIds.map((assetId) => {
    const versions = (project.assetVersions ?? []).filter((v) => v.assetId === assetId);
    const current = versions[versions.length - 1];
    return {
      assetId,
      assetKind: current?.assetKind ?? ("other" as const),
      ...(current ? { currentVersionId: current.id } : {}),
      versionIds: versions.map((v) => v.id),
    };
  });
  return AssetDependencyManifestSchema.parse({
    schemaVersion: "1.0.0",
    projectId: project.id,
    generatedAt,
    assets,
    dependencies: project.assetDependencies ?? [],
    shotBindings: project.shots.map((shot) => ({
      shotId: shot.id,
      finalized: shot.finalized === true,
      assetVersions: resolveShotAssetVersionIds(project, shot),
    })),
  });
}


/**
 * Canonical rain-night / umbrella elements for C2/T17 fixtures. These use published-style
 * semantic IDs (`layer: element`) and are merged WITHOUT overriding any existing ID.
 */
export const C2_SUPPLEMENTAL_ELEMENTS = [
  {
    id: "D2.TIME.NIGHT.rain",
    field: "2.3_atmosphere",
    path: ["世界和时空", "时空与天气", "雨夜"],
    name: { zh: "雨夜", en: "Rainy night" },
    prompt: { zh: "细雨绵绵的雨夜", en: "rainy night with gentle falling rain" },
    layer: "element" as const,
    dimension: "D2" as const,
    prompt_injection_allowed: true as const,
    lifecycle: "active" as const,
    version: "0.1.0",
    support: { kling: "prompt" as const },
  },
  {
    id: "D1.LOOK.PROP_HAND.umbrella",
    field: "1.2_look",
    path: ["人物和表演", "造型", "手持道具", "雨伞"],
    name: { zh: "手拿雨伞", en: "Holding an umbrella" },
    prompt: { zh: "手拿雨伞", en: "holding an umbrella" },
    layer: "element" as const,
    dimension: "D1" as const,
    prompt_injection_allowed: true as const,
    lifecycle: "active" as const,
    version: "0.1.0",
    support: { kling: "prompt" as const },
  },
  {
    id: "D1.LOOK.OUTFIT_SEASON.raincoat",
    field: "1.2_look",
    path: ["人物和表演", "造型", "季节服饰", "雨衣"],
    name: { zh: "雨衣", en: "Raincoat" },
    prompt: { zh: "穿着雨衣", en: "wearing a raincoat" },
    layer: "element" as const,
    dimension: "D1" as const,
    prompt_injection_allowed: true as const,
    lifecycle: "active" as const,
    version: "0.1.0",
    support: { kling: "prompt" as const },
  },
  {
    id: "D2.TIME.WEATHER.RAIN.drizzle",
    field: "2.3_atmosphere",
    path: ["世界和时空", "天气", "雨", "细雨"],
    name: { zh: "细雨", en: "Light drizzle" },
    prompt: { zh: "蒙蒙细雨", en: "light drizzle" },
    layer: "element" as const,
    dimension: "D2" as const,
    prompt_injection_allowed: true as const,
    lifecycle: "active" as const,
    version: "0.1.0",
    support: { kling: "prompt" as const },
  },
  {
    id: "D2.TIME.WEATHER.RAIN.heavy_rain",
    field: "2.3_atmosphere",
    path: ["世界和时空", "天气", "雨", "大雨"],
    name: { zh: "大雨", en: "Heavy rain" },
    prompt: { zh: "倾盆大雨", en: "pouring heavy rain" },
    layer: "element" as const,
    dimension: "D2" as const,
    prompt_injection_allowed: true as const,
    lifecycle: "active" as const,
    version: "0.1.0",
    support: { kling: "prompt" as const },
  },
  {
    id: "D3.MOVE.DOLLY.push_slow",
    field: "3.5_camera",
    path: ["美学与视听", "运镜", "推镜", "缓推"],
    name: { zh: "缓推镜头", en: "Slow push-in" },
    prompt: { zh: "镜头极缓慢地推近人物", en: "camera slowly pushes in on the subject" },
    layer: "element" as const,
    dimension: "D3" as const,
    prompt_injection_allowed: true as const,
    lifecycle: "active" as const,
    version: "0.1.0",
    support: { kling: "native" as const },
  },
];

/** Builds a registry combining starter, optional local bundle and C2 supplemental elements (existing IDs win). */
export function createC2LexiconRegistry(localBundle?: LexiconBundleInput): LexiconRegistry {
  const baseElements = localBundle ? mergeLocalWithStarterBundle(localBundle).elements : STARTER_LEXICON_BUNDLE.elements;
  const existingIds = new Set(baseElements.map((el) => el.id));
  const extra = C2_SUPPLEMENTAL_ELEMENTS.filter((el) => !existingIds.has(el.id));
  const base = localBundle ? mergeLocalWithStarterBundle(localBundle) : STARTER_LEXICON_BUNDLE;
  return createLexiconRegistry({ ...base, elements: [...baseElements, ...extra] });
}

/* -------------------------------------------------------------------------- */
/* T17 core acceptance fixture: three-shot umbrella handover                   */
/* -------------------------------------------------------------------------- */

/** Fixed deterministic T17 project: 甲 right-hand umbrella -> 乙 left-hand receive -> 乙 look back. */
export function buildUmbrellaHandoverProject(): Project {
  const createdAt = "2026-12-25T00:00:00.000Z";
  const sharedSceneElements = [
    "D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns",
    "D2.TIME.NIGHT.rain",
    "D2.TIME.WEATHER.RAIN.drizzle",
  ];
  const base = {
    id: "proj-umbrella-handover",
    name: { zh: "三镜递伞", en: "Three-Shot Umbrella Handover" },
    version: "0.1.0",
    episodes: [{ id: "ep-1", name: { zh: "第一集", en: "Episode 1" }, order: 0, narrativeSceneIds: ["ns-handover", "ns-lookback"] }],
    locations: [
      {
        id: "loc-alley",
        name: { zh: "雨夜石巷", en: "Rainy Night Stone Alley" },
        elements: ["D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns", "D2.TIME.NIGHT.rain"],
        layout: { width: 12, depth: 30, rain: "steady" },
      },
    ],
    narrativeScenes: [
      { id: "ns-handover", name: { zh: "递伞", en: "Handover" }, order: 0, locationId: "loc-alley", episodeId: "ep-1", storyOrder: "linear" },
      { id: "ns-lookback", name: { zh: "回望", en: "Look Back" }, order: 1, locationId: "loc-alley", episodeId: "ep-1", storyOrder: "flashback", continuityFromSceneId: "ns-handover" },
    ],
    characters: [
      { id: "char-a", name: { zh: "甲", en: "A" }, elements: ["D1.ROLE.HUMAN.AGE.young_adult", "D1.LOOK.OUTFIT_SEASON.raincoat"], refs: [] },
      { id: "char-b", name: { zh: "乙", en: "B" }, elements: ["D1.ROLE.HUMAN.AGE.young_adult", "D1.LOOK.OUTFIT_SEASON.raincoat"], refs: [] },
    ],
    scenes: [
      {
        id: "scene-alley",
        name: { zh: "雨夜石巷", en: "Rainy Alley" },
        elements: sharedSceneElements,
      },
    ],
    shots: [
      {
        id: "shot-1",
        name: { zh: "镜 1：甲右手持伞", en: "Shot 1: A Holds Umbrella Right Hand" },
        episodeId: "ep-1",
        narrativeSceneId: "ns-handover",
        elements: [
          "D1.LOOK.PROP_HAND.umbrella",
          ...sharedSceneElements,
          "D1.LOOK.OUTFIT_SEASON.raincoat",
          "D3.MOVE.DOLLY.push_slow",
        ],
        characterPackIds: ["char-a", "char-b"],
        sceneSpecId: "scene-alley",
        freeText: { zh: "甲右手持伞，将伞递向乙", en: "A holds the umbrella in the right hand and extends it toward B" },
        specs: { input_mode: "t2v", aspect_ratio: "16:9", duration_and_fps: { duration_sec: 4, fps: 24 } },
        durationSec: 4,
        targetModel: "kling",
        keyframes: [{ timeSec: 0, promptNote: "[camera] 起始" }],
        assetVersions: { "asset-a": "asset-a@v1", "asset-b": "asset-b@v1", "asset-umbrella": "asset-umbrella@v1", "asset-rain": "asset-rain@v1" },
        assetStateOverrides: {
          "asset-a": { holdingHand: "right", holdingPropId: "umbrella", gazeDirection: "partner" },
        },
      },
      {
        id: "shot-2",
        name: { zh: "镜 2：乙左手接伞", en: "Shot 2: B Receives Umbrella Left Hand" },
        episodeId: "ep-1",
        narrativeSceneId: "ns-handover",
        elements: [
          "D1.LOOK.PROP_HAND.umbrella",
          ...sharedSceneElements,
          "D1.LOOK.OUTFIT_SEASON.raincoat",
          "D3.SHOT.STD.medium",
        ],
        characterPackIds: ["char-a", "char-b"],
        sceneSpecId: "scene-alley",
        freeText: { zh: "乙左手接住雨伞，甲松开右手", en: "B receives the umbrella with the left hand while A releases the right hand" },
        specs: { input_mode: "t2v", aspect_ratio: "16:9", duration_and_fps: { duration_sec: 4, fps: 24 } },
        durationSec: 4,
        targetModel: "kling",
        keyframes: [{ timeSec: 0, promptNote: "[camera] 交接" }],
        assetVersions: { "asset-a": "asset-a@v1", "asset-b": "asset-b@v1", "asset-umbrella": "asset-umbrella@v1", "asset-rain": "asset-rain@v1" },
        assetStateOverrides: {
          "asset-a": { holdingHand: "none", gazeDirection: "partner" },
          "asset-b": { holdingHand: "left", holdingPropId: "umbrella", gazeDirection: "partner" },
        },
      },
      {
        id: "shot-3",
        name: { zh: "镜 3：乙持伞回望", en: "Shot 3: B Holds Umbrella and Looks Back" },
        episodeId: "ep-1",
        narrativeSceneId: "ns-lookback",
        elements: [
          "D1.LOOK.PROP_HAND.umbrella",
          ...sharedSceneElements,
          "D1.LOOK.OUTFIT_SEASON.raincoat",
          "D1.ACT.BODY.HEAD.look_back",
          "D3.SHOT.STD.close_up",
        ],
        characterPackIds: ["char-b"],
        sceneSpecId: "scene-alley",
        freeText: { zh: "乙左手持伞回头望向镜头方向", en: "B holds the umbrella in the left hand and looks back toward the camera direction" },
        specs: { input_mode: "t2v", aspect_ratio: "16:9", duration_and_fps: { duration_sec: 4, fps: 24 } },
        durationSec: 4,
        targetModel: "kling",
        keyframes: [{ timeSec: 0, promptNote: "[camera] 回望反打" }],
        assetVersions: { "asset-b": "asset-b@v1", "asset-umbrella": "asset-umbrella@v1", "asset-rain": "asset-rain@v1" },
        assetStateOverrides: {
          "asset-b": { holdingHand: "left", holdingPropId: "umbrella", gazeDirection: "to_camera" },
        },
      },
    ],
    timeline: {
      fps: 24,
      aspectRatio: "16:9",
      timebase: { fps: 24, unit: "rational" as const, ticksPerSecond: 24000 },
      tracks: [
        { index: 0, kind: "clip" as const, label: "片段" },
        { index: 1, kind: "action" as const, label: "动作" },
        { index: 2, kind: "camera" as const, label: "相机" },
        { index: 3, kind: "audio" as const, label: "声音" },
        { index: 4, kind: "subtitle" as const, label: "字幕" },
      ],
      clips: [
        { shotId: "shot-1", startSec: 0, durationSec: 4, inSec: 0, outSec: 4, speed: 1, interpolation: "linear" as const, volume: 1, colorGrade: "rain_cool", transitionOut: "cut" },
        { shotId: "shot-2", startSec: 4, durationSec: 4, inSec: 0, outSec: 4, speed: 1, interpolation: "linear" as const, volume: 1, colorGrade: "rain_cool", transitionIn: "cut", transitionOut: "cut" },
        { shotId: "shot-3", startSec: 8, durationSec: 4, inSec: 0, outSec: 4, speed: 1, interpolation: "smooth" as const, volume: 1, colorGrade: "rain_cool", transitionIn: "cut" },
      ],
    },
    assetVersions: [
      { id: "asset-a@v1", assetId: "asset-a", assetKind: "character" as const, version: "v1", createdAt, elements: ["D1.ROLE.HUMAN.AGE.young_adult"], startState: { holdingHand: "right", holdingPropId: "umbrella" }, endState: { holdingHand: "none" } },
      { id: "asset-a@v2", assetId: "asset-a", assetKind: "character" as const, version: "v2", createdAt, parentVersionId: "asset-a@v1", elements: ["D1.ROLE.HUMAN.AGE.young_adult"], startState: { holdingHand: "right", holdingPropId: "umbrella" }, endState: { holdingHand: "none" } },
      { id: "asset-b@v1", assetId: "asset-b", assetKind: "character" as const, version: "v1", createdAt, elements: ["D1.ROLE.HUMAN.AGE.young_adult"], startState: { holdingHand: "left", holdingPropId: "umbrella" }, endState: { holdingHand: "left", holdingPropId: "umbrella", gazeDirection: "to_camera" } },
      { id: "asset-b@v2", assetId: "asset-b", assetKind: "character" as const, version: "v2", createdAt, parentVersionId: "asset-b@v1", elements: ["D1.ROLE.HUMAN.AGE.young_adult"], startState: { holdingHand: "left", holdingPropId: "umbrella" }, endState: { holdingHand: "left", holdingPropId: "umbrella", gazeDirection: "to_camera" } },
      { id: "asset-umbrella@v1", assetId: "asset-umbrella", assetKind: "prop" as const, version: "v1", createdAt, elements: ["D1.LOOK.PROP_HAND.umbrella"], startState: { propOwnerId: "asset-a" }, endState: { propOwnerId: "asset-b" } },
      { id: "asset-rain@v1", assetId: "asset-rain", assetKind: "environment" as const, version: "v1", createdAt, elements: ["D2.TIME.WEATHER.RAIN.drizzle"], environment: { rainIntensity: "steady" as const, timeOfDay: "night" } },
      { id: "asset-rain@v2", assetId: "asset-rain", assetKind: "environment" as const, version: "v2", createdAt, parentVersionId: "asset-rain@v1", elements: ["D2.TIME.WEATHER.RAIN.heavy_rain"], environment: { rainIntensity: "heavy" as const, timeOfDay: "night" } },
      { id: "asset-wardrobe@v1", assetId: "asset-wardrobe", assetKind: "wardrobe" as const, version: "v1", createdAt, elements: ["D1.LOOK.OUTFIT_SEASON.raincoat"] },
    ],
    assetDependencies: [
      { fromAssetId: "asset-b", toAssetId: "asset-umbrella", kind: "holds" as const },
      { fromAssetId: "asset-wardrobe", toAssetId: "asset-a", kind: "wears" as const },
      { fromAssetId: "asset-wardrobe", toAssetId: "asset-b", kind: "wears" as const },
    ],
  };
  return ProjectSchema.parse(base);
}

/**
 * Verifies umbrella-handover continuity across all three shots: wardrobe, rain, location
 * stay consistent and gaze/hand start-end states chain from right-hand to left-hand to look-back.
 */
export function verifyUmbrellaHandoverContinuity(project: Project): {
  readonly consistent: boolean;
  readonly checks: Readonly<Record<string, boolean>>;
  readonly issues: readonly string[];
} {
  const [s1, s2, s3] = project.shots;
  const issues: string[] = [];
  const locationOf = (shot: Shot | undefined): string | undefined => {
    const scene = project.narrativeScenes?.find((n) => n.id === shot?.narrativeSceneId);
    return scene?.locationId;
  };
  const hasElement = (shot: Shot | undefined, id: string): boolean => Boolean(shot?.elements.includes(id));
  const checks: Record<string, boolean> = {
    wardrobeConsistent: hasElement(s1, "D1.LOOK.OUTFIT_SEASON.raincoat") && hasElement(s2, "D1.LOOK.OUTFIT_SEASON.raincoat") && hasElement(s3, "D1.LOOK.OUTFIT_SEASON.raincoat"),
    rainConsistent: [s1, s2, s3].every((s) => hasElement(s, "D2.TIME.NIGHT.rain") && hasElement(s, "D2.TIME.WEATHER.RAIN.drizzle")),
    physicalLocationConsistent: Boolean(locationOf(s1)) && locationOf(s1) === locationOf(s2) && locationOf(s2) === locationOf(s3),
    shot1RightHand: s1?.assetStateOverrides?.["asset-a"]?.holdingHand === "right",
    shot2LeftHand: s2?.assetStateOverrides?.["asset-b"]?.holdingHand === "left",
    shot3LookBackGaze: s3?.assetStateOverrides?.["asset-b"]?.gazeDirection === "to_camera" && hasElement(s3, "D1.ACT.BODY.HEAD.look_back"),
    shot3HoldsUmbrellaLeft: s3?.assetStateOverrides?.["asset-b"]?.holdingHand === "left" && s3?.assetStateOverrides?.["asset-b"]?.holdingPropId === "umbrella",
    reverseAngleStoryOrder: project.narrativeScenes?.find((n) => n.id === s3?.narrativeSceneId)?.storyOrder === "flashback",
    reverseAngleContinuity: resolveSceneContinuityPredecessor(project, s3?.narrativeSceneId ?? "").predecessorSceneId === s2?.narrativeSceneId,
    timelineOrderPreserved: project.timeline.clips.every((clip, index) => index === 0 || clip.startSec >= project.timeline.clips[index - 1]!.startSec),
  };
  for (const [key, value] of Object.entries(checks)) {
    if (!value) issues.push(key);
  }
  return { consistent: issues.length === 0, checks, issues };
}

/** Compiles all three shots and confirms D4 params stay out of prompt text. */
export function verifyUmbrellaCompileD4Isolation(project: Project, registry: LexiconRegistry) {
  const sequence = compileProjectSequenceWithSpatial(project, registry, { language: "zh" });
  const leaks: string[] = [];
  for (const shot of sequence.shots) {
    const prompt = shot.compileResult.prompt;
    for (const token of ["16:9", "24fps", "1080p", "t2v"]) {
      if (prompt.includes(token)) leaks.push(`${shot.shotId}:${token}`);
    }
    if (typeof shot.mediaTiming?.timelineStartFrame !== "number" || typeof shot.compileResult.params["timeline_start_frame"] !== "number") {
      leaks.push(`${shot.shotId}:missing-timing-param`);
    }
  }
  return { sequence, leaks, isolated: leaks.length === 0 };
}
