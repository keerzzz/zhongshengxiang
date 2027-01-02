import { expect, test, type Page } from "@playwright/test";
import { buildT17UmbrellaProject } from "../../../scripts/c-phase-c-fixtures.mjs";

function attachErrorCollector(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(String(err)));
  return errors;
}

test.describe("Phase C development E2E (T16–T18)", () => {
  test("C1/T16–C3/T18: imports umbrella fixture and verifies queue, asset impact preview and video intent panels", async ({ page }) => {
    const pageErrors = attachErrorCollector(page);
    await page.goto("/");
    await page.getByTestId("topbar-import-project-input").setInputFiles({
      name: "t17-umbrella.zsx.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(buildT17UmbrellaProject(), null, 2), "utf8"),
    });
    await expect(page.getByTestId("studio-view")).toBeVisible();
    await expect(page.getByTestId("episodic-consistency-badge")).toContainText(/一致|consistent/);
    await expect(page.getByTestId("episodic-d4-check")).toContainText("D4 isolated: yes");

    // Continuity anchor change on flashback scene works and preserves linear timeline order.
    await page.getByTestId("continuity-anchor-select-ns-lookback").selectOption("");
    await expect(page.getByTestId("continuity-resolved-ns-lookback")).toHaveText("explicit_required");
    await page.getByTestId("continuity-anchor-select-ns-lookback").selectOption("ns-handover");
    await expect(page.getByTestId("continuity-resolved-ns-lookback")).toHaveText("ns-handover");

    // A finalized placement is read-only. Select the editable neighbor for local dispatch.
    await expect(page.getByTestId("task-queue-dispatch-btn")).toBeDisabled();
    for (const target of ["prompt", "params", "full"]) {
      await expect(page.getByTestId("copy-" + target + "-btn")).toBeDisabled();
    }
    await page.getByTestId("task-queue-shot-select").selectOption("shot-2");
    await page.getByTestId("task-queue-dispatch-btn").click();
    await expect(page.getByTestId("task-queue-concurrency")).toContainText("1/2");
    await page.getByTestId("task-queue-resume-btn").click();
    await expect(page.getByTestId("task-queue-notice")).toContainText(/新增扣费：0|charged during resume: 0/);

    // Switch to shot-2 node in the studio canvas so VideoReversePanel re-keys; edit shot-2 inSec only,
    // then switch back to shot-1 and save timing: shot-1 must keep its own inSec=0 (no cross-shot bleed).
    await page.getByTestId("shot-node-shot-2").first().click();
    await expect(page.getByTestId("studio-inspector")).toContainText(/镜 2/);
    await page.getByTestId("video-in-sec-input").fill("0.5");
    await page.getByTestId("video-out-sec-input").fill("3.5");
    await page.getByTestId("video-save-timing-btn").click();
    await expect(page.getByTestId("video-timing-summary")).toContainText("src: 12-84f");

    // Switch back to shot-1 via Export jump button (stable selector) and click save without edits.
    await page.getByTestId("view-tab-export").click();
    await expect(page.getByTestId("export-view")).toBeVisible();
    for (const target of ["prompt", "params", "json"]) {
      await expect(page.getByTestId("export-shot-copy-" + target + "-shot-1")).toBeDisabled();
    }
    await page.getByTestId("export-shot-jump-studio-shot-1").click();
    await expect(page.getByTestId("studio-inspector")).toContainText(/镜 1/);
    await expect(page.getByTestId("video-in-sec-input")).toHaveValue("0");
    await expect(page.getByTestId("video-save-timing-btn")).toBeDisabled();
    await expect(page.getByTestId("video-timing-summary")).toContainText("src: 0-96f");

    // Verify project archive round-trip preserves C2/C3 persisted fields and finalized bindings.
    await page.getByTestId("view-tab-export").click();
    await expect(page.getByTestId("export-view")).toBeVisible();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByTestId("export-download-archive").click(),
    ]);
    expect(await download.failure()).toBeNull();
    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
    const exported = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    expect(exported.shots[0].finalized).toBe(true);
    expect(exported.shots[0].assetVersions["asset-rain"]).toBe("asset-rain@v1");
    expect(exported.episodes[0].id).toBe("ep-1");
    expect(exported.timeline.timebase.fps).toBe(24);
    // Cross-shot isolation: shot-1 inSec remains 0 while shot-2 has inSec=0.5.
    const c1 = exported.timeline.clips.find((c: { shotId: string }) => c.shotId === "shot-1");
    const c2 = exported.timeline.clips.find((c: { shotId: string }) => c.shotId === "shot-2");
    expect(c1.inSec).toBe(0);
    expect(c2.inSec).toBe(0.5);
    expect(pageErrors).toEqual([]);
  });
});
