import {
  buildShotCompileInput,
  createCompiler,
  type CompileInput,
} from "@zsx/compiler";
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

export interface RecompileRefinedPromptInput {
  readonly project: Project;
  readonly shotId: string;
  readonly registry: LexiconRegistry;
  readonly refinedPrompt: string;
  readonly targetModel: TargetModelId;
  readonly language: "zh" | "en";
  readonly modelVersion?: string | undefined;
  readonly compiledAt?: string | undefined;
}

export interface RefineAdoptionProposal {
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

export interface CreateRefineAdoptionProposalInput {
  readonly project: Project;
  readonly shotId: string;
  readonly registry: LexiconRegistry;
  readonly baselinePrompt: string;
  readonly refinedPrompt: string;
  readonly source: "llm" | "manual" | "external";
  readonly targetModel: TargetModelId;
  readonly language: "zh" | "en";
  readonly modelVersion?: string | undefined;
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

function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      deepFreeze(item);
    }
  } else {
    for (const entry of Object.values(value as Record<string, unknown>)) {
      deepFreeze(entry);
    }
  }
  return Object.freeze(value);
}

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

/**
 * Computes a stable fingerprint of a shot's effective conditions (elements, recipes,
 * subject groups, free text, specs, target model/version and dialogue). Any change to
 * the baseline makes an older refinement proposal stale and require explicit rebind.
 */
export function computeRefineBaselineFingerprint(input: {
  readonly project: Project;
  readonly shotId: string;
  readonly registry: LexiconRegistry;
  readonly targetModel: TargetModelId;
  readonly language: "zh" | "en";
  readonly modelVersion?: string | undefined;
}): string {
  const shot = input.project.shots.find((item) => item.id === input.shotId);
  if (!shot) return "";
  const built = buildShotCompileInput(input.project, shot, input.registry, {
    language: input.language,
    ...(input.modelVersion !== undefined
      ? { modelVersions: { [input.targetModel]: input.modelVersion } }
      : {}),
  });
  const compareIds = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
  const canonical = {
    elements: [...built.compileInput.elementIds].sort(compareIds),
    recipes: [...(built.compileInput.recipeIds ?? [])].sort(compareIds),
    groups: built.effectiveSubjectGroups,
    freeText: built.compileInput.canonicalOverrides?.freeText ?? shot.freeText ?? null,
    specs: built.specs,
    targetModel: String(input.targetModel),
    modelVersion: input.modelVersion ?? null,
    language: input.language,
  };
  return sha256Hex(JSON.stringify(canonical));
}

/** True when a persisted/proposed adoption's baseline no longer matches the live shot baseline. */
export function isRefineAdoptionStale(
  adoption: Pick<RefineAdoption, "baselineFingerprint">,
  liveFingerprint: string,
): boolean {
  if (!adoption.baselineFingerprint || !liveFingerprint) return false;
  return adoption.baselineFingerprint !== liveFingerprint;
}

/**
 * Returns the active adopted refinement version for a shot, but only when its baseline
 * still matches the live shot conditions. Stale adoptions are never silently used for
 * copy/capture/export; callers must ask the user to reconfirm/rebind.
 */
export function resolveActiveRefineAdoption(input: {
  readonly project: Project;
  readonly shotId: string;
  readonly registry: LexiconRegistry;
  readonly targetModel: TargetModelId;
  readonly language: "zh" | "en";
  readonly modelVersion?: string | undefined;
}): { readonly adoption?: RefineAdoption | undefined; readonly stale: boolean; readonly liveFingerprint: string } {
  const liveFingerprint = computeRefineBaselineFingerprint(input);
  const latest = getLatestRefineAdoption(input.project, input.shotId);
  if (!latest) return { stale: false, liveFingerprint };
  if (latest.baselineFingerprint === undefined) {
    return { adoption: latest, stale: false, liveFingerprint };
  }
  const stale = isRefineAdoptionStale(latest, liveFingerprint);
  return { ...(stale ? {} : { adoption: latest }), stale, liveFingerprint };
}

