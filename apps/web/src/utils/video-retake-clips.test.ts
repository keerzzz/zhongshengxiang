import { contentSha256OfDataUrl, type Project, type VideoRetakeReceipt } from "@zsx/spec";
import { describe, expect, it } from "vitest";
import { buildUmbrellaHandoverProject } from "./episodic-assets.js";
import { applyVideoRetake, buildVideoJob, selectVideoVersion, verifyVideoFiles, videoTarget } from "./video-retake.js";

const mp4 = (label: string) => "data:video/mp4;base64," + Buffer.from("0000ftypisom" + label).toString("base64");
const input = { source: mp4("base"), replacement: mp4("patch"), startFrame: 24, endFrame: 25, authorized: true };

function fixture(identical = false): Project {
  const project = buildUmbrellaHandoverProject();
  project.timeline.clips = [
    { ...project.timeline.clips[1]!, clipId: "clip-a", startSec: 0, durationSec: 5, inSec: 0, outSec: 5 },
    { ...project.timeline.clips[1]!, clipId: "clip-b", startSec: identical ? 0 : 5,
      durationSec: identical ? 5 : 8, inSec: 0, outSec: identical ? 5 : 8 },
  ];
  return project;
}

async function jobFor(project: Project, clipId = "clip-b") {
  const target = videoTarget(project, "shot-2", clipId);
  const job = await buildVideoJob(project, target, input);
  const output = mp4("output");
  const receipt: VideoRetakeReceipt = { format: "zsx-video-result-v1", jobSha256: job.jobSha256,
    baseSha256: job.request.baseSha256, replacementSha256: job.request.replacementSha256,
    outputSha256: contentSha256OfDataUrl(output)!, startFrame: 24, endFrame: 25, changedFrames: 1,
    fps: 24, ticksPerSecond: 24000, frameCount: 240, width: 160, height: 96, audioPcmSha256: null };
  return { target, job, receipt, output };
}

describe("D2 stable clip targets", () => {
  it.each([false, true])("applies and undoes only the identified clip after array reorder, identical %s", async (identical) => {
    const original = fixture(identical);
    const before = structuredClone(original);
    const { target, job, receipt, output } = await jobFor(original);
    const reordered = { ...original, timeline: { ...original.timeline, clips: [...original.timeline.clips].reverse() } };
    expect(videoTarget(reordered, "shot-2", "clip-b").targetSha256).toBe(target.targetSha256);
    const next = await applyVideoRetake(reordered, target, job, receipt, output);
    expect(next.timeline.clips[0]!.localVideoRetake?.activeId).toBe(job.jobSha256);
    expect(next.timeline.clips[1]).toEqual(original.timeline.clips[0]);
    expect(next.shots).toEqual(original.shots);
    const reversed = { ...next, timeline: { ...next.timeline, clips: [...next.timeline.clips].reverse() } };
    const undo = await selectVideoVersion(reversed, videoTarget(next, "shot-2", "clip-b"));
    expect(undo.timeline.clips[1]!.localVideoRetake?.activeId).toBeUndefined();
    expect(undo.timeline.clips[1]!.localVideoRetake?.versions).toHaveLength(1);
    expect(undo.timeline.clips[0]).toEqual(original.timeline.clips[0]);
    expect(original).toEqual(before);
  });

  it("rejects another identical copy, duplicate IDs and a removed identity", async () => {
    const project = fixture(true);
    const { target, job, receipt, output } = await jobFor(project);
    project.timeline.clips.unshift({ ...project.timeline.clips[1]!, clipId: "clip-copy" });
    const copy = videoTarget(project, "shot-2", "clip-copy");
    expect(copy.targetSha256).not.toBe(target.targetSha256);
    expect(() => verifyVideoFiles(project, copy, job, receipt, output)).toThrow("mismatch");
    const next = await applyVideoRetake(project, target, job, receipt, output);
    expect(next.timeline.clips[0]!.localVideoRetake).toBeUndefined();
    expect(next.timeline.clips[2]!.localVideoRetake).toBeDefined();
    project.timeline.clips[0]!.clipId = "clip-b";
    expect(() => videoTarget(project, "shot-2", "clip-b")).toThrow("target");
    project.timeline.clips = project.timeline.clips.filter(clip => clip.clipId !== "clip-b");
    await expect(applyVideoRetake(project, target, job, receipt, output)).rejects.toThrow("target");
  });

  it("rejects stale legacy objects even when identical content occupies the old index", async () => {
    const project = fixture(true);
    for (const clip of project.timeline.clips) delete clip.clipId;
    const target = videoTarget(project, "shot-2", 1);
    const job = await buildVideoJob(project, target, input);
    const changed = { ...project, timeline: { ...project.timeline, clips: [...project.timeline.clips].reverse() } };
    await expect(buildVideoJob(changed, target, input)).rejects.toThrow("target");
    await expect(buildVideoJob(structuredClone(project), target, input)).rejects.toThrow("target");
    expect(job.request.targetSha256).toBe(target.targetSha256);
  });

  it("keeps trim, version, timebase and lock checks after stable identity lookup", async () => {
    const project = fixture();
    const { target, job, receipt, output } = await jobFor(project);
    for (const mutate of [
      (p: Project) => { p.timeline.clips[1]!.inSec = 1; },
      (p: Project) => { p.timeline.timebase!.ticksPerSecond = 1000; },
      (p: Project) => { p.shots[1]!.finalized = true; },
      (p: Project) => { p.timeline.tracks![0]!.locked = true; },
    ]) {
      const changed = structuredClone(project);
      mutate(changed);
      await expect(applyVideoRetake(changed, target, job, receipt, output)).rejects.toThrow();
    }
    expect(project.timeline.clips.every(clip => !clip.localVideoRetake)).toBe(true);
  });
});
