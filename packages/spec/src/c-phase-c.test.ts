import { describe, expect, it } from "vitest";
import {
  AssetDependencyManifestSchema,
  AssetVersionSchema,
  EpisodeSchema,
  MediaTimebaseSchema,
  OfflineDeliveryManifestSchema,
  PhysicalLocationSchema,
  ProjectSchema,
  TaskRecordSchema,
  VideoAnalysisSchema,
  VideoEditIntentSchema,
  applyTaskTransition,
  formatTimecodeFrames,
  framesToSeconds,
  parseTimecodeToSeconds,
  quantizeSecondsToFrame,
  resolveTimebase,
  secondsToFrames,
  secondsToTicks,
  ticksToSeconds,
  validateDispatchBinding,
  taskCanRequestCancel,
  type TaskRecord,
} from "./index.js";

const BASE_BINDING = {
  idempotencyKey: "idem-1",
  projectId: "proj-1",
  shotId: "shot-1",
  requestFingerprint: "fp-1",
  prompt: "一位青年在雨夜撑伞",
  params: { aspect_ratio: "16:9" },
  targetModel: "kling",
  budgetLimit: { known: true, maxAmount: 10, currency: "CNY" },
  authorizationScope: { projectId: "proj-1", shotId: "shot-1", allowPaid: false, allowNetwork: false, operator: "user" as const },
};

function baseTask(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return TaskRecordSchema.parse({
    id: "task-1",
    projectId: "proj-1",
    shotId: "shot-1",
    status: "submit_unknown",
    binding: BASE_BINDING,
    provider: "mock-local",
    createdAt: "2026-12-25T00:00:00.000Z",
    updatedAt: "2026-12-25T00:00:00.000Z",
    ...overrides,
  });
}

describe("C1/T16 unified task state machine & contract", () => {
  it("validates all lifecycle statuses and rejects unknown ones", () => {
    for (const status of ["submit_unknown", "queued", "accepted", "running", "cancel_pending", "canceled", "result_ready", "download_failed", "archived", "failed", "expired"] as const) {
      expect(TaskRecordSchema.parse({ ...baseTask(), status }).status).toBe(status);
    }
    expect(TaskRecordSchema.safeParse({ ...baseTask(), status: "weird" }).success).toBe(false);
  });

  it("allows only declared transitions and preserves binding identity", () => {
    const t = baseTask();
    const queued = applyTaskTransition(t, "queued");
    expect(queued.ok).toBe(true);
    if (queued.ok) expect(queued.task.binding).toBe(t.binding);
    const bad = applyTaskTransition(t, "archived");
    expect(bad.ok).toBe(false);
    const canceled = applyTaskTransition(baseTask({ status: "cancel_pending" }), "canceled");
    expect(canceled.ok).toBe(true);
    expect(applyTaskTransition(baseTask({ status: "canceled" }), "running").ok).toBe(false);
    expect(taskCanRequestCancel("result_ready")).toBe(false);
    expect(taskCanRequestCancel("archived")).toBe(false);
    expect(taskCanRequestCancel("failed")).toBe(false);
    expect(taskCanRequestCancel("expired")).toBe(false);
    expect(taskCanRequestCancel("running")).toBe(true);
    expect(taskCanRequestCancel("submit_unknown")).toBe(true);
  });

  it("fail-closed dispatch guard rejects empty prompts, paid/network scopes and scope mismatch", () => {
    expect(validateDispatchBinding(BASE_BINDING).allowed).toBe(true);
    expect(validateDispatchBinding({ ...BASE_BINDING, prompt: "  " }).allowed).toBe(false);
    expect(validateDispatchBinding({ ...BASE_BINDING, authorizationScope: { ...BASE_BINDING.authorizationScope, allowPaid: true } }).allowed).toBe(false);
    expect(validateDispatchBinding({ ...BASE_BINDING, authorizationScope: { ...BASE_BINDING.authorizationScope, allowNetwork: true } }).allowed).toBe(false);
    expect(validateDispatchBinding({ ...BASE_BINDING, authorizationScope: { ...BASE_BINDING.authorizationScope, shotId: "shot-2" } }).allowed).toBe(false);
    expect(validateDispatchBinding({ ...BASE_BINDING, idempotencyKey: "" }).allowed).toBe(false);
  });

  it("validates offline delivery manifest for unconfigured remote services", () => {
    const manifest = OfflineDeliveryManifestSchema.parse({
      schemaVersion: "1.0.0",
      projectId: "proj-1",
      generatedAt: "2026-12-25T00:00:00.000Z",
      remoteConfigured: false,
      items: [{ shotId: "shot-1", prompt: "雨夜递伞", targetModel: "kling", params: { aspect_ratio: "16:9" } }],
    });
    expect(manifest.items).toHaveLength(1);
    expect(manifest.remoteConfigured).toBe(false);
  });
});

