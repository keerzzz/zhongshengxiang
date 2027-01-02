// Run against a built workbench on localhost. No source media or external services needed.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium, expect } from "@playwright/test";
import { buildT17UmbrellaProject } from "../../../scripts/c-phase-c-fixtures.mjs";

const out = resolve(process.argv[2] ?? "dist/video-" + Date.now());
mkdirSync(out);
const digest = (data) => createHash("sha256").update(data).digest("hex");
const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const width = 160,
  height = 96,
  area = width * height,
  stride = (area * 3) / 2;
const ff = (args, input) =>
  execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-n", ...args], {
    input,
    maxBuffer: 16 * 1024 * 1024,
  });

// Encode frame numbers in the top row. The lower half distinguishes the two sources.
function makeVideo(path, fps, patch, audio) {
  const frames = Buffer.alloc(stride * 4 * fps, 128);
  for (let i = 0; i < 4 * fps; i++) {
    const y = frames.subarray(i * stride, i * stride + area);
    y.fill(patch ? 200 : 48);
    for (let bit = 0; bit < 8; bit++) {
      for (let row = 0; row < 12; row++)
        y.fill((i >> bit) & 1 ? 230 : 18, row * width + 16 * bit, row * width + 16 * bit + 16);
    }
    for (let row = 30; row < 62; row++) y.fill(128, row * width + i, row * width + i + 32);
  }
  ff(
    [
      "-f",
      "rawvideo",
      "-pix_fmt",
      "yuv420p",
      "-s",
      "160x96",
      "-r",
      String(fps),
      "-i",
      "pipe:0",
      ...(audio
        ? [
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=" + (patch ? 970 : 580) + ":sample_rate=48000:duration=4",
            "-c:a",
            "aac",
          ]
        : []),
      "-c:v",
      "libx264",
      "-g",
      String(fps),
      "-sc_threshold",
      "0",
      "-bf",
      "2",
      path,
    ],
    frames,
  );
}

// Independent verifier. Read raw YUV and PCM, not the tool's receipt or framehash output.
function inspect(path, fps) {
  const probe = (...args) =>
    JSON.parse(execFileSync("ffprobe", ["-v", "error", "-of", "json", ...args, path]));
  const {
    streams: [v, a],
  } = probe("-show_streams");
  assert.equal(v.avg_frame_rate, fps + "/1");
  assert.equal(v.duration, "4.000000");
  const { frames } = probe(
    "-select_streams",
    "v:0",
    "-show_frames",
    "-show_entries",
    "frame=pts,key_frame",
  );
  const [num, den] = v.time_base.split("/").map(Number);
  const raw = ff([
    "-i",
    path,
    "-map",
    "0:v:0",
    "-vsync",
    "0",
    "-f",
    "rawvideo",
    "-pix_fmt",
    "yuv420p",
    "pipe:1",
  ]);
  assert.equal(raw.length, stride * 4 * fps);
  assert.equal(frames.length, 4 * fps);
  const pixels = frames.map((f, i) => {
    assert.equal(f.pts * num * fps, i * den);
    const bytes = raw.subarray(i * stride, (i + 1) * stride);
    let number = 0;
    for (let b = 0; b < 8; b++) if (bytes[6 * width + 16 * b + 8] > 128) number |= 1 << b;
    return { hash: digest(bytes), number };
  });
  const pcm = a && ff(["-i", path, "-map", "0:a:0", "-f", "s16le", "-c:a", "pcm_s16le", "pipe:1"]);
  const details = {
    sha256: digest(readFileSync(path)),
    fps,
    clock: v.time_base,
    duration: v.duration_ts,
    pts: frames.map((f) => f.pts),
    keyframes: frames.flatMap((f, i) => (f.key_frame ? [i] : [])),
    pixels,
    audio: a
      ? {
          pcm: digest(pcm),
          samples: pcm.length / 2 / a.channels,
          rate: a.sample_rate,
          channels: a.channels,
          start: a.start_pts,
          clock: a.time_base,
          duration: a.duration_ts,
        }
      : null,
  };
  writeFileSync(path + ".json", JSON.stringify(details, null, 2));
  return details;
}

