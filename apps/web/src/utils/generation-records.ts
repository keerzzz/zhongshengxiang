import { resolveProjectTimebase } from "@zsx/compiler";
import {
  ClipPlacementSchema,
  GenerationCostSchema,
  GenerationRecordSchema,
  ProjectSchema,
  sha256Hex,
  contentSha256OfDataUrl,
  type GenerationAdoption,
  type GenerationBatch,
  type GenerationCandidate,
  type GenerationCost,
  type GenerationExternalModifications,
  type GenerationRecord,
  type GenerationRequest,
  type InputMode,
  type Project,
  type ProjectLexiconRef,
  type Shot,
  type TargetModelId,
} from "@zsx/spec";

/* -------------------------------------------------------------------------- */
/* Deterministic canonical JSON, cloning and immutability helpers              */
/* -------------------------------------------------------------------------- */

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalize(item));
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const entry = record[key];
      if (entry !== undefined) {
        sorted[key] = canonicalize(entry);
      }
    }
    return sorted;
  }
  return value;
}

/** Stable JSON serialization with sorted object keys and dropped undefined values. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

function cloneJson<T>(value: T): T {
  return structuredClone(value);
}

export function deepFreeze<T>(value: T): T {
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

/* -------------------------------------------------------------------------- */
/* Shot revision and request snapshot                                          */
/* -------------------------------------------------------------------------- */

export interface ShotRevisionOptions {
  /** A first save fills in the original requirement for drafts without one. */
  readonly lexiconRef?: ProjectLexiconRef | undefined;
  readonly clipId?: string | undefined;
  readonly targetModel?: TargetModelId | undefined;
  readonly modelVersion?: string | undefined;
}

/**
 * Computes a deterministic content revision for a shot's generation conditions.
 * Covers shot elements/specs/camera, referenced character and scene packs, project
 * style bible, timeline clip and lexicon provenance. Editing a character card changes
 * subsequent revisions without touching historical snapshots.
 */
export function computeShotRevision(
  project: Project,
  shot: Shot,
  options?: ShotRevisionOptions,
): string {
  const characterIds = shot.characterPackIds ?? [];
  const characters = project.characters.filter((character) =>
    characterIds.includes(character.id),
  );
  const scenes = project.scenes.filter(
    (scene) =>
      scene.id === shot.sceneSpecId ||
      (shot.sceneSpecId === undefined &&
        scene.elements.some((elementId) => shot.elements.includes(elementId))),
  );
  const placements = project.timeline.clips.filter(clip => clip.shotId === shot.id);
  const timelineClip = options?.clipId ? placements.find(clip => clip.clipId === options.clipId)
    : placements.length === 1 ? placements[0] : undefined;
  const edges = project.canvasBindings?.edges.filter(edge => edge.target === shot.id);
  const sources = new Set(edges?.map(edge => edge.source));
  const snapshot = {
    projectId: project.id,
    edges: edges?.length ? edges : undefined,
    bindings: edges?.length ? project.canvasBindings?.assets.filter(asset => sources.has(asset.id)) : undefined,
    upstream: edges?.length ? project.shots.filter(source => sources.has(source.id)).map(source => ({
      id: source.id, controlPack: source.controlPack, keyframes: source.keyframes,
    })) : undefined,
    shotId: shot.id,
    name: shot.name ?? null,
    elements: shot.elements,
    subjectGroups: shot.subjectGroups ?? null,
    freeText: shot.freeText ?? null,
    recipeId: shot.recipeId ?? null,
    recipeIds: shot.recipeIds, recipeInputs: shot.recipeInputs, recipeMedia: shot.recipeMedia,
    semanticLayers: shot.semanticLayers?.filter(layer => !layer.hidden),
    characterPackIds: shot.characterPackIds ?? null,
    sceneSpecId: shot.sceneSpecId ?? null,
    specs: shot.specs,
    durationSec: shot.durationSec,
    targetModel: options?.targetModel ?? shot.targetModel ?? null,
    modelVersion: options?.modelVersion ?? shot.modelVersion ?? null,
    keyframes: shot.keyframes,
    cameraPath: shot.cameraPath ?? null,
    dialogue: shot.dialogue ?? null,
    stageBlocking: shot.stageBlocking ?? null,
    controlPack: shot.controlPack ?? null,
    retakes: shot.retakes ?? null,
    derivedFromGeneration: shot.derivedFromGeneration ?? null,
    finalized: shot.finalized ?? null,
    finalizedAt: shot.finalizedAt ?? null,
    assetVersions: shot.assetVersions ?? null,
    assetStateOverrides: shot.assetStateOverrides ?? null,
    videoAnalysis: shot.videoAnalysis ?? null,
    videoIntent: shot.videoIntent ?? null,
    styleBibleIds: project.styleBibleIds ?? null,
    defaultSpecs: project.defaultSpecs ?? null,
    lexiconRef: project.lexiconRef ?? options?.lexiconRef ?? null,
    timelineClip: timelineClip ?? null,
    characters,
    scenes,
  };
  return sha256Hex(canonicalJson(snapshot));
}

export interface CaptureGenerationRequestInput {
  readonly clipId?: string | undefined;
  readonly generationDurationSec?: number | undefined;
  readonly project: Project;
  readonly shot: Shot;
  readonly targetModel: TargetModelId;
  readonly routedModel: TargetModelId;
  readonly modelVersion?: string | undefined;
  readonly inputMode: InputMode;
  readonly language?: "zh" | "en" | "bilingual" | undefined;
  readonly prompt: string;
  readonly negative?: string | undefined;
  readonly params?: Readonly<Record<string, unknown>> | undefined;
  readonly references?: readonly GenerationRequest["references"][number][] | undefined;
  readonly props?: readonly string[] | undefined;
  readonly costumes?: readonly string[] | undefined;
  readonly styleBibleIds?: readonly string[] | undefined;
  readonly camera?: GenerationRequest["camera"] | undefined;
  readonly externalModifications?: GenerationRequest["externalModifications"] | undefined;
  /** Actual lexicon provenance used by the compile that produced this request. */
  readonly lexiconRef?: ProjectLexiconRef | undefined;
  /** R06: structural shot snapshot at capture time; derive-next must read this, never the live draft. */
  readonly shotSnapshot?: Shot | undefined;
  /** R08: refinement adoption version actually used by the captured request. */
  readonly refineAdoptionId?: string | undefined;
  readonly parentVersion?: string | undefined;
  readonly derivedFrom?: GenerationRequest["derivedFrom"] | undefined;
  readonly createdAt: string;
}

interface NormalizedReference {
  readonly id?: string;
  readonly kind?: "image" | "video" | "audio" | "vrm";
  readonly role?: string;
  readonly uri?: string;
  readonly purpose?: string;
  readonly version?: string;
  readonly sha256?: string | undefined;
  readonly source?: GenerationRequest["references"][number]["source"];
  readonly licenseStatus?: "unknown" | "verified" | "unverified" | "restricted";
}

function referenceKey(ref: NormalizedReference): string {
  return [ref.id ?? "", ref.purpose ?? "", ref.role ?? "", ref.uri ?? ""].join("|");
}

/**
 * Captures an immutable, self-contained generation request snapshot. Every nested
 * value is deep-cloned and frozen so later project/character edits cannot rewrite history.
 */
export function captureGenerationRequest(input: CaptureGenerationRequestInput): GenerationRequest {
  const { project, shot } = input;
  const matches = project.timeline.clips.filter(clip => input.clipId ? input.clipId === clip.clipId : clip.shotId === shot.id);
  if (matches.length > 1 || (input.clipId && matches[0]?.shotId !== shot.id)) throw new Error("Select one matching timeline clip to capture.");
  const placement = matches[0];
  const timebase = resolveProjectTimebase(project);
  const clipId = placement?.clipId;
  const characterIds = shot.characterPackIds ?? [];
  const selectedCharacters = project.characters.filter((character) =>
    characterIds.includes(character.id),
  );
  const selectedScenes = project.scenes.filter(
    (scene) =>
      scene.id === shot.sceneSpecId ||
      (shot.sceneSpecId === undefined &&
        scene.elements.some((elementId) => shot.elements.includes(elementId))),
  );

  const references: NormalizedReference[] = [];
  const seenReferenceKeys = new Set<string>();
  const seenCameraUris = new Set<string>();
  const contentSha = (uri: string | undefined): string | undefined =>
    uri === undefined ? undefined : contentSha256OfDataUrl(uri);
  const pushReference = (ref: NormalizedReference): void => {
    const key = referenceKey(ref);
    if (seenReferenceKeys.has(key)) {
      return;
    }
    seenReferenceKeys.add(key);
    references.push(ref);
  };

  // Only legacy callers without a compiler result need inferred references.
  // An explicit empty list means this exact request did not use any cards or frames.
  if (input.references === undefined) {
    for (const character of selectedCharacters) {
      for (const ref of character.refs) {
        pushReference({
          ...(ref.id ? { id: ref.id } : {}),
          kind: ref.kind,
          ...(ref.role ? { role: ref.role } : {}),
          uri: ref.uri,
          ...(ref.purpose ? { purpose: ref.purpose } : {}),
          ...(ref.version ? { version: ref.version } : {}),
          sha256: ref.sha256 ?? contentSha(ref.uri),
          ...(ref.license_status ? { licenseStatus: ref.license_status } : {}),
        });
      }
    }
    for (const scene of selectedScenes) {
      for (const ref of scene.refs ?? []) {
        pushReference({
          ...(ref.id ? { id: ref.id } : {}),
          kind: ref.kind,
          ...(ref.role ? { role: ref.role } : {}),
          uri: ref.uri,
          ...(ref.purpose ? { purpose: ref.purpose } : {}),
          ...(ref.version ? { version: ref.version } : {}),
          sha256: ref.sha256 ?? contentSha(ref.uri),
          ...(ref.license_status ? { licenseStatus: ref.license_status } : {}),
        });
      }
    }
    for (let index = 0; index < shot.keyframes.length; index += 1) {
      const keyframe = shot.keyframes[index];
      if (!keyframe?.imageUri) {
        continue;
      }
      seenCameraUris.add(keyframe.imageUri);
      pushReference({
        id: `${shot.id}:keyframe:${index}`,
        kind: "image",
        role: "keyframe",
        uri: keyframe.imageUri,
        purpose: "keyframe",
        version: "v1",
        sha256: contentSha(keyframe.imageUri),
      });
    }
    if (shot.controlPack?.firstFrameUri && !seenCameraUris.has(shot.controlPack.firstFrameUri)) {
      pushReference({
        id: `${shot.id}:control:first_frame`,
        kind: "image",
        role: "control_pack",
        uri: shot.controlPack.firstFrameUri,
        purpose: "control_first_frame",
        version: "v1",
        sha256: contentSha(shot.controlPack.firstFrameUri),
      });
    }
    if (shot.controlPack?.lastFrameUri && !seenCameraUris.has(shot.controlPack.lastFrameUri)) {
      pushReference({
        id: `${shot.id}:control:last_frame`,
        kind: "image",
        role: "control_pack",
        uri: shot.controlPack.lastFrameUri,
        purpose: "control_last_frame",
        version: "v1",
        sha256: contentSha(shot.controlPack.lastFrameUri),
      });
    }
  }
  for (const ref of input.references ?? []) {
    const sha256 = contentSha(ref.uri) ?? ref.sha256;
    pushReference({
      ...(ref.id ? { id: ref.id } : {}),
      ...(ref.kind ? { kind: ref.kind } : {}),
      ...(ref.role ? { role: ref.role } : {}),
      ...(ref.uri !== undefined ? { uri: ref.uri } : {}),
      ...(ref.purpose ? { purpose: ref.purpose } : {}),
      ...(ref.version ? { version: ref.version } : {}),
      ...(sha256 ? { sha256 } : {}),
      ...(ref.licenseStatus ? { licenseStatus: ref.licenseStatus } : {}),
      ...(ref.source ? { source: ref.source } : {}),
    });
  }

  const stageBlocking = input.camera?.stageBlocking ?? shot.stageBlocking;
  const cameraPath = input.camera?.cameraPath ?? shot.cameraPath;
  const keyframes = input.camera?.keyframes ?? shot.keyframes;
  const snapshot = cloneJson(input.shotSnapshot ?? shot);
  // Derivation needs the visible structure. Keep private drafts and unused frame bytes in the project only.
  const requested = new Set(references.map(ref => ref.uri));
  const cameraFrames = cloneJson(keyframes);
  if (input.references !== undefined) {
    for (const frame of [...cameraFrames, ...snapshot.keyframes]) {
      if (frame.imageUri && !requested.has(frame.imageUri)) delete frame.imageUri;
    }
    if (snapshot.semanticLayers) {
      snapshot.semanticLayers = snapshot.semanticLayers.filter(layer => !layer.hidden);
      for (const layer of snapshot.semanticLayers) {
        if (layer.referenceUri && !requested.has(layer.referenceUri)) delete layer.referenceUri;
      }
    }
    if (snapshot.controlPack) {
      for (const key of ["firstFrameUri", "lastFrameUri", "depthMapUri", "openPoseUri"] as const) {
        if (!requested.has(snapshot.controlPack[key])) delete snapshot.controlPack[key];
      }
    }
    delete snapshot.retakes;
    delete snapshot.videoAnalysis;
  }
  const controlDigest =
    input.camera?.controlDigest ??
    sha256Hex(
      canonicalJson({
        stageBlocking: stageBlocking ?? null,
        cameraPath: cameraPath ?? null,
        keyframes,
        controlPack: shot.controlPack ?? null,
      }),
    );
  const camera: GenerationRequest["camera"] = {
    ...(stageBlocking !== undefined ? { stageBlocking: cloneJson(stageBlocking) } : {}),
    ...(cameraPath !== undefined ? { cameraPath: cloneJson(cameraPath) } : {}),
    keyframes: cameraFrames,
    controlDigest,
  };

  const shotRevision = computeShotRevision(project, shot, {
    lexiconRef: input.lexiconRef,
    clipId,
    targetModel: input.targetModel,
    modelVersion: input.modelVersion,
  });

  const raw: GenerationRequest = {
    ...(clipId ? { clipId } : {}),
    ...(placement ? { placement: ClipPlacementSchema.parse(placement) } : {}),
    timebase: {
      fps: timebase.fps, unit: timebase.unit, ticksPerSecond: timebase.ticksPerSecond,
      rational: { numerator: timebase.numerator, denominator: timebase.denominator },
    },
    ...(input.generationDurationSec ? { generationDurationSec: input.generationDurationSec } : {}),
    projectId: project.id,
    shotId: shot.id,
    shotRevision,
    createdAt: input.createdAt,
    characters: selectedCharacters.map((character) => ({
      id: character.id,
      name: cloneJson(character.name),
      ...(character.version !== undefined ? { version: character.version } : {}),
      elements: [...character.elements],
      ...(character.refs.length > 0 ? { refs: cloneJson(character.refs.filter(r => !input.references || references.some(ref => ref.uri === r.uri))) } : {}),
    })),
    scenes: selectedScenes.map((scene) => ({
      id: scene.id,
      name: cloneJson(scene.name),
      elements: [...scene.elements],
      ...(scene.refs && scene.refs.length > 0 ? { refs: cloneJson(scene.refs.filter(r => !input.references || references.some(ref => ref.uri === r.uri))) } : {}),
    })),
    props: [...(input.props ?? [])],
    costumes: [...(input.costumes ?? [])],
    styleBibleIds: [...(input.styleBibleIds ?? project.styleBibleIds ?? [])],
    ...((input.lexiconRef ?? project.lexiconRef) !== undefined
      ? { lexiconRef: cloneJson(input.lexiconRef ?? project.lexiconRef) }
      : {}),
    targetModel: input.targetModel,
    routedModel: input.routedModel,
    ...(input.modelVersion !== undefined ? { modelVersion: input.modelVersion } : {}),
    inputMode: input.inputMode,
    language: input.language ?? "zh",
    prompt: input.prompt,
    ...(input.negative !== undefined ? { negative: input.negative } : {}),
    params: cloneJson(input.params ?? {}),
    references: references.map((ref) => cloneJson(ref)),
    camera,
    ...(input.externalModifications !== undefined
      ? { externalModifications: cloneJson(input.externalModifications) }
      : {}),
    shotSnapshot: snapshot,
    ...(input.refineAdoptionId !== undefined ? { refineAdoptionId: input.refineAdoptionId } : {}),
    ...(input.parentVersion !== undefined ? { parentVersion: input.parentVersion } : {}),
    ...(input.derivedFrom !== undefined ? { derivedFrom: cloneJson(input.derivedFrom) } : {}),
  };

  return deepFreeze(cloneJson(raw));
}

