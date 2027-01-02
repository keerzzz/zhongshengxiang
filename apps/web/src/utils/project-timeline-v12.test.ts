import { ProjectSchema, type Project, type TimelineClip } from "@zsx/spec";
import { describe, expect, it, vi } from "vitest";
import {
  alignProjectTimeline,
  identifyTimelineClips,
  resolveTimelineClips,
  updateFirstTimelineClip,
} from "./project-timeline.js";
import { compileMultiTrackTimeline, resolveShotTrackIndices } from "./timeline-multitrack.js";
import { patchShotTimelineClip } from "./video-reverse.js";

function fixture(clips: TimelineClip[] = []): Project {
  return ProjectSchema.parse({
    id: "timeline-v12", name: "片段身份", version: "0.1.0", characters: [], scenes: [],
    shots: [
      { id: "shot-a", elements: [], specs: {}, durationSec: 5, keyframes: [] },
      { id: "shot-b", elements: [], specs: {}, durationSec: 8, keyframes: [] },
    ],
    timeline: { clips, fps: 24, timebase: { fps: 24, ticksPerSecond: 24000, unit: "rational" } },
  });
}

function identicalClips(): TimelineClip[] {
  return [
    { shotId: "shot-a", clipId: "clip-a", startSec: 0, durationSec: 5, inSec: 1, outSec: 6, trackIndex: 2 },
    { shotId: "shot-a", clipId: "clip-b", startSec: 0, durationSec: 5, inSec: 1, outSec: 6, trackIndex: 2 },
  ];
}

