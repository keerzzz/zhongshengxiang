import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { buildT17UmbrellaProject } from "../../../scripts/c-phase-c-fixtures.mjs";

async function openProject(page: Page, project: unknown) {
  await page.getByTestId("topbar-import-project-input").setInputFiles({
    name: "local.zsx.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(project)),
  });
  await expect(page.getByTestId("studio-view")).toBeVisible();
  await page.getByTestId("shot-node-shot-2").first().click();
}

// Real decoded media round trips run in e2e-release/video-retake.mjs with system FFmpeg.
test("stops before exporting ambiguous archives and explains how to keep unknown fields", async ({
  page,
}) => {
  const project = buildT17UmbrellaProject();
  project.timeline.clips[1].futureField = { untouched: true };
  project.timeline.clips.push({ shotId: "shot-2", startSec: 12, durationSec: 4 });
  await page.goto("/");
  await openProject(page, project);
  await expect(page.getByTestId("video-retake-write-error")).toContainText("未知字段");
  await page.getByTestId("video-retake-clip").selectOption({ label: "片段 2 · 12s · 轨 0" });
  await expect(page.getByTestId("video-retake-write-error")).toContainText("无法无损保存");
  await expect(page.getByTestId("video-retake-export")).toHaveCount(0);
  await expect(page.getByTestId("video-retake-source")).toHaveCount(0);
});

test("ships the offline processor, respects finalization and discards stale inputs", async ({
  page,
}) => {
  const project = buildT17UmbrellaProject();
  project.timeline.clips.push({
    shotId: "shot-2",
    startSec: 12,
    durationSec: 4,
    inSec: 0.5,
    speed: 0.75,
  });
  await page.goto("/");
  const ui = (testId: string) => page.getByTestId("video-retake-" + testId);
  await openProject(page, project);
  await page.getByTestId("shot-node-shot-1").first().click();
  await expect(ui("locked")).toContainText("已定版");
  await expect(ui("export")).toHaveCount(0);
  await page.getByTestId("shot-node-shot-2").first().click();
  const [tool] = await Promise.all([page.waitForEvent("download"), ui("tool").click()]);
  expect(tool.suggestedFilename()).toBe("zsx-retake.py");
  expect(readFileSync(await tool.path())).toEqual(readFileSync("src/tools/zsx-retake.py"));
  await ui("clip").selectOption({ label: "片段 2 · 12s · 轨 0" });
  await expect(ui("clip")).toHaveValue(/^id:clip-/);
  await expect(ui("panel")).toContainText("[12, 84)");
  const bad = {
    name: "unreadable.mp4",
    mimeType: "video/mp4",
    buffer: Buffer.from("0000ftypisom00000"),
  };
  await ui("source").setInputFiles(bad);
  await ui("replacement").setInputFiles(bad);
  await ui("end").fill("12");
  await ui("authorize").check();
  await expect(ui("export")).toBeDisabled();
  await ui("end").fill("13");
  await expect(ui("authorize")).not.toBeChecked();
  await ui("authorize").check();
  await ui("export").click();
  await expect(ui("error")).toContainText("无法解码");
  await expect(ui("result")).toHaveCount(0);
  await ui("replacement").setInputFiles({ ...bad, buffer: Buffer.alloc(5 * 1024 * 1024 + 1) });
  await ui("authorize").check();
  await ui("export").click();
  await expect(ui("error")).toContainText("5 MiB");
  await openProject(page, { ...project, id: "other-project" });
  await expect(ui("clip").locator("option:checked")).toHaveText(/片段 1 · 4s/);
  await expect(ui("authorize")).not.toBeChecked();
  await expect(ui("source")).toHaveValue("");
  await expect(ui("replacement")).toHaveValue("");
});
