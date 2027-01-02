import {
  expandRecipes,
  routeModel,
  reviewRefinedPrompt,
  productionFailure,
  type CompileResult,
  type CompileInput,
} from "@zsx/compiler";
import { replayableChanges } from "./refine-review.js";
import { canonicalJson, deepFreeze, computeShotRevision } from "./generation-records.js";
import { compileProjectSequenceWithSpatial, resolveShotSpatialCompileInput } from "./shot-spatial-compile.js";
import type { LexiconRegistry } from "@zsx/lexicon";
import {
  sha256Hex,
  RefineAdoptionSchema,
  RefineRecompileResultSchema,
  type Project,
  type RefineAdoption,
  type RefineRecompileResult,
  type TargetModelId,
} from "@zsx/spec";
type RefineStructuredChanges = NonNullable<RefineAdoption["structuredChanges"]>;
type RefineRegionAnalysis = NonNullable<RefineAdoption["regionAnalysis"]>;
/* -------------------------------------------------------------------------- */
/* Types                                                                       */
/* -------------------------------------------------------------------------- */

interface ShotBaseline {
  readonly project: Project;
  readonly shotId: string;
  readonly clipId?: string | undefined;
  readonly registry: LexiconRegistry;
  readonly targetModel: TargetModelId;
  readonly language: "zh" | "en";
  readonly modelVersion?: string | undefined;
}

export interface RecompileRefinedPromptInput extends ShotBaseline {
  readonly refinedPrompt: string;
  readonly compiledAt?: string | undefined;
}

export interface RefineAdoptionProposal {
  readonly projectId: string;
  readonly clipId?: string | undefined;
  /** Transient. An explicit restore (null) differs from no selection (undefined). */
  readonly selectionAtRequest?: string | null | undefined;
  /** Deterministic versioned id: `refine:<shotId>:v<n>`. */
  readonly id: string;
  readonly version: number;
  readonly shotId: string;
  readonly createdAt: string;
  readonly source: "llm" | "manual" | "external";
  readonly targetModel?: TargetModelId | undefined;
  readonly language?: "zh" | "en" | undefined;
  readonly baselinePrompt: string;
  readonly refinedPrompt: string;
  readonly diff: string;
  readonly recompileResult: RefineRecompileResult;
  readonly valid: boolean;
  readonly blockedReasons: readonly string[];
  /** R08: fingerprint of the effective shot conditions the proposal was created against. */
  readonly baselineFingerprint?: string | undefined;
  readonly baselineShotRevision?: string | undefined;
  readonly targetModelVersion?: string | undefined;
  /** B2: structured field-level changes (accepted/rejected/locked/pending) for this proposal. */
  readonly structuredChanges?: RefineStructuredChanges | undefined;
  /** B2: region analysis separating record evidence, inference and user goals. */
  readonly regionAnalysis?: RefineRegionAnalysis | undefined;
}

export interface CreateRefineAdoptionProposalInput extends ShotBaseline {
  readonly baselinePrompt: string;
  readonly refinedPrompt: string;
  readonly source: "llm" | "manual" | "external";
  readonly createdAt?: string | undefined;
  readonly now?: string | undefined;
  /** R08: fingerprint of the effective shot conditions at proposal time (computed when omitted). */
  readonly baselineFingerprint?: string | undefined;
  readonly baselineShotRevision?: string | undefined;
  readonly structuredChanges?: RefineStructuredChanges | undefined;
  readonly regionAnalysis?: RefineRegionAnalysis | undefined;
}

export interface AdoptRefineProposalOptions {
  readonly adoptedAt?: string | undefined;
  /** R08: fingerprint the user explicitly reconfirmed; must match the proposal baseline. */
  readonly confirmedBaselineFingerprint?: string | undefined;
}

export type AdoptRefineProposalResult =
  | {
      readonly ok: true;
      readonly project: Project;
      readonly adoption: RefineAdoption;
    }
  | {
      readonly ok: false;
      readonly project: Project;
      readonly reasons: readonly string[];
    };

