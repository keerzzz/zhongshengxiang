import { describe, expect, it } from "vitest";
import { compileProjectSequence } from "@zsx/compiler";
import {
  applyExternalBackfill,
  buildOfflineDeliveryManifest,
  buildTaskDispatchBinding,
  createMockServiceState,
  createTaskRecord,
  parseTaskQueue,
  resumeTasksAfterRestart,
  serializeTaskQueue,
  submitTask,
  TASK_CONCURRENCY_LIMIT,
} from "./utils/task-queue.js";
import {
  createC2LexiconRegistry,
  buildUmbrellaHandoverProject,
  setSceneContinuityAnchor,
} from "./utils/episodic-assets.js";
import {
  VIDEO_REVERSE_FIXTURE,
  addManualSupplement,
  analyzeVideoCutsAndKeyframes,
  applyVideoReverseToShot,
  buildBorrowCameraRainNightIntent,
  computeShotMultiTrackTiming,
  patchShotTimelineClip,
  verifyTimebaseParity,
} from "./utils/video-reverse.js";
import { compileMultiTrackTimeline, compileShotClipParams, shotFrameRange } from "./utils/timeline-multitrack.js";
import { parseProjectArchiveDetailed, serializeProjectArchive } from "./utils/platform-bridge.js";
import { alignProjectTimeline, identifyTimelineClips } from "./utils/project-timeline.js";

describe("C1/T16 extended T16 acceptance proofs", () => {
  it("proves 5 concurrent submissions result in <=2 accepted and concurrency never exceeds 2", () => {
    const service = createMockServiceState();
    const bindings = [1, 2, 3, 4, 5].map((i) => buildTaskDispatchBinding({ idempotencyKey: `idem-${i}`, projectId: "p", shotId: `s${i}`, prompt: `镜头${i}`, targetModel: "kling" }));
    const tasks = bindings.map((b) => submitTask(createTaskRecord(b, "2026-12-25T00:00:00.000Z"), service, {}, { now: () => "2026-12-25T00:00:00.000Z" }).task);
    expect(service.acceptedSubmissions).toBe(2);
    expect(tasks.filter((t) => t.status === "accepted")).toHaveLength(2);
    expect(tasks.filter((t) => t.status === "submit_unknown")).toHaveLength(3);
    expect(service.peakConcurrency).toBeLessThanOrEqual(2);
    expect(TASK_CONCURRENCY_LIMIT).toBe(2);
  });

  it("proves restart after submit_unknown queries by idempotency key and never double-charges", () => {
    const binding = buildTaskDispatchBinding({ idempotencyKey: "idem-crash", projectId: "p", shotId: "s1", prompt: "雨夜镜头", targetModel: "kling", budgetAmount: 8, currency: "CNY" });
    const initialTask = createTaskRecord(binding, "2026-12-25T00:00:00.000Z");
    const clientService = createMockServiceState();
    const timeoutRes = submitTask(initialTask, clientService, { simulateSubmitTimeout: true }, { now: () => "2026-12-25T00:00:00.000Z" });
    expect(timeoutRes.task.status).toBe("submit_unknown");

    const persisted = serializeTaskQueue([timeoutRes.task]);
    // The server actually accepted it once before the timeout.
    const recoveredServer = createMockServiceState();
    const onServer = submitTask(createTaskRecord(binding, "2026-12-25T00:00:00.000Z"), recoveredServer, {}, { now: () => "2026-12-25T00:00:00.000Z" }).task;
    expect(onServer.billing.chargedCount).toBe(1);
    expect(recoveredServer.acceptedSubmissions).toBe(1);

    const restored = parseTaskQueue(persisted);
    const resumeRes = resumeTasksAfterRestart(restored, recoveredServer, {}, { now: () => "2026-12-25T00:05:00.000Z" });
    expect(resumeRes.chargedDuringResume).toBe(0);
    expect(resumeRes.tasks[0]?.status).toBe("accepted");
    expect(resumeRes.tasks[0]?.remoteTaskId).toBe(onServer.remoteTaskId);
    expect(resumeRes.tasks[0]?.billing.chargedCount).toBe(1);
    const postResumeSubmit = submitTask(resumeRes.tasks[0]!, recoveredServer, {}, { now: () => "2026-12-25T00:06:00.000Z" });
    expect(recoveredServer.acceptedSubmissions).toBe(1);
    expect(postResumeSubmit.task.billing.chargedCount).toBe(1);
  });

  it("keeps offline delivery manifest and manual backfill functional", () => {
    const registry = createC2LexiconRegistry();
    const project = buildUmbrellaHandoverProject();
    const manifest = buildOfflineDeliveryManifest(project, registry, "2026-12-25T00:00:00.000Z", false);
    expect(manifest.items.length).toBe(3);
    const backfilled = applyExternalBackfill(manifest, { shotId: "shot-2", mediaUri: "data:video/mp4;base64,AAAA" });
    expect(backfilled.items[1]?.externalBackfillEntry?.mediaUri).toContain("data:video/mp4");
  });
});