// Exercise the downloaded tool's file boundary and independent decoder errors in the same folder.
function checkTool(dir, base, donor) {
  const path = (name) => join(dir, name);
  const original = json(path("v1-job.json"));
  const fps = original.fps,
    count = base.pixels.length;
  const python = execFileSync("python3", ["-I", "-c", "import sys; print(sys.executable)"], {
    encoding: "utf8",
  }).trim();
  for (const [name, startFrame, endFrame] of [
    ["first", 0, 1],
    ["last", count - 1, count],
    ["all", 0, count],
  ]) {
    const job = { ...original, sourceInFrame: 0, sourceOutFrame: count, startFrame, endFrame };
    writeFileSync(path(name + ".json"), JSON.stringify(job));
    execFileSync(
      python,
      ["-I", "zsx-retake.py", name + ".json", name + ".mp4", name + "-receipt.json"],
      { cwd: dir },
    );
    const result = inspect(path(name + ".mp4"), fps);
    assert.deepEqual(result.pixels, [
      ...base.pixels.slice(0, startFrame),
      ...donor.pixels.slice(0, endFrame - startFrame),
      ...base.pixels.slice(endFrame),
    ]);
    for (const key of ["pts", "duration", "clock", "audio"])
      assert.deepEqual(result[key], base[key]);
  }
  const failures = [];
  const reject = (
    name,
    changes,
    expected,
    args = ["bad.json", "bad.mp4", "bad-receipt.json"],
    env = process.env,
  ) => {
    writeFileSync(path("bad.json"), JSON.stringify({ ...original, ...changes }));
    const result = spawnSync(python, ["-I", "zsx-retake.py", ...args], {
      cwd: dir,
      env,
      encoding: "utf8",
    });
    assert.equal(result.status, 1, name);
    assert.match(result.stderr, expected);
    assert.equal(existsSync(path("bad.mp4")), false);
    assert.equal(existsSync(path("bad-receipt.json")), false);
    failures.push(name);
  };
  reject("missing tools", {}, /Install ffprobe/, undefined, { ...process.env, PATH: dir });
  reject("wrong fps", { fps: 25 }, /project fps/);
  reject("empty range", { endFrame: original.startFrame }, /range/);
  reject("past source", { sourceOutFrame: count + 1 }, /Check trim/);
  reject("wrong patch offset", { replacementStartFrame: 1 }, /range/);
  reject("no authorization", { processingAuthorizationConfirmed: false }, /authorized job/);
  reject("wrong digest", { replacementSha256: original.baseSha256 }, /digest/);
  reject("external reference", { base: "https://example.invalid/file.mp4" }, /Embedded MP4/);
  const corrupt = Buffer.from("0000ftypisom00000");
  reject(
    "damaged mp4",
    { base: "data:video/mp4;base64," + corrupt.toString("base64"), baseSha256: digest(corrupt) },
    /integrity/,
  );
  const encoded = (file) => ({
    replacement: "data:video/mp4;base64," + file.toString("base64"),
    replacementSha256: digest(file),
  });
  ff(["-i", path("patch.mp4"), "-frames:v", "1", "-an", "-c:v", "libx264", path("one.mp4")]);
  reject(
    "short patch",
    { ...encoded(readFileSync(path("one.mp4"))), endFrame: original.startFrame + 2 },
    /patch length/,
  );
  ff(["-i", path("patch.mp4"), "-c:v", "mpeg4", "-an", path("mpeg4.mp4")]);
  reject("unsupported codec", encoded(readFileSync(path("mpeg4.mp4"))), /H.264/);
  reject(
    "no change",
    { ...encoded(readFileSync(path("source.mp4"))), sourceInFrame: 0, startFrame: 0, endFrame: 1 },
    /Identical/,
  );
  reject("other folder", {}, /plain filenames/, [
    "../24/v1-job.json",
    "bad.mp4",
    "bad-receipt.json",
  ]);
  reject("output path", {}, /plain filenames/, ["bad.json", "../bad.mp4", "bad-receipt.json"]);
  reject("overwrite source", {}, /already exists/, ["bad.json", "source.mp4", "bad-receipt.json"]);
  reject("overwrite job", {}, /already exists/, ["bad.json", "bad.mp4", "v1-job.json"]);
  if (process.platform !== "win32") {
    symlinkSync("v1-job.json", path("link.json"));
    reject("symlink input", {}, /Invalid file/, ["link.json", "bad.mp4", "bad-receipt.json"]);
    symlinkSync("source.mp4", path("link.mp4"));
    reject("symlink output", {}, /Invalid file/, ["bad.json", "link.mp4", "bad-receipt.json"]);
  }
  assert.equal(digest(readFileSync(path("source.mp4"))), base.sha256);
  assert.equal(digest(readFileSync(path("patch.mp4"))), donor.sha256);
  assert.deepEqual(json(path("v1-job.json")), original);
  console.log("First, last and whole video passed. Rejected:", failures);
}