describe("v1.2 timeline clip identities", () => {
  it("materializes different IDs for identical legacy placements and retains them after reorder and reopen", () => {
    const project = fixture(identicalClips().map(({ clipId: _omitted, ...clip }) => clip));
    const before = structuredClone(project);
    const identified = identifyTimelineClips(project);
    const clips = identified.timeline.clips;
    expect(clips.map((clip) => clip.clipId)).toEqual([expect.any(String), expect.any(String)]);
    expect(clips[0]!.clipId).not.toBe(clips[1]!.clipId);
    expect(identifyTimelineClips(identified)).toBe(identified);
    const reordered = ProjectSchema.parse({ ...identified, timeline: { ...identified.timeline, clips: [...clips].reverse() } });
    expect(alignProjectTimeline(reordered).timeline.clips.slice(0, 2)).toEqual([...clips].reverse());
    expect(project).toEqual(before);
  });

  it("preserves an unambiguous legacy clip without inventing an old receipt binding", () => {
    const project = fixture([{ shotId: "shot-a", startSec: 4, durationSec: 5 }]);
    expect(identifyTimelineClips(project)).toBe(project);
    const clips = updateFirstTimelineClip(project.timeline.clips, "shot-a", (clip) => ({ ...clip, volume: 0.5 }));
    expect(clips).toEqual([{ ...project.timeline.clips[0], volume: 0.5 }]);
    expect(clips[0]!.clipId).toBeUndefined();
  });

  it("rejects duplicate imported IDs without changing either placement", () => {
    const project = fixture(identicalClips().map((clip) => ({ ...clip, clipId: "duplicate" })));
    const before = structuredClone(project);
    expect(() => identifyTimelineClips(project)).toThrow("Duplicate clipId");
    expect(project).toEqual(before);
  });

  it("updates only the selected identical clip before and after array reorder", () => {
    const clips = identicalClips();
    const before = structuredClone(clips);
    const update = (clip: TimelineClip) => ({ ...clip, volume: 0.4 });
    const edited = updateFirstTimelineClip(clips, "shot-a", update, "clip-b");
    expect(edited).toEqual([clips[0], { ...clips[1], volume: 0.4 }]);
    expect(edited[0]).toBe(clips[0]);
    expect(updateFirstTimelineClip([...clips].reverse(), "shot-a", update, "clip-b"))
      .toEqual([{ ...clips[1], volume: 0.4 }, clips[0]]);
    expect(clips).toEqual(before);
  });

  it("does not infer a target from shot ID, placement, duration or a missing ID", () => {
    const clips = identicalClips();
    const update = vi.fn((clip: TimelineClip) => ({ ...clip, volume: 0.4 }));
    expect(updateFirstTimelineClip(clips, "shot-a", update)).toBe(clips);
    expect(updateFirstTimelineClip(clips, "shot-a", update, "removed")).toBe(clips);
    expect(updateFirstTimelineClip(clips, "shot-b", update, "clip-b")).toBe(clips);
    const legacy = clips.map(({ clipId: _omitted, ...clip }, i) => ({ ...clip, durationSec: 5 + i * 3 }));
    expect(updateFirstTimelineClip(legacy, "shot-a", update)).toBe(legacy);
    expect(update).not.toHaveBeenCalled();
  });

  it.each(["shot-a", "shot-b"])("leaves ambiguous ID updates untouched even when the other copy belongs to %s", (otherShot) => {
    const clips = identicalClips();
    clips[1] = { ...clips[1]!, shotId: otherShot, clipId: "clip-a" };
    const update = vi.fn((clip: TimelineClip) => ({ ...clip, volume: 0.4 }));
    expect(updateFirstTimelineClip(clips, "shot-a", update, "clip-a")).toBe(clips);
    expect(update).not.toHaveBeenCalled();
  });

  it("gives newly materialized placements identities and keeps implicit previews unchanged", () => {
    const project = fixture();
    const before = structuredClone(project);
    expect(resolveTimelineClips(project)).toEqual(resolveTimelineClips(project));
    expect(resolveTimelineClips(project).every((clip) => clip.clipId === undefined)).toBe(true);
    const aligned = alignProjectTimeline(project);
    const clips = aligned.timeline.clips;
    expect(clips.map((clip) => clip.clipId)).toEqual([expect.any(String), expect.any(String)]);
    expect(clips[0]!.clipId).not.toBe(clips[1]!.clipId);
    expect(alignProjectTimeline(aligned).timeline.clips).toEqual(clips);
    expect(project).toEqual(before);
  });

  it.each(["align", "append"] as const)("creates an independent placement through the actual duplicate-shot %s path", (mode) => {
    const project = fixture([
      { clipId: "clip-a", shotId: "shot-a", startSec: 1, durationSec: 5, inSec: 1, outSec: 6, speed: 0.75, cameraTrackIndex: 7 },
      { clipId: "clip-b", shotId: "shot-b", startSec: 9, durationSec: 8 },
    ]);
    const source = project.shots[0]!;
    // StudioView.handleDuplicateShot copies the Shot, then updateProject aligns placements.
    const copy = { ...source, id: "shot-copy", finalized: false };
    const shots = mode === "append" ? [...project.shots, copy] : [source, copy, project.shots[1]!];
    const next = alignProjectTimeline({ ...project, shots }, mode);
    const created = next.timeline.clips.find((clip) => clip.shotId === copy.id)!;
    expect(created.clipId).toEqual(expect.any(String));
    expect(["clip-a", "clip-b"]).not.toContain(created.clipId);
    expect(created.inSec).toBeUndefined();
    expect(created.localVideoRetake).toBeUndefined();
    expect(next.timeline.clips.find((clip) => clip.shotId === source.id)).toEqual(project.timeline.clips[0]);
    expect(alignProjectTimeline(next).timeline.clips).toEqual(next.timeline.clips);
  });

  it("adds a new identified placement to repeated shots without moving their explicit edits", () => {
    const project = fixture(identicalClips());
    const aligned = alignProjectTimeline(project);
    expect(aligned.timeline.clips.slice(0, 2)).toEqual(project.timeline.clips);
    expect(aligned.timeline.clips[2]).toMatchObject({ shotId: "shot-b", clipId: expect.any(String), startSec: 5, durationSec: 8 });
    expect(alignProjectTimeline(aligned).timeline.clips).toEqual(aligned.timeline.clips);
  });

  it("keeps identities and source edits when a one-to-one storyboard reorders", () => {
    const project = fixture([
      { clipId: "clip-a", shotId: "shot-a", startSec: 0, durationSec: 5, inSec: 2, outSec: 7, speed: 0.75, audioTrackIndex: 8 },
      { clipId: "clip-b", shotId: "shot-b", startSec: 5, durationSec: 8, volume: 0.5 },
    ]);
    const reordered = alignProjectTimeline({ ...project, shots: [...project.shots].reverse() });
    expect(reordered.timeline.clips).toEqual([
      { ...project.timeline.clips[1], startSec: 0 }, { ...project.timeline.clips[0], startSec: 8 },
    ]);
    expect(ProjectSchema.parse(JSON.parse(JSON.stringify(reordered))).timeline.clips).toEqual(reordered.timeline.clips);
  });

  it("materializes implicit edits and new explicit placements with new IDs", () => {
    const implicit = patchShotTimelineClip(fixture(), "shot-a", { speed: 0.5 });
    expect(implicit.errors).toEqual([]);
    expect(implicit.project.timeline.clips.map((clip) => clip.clipId)).toEqual([expect.any(String), expect.any(String)]);
    const project = fixture([{ shotId: "shot-a", startSec: 0, durationSec: 5 }]);
    const next = patchShotTimelineClip(project, "shot-b", { startSec: 7 });
    expect(next.errors).toEqual([]);
    expect(next.project.timeline.clips[0]).toBe(project.timeline.clips[0]);
    expect(next.project.timeline.clips[1]).toMatchObject({ clipId: expect.any(String), shotId: "shot-b", startSec: 7 });
  });

  it("patches the chosen identical clip after reorder and leaves ambiguous legacy clips alone", () => {
    const project = fixture([...identicalClips()].reverse());
    const next = patchShotTimelineClip(project, "shot-a", { speed: 0.5 }, "clip-b");
    expect(next.errors).toEqual([]);
    expect(next.project.timeline.clips).toEqual([{ ...project.timeline.clips[0], speed: 0.5 }, project.timeline.clips[1]]);
    expect(patchShotTimelineClip(project, "shot-a", { speed: 0.5 }).project).toBe(project);
    const legacy = fixture(identicalClips().map(({ clipId: _omitted, ...clip }) => clip));
    expect(patchShotTimelineClip(legacy, "shot-a", { volume: 0.5 }).project).toBe(legacy);
    expect(patchShotTimelineClip(project, "shot-a", { volume: 0.5 }, "removed").project).toBe(project);
  });

  it("does not patch a globally duplicated clip ID through a shot filter", () => {
    const clips = identicalClips();
    clips[1] = { ...clips[1]!, shotId: "shot-b", clipId: "clip-a" };
    const project = fixture(clips);
    const next = patchShotTimelineClip(project, "shot-a", { speed: 0.5 }, "clip-a");
    expect(next.project).toBe(project);
    expect(next.errors).toHaveLength(1);
  });

  it("carries clip IDs through all five compiled tracks and reads the chosen tracks", () => {
    const project = fixture(identicalClips());
    project.timeline.clips[1]!.cameraTrackIndex = 9;
    for (const track of compileMultiTrackTimeline(project).tracks) {
      expect(track.clips).toMatchObject([{ clipId: "clip-a" }, { clipId: "clip-b" }]);
    }
    expect(resolveShotTrackIndices(project, "shot-a", "clip-b").camera).toBe(9);
    expect(resolveShotTrackIndices(project, "shot-a", "clip-a").camera).toBe(2);
  });

  it("requires a unique identity before reading repeated, stale or mismatched track targets", () => {
    const project = fixture(identicalClips());
    expect(() => resolveShotTrackIndices(project, "shot-a")).toThrow();
    expect(() => resolveShotTrackIndices(project, "shot-a", "removed")).toThrow();
    expect(() => resolveShotTrackIndices(project, "shot-b", "clip-a")).toThrow();
    project.timeline.clips[1]!.shotId = "shot-b";
    project.timeline.clips[1]!.clipId = "clip-a";
    expect(() => resolveShotTrackIndices(project, "shot-a", "clip-a")).toThrow();
    expect(resolveShotTrackIndices(fixture(), "shot-a")).toEqual({ clip: 0, action: 1, camera: 2, audio: 3, subtitle: 4 });
  });
});
