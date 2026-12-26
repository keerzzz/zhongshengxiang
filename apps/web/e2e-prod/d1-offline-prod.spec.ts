import { expect, test, type Page } from "@playwright/test";

const paths = [
  { model: "qwen_image", version: "qwen-image-2.0-pro-2026-04-22", mode: "t2i", kind: "image", quote: "0.50" },
  { model: "wan", version: "wan2.7-t2v-2026-06-12", mode: "t2v", kind: "video", quote: "3.00" },
] as const;

test.use({ serviceWorkers: "block" });

async function openRehearsal(
  page: Page, baseURL: string | undefined, path: (typeof paths)[number], timedPair = false,
) {
  const { model, version, mode } = path;
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const origin = new URL(baseURL!).origin;
  await page.context().route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin || request.method() !== "GET" || url.pathname.startsWith("/api/")) {
      errors.push("Unexpected outgoing " + request.method() + " " + url.origin);
      return route.abort();
    }
    return route.continue();
  });
  const shotId = "d1-shot-" + model;
  const prompt = "橘猫穿过庭院";
  const project = {
    id: "d1-project-" + model, name: { zh: "庭院", en: "Courtyard" }, version: "0.1.0",
    characters: [], scenes: [],
    shots: [{
      id: shotId, elements: [], freeText: { zh: prompt, en: "An orange cat crosses the courtyard" },
      targetModel: model, durationSec: 5, keyframes: [],
      specs: {
        input_mode: mode, aspect_ratio: "16:9", seed: 93842,
        resolution_and_quality: { resolution: "720p" }, duration_and_fps: { duration_sec: 5, fps: 24 },
      },
    }],
    timeline: { fps: 24, clips: timedPair ? [
      { shotId, startSec: 1, durationSec: 5, inSec: 2, outSec: 7, volume: 0.6, audioTrackIndex: 4 },
      { shotId: "d1-unchanged", startSec: 9, durationSec: 5 },
    ] : [{ shotId, startSec: 0, durationSec: 5 }] },
  };
  if (timedPair) project.shots.push({ ...project.shots[0]!, id: "d1-unchanged" });
  await page.goto("/");
  await page.getByTestId("topbar-import-project-input").setInputFiles({
    name: "d1-" + model + ".zsx.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(project)),
  });
  await expect(page.getByTestId("studio-view")).toBeVisible();
  const versionOption = page.getByTestId("compiler-version-opt-" + version);
  await expect(versionOption).toHaveAttribute("aria-pressed", "false");
  await versionOption.click();
  await expect(versionOption).toHaveAttribute("aria-pressed", "true");
  const fields = page.getByTestId("studio-mode-preflight").locator("[data-preflight-destination]");
  for (const name of ["aspect_ratio", "resolution_and_quality"]) {
    await expect(fields.filter({ hasText: name })).toHaveAttribute("data-preflight-destination", "params");
  }
  const panel = page.getByTestId("offline-dispatch");
  const budget = panel.getByTestId("offline-budget");
  const approve = panel.getByTestId("offline-approve");
  const submit = panel.getByTestId("offline-submit");
  const task = panel.getByTestId("offline-task");
  return { errors, shotId, prompt, project, versionOption, panel, budget, approve, submit, task };
}