describe("C2/T17 episodic structure, asset versions and dependency manifest", () => {
  it("supports episode -> narrative scene -> shot with separate physical locations and story order", () => {
    const episode = EpisodeSchema.parse({ id: "ep-1", name: { zh: "第一集", en: "Episode 1" }, order: 0, narrativeSceneIds: ["ns-1", "ns-2"] });
    const location = PhysicalLocationSchema.parse({ id: "loc-alley", name: { zh: "雨巷", en: "Rainy Alley" }, elements: ["D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns"] });
    const project = ProjectSchema.parse({
      id: "proj-t17",
      name: { zh: "三镜递伞", en: "Three-shot Umbrella" },
      version: "0.1.0",
      episodes: [episode],
      locations: [location],
      narrativeScenes: [
        { id: "ns-1", name: { zh: "递伞", en: "Handover" }, order: 0, locationId: "loc-alley", episodeId: "ep-1", storyOrder: "linear" },
        { id: "ns-2", name: { zh: "回望（倒叙）", en: "Look back (flashback)" }, order: 1, locationId: "loc-alley", episodeId: "ep-1", storyOrder: "flashback", continuityFromSceneId: "ns-1" },
      ],
      characters: [],
      scenes: [],
      shots: [
        {
          id: "shot-1",
          episodeId: "ep-1",
          narrativeSceneId: "ns-1",
          elements: [],
          specs: { input_mode: "t2v", aspect_ratio: "16:9" },
          durationSec: 5,
          keyframes: [],
          finalized: true,
          finalizedAt: "2026-12-25T00:00:00.000Z",
          assetVersions: { "asset-a": "v1" },
        },
      ],
      timeline: { fps: 24, clips: [{ shotId: "shot-1", startSec: 0, durationSec: 5 }] },
    });
    expect(project.episodes?.[0]?.id).toBe("ep-1");
    expect(project.locations?.[0]?.id).toBe("loc-alley");
    expect(project.narrativeScenes?.[1]?.storyOrder).toBe("flashback");
    expect(project.narrativeScenes?.[1]?.continuityFromSceneId).toBe("ns-1");
    expect(project.shots[0]?.finalized).toBe(true);
  });

  it("validates versioned assets with start/end states and dependency manifest export", () => {
    const v1 = AssetVersionSchema.parse({
      id: "asset-a@v1",
      assetId: "asset-a",
      assetKind: "character",
      version: "v1",
      createdAt: "2026-12-25T00:00:00.000Z",
      elements: [],
      startState: { holdingHand: "right", holdingPropId: "umbrella", gazeDirection: "partner" },
      endState: { holdingHand: "right", holdingPropId: "umbrella", gazeDirection: "ahead" },
    });
    const v2 = AssetVersionSchema.parse({
      ...v1,
      id: "asset-a@v2",
      version: "v2",
      parentVersionId: "asset-a@v1",
      environment: { rainIntensity: "steady", timeOfDay: "night" },
    });
    expect(v1.startState?.holdingHand).toBe("right");
    expect(v2.environment?.rainIntensity).toBe("steady");
    const manifest = AssetDependencyManifestSchema.parse({
      schemaVersion: "1.0.0",
      projectId: "proj-t17",
      generatedAt: "2026-12-25T00:00:00.000Z",
      assets: [{ assetId: "asset-a", assetKind: "character", versionIds: ["asset-a@v1", "asset-a@v2"] }],
      dependencies: [{ fromAssetId: "asset-b", toAssetId: "asset-a", kind: "holds" }],
      shotBindings: [{ shotId: "shot-1", finalized: true, assetVersions: { "asset-a": "asset-a@v1" } }],
    });
    expect(manifest.dependencies[0]?.kind).toBe("holds");
    expect(manifest.shotBindings[0]?.finalized).toBe(true);
  });
});

