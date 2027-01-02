import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { OfflineDeliveryManifestSchema, ProjectSchema, parseProjectArchiveText } from "@zsx/spec";

test.use({ serviceWorkers: "block" });

test.beforeEach(async ({ page, baseURL }) => {
  page.on("pageerror", error => { throw error; });
  await page.route("**/*", async route => {
    const request = route.request();
    if (request.method() !== "GET" || new URL(request.url()).origin !== new URL(baseURL!).origin) {
      await route.abort();
      throw new Error("Unexpected network request during local receipt review");
    }
    await route.continue();
  });
  await page.goto("/");
  const project = ProjectSchema.parse({
    id: "receipt-test", name: "外部交付", version: "0.1.0", characters: [], scenes: [],
    shots: [{
      id: "lantern", name: "灯笼", durationSec: 5, keyframes: [], targetModel: "kling",
      elements: ["D1.ROLE.ANIMAL.cat_orange", "D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns"],
      specs: { input_mode: "t2v", aspect_ratio: "9:16" },
      freeText: { zh: "石板上有一道暖光。" },
    }],
    timeline: { fps: 24, clips: [5, 5, 8].map((durationSec, index) => ({
      shotId: "lantern", clipId: "clip-" + index, startSec: index * 5, durationSec,
    })) },
  });
  await page.getByTestId("topbar-import-project-input").setInputFiles(jsonFile(project));
  await page.getByTestId("studio-clip-select").selectOption("clip-1");
  await expect(page.getByTestId("compiled-prompt")).toContainText("石板上有一道暖光");
});

function jsonFile(value: unknown) {
  return { name: "transfer.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(value)) };
}

async function download(page: Page, id: string) {
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByTestId(id).click()]);
  expect(await file.failure()).toBeNull();
  return readFileSync(await file.path(), "utf8");
}

test("old receipt follows the second 5s clip after an edit, reload, repeat and undo", async ({ page }) => {
  const el = (id: string) => page.getByTestId(id);
  const original = OfflineDeliveryManifestSchema.parse(JSON.parse(await download(page, "offline-delivery-download-btn")));
  expect(original.items.map(item => item.durationSec)).toEqual([5, 5, 8]);
  const item = original.items[1]!;
  await el("offline-delivery-item-select").selectOption(item.itemId!);
  const template = JSON.parse(await download(page, "delivery-receipt-template"));
  expect(template).toMatchObject({ clipId: "clip-1", requestFingerprint: item.requestFingerprint });
  const changed = "远处的灯笼晃了两下。";
  await el("compiler-freetext-input").fill(changed);
  await expect(el("compiled-prompt")).toContainText(changed);
  await el("view-tab-export").click();
  const panel = el("external-receipts");
  await panel.locator("summary").first().click();
  const receipt = jsonFile({
    ...template, receiptId: "result-1", mediaUri: "https://example.invalid/take.mp4",
    externalModifications: { prompt: "灯笼在风中轻晃。", negative: "", params: { seed: 0 } },
  });
  await el("external-receipt-file").setInputFiles(receipt);
  await expect(panel.getByTestId("receipt-original")).toContainText(item.prompt);
  await expect(panel.getByTestId("receipt-actual")).toContainText("灯笼在风中轻晃");
  await expect(panel.getByTestId("receipt-current")).toContainText(changed);
  await el("external-receipt-save").click();
  await expect(el("offline-backfill-receipt-select")).toHaveValue("result-1");
  await page.reload();
  await el("view-tab-export").click();
  await el("offline-delivery-select").selectOption(original.deliveryId!);
  await el("offline-delivery-item-select").selectOption(item.itemId!);
  await el("offline-backfill-undo-btn").click();
  await expect(el("offline-backfill-receipt-select")).toHaveValue("");
  await panel.locator("summary").first().click();
  await el("external-receipt-file").setInputFiles(receipt);
  await expect(el("external-receipt-status")).toContainText(/已登记|already recorded/);
  await expect(el("external-receipt-save")).toHaveCount(0);
  const saved = parseProjectArchiveText(await download(page, "export-download-archive"));
  if (!saved.ok) throw new Error(saved.error);
  const items = saved.value.project.offlineDeliveries![0]!.items;
  expect(items[0]).toEqual(original.items[0]);
  expect(items[2]).toEqual(original.items[2]);
  expect(items[1]!.externalBackfillEntry).toBeUndefined();
  expect(items[1]!.externalBackfillEntries).toHaveLength(1);
  expect(items[1]!.externalBackfillEntries![0]).toMatchObject({
    receiptId: "result-1", cost: { known: false }, externalModifications: { negative: "" },
  });
});

