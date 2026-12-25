import { expect, test, type Page } from "@playwright/test";
import { buildT17UmbrellaProject } from "../../../scripts/c-phase-c-fixtures.mjs";

function attachErrorCollector(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(String(err)));
  return errors;
}

async function importProject(page: Page): Promise<void> {
  await page.getByTestId("topbar-import-project-input").setInputFiles({
    name: "t17-umbrella.zsx.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(buildT17UmbrellaProject(), null, 2), "utf8"),
  });
  await expect(page.getByTestId("studio-view")).toBeVisible();
}

test.describe("Phase C production build E2E (C1/T16, C2/T17, C3/T18)", () => {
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