/**
 * Deterministic request fingerprint used for duplicate-import detection.
 * Volatile timestamps (`request.createdAt`) are excluded so re-importing the same
 * generation conditions from another archive is recognized as a duplicate.
 */
export function computeRequestFingerprint(request: GenerationRequest): string {
  const { createdAt: _ignoredCreatedAt, shotSnapshot: _ignoredSnapshot, ...stable } = request;
  return sha256Hex(canonicalJson(stable));
}

/* -------------------------------------------------------------------------- */
/* Record creation and lookup                                                  */
/* -------------------------------------------------------------------------- */

export interface CreateGenerationRecordInput extends CaptureGenerationRequestInput {
  readonly id?: string | undefined;
  readonly notes?: string | undefined;
}

export function createGenerationRecord(input: CreateGenerationRecordInput): GenerationRecord {
  const request = captureGenerationRequest(input);
  const fingerprint = computeRequestFingerprint(request);
  const id =
    input.id ??
    `gen:${request.projectId}:${request.shotId}:${fingerprint.slice(0, 12)}`;
  const raw: GenerationRecord = {
    id,
    fingerprint,
    createdAt: input.createdAt,
    projectId: request.projectId,
    shotId: request.shotId,
    request,
    batches: [],
    adoptionHistory: [],
    status: "active",
    ...(input.notes !== undefined ? { notes: input.notes } : {}),
  };
  return deepFreeze(GenerationRecordSchema.parse(raw));
}

export interface CreateOrReuseGenerationRecordResult {
  readonly project: Project;
  readonly record: GenerationRecord;
  readonly reused: boolean;
}

/**
 * Captures or reuses a generation record by request fingerprint. Identical conditions
 * reuse the existing immutable snapshot (no duplicate record); real reshoots add a new
 * batch to the reused record, while changed conditions create a new record.
 */
export function createOrReuseGenerationRecord(
  project: Project,
  input: CreateGenerationRecordInput,
): CreateOrReuseGenerationRecordResult {
  const shots = project.shots.filter(shot => shot.id === input.shot.id);
  const current = shots[0];
  if (project.id !== input.project.id || shots.length !== 1 || !current || current.finalized || input.shot.finalized ||
      (input.shotSnapshot && (input.shotSnapshot.id !== input.shot.id || input.shotSnapshot.finalized))) {
    throw new Error("Select an editable shot in the current project.");
  }
  if ((project !== input.project || current !== input.shot) &&
      (computeShotRevision(project, current, input) !== computeShotRevision(input.project, input.shot, input) ||
       canonicalJson(resolveProjectTimebase(project)) !== canonicalJson(resolveProjectTimebase(input.project)))) {
    throw new Error("The selected shot or timeline clip changed before capture.");
  }
  const record = createGenerationRecord({ ...input, project, shot: current });
  const existing = (project.generationRecords ?? []).find(
    item => item.projectId === project.id && item.shotId === input.shot.id &&
      item.fingerprint === record.fingerprint && computeRequestFingerprint(item.request) === record.fingerprint,
  );
  if (existing) {
    return { project, record: requireRecord(project, existing.id), reused: true };
  }
  if (getGenerationRecord(project, record.id)) {
    throw new Error(
      `Generation record id "${record.id}" already exists with different conditions; use a new id or start a new batch on the existing record.`,
    );
  }
  return {
    project: {
      ...project,
      generationRecords: [...(project.generationRecords ?? []), record],
    },
    record,
    reused: false,
  };
}

export function getGenerationRecord(
  project: Project,
  recordId: string,
): GenerationRecord | undefined {
  return project.generationRecords?.find((record) => record.id === recordId);
}

// Recheck the immutable target when writing to imported history. A changed
// current prompt or placement is allowed, a different project or clip is not.
export function requireRecord(project: Project, recordId: string, operation: "edit" | "derive" = "edit"): GenerationRecord {
  const records = project.generationRecords?.filter(record => record.id === recordId);
  const record = records?.length === 1 ? records[0] : undefined;
  if (!record) throw new Error("Generation record was not found or has an ambiguous ID.");
  const { request } = record;
  const targets = project.shots.filter(shot => shot.id === record.shotId);
  if (targets.length !== 1 || record.projectId !== project.id || request.projectId !== project.id ||
      request.shotId !== record.shotId || (request.shotSnapshot && request.shotSnapshot.id !== record.shotId) ||
      (request.placement && (request.placement.shotId !== record.shotId || request.placement.clipId !== request.clipId)) ||
      computeRequestFingerprint(request) !== record.fingerprint) {
    throw new Error("Generation request does not match its original project, shot or fingerprint.");
  }
  const placements = project.timeline.clips.filter(clip => request.clipId
    ? clip.clipId === request.clipId : clip.shotId === record.shotId);
  if (placements.length > 1 || (request.clipId && placements[0]?.shotId !== record.shotId) ||
      (request.placement && !placements.length)) {
    throw new Error("The original timeline clip is missing or ambiguous.");
  }
  if (operation === "edit" && (targets[0]?.finalized || request.shotSnapshot?.finalized)) {
    throw new Error("Finalized shots only allow viewing or deriving a new draft.");
  }
  return record;
}

function requireBatch(record: GenerationRecord, batchId: string): GenerationBatch {
  const matches = record.batches.filter(item => item.id === batchId);
  const batch = matches[0];
  if (matches.length > 1 || (batch && new Set(batch.candidates.map(item => item.id)).size !== batch.candidates.length)) {
    throw new Error("Ambiguous batch or candidate ID. Original history retained.");
  }
  if (!batch) {
    throw new Error(`Generation batch "${batchId}" was not found in record "${record.id}".`);
  }
  return batch;
}

function replaceRecord(project: Project, updated: GenerationRecord): Project {
  const records = project.generationRecords ?? [];
  return {
    ...project,
    generationRecords: records.map((record) => (record.id === updated.id ? updated : record)),
  };
}

function persistRecord(
  project: Project,
  record: GenerationRecord,
): { readonly project: Project; readonly record: GenerationRecord } {
  const parsed = deepFreeze(GenerationRecordSchema.parse(cloneJson(record)));
  return { project: replaceRecord(project, parsed), record: parsed };
}

/* -------------------------------------------------------------------------- */
/* Cost helpers                                                                */
/* -------------------------------------------------------------------------- */

function roundCost(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function formatAmount(value: number): string {
  return String(roundCost(value));
}

export function createKnownGenerationCost(
  amount: number,
  currency: string,
  note?: string,
): GenerationCost {
  return deepFreeze(
    GenerationCostSchema.parse({
      known: true,
      amount,
      currency,
      ...(note !== undefined ? { note } : {}),
    }),
  );
}

export function createUnknownGenerationCost(note?: string): GenerationCost {
  return deepFreeze(
    GenerationCostSchema.parse({
      known: false,
      ...(note !== undefined ? { note } : {}),
    }),
  );
}

/**
 * Aggregates candidate costs without implicit currency conversion.
 * Single-currency fully known totals return a known cost; mixed currencies or any
 * unknown entry degrade to `known: false` with a per-currency breakdown note.
 */
export function aggregateGenerationCosts(
  costs: readonly (GenerationCost | undefined)[],
): GenerationCost {
  const totals = new Map<string, number>();
  const unknownNotes: string[] = [];
  let unknownCount = 0;
  let estimatedKnown = 0;
  let paidKnown = 0;

  for (const cost of costs) {
    if (!cost) {
      continue;
    }
    // Mixed/partial costs keep their known per-currency amounts and unknown count.
    const existingAmounts = cost.amountsByCurrency ?? {};
    let hadExistingAmounts = false;
    for (const [currency, amount] of Object.entries(existingAmounts)) {
      if (typeof amount === "number" && Number.isFinite(amount)) {
        totals.set(currency, (totals.get(currency) ?? 0) + amount);
        hadExistingAmounts = true;
      }
    }
    if (cost.unreportedCount !== undefined && cost.unreportedCount > 0) {
      unknownCount += cost.unreportedCount;
    }
    if (cost.known) {
      const currency = cost.currency ?? "UNKNOWN";
      totals.set(currency, (totals.get(currency) ?? 0) + (cost.amount ?? 0));
      if (cost.estimated === true) {
        estimatedKnown += 1;
      } else {
        paidKnown += 1;
      }
    } else {
      if (!hadExistingAmounts && (cost.unreportedCount === undefined || cost.unreportedCount === 0)) {
        unknownCount += 1;
      }
      if (cost.estimated === true) {
        estimatedKnown += 1;
      }
      if (cost.note?.trim()) {
        unknownNotes.push(cost.note.trim());
      }
    }
  }

  const currencyParts = Array.from(totals.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, amount]) => `${currency} ${formatAmount(amount)}`);

  if (totals.size === 1 && unknownCount === 0) {
    const [currency, amount] = Array.from(totals.entries())[0]!;
    const allEstimated = paidKnown === 0 && estimatedKnown > 0;
    return deepFreeze(
      GenerationCostSchema.parse({
        known: true,
        amount: roundCost(amount),
        currency,
        ...(allEstimated ? { estimated: true } : {}),
      }),
    );
  }

  const parts = [...currencyParts];
  if (unknownCount > 0) {
    const uniqueNotes = Array.from(new Set(unknownNotes));
    parts.push(
      uniqueNotes.length > 0
        ? `unknown (${uniqueNotes.join("; ")})`
        : `unknown x${unknownCount}`,
    );
  }
  return deepFreeze(
    GenerationCostSchema.parse({
      known: false,
      ...(totals.size > 0
        ? {
            amountsByCurrency: Object.fromEntries(
              Array.from(totals.entries()).map(([currency, amount]) => [
                currency,
                roundCost(amount),
              ]),
            ),
          }
        : {}),
      ...(unknownCount > 0 ? { unreportedCount: unknownCount } : {}),
      ...(paidKnown === 0 && estimatedKnown > 0 ? { estimated: true } : {}),
      ...(parts.length > 0 ? { note: parts.join("; ") } : {}),
    }),
  );
}

/** Sums known per-currency amounts without losing them when other entries are unknown. */
export function knownAmountsByCurrency(
  costs: readonly (GenerationCost | undefined)[],
): Record<string, number> {
  const totals = new Map<string, number>();
  for (const cost of costs) {
    if (!cost) continue;
    if (cost.amountsByCurrency) {
      for (const [currency, amount] of Object.entries(cost.amountsByCurrency)) {
        if (typeof amount === "number" && Number.isFinite(amount)) {
          totals.set(currency, (totals.get(currency) ?? 0) + amount);
        }
      }
    }
    if (cost.known && cost.currency !== undefined && cost.amount !== undefined) {
      totals.set(cost.currency, (totals.get(cost.currency) ?? 0) + cost.amount);
    }
  }
  return Object.fromEntries(
    Array.from(totals.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([currency, amount]) => [currency, roundCost(amount)]),
  );
}