export interface RecordRefineAdoptionInput extends CreateRefineAdoptionProposalInput {
  readonly adoptedAt?: string | undefined;
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Deterministic line-based diff (LCS) with unified-style prefixes.
 * Identical prompts yield an empty string.
 */
export function computePromptDiff(baseline: string, refined: string): string {
  if (baseline === refined) {
    return "";
  }
  const a = baseline.split("\n");
  const b = refined.split("\n");
  const n = a.length;
  const m = b.length;
  // Avoid a quadratic allocation when a long response is split into many lines.
  if (n * m > 250_000) return [...a.map(line => "- " + line), ...b.map(line => "+ " + line)].join("\n");
  const dp: number[][] = Array.from({ length: n + 1 }, () =>
    Array.from({ length: m + 1 }, () => 0),
  );
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }
  const lines: string[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      lines.push(`  ${a[i]}`);
      i += 1;
      j += 1;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      lines.push(`- ${a[i]}`);
      i += 1;
    } else {
      lines.push(`+ ${b[j]}`);
      j += 1;
    }
  }
  while (i < n) {
    lines.push(`- ${a[i]}`);
    i += 1;
  }
  while (j < m) {
    lines.push(`+ ${b[j]}`);
    j += 1;
  }
  return lines.join("\n");
}

/* -------------------------------------------------------------------------- */
/* R08: baseline binding, stale detection and active version resolution        */
/* -------------------------------------------------------------------------- */

function resolveBaseline(input: ShotBaseline) {
  const { project, shotId, clipId, language, registry, modelVersion, targetModel } = input;
  const shots = project.shots.filter(item => item.id === shotId);
  const shot = shots[0];
  if (!shot || shots.length !== 1) return undefined;
  const clips = project.timeline.clips.filter(c => clipId ? c.clipId === clipId : c.shotId === shotId);
  if (clips.length > 1 || (clipId && clips[0]?.shotId !== shotId)) return undefined;
  const { built, compileInput } = resolveShotSpatialCompileInput(project, shot, registry, {
    clipId, language,
    ...(modelVersion ? { modelVersions: { [targetModel]: modelVersion } } : {}),
  });
  return { built, compileInput, shot };
}

/** Only ordered creative inputs belong here. Clip identity and placement bind the request separately. */
export function creativeFingerprint(registry: LexiconRegistry, input: CompileInput, extra?: unknown): string {
  const routed = routeModel(expandRecipes(input, registry), registry);
  const groups = input.subjectGroups ?? [];
  const groupElements = groups.flatMap(g => [g.anchorId, ...g.traitIds ?? [], ...g.lookIds ?? [],
    ...g.actionIds ?? [], ...g.voiceIds ?? []]).map(id => id ? registry.getElement(id) : null);
  return sha256Hex(canonicalJson({
    elementIds: input.elementIds, elements: routed.elements, groupElements, groups,
    recipes: routed.recipes, recipeIds: input.recipeIds ?? [], recipeInputs: input.recipeInputs,
    specs: { ...routed.specs, id: undefined }, model: routed.model, modelVersion: routed.modelVersion,
    language: input.language, overrides: input.canonicalOverrides, protectedText: input.protectedText,
    directives: input.spatialDirectives, firstFrameShotHint: input.firstFrameShotHint, extra,
  }));
}

export function computeRefineBaselineFingerprint(input: ShotBaseline): string {
  const resolved = resolveBaseline(input);
  if (!resolved) return "";
  const { shot, built, compileInput } = resolved;
  const { project } = input;
  const assets = new Set([...(shot.characterPackIds ?? []), shot.sceneSpecId,
    ...(project.canvasBindings?.edges ?? []).filter(e => e.target === shot.id).map(e => e.source)]);
  const versions = new Set(Object.values(shot.assetVersions ?? {}));
  return creativeFingerprint(input.registry, compileInput, {
    dialogue: shot.dialogue, freeText: shot.freeText, keyframes: shot.keyframes,
    camera: shot.cameraPath, blocking: shot.stageBlocking, control: built.controlPack,
    layers: shot.semanticLayers?.filter(layer => !layer.hidden),
    versions: shot.assetVersions, overrides: shot.assetStateOverrides,
    pinned: project.assetVersions?.filter(v => versions.has(v.id)),
    cards: project.characters.filter(c => assets.has(c.id)).map(c => [c.id, c.version]),
    sources: project.canvasBindings?.assets.filter(a => assets.has(a.id))
      .map(a => [a.id, a.version, a.sha256, a.license_status]),
  });
}

export function isRefineAdoptionStale(
  adoption: Pick<RefineAdoption, "baselineFingerprint">,
  liveFingerprint: string,
): boolean {
  return !liveFingerprint || !adoption.baselineFingerprint || adoption.baselineFingerprint !== liveFingerprint;
}

