import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import type { Project } from "@zsx/spec";
import { buildT17UmbrellaProject } from "../../../scripts/c-phase-c-fixtures.mjs";

async function importProject(page: Page, id: string, uri: string) {
  const project = buildT17UmbrellaProject();
  project.id = id;
  project.mediaAssets = [{ id: "shared", kind: "image", uri, license_status: "unknown" }];
  await page.getByTestId("topbar-import-project-input").setInputFiles({
    name: "same.zsx.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(project)),
  });
}

async function openAssets(page: Page) {
  await page.getByTestId("studio-view").waitFor();
  await page.getByTestId("view-tab-library").click();
  await page.getByTestId("l0-tab-PROJECT").click();
  await page.getByTestId("project-media-asset-shared").waitFor();
}

async function download(page: Page, kind: "archive" | "media-pack") {
  await page.getByTestId("view-tab-export").click();
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.getByTestId("export-download-" + kind).click(),
  ]);
  return readFileSync(await file.path());
}

async function checkArchive(page: Page, id: string, expected: string[]) {
  const archive: Project = JSON.parse((await download(page, "archive")).toString());
  expect(archive.id).toBe(id);
  expect(archive.mediaAssets?.map((item) => item.uri)).toEqual(expected);
  expect(await page.evaluate(() => localStorage.getItem("zsx-active-project-id-v1"))).toBe(id);
}

async function start(page: Page) {
  await page.goto("/", { waitUntil: "networkidle" });
  const pictures = await page.evaluate(() => [1, 2, 3, 4].map((width) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = 2;
    return canvas.toDataURL();
  }));
  await importProject(page, "A", pictures[0]!);
  await openAssets(page);
  return pictures;
}

function png(uri: string) {
  return { name: "pending.png", mimeType: "image/png", buffer: Buffer.from(uri.split(",")[1]!, "base64") };
}

// Pause the actual browser read, then wait for loadend before checking the resulting project.
async function pauseRead(page: Page, method: "readAsText" | "readAsDataURL") {
  return page.evaluateHandle((method) => {
    const read = FileReader.prototype[method];
    let resume: () => Promise<void>;
    const pending = new Promise<void>((resolve) => {
      FileReader.prototype[method] = function (file: Blob) {
        FileReader.prototype[method] = read;
        resume = () => new Promise<void>((done) => {
          this.addEventListener("loadend", () => done(), { once: true });
          read.call(this, file);
        });
        resolve();
      };
    });
    return { pending, resume: () => resume() };
  }, method);
}

for (const next of ["A", "B", "same project tab change"]) {
  test("a pending image follows the original selection only — " + next, async ({ page }) => {
    const pictures = await start(page);
    const read = await pauseRead(page, "readAsDataURL");
    await page.getByTestId("media-intake-file-input").setInputFiles(png(pictures[2]!));
    await read.evaluate((r) => r.pending);
    if (next === "same project tab change") {
      await page.getByTestId("view-tab-export").click();
      await page.getByTestId("export-view").waitFor();
      await read.evaluate((r) => r.resume());
      await page.getByTestId("view-tab-library").click();
      await expect(page.getByTestId("project-media-count")).toHaveText("2");
      await checkArchive(page, "A", [pictures[0]!, pictures[2]!]);
      return;
    }
    await importProject(page, next, pictures[1]!);
    await openAssets(page);
    await read.evaluate((r) => r.resume());
    await checkArchive(page, next, [pictures[1]!]);
    if (next === "A") {
      await expect(page.getByTestId("studio-save-conflict-warning")).toBeVisible();
    } else {
      await page.reload({ waitUntil: "networkidle" });
      await checkArchive(page, next, [pictures[1]!]);
    }
  });
}

test("a batch keeps all distinct images in order and reuses a repeated image", async ({ page }) => {
  const pictures = await start(page);
  await page.getByTestId("media-intake-file-input").setInputFiles([
    ...pictures.slice(1).map(png), png(pictures[2]!),
  ]);
  await page.getByTestId("media-intake-notice").waitFor();
  await checkArchive(page, "A", pictures);
  await page.reload({ waitUntil: "networkidle" });
  await checkArchive(page, "A", pictures);
});

async function pauseSave(page: Page) {
  return page.evaluateHandle(() => {
    const proto = IDBTransaction.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, "oncomplete")!;
    let resume: () => void;
    const pending = new Promise<void>((resolve) => {
      Object.defineProperty(proto, "oncomplete", {
        ...descriptor,
        set(this: IDBTransaction, fn: (e: Event) => void) {
          if (this.mode !== "readwrite") {
            descriptor.set!.call(this, fn);
            return;
          }
          Object.defineProperty(proto, "oncomplete", descriptor);
          descriptor.set!.call(this, (event: Event) => {
            resume = () => fn.call(this, event);
            resolve();
          });
        },
      });
    });
    return { pending, resume: () => resume() };
  });
}

