import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { ProjectSchema } from "@zsx/spec";
import { buildT17UmbrellaProject } from "../../../scripts/c-phase-c-fixtures.mjs";

function attachErrorCollector(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(String(err)));
  return errors;
}

async function importProject(page: Page, project = buildT17UmbrellaProject()): Promise<void> {
  await page.getByTestId("topbar-import-project-input").setInputFiles({
    name: "t17-umbrella.zsx.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(project, null, 2), "utf8"),
  });
  await expect(page.getByTestId("studio-view")).toBeVisible();
}

async function downloadJson(page: Page, kind: "archive" | "manifest") {
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.getByTestId("export-download-" + kind).click(),
  ]);
  expect(await file.failure()).toBeNull();
  expect(file.suggestedFilename()).toMatch(kind === "archive" ? /\.zsx\.json$/ : /\.zsx-manifest\.json$/);
  return JSON.parse(readFileSync(await file.path(), "utf8"));
}

test.describe("Phase C production build E2E (C1/T16, C2/T17, C3/T18)", () => {
  test("C3/T18: the first transition edit on an implicit timeline survives a reload", async ({ page }) => {
    const errors = attachErrorCollector(page);
    const project = ProjectSchema.parse(buildT17UmbrellaProject());
    delete project.shots[0]!.finalized;
    const boundary = 4 + 2.5 / 30;
    project.shots[0]!.durationSec = boundary;
    project.timeline = { timebase: { fps: 30, ticksPerSecond: 1000 }, clips: [] };
    await page.goto("/");
    await importProject(page, project);
    await page.getByTestId("view-tab-export").click();
    await page.getByTestId("export-shot-jump-studio-shot-2").click();
    await expect(page.getByTestId("studio-inspector")).toContainText("镜 2");
    const transition = page.getByTestId("studio-transition-select");
    await transition.click();
    await page.getByRole("option", { name: /Dissolve/ }).click();
    await expect(transition).toContainText("Dissolve");
    await page.getByTestId("studio-save-project-btn").click();
    await expect(page.getByTestId("studio-save-toast")).toBeVisible();
    await page.reload();
    await expect(page.getByTestId("studio-view")).toBeVisible();
    await page.getByTestId("view-tab-export").click();
    const archive = await downloadJson(page, "archive");
    expect(archive.timeline.timebase).toEqual(project.timeline.timebase);
    expect(archive.timeline.clips).toEqual([
      { shotId: "shot-1", startSec: 0, durationSec: boundary, trackIndex: 0 },
      { shotId: "shot-2", startSec: boundary, durationSec: 4, trackIndex: 0, transitionIn: "dissolve" },
      { shotId: "shot-3", startSec: boundary + 4, durationSec: 4, trackIndex: 0 },
    ]);
    const manifest = await downloadJson(page, "manifest");
    expect(manifest.shots[1].params).toMatchObject({
      transition_in: "dissolve", timeline_start_frame: 122, timeline_start_ticks: 4083,
    });
    expect(errors).toEqual([]);
  });

  test("C3/T18: saving and editing the displayed clip preserves a later placement of the same shot", async ({ page }) => {
    const errors = attachErrorCollector(page);
    const project = ProjectSchema.parse(buildT17UmbrellaProject());
    delete project.shots[0]!.finalized;
    const clips = project.timeline.clips;
    clips.push({ shotId: "shot-1", startSec: 12, durationSec: 2, cameraTrackIndex: 18, transitionIn: "wipe" });
    await page.goto("/");
    await importProject(page, project);
    await page.getByTestId("studio-save-project-btn").click();
    await expect(page.getByTestId("studio-save-toast")).toBeVisible();
    await page.reload();
    await page.getByTestId("view-tab-export").click();
    const saved = await downloadJson(page, "archive");
    const firstId = saved.timeline.clips[0].clipId;
    const lastId = saved.timeline.clips[3].clipId;
    expect(firstId).toBeTruthy();
    expect(lastId).toBeTruthy();
    expect(lastId).not.toBe(firstId);
    const identified = [{ ...clips[0], clipId: firstId }, clips[1], clips[2], { ...clips[3], clipId: lastId }];
    expect(saved.timeline.clips).toEqual(identified);
    await page.getByTestId("view-tab-studio").click();
    await page.getByTestId("shot-node-shot-1").first().click();
    await expect(page.getByTestId("video-start-sec-input")).toHaveValue("0");
    await page.getByTestId("video-speed-input").fill("0.5");
    await page.getByTestId("video-save-timing-btn").click();
    await page.getByTestId("studio-transition-select").click();
    await page.getByRole("option", { name: /Dissolve/ }).click();
    await expect(page.getByTestId("studio-transition-select")).toContainText("Dissolve");
    await page.getByTestId("timeline-expand-toggle").click();
    await page.getByTestId("resize-inc-shot-1").click();
    await page.getByTestId("view-tab-export").click();
    const edited = await downloadJson(page, "archive");
    expect(edited.timeline.clips).toEqual([
      { ...identified[0], speed: 0.5, transitionIn: "dissolve", durationSec: 5 }, ...identified.slice(1),
    ]);
    await expect(page.getByTestId("export-download-manifest")).toBeDisabled();
    await page.getByTestId("export-clip-select").selectOption({ index: 4 });
    const manifest = await downloadJson(page, "manifest");
    expect(manifest.shots).toHaveLength(1);
    expect(manifest.shots[0]).toMatchObject({
      clipId: lastId,
      shotId: "shot-1", startSec: 12, durationSec: 2,
      params: { camera_track_index: 18, transition_in: "wipe", timeline_start_frame: 288 },
    });
    expect(errors).toEqual([]);
  });

  for (const [fps, ticksPerSecond] of [[24, 1000], [25, undefined], [30, 30000]] as const) {
    test(`C3/T18: reorder, save, reopen and download all five tracks at ${fps} fps`, async ({ page }) => {
      const errors = attachErrorCollector(page);
      const project = ProjectSchema.parse(buildT17UmbrellaProject());
      delete project.shots[0]!.finalized;
      const half = 2.5 / fps;
      project.timeline.fps = fps;
      if (ticksPerSecond === undefined) delete project.timeline.timebase;
      else project.timeline.timebase = { fps, ticksPerSecond };
      project.timeline.clips.forEach((clip, i) => {
        const base = (i + 1) * 10;
        Object.assign(clip, {
          startSec: 5 * i + half, durationSec: i === 1 ? 4 + half : 4,
          inSec: half, speed: 0.75, transitionIn: "dissolve", transitionOut: "fade",
          trackIndex: i, clipTrackIndex: base, actionTrackIndex: base + 1,
          cameraTrackIndex: base + 2, audioTrackIndex: base + 3, subtitleTrackIndex: base + 4,
        });
        if (i === 1) delete clip.outSec;
      });
      await page.goto("/");
      await importProject(page, project);
      await page.getByTestId("view-tab-export").click();
      await page.getByTestId("export-shot-jump-studio-shot-2").click();
      await expect(page.getByTestId("studio-inspector")).toContainText("镜 2");
      if (fps === 25) await page.getByTestId("video-speed-input").fill("0.5");
      await page.getByTestId("video-save-timing-btn").click();
      await expect(page.getByTestId("video-reverse-notice")).toContainText(/已保存|Saved/);
      expect.soft(await page.getByTestId("video-timing-summary").innerText()).toContain("clip 20/action 21/camera 22/audio 23/subtitle 24");
      await page.getByTestId("timeline-expand-toggle").click();
      await page.getByTestId("reorder-left-shot-2").click();
      await expect(page.getByTestId("reorder-left-shot-2")).toBeDisabled();
      await page.getByTestId("studio-save-project-btn").click();
      await expect(page.getByTestId("studio-save-toast")).toBeVisible();
      await page.reload();
      await expect(page.getByTestId("studio-view")).toBeVisible();
      await page.getByTestId("view-tab-export").click();
      const archive = await downloadJson(page, "archive");
      const [first, second, third] = project.timeline.clips;
      const expected = [
        { ...second!, startSec: 0, speed: fps === 25 ? 0.5 : 0.75 }, { ...first!, startSec: 4 + half },
        { ...third!, startSec: 4 + half + 4 },
      ];
      expect.soft(archive.timeline.timebase).toEqual(project.timeline.timebase);
      expect.soft(archive.timeline.clips).toEqual(expected);
      await importProject(page, archive);
      await expect(page.getByTestId("studio-save-conflict-warning")).toBeVisible();
      await page.getByTestId("studio-save-conflict-save-copy-btn").click();
      await expect(page.getByTestId("studio-save-conflict-warning")).toHaveCount(0);
      await page.getByTestId("view-tab-export").click();
      const manifest = await downloadJson(page, "manifest");
      expect(manifest.canExport).toBe(true);
      expect(manifest.shots).toHaveLength(3);
      const ticks = ticksPerSecond ?? fps * 1000;
      for (const [index, clip] of expected.entries()) {
        const { shotId, startSec, durationSec, inSec, speed } = clip;
        const endSec = startSec + durationSec;
        const outSec = clip.outSec ?? inSec! + durationSec * speed!;
        const shot = manifest.shots[index];
        expect.soft(shot).toMatchObject({
          shotId, startSec, endSec, durationSec,
          params: {
            timebase: { fps, ticksPerSecond: ticks },
            timeline_start_sec: startSec, timeline_end_sec: endSec,
            timeline_start_frame: Math.round(startSec * fps), timeline_end_frame: Math.round(endSec * fps),
            timeline_start_ticks: Math.round(startSec * ticks), timeline_end_ticks: Math.round(endSec * ticks),
            source_in_sec: inSec, source_out_sec: outSec, source_out_frame: Math.round(outSec * fps),
            speed, transition_out: "fade", clip_track_index: clip.clipTrackIndex,
            action_track_index: clip.actionTrackIndex, camera_track_index: clip.cameraTrackIndex,
            audio_track_index: clip.audioTrackIndex, subtitle_track_index: clip.subtitleTrackIndex,
          },
        });
        for (const text of [shot.prompt, shot.negative ?? ""]) {
          expect(text).not.toMatch(/rain_cool|0\.75|dissolve|fade|track_index|timebase|timeline_|source_out/);
        }
      }
      expect(manifest.totalDurationSec).toBe(expected[2]!.startSec + 4);
      expect(errors).toEqual([]);
    });
  }

  test("C2/T17: umbrella handover continuity, scoped update impact preview and finalized protection", async ({ page }) => {
    const pageErrors = attachErrorCollector(page);
    await page.goto("/");
    await importProject(page);
    await expect(page.getByTestId("episodic-asset-panel")).toBeVisible();
    await expect(page.getByTestId("episodic-consistency-badge")).toContainText(/一致|consistent/);
    await expect(page.getByTestId("episode-node-ep-1")).toContainText("ns-handover");
    await expect(page.getByTestId("narrative-scene-ns-lookback")).toContainText("flashback");
    await expect(page.getByTestId("episodic-d4-check")).toContainText("D4 isolated: yes");

    // Shot-1 is finalized in the fixture: previewing asset-rain@v2 skips shot-1.
    await page.getByTestId("asset-select").selectOption("asset-rain");
    await expect(page.getByTestId("asset-select")).toHaveValue("asset-rain");
    const version = page.getByTestId("asset-target-version-select");
    await expect(version.locator('option[value="asset-rain@v2"]')).toHaveCount(1);
    await version.selectOption("asset-rain@v2");
    await expect(version).toHaveValue("asset-rain@v2");
    await page.getByTestId("asset-preview-impact-btn").click();
    await expect(page.getByTestId("asset-impact-summary")).toContainText("shot-1");
    await expect(page.getByTestId("asset-impact-summary")).toContainText(/finalized skipped: shot-1|已定版/);

    await expect(page.getByTestId("asset-update-checkbox-shot-2")).toBeChecked();
    await page.getByTestId("asset-update-checkbox-shot-3").uncheck();
    await page.getByTestId("asset-apply-update-btn").click();
    await expect(page.getByTestId("episodic-notice")).toContainText(/已更新选定 1 镜|Updated 1 selected/);
    // Export view exposes task queue & offline delivery manifest.
    await page.getByTestId("view-tab-export").click();
    await expect(page.getByTestId("export-view")).toBeVisible();
    await expect(page.getByTestId("export-task-queue-section")).toBeVisible();
    await expect(page.getByTestId("offline-delivery-summary")).toContainText("3");
    const body = (id: number) => page.getByTestId('export-shot-row-shot-' + id).getByTestId("export-compiled-prompt");
    await expect(body(2)).toContainText("倾盆大雨");
    await expect(body(2)).not.toContainText("细雨");
    for (const id of [1, 3]) {
      await expect(body(id)).toContainText("蒙蒙细雨");
      await expect(body(id)).not.toContainText("倾盆大雨");
    }
    expect(pageErrors).toEqual([]);
  });

  test("C1/T16 + C3/T18: task queue dispatch/cancel/resume and decoupled video intent with timing persistence", async ({ page }) => {
    const pageErrors = attachErrorCollector(page);
    await page.goto("/");
    await importProject(page);

    // C3 decoupled intent + manual supplement + decode-failure fallback.
    // Select shot-2 first so intent edits target shot-2 explicitly.
    await page.getByTestId("view-tab-export").click();
    await expect(page.getByTestId("export-view")).toBeVisible();
    await page.getByTestId("export-shot-jump-studio-shot-2").click();
    await expect(page.getByTestId("studio-inspector")).toContainText(/镜 2/);

    await page.getByTestId("video-intent-borrow-camera-rain-night-btn").click();
    await expect(page.getByTestId("video-intent-borrow-camera")).toBeChecked();
    await expect(page.getByTestId("video-intent-change-style")).toBeChecked();
    await expect(page.getByTestId("video-intent-keep-original")).not.toBeChecked();
    await expect(page.getByTestId("video-intent-borrow-motion")).not.toBeChecked();

    await page.getByTestId("video-manual-time-input").fill("3.75");
    await page.getByTestId("video-manual-supplement-btn").click();
    await expect(page.getByTestId("video-analysis-summary")).toContainText("3.75*");

    await page.getByTestId("video-in-sec-input").fill("0.5");
    await page.getByTestId("video-out-sec-input").fill("3.5");
    await page.getByTestId("video-speed-input").fill("0.75");
    await page.getByTestId("video-volume-input").fill("0.8");
    await page.getByTestId("video-color-grade-input").fill("rain_night");
    await page.getByTestId("video-save-timing-btn").click();
    await expect(page.getByTestId("video-reverse-notice")).toContainText(/已保存|Saved/);
    await expect(page.getByTestId("video-timing-summary")).toContainText("src: 12-84f");

    await page.getByTestId("video-decode-failure-btn").click();
    await expect(page.getByTestId("video-reverse-notice")).toContainText(/保留原文件|original file/);

    // C1 task queue: dispatch to local mock service and cancel.
    await page.getByTestId("task-queue-dispatch-btn").first().click();
    await expect(page.getByTestId("task-queue-list").locator("[data-task-status]")).toHaveCount(1);
    await page.locator('[data-testid^="task-cancel-"]').first().click();
    await expect(page.locator('[data-testid^="task-status-"]').first()).toContainText(/已取消|取消待确认|Canceled|Cancel pending/);

    // Export the edited project, then reimport the archive to exercise the saved values.
    await page.getByTestId("view-tab-export").click();
    await expect(page.getByTestId("export-view")).toBeVisible();
    await expect(page.getByTestId("export-shot-row-shot-2")).toBeVisible();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByTestId("export-download-archive").click(),
    ]);
    expect(await download.failure()).toBeNull();
    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
    const exported = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const shot2Exported = exported.shots.find((s: { id: string }) => s.id === "shot-2");
    expect(shot2Exported.videoIntent.borrowCamera).toBe(true);
    expect(shot2Exported.videoIntent.changeStyle).toBe(true);
    expect(shot2Exported.videoIntent.borrowMotion).toBe(false);
    expect(shot2Exported.videoIntent.keepOriginalClip).toBe(false);
    expect(shot2Exported.videoAnalysis.manualSupplements).toContain(3.75);
    const clip2 = exported.timeline.clips.find((c: { shotId: string }) => c.shotId === "shot-2");
    expect(clip2.inSec).toBe(0.5);
    expect(clip2.outSec).toBe(3.5);
    expect(clip2.speed).toBe(0.75);
    expect(clip2.colorGrade).toBe("rain_night");
    // Shot-1 and Shot-3 must NOT be contaminated by shot-2's edits.
    const shot1Exported = exported.shots.find((s: { id: string }) => s.id === "shot-1");
    expect(shot1Exported.videoIntent).toBeUndefined();
    expect(exported.shots.find((s: { id: string }) => s.id === "shot-3").videoIntent).toBeUndefined();
    await page.getByTestId("topbar-import-project-input").setInputFiles({
      name: "reopened.zsx.json",
      mimeType: "application/json",
      buffer: Buffer.concat(chunks),
    });
    await expect(page.getByTestId("studio-view")).toBeVisible();
    await page.getByTestId("view-tab-export").click();
    const row = page.getByTestId("export-shot-row-shot-2");
    const prompt = row.getByTestId("export-compiled-prompt");
    await expect(prompt).toContainText("慢推镜头");
    await expect(prompt).not.toContainText(/rain_night|16:9|24\s*fps|0\.75|source_in_sec|timeline_start_frame|color_grade|timebase/i);
    const params = JSON.parse(await row.getByTestId("export-compiled-params").innerText());
    expect(params).toMatchObject({
      source_in_sec: 0.5, source_out_sec: 3.5, speed: 0.75, volume: 0.8,
      color_grade: "rain_night", borrow_camera: true, borrow_motion: false,
    });
    expect(pageErrors).toEqual([]);
  });
});