/** A single-shot choice cannot silently authorize a different placement. */
function hasClipSelection(project: Project, shotId: string, clipId: string): boolean {
  return Object.hasOwn(project.refineClipSelection ?? {}, clipId) ||
    project.timeline.clips.filter(clip => clip.shotId === shotId).length > 1;
}

export function refineSelectionId(project: Project, shotId: string, clipId?: string): string | null | undefined {
  return clipId && hasClipSelection(project, shotId, clipId)
    ? project.refineClipSelection?.[clipId] : project.refineSelection?.[shotId];
}

export function chooseRefinement(project: Project, shotId: string, clipId: string | undefined, id: string | null): Project {
  return clipId && hasClipSelection(project, shotId, clipId)
    ? { ...project, refineClipSelection: { ...project.refineClipSelection, [clipId]: id } }
    : { ...project, refineSelection: { ...project.refineSelection, [shotId]: id } };
}

/** A history item cannot choose itself. Recheck imported selections against the actual final text. */
export function resolveActiveRefineAdoption(input: ShotBaseline): {
  readonly adoption?: RefineAdoption | undefined;
  readonly reviewed?: CompileResult | undefined;
  readonly stale: boolean;
  readonly liveFingerprint: string;
} {
  const { project, shotId } = input;
  const liveFingerprint = computeRefineBaselineFingerprint(input);
  const clipId = input.clipId ?? project.timeline.clips.find(c => c.shotId === shotId)?.clipId;
  const id = refineSelectionId(project, shotId, clipId);
  if (!id) return { stale: id === undefined && !!getLatestRefineAdoption(project, shotId), liveFingerprint };
  const matches = project.refineAdoptions?.filter(a => a.shotId === shotId && a.id === id);
  const active = matches?.length === 1 ? matches[0] : undefined;
  if (!active || active.clipId !== clipId || active.needsReconfirm || isRefineAdoptionStale(active, liveFingerprint) ||
      active.usedVersion !== id || !active.recompileResult.valid ||
      active.recompileResult.prompt !== active.refinedPrompt || active.language !== input.language ||
      active.targetModel !== input.targetModel) return { stale: true, liveFingerprint };
  const resolved = resolveBaseline(input);
  if (!resolved || !active.refinedPrompt.trim()) return { stale: true, liveFingerprint };
  const reviewed = reviewRefinedPrompt(input.registry, resolved.compileInput, active.refinedPrompt);
  if (productionFailure(reviewed) || reviewed.model !== input.targetModel || reviewed.prompt !== active.refinedPrompt) {
    return { stale: true, liveFingerprint };
  }
  return { adoption: active, reviewed, stale: false, liveFingerprint };
}

/** Keep an invalidated selection inactive even when the user later undoes a creative edit. */
export function retireChangedSelections(previous: Project, next: Project, registry: LexiconRegistry): Project {
  if (previous.id !== next.id) return next;
  let result = next;
  for (const key of ["refineSelection", "refineClipSelection"] as const) {
    for (const [target, id] of Object.entries(next[key] ?? {})) {
      if (!id || previous[key]?.[target] !== id) continue;
      const item = next.refineAdoptions?.find(a => a.id === id);
      const fingerprint = item?.targetModel && item.language && item.shotId
        ? computeRefineBaselineFingerprint({
            project: next, registry, shotId: item.shotId, clipId: item.clipId, targetModel: item.targetModel,
            language: item.language, modelVersion: item.targetModelVersion,
          }) : undefined;
      if (!fingerprint || item?.baselineFingerprint !== fingerprint ||
          (key === "refineClipSelection" ? item.clipId !== target :
            item.shotId !== target || next.timeline.clips.filter(clip => clip.shotId === target).length > 1)) {
        result = { ...result, [key]: { ...result[key], [target]: null } };
      }
    }
  }
  return result;
}