describe("C2/T17 extended T17 acceptance proofs", () => {
  it("proves pinned asset-version elements enter compilation only for shots bound to that version", () => {
    const registry = createC2LexiconRegistry();
    const project = buildUmbrellaHandoverProject();
    const next = {
      ...project,
      shots: project.shots.map((s) =>
        s.id === "shot-2" ? { ...s, assetVersions: { ...s.assetVersions, "asset-rain": "asset-rain@v2" } } : s,
      ),
    };
    const seq = compileProjectSequence(next, registry, { language: "zh" });
    const s1 = seq.shots.find((s) => s.shotId === "shot-1")!;
    const s2 = seq.shots.find((s) => s.shotId === "shot-2")!;
    expect(s2.compileResult.prompt).toContain("倾盆大雨");
    expect(s2.compileResult.prompt).not.toContain("细雨");
    expect(s1.compileResult.prompt).not.toContain("倾盆大雨");
    expect(s1.compileResult.prompt).toContain("蒙蒙细雨");
    expect(s2.compileResult.prompt).toContain("雨夜");
    expect(s2.compileResult.prompt).not.toContain("16:9");
    expect(s2.compileResult.prompt).not.toContain("24fps");
  });

  it("proves flashback/parallel scenes can select a different continuity anchor without rewriting main-line history", () => {
    const base = buildUmbrellaHandoverProject();
    const withParallel = {
      ...base,
      narrativeScenes: [
        ...(base.narrativeScenes ?? []),
        { id: "ns-parallel", name: { zh: "并行场", en: "Parallel" }, order: 2, locationId: "loc-alley", episodeId: "ep-1", storyOrder: "parallel" as const, continuityFromSceneId: "ns-handover" },
      ],
    };
    const anchored = setSceneContinuityAnchor(withParallel, "ns-parallel", "ns-lookback");
    expect(anchored.narrativeScenes?.find((n) => n.id === "ns-parallel")?.continuityFromSceneId).toBe("ns-lookback");
    expect(anchored.narrativeScenes?.find((n) => n.id === "ns-handover")?.continuityFromSceneId).toBeUndefined();
    expect(anchored.timeline.clips.map((c) => c.shotId)).toEqual(base.timeline.clips.map((c) => c.shotId));
  });
});