test("finishing a save in A cannot take over B", async ({ page }) => {
  const pictures = await start(page);
  const save = await pauseSave(page);
  await page.getByTestId("project-media-license-shared").click();
  await page.getByRole("option", { name: "restricted", exact: true }).click();
  await save.evaluate((s) => s.pending);
  await importProject(page, "B", pictures[1]!);
  await page.waitForFunction(() => localStorage.getItem("zsx-active-project-id-v1") === "B");
  await save.evaluate((s) => s.resume());
  await openAssets(page);
  await checkArchive(page, "B", [pictures[1]!]);
  await page.reload({ waitUntil: "networkidle" });
  await checkArchive(page, "B", [pictures[1]!]);
});

test("a media pack selected in A cannot reopen A after importing B", async ({ page }) => {
  const pictures = await start(page);
  const pack = await download(page, "media-pack");
  const read = await pauseRead(page, "readAsText");
  await page.getByTestId("export-import-media-pack-input").setInputFiles({
    name: "a.zsx-media-pack.json", mimeType: "application/json", buffer: pack,
  });
  await read.evaluate((r) => r.pending);
  await importProject(page, "B", pictures[1]!);
  await openAssets(page);
  await read.evaluate((r) => r.resume());
  await checkArchive(page, "B", [pictures[1]!]);
});

test("a stale media pack reports the conflict and can be retried without losing the new image", async ({ page }) => {
  const pictures = await start(page);
  const pack = {
    name: "a.zsx-media-pack.json", mimeType: "application/json", buffer: await download(page, "media-pack"),
  };
  await page.getByTestId("view-tab-library").click();
  await page.getByTestId("l0-tab-PROJECT").click();
  const image = await pauseRead(page, "readAsDataURL");
  await page.getByTestId("media-intake-file-input").setInputFiles(png(pictures[2]!));
  await image.evaluate((r) => r.pending);
  await page.getByTestId("view-tab-export").click();
  const read = await pauseRead(page, "readAsText");
  const input = page.getByTestId("export-import-media-pack-input");
  const notice = page.getByTestId("export-media-pack-notice");
  await input.setInputFiles(pack);
  await read.evaluate((r) => r.pending);
  await image.evaluate((r) => r.resume());
  await checkArchive(page, "A", [pictures[0]!, pictures[2]!]);
  await read.evaluate((r) => r.resume());
  await expect(notice).toContainText("工程已更新，本次未应用，请重试");
  await input.setInputFiles(pack);
  await expect(notice).toContainText("应用 1 项");
  await page.reload({ waitUntil: "networkidle" });
  await checkArchive(page, "A", [pictures[0]!, pictures[2]!]);
});

test("a delayed save cannot hide the retry notice for a rejected pack", async ({ page }) => {
  const pictures = await start(page);
  const pack = {
    name: "a.zsx-media-pack.json", mimeType: "application/json", buffer: await download(page, "media-pack"),
  };
  await page.reload({ waitUntil: "networkidle" });
  const input = page.getByTestId("export-import-media-pack-input");
  const notice = page.getByTestId("export-media-pack-notice");
  const read = await pauseRead(page, "readAsText");
  await input.setInputFiles(pack);
  await read.evaluate((r) => r.pending);
  const save = await pauseSave(page);
  await input.setInputFiles(pack);
  await save.evaluate((s) => s.pending);
  await read.evaluate((r) => r.resume());
  await expect(notice).toContainText("工程已更新，本次未应用，请重试");
  await save.evaluate((s) => s.resume());
  await checkArchive(page, "A", [pictures[0]!]);
  await expect(notice).toContainText("工程已更新，本次未应用，请重试");
  await input.setInputFiles(pack);
  await expect(notice).toContainText("应用 1 项");
});

test("a failed media save reports the error and keeps the last archive after reload", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "indexedDB", { value: undefined });
  });
  const pictures = await start(page);
  const before = await page.evaluate(() => {
    const saved = localStorage.getItem("zsx-projects-v1");
    const write = localStorage.setItem.bind(localStorage);
    const writeSession = sessionStorage.setItem.bind(sessionStorage);
    Storage.prototype.setItem = function (key, value) {
      if (this === sessionStorage) return writeSession(key, value);
      if (key === "zsx-projects-v1") throw new DOMException("Full", "QuotaExceededError");
      write(key, value);
    };
    return saved;
  });
  expect(before).toContain(pictures[0]);
  await page.getByTestId("media-intake-file-input").setInputFiles(png(pictures[2]!));
  await expect(page.getByTestId("media-intake-error")).toContainText("媒体未保存");
  await expect(page.getByTestId("media-intake-notice")).toHaveCount(0);
  await expect(page.getByTestId("project-media-count")).toHaveText("1");
  expect(await page.evaluate(() => localStorage.getItem("zsx-projects-v1"))).toBe(before);
  await checkArchive(page, "A", [pictures[0]!]);
  await page.reload({ waitUntil: "networkidle" });
  await checkArchive(page, "A", [pictures[0]!]);
});