/* -------------------------------------------------------------------------- */
/* Batch, candidate, adoption and abandon transitions                          */
/* -------------------------------------------------------------------------- */

export interface StartGenerationBatchOptions {
  readonly batchId?: string | undefined;
  readonly createdAt?: string | undefined;
  readonly note?: string | undefined;
  readonly cost?: GenerationCost | undefined;
  readonly billId?: string | undefined;
  readonly costBasis?: "explicit" | "candidates" | undefined;
  readonly estimatedCost?: GenerationCost | undefined;
  readonly paidCost?: GenerationCost | undefined;
  readonly source?: "manual" | "external" | "provider" | "import" | undefined;
}

export function startGenerationBatch(
  project: Project,
  recordId: string,
  options: StartGenerationBatchOptions = {},
): Project {
  const record = requireRecord(project, recordId);
  const createdAt = options.createdAt ?? new Date().toISOString();
  const batchId = options.batchId ?? `${recordId}:batch:${record.batches.length + 1}`;
  if (record.batches.some((batch) => batch.id === batchId)) {
    throw new Error(`Generation batch "${batchId}" already exists in record "${recordId}".`);
  }
  const batch: GenerationBatch = {
    id: batchId,
    taskStatus: "queued",
    createdAt,
    updatedAt: createdAt,
    cost: options.cost ?? createUnknownGenerationCost("pending candidates"),
    ...(options.note !== undefined ? { note: options.note } : {}),
    ...(options.billId !== undefined ? { billId: options.billId } : {}),
    ...(options.costBasis !== undefined
      ? { costBasis: options.costBasis }
      : options.cost?.known
        ? { costBasis: "explicit" as const }
        : {}),
    ...(options.estimatedCost !== undefined
      ? { estimatedCost: deepFreeze(GenerationCostSchema.parse(cloneJson(options.estimatedCost))) }
      : {}),
    ...(options.paidCost !== undefined
      ? { paidCost: deepFreeze(GenerationCostSchema.parse(cloneJson(options.paidCost))) }
      : {}),
    ...(options.source !== undefined ? { source: options.source } : {}),
    candidates: [],
  };
  const updated: GenerationRecord = {
    ...record,
    batches: [...record.batches, deepFreeze(cloneJson(batch))],
    status: "active",
  };
  updated.events = appendGenerationEvent(record.events, {
    type: "start_batch",
    at: createdAt,
    batchId,
    ...(options.note !== undefined ? { note: options.note } : {}),
  });
  return persistRecord(project, updated).project;
}

function appendGenerationEvent(
  events: GenerationRecord["events"],
  event: NonNullable<GenerationRecord["events"]>[number],
): NonNullable<GenerationRecord["events"]> {
  return [...(events ?? []), event];
}

export interface GenerationCandidateInput {
  readonly id?: string | undefined;
  readonly index: number;
  readonly status?: GenerationCandidate["status"] | undefined;
  readonly mediaUri?: string | undefined;
  readonly mediaKind?: "image" | "video" | "audio" | "other" | undefined;
  readonly mediaSha256?: string | undefined;
  readonly mediaVersion?: string | undefined;
  readonly reason?: string | undefined;
  readonly failureReason?: string | undefined;
  readonly retryOf?: string | undefined;
  readonly parentCandidateId?: string | undefined;
  readonly cost?: GenerationCost | undefined;
  readonly externalModifications?: GenerationExternalModifications | undefined;
  readonly estimatedCost?: GenerationCost | undefined;
  readonly paidCost?: GenerationCost | undefined;
  readonly source?: "manual" | "external" | "provider" | "import" | undefined;
  readonly createdAt?: string | undefined;
  readonly updatedAt?: string | undefined;
}

function resolveBatchTaskStatus(
  candidates: readonly GenerationCandidate[],
): GenerationBatch["taskStatus"] {
  if (candidates.length === 0) {
    return "queued";
  }
  const statuses = candidates.map((candidate) => candidate.status);
  if (statuses.every((status) => status === "abandoned")) {
    return "abandoned";
  }
  if (statuses.every((status) => status === "failed")) {
    return "failed";
  }
  if (statuses.some((status) => status === "pending")) {
    return statuses.some((status) => status === "generated" || status === "adopted")
      ? "partial"
      : "queued";
  }
  if (statuses.some((status) => status === "failed")) {
    return "partial";
  }
  return "succeeded";
}

function resolveRecordStatus(record: GenerationRecord): GenerationRecord["status"] {
  const activeAdoption = getActiveAdoption(record);
  if (activeAdoption) {
    return "completed";
  }
  const batches = record.batches;
  if (batches.length === 0) {
    return "active";
  }
  const lastBatch = batches[batches.length - 1]!;
  if (batches.every((batch) => batch.taskStatus === "abandoned")) {
    return "all_abandoned";
  }
  if (lastBatch.taskStatus === "failed") {
    return "failed";
  }
  if (
    lastBatch.taskStatus === "queued" &&
    (lastBatch.retryOf !== undefined || lastBatch.parentBatchId !== undefined)
  ) {
    return "retrying";
  }
  return "active";
}

/**
 * Backfills generation candidates for a batch (e.g. 4 candidates returned by an
 * external provider). Existing candidates are matched by `index` and updated in place
 * while preserving ids and retry lineage; new indices create new candidates.
 */
export function backfillGenerationCandidates(
  project: Project,
  recordId: string,
  batchId: string,
  inputs: readonly GenerationCandidateInput[],
): Project {
  const record = requireRecord(project, recordId);
  const batch = requireBatch(record, batchId);
  if (batch.taskStatus === "abandoned") {
    throw new Error(`Generation batch "${batchId}" is abandoned and cannot receive candidates.`);
  }
  const existingByIndex = new Map<number, GenerationCandidate>(
    batch.candidates.map((candidate) => [candidate.index, candidate]),
  );
  const byIndex = new Map<number, GenerationCandidate>(existingByIndex);
  const seenInputIndices = new Set<number>();

  for (const input of inputs) {
    if (!Number.isInteger(input.index) || input.index < 0) {
      throw new Error(`Candidate index must be a non-negative integer, received ${input.index}.`);
    }
    if (seenInputIndices.has(input.index)) {
      throw new Error(`Duplicate candidate index ${input.index} in backfill input.`);
    }
    seenInputIndices.add(input.index);
    const cost =
      input.cost !== undefined ? deepFreeze(GenerationCostSchema.parse(cloneJson(input.cost))) : undefined;
    const existing = existingByIndex.get(input.index);
    const createdAt = input.createdAt ?? existing?.createdAt ?? batch.createdAt;
    const updatedAt = input.updatedAt ?? input.createdAt ?? existing?.updatedAt ?? createdAt;
    if (existing?.status === "adopted") {
      // Never overwrite an already-adopted candidate through provider backfill.
      byIndex.set(input.index, existing);
      continue;
    }
    const status: GenerationCandidate["status"] =
      input.status ??
      (input.failureReason !== undefined
        ? "failed"
        : input.mediaUri !== undefined
          ? "generated"
          : existing?.status ?? "pending");
    const id = input.id ?? existing?.id ?? `${batchId}:cand:${input.index + 1}`;
    const retryOf = input.retryOf ?? existing?.retryOf;
    const parentCandidateId = input.parentCandidateId ?? existing?.parentCandidateId;
    const candidate: GenerationCandidate = {
      id,
      batchId,
      index: input.index,
      status,
      ...(input.mediaUri !== undefined ? { mediaUri: input.mediaUri } : {}),
      ...(input.mediaKind !== undefined ? { mediaKind: input.mediaKind } : {}),
      ...(input.mediaSha256 !== undefined ? { mediaSha256: input.mediaSha256 } : {}),
      ...(input.mediaVersion !== undefined ? { mediaVersion: input.mediaVersion } : {}),
      ...(input.reason !== undefined ? { reason: input.reason } : {}),
      ...(input.failureReason !== undefined ? { failureReason: input.failureReason } : {}),
      ...(retryOf !== undefined ? { retryOf } : {}),
      ...(parentCandidateId !== undefined ? { parentCandidateId } : {}),
      ...(cost !== undefined ? { cost } : {}),
      ...(input.externalModifications !== undefined
        ? { externalModifications: cloneJson(input.externalModifications) }
        : {}),
      ...(input.estimatedCost !== undefined
        ? { estimatedCost: deepFreeze(GenerationCostSchema.parse(cloneJson(input.estimatedCost))) }
        : {}),
      ...(input.paidCost !== undefined
        ? { paidCost: deepFreeze(GenerationCostSchema.parse(cloneJson(input.paidCost))) }
        : {}),
      ...(input.source !== undefined ? { source: input.source } : {}),
      createdAt,
      updatedAt,
    };
    byIndex.set(input.index, candidate);
  }

  const candidates = Array.from(byIndex.values()).sort((a, b) => a.index - b.index);
  const candidateCosts = candidates.map((candidate) => candidate.cost);
  const hasCandidateCosts = candidateCosts.some((entry) => entry !== undefined);
  const preserveKnownBatchCost =
    !hasCandidateCosts &&
    (batch.costBasis === "explicit" ||
      (batch.cost.known && !/^pending candidates$/i.test(batch.cost.note ?? "")));
  const cost = preserveKnownBatchCost
    ? batch.cost
    : batch.costBasis === "explicit" && batch.cost.known
      ? batch.cost
      : aggregateGenerationCosts(candidateCosts);
  const taskStatus = resolveBatchTaskStatus(candidates);
  const updatedBatch: GenerationBatch = {
    ...batch,
    taskStatus,
    updatedAt:
      inputs.reduce<string | undefined>((latest, input) => {
        const stamp = input.updatedAt ?? input.createdAt;
        return stamp !== undefined && (latest === undefined || stamp > latest) ? stamp : latest;
      }, undefined) ?? batch.updatedAt,
    cost,
    candidates,
  };
  const updatedRecord: GenerationRecord = {
    ...record,
    batches: record.batches.map((item) => (item.id === batchId ? updatedBatch : item)),
  };
  updatedRecord.status = resolveRecordStatus(updatedRecord);
  updatedRecord.events = appendGenerationEvent(record.events, {
    type: "backfill",
    at: updatedBatch.updatedAt,
    batchId,
    note: `${inputs.length} candidate(s)`,
  });
  return persistRecord(project, updatedRecord).project;
}

export interface AdoptGenerationCandidateOptions {
  readonly confirmedByUser: boolean;
  readonly adoptedAt?: string | undefined;
  readonly reason?: string | undefined;
  readonly cost?: GenerationCost | undefined;
}

/**
 * Adopts a generated candidate as the shot's chosen output.
 * Requires explicit user confirmation (`confirmedByUser: true`); only confirmed
 * generated candidates can be referenced by adoption history.
 */
export function adoptGenerationCandidate(
  project: Project,
  recordId: string,
  batchId: string,
  candidateId: string,
  options: AdoptGenerationCandidateOptions,
): Project {
  if (options.confirmedByUser !== true) {
    throw new Error("Adoption requires explicit user confirmation (confirmedByUser: true).");
  }
  const record = requireRecord(project, recordId);
  const batch = requireBatch(record, batchId);
  const candidate = batch.candidates.find((item) => item.id === candidateId);
  if (!candidate) {
    throw new Error(`Candidate "${candidateId}" was not found in batch "${batchId}".`);
  }
  if (candidate.status === "failed" || candidate.status === "pending" || candidate.status === "abandoned") {
    throw new Error(
      `Candidate "${candidateId}" is ${candidate.status} and cannot be adopted; only generated candidates can be adopted.`,
    );
  }
  if (!candidate.mediaUri || candidate.mediaUri.trim().length === 0) {
    throw new Error(
      `Candidate "${candidateId}" has no media and cannot be adopted; only candidates with generated media can be finalized.`,
    );
  }
  const adoptedAt = options.adoptedAt ?? new Date().toISOString();
  const cost = options.cost !== undefined ? GenerationCostSchema.parse(cloneJson(options.cost)) : undefined;

  const previousActive = getActiveAdoption(record);
  if (
    previousActive &&
    previousActive.batchId === batchId &&
    previousActive.candidateId === candidateId &&
    candidate.status === "adopted"
  ) {
    return project;
  }
  const adoptionHistory: GenerationAdoption[] = record.adoptionHistory.map((entry) => {
    if (entry.revokedAt !== undefined) {
      return entry;
    }
    return {
      ...entry,
      revokedAt: adoptedAt,
      revokeReason: `superseded_by:${candidateId}`,
    };
  });
  adoptionHistory.push({
    batchId,
    candidateId,
    adoptedAt,
    ...(options.reason !== undefined ? { reason: options.reason } : {}),
    ...(cost !== undefined ? { cost } : {}),
  });

  const updatedBatches = record.batches.map((item) => {
    const isTargetBatch = item.id === batchId;
    const hasPreviousAdopted = item.candidates.some(
      (entry) =>
        entry.id !== candidateId &&
        (entry.status === "adopted" ||
          (previousActive !== undefined && entry.id === previousActive.candidateId)),
    );
    if (!isTargetBatch && !hasPreviousAdopted) {
      return item;
    }
    return {
      ...item,
      updatedAt: adoptedAt,
      candidates: item.candidates.map((entry) => {
        if (isTargetBatch && entry.id === candidateId) {
          const { revokedAt: _clearedRevokedAt, ...rest } = entry;
          return {
            ...rest,
            status: "adopted" as const,
            adoptedAt,
            updatedAt: adoptedAt,
          };
        }
        if (
          entry.id !== candidateId &&
          (entry.status === "adopted" ||
            (previousActive !== undefined && previousActive.candidateId === entry.id))
        ) {
          return {
            ...entry,
            status: "generated" as const,
            revokedAt: adoptedAt,
            updatedAt: adoptedAt,
          };
        }
        return entry;
      }),
    };
  });

  const updatedRecord: GenerationRecord = {
    ...record,
    batches: updatedBatches,
    adoptionHistory,
  };
  updatedRecord.status = resolveRecordStatus(updatedRecord);
  updatedRecord.events = appendGenerationEvent(record.events, {
    type: previousActive ? "switch" : "adopt",
    at: adoptedAt,
    batchId,
    candidateId,
    ...(options.reason !== undefined ? { reason: options.reason } : {}),
  });
  return persistRecord(project, updatedRecord).project;
}

