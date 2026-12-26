// @vitest-environment node
import { describe, expect, it } from "vitest";
import { compileProjectSequence } from "@zsx/compiler";
import { createDefaultStudioProject } from "./store/local-project-store.js";
import {
  TASK_CONCURRENCY_LIMIT,
  applyExternalBackfill,
  attachProbeMetadata,
  buildOfflineDeliveryManifest,
  buildTaskDispatchBinding,
  cancelTask,
  createMockServiceState,
  createTaskRecord,
  downloadAndArchiveTask,
  enforceConcurrencyLimit,
  mockAdvanceTask,
  mockConfirmCancel,
  parseTaskQueue,
  queryTask,
  resumeTasksAfterRestart,
  sanitizeTaskRecordForLog,
  serializeTaskQueue,
  submitTask,
  summarizeTaskQueue,
} from "./utils/task-queue.js";
import { createMockTaskQueueClient, restoreMockTaskQueueClient } from "./utils/task-queue-client.js";
import {
  addAssetVersion,
  applyAssetVersionUpdate,
  buildAssetDependencyManifest,
  buildUmbrellaHandoverProject,
  finalizeShot,
  previewAssetUpdateImpact,
  resolveSceneContinuityPredecessor,
  setSceneContinuityAnchor,
  verifyUmbrellaCompileD4Isolation,
  verifyUmbrellaHandoverContinuity,
} from "./utils/episodic-assets.js";
import {
  VIDEO_REVERSE_FIXTURE,
  addManualSupplement,
  analyzeVideoCutsAndKeyframes,
  applyVideoReverseToShot,
  buildBorrowCameraRainNightIntent,
  computeShotMultiTrackTiming,
  handleVideoDecodeFailure,
  patchShotTimelineClip,
  verifyTimebaseParity,
} from "./utils/video-reverse.js";

import { createC2LexiconRegistry } from "./utils/episodic-assets.js";
const registry = createC2LexiconRegistry();
const FIXED_NOW = "2026-12-25T00:00:00.000Z";

function makeBinding(index: number) {
  return buildTaskDispatchBinding({
    idempotencyKey: `idem-${index}`,
    projectId: "proj-1",
    shotId: `shot-${index}`,
    prompt: `雨夜递伞镜头 ${index}`,
    params: { aspect_ratio: "16:9", duration: 4 },
    targetModel: "kling",
    budgetAmount: 5,
    currency: "CNY",
  });
}

