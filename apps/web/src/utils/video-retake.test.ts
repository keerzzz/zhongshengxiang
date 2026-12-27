import { describe, expect, it } from "vitest";
import { compileProjectSequence } from "@zsx/compiler";
import {
  contentSha256OfDataUrl,
  MAX_PROJECT_ARCHIVE_BYTES,
  type VideoRetakeReceipt,
} from "@zsx/spec";
import { buildUmbrellaHandoverProject, createC2LexiconRegistry } from "./episodic-assets.js";
import {
  applyPortableMediaPack,
  buildPortableMediaPack,
  removeProjectMediaAsset,
} from "./media-intake.js";
import {
  buildProjectMediaManifest,
  relinkProjectMediaWithFile,
  replaceProjectMediaWithFile,
} from "./media-manifest.js";
import { parseProjectArchiveDetailed, serializeProjectArchive } from "./platform-bridge.js";
import { alignProjectTimeline } from "./project-timeline.js";
import {
  applyVideoRetake,
  buildVideoJob,
  resolveVideoVersion,
  selectVideoVersion,
  validVideoRange,
  verifyVideoFiles,
  videoTarget,
} from "./video-retake.js";

// File signatures stand in for byte identities here. Real frame/PCM assertions use FFmpeg in e2e-release.
const mp4 = (id: string) =>
  "data:video/mp4;base64," + Buffer.from("0000ftypisom" + id).toString("base64");
const input = {
  source: mp4("base"),
  replacement: mp4("patch"),
  startFrame: 24,
  endFrame: 25,
  authorized: true,
};

async function fixture(project = buildUmbrellaHandoverProject(), index = 1, output = mp4("v1")) {
  const target = videoTarget(project, "shot-2", index);
  const job = await buildVideoJob(project, target, input);
  const receipt: VideoRetakeReceipt = {
    format: "zsx-video-result-v1",
    jobSha256: job.jobSha256,
    baseSha256: job.request.baseSha256,
    replacementSha256: job.request.replacementSha256,
    outputSha256: contentSha256OfDataUrl(output)!,
    startFrame: 24,
    endFrame: 25,
    changedFrames: 1,
    fps: 24,
    ticksPerSecond: 24000,
    frameCount: 96,
    width: 160,
    height: 96,
    audioPcmSha256: null,
  };
  const next = await applyVideoRetake(project, target, job, receipt, output);
  const history = next.timeline.clips[index]!.localVideoRetake!;
  return { project, target, job, receipt, output, next, history };
}