/** Rebinds a stale proposal to the current baseline after explicit user reconfirmation. */
export function rebindRefineProposal(
  proposal: RefineAdoptionProposal,
  input: {
    readonly project: Project;
    readonly shotId: string;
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

/**
 * Recompiles the refined prompt through `@zsx/compiler` as free text under the shot's
 * D4 specs. The compiler's deterministic guardrails decide validity: D4 leaks produce
 * `blocked` entries and an empty prompt; abstract-term rewrites surface as warnings.
 */
export function recompileRefinedPrompt(input: RecompileRefinedPromptInput): RefineRecompileResult {
  const shot = input.project.shots.find((item) => item.id === input.shotId);
  if (!shot) {
    throw new Error(
      `Shot "${input.shotId}" was not found in project "${input.project.id}" while recompiling refined prompt.`,
    );
  }
  const trimmed = input.refinedPrompt.trim();
  const compiler = createCompiler(input.registry);
  const built = buildShotCompileInput(input.project, shot, input.registry, {
    language: input.language,
    ...(input.modelVersion !== undefined
      ? { modelVersions: { [input.targetModel]: input.modelVersion } }
      : {}),
  });

  // R08: keep the shot's full effective constraints (elements, recipes, subject groups,
  // spatial directives, dialogue) and only swap the free-text with the refined prompt, so the
  // deterministic compiler validates the refined text against the real original conditions.
  const baseCompileInput: CompileInput = {
    ...built.compileInput,
    targetModel: input.targetModel,
    language: input.language,
    canonicalOverrides: {
      ...built.compileInput.canonicalOverrides,
      freeText: { [input.language]: trimmed },
    },
  };

  const compiled = compiler.compile(baseCompileInput);
  const blocked = compiled.blocked.map((issue) => ({
    ruleId: issue.ruleId,
    message: issue.suggestedFix ? `${issue.message} ${issue.suggestedFix}` : issue.message,
  }));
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

  const valid = blocked.length === 0;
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
  const createdAt = input.createdAt ?? input.now ?? new Date().toISOString();
  const compiledAt = input.now ?? createdAt;
  const version = nextRefineVersion(input.project, input.shotId);
  const id = `refine:${input.shotId}:v${version}`;
  const refinedPrompt = input.refinedPrompt.trim();
  const recompileResult = recompileRefinedPrompt({
    project: input.project,
    shotId: input.shotId,
    registry: input.registry,
    refinedPrompt,
    targetModel: input.targetModel,
    language: input.language,
    ...(input.modelVersion !== undefined ? { modelVersion: input.modelVersion } : {}),
    compiledAt,
  });
  const diff = computePromptDiff(input.baselinePrompt, refinedPrompt);
  const blockedReasons = recompileResult.blocked.map(
    (issue) => `${issue.ruleId}: ${issue.message}`,
  );
  const baselineFingerprint =
    input.baselineFingerprint ??
    computeRefineBaselineFingerprint({
      project: input.project,
      shotId: input.shotId,
      registry: input.registry,
      targetModel: input.targetModel,
      language: input.language,
      ...(input.modelVersion !== undefined ? { modelVersion: input.modelVersion } : {}),
    });
  const baselineShotRevision = input.baselineShotRevision ?? input.project.shots.find((item) => item.id === input.shotId)?.id;
  const proposal: RefineAdoptionProposal = {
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
    ...(input.structuredChanges !== undefined ? { structuredChanges: input.structuredChanges } : {}),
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
  // R08: a proposal created against an older baseline must be explicitly reconfirmed.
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
  const adoptedAt = options.adoptedAt ?? new Date().toISOString();
  const adoption = deepFreeze(toAdoption(proposal, adoptedAt));
  return {
    ok: true,
    project: {
      ...project,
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
  return adoptRefineProposal(project, proposal, { adoptedAt: input.adoptedAt });
}

/** Deep-clones persisted refine adoptions for archive/save round-trips. */
export function cloneRefineAdoptions(project: Project): RefineAdoption[] {
  return (project.refineAdoptions ?? []).map((adoption) =>
    RefineAdoptionSchema.parse(structuredClone(adoption)),
  );
}