/** All delivery surfaces share the same compiled placements and explicitly selected revisions. */
export function compileDeliverySequence(project: Project, registry: LexiconRegistry,
  options: { language: "zh" | "en"; modelVersions: Record<string, string> }) {
  const sequence = compileProjectSequenceWithSpatial(project, registry, options);
  const shots = sequence.shots.map(item => {
    if ((!project.refineSelection?.[item.shotId] && !(item.clipId && project.refineClipSelection?.[item.clipId])) ||
        productionFailure(item.compileResult)) return item;
    const { adoption, reviewed } = resolveActiveRefineAdoption({
      project, registry, shotId: item.shotId, clipId: item.clipId, language: options.language,
      targetModel: item.targetModel, modelVersion: item.modelVersion,
    });
    return adoption && reviewed ? { ...item, refineAdoptionId: adoption.id,
      compileResult: { ...item.compileResult, prompt: reviewed.prompt, warnings: reviewed.warnings } } : item;
  });
  return { ...sequence, shots };
}

/** Pure text has no reliable semantic offsets. Show the actual rendered version before acceptance. */
export function candidatePreview(result: CompileResult, raw: string) {
  const reasons = [...result.blocked.map(i => i.ruleId + " · " + i.message),
    ...(result.productionIssues ?? []).map(i => i.code + " · " + i.message)];
  const warnings = result.warnings.map(issue => issue.code + " · " + issue.message);
  return { prompt: reasons.length ? raw : result.prompt, reasons, warnings, requiresConfirmation: true };
}

/** Rebinds a stale proposal to the current baseline after explicit user reconfirmation. */
export function rebindRefineProposal(
  proposal: RefineAdoptionProposal,
  input: {
    readonly project: Project;
    readonly shotId: string;
    readonly clipId?: string | undefined;
    readonly registry: LexiconRegistry;
    readonly baselinePrompt: string;
    readonly targetModel: TargetModelId;
    readonly language: "zh" | "en";
    readonly modelVersion?: string | undefined;
    readonly now?: string | undefined;
  },
): RefineAdoptionProposal {
  return createRefineAdoptionProposal({
    project: input.project,
    shotId: input.shotId,
    registry: input.registry,
    baselinePrompt: input.baselinePrompt,
    clipId: input.clipId,
    refinedPrompt: proposal.refinedPrompt,
    source: proposal.source,
    targetModel: input.targetModel,
    language: input.language,
    ...(input.modelVersion !== undefined ? { modelVersion: input.modelVersion } : {}),
    ...(input.now !== undefined ? { now: input.now } : {}),
    createdAt: proposal.createdAt,
  });
}

/* -------------------------------------------------------------------------- */
/* Deterministic recompile (compiler is the sole verdict authority)            */
/* -------------------------------------------------------------------------- */

/** Review the replacement once. The complete draft is never appended to its own prompt. */
export function recompileRefinedPrompt(input: RecompileRefinedPromptInput): RefineRecompileResult {
  const resolved = resolveBaseline(input);
  if (!resolved) {
    return { prompt: "", valid: false, blocked: [{ ruleId: "REFINE_TARGET_MISSING",
      message: "Select a unique shot and clip." }], warnings: [] };
  }
  const trimmed = input.refinedPrompt.trim();
  const compiled = reviewRefinedPrompt(input.registry, resolved.compileInput, trimmed);
  const blocked = [
    ...compiled.blocked.map(issue => ({ ruleId: issue.ruleId, message: issue.message })),
    ...(compiled.productionIssues ?? []).map(issue => ({ ruleId: issue.code, message: issue.message })),
  ];
  if (compiled.model !== input.targetModel) {
    blocked.push({ ruleId: "REFINE_TARGET_CHANGED", message: "Review the final routed model." });
  }
  const warnings = compiled.warnings.map((warning) => ({
    code: warning.code,
    message: warning.message,
  }));

  if (trimmed.length === 0) {
    blocked.unshift({
      ruleId: "REFINED_PROMPT_EMPTY",
      message: "Refined prompt is empty; an empty proposal cannot be adopted.",
    });
  }

  const valid = blocked.length === 0 && !!compiled.prompt.trim();
  const result: RefineRecompileResult = {
    prompt: valid ? compiled.prompt : "",
    valid,
    blocked,
    warnings,
    ...(input.compiledAt !== undefined ? { compiledAt: input.compiledAt } : {}),
  };
  return deepFreeze(RefineRecompileResultSchema.parse(result));
}

/* -------------------------------------------------------------------------- */
/* Proposal creation and versioning                                            */
/* -------------------------------------------------------------------------- */

const VERSION_SUFFIX = /:v(\d+)$/;

export function getRefineAdoptionVersion(id: string): number | undefined {
  const match = VERSION_SUFFIX.exec(id);
  return match ? Number(match[1]) : undefined;
}