describe("per-placement offline video retakes", () => {
  it.each([24, 25, 30])(
    "uses source-frame boundaries at %i fps, independently of ticks and timeline offset",
    (fps) => {
      const p = buildUmbrellaHandoverProject();
      p.timeline.timebase = { fps, ticksPerSecond: 1000 };
      p.timeline.clips.push({
        shotId: "shot-2",
        startSec: 2.5 / fps,
        durationSec: 2,
        inSec: 0.5,
        speed: 0.75,
      });
      const t = videoTarget(p, "shot-2", 3);
      expect(t.timing).toMatchObject({
        timelineStartFrame: 3,
        timelineStartTicks: Math.round(2500 / fps),
        sourceInFrame: Math.round(0.5 * fps),
        sourceOutFrame: 2 * fps,
      });
      const { sourceInFrame: a, sourceOutFrame: b } = t.timing;
      for (const [lo, hi] of [
        [a, a + 1],
        [b - 1, b],
        [a, b],
      ])
        expect(validVideoRange(t, lo!, hi!)).toBe(true);
      for (const [lo, hi] of [
        [a - 1, b],
        [a, a],
        [a, b + 1],
        [b, a],
        [NaN, b],
        [a + 0.5, b],
      ])
        expect(validVideoRange(t, lo!, hi!)).toBe(false);
      p.timeline.clips[3]!.outSec = 1;
      expect(videoTarget(p, "shot-2", 3).timing.sourceOutFrame).toBe(fps);
      p.timeline.clips = [];
      expect(videoTarget(p, "shot-2", 1).timing.timelineStartFrame).toBe(4 * fps);
    },
  );

  it("preserves explicit archive order, untouched placements, finalized neighbors and D4 isolation", async () => {
    const p = buildUmbrellaHandoverProject();
    p.timeline.clips.reverse();
    p.timeline.clips[0]!.startSec = 19;
    p.timeline.clips[2]!.startSec = 3;
    const snapshot = structuredClone(p);
    const { next, history } = await fixture(p);
    expect(p).toEqual(snapshot);
    const saved = parseProjectArchiveDetailed(serializeProjectArchive(next)).project;
    expect(saved.timeline.clips).toEqual([
      p.timeline.clips[0],
      { ...p.timeline.clips[1], localVideoRetake: history },
      p.timeline.clips[2],
    ]);
    expect(saved.shots).toEqual(p.shots);
    const registry = createC2LexiconRegistry();
    const before = compileProjectSequence(p, registry);
    const after = compileProjectSequence(saved, registry);
    for (const [i, shot] of after.shots.entries()) {
      expect(shot.compileResult.prompt).not.toBe("");
      expect(shot.compileResult).toEqual(before.shots[i]!.compileResult);
    }
    const moved = alignProjectTimeline({
      ...saved,
      shots: [saved.shots[1]!, saved.shots[0]!, saved.shots[2]!],
    });
    expect(moved.timeline.clips[0]!.localVideoRetake).toEqual(history);
    expect(moved.timeline.clips[1]!.localVideoRetake).toBeUndefined();
  });

  it("rejects changed placement, project, timebase, version, input and result bindings", async () => {
    const { project: p, target: t, job, receipt: r, output, next } = await fixture();
    const again = await buildVideoJob(p, t, input);
    expect(() => verifyVideoFiles(p, t, again, r, output)).toThrow("mismatch");
    expect(() => verifyVideoFiles(p, t, job, r, mp4("different"))).toThrow("mismatch");
    for (const patch of [
      { startFrame: 23 },
      { endFrame: 26 },
      { frameCount: 95 },
      { fps: 25 },
      { ticksPerSecond: 1000 },
      { baseSha256: r.replacementSha256 },
      { replacementSha256: r.baseSha256 },
      { outputSha256: r.baseSha256 },
    ]) {
      expect(() => verifyVideoFiles(p, t, job, { ...r, ...patch }, output)).toThrow("mismatch");
    }
    expect(() => verifyVideoFiles(next, t, job, r, output)).toThrow("target");
    expect(() => verifyVideoFiles({ ...p, id: "other" }, t, job, r, output)).toThrow("target");
    p.timeline.timebase!.ticksPerSecond = 1000;
    expect(() => verifyVideoFiles(p, t, job, r, output)).toThrow("target");
    p.timeline.timebase!.ticksPerSecond = 24000;
    p.timeline.clips[1]!.speed = 2;
    expect(() => verifyVideoFiles(p, t, job, r, output)).toThrow("target");
    p.timeline.clips[1]!.speed = 1;
    p.timeline.clips.push({ ...p.timeline.clips[1]! });
    const other = videoTarget(p, "shot-2", 3);
    expect(() => verifyVideoFiles(p, other, job, r, output)).toThrow("mismatch");
    await expect(buildVideoJob(p, t, { ...input, authorized: false })).rejects.toThrow(
      "authorization",
    );
    p.shots[1]!.finalized = true;
    expect(() => verifyVideoFiles(p, t, job, r, output)).toThrow("locked");
    next.timeline.tracks![0]!.locked = true;
    await expect(selectVideoVersion(next, videoTarget(next, "shot-2", 1))).rejects.toThrow(
      "locked",
    );
    p.shots.push(p.shots[1]!);
    expect(() => videoTarget(p, "shot-2", 1)).toThrow("target");
  });

  it("revokes transitive outputs across shots and slots while keeping a valid original available", async () => {
    const v1 = await fixture();
    const { next, history, output } = await fixture(v1.next, 1, mp4("v2"));
    expect(history.versions[1]!.parentId).toBe(history.versions[0]!.id);
    const t = videoTarget(next, "shot-2", 1);
    const undone = await selectVideoVersion(next, t);
    expect(undone.timeline.clips[1]!.localVideoRetake?.activeId).toBeUndefined();
    const restored = await selectVideoVersion(
      undone,
      videoTarget(undone, "shot-2", 1),
      history.activeId,
    );
    expect(restored.timeline.clips[1]!.localVideoRetake).toEqual(history);
    const other = videoTarget(next, "shot-3", 2);
    const source = { ...input, source: output, replacement: mp4("new") };
    const job = await buildVideoJob(next, other, source);
    next.mediaAssets!.push({
      id: "restricted-copy",
      kind: "video",
      slot: "prop",
      uri: input.replacement,
      license_status: "restricted",
    });
    expect(() => resolveVideoVersion(next, history, history.activeId)).toThrow("restricted");
    await expect(buildVideoJob(next, other, source)).rejects.toThrow("restricted");
    expect(() =>
      verifyVideoFiles(
        next,
        other,
        job,
        {
          ...v1.receipt,
          jobSha256: job.jobSha256,
          baseSha256: job.request.baseSha256,
          replacementSha256: job.request.replacementSha256,
        },
        v1.output,
      ),
    ).toThrow("restricted");
    expect(resolveVideoVersion(next, history).uri).toBe(input.source);
    await expect(selectVideoVersion(next, t)).resolves.toBeDefined();
    next.mediaAssets!.pop();
    history.versions[0]!.parentId = history.versions[1]!.id;
    expect(() => resolveVideoVersion(next, history, history.activeId)).toThrow("mismatch");
    history.versions.push(history.versions[0]!);
    expect(() => resolveVideoVersion(next, history, history.activeId)).toThrow("target");
  });

  it("protects inactive media from removal, pack substitution and re-link", async () => {
    const { next, history } = await fixture();
    const p = await selectVideoVersion(next, videoTarget(next, "shot-2", 1));
    for (const asset of p.mediaAssets!) expect(removeProjectMediaAsset(p, asset.id)).toBe(p);
    const modified = structuredClone(p);
    for (const asset of modified.mediaAssets!) asset.uri = mp4("different");
    const { pack } = buildPortableMediaPack(modified, await buildProjectMediaManifest(modified));
    expect(applyPortableMediaPack(p, pack).appliedSlotIds).toHaveLength(0);
    const entry = (await buildProjectMediaManifest(p)).find(
      (e) => e.ownerId === history.sourceAssetId,
    )!;
    expect(
      (
        await replaceProjectMediaWithFile(p, entry, {
          name: "x.mp4",
          mimeType: "video/mp4",
          bytes: Buffer.from("0000ftypisomdifferent"),
        })
      ).ok,
    ).toBe(false);
    expect(
      (
        await replaceProjectMediaWithFile(p, entry, {
          name: "x.mp4",
          mimeType: "video/mp4",
          bytes: Buffer.from("0000ftypisombase"),
        })
      ).ok,
    ).toBe(true);
    expect(() => resolveVideoVersion(modified, history, history.activeId)).toThrow("mismatch");
  });

  it.each(["damaged", "missing"])(
    "restores only historical bytes for %s video through every entry point",
    async (mode) => {
      const v1 = await fixture();
      const { next, history, output } = await fixture(v1.next, 1, mp4("v2"));
      const manifest = await buildProjectMediaManifest(next);
      const { pack } = buildPortableMediaPack(next, manifest);
      const candidate = (uri: string) => ({
        name: "copy.mp4",
        mimeType: "video/mp4",
        bytes: Buffer.from(uri.split(",")[1]!, "base64"),
      });
      for (const asset of next.mediaAssets!) {
        const p = structuredClone(next);
        const item = p.mediaAssets!.find((a) => a.id === asset.id)!;
        item.uri = mode === "damaged" ? mp4("corrupted") : "file:///offline/original.mp4";
        delete item.sha256;
        item.license_status = "restricted";
        p.mediaManifest = await buildProjectMediaManifest(p);
        const entry = p.mediaManifest.find((e) => e.ownerId === asset.id)!;
        if (mode === "damaged") expect(entry.sha256).not.toBe(asset.sha256);
        const original = pack.entries.find((e) => e.slotId === entry.id)!;
        const wrong = mp4("corrupted");
        const other = videoTarget(p, "shot-3", 2);
        for (const source of [output, asset.uri, ...(mode === "damaged" ? [wrong] : [])]) {
          await expect(
            buildVideoJob(p, other, { ...input, source, replacement: mp4("new") }),
          ).rejects.toThrow("restricted");
        }
        for (const update of [relinkProjectMediaWithFile, replaceProjectMediaWithFile]) {
          expect((await update(p, entry, candidate(wrong))).ok).toBe(false);
          const repaired = await update(p, entry, candidate(asset.uri));
          expect(repaired.ok).toBe(true);
          if (!repaired.ok) throw new Error(repaired.reason);
          expect(repaired.entry.licenseStatus).toBe("restricted");
          const repairedAsset = repaired.project.mediaAssets!.find((a) => a.id === asset.id)!;
          expect(repairedAsset).toMatchObject({
            uri: asset.uri,
            sha256: asset.sha256,
            license_status: "restricted",
          });
          expect(() => resolveVideoVersion(repaired.project, history, history.activeId)).toThrow(
            "restricted",
          );
          repairedAsset.license_status = "unknown";
          expect(resolveVideoVersion(repaired.project, history, history.activeId).uri).toBe(output);
        }
        const bad = { ...original, dataUrl: wrong, sha256: contentSha256OfDataUrl(wrong) };
        expect(applyPortableMediaPack(p, { ...pack, entries: [bad] }).skippedSlotIds).toEqual([
          entry.id,
        ]);
        const restored = applyPortableMediaPack(p, { ...pack, entries: [original] });
        expect(restored.appliedSlotIds).toEqual([entry.id]);
        expect(restored.project.mediaManifest!.find((e) => e.id === entry.id)).toMatchObject({
          sha256: asset.sha256,
          licenseStatus: "restricted",
          relinkStatus: "relinked",
        });
        const restoredAsset = restored.project.mediaAssets!.find((a) => a.id === asset.id)!;
        expect(restoredAsset.license_status).toBe("restricted");
        restoredAsset.license_status = "unknown";
        expect(resolveVideoVersion(restored.project, history, history.activeId).uri).toBe(output);
        expect(item.uri).not.toBe(asset.uri);
      }
    },
  );

  it("rejects conflicting historical digests for a shared ID, while restrictions follow both", async () => {
    const { next, history } = await fixture();
    const copy = structuredClone(history);
    const id = copy.versions[0]!.replacementAssetId;
    const other = mp4("other");
    copy.versions[0]!.receipt.replacementSha256 = contentSha256OfDataUrl(other)!;
    next.timeline.clips[0]!.localVideoRetake = copy;
    const entry = (await buildProjectMediaManifest(next)).find((e) => e.ownerId === id)!;
    const { pack } = buildPortableMediaPack(next, [entry]);
    expect(applyPortableMediaPack(next, pack).skippedSlotIds).toEqual([entry.id]);
    expect(() => resolveVideoVersion(next, history, history.activeId)).toThrow("mismatch");
    next.mediaAssets!.find((a) => a.id === id)!.license_status = "restricted";
    for (const source of [input.replacement, other]) {
      const file = {
        name: "copy.mp4",
        mimeType: "video/mp4",
        bytes: Buffer.from(source.split(",")[1]!, "base64"),
      };
      for (const update of [relinkProjectMediaWithFile, replaceProjectMediaWithFile])
        expect((await update(next, entry, file)).ok).toBe(false);
      await expect(
        buildVideoJob(next, videoTarget(next, "shot-3", 2), {
          ...input,
          source,
          replacement: mp4("new"),
        }),
      ).rejects.toThrow("restricted");
    }
  });

  it("includes the manifest and future fields in the archive limit for undo and backfill", async () => {
    const { project, target, job, receipt, output, next } = await fixture();
    const preserved = {
      __raw: {
        future: "x".repeat(
          MAX_PROJECT_ARCHIVE_BYTES - Buffer.byteLength(serializeProjectArchive(next)),
        ),
      },
    };
    await expect(
      applyVideoRetake(project, target, job, receipt, output, preserved),
    ).rejects.toMatchObject({ code: "too_large" });
    await expect(
      selectVideoVersion(next, videoTarget(next, "shot-2", 1), undefined, preserved),
    ).rejects.toMatchObject({ code: "too_large" });
    expect(project.timeline.clips[1]!.localVideoRetake).toBeUndefined();
  }, 30000);
});