describe("C1/T16 task queue, state machine & mock service", () => {
  it("records actual acceptance count and keeps concurrency <= 2", () => {
    const service = createMockServiceState();
    const tasks = [makeBinding(1), makeBinding(2), makeBinding(3)].map((b) => createTaskRecord(b, FIXED_NOW));
    const r1 = submitTask(tasks[0]!, service, {}, { now: () => FIXED_NOW });
    const r2 = submitTask(tasks[1]!, service, {}, { now: () => FIXED_NOW });
    const r3 = submitTask(tasks[2]!, service, {}, { now: () => FIXED_NOW });
    expect(r1.task.status).toBe("accepted");
    expect(r2.task.status).toBe("accepted");
    expect(r3.task.status).toBe("submit_unknown");
    expect(r3.outcome.kind).toBe("concurrency_full");
    expect(service.acceptedSubmissions).toBe(2);
    expect(service.peakConcurrency).toBeLessThanOrEqual(TASK_CONCURRENCY_LIMIT);
    expect(enforceConcurrencyLimit([r1.task, r2.task, r3.task])).toEqual({ ok: true, activeCount: 2 });
  });

  it("keeps submit_unknown on timeout/network error and resolves via query without blind resend", () => {
    const service = createMockServiceState();
    const task = createTaskRecord(makeBinding(10), FIXED_NOW);
    const timedOut = submitTask(task, service, { simulateSubmitTimeout: true }, { now: () => FIXED_NOW });
    expect(timedOut.task.status).toBe("submit_unknown");
    expect(service.acceptedSubmissions).toBe(0);
    const down = submitTask(timedOut.task, service, { simulateNetworkDown: true }, { now: () => FIXED_NOW });
    expect(down.task.status).toBe("submit_unknown");
    // Service actually accepted the task earlier (simulated hidden accept): query resolves it.
    const hidden = submitTask(task, createMockServiceState(), {}, { now: () => FIXED_NOW });
    const serverState = createMockServiceState();
    submitTask(task, serverState, {}, { now: () => FIXED_NOW });
    expect(hidden.task.status).toBe("accepted");
    const resolved = queryTask(timedOut.task, serverState, {}, { now: () => FIXED_NOW });
    expect(resolved.found).toBe(true);
    expect(resolved.task.status).toBe("accepted");
    expect(resolved.task.remoteTaskId).toBe("mock-remote-1");
    expect(serverState.acceptedSubmissions).toBe(1);
    // Re-submitting an already accepted task never accepts/charges again.
    const again = submitTask(resolved.task, serverState, {}, { now: () => FIXED_NOW });
    expect(again.outcome.kind).toBe("deduplicated");
    expect(serverState.acceptedSubmissions).toBe(1);
    expect(again.task.billing.chargedCount).toBe(1);
  });

  it("shows cancel_pending until the service confirms cancel", () => {
    const service = createMockServiceState();
    const task = createTaskRecord(makeBinding(20), FIXED_NOW);
    const accepted = submitTask(task, service, {}, { now: () => FIXED_NOW }).task;
    const pending = cancelTask(accepted, service, { simulateCancelPending: true }, { now: () => FIXED_NOW });
    expect(pending.status).toBe("cancel_pending");
    const stillPending = queryTask(pending, service, { simulateCancelPending: true }, { now: () => FIXED_NOW });
    expect(stillPending.task.status).toBe("cancel_pending");
    mockConfirmCancel(service, accepted.remoteTaskId!);
    const confirmed = queryTask(pending, service, {}, { now: () => FIXED_NOW });
    expect(confirmed.task.status).toBe("canceled");
  });

  it("resumes after restart from saved remote id without double charging", () => {
    const service = createMockServiceState();
    const t1 = submitTask(createTaskRecord(makeBinding(30), FIXED_NOW), service, {}, { now: () => FIXED_NOW }).task;
    const t2 = submitTask(createTaskRecord(makeBinding(31), FIXED_NOW), service, {}, { now: () => FIXED_NOW }).task;
    mockAdvanceTask(service, t1.remoteTaskId!, 60);
    mockAdvanceTask(service, t2.remoteTaskId!, 100);
    const saved = parseTaskQueue(serializeTaskQueue([t1, t2]));
    const resumed = resumeTasksAfterRestart(saved, service, {}, { now: () => FIXED_NOW });
    expect(resumed.resumed).toEqual([t1.id, t2.id]);
    expect(resumed.chargedDuringResume).toBe(0);
    expect(service.acceptedSubmissions).toBe(2);
    expect(resumed.tasks[0]!.status).toBe("running");
    expect(resumed.tasks[0]!.remoteProgress).toBe(60);
    expect(resumed.tasks[1]!.status).toBe("result_ready");
    expect(resumed.tasks.reduce((s, t) => s + t.billing.chargedCount, 0)).toBe(2);
  });

  it("handles absent queue envelopes and validates each persisted task", () => {
    expect(parseTaskQueue("null")).toEqual([]);
    expect(parseTaskQueue('{"tasks":{}}')).toEqual([]);
    expect(() => parseTaskQueue('{"tasks":[{"status":"running"}]}')).toThrow();
  });

  it("handles download failure recovery, probe metadata and queue summary", () => {
    const service = createMockServiceState();
    const task = submitTask(createTaskRecord(makeBinding(40), FIXED_NOW), service, {}, { now: () => FIXED_NOW }).task;
    mockAdvanceTask(service, task.remoteTaskId!, 100);
    const ready = queryTask(task, service, {}, { now: () => FIXED_NOW }).task;
    expect(ready.status).toBe("result_ready");
    const failed = downloadAndArchiveTask(ready, service, { simulateDownloadFailure: true }, { now: () => FIXED_NOW });
    expect(failed.status).toBe("download_failed");
    const restored = restoreMockTaskQueueClient(serializeTaskQueue([failed]), { now: () => FIXED_NOW });
    expect(restored.resumeAfterRestart().chargedDuringResume).toBe(0);
    expect(restored.getTasks()[0]?.status).toBe("download_failed");
    expect(restored.download(failed.id)?.status).toBe("archived");
    expect(restored.getServiceState().acceptedSubmissions).toBe(1);
    const archived = downloadAndArchiveTask(failed, service, {}, { now: () => FIXED_NOW });
    expect(archived.status).toBe("archived");
    const probed = attachProbeMetadata(archived, { available: true, durationSec: 4, width: 1280, height: 720, fps: 24, hasAudio: true });
    expect(probed.result?.probe?.hasAudio).toBe(true);
    const summary = summarizeTaskQueue([probed]);
    expect(summary.done).toHaveLength(1);
    expect(summary.withinConcurrencyLimit).toBe(true);
  });

  it("builds offline delivery manifest, applies manual external backfill and strips signed URLs", () => {
    const project = createDefaultStudioProject();
    const manifest = buildOfflineDeliveryManifest(project, registry, FIXED_NOW, false);
    expect(manifest.remoteConfigured).toBe(false);
    expect(manifest.items.length).toBe(project.shots.length);
    expect(manifest.items[0]?.prompt.length).toBeGreaterThan(0);
    const backfilled = applyExternalBackfill(manifest, { shotId: manifest.items[0]!.shotId, mediaUri: "https://cdn.example.com/out.mp4?sig=SECRET&expires=10", note: "manual" });
    expect(backfilled.items[0]?.externalBackfillEntry).toBeUndefined();
    const sanitized = sanitizeTaskRecordForLog({ ...createTaskRecord(makeBinding(50), FIXED_NOW), result: { mediaUri: "https://cdn.example.com/out.mp4?sig=SECRET&expires=10" } });
    expect(sanitized.result?.mediaUri).toBe("[stripped:sensitive-url]");
  });
});

