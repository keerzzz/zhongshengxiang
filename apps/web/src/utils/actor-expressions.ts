import {
  buildShotCompileInput,
  resolveSubjectGroupActorBindings,
  type ActorIdentityCandidate,
  type SubjectGroupActorBindingEntry,
  type SubjectGroupInput,
} from "@zsx/compiler";
import type { LexiconRegistry } from "@zsx/lexicon";
import type { CharacterPack, Project, Shot, ShotSubjectGroup } from "@zsx/spec";
import type { ActorExpressionInput, StageActor } from "@zsx/stage3d/headless";

/**
 * Clones a readonly compiler `SubjectGroupInput` into a mutable `ShotSubjectGroup`
 * safe for persistence inside `Shot.subjectGroups`.
 */
export function toMutableShotSubjectGroup(group: SubjectGroupInput): ShotSubjectGroup {
  return {
    id: group.id,
    ...(group.actorId !== undefined ? { actorId: group.actorId } : {}),
    ...(group.characterPackId !== undefined ? { characterPackId: group.characterPackId } : {}),
    ...(group.expressionMode !== undefined ? { expressionMode: group.expressionMode } : {}),
    ...(group.anchorId !== undefined ? { anchorId: group.anchorId } : {}),
    ...(group.traitIds !== undefined ? { traitIds: [...group.traitIds] } : {}),
    ...(group.lookIds !== undefined ? { lookIds: [...group.lookIds] } : {}),
    ...(group.actionIds !== undefined ? { actionIds: [...group.actionIds] } : {}),
    ...(group.voiceIds !== undefined ? { voiceIds: [...group.voiceIds] } : {}),
  };
}

/**
 * Materializes a shot's existing effective subject groups (whether explicit on
 * `shot.subjectGroups`, linked via `shot.characterPackIds`, or connected via
 * `project.canvasBindings` subject edges) by delegating to `@zsx/compiler`'s
 * `buildShotCompileInput`, so appending new subject groups never drops existing
 * character-pack or canvas-edge attribution.
 */
export function resolveExistingSubjectGroupsForAppend(
  project: Project,
  shot: Shot,
  registry: LexiconRegistry,
): ShotSubjectGroup[] {
  if (shot.subjectGroups && shot.subjectGroups.length > 0) {
    return shot.subjectGroups.map((g) => toMutableShotSubjectGroup(g));
  }
  const built = buildShotCompileInput(project, shot, registry);
  return built.effectiveSubjectGroups.map((g) => toMutableShotSubjectGroup(g));
}

/** A3: non-human subjects (animals/objects/robots/fantasy/creatures) must not inherit humanoid defaults. */
export function isHumanSubjectPack(
  pack: Pick<CharacterPack, "elements"> | undefined,
): boolean {
  if (!pack) return true;
  const roleIds = pack.elements.filter((id) => id.startsWith("D1.ROLE."));
  if (roleIds.length === 0) return true;
  if (roleIds.some((id) => id.startsWith("D1.ROLE.HUMAN."))) return true;
  if (roleIds.some((id) => id.startsWith("D1.ROLE.GROUP.RELATION.") || id.startsWith("D1.ROLE.GROUP.FORMATION."))) {
    return true;
  }
  return false;
}

/**
 * Resolves preview body defaults: human packs keep caller-supplied adult/human defaults;
 * non-human packs get an explicit non-humanoid preview flag instead of adult human age/skin defaults.
 */
export function resolveActorPreviewDefaults(
  pack: Pick<CharacterPack, "elements" | "vrmParams"> | undefined,
  humanDefault: {
    readonly ageStage: "child" | "teen" | "adult" | "elder";
    readonly heightMeters: number;
    readonly shoulderRatio?: number | undefined;
    readonly bodyMassRatio?: number | undefined;
    readonly vrmUrl?: string | undefined;
  },
): { readonly bodyParams: typeof humanDefault; readonly nonHuman: boolean } {
  if (isHumanSubjectPack(pack) || pack?.vrmParams === undefined) {
    return { bodyParams: humanDefault, nonHuman: false };
  }
  return { bodyParams: pack.vrmParams, nonHuman: true };
}

