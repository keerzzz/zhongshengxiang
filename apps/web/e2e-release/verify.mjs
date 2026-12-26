import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, expect } from "@playwright/test";

// Exercise the offline test fixtures without a web server or access to the network.
const out = resolve(process.argv[2] ?? "dist/verification");
const version = JSON.parse(readFileSync("package.json", "utf8")).version;
const sample = `${out}/snow-lanterns.zsx.json`;
const project = JSON.parse(readFileSync(sample, "utf8"));
const errors = [];
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, offline: true, colorScheme: "dark" });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  page.on("request", (request) => { if (/^https?:/.test(request.url())) errors.push(request.url()); });
  const open = (app) => page.goto(pathToFileURL(`${out}/zsx-${app}-v${version}.html`).href);
  const el = (id) => page.getByTestId(id);
  const capture = async (name) => {
    const dir = process.env.ZSX_E2E_SCREENSHOT_DIR;
    if (dir) await page.screenshot({ path: `${dir}/${name}.png`, animations: "disabled" });
  };
  await open("web");
  await el("topbar-import-project-input").setInputFiles(sample);
  await expect(el("studio-project-title")).toContainText(project.name.zh);
  await expect(el("shot-node-shot-3")).toBeVisible();
  await el("timeline-expand-toggle").click();
  await expect(el("timeline-clip-shot-3")).toBeVisible();
  await capture("web");
  await el("view-tab-export").click();
  await expect(page.locator('[data-testid^="export-shot-row-"]')).toHaveCount(3);
  const download = page.waitForEvent("download");
  await el("export-download-archive").click();
  const saved = await (await download).path();
  // A2 writes a media manifest on export. Derive expectations from the original
  // fixture bytes, so changed shots, extra fields or stale hashes still fail.
  const mediaManifest = project.shots.map((shot) => {
    const ownerId = shot.id + ":kf[0]";
    const bytes = Buffer.from(shot.keyframes[0].imageUri.split(",")[1], "base64");
    return {
      id: "shot_keyframe:" + ownerId + ":imageUri:0", ownerId, ownerKind: "shot_keyframe", field: "imageUri",
      purpose: "shot_keyframe", source: "embedded", relinkStatus: "portable", licenseStatus: "unknown",
      mediaKind: "image", mimeType: "image/png", detectedFormat: "png", hasMetadata: false,
      width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), sizeBytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
  });
  assert.deepEqual(JSON.parse(readFileSync(saved, "utf8")), { ...project, mediaManifest });
  console.log("Web preserved all three shots offline and verified the media manifest.");

  await page.setViewportSize({ width: 390, height: 844 });
  await open("mobile");
  await el("mobile-project-file-input").setInputFiles({
    name: "web.zsx.json", mimeType: "application/json", buffer: readFileSync(saved),
  });
  await expect(el("mobile-storyboard-list").locator("article")).toHaveCount(3);
  for (const shot of project.shots) {
    await expect(el(`mobile-shot-img-${shot.id}`)).toHaveJSProperty("naturalWidth", 360);
  }
  await capture("mobile-storyboard");
  await el("mobile-tab-preview").click();
  await el("timeline-expand-toggle").click();
  await expect(el("mobile-preview-media-img")).toHaveJSProperty("naturalWidth", 360);
  await expect(el("mobile-preview-timecode")).toHaveText("0.0s / 12.0s");
  await expect(page.locator('[data-testid^="resize-"]')).toHaveCount(0);
  await capture("mobile");
  await el("mobile-preview-play-toggle").click();
  for (const shot of project.shots) {
    await expect(el("mobile-preview-active-shot")).toHaveText(shot.name.zh, { timeout: 8000 });
  }
  await expect(el("mobile-preview-timecode")).toHaveText("12.0s / 12.0s", { timeout: 8000 });
  await capture("mobile-end");
  assert.deepEqual(errors, []);
  console.log("Mobile Web rendered all shots and completed the 12-second preview offline.");
} finally {
  await browser.close();
}
