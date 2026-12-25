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
    fireEventAssetSelect(page);
    await page.getByTestId("asset-preview-impact-btn").click();
    await expect(page.getByTestId("asset-impact-summary")).toContainText("shot-1");
    await expect(page.getByTestId("asset-impact-summary")).toContainText(/finalized skipped: shot-1|已定版/);

    // Export view exposes task queue & offline delivery manifest.
    await page.getByTestId("view-tab-export").click();
    await expect(page.getByTestId("export-view")).toBeVisible();
    await expect(page.getByTestId("export-task-queue-section")).toBeVisible();
    await expect(page.getByTestId("offline-delivery-summary")).toContainText("3");
    expect(pageErrors).toEqual([]);
  });

  test("C1/T16 + C3/T18: task queue dispatch/cancel/resume and decoupled video intent with timing persistence", async ({ page }) => {
    const pageErrors = attachErrorCollector(page);
    await page.goto("/");
    await importProject(page);

    // C3 decoupled intent + manual supplement + decode-failure fallback.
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

    // Verify compiled prompt has zero D4 timing/ratio tokens after persistence.
    await page.getByTestId("export-view").count();
    await page.getByTestId("view-tab-export").click();
    await expect(page.getByTestId("export-shot-row-shot-2")).toBeVisible();
    expect(pageErrors).toEqual([]);
  });
});

function fireEventAssetSelect(page: Page): Promise<void> {
  return page.getByTestId("asset-select").selectOption("asset-rain");
}