describe("C2/T17 umbrella handover, versioned assets & scoped updates", () => {
  it("verifies the three-shot handover chain (wardrobe, rain, location, gaze, start/end state)", () => {
    const project = buildUmbrellaHandoverProject();
    const continuity = verifyUmbrellaHandoverContinuity(project);
    expect(continuity.issues).toEqual([]);
    expect(continuity.consistent).toBe(true);
    expect(continuity.checks.shot1RightHand).toBe(true);
    expect(continuity.checks.shot2LeftHand).toBe(true);
    expect(continuity.checks.shot3LookBackGaze).toBe(true);
    expect(continuity.checks.reverseAngleContinuity).toBe(true);
  });

  it("compiles all three shots with zero D4 leakage into prompt text", () => {
    const project = buildUmbrellaHandoverProject();
    const compiled = verifyUmbrellaCompileD4Isolation(project, registry);
    expect(compiled.leaks).toEqual([]);
    expect(compiled.isolated).toBe(true);
    expect(compiled.sequence.shots).toHaveLength(3);
    for (const shot of compiled.sequence.shots) {
      expect(shot.compileResult.blocked).toEqual([]);
      expect(shot.compileResult.params).toHaveProperty("timeline_start_frame");
    }
  });

  it("applies scoped asset version update with zero stale old-version prompt tokens", () => {
    const c2Reg = createC2LexiconRegistry();
    let project = buildUmbrellaHandoverProject();
    project = finalizeShot(project, "shot-1", FIXED_NOW);
    const before = structuredClone(project);
    const mismatched = applyAssetVersionUpdate(project, "asset-rain", "asset-umbrella@v1", ["shot-2"]);
    expect(mismatched.updatedShots).toEqual([]);
    expect(mismatched.project).toEqual(before);
    const applied = applyAssetVersionUpdate(project, "asset-rain", "asset-rain@v2", ["shot-2"]);
    expect(project).toEqual(before);
    project = applied.project;
    expect(applied.updatedShots).toEqual(["shot-2"]);
    const seq = compileProjectSequence(project, c2Reg, { language: "zh" });
    const [s1, s2, s3] = seq.shots;
    expect(s2!.compileResult.prompt).toContain("倾盆大雨");
    expect(s2!.compileResult.prompt).not.toContain("蒙蒙细雨");
    expect(s1!.compileResult.prompt).toContain("蒙蒙细雨");
    expect(s1!.compileResult.prompt).not.toContain("倾盆大雨");
    expect(s3!.compileResult.prompt).toContain("蒙蒙细雨");
    expect(s3!.compileResult.prompt).not.toContain("倾盆大雨");
    // Source shot.elements still intact (not mutated); exclusion is compile-time only
    expect(project.shots[1]!.elements).toContain("D2.TIME.WEATHER.RAIN.drizzle");
  });

  it("previews update impact and never silently rewrites finalized shots", () => {
    let project = buildUmbrellaHandoverProject();
    project = finalizeShot(project, "shot-1", FIXED_NOW);
    expect(project.shots[0]?.finalized).toBe(true);
    const impact = previewAssetUpdateImpact(project, "asset-rain", "asset-rain@v2");
    expect(impact.affectedShots).toEqual(["shot-1", "shot-2", "shot-3"]);
    expect(impact.skippedFinalized).toEqual(["shot-1"]);
    expect(impact.updatableShots).toEqual(["shot-2", "shot-3"]);
    expect(impact.affectedScenes).toEqual(["ns-handover", "ns-lookback"]);
    const applied = applyAssetVersionUpdate(project, "asset-rain", "asset-rain@v2", ["shot-1", "shot-2"]);
    expect(applied.updatedShots).toEqual(["shot-2"]);
    expect(applied.skippedFinalized).toEqual(["shot-1"]);
    expect(applied.skippedUnselected).toEqual(["shot-3"]);
    const s1 = applied.project.shots.find((s) => s.id === "shot-1")!;
    const s2 = applied.project.shots.find((s) => s.id === "shot-2")!;
    const s3 = applied.project.shots.find((s) => s.id === "shot-3")!;
    expect(s1.assetVersions?.["asset-rain"]).toBe("asset-rain@v1");
    expect(s2.assetVersions?.["asset-rain"]).toBe("asset-rain@v2");
    expect(s3.assetVersions?.["asset-rain"]).toBe("asset-rain@v1");
    // Adding a new shared asset version does not mutate existing history.
    const added = addAssetVersion(applied.project, {
      id: "asset-umbrella@v2",
      assetId: "asset-umbrella",
      assetKind: "prop",
      version: "v2",
      createdAt: FIXED_NOW,
      parentVersionId: "asset-umbrella@v1",
      elements: ["D1.ROLE.OBJECT.HOUSEHOLD.umbrella"],
    });
    expect(added.shots[0]?.assetVersions?.["asset-umbrella"]).toBe("asset-umbrella@v1");
  });

  it("supports flashback/parallel continuity anchors without breaking linear history", () => {
    let project = buildUmbrellaHandoverProject();
    expect(resolveSceneContinuityPredecessor(project, "ns-lookback")).toEqual({ predecessorSceneId: "ns-handover", reason: "explicit" });
    project = setSceneContinuityAnchor(project, "ns-lookback", undefined);
    expect(resolveSceneContinuityPredecessor(project, "ns-lookback")).toEqual({ reason: "explicit_required" });
    project = setSceneContinuityAnchor(project, "ns-lookback", "ns-lookback");
    expect(project.narrativeScenes?.find((s) => s.id === "ns-lookback")?.continuityFromSceneId).toBeUndefined();
    project = setSceneContinuityAnchor(project, "ns-lookback", "ns-handover");
    expect(resolveSceneContinuityPredecessor(project, "ns-lookback").predecessorSceneId).toBe("ns-handover");
    expect(project.timeline.clips.map((c) => c.shotId)).toEqual(["shot-1", "shot-2", "shot-3"]);
  });

  it("exports a standalone dependency manifest with logical components and edges", () => {
    const project = buildUmbrellaHandoverProject();
    const manifest = buildAssetDependencyManifest(project, FIXED_NOW);
    expect(manifest.schemaVersion).toBe("1.0.0");
    expect(manifest.assets.map((a) => a.assetId)).toContain("asset-umbrella");
    expect(manifest.dependencies.some((d) => d.fromAssetId === "asset-b" && d.kind === "holds")).toBe(true);
    expect(manifest.shotBindings).toHaveLength(3);
  });
});