export interface RevokeGenerationAdoptionOptions {
  readonly revokedAt?: string | undefined;
  readonly reason?: string | undefined;
}

/**
 * Revokes the currently active adoption by appending revocation metadata to the
 * latest adoption-history entry; earlier history entries are never removed.
 */
export function revokeGenerationAdoption(
  project: Project,
  recordId: string,
  options: RevokeGenerationAdoptionOptions = {},
): Project {
  const record = requireRecord(project, recordId);
  const active = getActiveAdoption(record);
  if (!active) {
    throw new Error(`No active adoption to revoke in generation record "${recordId}".`);
  }
  requireBatch(record, active.batchId);
  const revokedAt = options.revokedAt ?? new Date().toISOString();
  const adoptionHistory: GenerationAdoption[] = record.adoptionHistory.map((entry) => {
    if (entry.adoptedAt === active.adoptedAt && entry.candidateId === active.candidateId && entry.revokedAt === undefined) {
      return {
        ...entry,
        revokedAt,
        ...(options.reason !== undefined ? { revokeReason: options.reason } : {}),
      };
    }
    return entry;
  });
  const updatedBatches = record.batches.map((batch) => {
    if (batch.id !== active.batchId) {
      return batch;
    }
    return {
      ...batch,
      updatedAt: revokedAt,
      candidates: batch.candidates.map((candidate) => {
        if (candidate.id !== active.candidateId) {
          return candidate;
        }
        const { adoptedAt: _adoptedAt, ...rest } = candidate;
        return {
          ...rest,
          status: "generated" as const,
          revokedAt,
          updatedAt: revokedAt,
        };
      }),
    };
  });
  const updatedRecord: GenerationRecord = {
    ...record,
    batches: updatedBatches,
    adoptionHistory,
  };
  updatedRecord.status = resolveRecordStatus(updatedRecord);
  updatedRecord.events = appendGenerationEvent(record.events, {
    type: "revoke",
    at: revokedAt,
    batchId: active.batchId,
    candidateId: active.candidateId,
    ...(options.reason !== undefined ? { reason: options.reason } : {}),
  });
  return persistRecord(project, updatedRecord).project;
}

export interface RestoreGenerationAdoptionOptions {
  readonly batchId?: string | undefined;
  readonly candidateId?: string | undefined;
  readonly confirmedByUser: boolean;
  readonly adoptedAt?: string | undefined;
  readonly reason?: string | undefined;
}

/**
 * Restores the most recently revoked adoption (or an explicitly named one) by
 * appending a new adoption-history entry. The earlier revoke entry stays intact so
 * the full adopt -> revoke -> restore history remains traceable.
 */
export function restoreGenerationAdoption(
  project: Project,
  recordId: string,
  options: RestoreGenerationAdoptionOptions,
): Project {
  if (options.confirmedByUser !== true) {
    throw new Error("Restore adoption requires explicit user confirmation (confirmedByUser: true).");
  }
  const record = requireRecord(project, recordId);
  const revoked = [...record.adoptionHistory]
    .reverse()
    .find(
      (entry) =>
        entry.revokedAt !== undefined &&
        (options.batchId === undefined || entry.batchId === options.batchId) &&
        (options.candidateId === undefined || entry.candidateId === options.candidateId),
    );
  if (!revoked) {
    throw new Error(`No revoked adoption to restore in generation record "${recordId}".`);
  }
  const batch = requireBatch(record, revoked.batchId);
  const candidate = batch.candidates.find((item) => item.id === revoked.candidateId);
  if (!candidate) {
    throw new Error(
      `Revoked candidate "${revoked.candidateId}" was not found in batch "${revoked.batchId}".`,
    );
  }
  if (candidate.status !== "generated" && candidate.status !== "adopted") {
    throw new Error(
      `Candidate "${revoked.candidateId}" is ${candidate.status} and cannot be restored.`,
    );
  }
  const adoptedAt = options.adoptedAt ?? new Date().toISOString();
  const restored = adoptGenerationCandidate(project, recordId, revoked.batchId, revoked.candidateId, {
    confirmedByUser: true,
    adoptedAt,
    ...(options.reason !== undefined ? { reason: options.reason } : { reason: "restored" }),
  });
  const restoredRecord = requireRecord(restored, recordId);
  const withEvent: GenerationRecord = {
    ...restoredRecord,
    events: appendGenerationEvent(restoredRecord.events, {
      type: "restore",
      at: adoptedAt,
      batchId: revoked.batchId,
      candidateId: revoked.candidateId,
      ...(options.reason !== undefined ? { reason: options.reason } : {}),
    }),
  };
  return persistRecord(restored, withEvent).project;
}

export interface FailGenerationBatchOptions {
  readonly failureReason?: string | undefined;
  readonly failedAt?: string | undefined;
}

/** Marks a batch and its unfinished candidates as failed. */
export function failGenerationBatch(
  project: Project,
  recordId: string,
  batchId: string,
  options: FailGenerationBatchOptions = {},
): Project {
  const record = requireRecord(project, recordId);
  const batch = requireBatch(record, batchId);
  const failedAt = options.failedAt ?? new Date().toISOString();
  const updatedBatch: GenerationBatch = {
    ...batch,
    taskStatus: "failed",
    updatedAt: failedAt,
    ...(options.failureReason !== undefined
      ? { note: options.failureReason }
      : batch.note !== undefined
        ? { note: batch.note }
        : {}),
    candidates: batch.candidates.map((candidate) => {
      if (candidate.status === "generated" || candidate.status === "adopted") {
        return candidate;
      }
      return {
        ...candidate,
        status: "failed" as const,
        failureReason: options.failureReason ?? candidate.failureReason ?? "batch_failed",
        updatedAt: failedAt,
      };
    }),
  };
  const updatedRecord: GenerationRecord = {
    ...record,
    batches: record.batches.map((item) => (item.id === batchId ? updatedBatch : item)),
  };
  updatedRecord.status = resolveRecordStatus(updatedRecord);
  updatedRecord.events = appendGenerationEvent(record.events, {
    type: "fail",
    at: failedAt,
    batchId,
    ...(options.failureReason !== undefined ? { reason: options.failureReason } : {}),
  });
  return persistRecord(project, updatedRecord).project;
}

export interface RetryGenerationBatchOptions {
  readonly newBatchId?: string | undefined;
  readonly candidateCount?: number | undefined;
  readonly createdAt?: string | undefined;
  readonly note?: string | undefined;
  readonly cost?: GenerationCost | undefined;
}

/**
 * Creates a new retry batch linked to the failed/abandoned source batch via
 * `retryOf` and `parentBatchId`, pre-populating pending candidates that preserve
 * per-candidate retry lineage.
 */
export function retryGenerationBatch(
  project: Project,
  recordId: string,
  batchId: string,
  options: RetryGenerationBatchOptions = {},
): Project {
  const record = requireRecord(project, recordId);
  const sourceBatch = requireBatch(record, batchId);
  if (record.batches.some((batch) => batch.retryOf === batchId || batch.parentBatchId === batchId)) {
    throw new Error(`Generation batch "${batchId}" has already been retried.`);
  }
  const createdAt = options.createdAt ?? new Date().toISOString();
  const newBatchId =
    options.newBatchId ?? `${batchId}:retry:${record.batches.length + 1}`;
  if (record.batches.some((batch) => batch.id === newBatchId)) {
    throw new Error(`Generation batch "${newBatchId}" already exists in record "${recordId}".`);
  }
  const candidateCount =
    options.candidateCount ?? Math.max(sourceBatch.candidates.length, 4);
  const candidates: GenerationCandidate[] = Array.from({ length: candidateCount }, (_, index) => {
    const sourceCandidate = sourceBatch.candidates[index];
    return {
      id: `${newBatchId}:cand:${index + 1}`,
      batchId: newBatchId,
      index,
      status: "pending" as const,
      ...(sourceCandidate !== undefined ? { retryOf: sourceCandidate.id } : {}),
      createdAt,
      updatedAt: createdAt,
    };
  });
  const retryBatch: GenerationBatch = {
    id: newBatchId,
    taskStatus: "queued",
    retryOf: batchId,
    parentBatchId: batchId,
    createdAt,
    updatedAt: createdAt,
    cost: options.cost ?? createUnknownGenerationCost("pending candidates"),
    ...(options.note !== undefined ? { note: options.note } : {}),
    candidates,
  };
  const updatedRecord: GenerationRecord = {
    ...record,
    batches: [...record.batches, deepFreeze(cloneJson(retryBatch))],
    status: "retrying",
  };
  updatedRecord.events = appendGenerationEvent(record.events, {
    type: "retry",
    at: createdAt,
    batchId: newBatchId,
    note: batchId,
    ...(options.note !== undefined ? { reason: options.note } : {}),
  });
  return persistRecord(project, updatedRecord).project;
}

export interface AbandonAllGenerationCandidatesOptions {
  readonly abandonedAt?: string | undefined;
  readonly reason?: string | undefined;
}

/** Abandons every batch and candidate, revoking any active adoption. */
export function abandonAllGenerationCandidates(
  project: Project,
  recordId: string,
  options: AbandonAllGenerationCandidatesOptions = {},
): Project {
  const record = requireRecord(project, recordId);
  const abandonedAt = options.abandonedAt ?? new Date().toISOString();
  const active = getActiveAdoption(record);
  const adoptionHistory: GenerationAdoption[] = record.adoptionHistory.map((entry) => {
    if (entry.revokedAt !== undefined) {
      return entry;
    }
    return {
      ...entry,
      revokedAt: abandonedAt,
      ...(options.reason !== undefined ? { revokeReason: options.reason } : {}),
    };
  });
  const batches: GenerationBatch[] = record.batches.map((batch) => ({
    ...batch,
    taskStatus: "abandoned" as const,
    updatedAt: abandonedAt,
    candidates: batch.candidates.map((candidate) => ({
      ...candidate,
      status: "abandoned" as const,
      ...(options.reason !== undefined ? { reason: options.reason } : {}),
      ...(candidate.status === "adopted" || (active && candidate.id === active.candidateId)
        ? { revokedAt: abandonedAt }
        : {}),
      updatedAt: abandonedAt,
    })),
  }));
  const updatedRecord: GenerationRecord = {
    ...record,
    batches,
    adoptionHistory,
    status: "all_abandoned",
  };
  updatedRecord.events = appendGenerationEvent(record.events, {
    type: "abandon",
    at: abandonedAt,
    ...(active !== undefined ? { candidateId: active.candidateId } : {}),
    ...(options.reason !== undefined ? { reason: options.reason } : {}),
  });
  return persistRecord(project, updatedRecord).project;
}

/* -------------------------------------------------------------------------- */
/* Adoption queries                                                            */
/* -------------------------------------------------------------------------- */

export function getActiveAdoption(record: GenerationRecord): GenerationAdoption | undefined {
  for (let index = record.adoptionHistory.length - 1; index >= 0; index -= 1) {
    const entry = record.adoptionHistory[index];
    if (entry && entry.revokedAt === undefined) {
      return entry;
    }
  }
  return undefined;
}

export function getAdoptedCandidate(record: GenerationRecord): GenerationCandidate | undefined {
  const active = getActiveAdoption(record);
  if (!active) {
    return undefined;
  }
  const batch = record.batches.find((item) => item.id === active.batchId);
  const candidate = batch?.candidates.find((item) => item.id === active.candidateId);
  if (!candidate || candidate.status !== "adopted") {
    return undefined;
  }
  return candidate;
}

/* -------------------------------------------------------------------------- */
/* R05: manual candidate backfill, media kind and project metrics              */
/* -------------------------------------------------------------------------- */

export type ManualCandidateStatus = "generated" | "failed" | "abandoned";

export interface ManualGenerationCandidateInput {
  readonly receiptId?: string | undefined;
  readonly id?: string | undefined;
  readonly index?: number | undefined;
  readonly status: ManualCandidateStatus;
  readonly mediaUri?: string | undefined;
  readonly mediaKind?: GenerationCandidate["mediaKind"] | undefined;
  readonly mediaSha256?: string | undefined;
  readonly mediaVersion?: string | undefined;
  readonly reason?: string | undefined;
  readonly failureReason?: string | undefined;
  readonly externalModifications?: GenerationExternalModifications | undefined;
  readonly cost?: GenerationCost | undefined;
  readonly estimatedCost?: GenerationCost | undefined;
  readonly paidCost?: GenerationCost | undefined;
  readonly source?: GenerationCandidate["source"] | undefined;
  readonly createdAt?: string | undefined;
  readonly updatedAt?: string | undefined;
  /** B3: workflow import that produced this candidate (never implies auto-execution). */
  readonly workflowImportId?: string | undefined;
}

export interface ParseManualCandidateOptions {
  readonly defaultCurrency?: string | undefined;
  readonly now?: string | undefined;
}