describe("C3/T18 video reverse inference, decoupled intents and shared media timebase", () => {
  it("keeps keep-original / borrow-motion / borrow-camera / change-style as separate options", () => {
    const intent = VideoEditIntentSchema.parse({ borrowCamera: true, changeStyle: true, targetStyleNote: "雨夜" });
    expect(intent.keepOriginalClip).toBe(false);
    expect(intent.borrowMotion).toBe(false);
    expect(intent.borrowCamera).toBe(true);
    expect(intent.changeStyle).toBe(true);
  });

  it("tracks cut points, manual supplements and decode-failure fallback retaining the original file", () => {
    const analysis = VideoAnalysisSchema.parse({
      cutPoints: [2.5, 5],
      keyframes: [{ timeSec: 1, source: "auto" }, { timeSec: 3.2, source: "manual" }],
      sourceInSec: 0.5,
      sourceOutSec: 4.5,
      manualSupplements: [3.2],
      decodeFailed: true,
      decodeError: "ffmpeg missing",
      fallbackMode: "manual_frame_pick",
      originalEditAborted: true,
    });
    expect(analysis.originalFileRetained).toBe(true);
    expect(analysis.fallbackMode).toBe("manual_frame_pick");
    expect(analysis.manualSupplements).toEqual([3.2]);
  });

  it("defaults ticks to fps * 1000 and preserves explicit positive integer rates", () => {
    expect(resolveTimebase()).toMatchObject({ fps: 24, ticksPerSecond: 24000 });
    for (const fps of [24, 25, 30]) {
      for (const ticksPerSecond of [undefined, fps * 1000, 1000]) {
        const timebase = MediaTimebaseSchema.parse({ fps, ticksPerSecond });
        const expected = { fps, ticksPerSecond: ticksPerSecond ?? fps * 1000 };
        expect(resolveTimebase(timebase)).toMatchObject(expected);
        expect(resolveTimebase({ fps: 60, timebase })).toMatchObject(expected);
      }
    }
    for (const ticksPerSecond of [0, -1, 0.5]) {
      expect(MediaTimebaseSchema.safeParse({ fps: 24, ticksPerSecond }).success).toBe(false);
    }
  });

  it("shares a frame-accurate timebase across reads/writes and quantizes consistently", () => {
    const tb = resolveTimebase({ fps: 24 });
    expect(tb.fps).toBe(24);
    expect(tb.ticksPerSecond).toBe(24000);
    expect(secondsToFrames(1.5, tb)).toBe(36);
    expect(framesToSeconds(36, tb)).toBe(1.5);
    expect(secondsToTicks(2.5, tb)).toBe(60000);
    expect(ticksToSeconds(60000, tb)).toBe(2.5);
    expect(quantizeSecondsToFrame(2.51, tb)).toBe(60 / 24);
    expect(formatTimecodeFrames(36, tb)).toBe("00:00:01:12");
    expect(parseTimecodeToSeconds("00:00:01:12", tb)).toBe(1.5);
    expect(parseTimecodeToSeconds("00:00:01:24", tb)).toBeUndefined();
  });
});