export function listRefineAdoptions(project: Project, shotId?: string): RefineAdoption[] {
  const adoptions = project.refineAdoptions ?? [];
  return shotId === undefined
    ? [...adoptions]
    : adoptions.filter((adoption) => adoption.shotId === shotId);
}

export function getLatestRefineAdoption(
  project: Project,
  shotId?: string,
): RefineAdoption | undefined {
  const adoptions = listRefineAdoptions(project, shotId);
  return adoptions[adoptions.length - 1];
}

/** Next deterministic version number for a shot's refinement adoptions (`v1`, `v2`, ...). */
export function nextRefineVersion(project: Project, shotId: string): number {
  let highest = 0;
  for (const adoption of project.refineAdoptions ?? []) {
    if (adoption.shotId !== shotId) {
      continue;
    }
    const parsed = getRefineAdoptionVersion(adoption.id);
    if (parsed !== undefined) {
      highest = Math.max(highest, parsed);
    }
  }
  return highest + 1;
}

/**
 * Builds a candidate refinement adoption from LLM/manual/external output.
 * Nothing is persisted: the LLM output remains a proposal until the deterministic
 * recompile passes and a user explicitly adopts it.
 */
export function createRefineAdoptionProposal(
  input: CreateRefineAdoptionProposalInput,
): RefineAdoptionProposal {
  if (!input.clipId) {
    const placements = input.project.timeline.clips.filter(c => c.shotId === input.shotId);
    if (placements.length === 1 && placements[0]?.clipId) input = { ...input, clipId: placements[0].clipId };
  }
  const createdAt = input.createdAt ?? input.now ?? new Date().toISOString();
  const compiledAt = input.now ?? createdAt;
  const version = nextRefineVersion(input.project, input.shotId);
  const id = `refine:${input.shotId}:v${version}`;
  const recompileResult = recompileRefinedPrompt({ ...input, compiledAt });
  const refinedPrompt = recompileResult.valid ? recompileResult.prompt : input.refinedPrompt.trim();
  const diff = computePromptDiff(input.baselinePrompt, refinedPrompt);
  const blockedReasons = recompileResult.blocked.map(issue => issue.ruleId + ": " + issue.message);
  const baselineFingerprint = computeRefineBaselineFingerprint(input);
  if (!baselineFingerprint || (input.baselineFingerprint && input.baselineFingerprint !== baselineFingerprint)) {
    blockedReasons.push("REFINE_BASELINE_CHANGED");
  }
  const shot = input.project.shots.find(item => item.id === input.shotId);
  const baselineShotRevision = shot && computeShotRevision(input.project, shot, { clipId: input.clipId });
  if (input.baselineShotRevision && baselineShotRevision !== input.baselineShotRevision) {
    blockedReasons.push("REFINE_REVISION_CHANGED");
  }
  const changes = replayableChanges(input.baselinePrompt, refinedPrompt, input.structuredChanges, input.regionAnalysis);
  const proposal: RefineAdoptionProposal = {
    projectId: input.project.id,
    selectionAtRequest: refineSelectionId(input.project, input.shotId, input.clipId),
    clipId: input.clipId,
    id,
    version,
    shotId: input.shotId,
    createdAt,
    source: input.source,
    targetModel: input.targetModel,
    language: input.language,
    baselinePrompt: input.baselinePrompt,
    refinedPrompt,
    diff,
    recompileResult,
    valid: recompileResult.valid && blockedReasons.length === 0,
    blockedReasons,
    baselineFingerprint,
    ...(baselineShotRevision !== undefined ? { baselineShotRevision } : {}),
    ...(input.modelVersion !== undefined ? { targetModelVersion: input.modelVersion } : {}),
    ...(changes ? { structuredChanges: changes } : {}),
    ...(input.regionAnalysis !== undefined ? { regionAnalysis: input.regionAnalysis } : {}),
  };
  return deepFreeze(proposal);
}

/* -------------------------------------------------------------------------- */
/* Adoption persistence                                                        */
/* -------------------------------------------------------------------------- */