const UNKNOWN_COST_TOKEN = /^(unknown|unreported|未知|未报告|n\/a|na|\?|-|—)$/i;
const MEDIA_KINDS: readonly NonNullable<GenerationCandidate["mediaKind"]>[] = [
  "image",
  "video",
  "audio",
  "other",
];

function asRecord(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Manual candidate input must be an object.");
  }
  return value as Record<string, unknown>;
}

function optionalTrimmedString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseAmountValue(value: unknown): { amount: number; currency?: string } | "unknown" | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) {
      throw new Error(`Cost amount must be a non-negative finite number, received ${String(value)}.`);
    }
    return { amount: value };
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length === 0) return undefined;
    if (UNKNOWN_COST_TOKEN.test(trimmed)) return "unknown";
    const match = /^(?:([A-Za-z]{3})\s*)?([0-9]+(?:\.[0-9]+)?)\s*(?:([A-Za-z]{3}))?$/.exec(trimmed);
    if (!match) {
      throw new Error(`Invalid cost amount "${trimmed}"; enter a non-negative number or "unknown".`);
    }
    const amount = Number(match[2]);
    if (!Number.isFinite(amount) || amount < 0) {
      throw new Error(`Cost amount must be a non-negative finite number, received "${trimmed}".`);
    }
    const currency = (match[1] ?? match[3])?.toUpperCase();
    return { amount, ...(currency !== undefined ? { currency } : {}) };
  }
  throw new Error("Cost amount must be a number or numeric string.");
}

function normalizeCostValue(
  value: unknown,
  options: { readonly estimated?: boolean; readonly defaultCurrency: string; readonly label: string },
): GenerationCost | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string" || typeof value === "number") {
    const parsed = parseAmountValue(value);
    if (parsed === undefined) return undefined;
    if (parsed === "unknown") {
      return createUnknownGenerationCost(`${options.label} unknown`);
    }
    const currency = parsed.currency ?? options.defaultCurrency;
    const raw = {
      known: true,
      amount: parsed.amount,
      currency,
      ...(options.estimated ? { estimated: true } : {}),
    };
    return deepFreeze(GenerationCostSchema.parse(raw));
  }
  const record = asRecord(value);
  if ("known" in record) {
    let parsed: GenerationCost;
    try {
      parsed = GenerationCostSchema.parse(cloneJson(record));
    } catch {
      throw new Error(`Invalid ${options.label}: expected {known:true, amount, currency} or {known:false, note}.`);
    }
    if (options.estimated && parsed.known && parsed.estimated !== true) {
      parsed = GenerationCostSchema.parse({ ...parsed, estimated: true });
    }
    return deepFreeze(parsed);
  }
  const amountRaw = record.amount ?? record.value;
  const parsedAmount = parseAmountValue(amountRaw);
  if (parsedAmount === undefined) {
    throw new Error(`Invalid ${options.label}: missing amount.`);
  }
  if (parsedAmount === "unknown") {
    return createUnknownGenerationCost(optionalTrimmedString(record.note) ?? `${options.label} unknown`);
  }
  const currency =
    optionalTrimmedString(record.currency)?.toUpperCase() ??
    parsedAmount.currency ??
    options.defaultCurrency;
  const known = record.known === undefined ? true : Boolean(record.known);
  if (!known) {
    return createUnknownGenerationCost(optionalTrimmedString(record.note) ?? `${options.label} unknown`);
  }
  return deepFreeze(
    GenerationCostSchema.parse({
      known: true,
      amount: parsedAmount.amount,
      currency,
      ...(options.estimated ? { estimated: true } : {}),
      ...(optionalTrimmedString(record.note) !== undefined
        ? { note: optionalTrimmedString(record.note) }
        : {}),
    }),
  );
}

function parseExternalModifications(
  raw: Record<string, unknown>,
): GenerationExternalModifications | undefined {
  const nested =
    raw.externalModifications !== undefined && raw.externalModifications !== null
      ? asRecord(raw.externalModifications)
      : {};
  // An empty reported field is an explicit deletion. Preserve the exact external text.
  const prompt = typeof nested.prompt === "string" ? nested.prompt :
    optionalTrimmedString(raw.externalPrompt ?? raw.actualPrompt ?? raw.prompt);
  const negative = typeof nested.negative === "string" ? nested.negative :
    optionalTrimmedString(raw.externalNegative ?? raw.actualNegative ?? raw.negative);
  const note = typeof nested.note === "string" ? nested.note :
    optionalTrimmedString(raw.externalNote ?? raw.platformNote ?? raw.note);
  let params: Record<string, unknown> | undefined;
  const paramsRaw = nested.params ?? raw.externalParams ?? raw.actualParams ?? raw.params;
  if (paramsRaw !== undefined && paramsRaw !== null && paramsRaw !== "") {
    if (typeof paramsRaw === "string") {
      let parsed: unknown;
      try {
        parsed = JSON.parse(paramsRaw);
      } catch {
        throw new Error("External params must be valid JSON object text.");
      }
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("External params JSON must be an object.");
      }
      params = parsed as Record<string, unknown>;
    } else if (typeof paramsRaw === "object" && !Array.isArray(paramsRaw)) {
      params = paramsRaw as Record<string, unknown>;
    } else {
      throw new Error("External params must be an object or JSON object text.");
    }
  }
  if (prompt === undefined && negative === undefined && note === undefined && params === undefined) {
    return undefined;
  }
  return {
    ...(prompt !== undefined ? { prompt } : {}),
    ...(negative !== undefined ? { negative } : {}),
    ...(params !== undefined ? { params } : {}),
    ...(note !== undefined ? { note } : {}),
  };
}

/**
 * Parses a manual/UI backfill payload into a validated candidate input. Unknown or
 * missing cost stays unknown; estimated and paid costs are recorded separately and
 * paid cost is preferred for the effective cost.
 */
export function parseManualCandidateInput(
  rawInput: unknown,
  options: ParseManualCandidateOptions = {},
): ManualGenerationCandidateInput {
  const raw = asRecord(rawInput);
  const defaultCurrency = options.defaultCurrency ?? "CNY";
  const mediaUri = optionalTrimmedString(raw.mediaUri ?? raw.media ?? raw.uri);
  const rawKind = optionalTrimmedString(raw.mediaKind)?.toLowerCase();
  let mediaKind: GenerationCandidate["mediaKind"] | undefined;
  if (rawKind !== undefined) {
    if (!MEDIA_KINDS.includes(rawKind as NonNullable<GenerationCandidate["mediaKind"]>)) {
      throw new Error(`Invalid mediaKind "${rawKind}"; expected image, video, audio or other.`);
    }
    mediaKind = rawKind as NonNullable<GenerationCandidate["mediaKind"]>;
  }
  const rawStatus = optionalTrimmedString(raw.status)?.toLowerCase();
  const failureReason = optionalTrimmedString(raw.failureReason);
  const reason = optionalTrimmedString(raw.reason);
  const status: ManualCandidateStatus =
    rawStatus === undefined
      ? mediaUri !== undefined
        ? "generated"
        : failureReason !== undefined
          ? "failed"
          : "abandoned"
      : rawStatus === "generated" || rawStatus === "failed" || rawStatus === "abandoned"
        ? rawStatus
        : (() => {
            throw new Error(
              `Manual candidate status must be generated, failed or abandoned; adopted/pending states are set by explicit actions. Received "${rawStatus}".`,
            );
          })();
  if (status === "generated" && mediaUri === undefined) {
    throw new Error("Generated manual candidates require a media URI or local image/video file.");
  }
  let resolvedKind = mediaKind;
  if (status === "generated" && resolvedKind === undefined) {
    resolvedKind = inferMediaKindFromUri(mediaUri);
    if (resolvedKind === undefined) {
      throw new Error(
        "Media kind could not be determined from the URI; specify mediaKind (image/video/audio/other).",
      );
    }
  }
  if (status === "generated" && resolvedKind !== undefined && mediaUri !== undefined) {
    const inferred = inferMediaKindFromUri(mediaUri);
    if (
      inferred !== undefined &&
      inferred !== resolvedKind &&
      (mediaUri.trim().startsWith("data:") || inferred === "video" || inferred === "image")
    ) {
      throw new Error(
        `Media kind "${resolvedKind}" conflicts with the media URI type "${inferred}"; video/audio originals keep their kind and need an explicit frame image for keyframes.`,
      );
    }
  }
  if (mediaKind === undefined && status !== "generated" && mediaUri !== undefined) {
    resolvedKind = inferMediaKindFromUri(mediaUri) ?? "image";
  }
  const rawIndex = raw.index;
  let index: number | undefined;
  if (rawIndex !== undefined && rawIndex !== null && rawIndex !== "") {
    const parsedIndex = typeof rawIndex === "string" ? Number(rawIndex) : rawIndex;
    if (typeof parsedIndex !== "number" || !Number.isInteger(parsedIndex) || parsedIndex < 0) {
      throw new Error(`Candidate index must be a non-negative integer, received ${typeof rawIndex === "string" || typeof rawIndex === "number" ? rawIndex : typeof rawIndex}.`);
    }
    index = parsedIndex;
  }
  const rawSource = optionalTrimmedString(raw.source);
  if (rawSource !== undefined && !["manual", "external", "provider", "import"].includes(rawSource)) {
    throw new Error(`Invalid candidate source "${rawSource}".`);
  }
  const currency = optionalTrimmedString(raw.currency)?.toUpperCase() ?? defaultCurrency;
  const estimatedCost = normalizeCostValue(
    raw.estimatedCost ?? raw.estimatedAmount ?? raw.estimated,
    { estimated: true, defaultCurrency: currency, label: "estimated cost" },
  );
  const paidCost = normalizeCostValue(
    raw.paidCost ?? raw.paidAmount ?? raw.paid,
    { estimated: false, defaultCurrency: currency, label: "paid cost" },
  );
  const explicitCostUnknown =
    raw.costKnown === false ||
    raw.costStatus === "unknown" ||
    raw.unknownCost === true ||
    (typeof raw.cost === "string" && UNKNOWN_COST_TOKEN.test(raw.cost.trim()));
  let effectiveCost: GenerationCost | undefined;
  if (explicitCostUnknown) {
    effectiveCost = createUnknownGenerationCost(
      optionalTrimmedString(raw.costNote) ?? "cost unknown",
    );
  } else if (paidCost !== undefined) {
    effectiveCost = paidCost;
  } else if (estimatedCost !== undefined) {
    effectiveCost = estimatedCost;
  } else if (raw.cost !== undefined || raw.costAmount !== undefined) {
    effectiveCost = normalizeCostValue(raw.cost ?? raw.costAmount, {
      estimated: false,
      defaultCurrency: currency,
      label: "cost",
    });
  }
  const externalModifications = parseExternalModifications(raw);
  const createdAt = optionalTrimmedString(raw.createdAt) ?? options.now;
  const updatedAt = optionalTrimmedString(raw.updatedAt) ?? createdAt;
  const id = optionalTrimmedString(raw.id);
  const receiptId = optionalTrimmedString(raw.receiptId);
  return {
    ...(receiptId !== undefined ? { receiptId } : {}),
    ...(id !== undefined ? { id } : {}),
    ...(index !== undefined ? { index } : {}),
    status,
    ...(mediaUri !== undefined ? { mediaUri } : {}),
    ...(resolvedKind !== undefined ? { mediaKind: resolvedKind } : {}),
    ...(optionalTrimmedString(raw.mediaSha256) !== undefined
      ? { mediaSha256: optionalTrimmedString(raw.mediaSha256) }
      : {}),
    ...(optionalTrimmedString(raw.mediaVersion) !== undefined
      ? { mediaVersion: optionalTrimmedString(raw.mediaVersion) }
      : {}),
    ...(reason !== undefined ? { reason } : {}),
    ...(failureReason !== undefined ? { failureReason } : {}),
    ...(externalModifications !== undefined ? { externalModifications } : {}),
    ...(effectiveCost !== undefined ? { cost: effectiveCost } : {}),
    ...(estimatedCost !== undefined ? { estimatedCost } : {}),
    ...(paidCost !== undefined ? { paidCost } : {}),
    source: (rawSource as ManualGenerationCandidateInput["source"]) ?? "manual",
    ...(optionalTrimmedString(raw.workflowImportId) !== undefined
      ? { workflowImportId: optionalTrimmedString(raw.workflowImportId) }
      : {}),
    ...(createdAt !== undefined ? { createdAt } : {}),
    ...(updatedAt !== undefined ? { updatedAt } : {}),
  };
}

function candidateMediaKey(candidate: {
  mediaUri?: string | undefined;
  mediaSha256?: string | undefined;
}): string | undefined {
  const uri = candidate.mediaUri?.trim();
  if (uri) return `uri:${uri}`;
  const sha = candidate.mediaSha256?.trim();
  return sha ? `sha:${sha}` : undefined;
}

function hasPlaceholderBatchCost(batch: GenerationBatch): boolean {
  return (
    batch.candidates.every(
      (candidate) =>
        candidate.status === "pending" &&
        candidate.cost === undefined &&
        candidate.paidCost === undefined &&
        candidate.estimatedCost === undefined,
    ) &&
    batch.cost.known === false &&
    batch.cost.amountsByCurrency === undefined &&
    batch.cost.unreportedCount === undefined &&
    /pending candidates/i.test(batch.cost.note ?? "")
  );
}

