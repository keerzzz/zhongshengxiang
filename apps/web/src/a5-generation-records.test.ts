import { createLexiconRegistry } from "@zsx/lexicon";
import {
  GenerationCostSchema,
  ProjectSchema,
  sha256Hex,
  type GenerationCost,
  type GenerationRecord,
  type Project,
} from "@zsx/spec";
import { describe, expect, it } from "vitest";
import { buildLexiconMetadata, STARTER_LEXICON_BUNDLE } from "./data/starter-lexicon.js";
import { computeProjectLexiconUsage, resolveCompiledLexiconRef, toProjectLexiconRef } from "./utils/lexicon-info.js";
import { buildOfflineDeliveryManifest } from "./utils/task-queue.js";
import {
  abandonAllGenerationCandidates,
  addManualGenerationCandidate,
  adoptGenerationCandidate,
  aggregateGenerationCosts,
  backfillGenerationCandidates,
  cloneProjectForPersistence,
  computeProjectGenerationMetrics,
  computeRequestFingerprint,
  computeShotRevision,
  createOrReuseGenerationRecord,
  createGenerationRecord,
  createKnownGenerationCost,
  createUnknownGenerationCost,
  dedupeGenerationRecords,
  deriveNextShotFromAdoption,
  failGenerationBatch,
  getActiveAdoption,
  getAdoptedCandidate,
  getGenerationRecord,
  importGenerationRecord,
  nextGenerationVersion,
  resolveCandidateMediaKind,
  restoreGenerationAdoption,
  retryGenerationBatch,
  revokeGenerationAdoption,
  startGenerationBatch,
  type CaptureGenerationRequestInput,
  type CreateGenerationRecordInput,
} from "./utils/generation-records.js";
import {
  adoptRefineProposal,
  computePromptDiff,
  computeRefineBaselineFingerprint,
  createRefineAdoptionProposal,
  isRefineAdoptionStale,
  rebindRefineProposal,
  resolveActiveRefineAdoption,
  getLatestRefineAdoption,
  getRefineAdoptionVersion,
  listRefineAdoptions,
  nextRefineVersion,
  recordRefineAdoption,
  recompileRefinedPrompt,
} from "./utils/refine-adoption.js";

const REF_SHA = "a".repeat(64);
const registry = createLexiconRegistry(STARTER_LEXICON_BUNDLE);

function makeProject(): Project {
  return ProjectSchema.parse({
    id: "proj-a5",
    name: { zh: "A5 生成记录", en: "A5 Generation Records" },
    version: "0.1.0",
    characters: [
      {
        id: "char-cat",
        name: { zh: "橘猫", en: "Orange Cat" },
        version: "1.2.0",
        elements: ["D1.ROLE.ANIMAL.cat_orange"],
        refs: [
          {
            id: "ref-cat-front",
            kind: "image",
            uri: "https://cdn.example.com/cat-front.png",
            role: "front",
            purpose: "character_identity",
            version: "v2",
            sha256: REF_SHA,
            license_status: "verified",
          },
        ],
      },
    ],
    scenes: [
      {
        id: "scene-alley",
        name: { zh: "雪夜古镇", en: "Snowy Old Town" },
        elements: ["D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns", "D2.TIME.NIGHT.light_snow"],
        refs: [
          {
            id: "ref-scene-alley",
            kind: "image",
            uri: "https://cdn.example.com/alley.png",
            purpose: "scene_establishing",
            version: "v1",
          },
        ],
      },
    ],
    shots: [
      {
        id: "shot-1",
        name: { zh: "镜 1", en: "Shot 1" },
        elements: [
          "D1.ROLE.ANIMAL.cat_orange",
          "D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns",
          "D2.TIME.NIGHT.light_snow",
          "D3.SHOT.STD.extreme_long",
          "D3.MOVE.DOLLY.push_in",
          "D3.LIGHT.PRACTICAL.lantern_warm",
          "SND.AMB.SNOW_CHIME",
        ],
        characterPackIds: ["char-cat"],
        sceneSpecId: "scene-alley",
        specs: {
          input_mode: "t2v",
          aspect_ratio: "9:16",
          duration_and_fps: { duration_sec: 5 },
          rights_and_compliance: { commercial_license_tier: "commercial" },
        },
        durationSec: 5,
        targetModel: "kling",
        keyframes: [
          {
            timeSec: 0,
            imageUri: "https://cdn.example.com/kf0.png",
            promptNote: "[camera] 远景推镜入巷",
          },
        ],
        stageBlocking: [
          {
            actorId: "actor-cat",
            characterPackId: "char-cat",
            position: [0, 0, 0],
            rotationYDeg: 0,
          },
        ],
        controlPack: {
          firstFrameUri: "https://cdn.example.com/kf0.png",
          width: 720,
          height: 1280,
          aspectRatio: "9:16",
        },
      },
    ],
    mediaAssets: [{ id: "kf0", kind: "image", uri: "https://cdn.example.com/kf0.png", license_status: "verified" }],
    timeline: {
      fps: 24,
      aspectRatio: "9:16",
      clips: [{ shotId: "shot-1", startSec: 0, durationSec: 5 }],
    },
    defaultSpecs: {
      input_mode: "t2v",
      aspect_ratio: "9:16",
      duration_and_fps: { duration_sec: 5 },
      rights_and_compliance: { commercial_license_tier: "commercial" },
    },
    styleBibleIds: ["D3.STYLE.CINEMA.film_35mm"],
    lexiconRef: {
      source: "starter",
      version: "0.1.0",
      digest: sha256Hex("starter-lexicon"),
      elementsCount: 36,
      specsCount: 10,
      recipesCount: 2,
      modelsCount: 16,
    },
  });
}

const BASE_CAPTURE: Omit<CaptureGenerationRequestInput, "project" | "shot"> = {
  targetModel: "kling",
  routedModel: "kling",
  modelVersion: "4.0",
  inputMode: "t2v",
  language: "zh",
  prompt: "[Sequence of Events]\n一只橘猫在雪夜古镇缓步走过，镜头缓慢推进。",
  negative: "模糊, 变形",
  params: { model: "kling-4.0", settings: { duration: 5, aspect_ratio: "9:16" } },
  props: ["D1.PROP.LANTERN.handheld"],
  costumes: ["红围巾"],
  parentVersion: "v1",
  externalModifications: {
    prompt: "[Sequence of Events]\n一只橘猫在雪夜古镇缓步走过，镜头缓慢推进。",
    note: "外部手工微调",
  },
  createdAt: "2026-01-01T00:00:00.000Z",
};

function captureInput(project: Project): CaptureGenerationRequestInput {
  return { ...BASE_CAPTURE, project, shot: project.shots[0]! };
}

function recordFor(project: Project, overrides: Partial<CreateGenerationRecordInput> = {}): GenerationRecord {
  return createGenerationRecord({
    ...captureInput(project),
    ...overrides,
    id: overrides.id ?? "rec-1",
  });
}

function withRecord(project: Project, record = recordFor(project)): Project {
  return { ...project, generationRecords: [record] };
}

function addBatch(project: Project, recordId = "rec-1", batchId = "batch-1"): Project {
  return startGenerationBatch(project, recordId, { batchId, createdAt: "2026-01-01T00:01:00.000Z" });
}

function candidates(count = 4, options: { failed?: boolean; mediaKind?: "image" | "video" } = {}) {
  return Array.from({ length: count }, (_, index) => ({
    index,
    status: options.failed ? ("failed" as const) : ("generated" as const),
    ...(options.failed
      ? { failureReason: "provider_timeout" }
      : {
          mediaUri: `https://cdn.example.com/gen/cand-${index + 1}.${options.mediaKind === "video" ? "mp4" : "png"}`,
          mediaKind: options.mediaKind ?? ("image" as const),
          mediaSha256: sha256Hex(`cand-${index + 1}`),
          mediaVersion: "v1",
        }),
    createdAt: "2026-01-01T00:02:00.000Z",
    updatedAt: "2026-01-01T00:02:00.000Z",
  }));
}

