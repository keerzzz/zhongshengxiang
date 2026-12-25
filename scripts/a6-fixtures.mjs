/**
 * A6 deterministic fixtures for Web <-> Desktop round-trip evidence.
 * No external network, no real user data, no paid API calls.
 */

export const SAMPLE_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
export const SAMPLE_PNG_DATA_URL = `data:image/png;base64,${SAMPLE_PNG_BASE64}`;

/** Canonical dual-subject rainy-night umbrella shot project (current 0.1.0). */
export function buildCanonicalProject() {
  return {
    id: "a6-dual-rain-night",
    name: { zh: "双人雨夜红伞镜头", en: "Dual Rain-Night Red Umbrella Shot" },
    version: "0.1.0",
    characters: [
      {
        id: "char-jia",
        name: { zh: "甲", en: "Jia" },
        elements: ["D1.ROLE.HUMAN.GENDER.woman", "D1.ACT.EXPR.BASIC.JOY.smile_soft"],
        refs: [
          {
            id: "ref-jia-front",
            kind: "image",
            uri: SAMPLE_PNG_DATA_URL,
            role: "front",
            angle: "front",
            license_verified: true,
            source: "embedded",
            purpose: "character identity",
            version: "1",
            sha256: "abc",
            license_status: "verified",
            mime_type: "image/png",
          },
          {
            id: "ref-jia-side",
            kind: "image",
            uri: "file:///Users/a6/refs/jia-side.png",
            role: "side",
            angle: "side",
            license_verified: false,
            source: "local",
            purpose: "side reference",
            missing_reason: "machine-local path",
          },
        ],
        vrmParams: { ageStage: "adult", heightMeters: 1.66 },
      },
      {
        id: "char-yi",
        name: { zh: "乙", en: "Yi" },
        elements: ["D1.ROLE.HUMAN.GENDER.man", "D1.ACT.EXPR.BASIC.JOY.smile_soft"],
        refs: [],
        vrmParams: { ageStage: "adult", heightMeters: 1.78 },
      },
    ],
    scenes: [
      {
        id: "scene-rain-street",
        name: { zh: "雨夜街口", en: "Rainy Night Street Corner" },
        elements: ["D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns", "D2.TIME.NIGHT.light_snow"],
        refs: [
          {
            id: "ref-scene-bg",
            kind: "image",
            uri: "https://example.invalid/scene-rain.jpg",
            role: "other",
            source: "url",
            purpose: "scene mood",
          },
        ],
      },
    ],
    shots: [
      {
        id: "shot-umbrella",
        name: { zh: "镜 1：递伞", en: "Shot 1: Umbrella Handover" },
        elements: [
          "D1.ROLE.HUMAN.GENDER.woman",
          "D1.ROLE.HUMAN.GENDER.man",
          "D3.SHOT.STD.medium",
          "D3.MOVE.DOLLY.push_in",
        ],
        characterPackIds: ["char-jia", "char-yi"],
        subjectGroups: [
          {
            id: "grp-jia",
            actorId: "actor-jia",
            characterPackId: "char-jia",
            anchorId: "D1.ROLE.HUMAN.GENDER.woman",
            expressionMode: "clear",
            actionIds: [],
          },
          {
            id: "grp-yi",
            actorId: "actor-yi",
            characterPackId: "char-yi",
            anchorId: "D1.ROLE.HUMAN.GENDER.man",
            expressionMode: "inherit",
            actionIds: ["D1.ACT.EXPR.BASIC.JOY.smile_soft"],
          },
        ],
        freeText: {
          zh: "红伞从甲右手递向乙左手，雨夜路灯",
          en: "red umbrella passed from Jia's right hand to Yi's left hand in rainy night",
        },
        specs: {
          input_mode: "t2v",
          aspect_ratio: "16:9",
          duration_and_fps: { duration_sec: 5 },
          rights_and_compliance: { commercial_license_tier: "commercial" },
        },
        durationSec: 5,
        targetModel: "kling",
        keyframes: [
          { timeSec: 0, imageUri: SAMPLE_PNG_DATA_URL },
          { timeSec: 2.5, imageUri: "blob:https://app.local/expired-keyframe" },
        ],
        cameraPath: {
          keyframes: [{ timeSec: 0, position: [0, 1.6, 4], target: [0, 1.2, 0], fovDeg: 45 }],
          interpolation: "linear",
        },
        stageBlocking: [
          {
            actorId: "actor-jia",
            characterPackId: "char-jia",
            position: [1.2, 0, 0],
            rotationYDeg: 0,
          },
          {
            actorId: "actor-yi",
            characterPackId: "char-yi",
            position: [-1.2, 0, 0],
            rotationYDeg: 0,
          },
        ],
        controlPack: {
          firstFrameUri: "zsx://canvas-asset/legacy",
          width: 1920,
          height: 1080,
          aspectRatio: "16:9",
        },
        retakes: [
          {
            id: "retake-1",
            label: "初始快照",
            createdAt: "2026-12-23T20:00:00.000Z",
            elements: ["D1.ROLE.HUMAN.GENDER.woman"],
            specs: { input_mode: "t2v", aspect_ratio: "16:9" },
          },
        ],
      },
    ],
    timeline: {
      fps: 24,
      aspectRatio: "16:9",
      tracks: [{ index: 0, kind: "video", label: "Video Track" }],
      clips: [{ shotId: "shot-umbrella", startSec: 0, durationSec: 5, trackIndex: 0 }],
    },
    defaultSpecs: { input_mode: "t2v", aspect_ratio: "16:9" },
    canvasBindings: {
      assets: [
        {
          id: "canvas-img-legacy",
          kind: "image",
          label: "旧画布占位图",
          imageUri: "zsx://canvas-asset/old",
        },
      ],
      edges: [],
    },
    lexiconRef: {
      source: "starter",
      version: "0.1.0",
      digest: "sha256:demo",
      elementsCount: 37,
      specsCount: 0,
      recipesCount: 4,
      modelsCount: 16,
    },
    mediaManifest: [
      {
        id: "m1",
        ownerKind: "character_ref",
        ownerId: "char-jia:ref-jia-side",
        mediaKind: "image",
        uri: "file:///Users/a6/refs/jia-side.png",
        source: "local",
        purpose: "side reference",
        missingReason: "machine-local path",
        relinkStatus: "needs_relink",
      },
    ],
    generationRecords: [
      {
        id: "gen-1",
        fingerprint: "fp-1",
        createdAt: "2026-12-23T20:01:00.000Z",
        projectId: "a6-dual-rain-night",
        shotId: "shot-umbrella",
        request: {
          projectId: "a6-dual-rain-night",
          shotId: "shot-umbrella",
          shotRevision: "rev-1",
          createdAt: "2026-12-23T20:01:00.000Z",
          characters: [],
          scenes: [],
          props: ["红伞"],
          costumes: ["雨衣"],
          styleBibleIds: [],
          lexiconRef: {
            source: "starter",
            version: "0.1.0",
            digest: "sha256:demo",
            elementsCount: 37,
            specsCount: 0,
            recipesCount: 4,
            modelsCount: 16,
          },
          targetModel: "kling",
          routedModel: "kling",
          modelVersion: "4.0",
          inputMode: "t2v",
          language: "zh",
          prompt: "测试正文",
          negative: "模糊",
          params: { model: "kling-4.0" },
          references: [],
          camera: {},
        },
        batches: [
          {
            id: "batch-1",
            taskStatus: "succeeded",
            createdAt: "2026-12-23T20:02:00.000Z",
            updatedAt: "2026-12-23T20:05:00.000Z",
            cost: { known: true, amount: 8, currency: "CNY" },
            candidates: [
              {
                id: "cand-1",
                batchId: "batch-1",
                index: 0,
                status: "generated",
                mediaUri: "data:image/png;base64,AAAA",
                createdAt: "2026-12-23T20:03:00.000Z",
                updatedAt: "2026-12-23T20:03:00.000Z",
              },
              {
                id: "cand-2",
                batchId: "batch-1",
                index: 1,
                status: "adopted",
                mediaUri: "data:image/png;base64,BBBB",
                createdAt: "2026-12-23T20:03:00.000Z",
                updatedAt: "2026-12-23T20:04:00.000Z",
                adoptedAt: "2026-12-23T20:04:00.000Z",
                reason: "构图最佳",
              },
              {
                id: "cand-3",
                batchId: "batch-1",
                index: 2,
                status: "abandoned",
                createdAt: "2026-12-23T20:03:00.000Z",
                updatedAt: "2026-12-23T20:04:00.000Z",
                reason: "伞位置错",
              },
              {
                id: "cand-4",
                batchId: "batch-1",
                index: 3,
                status: "failed",
                failureReason: "超时",
                createdAt: "2026-12-23T20:03:00.000Z",
                updatedAt: "2026-12-23T20:04:00.000Z",
              },
            ],
          },
        ],
        adoptionHistory: [
          {
            batchId: "batch-1",
            candidateId: "cand-2",
            adoptedAt: "2026-12-23T20:04:00.000Z",
            reason: "构图最佳",
            cost: { known: true, amount: 8, currency: "CNY" },
          },
        ],
        status: "completed",
      },
    ],
    refineAdoptions: [
      {
        id: "refine-1",
        shotId: "shot-umbrella",
        createdAt: "2026-12-23T20:06:00.000Z",
        adoptedAt: "2026-12-23T20:07:00.000Z",
        source: "llm",
        targetModel: "kling",
        language: "zh",
        baselinePrompt: "基线正文",
        refinedPrompt: "润色正文",
        diff: "+润色正文\n-基线正文",
        recompileResult: { prompt: "润色正文", valid: true, blocked: [], warnings: [] },
      },
    ],
  };
}