describe("C3/T18 extended T18 acceptance proofs", () => {
  it("keeps implicit placements aligned when saving timing for the second shot", () => {
    const project = buildUmbrellaHandoverProject();
    const boundary = 4 + 2.5 / 30;
    project.shots[0]!.durationSec = boundary;
    project.timeline = { timebase: { fps: 30, ticksPerSecond: 1000 }, clips: [] };
    const second = project.shots[1]!;
    const original = structuredClone(project);
    expect(computeShotMultiTrackTiming(project, second).timelineStartSec).toBe(boundary);
    expect.soft(compileShotClipParams(project, second.id)).toMatchObject({
      timeline_start_sec: boundary, timeline_start_frame: 122, timeline_start_ticks: 4083,
    });
    for (const track of compileMultiTrackTimeline(project).tracks) {
      expect.soft(track.clips[1]).toMatchObject({
        startSec: boundary, startFrame: 122, startTicks: 4083, sourceInSec: 0, sourceOutSec: second.durationSec,
      });
    }
    expect.soft(patchShotTimelineClip(project, second.id, {}).project).toEqual(original);
    expect.soft(patchShotTimelineClip(project, second.id, { outSec: 0 }).errors).toHaveLength(1);
    const saved = patchShotTimelineClip(project, second.id, { speed: 0.75 }).project;
    const aligned = alignProjectTimeline(project);
    aligned.timeline.clips[1]!.speed = 0.75;
    // These edits independently materialize implicit placements, each with a fresh ID.
    expect(new Set(saved.timeline.clips.map(clip => clip.clipId)).size).toBe(saved.timeline.clips.length);
    aligned.timeline.clips.forEach((clip, index) => {
      const id = saved.timeline.clips[index]?.clipId;
      expect(id).toBeTruthy();
      if (id) clip.clipId = id;
    });
    expect.soft(saved).toEqual(aligned);
    expect(project).toEqual(original);
    expect(compileShotClipParams({ ...project, timeline: { clips: [] } }, second.id)).toEqual({});
  });

  it("preserves repeated placements on save, adjacent edits and shot reorder", () => {
    const project = buildUmbrellaHandoverProject();
    project.timeline.clips.push({
      shotId: "shot-1", startSec: 12, durationSec: 2, cameraTrackIndex: 18, transitionOut: "fade",
    });
    expect(patchShotTimelineClip(project, "shot-1", { speed: 0.5 }).errors).toHaveLength(1);
    delete project.shots[0]!.finalized;
    expect(patchShotTimelineClip(project, "shot-1", { speed: 0.5 }).errors).toHaveLength(1);
    project.timeline = identifyTimelineClips(project).timeline;
    const original = structuredClone(project);
    const clips = original.timeline.clips;
    const [first, second, third] = project.shots;
    expect.soft(alignProjectTimeline(project)).toEqual(original);
    expect.soft(alignProjectTimeline({ ...project, shots: [second!, first!, third!] }).timeline.clips).toEqual(clips);
    const adjacent = patchShotTimelineClip(project, "shot-2", { volume: 0.4 }).project;
    expect.soft(alignProjectTimeline(adjacent).timeline.clips).toEqual([
      clips[0], { ...clips[1], volume: 0.4 }, clips[2], clips[3],
    ]);
    const edited = patchShotTimelineClip(project, "shot-1", { speed: 0.5 }, clips[0]!.clipId).project;
    expect.soft(edited.timeline.clips).toEqual([{ ...clips[0], speed: 0.5 }, ...clips.slice(1)]);
    expect.soft(verifyTimebaseParity(project, createC2LexiconRegistry()).mismatches).toEqual([]);
    expect(project).toEqual(original);
  });

  it("keeps five track indices and trimmed clip metadata with each shot across reorder and reopen", () => {
    const project = buildUmbrellaHandoverProject();
    const half = 2.5 / 24;
    project.timeline.timebase = { fps: 24, ticksPerSecond: 1000, unit: "millisecond" };
    project.timeline.clips.forEach((clip, i) => {
      const base = (i + 1) * 10;
      Object.assign(clip, {
        startSec: i * 5 + half, durationSec: i === 1 ? 3 + half : 4,
        inSec: half, outSec: 3 + i / 10, speed: 0.75, volume: 0.8,
        transitionIn: "fade", transitionOut: "dissolve", trackIndex: i,
        clipTrackIndex: base, actionTrackIndex: base + 1, cameraTrackIndex: base + 2,
        audioTrackIndex: base + 3, subtitleTrackIndex: base + 4,
      });
    });
    const original = structuredClone(project);
    expect(alignProjectTimeline(project)).toEqual(original);
    const [first, second, third] = project.shots;
    const moved = alignProjectTimeline({ ...project, shots: [second!, first!, third!] });
    const reopened = parseProjectArchiveDetailed(serializeProjectArchive(moved)).project;
    expect(project).toEqual(original);
    expect(reopened.timeline.timebase).toEqual(original.timeline.timebase);
    const clips = original.timeline.clips;
    expect.soft(reopened.timeline.clips).toEqual([
      { ...clips[1], startSec: 0 }, { ...clips[0], startSec: 3 + half },
      { ...clips[2], startSec: 3 + half + 4 },
    ]);
    const sequence = compileProjectSequence(reopened, createC2LexiconRegistry());
    const tracks = compileMultiTrackTimeline(reopened);
    for (const [index, shot] of sequence.shots.entries()) {
      const source = clips.find((c) => c.shotId === shot.shotId)!;
      const params = shot.compileResult.params;
      expect(params.source_out_sec).toBe(source.outSec);
      for (const track of tracks.tracks) {
        const expected = source[`${track.kind}TrackIndex`];
        expect(params[`${track.kind}_track_index`]).toBe(expected);
        expect(track.clips[index]).toMatchObject({ shotId: shot.shotId, trackIndex: expected });
      }
      if (index > 0) {
        const previous = sequence.shots[index - 1]!.mediaTiming!;
        expect(shot.startSec).toBe(previous.timelineEndSec);
        expect(params.timeline_start_frame).toBe(previous.timelineEndFrame);
        expect(params.timeline_start_ticks).toBe(previous.timelineEndTicks);
      }
    }
  });

  it.each([24, 25, 30])("uses raw seconds for Web tracks and speed-derived source out at %i fps", (fps) => {
    const project = buildUmbrellaHandoverProject();
    const shot = project.shots[0]!;
    const startSec = 2.5 / fps;
    const endSec = startSec + 4;
    const sourceOutSec = startSec + 3;
    project.timeline = { fps, clips: [{ shotId: shot.id, startSec, durationSec: 4, inSec: startSec, speed: 0.75 }] };
    const reopened = parseProjectArchiveDetailed(serializeProjectArchive(project)).project;
    expect(reopened.timeline.timebase).toBeUndefined();
    const endFrame = Math.round(endSec * fps);
    const endTicks = Math.round(endSec * (fps * 1000));
    const sourceOutFrame = Math.round(sourceOutSec * fps);
    expect.soft(computeShotMultiTrackTiming(reopened, shot)).toMatchObject({
      sourceOutSec, sourceOutFrame, timelineStartFrame: 3, timelineEndFrame: endFrame,
      timelineStartTicks: 2500, timelineEndTicks: endTicks, timelineEndSec: endSec,
    });
    expect.soft(compileShotClipParams(reopened, shot.id)).toMatchObject({
      timeline_start_frame: 3, timeline_end_frame: endFrame, timeline_end_ticks: endTicks,
      source_out_sec: sourceOutSec, source_out_frame: sourceOutFrame,
    });
    expect(shotFrameRange(reopened, shot)).toEqual({ startFrame: 3, endFrame, fps });
    for (const track of compileMultiTrackTimeline(reopened).tracks) {
      expect.soft(track.clips[0]).toMatchObject({
        startSec, endSec, startFrame: 3, endFrame, startTicks: 2500, endTicks, sourceOutSec,
      });
    }
    expect(verifyTimebaseParity(reopened, createC2LexiconRegistry()).mismatches).toEqual([]);
  });

  it("keeps sub-millisecond cuts, manual points and the final source frame", () => {
    const half = 2.5 / 24;
    const durationSec = 4 + half;
    const analysis = analyzeVideoCutsAndKeyframes({
      fps: 24, durationSec, cutPoints: [half, durationSec], keyframes: [0, durationSec],
    });
    const supplemented = addManualSupplement(analysis, half);
    expect(supplemented.cutPoints).toEqual([half]);
    expect(supplemented.sourceOutSec).toBe(durationSec);
    expect(supplemented.manualSupplements).toEqual([half]);
    const project = applyVideoReverseToShot(buildUmbrellaHandoverProject(), "shot-1", { analysis: supplemented });
    expect(computeShotMultiTrackTiming(project, project.shots[0]!).keyframeFrames).toEqual([0, 3, 99]);
  });

  it("verifies T18 flow end-to-end on local generated fixture: borrow slow push-in camera only, change to rain-night", () => {
    const registry = createC2LexiconRegistry();
    let project = buildUmbrellaHandoverProject();
    const analysis = analyzeVideoCutsAndKeyframes({
      durationSec: VIDEO_REVERSE_FIXTURE.durationSec,
      fps: VIDEO_REVERSE_FIXTURE.fps,
      cutPoints: VIDEO_REVERSE_FIXTURE.cutPoints,
      keyframes: VIDEO_REVERSE_FIXTURE.keyframes,
      manualSupplements: [3.75],
    });
    const intent = buildBorrowCameraRainNightIntent("雨夜场景");
    project = applyVideoReverseToShot(project, "shot-2", { analysis, intent });
    const patched = patchShotTimelineClip(project, "shot-2", {
      startSec: 4,
      durationSec: 3.5,
      inSec: 0.5,
      outSec: 3.125,
      speed: 0.75,
      interpolation: "smooth",
      volume: 0.6,
      transitionIn: "dissolve",
      transitionOut: "cut",
      colorGrade: "rain_night",
    });
    project = patched.project;
    expect(patched.errors).toEqual([]);
    const seq = compileProjectSequence(project, registry, { language: "zh" });
    const shot = seq.shots.find((s) => s.shotId === "shot-2")!;
    const params = shot.compileResult.params as Record<string, unknown>;
    expect(shot.compileResult.blocked).toEqual([]);
    expect(shot.compileResult.prompt).toContain("慢推镜头");
    expect(shot.compileResult.prompt).toContain("雨夜场景");
    expect(params["keep_original_clip"]).toBe(false);
    expect(params["borrow_motion"]).toBe(false);
    expect(params["borrow_camera"]).toBe(true);
    expect(params["change_style"]).toBe(true);
    expect(params["source_in_sec"]).toBe(0.5);
    expect(params["source_out_sec"]).toBe(3.125);
    expect(params["timeline_start_sec"]).toBe(4);
    expect(params["timeline_end_sec"]).toBe(7.5);
    expect(params["timeline_start_frame"]).toBe(96);
    expect(params["timeline_end_frame"]).toBe(180);
    expect(params["speed"]).toBe(0.75);
    expect(params["volume"]).toBe(0.6);
    expect(params["interpolation"]).toBe("smooth");
    expect(params["transition_in"]).toBe("dissolve");
    expect(params["color_grade"]).toBe("rain_night");
    for (const tok of ["16:9", "0.75", "rain_night", "dissolve", "fps"]) {
      expect(shot.compileResult.prompt).not.toContain(tok);
    }
    const mt = compileMultiTrackTimeline(project);
    expect(mt.valid).toBe(true);
    expect(mt.tracks.map((t) => t.kind)).toEqual(["clip", "action", "camera", "audio", "subtitle"]);
    expect(mt.timebase).toEqual({ fps: 24, ticksPerSecond: 24000 });
  });
});