test("late candidate file reads cannot replace a newer file or typed URI after switching history", async ({ page }) => {
  const el = (id: string) => page.getByTestId(id);
  await el("generation-capture-btn").click();
  await expect(el("generation-record-id")).toBeVisible();
  await el("compiler-freetext-input").fill("新的倒影。");
  await expect(el("compiled-prompt")).toContainText("新的倒影");
  await el("generation-capture-btn").click();
  const history = el("generation-record-select");
  await expect(history.locator("option")).toHaveCount(2);
  await page.evaluate(() => {
    window.FileReader = class extends FileReader {
      override readAsDataURL(file: Blob) {
        if (!(file instanceof File) || !file.name.startsWith("delayed-")) {
          super.readAsDataURL(file);
          return;
        }
        window.addEventListener(file.name, () => {
          this.addEventListener("loadend", () => {
            window.dispatchEvent(new Event("done-" + file.name));
          }, { once: true });
          super.readAsDataURL(file);
        }, { once: true });
      }
    };
  });
  const pick = async (name: string) => el("manual-candidate-file-input").setInputFiles({
    name, mimeType: "image/png", buffer: Buffer.from(name),
  });
  const resolve = async (name: string) => {
    await page.evaluate(value => new Promise<void>(done => {
      window.addEventListener("done-" + value, () => done(), { once: true });
      window.dispatchEvent(new Event(value));
    }), name);
  };
  const uri = el("manual-candidate-uri");
  await history.selectOption({ index: 0 });
  await el("generation-manual-entry-toggle").click();
  await pick("delayed-first.png");
  await history.selectOption({ index: 1 });
  await expect(uri).toHaveCount(0);
  await history.selectOption({ index: 0 });
  await el("generation-manual-entry-toggle").click();
  await pick("second.png");
  const second = "data:image/png;base64," + Buffer.from("second.png").toString("base64");
  await expect(uri).toHaveValue(second);
  await resolve("delayed-first.png");
  await expect(uri).toHaveValue(second);
  await pick("delayed-third.png");
  await uri.fill("https://example.invalid/replacement.png");
  await resolve("delayed-third.png");
  await expect(uri).toHaveValue("https://example.invalid/replacement.png");
});

test("studio capture, manual delivery and repeated export after reload use one compiled lexicon and original request", async ({ page }) => {
  const el = (id: string) => page.getByTestId(id);
  await el("generation-capture-btn").click();
  await expect(el("generation-record-id")).toBeVisible();
  const studio = OfflineDeliveryManifestSchema.parse(JSON.parse(await download(page, "offline-delivery-download-btn")));
  const segment = studio.items[1]!;
  expect(segment.clipId).toBe("clip-1");
  await el("view-tab-export").click();
  const select = el("export-clip-select");
  await select.selectOption({ index: 2 });
  await download(page, "export-download-manifest");
  const snapshot = async () => {
    const parsed = parseProjectArchiveText(await download(page, "export-download-archive"));
    if (!parsed.ok) throw new Error(parsed.error);
    const records = parsed.value.project.generationRecords;
    expect(records).toHaveLength(1);
    const { request } = records![0]!;
    expect(request.clipId).toBe(segment.clipId);
    expect(request.prompt).toBe(segment.prompt);
    expect(request.lexiconRef?.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(segment.lexiconRef).toEqual(request.lexiconRef);
    return records![0]!;
  };
  const original = await snapshot();
  await page.reload();
  await el("view-tab-export").click();
  await select.selectOption({ index: 2 });
  await download(page, "export-download-control-pack");
  const repeated = await snapshot();
  expect(repeated.request).toEqual(original.request);
  expect(repeated.id).toBe(original.id);
  expect(repeated.events?.map(event => event.reason)).toEqual(["zsx-manifest.json", "comfyui-control-pack.json"]);
});