function mergeBatchCostFromCandidates(
  batch: GenerationBatch,
  candidates: readonly GenerationCandidate[],
): { cost: GenerationCost; costBasis: "explicit" | "candidates" } {
  const existingCandidateCosts = batch.candidates
    .map((candidate) => candidate.cost)
    .filter((entry): entry is GenerationCost => entry !== undefined);
  const candidateCosts = candidates
    .map((candidate) => candidate.cost)
    .filter((entry): entry is GenerationCost => entry !== undefined);
  const placeholder = hasPlaceholderBatchCost(batch);
  const explicitKnownBase =
    !placeholder &&
    (batch.costBasis === "explicit" ||
      (existingCandidateCosts.length === 0 &&
        (batch.cost.known || batch.cost.amountsByCurrency !== undefined)));
  if (explicitKnownBase) {
    const baseKnownCosts: GenerationCost[] = [];
    if (batch.cost.known && batch.cost.amount !== undefined && batch.cost.currency !== undefined) {
      baseKnownCosts.push(
        createKnownGenerationCost(
          batch.cost.amount,
          batch.cost.currency,
          batch.cost.note,
        ),
      );
    } else if (batch.cost.amountsByCurrency !== undefined) {
      for (const [currency, amount] of Object.entries(batch.cost.amountsByCurrency)) {
        baseKnownCosts.push(createKnownGenerationCost(amount, currency));
      }
    }
    // Candidate known costs are detail only when a batch-level known total exists;
    // unknown candidate costs still surface as unreported so partial fees stay honest.
    const unknownOnly = candidateCosts
      .filter((cost) => !cost.known)
      .map((cost) => cost);
    return {
      cost: aggregateGenerationCosts([...baseKnownCosts, ...unknownOnly]),
      costBasis: "explicit",
    };
  }
  // A previous candidate total (including an unknown count) is not an additional bill.
  return {
    cost: candidateCosts.length || placeholder ? aggregateGenerationCosts(candidateCosts) : batch.cost,
    costBasis: "candidates",
  };
}

function aggregateOptionalCosts(
  candidates: readonly GenerationCandidate[],
  pick: (candidate: GenerationCandidate) => GenerationCost | undefined,
): GenerationCost | undefined {
  const costs = candidates.map(pick).filter((entry): entry is GenerationCost => entry !== undefined);
  if (costs.length === 0) return undefined;
  return aggregateGenerationCosts(costs);
}

export interface AddManualGenerationCandidateResult {
  readonly project: Project;
  readonly record: GenerationRecord;
  readonly batchId: string;
  readonly candidate: GenerationCandidate;
  /** True when an identical/existing candidate was found and the project was left unchanged. */
  readonly duplicate: boolean;
  /** True when a new candidate was appended or a pending placeholder slot was filled. */
  readonly created: boolean;
  /** True when an existing non-pending candidate was preserved untouched. */
  readonly preserved: boolean;
}

export function hasDeliveryReceipt(deliveries: Project["offlineDeliveries"], receiptId: string): boolean {
  return Boolean(deliveries?.some(delivery => delivery.items.some(item =>
    item.externalBackfillEntry?.receiptId === receiptId ||
    item.externalBackfillEntries?.some(entry => entry.receiptId === receiptId))));
}

export function hasGenerationReceipt(project: Project, receiptId: string): boolean {
  return Boolean(project.generationRecords?.some(record => record.batches.some(batch =>
    batch.candidates.some(candidate => candidate.receiptId === receiptId))));
}

/**
 * Adds one manual/external candidate to a real batch without overwriting any existing
 * candidate status, reason or known cost. Duplicate imports are idempotent (same
 * project returned). Pending retry placeholders may be filled; all other candidates
 * are append-only. If no batch exists and batchId is omitted, a first batch is created.
 */
export function addManualGenerationCandidate(
  project: Project,
  recordId: string,
  batchId: string | undefined | null,
  rawInput: ManualGenerationCandidateInput | unknown,
  options: ParseManualCandidateOptions = {},
): AddManualGenerationCandidateResult {
  const now = options.now ?? new Date().toISOString();
  const input = parseManualCandidateInput(rawInput, { ...options, now });
  let workingProject = project;
  let record = requireRecord(workingProject, recordId);
  if (input.receiptId !== undefined) {
    if (hasDeliveryReceipt(project.offlineDeliveries, input.receiptId) ||
        project.pendingExternalReceipts?.some(entry => entry.receiptId === input.receiptId)) {
      throw new Error("Receipt already belongs to a delivery or is pending review.");
    }
    for (const existingRecord of project.generationRecords ?? []) {
      for (const existingBatch of existingRecord.batches) {
        const candidate = existingBatch.candidates.find((entry) => entry.receiptId === input.receiptId);
        if (!candidate) continue;
        if (existingRecord.id !== recordId) {
          throw new Error("Receipt already belongs to another generation record.");
        }
        const differs = (["mediaUri", "mediaKind", "mediaSha256", "mediaVersion", "workflowImportId", "externalModifications", "cost", "estimatedCost", "paidCost"] as const)
          .some((key) => input[key] !== undefined && canonicalJson(input[key]) !== canonicalJson(candidate[key]));
        if (differs) {
          throw new Error("Receipt already has a different result. Use a separate receipt for an independent result.");
        }
        return { project, record, batchId: existingBatch.id, candidate, duplicate: true, created: false, preserved: true };
      }
    }
  }
  let resolvedBatchId = batchId ?? record.batches[record.batches.length - 1]?.id;
  if (resolvedBatchId === undefined) {
    workingProject = startGenerationBatch(workingProject, recordId, {
      createdAt: now,
      note: "manual backfill",
    });
    record = requireRecord(workingProject, recordId);
    resolvedBatchId = record.batches[record.batches.length - 1]!.id;
  }
  const batch = requireBatch(record, resolvedBatchId);
  if (batch.taskStatus === "abandoned") {
    throw new Error(`Generation batch "${resolvedBatchId}" is abandoned and cannot receive candidates.`);
  }
  const mediaKey = candidateMediaKey(input);
  const existingById =
    input.id !== undefined ? batch.candidates.find((candidate) => candidate.id === input.id) : undefined;
  const existingByMedia =
    input.receiptId === undefined && mediaKey !== undefined
      ? batch.candidates.find((candidate) => candidateMediaKey(candidate) === mediaKey)
      : undefined;
  const existingMatch = existingById ?? existingByMedia;
  if (existingMatch && input.receiptId !== undefined && existingMatch.receiptId !== undefined && existingMatch.receiptId !== input.receiptId) {
    throw new Error("Candidate id already belongs to another receipt.");
  }
  if (existingMatch) {
    if (existingMatch.status === "pending") {
      // Fill the pending placeholder in place (retry batch), preserving retry lineage.
      const createdAt = existingMatch.createdAt;
      const updatedAt = input.updatedAt ?? now;
      const filled: GenerationCandidate = {
        ...existingMatch,
        ...(input.receiptId !== undefined ? { receiptId: input.receiptId } : {}),
        status: input.status,
        ...(input.mediaUri !== undefined ? { mediaUri: input.mediaUri } : {}),
        ...(input.mediaKind !== undefined ? { mediaKind: input.mediaKind } : {}),
        ...(input.mediaSha256 !== undefined ? { mediaSha256: input.mediaSha256 } : {}),
        ...(input.mediaVersion !== undefined ? { mediaVersion: input.mediaVersion } : {}),
        ...(input.reason !== undefined ? { reason: input.reason } : {}),
        ...(input.failureReason !== undefined ? { failureReason: input.failureReason } : {}),
        ...(input.externalModifications !== undefined
          ? { externalModifications: cloneJson(input.externalModifications) }
          : {}),
        ...(input.cost !== undefined ? { cost: input.cost } : {}),
        ...(input.estimatedCost !== undefined ? { estimatedCost: input.estimatedCost } : {}),
        ...(input.paidCost !== undefined ? { paidCost: input.paidCost } : {}),
        ...(input.source !== undefined ? { source: input.source } : {}),
        ...(input.workflowImportId !== undefined ? { workflowImportId: input.workflowImportId } : {}),
        createdAt,
        updatedAt,
      };
      return persistManualCandidate(
        workingProject,
        record,
        batch,
        filled,
        true,
        false,
        now,
      );
    }
    // Existing non-pending result must never be overwritten; identical re-import is idempotent.
    return {
      project,
      record,
      batchId: resolvedBatchId,
      candidate: existingMatch,
      duplicate: true,
      created: false,
      preserved: true,
    };
  }
  // Choose index: explicit pending slot, else explicit free index, else next free index.
  let index: number;
  if (input.index !== undefined) {
    const atIndex = batch.candidates.find((candidate) => candidate.index === input.index);
    if (atIndex === undefined) {
      index = input.index;
    } else if (atIndex.status === "pending") {
      index = input.index;
    } else {
      index = Math.max(-1, ...batch.candidates.map((candidate) => candidate.index)) + 1;
    }
  } else {
    const pendingSlot = batch.candidates.find((candidate) => candidate.status === "pending");
    index = pendingSlot
      ? pendingSlot.index
      : Math.max(-1, ...batch.candidates.map((candidate) => candidate.index)) + 1;
  }
  const occupiedAt = batch.candidates.find((candidate) => candidate.index === index);
  if (occupiedAt && occupiedAt.status === "pending") {
    const updatedAt = input.updatedAt ?? now;
    const filled: GenerationCandidate = {
      ...occupiedAt,
      ...(input.receiptId !== undefined ? { receiptId: input.receiptId } : {}),
      status: input.status,
      ...(input.mediaUri !== undefined ? { mediaUri: input.mediaUri } : {}),
      ...(input.mediaKind !== undefined ? { mediaKind: input.mediaKind } : {}),
      ...(input.mediaSha256 !== undefined ? { mediaSha256: input.mediaSha256 } : {}),
      ...(input.mediaVersion !== undefined ? { mediaVersion: input.mediaVersion } : {}),
      ...(input.reason !== undefined ? { reason: input.reason } : {}),
      ...(input.failureReason !== undefined ? { failureReason: input.failureReason } : {}),
      ...(input.externalModifications !== undefined
        ? { externalModifications: cloneJson(input.externalModifications) }
        : {}),
      ...(input.cost !== undefined ? { cost: input.cost } : {}),
      ...(input.estimatedCost !== undefined ? { estimatedCost: input.estimatedCost } : {}),
      ...(input.paidCost !== undefined ? { paidCost: input.paidCost } : {}),
      ...(input.source !== undefined ? { source: input.source } : {}),
      ...(input.workflowImportId !== undefined ? { workflowImportId: input.workflowImportId } : {}),
      updatedAt,
    };
    return persistManualCandidate(workingProject, record, batch, filled, true, false, now);
  }
  const usedIds = new Set(batch.candidates.map((candidate) => candidate.id));
  let candidateId = input.id ?? `${resolvedBatchId}:cand:${index + 1}`;
  if (input.id === undefined && usedIds.has(candidateId)) {
    let suffix = index + 2;
    while (usedIds.has(`${resolvedBatchId}:cand:${suffix}`)) {
      suffix += 1;
    }
    candidateId = `${resolvedBatchId}:cand:${suffix}`;
  }
  const createdAt = input.createdAt ?? now;
  const updatedAt = input.updatedAt ?? createdAt;
  const candidate: GenerationCandidate = {
    ...(input.receiptId !== undefined ? { receiptId: input.receiptId } : {}),
    id: candidateId,
    batchId: resolvedBatchId,
    index,
    status: input.status,
    ...(input.mediaUri !== undefined ? { mediaUri: input.mediaUri } : {}),
    ...(input.mediaKind !== undefined ? { mediaKind: input.mediaKind } : {}),
    ...(input.mediaSha256 !== undefined ? { mediaSha256: input.mediaSha256 } : {}),
    ...(input.mediaVersion !== undefined ? { mediaVersion: input.mediaVersion } : {}),
    ...(input.reason !== undefined ? { reason: input.reason } : {}),
    ...(input.failureReason !== undefined ? { failureReason: input.failureReason } : {}),
    ...(input.externalModifications !== undefined
      ? { externalModifications: cloneJson(input.externalModifications) }
      : {}),
    ...(input.cost !== undefined ? { cost: input.cost } : {}),
    ...(input.estimatedCost !== undefined ? { estimatedCost: input.estimatedCost } : {}),
    ...(input.paidCost !== undefined ? { paidCost: input.paidCost } : {}),
    ...(input.source !== undefined ? { source: input.source } : {}),
    ...(input.workflowImportId !== undefined ? { workflowImportId: input.workflowImportId } : {}),
    createdAt,
    updatedAt,
  };
  return persistManualCandidate(workingProject, record, batch, candidate, false, false, now);
}

function persistManualCandidate(
  project: Project,
  record: GenerationRecord,
  batch: GenerationBatch,
  candidate: GenerationCandidate,
  filledPending: boolean,
  preserved: boolean,
  now: string,
  eventType?: "revoke_manual_backfill",
): AddManualGenerationCandidateResult {
  const existingAtSameIndex = batch.candidates.find(
    (entry) => entry.index === candidate.index && entry.id !== candidate.id,
  );
  const candidates = [
    ...batch.candidates.filter(
      (entry) => entry.id !== candidate.id && entry.index !== candidate.index,
    ),
    candidate,
  ]
    .concat(existingAtSameIndex ? [existingAtSameIndex] : [])
    .sort((a, b) => a.index - b.index);
  const { cost, costBasis } = mergeBatchCostFromCandidates(batch, candidates);
  const estimatedCost = aggregateOptionalCosts(candidates, (entry) => entry.estimatedCost);
  const paidCost = aggregateOptionalCosts(candidates, (entry) => entry.paidCost);
  const taskStatus = resolveBatchTaskStatus(candidates);
  const updatedBatch: GenerationBatch = {
    ...batch,
    taskStatus,
    updatedAt: now,
    cost,
    costBasis,
    ...(estimatedCost !== undefined
      ? { estimatedCost }
      : batch.estimatedCost !== undefined && batch.costBasis === "explicit"
        ? { estimatedCost: batch.estimatedCost }
        : {}),
    ...(paidCost !== undefined
      ? { paidCost }
      : batch.paidCost !== undefined && batch.costBasis === "explicit"
        ? { paidCost: batch.paidCost }
        : {}),
    source: batch.source ?? candidate.source ?? "manual",
    candidates,
  };
  const updatedRecord: GenerationRecord = {
    ...record,
    batches: record.batches.map((item) => (item.id === batch.id ? updatedBatch : item)),
  };
  updatedRecord.status = resolveRecordStatus(updatedRecord);
  updatedRecord.events = appendGenerationEvent(record.events, {
    type: eventType ?? (filledPending ? "fill_pending" : "manual_backfill"),
    at: now,
    batchId: batch.id,
    candidateId: candidate.id,
    ...(candidate.status === "failed" && candidate.failureReason !== undefined
      ? { reason: candidate.failureReason }
      : candidate.reason !== undefined
        ? { reason: candidate.reason }
        : {}),
  });
  // Validate the change while retaining historical requests and unknown archive fields.
  GenerationRecordSchema.parse(updatedRecord);
  const persistedRecord = deepFreeze(updatedRecord);
  return {
    project: replaceRecord(project, persistedRecord),
    record: persistedRecord,
    batchId: batch.id,
    candidate,
    duplicate: false,
    created: true,
    preserved,
  };
}