async function sample(player, fps, frame, number, isPatch) {
  await player.scrollIntoViewIfNeeded();
  const rendered = await player.evaluate(
    (video, [fps, n]) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("No presented frame " + n)), 5000);
        const verify = (_, meta) => {
          if (Math.abs(meta.mediaTime * fps - n) > 0.001) {
            video.requestVideoFrameCallback(verify);
            return;
          }
          const canvas = document.createElement("canvas");
          canvas.width = 160;
          canvas.height = 96;
          const ctx = canvas.getContext("2d", { willReadFrequently: true });
          ctx.drawImage(video, 0, 0);
          let number = 0;
          for (let b = 0; b < 8; b++)
            if (ctx.getImageData(16 * b + 8, 6, 1, 1).data[0] > 128) number |= 1 << b;
          clearTimeout(timer);
          resolve({ number, patch: ctx.getImageData(5, 85, 1, 1).data[0] > 128 });
        };
        video.pause();
        video.requestVideoFrameCallback(verify);
        video.currentTime = (n + 0.25) / fps;
      }),
    [fps, frame],
  );
  assert.deepEqual(rendered, { number, patch: isPatch });
}

const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
});
try {
  for (const fps of [24, 25, 30]) {
    const dir = join(out, String(fps));
    mkdirSync(dir);
    const path = (name) => join(dir, name);
    const source = path("source.mp4"),
      patch = path("patch.mp4");
    makeVideo(source, fps, false, fps !== 25);
    makeVideo(patch, fps, true, true);
    const base = inspect(source, fps),
      donor = inspect(patch, fps);
    for (const clip of [base, donor]) clip.pixels.forEach((p, i) => assert.equal(p.number, i));
    assert.ok(base.keyframes.includes(fps));
    const project = buildT17UmbrellaProject();
    project.id += "-video-" + fps;
    project.timeline.timebase = { fps, ticksPerSecond: 1000 };
    project.timeline.clips[1].clipId = "clip-unmodified";
    project.timeline.clips.push({
      shotId: "shot-2",
      clipId: "clip-retake",
      startSec: 12 + 2.5 / fps,
      durationSec: 4,
      speed: 0.75,
      inSec: 0.5,
      outSec: 3.5,
      clipTrackIndex: 0,
      actionTrackIndex: 1,
      cameraTrackIndex: 2,
      audioTrackIndex: 3,
      subtitleTrackIndex: 4,
      volume: 0.55,
      colorGrade: "cool",
      transitionIn: "wipe",
    });
    const errors = [];
    async function newWorkbench() {
      const opened = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
      opened.on("pageerror", (error) => errors.push(error.message));
      await opened.route("**/*", (route) => {
        const url = new URL(route.request().url());
        if (url.protocol.startsWith("http") && url.origin !== "http://127.0.0.1:4187") {
          errors.push(url.origin);
          return route.abort();
        }
        return route.continue();
      });
      await opened.goto("http://127.0.0.1:4187/", { waitUntil: "networkidle" });
      return opened;
    }
    let page = await newWorkbench();
    const el = (id) => page.getByTestId(id);
    const ui = (id) => el("video-retake-" + id);
    const download = async (button, name) => {
      const [file] = await Promise.all([
        page.waitForEvent("download", { timeout: 12000 }),
        button.click(),
      ]);
      await file.saveAs(path(name));
      assert.equal(await file.failure(), null);
    };
    const open = async (data) => {
      await el("topbar-import-project-input").setInputFiles({
        name: "video.zsx.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(data)),
      });
      await expect(el("studio-view")).toBeVisible();
      await el("shot-node-shot-2").first().click();
      await ui("clip").selectOption("id:clip-retake");
    };
    try {
      await open(project);
      await download(ui("tool"), "zsx-retake.py");
      assert.deepEqual(
        readFileSync(path("zsx-retake.py")),
        readFileSync(new URL("../src/tools/zsx-retake.py", import.meta.url)),
      );
      await ui("source").setInputFiles(source);
      let expected = base.pixels;
      let version = 0;
      for (const [start, end] of [
        [fps, fps + 1],
        [fps + 3, 2 * fps + 2],
      ]) {
        version++;
        const stem = "v" + version;
        const movie = stem + ".mp4",
          receipt = stem + ".json";
        await ui("replacement").setInputFiles(patch);
        await ui("start").fill(String(start));
        await ui("end").fill(String(end));
        await ui("authorize").check();
        await download(ui("export"), stem + "-job.json");
        const job = json(path(stem + "-job.json"));
        assert.equal(job.sourceInFrame, Math.round(fps * 0.5));
        assert.equal(job.sourceOutFrame, Math.round(fps * 3.5));
        assert.equal(job.replacementStartFrame, 0);
        execFileSync("python3", ["-I", "zsx-retake.py", stem + "-job.json", movie, receipt], {
          cwd: dir,
        });
        const result = inspect(path(movie), fps);
        if (version === 2) assert.ok(!json(path("v1.mp4.json")).keyframes.includes(start));
        for (const key of ["pts", "duration", "clock", "audio"])
          assert.deepEqual(result[key], base[key]);
        const change = result.pixels.flatMap((v, i) => (v.hash === expected[i].hash ? [] : [i]));
        assert.deepEqual(
          change,
          Array.from({ length: end - start }, (_, i) => start + i),
        );
        expected = [
          ...expected.slice(0, start),
          ...donor.pixels.slice(0, end - start),
          ...expected.slice(end),
        ];
        assert.deepEqual(result.pixels, expected);
        assert.equal(digest(readFileSync(source)), base.sha256);
        assert.equal(digest(readFileSync(patch)), donor.sha256);
        const files = [path(movie), path(receipt)];
        await ui("result").setInputFiles([source, path(receipt)]);
        await expect(ui("error")).toBeVisible();
        await expect(ui("save")).toBeDisabled();
        await ui("result").setInputFiles(files);
        await expect(ui("preview")).toBeVisible();
        const players = ui("panel").locator("video");
        await expect(players).toHaveCount(2);
        await sample(players.last(), fps, start - 1, start - 1, false);
        await sample(players.last(), fps, start, 0, true);
        await sample(players.last(), fps, end, end, false);
        await ui("save").click();
        await expect(ui("active")).toContainText("V" + version);
        console.log(
          JSON.stringify({
            fps,
            version,
            start,
            end,
            changed: change.length,
            unchanged: expected.length - change.length,
            audio: result.audio,
            sha256: result.sha256,
          }),
        );
      }
      await el("studio-save-project-btn").click();
      await expect(el("studio-save-toast")).toBeVisible();
      await page.reload({ waitUntil: "networkidle" });
      await el("shot-node-shot-2").first().click();
      await ui("clip").selectOption("id:clip-retake");
      await expect(ui("active")).toContainText("V2");
      await ui("history").selectOption({ index: 1 });
      await sample(ui("panel").locator("video").last(), fps, fps + 3, fps + 3, false);
      await ui("select").click();
      await expect(ui("active")).toContainText("V1");
      await ui("undo").click();
      await expect(ui("active")).toContainText("原片");
      await ui("history").selectOption({ index: 2 });
      await ui("select").click();
      await expect(ui("active")).toContainText("V2");
      await el("view-tab-export").click();
      await download(el("export-download-archive"), "saved.zsx.json");
      const saved = json(path("saved.zsx.json"));
      assert.deepEqual(saved.shots[0], project.shots[0]);
      assert.deepEqual(saved.timeline.clips.slice(0, 3), project.timeline.clips.slice(0, 3));
      const { localVideoRetake: history, ...rest } = saved.timeline.clips[3];
      assert.deepEqual(rest, project.timeline.clips[3]);
      assert.deepEqual(saved.timeline.tracks, project.timeline.tracks);
      assert.equal(history.activeId, history.versions[1].id);
      assert.equal(history.versions[1].parentId, history.versions[0].id);
      for (const [id, file] of [
        [history.sourceAssetId, source],
        [history.versions[0].replacementAssetId, patch],
        ...history.versions.map((v, i) => [v.outputAssetId, path("v" + (i + 1) + ".mp4")]),
      ]) {
        const asset = saved.mediaAssets.find((a) => a.id === id);
        assert.deepEqual(Buffer.from(asset.uri.split(",")[1], "base64"), readFileSync(file));
        assert.equal(asset.sha256, digest(readFileSync(file)));
      }
      if (fps === 24) checkTool(dir, base, donor);
      if (fps === 30) {
        await download(el("export-download-media-pack"), "original-pack.json");
        const damaged = structuredClone(saved);
        damaged.id += "-damaged";
        const patchId = history.versions[0].replacementAssetId;
        const asset = damaged.mediaAssets.find((a) => a.id === patchId);
        const damagedBytes = readFileSync(patch);
        damagedBytes[100] ^= 1;
        asset.uri = "data:video/mp4;base64," + damagedBytes.toString("base64");
        await open(damaged);
        await expect(ui("unavailable")).toBeVisible();
        await ui("repair").setInputFiles(source);
        await expect(ui("error")).toContainText("历史摘要");
        await ui("repair").setInputFiles(patch);
        await expect(ui("unavailable")).toHaveCount(0);
        await sample(ui("panel").locator("video").last(), fps, fps + 4, 1, true);
        await ui("undo").click();
        await expect(ui("active")).toContainText("原片");
        await ui("history").selectOption({ index: 2 });
        await ui("select").click();
        await expect(ui("active")).toContainText("V2");
        damaged.id += "-missing";
        asset.uri = "file:///offline/patch.mp4";
        delete asset.sha256;
        await open(damaged);
        await expect(ui("unavailable")).toBeVisible();
        await el("view-tab-export").click();
        await el("export-import-media-pack-input").setInputFiles(path("original-pack.json"));
        await expect(el("export-media-pack-notice")).toContainText("其他工程");
        // Restore on a fresh client with the original project ID and no local revision conflict.
        await page.close();
        page = await newWorkbench();
        damaged.id = saved.id;
        await open(damaged);
        await expect(ui("unavailable")).toBeVisible();
        await el("view-tab-export").click();
        await el("export-import-media-pack-input").setInputFiles(path("original-pack.json"));
        await expect(el("export-media-pack-notice")).toContainText("跳过 0 项");
        await el("view-tab-studio").click();
        await el("shot-node-shot-2").first().click();
        await ui("clip").selectOption("id:clip-retake");
        await expect(ui("active")).toContainText("V2");
        await expect(ui("unavailable")).toHaveCount(0);
        await sample(ui("panel").locator("video").last(), fps, fps + 4, 1, true);
        await el("view-tab-library").click();
        await el("l0-tab-PROJECT").click();
        await el("project-media-license-" + patchId).click();
        await page.getByRole("option", { name: "restricted", exact: true }).click();
        await expect(el("project-media-license-" + patchId)).toContainText("restricted");
        await el("view-tab-studio").click();
        await el("shot-node-shot-2").first().click();
        await ui("clip").selectOption("id:clip-retake");
        await expect(ui("unavailable")).toBeVisible();
        await expect(ui("panel").locator("video")).toHaveCount(1);
        await ui("undo").click();
        await expect(ui("active")).toContainText("原片");
        console.log(
          "Damaged patch rejected, restored from exact file and pack, revoked and undone",
        );
      }
      if (fps === 25) {
        const reordered = structuredClone(saved);
        reordered.id += "-out-of-order";
        const clips = reordered.timeline.clips;
        reordered.timeline.clips = [clips[2], clips[3], clips[0]];
        await open(reordered);
        await expect(ui("active")).toContainText("V2");
        await ui("undo").click();
        await expect(ui("active")).toContainText("原片");
        await el("studio-save-project-btn").click();
        await expect(el("studio-save-toast")).toBeVisible();
        await page.reload({ waitUntil: "networkidle" });
        await el("shot-node-shot-2").first().click();
        await expect(ui("active")).toContainText("原片");
        await el("view-tab-export").click();
        await download(el("export-download-archive"), "reordered.zsx.json");
        const written = json(path("reordered.zsx.json"));
        const expectedTimeline = structuredClone(reordered.timeline);
        delete expectedTimeline.clips[1].localVideoRetake.activeId;
        assert.deepEqual(written.timeline, expectedTimeline);
        assert.deepEqual(written.shots, reordered.shots);
        reordered.id += "-final";
        reordered.shots[1].finalized = true;
        await open(reordered);
        await expect(ui("locked")).toBeVisible();
        await ui("history").selectOption({ index: 1 });
        const players = ui("panel").locator("video");
        await expect(players.first()).toHaveAttribute("aria-label", "定版");
        await sample(players.first(), fps, fps + 4, 1, true);
        await sample(players.last(), fps, fps + 4, fps + 4, false);
        await expect(ui("select")).toBeDisabled();
        await expect(ui("undo")).toBeDisabled();
        await expect(ui("export")).toHaveCount(0);
        console.log("Explicit order, finalized neighbor and read-only final playback passed");
      }
      assert.deepEqual(errors, []);
      console.log("Playback, undo, IndexedDB and archive passed", fps);
    } catch (error) {
      await page.screenshot({ path: path("failure.png") });
      console.error(await ui("panel").allTextContents(), errors);
      throw error;
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