/** Minimal project builder for focused scenarios. */
export function buildMinimalProject(overrides = {}) {
  return {
    id: "a6-minimal",
    name: { zh: "A6 最小工程", en: "A6 Minimal Project" },
    version: "0.1.0",
    characters: [],
    scenes: [],
    shots: [
      {
        id: "shot-1",
        name: { zh: "镜 1", en: "Shot 1" },
        elements: ["D1.ROLE.HUMAN.GENDER.woman", "D3.SHOT.STD.medium"],
        specs: { input_mode: "t2v", aspect_ratio: "16:9" },
        durationSec: 5,
        targetModel: "kling",
        keyframes: [],
      },
    ],
    timeline: {
      fps: 24,
      aspectRatio: "16:9",
      clips: [{ shotId: "shot-1", startSec: 0, durationSec: 5, trackIndex: 0 }],
    },
    ...overrides,
  };
}

/** Legacy 0.0.x project with unknown fields (must be read + migrated idempotently). */
export function buildLegacyProject() {
  return {
    ...buildMinimalProject(),
    id: "a6-legacy-009",
    name: { zh: "旧版 0.0.9 工程", en: "Legacy 0.0.9 Project" },
    version: "0.0.9",
    legacyRootHint: { kept: true },
    shots: [
      {
        ...buildMinimalProject().shots[0],
        legacyShotHint: "keep-me",
      },
    ],
  };
}