function toAdoption(
  proposal: RefineAdoptionProposal,
  adoptedAt: string,
): RefineAdoption {
  return RefineAdoptionSchema.parse({
    id: proposal.id,
    shotId: proposal.shotId,
    ...(proposal.clipId ? { clipId: proposal.clipId } : {}),
    createdAt: proposal.createdAt,
    adoptedAt,
    source: proposal.source,
    ...(proposal.targetModel !== undefined ? { targetModel: proposal.targetModel } : {}),
    ...(proposal.language !== undefined ? { language: proposal.language } : {}),
    baselinePrompt: proposal.baselinePrompt,
    refinedPrompt: proposal.refinedPrompt,
    diff: proposal.diff,
    recompileResult: proposal.recompileResult,
    ...(proposal.baselineFingerprint !== undefined ? { baselineFingerprint: proposal.baselineFingerprint } : {}),
    ...(proposal.baselineShotRevision !== undefined ? { baselineShotRevision: proposal.baselineShotRevision } : {}),
    ...(proposal.targetModelVersion !== undefined ? { targetModelVersion: proposal.targetModelVersion } : {}),
    ...(proposal.structuredChanges !== undefined ? { structuredChanges: proposal.structuredChanges } : {}),
    ...(proposal.regionAnalysis !== undefined ? { regionAnalysis: proposal.regionAnalysis } : {}),
    usedVersion: proposal.id,
  });
}

/**
 * Persists a refinement adoption only when the deterministic recompile is valid.
 * Invalid proposals (e.g. D4 leaks blocked by the compiler) return `ok: false` with
 * the original project unchanged.
 */
export function adoptRefineProposal(
  project: Project,
  proposal: RefineAdoptionProposal,
  options: AdoptRefineProposalOptions = {},
): AdoptRefineProposalResult {
  const shot = project.shots.find(item => item.id === proposal.shotId);
  if (proposal.projectId !== project.id || !shot || shot.finalized || !proposal.baselineFingerprint ||
      proposal.baselineShotRevision !== computeShotRevision(project, shot, { clipId: proposal.clipId }) ||
      (proposal.valid && proposal.refinedPrompt !== proposal.recompileResult.prompt)) {
    return { ok: false, project, reasons: ["REFINE_TARGET_CHANGED"] };
  }
  if (
    proposal.baselineFingerprint !== undefined &&
    options.confirmedBaselineFingerprint !== undefined &&
    options.confirmedBaselineFingerprint !== proposal.baselineFingerprint
  ) {
    return {
      ok: false,
      project,
      reasons: ["REFINE_BASELINE_CHANGED: baseline changed after proposal creation; reconfirm before adopting."],
    };
  }
  if (!proposal.valid || proposal.recompileResult.valid !== true) {
    return {
      ok: false,
      project,
      reasons:
        proposal.blockedReasons.length > 0
          ? [...proposal.blockedReasons]
          : ["REFINED_PROMPT_INVALID: deterministic recompile did not pass."],
    };
  }
  const existing = project.refineAdoptions ?? [];
  if (existing.some((adoption) => adoption.id === proposal.id)) {
    return {
      ok: false,
      project,
      reasons: [`REFINE_ADOPTION_DUPLICATE_ID: "${proposal.id}" already exists.`],
    };
  }
  if (proposal.selectionAtRequest !== refineSelectionId(project, proposal.shotId, proposal.clipId)) {
    return { ok: false, project, reasons: ["REFINE_SELECTION_CHANGED"] };
  }
  const adoptedAt = options.adoptedAt ?? new Date().toISOString();
  const adoption = deepFreeze(toAdoption(proposal, adoptedAt));
  return {
    ok: true,
    project: {
      ...chooseRefinement(project, proposal.shotId, proposal.clipId, adoption.id),
      refineAdoptions: [...existing, adoption],
    },
    adoption,
  };
}

/**
 * Convenience pipeline: builds a proposal from LLM/manual output, runs the
 * deterministic recompile, and adopts it only when valid.
 */
export function recordRefineAdoption(
  project: Project,
  input: RecordRefineAdoptionInput,
): AdoptRefineProposalResult {
  const proposal = createRefineAdoptionProposal(input);
  return adoptRefineProposal(project, proposal, {
    adoptedAt: input.adoptedAt, confirmedBaselineFingerprint: computeRefineBaselineFingerprint({ ...input, project }),
  });
}

/** Deep-clones persisted refine adoptions for archive/save round-trips. */
export function cloneRefineAdoptions(project: Project): RefineAdoption[] {
  return (project.refineAdoptions ?? []).map((adoption) =>
    RefineAdoptionSchema.parse(structuredClone(adoption)),
  );
}