/** Revokes one manual result while retaining its receipt, media, costs and original request. */
export function revokeManualGenerationCandidate(
  project: Project,
  recordId: string,
  batchId: string,
  candidateId: string,
  now = new Date().toISOString(),
): Project {
  const record = requireRecord(project, recordId);
  const batch = requireBatch(record, batchId);
  const candidate = batch.candidates.find((entry) => entry.id === candidateId);
  if (!candidate || candidate.status === "pending" || candidate.status === "adopted" || candidate.source === "provider") {
    throw new Error("Select an unadopted manual result to revoke.");
  }
  if (candidate.status === "abandoned") return project;
  return persistManualCandidate(project, record, batch, { ...candidate, status: "abandoned", revokedAt: now, updatedAt: now }, false, false, now, "revoke_manual_backfill").project;
}

export interface BackfillManualCandidatesInput {
  readonly batchId?: string | undefined;
  readonly candidates: readonly unknown[];
  readonly now?: string | undefined;
  readonly defaultCurrency?: string | undefined;
  readonly batchNote?: string | undefined;
}

export interface BackfillManualCandidatesResult {
  readonly project: Project;
  readonly record: GenerationRecord;
  readonly batchId: string;
  readonly candidates: readonly GenerationCandidate[];
  readonly added: number;
  readonly duplicates: number;
}

/** Convenience wrapper adding multiple manual candidates to one real batch (creating it if needed). */
export function backfillManualCandidates(
  project: Project,
  recordId: string,
  input: BackfillManualCandidatesInput,
): BackfillManualCandidatesResult {
  const now = input.now ?? new Date().toISOString();
  let workingProject = project;
  let record = requireRecord(workingProject, recordId);
  let batchId = input.batchId ?? record.batches[record.batches.length - 1]?.id;
  if (batchId === undefined) {
    workingProject = startGenerationBatch(workingProject, recordId, {
      createdAt: now,
      note: input.batchNote ?? "manual backfill",
    });
    record = requireRecord(workingProject, recordId);
    batchId = record.batches[record.batches.length - 1]!.id;
  }
  const addedCandidates: GenerationCandidate[] = [];
  let added = 0;
  let duplicates = 0;
  for (const raw of input.candidates) {
    const result = addManualGenerationCandidate(workingProject, recordId, batchId, raw, {
      now,
      ...(input.defaultCurrency !== undefined ? { defaultCurrency: input.defaultCurrency } : {}),
    });
    workingProject = result.project;
    if (result.created) {
      added += 1;
      addedCandidates.push(result.candidate);
    } else {
      duplicates += 1;
    }
  }
  record = requireRecord(workingProject, recordId);
  return {
    project: workingProject,
    record,
    batchId,
    candidates: addedCandidates,
    added,
    duplicates,
  };
}

/** Explicitly sets/repairs a candidate's media kind (e.g. before deriving a next shot). */
export function setGenerationCandidateMediaKind(
  project: Project,
  recordId: string,
  batchId: string,
  candidateId: string,
  mediaKind: NonNullable<GenerationCandidate["mediaKind"]>,
  now: string = new Date().toISOString(),
): Project {
  if (!MEDIA_KINDS.includes(mediaKind)) {
    throw new Error(`Invalid mediaKind "${String(mediaKind)}".`);
  }
  const record = requireRecord(project, recordId);
  const batch = requireBatch(record, batchId);
  const candidate = batch.candidates.find((item) => item.id === candidateId);
  if (!candidate) {
    throw new Error(`Candidate "${candidateId}" was not found in batch "${batchId}".`);
  }
  if (candidate.status !== "generated" && candidate.status !== "adopted") {
    throw new Error(`Candidate "${candidateId}" is ${candidate.status}; only generated/adopted media can set its kind.`);
  }
  const updatedBatch: GenerationBatch = {
    ...batch,
    updatedAt: now,
    candidates: batch.candidates.map((entry) =>
      entry.id === candidateId ? { ...entry, mediaKind, updatedAt: now } : entry,
    ),
  };
  const updatedRecord: GenerationRecord = {
    ...record,
    batches: record.batches.map((item) => (item.id === batchId ? updatedBatch : item)),
    events: appendGenerationEvent(record.events, {
      type: "set_media_kind",
      at: now,
      batchId,
      candidateId,
      note: mediaKind,
    }),
  };
  return persistRecord(project, updatedRecord).project;
}

export interface ProjectGenerationMetrics {
  readonly closedShotIds: readonly string[];
  readonly unclosedShotIds: readonly string[];
  readonly closedShotCount: number;
  readonly finalizedShotIds: readonly string[];
  readonly finalizedShotCount: number;
  readonly firstRoundDirectAdoptedShotCount: number;
  readonly firstRoundDirectAdoptionRate: number | null;
  /** Candidates with actual output (generated/adopted/abandoned); failed/pending excluded. */
  readonly generatedCandidateCount: number;
  readonly failedCandidateCount: number;
  readonly candidatesPerFinalizedShot: number | null;
  readonly totalBatchCount: number;
  readonly totalBillGroupCount: number;
  readonly knownCostBatchIds: readonly string[];
  readonly unknownCostBatchIds: readonly string[];
  readonly knownCostBatchCount: number;
  readonly unknownCostBatchCount: number;
  readonly knownCostCoverage: number | null;
  readonly costCoverage: number | null;
  readonly knownCostByCurrency: Readonly<Record<string, number>>;
  readonly knownCostTotal: GenerationCost;
  readonly knownCostPerFinalizedShot: GenerationCost | null;
  readonly knownCostPerFinalizedShotByCurrency: Readonly<Record<string, number>>;
  readonly failedBatchCount: number;
  readonly abandonedBatchCount: number;
  readonly unreportedCostCount: number;
  readonly externalMissingBatchIds: readonly string[];
  readonly notes: readonly string[];
}

const TERMINAL_BATCH_STATUSES: ReadonlySet<GenerationBatch["taskStatus"]> = new Set([
  "succeeded",
  "failed",
  "abandoned",
]);

interface BatchCostGroup {
  readonly key: string;
  readonly batchIds: string[];
  readonly costs: GenerationCost[];
}

function buildBatchCostGroups(records: readonly GenerationRecord[]): BatchCostGroup[] {
  const groups = new Map<string, { batchIds: string[]; costs: GenerationCost[] }>();
  for (const record of records) {
    for (const batch of record.batches) {
      const key = batch.billId !== undefined ? `bill:${batch.billId}` : `batch:${batch.id}`;
      const existing = groups.get(key) ?? { batchIds: [], costs: [] };
      existing.batchIds.push(batch.id);
      existing.costs.push(batch.cost);
      groups.set(key, existing);
    }
  }
  return Array.from(groups.entries()).map(([key, group]) => ({
    key,
    batchIds: group.batchIds,
    costs: group.costs,
  }));
}

function resolveBillGroupCost(group: BatchCostGroup): GenerationCost {
  // Batches sharing a billId are billed once: never sum duplicate known totals.
  const known = group.costs.filter(
    (cost) => cost.known && cost.amount !== undefined && cost.currency !== undefined,
  );
  if (known.length > 0) {
    const byCurrency = new Map<string, number>();
    for (const cost of known) {
      const currency = cost.currency!;
      byCurrency.set(currency, Math.max(byCurrency.get(currency) ?? 0, cost.amount!));
    }
    if (byCurrency.size === 1) {
      const [currency, amount] = Array.from(byCurrency.entries())[0]!;
      return createKnownGenerationCost(amount, currency);
    }
    return aggregateGenerationCosts(
      Array.from(byCurrency.entries()).map(([currency, amount]) =>
        createKnownGenerationCost(amount, currency),
      ),
    );
  }
  return aggregateGenerationCosts(group.costs);
}

/**
 * Computes project-level generation metrics using the acceptance T10 definitions:
 * - closed shots: shots with >=1 batch, all batches terminal (succeeded/failed/abandoned);
 * - first-round direct adoption rate: first-batch adoption with no regeneration / closed shots;
 * - candidates per finalized shot: all actual generated candidates (incl. abandoned, excl. failed/pending) / finalized shots;
 * - known cost per finalized shot: all known cost (incl. failed/abandoned, bills deduped by billId) / finalized shots, per currency;
 * - cost coverage: known bill groups / all bill groups (batches without billId count once each).
 * Only-export projects (no batches) add no cost/adoption metrics; zero finalized shots yield null denominators.
 */
export function computeProjectGenerationMetrics(project: Project): ProjectGenerationMetrics {
  const records = project.generationRecords ?? [];
  const recordsByShot = new Map<string, GenerationRecord[]>();
  for (const record of records) {
    const list = recordsByShot.get(record.shotId) ?? [];
    list.push(record);
    recordsByShot.set(record.shotId, list);
  }
  const closedShotIds: string[] = [];
  const unclosedShotIds: string[] = [];
  const finalizedShotIds: string[] = [];
  let directAdopted = 0;
  for (const [shotId, shotRecords] of recordsByShot) {
    const batches = shotRecords.flatMap((record) =>
      record.batches.map((batch) => ({ record, batch })),
    );
    if (batches.length === 0) {
      continue;
    }
    const isClosed = batches.every(({ batch }) => TERMINAL_BATCH_STATUSES.has(batch.taskStatus));
    if (!isClosed) {
      unclosedShotIds.push(shotId);
      continue;
    }
    closedShotIds.push(shotId);
    const activeEntries = shotRecords
      .map((record) => ({ record, active: getActiveAdoption(record) }))
      .filter(
        (entry): entry is { record: GenerationRecord; active: GenerationAdoption } =>
          entry.active !== undefined && getAdoptedCandidate(entry.record) !== undefined,
      );
    if (activeEntries.length > 0) {
      finalizedShotIds.push(shotId);
      const sortedBatches = [...batches].sort((a, b) =>
        a.batch.createdAt === b.batch.createdAt
          ? a.batch.id.localeCompare(b.batch.id)
          : a.batch.createdAt.localeCompare(b.batch.createdAt),
      );
      const firstBatch = sortedBatches[0]!;
      const adoptedInFirst = activeEntries.some(
        (entry) =>
          entry.active.batchId === firstBatch.batch.id &&
          entry.record.id === firstBatch.record.id,
      );
      if (adoptedInFirst && sortedBatches.length === 1) {
        directAdopted += 1;
      }
    }
  }
  closedShotIds.sort();
  unclosedShotIds.sort();
  finalizedShotIds.sort();
  let generatedCandidateCount = 0;
  let failedCandidateCount = 0;
  for (const record of records) {
    for (const batch of record.batches) {
      for (const candidate of batch.candidates) {
        if (
          candidate.status === "generated" ||
          candidate.status === "adopted" ||
          candidate.status === "abandoned"
        ) {
          generatedCandidateCount += 1;
        } else if (candidate.status === "failed") {
          failedCandidateCount += 1;
        }
      }
    }
  }
  const groups = buildBatchCostGroups(records);
  const groupCosts = groups.map((group) => resolveBillGroupCost(group));
  const knownCostBatchIds: string[] = [];
  const unknownCostBatchIds: string[] = [];
  for (let index = 0; index < groups.length; index += 1) {
    const group = groups[index]!;
    const cost = groupCosts[index]!;
    if (cost.known) {
      knownCostBatchIds.push(...group.batchIds);
    } else {
      unknownCostBatchIds.push(...group.batchIds);
    }
  }
  const totalBillGroupCount = groups.length;
  const knownCostBatchCount = groups.filter((_, index) => groupCosts[index]!.known).length;
  const unknownCostBatchCount = totalBillGroupCount - knownCostBatchCount;
  const knownCostCoverage =
    totalBillGroupCount > 0 ? knownCostBatchCount / totalBillGroupCount : null;
  const knownCostByCurrency = knownAmountsByCurrency(groupCosts);
  const knownCostTotal = aggregateGenerationCosts(groupCosts);
  const unreportedCostCount = groupCosts.reduce(
    (sum, cost) => sum + (cost.unreportedCount ?? (cost.known ? 0 : 1)),
    0,
  );
  const finalizedShotCount = finalizedShotIds.length;
  const knownCostPerFinalizedShotByCurrency: Record<string, number> = {};
  if (finalizedShotCount > 0) {
    for (const [currency, amount] of Object.entries(knownCostByCurrency)) {
      knownCostPerFinalizedShotByCurrency[currency] = roundCost(amount / finalizedShotCount);
    }
  }
  let knownCostPerFinalizedShot: GenerationCost | null = null;
  if (finalizedShotCount > 0) {
    const perCurrency = Object.entries(knownCostPerFinalizedShotByCurrency);
    if (perCurrency.length === 1 && unreportedCostCount === 0) {
      const [currency, amount] = perCurrency[0]!;
      knownCostPerFinalizedShot = deepFreeze(
        GenerationCostSchema.parse({ known: true, amount, currency }),
      );
    } else {
      knownCostPerFinalizedShot = deepFreeze(
        GenerationCostSchema.parse({
          known: false,
          ...(perCurrency.length > 0
            ? { amountsByCurrency: knownCostPerFinalizedShotByCurrency }
            : {}),
          ...(unreportedCostCount > 0 ? { unreportedCount: unreportedCostCount } : {}),
          note: [
            ...perCurrency.map(([currency, amount]) => `${currency} ${formatAmount(amount)}`),
            ...(unreportedCostCount > 0 ? [`unknown x${unreportedCostCount}`] : []),
          ].join("; "),
        }),
      );
    }
  }
  let failedBatchCount = 0;
  let abandonedBatchCount = 0;
  for (const record of records) {
    for (const batch of record.batches) {
      if (batch.taskStatus === "failed") failedBatchCount += 1;
      if (batch.taskStatus === "abandoned") abandonedBatchCount += 1;
    }
  }
  const notes: string[] = [];
  if (records.every((record) => record.batches.length === 0)) {
    notes.push(
      "No generation batches: capture/export-only work adds no cost, candidate or adoption metrics.",
    );
  }
  if (finalizedShotCount === 0 && generatedCandidateCount > 0) {
    notes.push("No finalized shots: per-finalized-shot metrics have no denominator.");
  }
  if (unreportedCostCount > 0) {
    notes.push(
      "Some costs are unknown/unreported; known amounts are preserved per currency and missing external charges cannot be inferred.",
    );
  }
  if (unclosedShotIds.length > 0) {
    notes.push(`Unclosed shots listed separately: ${unclosedShotIds.join(", ")}.`);
  }
  return {
    closedShotIds,
    unclosedShotIds,
    closedShotCount: closedShotIds.length,
    finalizedShotIds,
    finalizedShotCount,
    firstRoundDirectAdoptedShotCount: directAdopted,
    firstRoundDirectAdoptionRate:
      closedShotIds.length > 0 ? directAdopted / closedShotIds.length : null,
    generatedCandidateCount,
    failedCandidateCount,
    candidatesPerFinalizedShot:
      finalizedShotCount > 0 ? generatedCandidateCount / finalizedShotCount : null,
    totalBatchCount: records.reduce((sum, record) => sum + record.batches.length, 0),
    totalBillGroupCount,
    knownCostBatchIds,
    unknownCostBatchIds,
    knownCostBatchCount,
    unknownCostBatchCount,
    knownCostCoverage,
    costCoverage: knownCostCoverage,
    knownCostByCurrency,
    knownCostTotal,
    knownCostPerFinalizedShot,
    knownCostPerFinalizedShotByCurrency,
    failedBatchCount,
    abandonedBatchCount,
    unreportedCostCount,
    externalMissingBatchIds: unknownCostBatchIds,
    notes,
  };
}