export interface DerivedGroupExpressionRow {
  readonly groupIndex: number;
  readonly groupId: string;
  readonly actorId?: string | undefined;
  readonly characterPackId?: string | undefined;
  readonly expressionIds: readonly string[];
  readonly source: "shot_group" | "character_pack";
  readonly binding: SubjectGroupActorBindingEntry<ActorIdentityCandidate>;
}

export interface DerivedShotExpressions {
  /** Read-only per-actor expression map keyed by `actor.id` for `Stage3DViewport`. */
  readonly actorExpressions: Readonly<Record<string, ActorExpressionInput>>;
  /** Per-group provenance and binding status rows for the Inspector UI. */
  readonly groupRows: readonly DerivedGroupExpressionRow[];
  /** Per-group binding resolution entries from `@zsx/compiler`. */
  readonly bindingEntries: readonly SubjectGroupActorBindingEntry<ActorIdentityCandidate>[];
  /** Registered `D1.ACT.EXPR.*` IDs present in `built.elementIds` with no owning effective group. */
  readonly unassignedExpressionIds: readonly string[];
  /** Registered `D1.ACT.EXPR.*` IDs still entering `built.elementIds` from linked character packs after explicit group override. */
  readonly packInheritedInFlatIds: readonly string[];
  /** Whether the shot currently uses explicit non-empty `subjectGroups`. */
  readonly hasExplicitGroups: boolean;
}

function collectRegisteredExpressionIdsFromIds(
  rawIds: readonly string[],
  registry: LexiconRegistry,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const rawId of rawIds) {
    const el = registry.getElement(rawId);
    if (el && el.id.startsWith("D1.ACT.EXPR.") && !seen.has(el.id)) {
      seen.add(el.id);
      out.push(el.id);
    }
  }
  return out;
}

/**
 * Collects canonical registered `D1.ACT.EXPR.*` IDs from all slots of a subject group,
 * mirroring `@zsx/compiler`'s `guardrails.ts` slot traversal.
 */
export function collectGroupExpressionIds(
  group: SubjectGroupInput,
  registry: LexiconRegistry,
): string[] {
  return collectRegisteredExpressionIdsFromIds(
    [
      ...(group.anchorId ? [group.anchorId] : []),
      ...(group.traitIds ?? []),
      ...(group.lookIds ?? []),
      ...(group.actionIds ?? []),
      ...(group.voiceIds ?? []),
    ],
    registry,
  );
}

/**
 * Derives read-only per-actor facial expression preview inputs strictly from
 * `compileShotWithSpatial(...).built.effectiveSubjectGroups` and `@zsx/compiler`'s
 * `resolveSubjectGroupActorBindings`. Never infers identity by name, index, or X/Z position.
 */