describe("C3/T18 video reverse inference, decoupled intent & multi-track timing", () => {
  it("extracts cut points/keyframes and supports manual supplements for fast-action scenes", () => {
    const analysis = analyzeVideoCutsAndKeyframes({
      durationSec: VIDEO_REVERSE_FIXTURE.durationSec,
      fps: VIDEO_REVERSE_FIXTURE.fps,
      cutPoints: VIDEO_REVERSE_FIXTURE.cutPoints,
      keyframes: VIDEO_REVERSE_FIXTURE.keyframes,
    });
    expect(analysis.cutPoints).toEqual([2.5, 4]);
    expect(analysis.keyframes.length).toBe(7);
    expect(analysis.decodeFailed).toBe(false);
    expect(analysis.timebase.ticksPerSecond).toBe(24000);
    const supplemented = addManualSupplement(analysis, 3.75);
    expect(supplemented.manualSupplements).toEqual([3.75]);
    expect(supplemented.keyframes.some((k) => k.timeSec === 3.75 && k.source === "manual")).toBe(true);
  });

  it("aborts original edit path and retains original file on decode failure", () => {
    const analysis = analyzeVideoCutsAndKeyframes({ durationSec: 6, fps: 24 });
    const failed = handleVideoDecodeFailure(analysis, "decoder unavailable");
    expect(failed.decodeFailed).toBe(true);
    expect(failed.originalEditAborted).toBe(true);
    expect(failed.originalFileRetained).toBe(true);
    expect(failed.fallbackMode).toBe("manual_frame_pick");
  });

  it("applies borrow-camera-only + rain-night intent without conflating keep-original/motion/style", () => {
    let project = buildUmbrellaHandoverProject();
    const analysis = analyzeVideoCutsAndKeyframes({
      durationSec: 6,
      fps: 24,
      cutPoints: [2.5, 4],
      keyframes: [0, 1.25, 3, 4.5],
    });
    const intent = buildBorrowCameraRainNightIntent("雨夜石巷");
    expect(intent).toEqual({ keepOriginalClip: false, borrowMotion: false, borrowCamera: true, changeStyle: true, targetStyleNote: "雨夜石巷", cameraNote: "慢推镜头" });
    project = applyVideoReverseToShot(project, "shot-1", { analysis, intent });
    const shot = project.shots[0]!;
    expect(shot.videoAnalysis?.cutPoints).toEqual([2.5, 4]);
    expect(shot.videoIntent?.borrowCamera).toBe(true);
    expect(shot.videoIntent?.borrowMotion).toBe(false);
    expect(shot.videoIntent?.keepOriginalClip).toBe(false);
    expect(shot.videoIntent?.changeStyle).toBe(true);
  });

  it("persists source in/out, timeline position, speed, interpolation, volume, transition, grade and tracks", () => {
    let project = buildUmbrellaHandoverProject();
    const res = patchShotTimelineClip(project, "shot-2", {
      inSec: 0.5,
      outSec: 3.5,
      startSec: 4,
      durationSec: 4,
      speed: 0.75,
      interpolation: "ease_out",
      volume: 0.8,
      transitionIn: "dissolve",
      transitionOut: "fade",
      colorGrade: "rain_night",
      clipTrackIndex: 0,
      actionTrackIndex: 1,
      cameraTrackIndex: 2,
      audioTrackIndex: 3,
      subtitleTrackIndex: 4,
    });
    expect(res.errors).toEqual([]);
    project = res.project;
    const clip = project.timeline.clips.find((c) => c.shotId === "shot-2")!;
    expect(clip.startSec).toBe(4);
    expect(clip.durationSec).toBe(4);
    expect(clip.inSec).toBe(0.5);
    expect(clip.outSec).toBe(3.5);
    expect(clip.speed).toBe(0.75);
    expect(clip.interpolation).toBe("ease_out");
    expect(clip.volume).toBe(0.8);
    expect(clip.colorGrade).toBe("rain_night");
    const timing = computeShotMultiTrackTiming(project, project.shots[1]!);
    expect(timing.sourceInFrame).toBe(12);
    expect(timing.sourceOutFrame).toBe(84);
    expect(timing.timelineStartFrame).toBe(96);
    expect(timing.timelineEndFrame).toBe(192);
    expect(timing.tracks).toEqual({ clip: 0, action: 1, camera: 2, audio: 3, subtitle: 4 });
    expect(timing.volume).toBe(0.8);
    expect(timing.interpolation).toBe("ease_out");
    const bad = patchShotTimelineClip(project, "shot-2", { inSec: 3, outSec: 2 });
    expect(bad.errors.length).toBeGreaterThan(0);
  });

  it("keeps Web and compiler timebase math identical", () => {
    const project = buildUmbrellaHandoverProject();
    const parity = verifyTimebaseParity(project, registry);
    expect(parity.mismatches).toEqual([]);
    expect(parity.consistent).toBe(true);
  });
});