/** Future 0.2.0 / 1.0.0 project with unknown nested fields (read-only, never silently rewritten). */
export function buildFutureProject(version = "0.2.0") {
  return {
    ...buildCanonicalProject(),
    id: "a6-future-" + version.replaceAll(".", "-"),
    name: { zh: "未来版本工程 " + version, en: "Future Version Project " + version },
    version,
    futureRootData: { nested: [1, { keep: "yes" }] },
    shots: buildCanonicalProject().shots.map((shot) => ({
      ...shot,
      futureShotData: { flag: true },
    })),
  };
}

/** Current-version project with unknown root and nested fields (must round-trip losslessly). */
export function buildUnknownFieldsProject() {
  const canonical = buildCanonicalProject();
  return {
    ...canonical,
    id: "a6-unknown-fields",
    name: { zh: "当前版本未知字段工程", en: "Current Version Unknown Fields" },
    futureProjectData: { nested: [1, 2, 3], label: "keep" },
    shots: canonical.shots.map((shot) => ({
      ...shot,
      futureShotData: { note: "keep-me", deep: { x: 1 } },
    })),
  };
}

/** Project requiring media relink (file://, blob:, zsx://) plus portable data URL. */
export function buildMissingMediaProject() {
  return buildCanonicalProject();
}

/** Project referencing elements/recipes only present in the full local lexicon (4353 elements). */
export function buildMissingLexiconProject() {
  return buildMinimalProject({
    id: "a6-missing-lexicon",
    name: { zh: "缺词库工程", en: "Missing Lexicon Project" },
    shots: [
      {
        id: "shot-full-only",
        name: { zh: "仅完整词库存在的词条", en: "Full-lexicon-only elements" },
        elements: [
          "D1.ROLE.HUMAN.JOB_BIZ.engineer",
          "D1.ROLE.HUMAN.GENDER.woman",
          "D3.SHOT.STD.medium",
        ],
        recipeId: "RCP.002",
        specs: { input_mode: "t2v", aspect_ratio: "16:9" },
        durationSec: 5,
        targetModel: "kling",
        keyframes: [],
      },
    ],
    timeline: {
      fps: 24,
      aspectRatio: "16:9",
      clips: [{ shotId: "shot-full-only", startSec: 0, durationSec: 5, trackIndex: 0 }],
    },
    lexiconRef: {
      source: "local",
      version: "0.1.0",
      digest: "sha256:local-demo",
      elementsCount: 4353,
      specsCount: 105,
      recipesCount: 118,
      modelsCount: 16,
    },
  });
}