/* -------------------------------------------------------------------------- */
/* Import dedupe, persistence, versioning and next-shot derivation             */
/* -------------------------------------------------------------------------- */

export interface ImportGenerationRecordResult {
  readonly project: Project;
  readonly record: GenerationRecord;
  readonly duplicate: boolean;
  readonly index: number;
}

export function dedupeGenerationRecords(
  records: readonly GenerationRecord[],
): GenerationRecord[] {
  const seen = new Set<string>();
  const result: GenerationRecord[] = [];
  for (const record of records) {
    const fingerprint = record.fingerprint || computeRequestFingerprint(record.request);
    if (seen.has(fingerprint)) {
      continue;
    }
    seen.add(fingerprint);
    result.push(record);
  }
  return result;
}

/**
 * Imports an external generation record into the project, deduplicating by request
 * fingerprint (ignoring volatile timestamps) and resolving record-id collisions.
 */
export function importGenerationRecord(
  project: Project,
  incoming: GenerationRecord,
): ImportGenerationRecordResult {
  const parsedIncoming = GenerationRecordSchema.parse(cloneJson(incoming));
  const fingerprint = computeRequestFingerprint(parsedIncoming.request);
  const existing = project.generationRecords ?? [];
  for (let index = 0; index < existing.length; index += 1) {
    const candidate = existing[index]!;
    if (
      candidate.fingerprint === fingerprint ||
      computeRequestFingerprint(candidate.request) === fingerprint
    ) {
      return { project, record: candidate, duplicate: true, index };
    }
  }
  const usedIds = new Set(existing.map((record) => record.id));
  let id = parsedIncoming.id;
  if (usedIds.has(id)) {
    let suffix = 2;
    while (usedIds.has(`${parsedIncoming.id}:import:${suffix}`)) {
      suffix += 1;
    }
    id = `${parsedIncoming.id}:import:${suffix}`;
  }
  const stored = deepFreeze(
    GenerationRecordSchema.parse({
      ...parsedIncoming,
      id,
      fingerprint,
    }),
  );
  const nextRecords = [...existing, stored];
  return {
    project: { ...project, generationRecords: nextRecords },
    record: stored,
    duplicate: false,
    index: existing.length,
  };
}

/** Validates and deep-clones a project for save/reopen persistence round-trips. */
export function cloneProjectForPersistence(project: Project): Project {
  return ProjectSchema.parse(JSON.parse(JSON.stringify(project)));
}

/** Returns the next deterministic version label (`v1`, `v2`, ...) for a shot's records. */
export function nextGenerationVersion(project: Project, shotId: string): string {
  let highest = 0;
  for (const record of project.generationRecords ?? []) {
    if (record.shotId !== shotId) {
      continue;
    }
    const match = /^v(\d+)$/.exec(record.request.parentVersion ?? "");
    if (match) {
      highest = Math.max(highest, Number(match[1]));
    }
    highest = Math.max(highest, 1);
  }
  return `v${highest + 1}`;
}

export interface DeriveNextShotFromAdoptionOptions {
  readonly newShotId: string;
  readonly name?: Shot["name"] | undefined;
  readonly startSec?: number | undefined;
  readonly durationSec?: number | undefined;
  readonly promptNote?: string | undefined;
  readonly elements?: readonly Shot["elements"][number][] | undefined;
  readonly freeText?: Shot["freeText"] | undefined;
  readonly targetModel?: Shot["targetModel"] | undefined;
  readonly specs?: Shot["specs"] | undefined;
  /** Explicit frame image for a video/audio candidate; video URIs are never written into keyframe.imageUri. */
  readonly frameImageUri?: string | undefined;
}

/** Infers media kind from data URL MIME or file extension; returns undefined when ambiguous. */
export function inferMediaKindFromUri(uri: string | undefined): GenerationCandidate["mediaKind"] | undefined {
  if (!uri) return undefined;
  const trimmed = uri.trim();
  const dataMatch = /^data:([^;,]+)[;,]/.exec(trimmed);
  if (dataMatch) {
    const mime = dataMatch[1]!.toLowerCase();
    if (mime.startsWith("image/")) return "image";
    if (mime.startsWith("video/")) return "video";
    if (mime.startsWith("audio/")) return "audio";
    return "other";
  }
  const clean = trimmed.split(/[?#]/)[0]!.toLowerCase();
  if (/\.(png|jpe?g|webp|gif|bmp|avif|tiff?)$/.test(clean)) return "image";
  if (/\.(mp4|mov|webm|mkv|avi|m4v|mpeg|mpg)$/.test(clean)) return "video";
  if (/\.(mp3|wav|flac|aac|ogg|m4a|opus)$/.test(clean)) return "audio";
  return undefined;
}

/** Resolves a candidate's media kind, preferring the explicit field and falling back to URI MIME/extension. */
export function resolveCandidateMediaKind(
  candidate: Pick<GenerationCandidate, "mediaKind" | "mediaUri">,
): GenerationCandidate["mediaKind"] | undefined {
  if (candidate.mediaKind !== undefined && candidate.mediaKind !== "other") {
    return candidate.mediaKind;
  }
  return inferMediaKindFromUri(candidate.mediaUri) ?? candidate.mediaKind;
}

/**
 * Derives the next shot from an adopted candidate: links lineage via
 * `derivedFromGeneration`, seeds the candidate media as the first keyframe, copies the
 * source shot's structured conditions and appends a timeline clip.
 */
export function deriveNextShotFromAdoption(
  project: Project,
  recordId: string,
  options: DeriveNextShotFromAdoptionOptions,
): Project {
  const record = requireRecord(project, recordId, "derive");
  const active = getActiveAdoption(record);
  const adopted = getAdoptedCandidate(record);
  if (!active || !adopted) {
    throw new Error(
      `Generation record "${recordId}" has no adopted candidate; adopt a generated candidate before deriving the next shot.`,
    );
  }
  if (project.shots.some((shot) => shot.id === options.newShotId)) {
    throw new Error(`Shot "${options.newShotId}" already exists in project "${project.id}".`);
  }
  // R06: derive strictly from the confirmed capture-time snapshot, never the live draft.
  const sourceShot = record.request.shotSnapshot;
  if (!sourceShot) {
    throw new Error(
      `Generation record "${recordId}" has no confirmed shot snapshot; capture the conditions again before deriving the next shot.`,
    );
  }
  const mediaKind = resolveCandidateMediaKind(adopted);
  if (!mediaKind || !adopted.mediaUri) {
    throw new Error(
      `Adopted candidate "${active.candidateId}" has an unknown or missing media kind; set mediaKind (image/video/audio/other) and media before deriving the next shot.`,
    );
  }
  const durationSec = options.durationSec ?? sourceShot.durationSec;
  const timelineEnd = project.timeline.clips.reduce(
    (max, clip) => Math.max(max, clip.startSec + clip.durationSec),
    0,
  );
  const startSec = options.startSec ?? timelineEnd;
  const fallbackName =
    typeof sourceShot.name === "string"
      ? { zh: `${sourceShot.name}（续）`, en: `${sourceShot.name} (Cont.)` }
      : sourceShot.name
        ? { zh: `${sourceShot.name.zh}（续）`, en: `${sourceShot.name.en} (Cont.)` }
        : { zh: "定版续接镜", en: "Adopted Continuation Shot" };
  const frameImageUri =
    mediaKind === "image"
      ? adopted.mediaUri
      : options.frameImageUri !== undefined
        ? options.frameImageUri
        : undefined;
  const baseKeyframes = sourceShot.keyframes.map((keyframe, index) => ({
    ...cloneJson(keyframe),
    ...(index === 0 && options.promptNote !== undefined
      ? { promptNote: options.promptNote }
      : {}),
  }));
  const keyframes: Shot["keyframes"] =
    frameImageUri !== undefined
      ? [
          {
            timeSec: 0,
            imageUri: frameImageUri,
            ...(options.promptNote !== undefined ? { promptNote: options.promptNote } : {}),
          },
          ...baseKeyframes.slice(1),
        ]
      : baseKeyframes.length > 0
        ? baseKeyframes
        : options.promptNote !== undefined
          ? [{ timeSec: 0, promptNote: options.promptNote }]
          : [];

  const nextShot: Shot = {
    id: options.newShotId,
    name: options.name ?? fallbackName,
    elements: [...(options.elements ?? sourceShot.elements)],
    ...(sourceShot.subjectGroups !== undefined
      ? { subjectGroups: cloneJson(sourceShot.subjectGroups) }
      : {}),
    ...(options.freeText !== undefined
      ? { freeText: cloneJson(options.freeText) }
      : sourceShot.freeText !== undefined
        ? { freeText: cloneJson(sourceShot.freeText) }
        : {}),
    ...(sourceShot.recipeId !== undefined ? { recipeId: sourceShot.recipeId } : {}),
    ...(sourceShot.characterPackIds !== undefined
      ? { characterPackIds: [...sourceShot.characterPackIds] }
      : {}),
    ...(sourceShot.sceneSpecId !== undefined ? { sceneSpecId: sourceShot.sceneSpecId } : {}),
    specs: cloneJson(options.specs ?? sourceShot.specs),
    durationSec,
    ...(options.targetModel !== undefined
      ? { targetModel: options.targetModel }
      : sourceShot.targetModel !== undefined
        ? { targetModel: sourceShot.targetModel }
        : {}),
    keyframes,
    ...(sourceShot.cameraPath !== undefined
      ? { cameraPath: cloneJson(sourceShot.cameraPath) }
      : {}),
    ...(sourceShot.dialogue !== undefined ? { dialogue: cloneJson(sourceShot.dialogue) } : {}),
    ...(sourceShot.stageBlocking !== undefined
      ? { stageBlocking: cloneJson(sourceShot.stageBlocking) }
      : {}),
    derivedFromGeneration: {
      recordId: record.id,
      batchId: active.batchId,
      candidateId: active.candidateId,
      mediaKind,
      mediaUri: adopted.mediaUri,
      ...(frameImageUri !== undefined ? { frameImageUri } : {}),
      ...(record.request.refineAdoptionId !== undefined
        ? { refineAdoptionId: record.request.refineAdoptionId }
        : {}),
    },
  };

  const updatedProject: Project = {
    ...project,
    shots: [...project.shots, nextShot],
    timeline: {
      ...project.timeline,
      clips: [
        ...project.timeline.clips,
        {
          shotId: options.newShotId,
          startSec,
          durationSec,
        },
      ],
    },
  };
  return ProjectSchema.parse(updatedProject);
}