describe("P1-2 regression guards (billing counts, idempotency, cancel transitions)", () => {
  it("restores legacy per-task counts and does not reuse a sparse remote ID", () => {
    const service = createMockServiceState();
    submitTask(createTaskRecord(makeBinding(1)), service);
    const second = submitTask(createTaskRecord(makeBinding(2)), service).task;
    // 4df9770 copied the global acceptance index to this individual task.
    const archived = { ...second, status: "archived" as const, billing: { ...second.billing, acceptedSubmissions: 2 } };
    const restored = restoreMockTaskQueueClient(serializeTaskQueue([archived]));
    expect(restored.getTasks()[0]?.billing.acceptedSubmissions).toBe(1);
    const third = restored.dispatch(makeBinding(3));
    expect(third.remoteTaskId).not.toBe(second.remoteTaskId);
    expect(restored.advance(third.id, 100)?.status).toBe("result_ready");
    expect(restored.getServiceState().acceptedSubmissions).toBe(2);
    expect(restored.getTasks()[0]?.status).toBe("archived");
  });

  it("does not report an offline query as a successful restart", () => {
    const service = createMockServiceState();
    const first = submitTask(createTaskRecord(makeBinding(1)), service).task;
    const result = resumeTasksAfterRestart([first], service, { simulateNetworkDown: true });
    expect(result.resumed).toEqual([]);
    expect(result.tasks[0]?.attempts.at(-1)).toMatchObject({ kind: "resume", outcome: "network_error" });
    expect(result.chargedDuringResume).toBe(0);
  });

  it("keeps a ready result when a late cancel arrives before the client has polled", () => {
    const service = createMockServiceState();
    const first = submitTask(createTaskRecord(makeBinding(1)), service).task;
    mockAdvanceTask(service, first.remoteTaskId!, 100);
    const reconciled = cancelTask(first, service);
    expect(reconciled.status).toBe("result_ready");
    expect(service.tasks[0]?.status).toBe("result_ready");
    expect(downloadAndArchiveTask(reconciled, service).status).toBe("archived");
    expect(service.acceptedSubmissions).toBe(1);
  });

  it("keeps per-task acceptedSubmissions=1 and service acceptedSubmissions=2 after query + serialize restart", () => {
    const service = createMockServiceState();
    const b1 = makeBinding(901);
    const b2 = makeBinding(902);
    // Simulate a submit timeout where server accepted both tasks once.
    const serverTask1 = submitTask(createTaskRecord(b1, FIXED_NOW), service, {}, { now: () => FIXED_NOW }).task;
    const serverTask2 = submitTask(createTaskRecord(b2, FIXED_NOW), service, {}, { now: () => FIXED_NOW }).task;
    expect(serverTask1.billing.acceptedSubmissions).toBe(1);
    expect(serverTask2.billing.acceptedSubmissions).toBe(1);
    // Client starts with submit_unknown tasks and queries to resolve them:
    const c1 = queryTask(createTaskRecord(b1, FIXED_NOW), service, {}, { now: () => FIXED_NOW }).task;
    const c2 = queryTask(createTaskRecord(b2, FIXED_NOW), service, {}, { now: () => FIXED_NOW }).task;
    expect(c1.billing.acceptedSubmissions).toBe(1);
    expect(c2.billing.acceptedSubmissions).toBe(1);

    // Restart twice to prove no N(N+1)/2 inflation accumulates:
    let serialized = serializeTaskQueue([c1, c2]);
    let restored = restoreMockTaskQueueClient(serialized, { now: () => FIXED_NOW });
    expect(restored.getServiceState().acceptedSubmissions).toBe(2);
    restored.query(c1.id);
    restored.query(c2.id);
    serialized = restored.serialize();
    restored = restoreMockTaskQueueClient(serialized, { now: () => FIXED_NOW });
    expect(restored.getServiceState().acceptedSubmissions).toBe(2);
    for (const t of restored.getTasks()) {
      expect(t.billing.acceptedSubmissions).toBe(1);
      expect(t.billing.chargedCount).toBe(1);
    }

  });

  it("Web cancelTask rejects terminal states and result_ready", () => {
    const service = createMockServiceState();
    for (const status of ["result_ready", "archived", "failed", "expired", "canceled"] as const) {
      const t = { ...createTaskRecord(makeBinding(910), FIXED_NOW), status };
      expect(() => cancelTask(t, service, {}, { now: () => FIXED_NOW })).toThrow(/Illegal task transition/);
    }
    expect(() => cancelTask(createTaskRecord(makeBinding(911), FIXED_NOW), service, {}, { now: () => FIXED_NOW })).not.toThrow();
  });
  it("createMockTaskQueueClient dedupes concurrency_full submit_unknown dispatches by idempotency key", () => {
    const service = createMockServiceState();
    const client = createMockTaskQueueClient({ tasks: [], service }, { now: () => FIXED_NOW });
    for (const k of ["a", "b"]) {
      client.dispatch({ idempotencyKey: `full-${k}`, projectId: "p", shotId: `s-${k}`, prompt: "雨夜", targetModel: "kling" });
    }
    expect(service.acceptedSubmissions).toBe(2);
    const d1 = client.dispatch({ idempotencyKey: "full-overflow", projectId: "p", shotId: "s-x", prompt: "雨夜", targetModel: "kling" });
    const d2 = client.dispatch({ idempotencyKey: "full-overflow", projectId: "p", shotId: "s-x", prompt: "雨夜", targetModel: "kling" });
    expect(d1.status).toBe("submit_unknown");
    expect(d2.id).toBe(d1.id);
    expect(client.getTasks().filter((t) => t.id === d1.id)).toHaveLength(1);
  });
});