describe("A5 immutable generation request snapshot", () => {
  it("keeps a first save from splitting the same compiled request but distinguishes a changed lexicon", () => {
    const project = makeProject();
    const compiled = project.lexiconRef!;
    delete project.lexiconRef;
    const first = createOrReuseGenerationRecord(project, { ...captureInput(project), lexiconRef: compiled });
    const reopened = { ...first.project, lexiconRef: compiled };
    const repeat = createOrReuseGenerationRecord(reopened, { ...captureInput(reopened), lexiconRef: compiled });
    expect(repeat.reused).toBe(true);
    expect(repeat.record).toEqual(first.record);
    const updated = { ...compiled, digest: sha256Hex("changed-lexicon") };
    const changed = createOrReuseGenerationRecord(reopened, { ...captureInput(reopened), lexiconRef: updated });
    expect(changed.reused).toBe(false);
    expect(changed.project.generationRecords?.map(r => r.request.lexiconRef)).toEqual([compiled, updated]);
    expect(changed.project.lexiconRef).toEqual(compiled);
  });

  it.each([["3.0", "4.0"], ["4.0", "4.0-flash"]])(
    "keeps profile %s separate from captured version %s across reload and delivery",
    (required, modelVersion) => {
      const bundle = STARTER_LEXICON_BUNDLE;
      const metadata = buildLexiconMetadata(bundle, "starter");
      const original = { ...toProjectLexiconRef(metadata), modelProfileVersions: { kling: required } };
      const project = ProjectSchema.parse({
        id: "profile", name: "雪巷", version: "0.1.0", characters: [], scenes: [], lexiconRef: original,
        shots: [{
          id: "alley", name: "巷口", durationSec: 5, keyframes: [], targetModel: "kling", modelVersion,
          elements: [], specs: { input_mode: "t2v" }, freeText: { zh: "石板上有一道暖光。" },
        }],
        timeline: { fps: 24, clips: [{ clipId: "one", shotId: "alley", startSec: 0, durationSec: 5 }] },
      });
      const capture = (draft: Project) => {
        const lexiconRef = resolveCompiledLexiconRef(draft, { compiledMetadata: metadata, bundle });
        const item = buildOfflineDeliveryManifest({ ...draft, compiledLexiconRef: lexiconRef }, registry).items[0]!;
        expect(item.modelVersion).toBe(modelVersion);
        const result = createOrReuseGenerationRecord(draft, {
          ...captureInput(draft), clipId: "one", modelVersion, lexiconRef, prompt: item.prompt, params: item.params,
        });
        return { ...result, deliveryFingerprint: item.requestFingerprint };
      };
      const first = capture(project);
      const reopened = ProjectSchema.parse(first.project);
      const second = capture(reopened);
      expect(second.reused).toBe(true);
      expect(second.project.generationRecords).toEqual([first.record]);
      expect(second.deliveryFingerprint).toBe(first.deliveryFingerprint);
      expect(second.project.lexiconRef).toEqual(original);
      const usage = computeProjectLexiconUsage(reopened, bundle);
      expect(usage.requiredModelVersions.kling).toBe(required);
      expect(usage.dependencies).toContainEqual(expect.objectContaining({ ownerKind: "generation", requiredVersion: modelVersion }));
      if (required === "3.0") {
        expect(usage.missingModelVersions.kling?.required).toBe(required);
        expect(usage.affectedOwners.some(owner => owner.ownerId === "alley")).toBe(true);
      }
    },
  );

  it("freezes only visible layers and explicitly used media for compiler-backed captures", () => {
    const project = makeProject();
    const shot = project.shots[0]!;
    shot.semanticLayers = [
      { id: "draft", name: "Unseen draft", order: 1, hidden: true, prompt: { en: "private draft" } },
      { id: "light", name: "Lantern", order: 2, referenceUri: "https://example.invalid/draft.png" },
    ];
    const request = recordFor(project, { references: [] }).request;
    expect(request.references).toEqual([]);
    expect(request.shotSnapshot?.semanticLayers).toEqual([{ id: "light", name: "Lantern", order: 2 }]);
    expect(request.camera.keyframes?.[0]?.imageUri).toBeUndefined();
    expect(request.shotSnapshot?.keyframes?.[0]?.imageUri).toBeUndefined();
    expect(shot.keyframes[0]?.imageUri).toBeTruthy();
    expect(shot.semanticLayers).toHaveLength(2);
  });
  it("refuses capture from a different project, finalized shots and globally ambiguous placements", () => {
    const project = makeProject();
    const input = captureInput(project);
    expect(() => createOrReuseGenerationRecord({ ...project, id: "other" }, input)).toThrow();
    project.shots[0]!.finalized = true;
    expect(() => createOrReuseGenerationRecord(project, input)).toThrow();
    project.shots[0]!.finalized = false;
    project.timeline.clips = ["shot-1", "other"].map(shotId => ({ shotId, clipId: "same", startSec: 0, durationSec: 5 }));
    expect(() => createOrReuseGenerationRecord(project, { ...input, clipId: "same" })).toThrow();
  });
  it("rejects an old capture after a clip was edited or replaced in the same project", () => {
    const original = makeProject();
    original.timeline.clips = [{ shotId: original.shots[0]!.id, clipId: "first", startSec: 0, durationSec: 5 }];
    const pending = { ...captureInput(original), clipId: "first" };
    for (const change of [{ durationSec: 8 }, { clipId: "replacement" }]) {
      const current = structuredClone(original);
      Object.assign(current.timeline.clips[0]!, change);
      expect(() => createOrReuseGenerationRecord(current, pending)).toThrow(/changed/);
      expect(current.generationRecords ?? []).toHaveLength(0);
    }
    expect(createOrReuseGenerationRecord(structuredClone(original), pending).record.request.clipId).toBe("first");
  });
  it("captures project/shot revision, subjects, assets, model, prompt, camera and lineage", () => {
    const project = makeProject();
    const record = recordFor(project);
    const request = record.request;
    expect(request.projectId).toBe("proj-a5");
    expect(request.shotId).toBe("shot-1");
    expect(request.shotRevision).toBe(
      computeShotRevision(project, project.shots[0]!, { targetModel: "kling", modelVersion: "4.0" }),
    );
    expect(request.shotRevision).toMatch(/^[0-9a-f]{64}$/);
    expect(request.characters).toHaveLength(1);
    expect(request.characters[0]).toMatchObject({
      id: "char-cat",
      version: "1.2.0",
      elements: ["D1.ROLE.ANIMAL.cat_orange"],
    });
    expect(request.scenes[0]).toMatchObject({ id: "scene-alley" });
    expect(request.props).toEqual(["D1.PROP.LANTERN.handheld"]);
    expect(request.costumes).toEqual(["红围巾"]);
    expect(request.styleBibleIds).toEqual(["D3.STYLE.CINEMA.film_35mm"]);
    expect(request.lexiconRef).toMatchObject({ source: "starter", version: "0.1.0" });
    expect(request.targetModel).toBe("kling");
    expect(request.routedModel).toBe("kling");
    expect(request.modelVersion).toBe("4.0");
    expect(request.inputMode).toBe("t2v");
    expect(request.language).toBe("zh");
    expect(request.prompt).toContain("一只橘猫");
    expect(request.negative).toBe("模糊, 变形");
    expect(request.params).toMatchObject({ model: "kling-4.0" });
    const charRef = request.references.find((ref) => ref.id === "ref-cat-front");
    expect(charRef).toMatchObject({
      purpose: "character_identity",
      version: "v2",
      sha256: REF_SHA,
      role: "front",
      licenseStatus: "verified",
    });
    const keyframeRef = request.references.find((ref) => ref.purpose === "keyframe");
    expect(keyframeRef?.uri).toBe("https://cdn.example.com/kf0.png");
    expect(keyframeRef?.sha256).toBeUndefined();
    expect(request.camera.keyframes).toHaveLength(1);
    expect(request.camera.stageBlocking?.[0]?.actorId).toBe("actor-cat");
    expect(request.camera.controlDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(request.externalModifications?.note).toBe("外部手工微调");
    expect(request.parentVersion).toBe("v1");
    expect(record.fingerprint).toBe(computeRequestFingerprint(request));
    expect(record.batches).toEqual([]);
    expect(record.adoptionHistory).toEqual([]);
    expect(record.status).toBe("active");
    expect(Object.isFrozen(request)).toBe(true);
    expect(Object.isFrozen(request.characters)).toBe(true);
    expect(Object.isFrozen(record)).toBe(true);
    const persisted = ProjectSchema.parse(withRecord(project, record));
    expect(persisted.generationRecords?.[0]?.id).toBe("rec-1");
  });

  it("keeps historical snapshots immutable when the character card is later edited", () => {
    const project = withRecord(makeProject());
    const recordBefore = getGenerationRecord(project, "rec-1")!;
    const snapshotBefore = JSON.stringify(recordBefore);
    const revisionBefore = recordBefore.request.shotRevision;
    const edited: Project = {
      ...project,
      characters: project.characters.map((character) =>
        character.id === "char-cat"
          ? {
              ...character,
              name: { zh: "橘猫（新造型）", en: "Orange Cat (New Look)" },
              version: "2.0.0",
              elements: ["D1.ROLE.ANIMAL.cat_orange", "D1.ACT.LOCOMOTION.trot_and_look_back"],
            }
          : character,
      ),
    };
    const afterEdit = getGenerationRecord(edited, "rec-1")!;
    expect(JSON.stringify(afterEdit)).toBe(snapshotBefore);
    expect(afterEdit.request.characters[0]?.name).toEqual({ zh: "橘猫", en: "Orange Cat" });
    expect(afterEdit.request.characters[0]?.version).toBe("1.2.0");
    expect(edited.characters[0]?.version).toBe("2.0.0");
    const nextRecord = createGenerationRecord({
      ...captureInput(edited),
      id: "rec-2",
      createdAt: "2026-01-02T00:00:00.000Z",
    });
    expect(nextRecord.request.shotRevision).not.toBe(revisionBefore);
    expect(nextRecord.request.characters[0]?.version).toBe("2.0.0");
    expect(nextRecord.fingerprint).not.toBe(recordBefore.fingerprint);
  });

  it("captures derived requests with parent version and derivedFrom lineage", () => {
    const project = makeProject();
    expect(nextGenerationVersion(project, "shot-1")).toBe("v1");
    const first = recordFor(project);
    const withFirst: Project = { ...project, generationRecords: [first] };
    expect(nextGenerationVersion(withFirst, "shot-1")).toBe("v2");
    const derived = createGenerationRecord({
      ...captureInput(withFirst),
      id: "rec-derived",
      parentVersion: nextGenerationVersion(withFirst, "shot-1"),
      derivedFrom: { recordId: "rec-1", batchId: "batch-1", candidateId: "cand-2" },
      createdAt: "2026-01-03T00:00:00.000Z",
    });
    expect(derived.request.parentVersion).toBe("v2");
    expect(derived.request.derivedFrom).toEqual({
      recordId: "rec-1",
      batchId: "batch-1",
      candidateId: "cand-2",
    });
    expect(derived.fingerprint).not.toBe(first.fingerprint);
  });
});

describe("A5 candidates, adoption, retry and abandon", () => {
  it("backfills 4 candidates and adopts the 2nd only after explicit user confirmation", () => {
    let project = withRecord(makeProject());
    project = addBatch(project);
    const backfill = candidates(4);
    project = backfillGenerationCandidates(project, "rec-1", "batch-1", backfill);
    let record = getGenerationRecord(project, "rec-1")!;
    expect(record.batches[0]?.candidates).toHaveLength(4);
    expect(record.batches[0]?.candidates.map((c) => c.index)).toEqual([0, 1, 2, 3]);
    expect(record.batches[0]?.taskStatus).toBe("succeeded");
    expect(record.batches[0]?.candidates.map((c) => c.status)).toEqual([
      "generated",
      "generated",
      "generated",
      "generated",
    ]);
    const second = record.batches[0]!.candidates[1]!;
    expect(() =>
      adoptGenerationCandidate(project, "rec-1", "batch-1", second.id, {
        confirmedByUser: false,
        adoptedAt: "2026-01-01T00:03:00.000Z",
      }),
    ).toThrow(/confirm/i);
    expect(getGenerationRecord(project, "rec-1")?.adoptionHistory).toHaveLength(0);
    project = adoptGenerationCandidate(project, "rec-1", "batch-1", second.id, {
      confirmedByUser: true,
      adoptedAt: "2026-01-01T00:03:00.000Z",
      reason: "用户选中第 2 个候选",
    });
    record = getGenerationRecord(project, "rec-1")!;
    expect(record.adoptionHistory).toHaveLength(1);
    expect(record.adoptionHistory[0]).toMatchObject({
      batchId: "batch-1",
      candidateId: second.id,
      adoptedAt: "2026-01-01T00:03:00.000Z",
      reason: "用户选中第 2 个候选",
    });
    expect(getActiveAdoption(record)?.candidateId).toBe(second.id);
    expect(getAdoptedCandidate(record)?.id).toBe(second.id);
    expect(getAdoptedCandidate(record)?.index).toBe(1);
    expect(getAdoptedCandidate(record)?.mediaUri).toBe("https://cdn.example.com/gen/cand-2.png");
    const statuses = record.batches[0]!.candidates.map((c) => [c.id, c.status]);
    expect(statuses.find(([id]) => id === second.id)?.[1]).toBe("adopted");
    expect(statuses.filter(([, status]) => status === "adopted")).toHaveLength(1);
    expect(record.status).toBe("completed");
    expect(() => ProjectSchema.parse(project)).not.toThrow();
  });

  it("supports switching adoption while keeping an append-only adoption history", () => {
    let project = withRecord(makeProject());
    project = addBatch(project);
    project = backfillGenerationCandidates(project, "rec-1", "batch-1", candidates(4));
    const record0 = getGenerationRecord(project, "rec-1")!;
    const cands = record0.batches[0]!.candidates;
    project = adoptGenerationCandidate(project, "rec-1", "batch-1", cands[1]!.id, {
      confirmedByUser: true,
      adoptedAt: "2026-01-01T00:03:00.000Z",
    });
    project = adoptGenerationCandidate(project, "rec-1", "batch-1", cands[3]!.id, {
      confirmedByUser: true,
      adoptedAt: "2026-01-01T00:04:00.000Z",
      reason: "改选第 4 个候选",
    });
    const record = getGenerationRecord(project, "rec-1")!;
    expect(record.adoptionHistory).toHaveLength(2);
    expect(record.adoptionHistory[0]).toMatchObject({
      candidateId: cands[1]!.id,
      revokedAt: "2026-01-01T00:04:00.000Z",
      revokeReason: `superseded_by:${cands[3]!.id}`,
    });
    expect(record.adoptionHistory[1]).toMatchObject({
      candidateId: cands[3]!.id,
      adoptedAt: "2026-01-01T00:04:00.000Z",
    });
    expect(getActiveAdoption(record)?.candidateId).toBe(cands[3]!.id);
    const firstCand = record.batches[0]!.candidates.find((c) => c.id === cands[1]!.id)!;
    const secondCand = record.batches[0]!.candidates.find((c) => c.id === cands[3]!.id)!;
    expect(firstCand.status).toBe("generated");
    expect(firstCand.revokedAt).toBe("2026-01-01T00:04:00.000Z");
    expect(secondCand.status).toBe("adopted");
    expect(secondCand.adoptedAt).toBe("2026-01-01T00:04:00.000Z");
  });

  it("revokes adoption without erasing history and allows re-adoption", () => {
    let project = withRecord(makeProject());
    project = addBatch(project);
    project = backfillGenerationCandidates(project, "rec-1", "batch-1", candidates(4));
    const candId = getGenerationRecord(project, "rec-1")!.batches[0]!.candidates[1]!.id;
    project = adoptGenerationCandidate(project, "rec-1", "batch-1", candId, {
      confirmedByUser: true,
      adoptedAt: "2026-01-01T00:03:00.000Z",
    });
    project = revokeGenerationAdoption(project, "rec-1", {
      revokedAt: "2026-01-01T00:05:00.000Z",
      reason: "客户要求重做",
    });
    let record = getGenerationRecord(project, "rec-1")!;
    expect(record.adoptionHistory).toHaveLength(1);
    expect(record.adoptionHistory[0]).toMatchObject({
      candidateId: candId,
      revokedAt: "2026-01-01T00:05:00.000Z",
      revokeReason: "客户要求重做",
    });
    expect(getActiveAdoption(record)).toBeUndefined();
    expect(getAdoptedCandidate(record)).toBeUndefined();
    const revokedCand = record.batches[0]!.candidates.find((c) => c.id === candId)!;
    expect(revokedCand.status).toBe("generated");
    expect(revokedCand.revokedAt).toBe("2026-01-01T00:05:00.000Z");
    expect(record.status).toBe("active");
    expect(() => revokeGenerationAdoption(project, "rec-1")).toThrow(/no active adoption/i);
    project = adoptGenerationCandidate(project, "rec-1", "batch-1", candId, {
      confirmedByUser: true,
      adoptedAt: "2026-01-01T00:06:00.000Z",
    });
    record = getGenerationRecord(project, "rec-1")!;
    expect(record.adoptionHistory).toHaveLength(2);
    expect(getActiveAdoption(record)?.candidateId).toBe(candId);
    expect(getActiveAdoption(record)?.adoptedAt).toBe("2026-01-01T00:06:00.000Z");
    expect(record.status).toBe("completed");
  });

  it("handles failed candidates and retries in a new linked batch", () => {
    let project = withRecord(makeProject());
    project = addBatch(project);
    project = backfillGenerationCandidates(project, "rec-1", "batch-1", candidates(4, { failed: true }));
    let record = getGenerationRecord(project, "rec-1")!;
    expect(record.batches[0]?.taskStatus).toBe("failed");
    expect(record.status).toBe("failed");
    expect(record.batches[0]?.candidates.every((c) => c.status === "failed")).toBe(true);
    const failedCand = record.batches[0]!.candidates[1]!;
    expect(() =>
      adoptGenerationCandidate(project, "rec-1", "batch-1", failedCand.id, {
        confirmedByUser: true,
      }),
    ).toThrow(/failed|pending|abandoned/i);
    project = failGenerationBatch(project, "rec-1", "batch-1", {
      failureReason: "provider_quota_exhausted",
      failedAt: "2026-01-01T00:03:00.000Z",
    });
    project = retryGenerationBatch(project, "rec-1", "batch-1", {
      newBatchId: "batch-2",
      candidateCount: 4,
      createdAt: "2026-01-01T00:04:00.000Z",
      note: "配额恢复后重试",
    });
    record = getGenerationRecord(project, "rec-1")!;
    expect(record.batches).toHaveLength(2);
    const retryBatch = record.batches[1]!;
    expect(retryBatch.id).toBe("batch-2");
    expect(retryBatch.retryOf).toBe("batch-1");
    expect(retryBatch.parentBatchId).toBe("batch-1");
    expect(retryBatch.taskStatus).toBe("queued");
    expect(retryBatch.note).toBe("配额恢复后重试");
    expect(retryBatch.candidates).toHaveLength(4);
    expect(retryBatch.candidates.every((c) => c.status === "pending")).toBe(true);
    expect(retryBatch.candidates.map((c) => c.retryOf)).toEqual(
      record.batches[0]!.candidates.map((c) => c.id),
    );
    expect(record.status).toBe("retrying");
    project = backfillGenerationCandidates(project, "rec-1", "batch-2", candidates(4));
    record = getGenerationRecord(project, "rec-1")!;
    expect(record.batches[1]?.taskStatus).toBe("succeeded");
    expect(record.status).toBe("active");
    const retrySecond = record.batches[1]!.candidates[1]!;
    project = adoptGenerationCandidate(project, "rec-1", "batch-2", retrySecond.id, {
      confirmedByUser: true,
      adoptedAt: "2026-01-01T00:06:00.000Z",
    });
    record = getGenerationRecord(project, "rec-1")!;
    expect(record.adoptionHistory[0]).toMatchObject({
      batchId: "batch-2",
      candidateId: retrySecond.id,
    });
    expect(record.status).toBe("completed");
    expect(record.batches).toHaveLength(2);
    expect(() => ProjectSchema.parse(project)).not.toThrow();
  });

  it("abandons all candidates, revokes active adoption and marks record all_abandoned", () => {
    let project = withRecord(makeProject());
    project = addBatch(project);
    project = backfillGenerationCandidates(project, "rec-1", "batch-1", candidates(4));
    const candId = getGenerationRecord(project, "rec-1")!.batches[0]!.candidates[0]!.id;
    project = adoptGenerationCandidate(project, "rec-1", "batch-1", candId, {
      confirmedByUser: true,
      adoptedAt: "2026-01-01T00:03:00.000Z",
    });
    project = abandonAllGenerationCandidates(project, "rec-1", {
      abandonedAt: "2026-01-01T00:07:00.000Z",
      reason: "整批作废",
    });
    const record = getGenerationRecord(project, "rec-1")!;
    expect(record.status).toBe("all_abandoned");
    expect(record.adoptionHistory).toHaveLength(1);
    expect(record.adoptionHistory[0]?.revokedAt).toBe("2026-01-01T00:07:00.000Z");
    expect(getActiveAdoption(record)).toBeUndefined();
    expect(record.batches[0]?.taskStatus).toBe("abandoned");
    expect(record.batches[0]?.candidates.every((c) => c.status === "abandoned")).toBe(true);
    expect(record.batches[0]?.candidates.every((c) => c.reason === "整批作废")).toBe(true);
    expect(() => ProjectSchema.parse(project)).not.toThrow();
  });
});

describe("A5 costs, dedupe, persistence and next-shot derivation", () => {
  it("tracks unknown cost and multiple currencies without implicit conversion", () => {
    expect(createKnownGenerationCost(2.5, "CNY")).toEqual({ known: true, amount: 2.5, currency: "CNY" });
    expect(createUnknownGenerationCost("provider did not report")).toEqual({
      known: false,
      note: "provider did not report",
    });
    expect(() => GenerationCostSchema.parse({ known: true, amount: 3 })).toThrow();
    expect(() => GenerationCostSchema.parse({ known: true, currency: "CNY" })).toThrow();
    expect(aggregateGenerationCosts([
      createKnownGenerationCost(1, "CNY"),
      createKnownGenerationCost(2, "CNY"),
    ])).toEqual({ known: true, amount: 3, currency: "CNY" });
    const mixed = aggregateGenerationCosts([
      createKnownGenerationCost(2.5, "CNY"),
      createKnownGenerationCost(1.2, "USD"),
    ]);
    expect(mixed.known).toBe(false);
    expect(mixed.amount).toBeUndefined();
    expect(mixed.note).toContain("CNY 2.5");
    expect(mixed.note).toContain("USD 1.2");
    const withUnknown = aggregateGenerationCosts([
      createUnknownGenerationCost("provider did not report"),
      createKnownGenerationCost(3, "CNY"),
    ]);
    expect(withUnknown.known).toBe(false);
    expect(withUnknown.note).toContain("CNY 3");
    let project = withRecord(makeProject());
    project = addBatch(project);
    expect(() =>
      backfillGenerationCandidates(project, "rec-1", "batch-1", [
        { index: 0, status: "generated", mediaUri: "https://cdn.example.com/bad.png", cost: { known: true } as GenerationCost },
      ]),
    ).toThrow();
    project = backfillGenerationCandidates(project, "rec-1", "batch-1", [
      { ...candidates(1)[0], index: 0, cost: createUnknownGenerationCost("provider did not report") },
      { ...candidates(1)[0], index: 1, cost: createKnownGenerationCost(2.5, "CNY") },
      { ...candidates(1)[0], index: 2, cost: createKnownGenerationCost(1.2, "USD") },
      { ...candidates(1)[0], index: 3, cost: createKnownGenerationCost(1.5, "CNY") },
    ]);
    let record = getGenerationRecord(project, "rec-1")!;
    const batch = record.batches[0]!;
    expect(batch.candidates[0]?.cost).toEqual({ known: false, note: "provider did not report" });
    expect(batch.candidates[1]?.cost).toEqual({ known: true, amount: 2.5, currency: "CNY" });
    expect(batch.candidates[2]?.cost).toEqual({ known: true, amount: 1.2, currency: "USD" });
    expect(batch.cost.known).toBe(false);
    expect(batch.cost.amount).toBeUndefined();
    expect(batch.cost.note).toContain("CNY 4");
    expect(batch.cost.note).toContain("USD 1.2");
    project = addBatch(project, "rec-1", "batch-2");
    project = backfillGenerationCandidates(project, "rec-1", "batch-2", [
      { ...candidates(1)[0], index: 0, cost: createKnownGenerationCost(1, "CNY") },
      { ...candidates(1)[0], index: 1, cost: createKnownGenerationCost(2, "CNY") },
      { ...candidates(1)[0], index: 2, cost: createKnownGenerationCost(3, "CNY") },
      { ...candidates(1)[0], index: 3, cost: createKnownGenerationCost(4, "CNY") },
    ]);
    record = getGenerationRecord(project, "rec-1")!;
    expect(record.batches[1]?.cost).toEqual({ known: true, amount: 10, currency: "CNY" });
    expect(() => ProjectSchema.parse(project)).not.toThrow();
  });

  it("deduplicates duplicate imports by request fingerprint and preserves distinct conditions", () => {
    const project = makeProject();
    const original = recordFor(project, { id: "rec-import-1" });
    const first = importGenerationRecord(project, original);
    expect(first.duplicate).toBe(false);
    expect(first.project.generationRecords).toHaveLength(1);
    const reimported: GenerationRecord = {
      ...JSON.parse(JSON.stringify(original)),
      id: "rec-import-copy",
      createdAt: "2026-02-01T00:00:00.000Z",
      request: { ...JSON.parse(JSON.stringify(original.request)), createdAt: "2026-02-01T00:00:00.000Z" },
    };
    const second = importGenerationRecord(first.project, reimported);
    expect(second.duplicate).toBe(true);
    expect(second.project.generationRecords).toHaveLength(1);
    expect(second.record.id).toBe("rec-import-1");
    expect(second.index).toBe(0);
    const distinct = recordFor(project, { id: "rec-import-2", prompt: "[Sequence of Events]\n另一条完全不同的提示词" });
    const third = importGenerationRecord(second.project, distinct);
    expect(third.duplicate).toBe(false);
    expect(third.project.generationRecords).toHaveLength(2);
    expect(third.record.id).toBe("rec-import-2");
    const idCollision = { ...JSON.parse(JSON.stringify(distinct)), id: "rec-import-1", prompt: undefined } as unknown as GenerationRecord;
    const collisionRecord = createGenerationRecord({
      ...captureInput(project),
      id: "rec-import-1",
      prompt: "[Sequence of Events]\n第三条提示词",
      createdAt: "2026-03-01T00:00:00.000Z",
    });
    expect(idCollision.id).toBe("rec-import-1");
    const fourth = importGenerationRecord(third.project, collisionRecord);
    expect(fourth.duplicate).toBe(false);
    expect(fourth.record.id).not.toBe("rec-import-1");
    expect(fourth.project.generationRecords).toHaveLength(3);
    expect(dedupeGenerationRecords([original, reimported, distinct])).toHaveLength(2);
    expect(dedupeGenerationRecords([original, reimported, distinct])[0]?.id).toBe("rec-import-1");
  });

  it("round-trips records, batches, adoption history and costs through save/reopen", () => {
    let project = withRecord(makeProject());
    project = addBatch(project);
    project = backfillGenerationCandidates(project, "rec-1", "batch-1", [
      { ...candidates(1)[0], index: 0, cost: createKnownGenerationCost(2.5, "CNY") },
      { ...candidates(1)[0], index: 1, cost: createKnownGenerationCost(1.2, "USD") },
      { ...candidates(1)[0], index: 2, cost: createUnknownGenerationCost("unknown") },
      { ...candidates(1)[0], index: 3, cost: createKnownGenerationCost(1.5, "CNY") },
    ]);
    const second = getGenerationRecord(project, "rec-1")!.batches[0]!.candidates[1]!.id;
    project = adoptGenerationCandidate(project, "rec-1", "batch-1", second, {
      confirmedByUser: true,
      adoptedAt: "2026-01-01T00:03:00.000Z",
      reason: "保存前定版",
    });
    const before = JSON.stringify(project.generationRecords);
    const reopened = cloneProjectForPersistence(project);
    expect(JSON.stringify(reopened.generationRecords)).toBe(before);
    expect(reopened.generationRecords?.[0]?.adoptionHistory[0]?.candidateId).toBe(second);
    expect(reopened.generationRecords?.[0]?.batches[0]?.cost.known).toBe(false);
    expect(reopened.generationRecords?.[0]?.request.externalModifications?.note).toBe("外部手工微调");
    const reopenedAgain = ProjectSchema.parse(JSON.parse(JSON.stringify(reopened)));
    expect(JSON.stringify(reopenedAgain.generationRecords)).toBe(before);
    const revoked = revokeGenerationAdoption(reopened, "rec-1", {
      revokedAt: "2026-01-01T00:08:00.000Z",
      reason: "重开后撤销",
    });
    expect(getActiveAdoption(getGenerationRecord(revoked, "rec-1")!)).toBeUndefined();
    expect(getGenerationRecord(project, "rec-1")?.adoptionHistory[0]?.revokedAt).toBeUndefined();
    const persistedRecord = getGenerationRecord(reopened, "rec-1")!;
    expect(() =>
      ProjectSchema.parse({
        ...makeProject(),
        generationRecords: [
          {
            ...persistedRecord,
            batches: [
              {
                ...persistedRecord.batches[0]!,
                cost: { known: true, amount: 1 },
              },
            ],
          },
        ],
      }),
    ).toThrow();
  });

  it("derives the next shot from the adopted candidate with parent link and first-frame seed", () => {
    let project = withRecord(makeProject());
    expect(() =>
      deriveNextShotFromAdoption(project, "rec-1", { newShotId: "shot-2" }),
    ).toThrow(/adopt/i);
    project = addBatch(project);
    project = backfillGenerationCandidates(project, "rec-1", "batch-1", candidates(4));
    const record0 = getGenerationRecord(project, "rec-1")!;
    const second = record0.batches[0]!.candidates[1]!;
    project = adoptGenerationCandidate(project, "rec-1", "batch-1", second.id, {
      confirmedByUser: true,
      adoptedAt: "2026-01-01T00:03:00.000Z",
    });
    const sourceBefore = JSON.stringify(project.shots[0]);
    project = deriveNextShotFromAdoption(project, "rec-1", {
      newShotId: "shot-2",
      name: { zh: "镜 2：定版续接", en: "Shot 2: Adopted Continuation" },
      startSec: 5,
      durationSec: 5,
      promptNote: "[camera] 承接定版画面",
    });
    expect(project.shots).toHaveLength(2);
    const derived = project.shots[1]!;
    expect(derived.id).toBe("shot-2");
    expect(derived.derivedFromGeneration).toMatchObject({
      recordId: "rec-1",
      batchId: "batch-1",
      candidateId: second.id,
      mediaKind: "image",
      mediaUri: "https://cdn.example.com/gen/cand-2.png",
      frameImageUri: "https://cdn.example.com/gen/cand-2.png",
    });
    expect(derived.elements).toEqual(project.shots[0]!.elements);
    expect(derived.keyframes[0]?.imageUri).toBe("https://cdn.example.com/gen/cand-2.png");
    expect(derived.keyframes[0]?.promptNote).toBe("[camera] 承接定版画面");
    expect(derived.specs).toEqual(project.shots[0]!.specs);
    expect(derived.durationSec).toBe(5);
    expect(derived.targetModel).toBe("kling");
    expect(JSON.stringify(project.shots[0])).toBe(sourceBefore);
    expect(project.timeline.clips).toHaveLength(2);
    expect(project.timeline.clips[1]).toMatchObject({ shotId: "shot-2", startSec: 5, durationSec: 5 });
    expect(() => ProjectSchema.parse(project)).not.toThrow();
    expect(() => deriveNextShotFromAdoption(project, "rec-1", { newShotId: "shot-2" })).toThrow(/exists/i);
  });
});

describe("A5 refine adoption: LLM proposal + deterministic compiler verdict", () => {
  const BASELINE = "[Sequence of Events]\n运镜：镜头向前推进靠近主体";
  const CLEAN_REFINED = "一只戴红围巾的橘猫在雪夜古镇缓行，灯笼暖光映照青石板，镜头缓慢向前推进。";

  it("records baseline, version, diff, timestamps, source and deterministic recompile on adoption", () => {
    const project = makeProject();
    const proposal = createRefineAdoptionProposal({
      project,
      shotId: "shot-1",
      registry,
      baselinePrompt: BASELINE,
      refinedPrompt: CLEAN_REFINED,
      source: "llm",
      targetModel: "kling",
      language: "zh",
      modelVersion: "4.0",
      createdAt: "2026-01-01T01:00:00.000Z",
      now: "2026-01-01T01:00:01.000Z",
    });
    expect(proposal.version).toBe(1);
    expect(proposal.id).toBe("refine:shot-1:v1");
    expect(proposal.valid).toBe(true);
    expect(proposal.recompileResult.valid).toBe(true);
    expect(proposal.recompileResult.blocked).toEqual([]);
    expect(proposal.recompileResult.prompt).toContain(CLEAN_REFINED);
    expect(proposal.recompileResult.compiledAt).toBe("2026-01-01T01:00:01.000Z");
    expect(proposal.diff).toContain("- [Sequence of Events]");
    expect(proposal.diff).toContain("- 运镜：镜头向前推进靠近主体");
    expect(proposal.diff).toContain(`+ ${CLEAN_REFINED}`);
    expect(project.refineAdoptions).toBeUndefined();
    const adopted = adoptRefineProposal(project, proposal, {
      adoptedAt: "2026-01-01T01:00:02.000Z",
    });
    expect(adopted.ok).toBe(true);
    if (!adopted.ok) return;
    expect(adopted.project.refineAdoptions).toHaveLength(1);
    expect(adopted.adoption).toMatchObject({
      id: "refine:shot-1:v1",
      shotId: "shot-1",
      createdAt: "2026-01-01T01:00:00.000Z",
      adoptedAt: "2026-01-01T01:00:02.000Z",
      source: "llm",
      targetModel: "kling",
      language: "zh",
      baselinePrompt: BASELINE,
      refinedPrompt: CLEAN_REFINED,
    });
    expect(adopted.adoption.recompileResult.valid).toBe(true);
    expect(adopted.adoption.recompileResult.compiledAt).toBe("2026-01-01T01:00:01.000Z");
    expect(Object.isFrozen(adopted.adoption)).toBe(true);
    expect(getRefineAdoptionVersion(adopted.adoption.id)).toBe(1);
    expect(nextRefineVersion(adopted.project, "shot-1")).toBe(2);
    expect(nextRefineVersion(adopted.project, "shot-2")).toBe(1);
    expect(listRefineAdoptions(adopted.project, "shot-1")).toHaveLength(1);
    expect(getLatestRefineAdoption(adopted.project, "shot-1")?.id).toBe("refine:shot-1:v1");
    const secondProposal = createRefineAdoptionProposal({
      project: adopted.project,
      shotId: "shot-1",
      registry,
      baselinePrompt: BASELINE,
      refinedPrompt: "一只戴红围巾的橘猫踏雪走过古镇石板巷，暖黄灯笼光落在肩背，镜头平稳推进。",
      source: "manual",
      targetModel: "kling",
      language: "zh",
      modelVersion: "4.0",
      createdAt: "2026-01-01T01:10:00.000Z",
      now: "2026-01-01T01:10:01.000Z",
    });
    expect(secondProposal.version).toBe(2);
    expect(secondProposal.id).toBe("refine:shot-1:v2");
    const secondAdopted = adoptRefineProposal(adopted.project, secondProposal, {
      adoptedAt: "2026-01-01T01:10:02.000Z",
    });
    expect(secondAdopted.ok).toBe(true);
    if (!secondAdopted.ok) return;
    expect(secondAdopted.project.refineAdoptions).toHaveLength(2);
    expect(secondAdopted.adoption.source).toBe("manual");
    expect(getLatestRefineAdoption(secondAdopted.project, "shot-1")?.id).toBe("refine:shot-1:v2");
    const persisted = ProjectSchema.parse(cloneProjectForPersistence(secondAdopted.project));
    expect(persisted.refineAdoptions).toHaveLength(2);
    expect(persisted.refineAdoptions?.[1]?.diff).toContain("+ 一只戴红围巾的橘猫踏雪走过古镇石板巷");
  });

  it("keeps LLM output as a proposal and lets the deterministic compiler block D4 leaks", () => {
    const project = makeProject();
    const leakedProposal = createRefineAdoptionProposal({
      project,
      shotId: "shot-1",
      registry,
      baselinePrompt: BASELINE,
      refinedPrompt: "一只橘猫在雪夜古镇走过 16:9 1080p --ar 9:16 24fps",
      source: "llm",
      targetModel: "kling",
      language: "zh",
      modelVersion: "4.0",
      createdAt: "2026-01-01T02:00:00.000Z",
      now: "2026-01-01T02:00:01.000Z",
    });
    expect(leakedProposal.valid).toBe(false);
    expect(leakedProposal.recompileResult.valid).toBe(false);
    expect(leakedProposal.recompileResult.prompt).toBe("");
    expect(leakedProposal.recompileResult.blocked.some((b) => b.ruleId === "D4_SPEC_IN_FREETEXT_FORBIDDEN")).toBe(true);
    expect(leakedProposal.blockedReasons.length).toBeGreaterThan(0);
    const rejected = adoptRefineProposal(project, leakedProposal, {
      adoptedAt: "2026-01-01T02:00:02.000Z",
    });
    expect(rejected.ok).toBe(false);
    if (rejected.ok) return;
    expect(rejected.reasons.some((reason) => reason.includes("D4_SPEC_IN_FREETEXT_FORBIDDEN"))).toBe(true);
    expect(rejected.project).toBe(project);
    expect(rejected.project.refineAdoptions).toBeUndefined();
    const recorded = recordRefineAdoption(project, {
      project,
      shotId: "shot-1",
      registry,
      baselinePrompt: BASELINE,
      refinedPrompt: "一只橘猫在雪夜古镇走过 16:9",
      source: "llm",
      targetModel: "kling",
      language: "zh",
      createdAt: "2026-01-01T02:05:00.000Z",
      now: "2026-01-01T02:05:01.000Z",
    });
    expect(recorded.ok).toBe(false);
    expect(project.refineAdoptions).toBeUndefined();
    const abstractProposal = createRefineAdoptionProposal({
      project,
      shotId: "shot-1",
      registry,
      baselinePrompt: BASELINE,
      refinedPrompt: "电影感红围巾橘猫走过雪夜古镇",
      source: "llm",
      targetModel: "kling",
      language: "zh",
      modelVersion: "4.0",
      createdAt: "2026-01-01T02:10:00.000Z",
      now: "2026-01-01T02:10:01.000Z",
    });
    expect(abstractProposal.valid).toBe(true);
    expect(abstractProposal.recompileResult.warnings.some((w) => w.code === "R11_ABSTRACT_TERM_REPLACED")).toBe(true);
    expect(abstractProposal.recompileResult.prompt).not.toContain("电影感");
    const adoptedAbstract = adoptRefineProposal(project, abstractProposal, {
      adoptedAt: "2026-01-01T02:10:02.000Z",
    });
    expect(adoptedAbstract.ok).toBe(true);
    if (!adoptedAbstract.ok) return;
    expect(adoptedAbstract.adoption.recompileResult.warnings.some((w) => w.code === "R11_ABSTRACT_TERM_REPLACED")).toBe(true);
    const emptyProposal = createRefineAdoptionProposal({
      project,
      shotId: "shot-1",
      registry,
      baselinePrompt: BASELINE,
      refinedPrompt: "   ",
      source: "llm",
      targetModel: "kling",
      language: "zh",
      createdAt: "2026-01-01T02:20:00.000Z",
      now: "2026-01-01T02:20:01.000Z",
    });
    expect(emptyProposal.valid).toBe(false);
    expect(emptyProposal.recompileResult.blocked.some((b) => b.ruleId === "REFINED_PROMPT_EMPTY")).toBe(true);
  });

  it("is deterministic across repeated recompiles and produces stable diffs", () => {
    const project = makeProject();
    const input = {
      project,
      shotId: "shot-1",
      registry,
      refinedPrompt: CLEAN_REFINED,
      targetModel: "kling" as const,
      language: "zh" as const,
      modelVersion: "4.0",
      compiledAt: "2026-01-01T03:00:00.000Z",
    };
    const first = recompileRefinedPrompt(input);
    const second = recompileRefinedPrompt(input);
    expect(first).toEqual(second);
    expect(first.valid).toBe(true);
    expect(first.prompt).toContain(CLEAN_REFINED);
    expect(computePromptDiff("a\nb\nc", "a\nB\nc")).toBe("  a\n- b\n+ B\n  c");
    expect(computePromptDiff("same", "same")).toBe("");
  });

  it("R05/R06: manual candidate entry preserves existing costs/status, supports zero/unknown/multi-currency and T10 metrics", () => {
    let project = makeProject();
    const record = recordFor(project, { id: "rec-t10" });
    project = { ...project, generationRecords: [record] };
    project = startGenerationBatch(project, "rec-t10", { batchId: "batch-1", createdAt: "2026-01-01T00:00:00.000Z" });
    // Record known 8 CNY batch cost explicitly; manual backfill must never overwrite it.
    project = {
      ...project,
      generationRecords: project.generationRecords!.map((r) =>
        r.id === "rec-t10"
          ? { ...r, batches: r.batches.map((b) => (b.id === "batch-1" ? { ...b, cost: createKnownGenerationCost(8, "CNY"), costBasis: "explicit" as const } : b)) }
          : r,
      ),
    };
    const add = (index: number, mediaUri: string, status: "generated" | "failed" | "abandoned", extra: Record<string, unknown> = {}) => {
      const result = addManualGenerationCandidate(project, "rec-t10", "batch-1", {
        index,
        status,
        ...(mediaUri ? { mediaUri } : {}),
        ...extra,
      });
      project = result.project;
      return result;
    };
    add(0, "https://cdn.example.com/c1.png", "generated", { paidCost: createKnownGenerationCost(0, "CNY") });
    add(1, "https://cdn.example.com/c2.png", "generated");
    add(2, "https://cdn.example.com/c3.png", "abandoned", { reason: "伞位置错" });
    add(3, "", "failed", { failureReason: "超时" });
    let rec = getGenerationRecord(project, "rec-t10")!;
    const batch = rec.batches[0]!;
    expect(batch.cost).toEqual({ known: true, amount: 8, currency: "CNY" });
    expect(batch.candidates).toHaveLength(4);
    expect(batch.candidates[2]!.status).toBe("abandoned");
    expect(batch.candidates[3]!.status).toBe("failed");
    // Duplicate re-import is idempotent and does not recount.
    const dup = addManualGenerationCandidate(project, "rec-t10", "batch-1", {
      index: 0,
      status: "generated",
      mediaUri: "https://cdn.example.com/c1.png",
    });
    expect(dup.duplicate).toBe(true);
    expect(dup.project).toBe(project);
    // Adopt the 2nd candidate.
    project = adoptGenerationCandidate(project, "rec-t10", "batch-1", batch.candidates[1]!.id, {
      confirmedByUser: true,
    });
    // T10 metrics:
    // - closed shots: 2 (shot-1 and shot-2 with terminal batches); finalized shots: 1 (shot-1 adopted);
    // - first-round direct adoption: 1/2 = 50%;
    // - generated candidates: 4 (shot-1) + 2 (shot-2) = 6; per finalized shot = 6/1 = 6;
    // - bill groups: bill-1 known 10 CNY, bill-2 known 0 CNY, bill-3 unknown -> coverage 2/3, known 10 CNY.
    let metricsProject = project;
    metricsProject = {
      ...metricsProject,
      generationRecords: metricsProject.generationRecords!.map((r) =>
        r.id === "rec-t10"
          ? {
              ...r,
              batches: r.batches.map((b) =>
                b.id === "batch-1"
                  ? {
                      ...b,
                      taskStatus: "succeeded" as const,
                      billId: "bill-1",
                      cost: createKnownGenerationCost(10, "CNY"),
                      costBasis: "explicit" as const,
                    }
                  : b,
              ),
            }
          : r,
      ),
    };
    const shot2 = { ...makeProject().shots[0]!, id: "shot-2" };
    metricsProject = {
      ...metricsProject,
      shots: [metricsProject.shots[0]!, shot2],
      timeline: { clips: metricsProject.shots.map((sh, i) => ({ shotId: sh.id, startSec: i * 5, durationSec: 5 })) },
    };
    const rec2 = recordFor(metricsProject, { id: "rec-shot2", shot: shot2 });
    metricsProject = { ...metricsProject, generationRecords: [...metricsProject.generationRecords!, rec2] };
    metricsProject = startGenerationBatch(metricsProject, "rec-shot2", {
      batchId: "b2-1",
      createdAt: "2026-01-02T00:00:00.000Z",
      cost: createKnownGenerationCost(0, "CNY"),
    });
    metricsProject = backfillGenerationCandidates(metricsProject, "rec-shot2", "b2-1", [
      { index: 0, status: "generated", mediaUri: "https://cdn.example.com/s2a.png", cost: createUnknownGenerationCost("provider did not report") },
      { index: 1, status: "generated", mediaUri: "https://cdn.example.com/s2b.png", cost: createUnknownGenerationCost("provider did not report") },
    ]);
    metricsProject = retryGenerationBatch(metricsProject, "rec-shot2", "b2-1", {
      newBatchId: "b2-2",
      candidateCount: 1,
      createdAt: "2026-01-02T01:00:00.000Z",
    });
    metricsProject = backfillGenerationCandidates(metricsProject, "rec-shot2", "b2-2", [
      { index: 0, status: "generated", mediaUri: "https://cdn.example.com/s2c.png", cost: createUnknownGenerationCost("provider did not report") },
    ]);
    metricsProject = {
      ...metricsProject,
      generationRecords: metricsProject.generationRecords!.map((r) =>
        r.id === "rec-shot2"
          ? {
              ...r,
              batches: r.batches.map((b) => ({
                ...b,
                taskStatus: "succeeded" as const,
                ...(b.id === "b2-1" ? { billId: "bill-2" } : {}),
              })),
            }
          : r,
      ),
    };
    const metrics = computeProjectGenerationMetrics(metricsProject);
    expect(metrics.closedShotCount).toBe(2);
    expect(metrics.finalizedShotCount).toBe(1);
    expect(metrics.firstRoundDirectAdoptionRate).toBeCloseTo(0.5, 5);
    expect(metrics.generatedCandidateCount).toBe(6);
    expect(metrics.candidatesPerFinalizedShot).toBeCloseTo(6, 5);
    expect(metrics.knownCostByCurrency).toEqual({ CNY: 10 });
    expect(metrics.totalBillGroupCount).toBe(3);
    expect(metrics.knownCostBatchCount).toBe(2);
    expect(metrics.knownCostCoverage).toBeCloseTo(2 / 3, 5);
    expect(metrics.failedCandidateCount).toBe(1);
  });

  it("R06: repeated capture reuses the same snapshot; revoke/restore stays traceable; next shot reads confirmed media only", () => {
    let project = makeProject();
    const captureInput = {
      project,
      shot: project.shots[0]!,
      targetModel: "kling" as const,
      routedModel: "kling" as const,
      inputMode: "t2v" as const,
      prompt: "p",
      createdAt: "2026-01-01T00:00:00.000Z",
    };
    const first = createOrReuseGenerationRecord(project, { ...captureInput, id: "rec-dup" });
    const second = createOrReuseGenerationRecord(first.project, { ...captureInput, id: "rec-dup-2" });
    expect(first.reused).toBe(false);
    expect(second.reused).toBe(true);
    expect(second.project.generationRecords).toHaveLength(1);
    project = second.project;
    project = startGenerationBatch(project, first.record.id, { batchId: "b-1" });
    project = backfillGenerationCandidates(project, first.record.id, "b-1", [
      { index: 0, status: "generated", mediaUri: "https://cdn.example.com/a.png" },
      { index: 1, status: "generated", mediaUri: "https://cdn.example.com/b.png" },
    ]);
    const batch = getGenerationRecord(project, first.record.id)!.batches[0]!;
    project = adoptGenerationCandidate(project, first.record.id, "b-1", batch.candidates[1]!.id, { confirmedByUser: true });
    project = revokeGenerationAdoption(project, first.record.id);
    expect(getActiveAdoption(getGenerationRecord(project, first.record.id)!)).toBeUndefined();
    project = restoreGenerationAdoption(project, first.record.id, { confirmedByUser: true });
    expect(getActiveAdoption(getGenerationRecord(project, first.record.id)!)?.candidateId).toBe(batch.candidates[1]!.id);
    const events = getGenerationRecord(project, first.record.id)!.events ?? [];
    expect(events.map((e) => e.type)).toEqual(expect.arrayContaining(["revoke", "restore"]));
    // Derive next shot from the confirmed candidate; mutate the live draft afterwards and ensure the derived shot keeps confirmed media.
    const derived = deriveNextShotFromAdoption(project, first.record.id, { newShotId: "shot-next" });
    const next = derived.shots.find((sh) => sh.id === "shot-next")!;
    expect(next.keyframes[0]?.imageUri).toBe("https://cdn.example.com/b.png");
    expect(next.derivedFromGeneration).toMatchObject({
      recordId: first.record.id,
      batchId: "b-1",
      candidateId: batch.candidates[1]!.id,
      mediaKind: "image",
      frameImageUri: "https://cdn.example.com/b.png",
    });
    // Video candidate never writes into the image first-frame slot.
    let videoProject = makeProject();
    videoProject = { ...videoProject, generationRecords: [recordFor(videoProject, { id: "rec-video" })] };
    videoProject = startGenerationBatch(videoProject, "rec-video", { batchId: "bv-1" });
    videoProject = backfillGenerationCandidates(videoProject, "rec-video", "bv-1", [
      { index: 0, status: "generated", mediaUri: "https://cdn.example.com/clip.mp4", mediaKind: "video" },
    ]);
    const vBatch = getGenerationRecord(videoProject, "rec-video")!.batches[0]!;
    videoProject = adoptGenerationCandidate(videoProject, "rec-video", "bv-1", vBatch.candidates[0]!.id, { confirmedByUser: true });
    const derivedVideo = deriveNextShotFromAdoption(videoProject, "rec-video", { newShotId: "shot-video-next" });
    const vNext = derivedVideo.shots.find((sh) => sh.id === "shot-video-next")!;
    expect(vNext.derivedFromGeneration?.mediaKind).toBe("video");
    expect(vNext.derivedFromGeneration?.mediaUri).toBe("https://cdn.example.com/clip.mp4");
    expect(vNext.keyframes[0]?.imageUri ?? "").not.toContain("clip.mp4");
    expect(resolveCandidateMediaKind({ mediaUri: "https://cdn.example.com/clip.mp4" })).toBe("video");
  });

  it("R08: refinement adoption is bound to baseline fingerprint, becomes stale on baseline change, and requires rebind", () => {
    const project = makeProject();
    const baseFp = computeRefineBaselineFingerprint({
      project,
      shotId: "shot-1",
      registry,
      targetModel: "kling",
      language: "zh",
      modelVersion: "4.0",
    });
    const proposal = createRefineAdoptionProposal({
      project,
      shotId: "shot-1",
      registry,
      baselinePrompt: "base",
      refinedPrompt: CLEAN_REFINED,
      source: "llm",
      targetModel: "kling",
      language: "zh",
      modelVersion: "4.0",
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    expect(proposal.baselineFingerprint).toBe(baseFp);
    expect(proposal.valid).toBe(true);
    const adopted = adoptRefineProposal(project, proposal, { adoptedAt: "2026-01-01T00:01:00.000Z" });
    expect(adopted.ok).toBe(true);
    if (!adopted.ok) return;
    expect(adopted.adoption.usedVersion).toBe(proposal.id);
    expect(adopted.adoption.baselineFingerprint).toBe(baseFp);
    // Same baseline: active adoption resolves.
    const live = resolveActiveRefineAdoption({
      project: adopted.project,
      shotId: "shot-1",
      registry,
      targetModel: "kling",
      language: "zh",
      modelVersion: "4.0",
    });
    expect(live.stale).toBe(false);
    expect(live.adoption?.id).toBe(proposal.id);
    // Change the baseline (edit the shot elements): adoption becomes stale and is not active.
    const changed: Project = {
      ...adopted.project,
      shots: [
        { ...adopted.project.shots[0]!, elements: [...adopted.project.shots[0]!.elements, "D3.SHOT.STD.close_up"] },
        ...adopted.project.shots.slice(1),
      ],
    };
    const stale = resolveActiveRefineAdoption({
      project: changed,
      shotId: "shot-1",
      registry,
      targetModel: "kling",
      language: "zh",
      modelVersion: "4.0",
    });
    expect(stale.stale).toBe(true);
    expect(stale.adoption).toBeUndefined();
    expect(isRefineAdoptionStale(adopted.adoption, stale.liveFingerprint)).toBe(true);
    // Rebind to the new baseline and adopt a new version; history keeps the old version.
    const rebound = rebindRefineProposal(proposal, {
      project: changed,
      shotId: "shot-1",
      registry,
      baselinePrompt: "base-new",
      targetModel: "kling",
      language: "zh",
      modelVersion: "4.0",
      now: "2026-01-01T00:02:00.000Z",
    });
    expect(rebound.baselineFingerprint).toBe(stale.liveFingerprint);
    const adopted2 = adoptRefineProposal(changed, rebound, { adoptedAt: "2026-01-01T00:03:00.000Z" });
    expect(adopted2.ok).toBe(true);
    if (!adopted2.ok) return;
    expect(listRefineAdoptions(adopted2.project, "shot-1")).toHaveLength(2);
    expect(adopted2.adoption.id).not.toBe(adopted.adoption.id);
  });
});