export function deriveActorExpressionsForShot(params: {
  readonly shot: Pick<Shot, "subjectGroups" | "characterPackIds">;
  readonly effectiveSubjectGroups: readonly SubjectGroupInput[];
  readonly flatElementIds: readonly string[];
  readonly stageActors: readonly Pick<StageActor, "id" | "characterPackId">[];
  readonly characters: readonly Pick<CharacterPack, "id" | "elements">[];
  readonly registry: LexiconRegistry;
  readonly language?: "zh" | "en" | undefined;
}): DerivedShotExpressions {
  const {
    shot,
    effectiveSubjectGroups,
    flatElementIds,
    stageActors,
    characters,
    registry,
    language = "zh",
  } = params;

  const hasExplicitGroups = Boolean(shot.subjectGroups && shot.subjectGroups.length > 0);
  const candidates: ActorIdentityCandidate[] = stageActors.map((actor) => ({
    actorId: actor.id,
    ...(actor.characterPackId !== undefined ? { characterPackId: actor.characterPackId } : {}),
  }));

  const resolution = resolveSubjectGroupActorBindings(effectiveSubjectGroups, candidates, {
    language,
  });

  const actorExpressions: Record<string, ActorExpressionInput> = Object.create(null) as Record<
    string,
    ActorExpressionInput
  >;
  const groupRows: DerivedGroupExpressionRow[] = [];
  const ownedExprIds = new Set<string>();

  for (let i = 0; i < effectiveSubjectGroups.length; i += 1) {
    const group = effectiveSubjectGroups[i]!;
    const exprIds = collectGroupExpressionIds(group, registry);
    for (const id of exprIds) {
      ownedExprIds.add(id);
    }
    const binding = resolution.entries[i]!;
    const source: "shot_group" | "character_pack" = hasExplicitGroups
      ? "shot_group"
      : "character_pack";

    groupRows.push({
      groupIndex: i,
      groupId: group.id,
      ...(group.actorId !== undefined ? { actorId: group.actorId } : {}),
      ...(group.characterPackId !== undefined ? { characterPackId: group.characterPackId } : {}),
      expressionIds: exprIds,
      source,
      binding,
    });

    // A3: clear/neutral modes must never drive the 3D avatar expression preset.
    const matchedActor = resolution.actorByGroupIndex.get(i);
    if (matchedActor && exprIds.length > 0 && group.expressionMode !== "clear" && group.expressionMode !== "neutral") {
      const existing = Object.prototype.hasOwnProperty.call(actorExpressions, matchedActor.actorId)
        ? actorExpressions[matchedActor.actorId]
        : undefined;
      if (existing) {
        const merged = Array.from(new Set([...existing.expressionIds, ...exprIds]));
        actorExpressions[matchedActor.actorId] = {
          expressionIds: merged,
          source: existing.source,
        };
      } else {
        actorExpressions[matchedActor.actorId] = {
          expressionIds: exprIds,
          source,
        };
      }
    }
  }

  const linkedPackExprIds = new Set<string>();
  const packIdByActorId = new Map<string, string>();
  for (const actor of stageActors) {
    if (actor.id && actor.characterPackId && characters.some((c) => c.id === actor.characterPackId)) {
      packIdByActorId.set(actor.id, actor.characterPackId);
    }
  }
  const resolveGroupPackId = (g: SubjectGroupInput): string | undefined =>
    g.characterPackId ??
    (g.actorId !== undefined ? packIdByActorId.get(g.actorId) : undefined) ??
    (g.actorId !== undefined && characters.some((c) => c.id === g.actorId) ? g.actorId : undefined) ??
    (characters.some((c) => c.id === g.id) ? g.id : undefined);
  // When any group on a pack inherits, keep linked pack expressions visible for that pack.
  const inheritingPackIds = new Set<string>();
  for (const g of effectiveSubjectGroups) {
    if (g.expressionMode === "clear" || g.expressionMode === "neutral" || g.expressionMode === "override") continue;
    const packId = resolveGroupPackId(g);
    if (packId) inheritingPackIds.add(packId);
  }
  // A3: when a pack is referenced only by clear/neutral/override groups, its default
  // expressions are suppressed from effective flat input and must not be flagged as leaked.
  const suppressedPackExpressionIds = new Set<string>();
  for (const g of effectiveSubjectGroups) {
    if (g.expressionMode !== "clear" && g.expressionMode !== "neutral" && g.expressionMode !== "override") continue;
    const packId = resolveGroupPackId(g);
    const pack = packId ? characters.find((c) => c.id === packId) : undefined;
    if (!pack) continue;
    if (inheritingPackIds.has(pack.id)) continue;
    for (const id of collectRegisteredExpressionIdsFromIds(pack.elements, registry)) {
      suppressedPackExpressionIds.add(id);
    }
  }
  const linkedPackIds = new Set<string>([
    ...(shot.characterPackIds ?? []),
    ...effectiveSubjectGroups
      .map((g) => resolveGroupPackId(g))
      .filter((id): id is string => typeof id === "string" && id.length > 0),
  ]);
  for (const packId of linkedPackIds) {
    const pack = characters.find((c) => c.id === packId);
    if (!pack) continue;
    for (const id of collectRegisteredExpressionIdsFromIds(pack.elements, registry)) {
      linkedPackExprIds.add(id);
    }
  }

  const flatExprIds = collectRegisteredExpressionIdsFromIds(flatElementIds, registry);
  const unassignedExpressionIds: string[] = [];
  const packInheritedInFlatIds: string[] = [];
  for (const id of flatExprIds) {
    if (ownedExprIds.has(id)) {
      continue;
    }
    if (suppressedPackExpressionIds.has(id)) {
      continue;
    }
    if (hasExplicitGroups && linkedPackExprIds.has(id)) {
      packInheritedInFlatIds.push(id);
    } else {
      unassignedExpressionIds.push(id);
    }
  }

  return {
    actorExpressions,
    groupRows,
    bindingEntries: resolution.entries,
    unassignedExpressionIds,
    packInheritedInFlatIds,
    hasExplicitGroups,
  };
}