for (const path of paths) {
  const { version, mode, kind, quote } = path;
  test("D1/T19 " + version + " confirms, resumes and previews a local text-only result", async ({ page, baseURL }) => {
    const { errors, shotId, prompt, project, versionOption, panel, budget, approve, submit, task } =
      await openRehearsal(page, baseURL, path);
    await expect(panel).toContainText(version + " · " + mode);
    await expect(panel).toContainText("¥" + quote);
    await budget.fill("0.01");
    await expect(panel.getByTestId("offline-reason")).toBeVisible();
    await expect(submit).toHaveCount(0);
    await budget.fill(quote);
    await expect(submit).toBeDisabled();
    await approve.check();
    await expect(submit).toBeEnabled();
    await budget.fill("8.00");
    await expect(approve).not.toBeChecked();
    await expect(submit).toBeDisabled();
    await expect(task).toHaveCount(0);
    const confirmation = await approve.locator("..").innerText();
    await approve.check();
    await submit.click();
    await expect(task).toHaveAttribute("data-status", "accepted");
    await expect(approve).not.toBeChecked();
    await expect(task.getByTestId("offline-cancel")).toHaveCount(kind === "video" ? 1 : 0);
    await task.getByTestId("offline-start").click();
    await expect(task).toHaveAttribute("data-status", "running");
    await expect(task.getByTestId("offline-cancel")).toHaveCount(0);
    await page.reload();
    await expect(task).toHaveAttribute("data-status", "running");
    await expect(versionOption).toHaveAttribute("aria-pressed", "true");
    await budget.fill("8.00");
    await expect(approve).not.toBeChecked();
    await expect(approve.locator(".."), "Reopening this unchanged shot must preserve the request digest").toHaveText(confirmation);
    await task.getByTestId("offline-query").click();
    await expect(task).toContainText("mock-remote-1");
    // A second confirmation of exactly the same request reconciles the original job.
    await approve.check();
    await submit.click();
    await expect(approve).not.toBeChecked();
    await expect(task).toHaveCount(1);
    await task.getByTestId("offline-finish").click();
    await expect(task).toHaveAttribute("data-status", "result_ready");
    await task.getByTestId("offline-download").click();
    await expect(task).toHaveAttribute("data-status", "archived");
    await expect(task.getByTestId("offline-backfill-preview")).toBeVisible();
    await task.getByTestId("offline-backfill-preview").click();
    await expect(panel.getByTestId("offline-preview")).toContainText("mock://result/mock-remote-1");
    await budget.fill("9.00");
    await expect(panel.getByTestId("offline-preview")).toHaveCount(0);
    await expect(task.getByTestId("offline-backfill-preview")).toHaveCount(0);
    const raw = await page.evaluate(() => localStorage.getItem("zsx.offline.web.v1"));
    expect(raw).not.toContain(prompt);
    expect(raw).not.toContain(project.id);
    expect(raw).not.toContain(shotId);
    const queue = JSON.parse(raw!);
    expect(queue.tasks).toHaveLength(1);
    expect(queue.service).toMatchObject({ acceptedSubmissions: 1, submitAttempts: 1 });
    expect(queue.tasks[0]).toMatchObject({
      status: "archived", binding: { modelVersion: version, inputMode: mode },
      result: { source: "mock_service", mediaKind: kind, mediaUri: "mock://result/mock-remote-1" },
      billing: { acceptedSubmissions: 1, chargedCount: 0, paidCost: { known: true, amount: 0 } },
    });
    await page.getByTestId("view-tab-export").click();
    const row = page.getByTestId("export-shot-row-" + shotId);
    const body = row.getByTestId("export-compiled-prompt");
    await expect(body).toContainText(prompt);
    await expect(body).not.toContainText(/93842|16:9|720p|24\s*fps|2026-|1280|duration/i);
    expect(JSON.parse(await row.getByTestId("export-compiled-params").innerText())).toMatchObject({ model: version, seed: 93842 });
    const [download] = await Promise.all([
      page.waitForEvent("download"), page.getByTestId("export-download-archive").click(),
    ]);
    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
    const archive = Buffer.concat(chunks).toString("utf8");
    expect(archive).not.toMatch(/mock:\/\/result|mock-remote-|offline:[a-f0-9]{64}/);
    expect(JSON.parse(archive).generationRecords ?? []).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test("D1/T19 Wan timeline edit refreshes the quote and survives production export", async ({ page, baseURL }) => {
  const { errors, shotId, prompt, panel, budget, approve, submit, versionOption } =
    await openRehearsal(page, baseURL, paths[1], true);
  await expect(panel).toContainText("¥3.00");
  await budget.fill("8.00");
  await approve.check();
  await expect(submit).toBeEnabled();
  await page.getByTestId("timeline-expand-toggle").click();
  await page.getByTestId("resize-inc-" + shotId).click();
  await expect(page.getByTestId("studio-shot-duration-badge")).toHaveText("6s");
  await expect(page.getByTestId("timeline-clip-" + shotId)).toContainText("2-15s");
  await expect(panel).toContainText("¥3.60");
  await expect(approve).not.toBeChecked();
  await expect(submit).toBeDisabled();
  const defaultVersion = page.getByTestId("compiler-version-opt-3.0");
  const legacyTier = page.getByTestId("tier-" + shotId + "-5");
  await defaultVersion.click();
  await expect(defaultVersion).toHaveAttribute("aria-pressed", "true");
  await expect(legacyTier).toBeVisible();
  await expect(panel).toHaveCount(0);
  await versionOption.click();
  await expect(versionOption).toHaveAttribute("aria-pressed", "true");
  await expect(legacyTier).toHaveCount(0);
  await expect(panel).toContainText("¥3.60");
  await page.getByTestId("studio-save-project-btn").click();
  await expect(page.getByTestId("studio-save-toast")).toBeVisible();
  await page.reload();
  await expect(versionOption).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("studio-shot-duration-badge")).toHaveText("6s");
  await expect(panel).toContainText("¥3.60");
  await page.getByTestId("view-tab-export").click();
  const [download] = await Promise.all([
    page.waitForEvent("download"), page.getByTestId("export-download-manifest").click(),
  ]);
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
  const manifest = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  expect(manifest.shots).toMatchObject([{
    shotId, startSec: 1, durationSec: 6, endSec: 7,
    params: { model: paths[1].version, duration: 6, resolution: "720P", ratio: "16:9", seed: 93842,
      timeline_start_frame: 24, timeline_end_frame: 168, source_in_sec: 2, source_out_sec: 7,
      volume: 0.6, audio_track_index: 4 },
  }, {
    shotId: "d1-unchanged", startSec: 9, durationSec: 5, endSec: 14, params: { duration: 5 },
  }]);
  expect(manifest.shots[0].prompt).toContain(prompt);
  expect(manifest.shots[0].prompt).not.toMatch(/93842|16:9|720p|24\s*fps|6\s*(?:s|秒)|duration|timeline_|source_|2026-/i);
  expect(errors).toEqual([]);
});

test("D1/T19 retries a full queue only after a slot opens and the same request is confirmed again", async ({ page, baseURL }) => {
  const { errors, panel, budget, approve, submit, task } = await openRehearsal(page, baseURL, paths[1]);
  const snapshot = () => page.evaluate(() => JSON.parse(localStorage.getItem("zsx.offline.web.v1")!));
  const confirmRequest = async () => {
    await expect(submit).toBeDisabled();
    await approve.check();
    await submit.click();
    await expect(approve).not.toBeChecked();
  };
  const first = task.nth(0);
  const third = task.nth(2);
  for (const cap of ["4.00", "5.00", "6.00"]) {
    await budget.fill(cap);
    await confirmRequest();
  }
  const confirmation = await approve.locator("..").innerText();
  await expect(task).toHaveCount(3);
  await expect(third).toHaveAttribute("data-status", "submit_unknown");
  await expect(panel.getByTestId("offline-full")).toBeVisible();
  await first.getByTestId("offline-cancel").click();
  await expect(first).toHaveAttribute("data-status", "cancel_pending");
  await confirmRequest();
  const full = await snapshot();
  expect(full.service).toMatchObject({ acceptedSubmissions: 2, peakConcurrency: 2 });
  expect(full.tasks).toMatchObject([
    { status: "cancel_pending" }, { status: "accepted" },
    { status: "submit_unknown", failureCode: "concurrency_full", billing: { acceptedSubmissions: 0, chargedCount: 0 } },
  ]);
  expect(full.tasks[2].remoteTaskId).toBeUndefined();

  await first.getByTestId("offline-confirmCancel").click();
  await expect(first).toHaveAttribute("data-status", "canceled");
  await page.reload();
  await budget.fill("6.00");
  await expect(approve.locator("..")).toHaveText(confirmation);
  await third.getByTestId("offline-query").click();
  await expect(third.getByTestId("offline-query")).toBeEnabled();
  await expect(third).toHaveAttribute("data-status", "submit_unknown");
  expect((await snapshot()).service).toMatchObject({ acceptedSubmissions: 2, submitAttempts: full.service.submitAttempts });

  await confirmRequest();
  await expect(third).toHaveAttribute("data-status", "accepted");
  await expect(panel.getByTestId("offline-full")).toHaveCount(0);
  await confirmRequest();
  await third.getByTestId("offline-finish").click();
  await expect(third).toHaveAttribute("data-status", "result_ready");
  await third.getByTestId("offline-query").click();
  await third.getByTestId("offline-download").click();
  await expect(third).toHaveAttribute("data-status", "archived");
  await expect(task).toHaveCount(3);
  const final = await snapshot();
  expect(final.service).toMatchObject({ acceptedSubmissions: 3, peakConcurrency: 2, submitAttempts: full.service.submitAttempts + 1 });
  expect(final.tasks[2]).toMatchObject({
    id: full.tasks[2].id, binding: full.tasks[2].binding, remoteTaskId: "mock-remote-3",
    billing: { acceptedSubmissions: 1, chargedCount: 0, paidCost: { known: true, amount: 0 } },
  });
  expect(errors).toEqual([]);
});
