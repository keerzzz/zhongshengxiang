import { readFileSync } from "node:fs";
import { deflateSync, inflateSync } from "node:zlib";
import { expect, test, type Page } from "@playwright/test";
import { ProjectSchema } from "@zsx/spec";
import { buildT17UmbrellaProject } from "../../../scripts/c-phase-c-fixtures.mjs";

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBytes = Buffer.from(type, "ascii");
  const body = Buffer.concat([typeBytes, data]);
  let crc = 0xffff_ffff;
  for (const byte of body) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb8_8320 : 0);
    }
  }
  const header = Buffer.alloc(4);
  header.writeUInt32BE(data.length, 0);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE((crc ^ 0xffff_ffff) >>> 0, 0);
  return Buffer.concat([header, body, checksum]);
}

function encodeRgbaPng(width: number, height: number, rgba: readonly number[]): string {
  expect(rgba).toHaveLength(width * height * 4);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const scanlines = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * (width * 4 + 1);
    scanlines[rowOffset] = 0;
    for (let x = 0; x < width * 4; x += 1) {
      scanlines[rowOffset + 1 + x] = rgba[y * width * 4 + x]!;
    }
  }
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(scanlines)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]).toString("base64");
}

const BASE_RGBA = [
  13, 37, 71, 0, 64, 29, 121, 128, 7, 203, 19, 64, 200, 11, 96, 255, 21, 91, 142, 255, 222, 51, 31,
  200, 18, 119, 209, 128, 94, 46, 177, 255, 33, 77, 191, 0, 140, 30, 90, 255, 210, 230, 10, 64, 49,
  118, 68, 255,
];
const BASE_PNG = encodeRgbaPng(4, 3, BASE_RGBA);
const REPLACEMENT_PNG = encodeRgbaPng(
  2,
  2,
  [245, 25, 100, 255, 14, 220, 240, 255, 245, 240, 20, 192, 8, 15, 245, 128],
);
const MASK_PNG = encodeRgbaPng(
  2,
  2,
  [0, 0, 0, 255, 255, 255, 255, 0, 30, 50, 70, 128, 120, 140, 160, 255],
);
// Read the exported file itself. A 2D canvas rounds both images through premultiplied alpha.
function readExportedRgba(uri: string) {
  const bytes = Buffer.from(uri.slice(uri.indexOf(",") + 1), "base64");
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  expect([...bytes.subarray(24, 29)]).toEqual([8, 6, 0, 0, 0]);
  const chunks: Buffer[] = [];
  for (let i = 8; i < bytes.length;) {
    const size = bytes.readUInt32BE(i);
    if (bytes.toString("ascii", i + 4, i + 8) === "IDAT")
      chunks.push(bytes.subarray(i + 8, i + 8 + size));
    i += size + 12;
  }
  const scanlines = inflateSync(Buffer.concat(chunks));
  const stride = width * 4 + 1;
  expect(scanlines.length).toBe(height * stride);
  const rgba: number[] = [];
  for (let i = 0; i < scanlines.length; i += stride) {
    const filter = scanlines[i]!;
    expect(filter).toBeLessThanOrEqual(4);
    for (let j = 1; j < stride; j++) {
      const left = j > 4 ? rgba[rgba.length - 4]! : 0;
      const up = rgba[rgba.length - width * 4] ?? 0;
      const corner = j > 4 ? (rgba[rgba.length - width * 4 - 4] ?? 0) : 0;
      const pa = Math.abs(up - corner);
      const pb = Math.abs(left - corner);
      const pc = Math.abs(left + up - 2 * corner);
      const paeth = pa <= pb && pa <= pc ? left : pb <= pc ? up : corner;
      const predictor = [0, left, up, Math.floor((left + up) / 2), paeth][filter]!;
      rgba.push((scanlines[i + j]! + predictor) & 255);
    }
  }
  return { width, height, rgba };
}

const MASK_ALPHA = [255, 0, 128, 255] as const;

function imageFile(name: string, base64: string) {
  return { name, mimeType: "image/png", buffer: Buffer.from(base64, "base64") };
}

async function importProject(page: Page, project: unknown) {
  await page.getByTestId("topbar-import-project-input").setInputFiles({
    name: "d2-synthetic-project.zsx.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(project), "utf8"),
  });
  await expect(page.getByTestId("studio-view")).toBeVisible();
}

async function downloadProject(page: Page) {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByTestId("export-download-archive").click(),
  ]);
  expect(await download.failure()).toBeNull();
  return JSON.parse(readFileSync(await download.path(), "utf8"));
}

function syntheticD2Project() {
  const project = buildT17UmbrellaProject();
  project.shots.forEach((shot: { finalized?: boolean; finalizedAt?: string }) => {
    delete shot.finalized;
    delete shot.finalizedAt;
  });
  project.shots[1]!.finalized = true;
  project.shots[1]!.finalizedAt = "2026-12-26T00:00:00.000Z";
  project.mediaAssets = [
    {
      id: "d2-synthetic-base",
      kind: "image",
      uri: `data:image/png;base64,${BASE_PNG}`,
      source: "embedded",
      origin: "file",
      slot: "reference",
      purpose: "self-created synthetic RGBA base fixture",
      license_status: "unknown",
    },
  ];
  return ProjectSchema.parse(project);
}

test.describe("D2/T20 production local image retake", () => {
  test("composites only in the local selected shot, invalidates stale previews, then saves and reopens from IndexedDB", async ({
    page,
  }) => {
    const errors: string[] = [];
    const modelRequests: string[] = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    page.on("request", (request) => {
      if (
        /api\.(openai|replicate|fal\.ai|runwayml|klingai)|generation|image-to-image/i.test(
          request.url(),
        )
      ) {
        modelRequests.push(request.url());
      }
    });

    await page.addInitScript(() => {
      const createImageBitmap = window.createImageBitmap.bind(window);
      Object.defineProperty(window, "createImageBitmap", {
        configurable: true,
        value: (...args: Parameters<typeof window.createImageBitmap>) =>
          new Promise<ImageBitmap>((resolve, reject) => {
            window.setTimeout(() => {
              void createImageBitmap(...args).then(resolve, reject);
            }, 1500);
          }),
      });
    });
    await page.goto("/");
    await importProject(page, syntheticD2Project());
    await expect(page.getByTestId("local-image-retake-panel")).toBeVisible();
    await page.getByTestId("shot-node-shot-2").first().click();
    await expect(page.getByTestId("local-retake-finalized")).toBeVisible();
    await expect(page.getByTestId("local-retake-save-btn")).toBeDisabled();
    await page.getByTestId("shot-node-shot-1").first().click();
    await page
      .getByTestId("local-retake-overlay-file")
      .setInputFiles(imageFile("replacement.png", REPLACEMENT_PNG));
    await page.getByTestId("local-retake-mask-file").setInputFiles(imageFile("mask.png", MASK_PNG));
    await page.getByTestId("local-retake-x").fill("0");
    await page.getByTestId("local-retake-opacity").fill("0.5");
    await page.getByTestId("local-retake-blend").selectOption("screen");

    await page.getByTestId("local-retake-preview-btn").click();
    await expect(page.getByTestId("local-retake-source-select")).toBeDisabled();
    await expect(page.getByTestId("local-retake-overlay-file")).toBeDisabled();
    await expect(page.getByTestId("local-retake-x")).toBeDisabled();
    await expect(page.getByTestId("local-retake-preview")).toBeVisible();
    await expect(page.getByTestId("local-retake-x")).toBeEnabled();
    await expect(page.getByTestId("local-retake-save-btn")).toBeDisabled();
    await page.getByTestId("local-retake-authorization").check();
    await expect(page.getByTestId("local-retake-save-btn")).toBeEnabled();
    await page.getByTestId("local-retake-y").fill("1");
    await expect(page.getByTestId("local-retake-preview")).toHaveCount(0);
    await expect(page.getByTestId("local-retake-save-btn")).toBeDisabled();
    await expect(page.getByTestId("local-retake-authorization")).not.toBeChecked();

    await page.getByTestId("local-retake-preview-btn").click();
    await expect(page.getByTestId("local-retake-preview")).toBeVisible();
    await page.getByTestId("local-retake-authorization").check();
    await page.getByTestId("local-retake-save-btn").click();
    await expect(page.getByTestId("local-retake-history")).toContainText("d2-retake:");
    await expect(page.getByTestId("local-retake-preview")).toHaveCount(0);
    await expect(page.getByTestId("local-retake-save-btn")).toBeDisabled();
    await page.getByTestId("studio-save-project-btn").click();
    await expect(page.getByTestId("studio-save-toast")).toBeVisible();

    await page.reload();
    await expect(page.getByTestId("studio-view")).toBeVisible();
    const activeImage = page.getByTestId("local-retake-active-image");
    const version = page.locator('[data-testid^="local-retake-version-"]').first();
    await expect(version).toBeDisabled();
    const savedVersion = await activeImage.getAttribute("src");
    expect(savedVersion).toBeTruthy();
    await page.getByTestId("local-retake-undo-btn").click();
    await expect(activeImage).toHaveAttribute("src", "data:image/png;base64," + BASE_PNG);
    await expect(version).toBeEnabled();
    await version.click();
    await expect(activeImage).toHaveAttribute("src", savedVersion!);
    await page.getByTestId("view-tab-export").click();
    const reopened = await downloadProject(page);
    const editedShot = reopened.shots.find((shot: { id: string }) => shot.id === "shot-1");
    const finalizedNeighbor = reopened.shots.find((shot: { id: string }) => shot.id === "shot-2");
    expect(editedShot.localImageRetakes).toHaveLength(1);
    expect(editedShot.activeLocalImageRetakes["d2-synthetic-base"]).toBe(
      editedShot.localImageRetakes[0].id,
    );
    expect(editedShot.localImageRetakes[0]).toMatchObject({
      sourceAssetId: "d2-synthetic-base",
      baseImageAssetId: "d2-synthetic-base",
      x: 0,
      y: 1,
      opacity: 0.5,
      blendMode: "screen",
      maskChannel: "alpha",
      processingAuthorizationConfirmed: true,
    });
    const savedBase = reopened.mediaAssets.find(
      (asset: { id: string }) => asset.id === editedShot.localImageRetakes[0].baseImageAssetId,
    );
    const savedOutput = reopened.mediaAssets.find(
      (asset: { id: string }) => asset.id === editedShot.localImageRetakes[0].outputAssetId,
    );
    expect(savedBase?.uri).toMatch(/^data:image\/png;base64,/);
    expect(savedOutput.uri).toBe(savedVersion);
    expect(savedOutput?.uri).toMatch(/^data:image\/png;base64,/);
    expect(savedBase.uri).toBe("data:image/png;base64," + BASE_PNG);
    const decoded = {
      base: { width: 4, height: 3, rgba: BASE_RGBA },
      output: readExportedRgba(savedOutput.uri),
    };
    expect(decoded.output.width).toBe(decoded.base.width);
    expect(decoded.output.height).toBe(decoded.base.height);
    const overlayWidth = 2;
    const overlayHeight = 2;
    let unchangedPixels = 0;
    let changedPixels = 0;
    for (let y = 0; y < decoded.base.height; y += 1) {
      for (let x = 0; x < decoded.base.width; x += 1) {
        const inOverlay = x >= 0 && x < overlayWidth && y >= 1 && y < 1 + overlayHeight;
        const maskAlpha = inOverlay ? MASK_ALPHA[(y - 1) * overlayWidth + x]! : 0;
        const offset = (y * decoded.base.width + x) * 4;
        const baseRgba = decoded.base.rgba.slice(offset, offset + 4);
        const outputRgba = decoded.output.rgba.slice(offset, offset + 4);
        if (!inOverlay || maskAlpha === 0) {
          expect(outputRgba, `unchanged pixel (${x}, ${y})`).toEqual(baseRgba);
          unchangedPixels += 1;
        } else {
          expect(outputRgba, `covered pixel (${x}, ${y})`).not.toEqual(baseRgba);
          changedPixels += 1;
        }
      }
    }
    expect(unchangedPixels).toBe(9);
    expect(changedPixels).toBe(3);
    expect(finalizedNeighbor.finalized).toBe(true);
    expect(finalizedNeighbor.localImageRetakes ?? []).toEqual([]);
    expect(
      reopened.mediaAssets.find(
        (asset: { id: string }) => asset.id === editedShot.localImageRetakes[0].outputAssetId,
      ),
    ).toMatchObject({
      kind: "image",
      source: "embedded",
      origin: "unknown",
      license_status: "unknown",
      mime_type: "image/png",
    });
    expect(modelRequests).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("invalidates an authorized preview on invalid, cleared and out-of-order file selections", async ({
    page,
  }) => {
    await page.goto("/");
    await importProject(page, syntheticD2Project());
    const overlay = page.getByTestId("local-retake-overlay-file");
    const mask = page.getByTestId("local-retake-mask-file");
    const preview = page.getByTestId("local-retake-preview-btn");
    const authorization = page.getByTestId("local-retake-authorization");
    const save = page.getByTestId("local-retake-save-btn");
    await mask.setInputFiles(imageFile("mask.png", MASK_PNG));
    await overlay.setInputFiles(imageFile("replacement.png", REPLACEMENT_PNG));
    await preview.click();
    await expect(page.getByTestId("local-retake-preview")).toBeVisible();
    await authorization.check();
    await expect(save).toBeEnabled();
    await overlay.setInputFiles(imageFile("corrupt.png", "AAAA"));
    await expect(page.getByTestId("local-retake-notice")).toContainText("PNG");
    await expect(save).toBeDisabled();
    await expect(authorization).not.toBeChecked();
    await expect(page.getByTestId("local-retake-preview")).toHaveCount(0);
    await expect(preview).toBeDisabled();
    await page.evaluate(() => {
      window.FileReader = class extends FileReader {
        override readAsDataURL(blob: Blob) {
          if (blob instanceof File && blob.name === "slow.png") {
            window.addEventListener(
              "read-old-file",
              () => {
                this.addEventListener("loadend", () => {
                  document.body.dataset.oldFileRead = "done";
                });
                super.readAsDataURL(blob);
              },
              { once: true },
            );
          } else super.readAsDataURL(blob);
        }
      };
    });
    await overlay.setInputFiles(imageFile("slow.png", REPLACEMENT_PNG));
    await overlay.setInputFiles(imageFile("still-corrupt.png", "AAAA"));
    await page.evaluate(() => window.dispatchEvent(new Event("read-old-file")));
    await expect(page.locator("body")).toHaveAttribute("data-old-file-read", "done");
    await expect(preview).toBeDisabled();
    await overlay.setInputFiles(imageFile("replacement.png", REPLACEMENT_PNG));
    await expect(preview).toBeEnabled();
    await mask.setInputFiles([]);
    await expect(preview).toBeDisabled();
  });

  test("does not load a remote historical output and can undo a broken binding", async ({
    page,
  }) => {
    const project = syntheticD2Project();
    const id = "d2-synthetic-base";
    const shot = project.shots[0]!;
    shot.localImageRetakes = [
      {
        id: "external-retake",
        createdAt: "2026-12-26T00:00:00.000Z",
        sourceAssetId: id,
        baseImageAssetId: id,
        overlayAssetId: id,
        maskAssetId: id,
        outputAssetId: "external",
        x: 0,
        y: 0,
        opacity: 1,
        blendMode: "normal",
        maskChannel: "alpha",
        colorSpace: "srgb-encoded-8bit",
        processingAuthorizationConfirmed: true,
      },
    ];
    shot.activeLocalImageRetakes = { [id]: "external-retake" };
    project.mediaAssets!.push({
      id: "external",
      kind: "image",
      uri: "https://example.invalid/retake.png",
      origin: "url",
    });
    const requests: string[] = [];
    await page.route("https://example.invalid/**", async (route) => {
      requests.push(route.request().url());
      await route.abort();
    });
    await page.goto("/");
    await importProject(page, project);
    await expect(page.getByTestId("local-retake-unavailable")).toBeVisible();
    await expect(page.getByTestId("local-retake-active-image")).toHaveCount(0);
    await page.getByTestId("local-retake-mask-file").setInputFiles(imageFile("mask.png", MASK_PNG));
    await page
      .getByTestId("local-retake-overlay-file")
      .setInputFiles(imageFile("overlay.png", REPLACEMENT_PNG));
    await expect(page.getByTestId("local-retake-preview-btn")).toBeDisabled();
    await page.getByTestId("local-retake-undo-btn").click();
    await expect(page.getByTestId("local-retake-preview-btn")).toBeEnabled();
    await page.getByTestId("local-retake-version-external-retake").click();
    await expect(page.getByTestId("local-retake-notice")).toContainText("source_not_local_png");
    await expect(page.getByTestId("local-retake-active-image")).toHaveAttribute(
      "src",
      "data:image/png;base64," + BASE_PNG,
    );
    expect(requests).toEqual([]);
    project.id = "d2-orphan-binding";
    delete shot.localImageRetakes;
    await importProject(page, project);
    await expect(page.getByTestId("local-retake-unavailable")).toBeVisible();
    await page.getByTestId("local-retake-undo-btn").click();
    await expect(page.getByTestId("local-retake-unavailable")).toHaveCount(0);
    await expect(page.getByTestId("local-retake-active-image")).toHaveAttribute(
      "src",
      "data:image/png;base64," + BASE_PNG,
    );
  });

  test("protects finalized retake dependencies and blocks cross-shot use after license revocation", async ({
    page,
  }) => {
    const project = syntheticD2Project();
    const source = project.mediaAssets![0]!;
    const output = encodeRgbaPng(1, 1, [18, 23, 92, 255]);
    project.mediaAssets!.push(
      { ...source, id: "overlay", uri: "data:image/png;base64," + REPLACEMENT_PNG },
      { ...source, id: "mask", uri: "data:image/png;base64," + MASK_PNG },
      { ...source, id: "output", uri: "data:image/png;base64," + output },
    );
    const finalized = project.shots[1]!;
    finalized.localImageRetakes = [
      {
        id: "first",
        createdAt: "2026-12-26T00:00:00.000Z",
        sourceAssetId: source.id,
        baseImageAssetId: source.id,
        overlayAssetId: "overlay",
        maskAssetId: "mask",
        outputAssetId: "output",
        x: 0,
        y: 0,
        opacity: 1,
        blendMode: "normal",
        maskChannel: "alpha",
        colorSpace: "srgb-encoded-8bit",
        processingAuthorizationConfirmed: true,
      },
    ];
    finalized.activeLocalImageRetakes = { [source.id]: "first" };
    await page.goto("/");
    await importProject(page, project);
    await page.getByTestId("view-tab-library").click();
    await page.getByTestId("l0-tab-PROJECT").click();
    for (const id of [source.id, "overlay", "mask", "output"]) {
      await expect(page.getByTestId("project-media-remove-" + id)).toBeDisabled();
    }
    await page.getByTestId("project-media-license-overlay").click();
    await page.getByRole("option", { name: "restricted", exact: true }).click();
    await expect(page.getByTestId("project-media-license-overlay")).toContainText("restricted");
    await page.getByTestId("view-tab-studio").click();
    await page.getByTestId("local-retake-source-select").selectOption("output");
    await expect(page.getByTestId("local-retake-unavailable")).toBeVisible();
    await expect(page.getByTestId("local-retake-active-image")).toHaveCount(0);
    await page.getByTestId("local-retake-source-select").selectOption(source.id);
    await page
      .getByTestId("local-retake-overlay-file")
      .setInputFiles(imageFile("output.png", output));
    await page.getByTestId("local-retake-mask-file").setInputFiles(imageFile("mask.png", MASK_PNG));
    await expect(page.getByTestId("local-retake-restricted-input")).toBeVisible();
    await expect(page.getByTestId("local-retake-preview-btn")).toBeDisabled();
    await page.getByTestId("view-tab-export").click();
    const saved = await downloadProject(page);
    expect(saved.shots[0].localImageRetakes).toBeUndefined();
    expect(saved.shots[1].localImageRetakes).toEqual(finalized.localImageRetakes);
    expect(saved.shots[1].finalized).toBe(true);
  });

  test("rejects a restricted base and corrupt local PNG bytes", async ({ page }) => {
    const project = syntheticD2Project();
    project.id = "d2-restricted-and-corrupt-project";
    project.mediaAssets![0]!.license_status = "restricted";
    project.shots[0]!.localImageRetakes = [
      {
        id: "d2-existing-retake",
        createdAt: "2026-12-26T00:00:00.000Z",
        sourceAssetId: "d2-synthetic-base",
        baseImageAssetId: "d2-synthetic-base",
        overlayAssetId: "d2-existing-overlay",
        maskAssetId: "d2-existing-mask",
        outputAssetId: "d2-existing-output",
        x: 0,
        y: 0,
        opacity: 1,
        blendMode: "normal",
        maskChannel: "alpha",
        colorSpace: "srgb-encoded-8bit",
        processingAuthorizationConfirmed: true,
      },
    ];
    project.shots[0]!.activeLocalImageRetakes = {
      "d2-synthetic-base": "d2-existing-retake",
    };
    await page.goto("/");
    await importProject(page, project);
    await expect(page.getByTestId("local-retake-restricted-source")).toBeVisible();
    await expect(page.getByTestId("local-retake-preview-btn")).toBeDisabled();
    await expect(page.getByTestId("local-retake-undo-btn")).toBeDisabled();
    await expect(page.getByTestId("local-retake-version-d2-existing-retake")).toBeDisabled();

    const unrestricted = syntheticD2Project();
    unrestricted.id = "d2-corrupt-input-project";
    await importProject(page, unrestricted);
    await page.getByTestId("local-retake-overlay-file").setInputFiles({
      name: "not-really-png.png",
      mimeType: "image/png",
      buffer: Buffer.from("<html>not a png</html>", "utf8"),
    });
    await expect(page.getByTestId("local-retake-notice")).toContainText("PNG");
    await expect(page.getByTestId("local-retake-preview-btn")).toBeDisabled();

    await page.getByTestId("local-retake-overlay-file").setInputFiles({
      name: "oversized.png",
      mimeType: "image/png",
      buffer: Buffer.alloc(5 * 1024 * 1024 + 1),
    });
    await expect(page.getByTestId("local-retake-notice")).toContainText("5 MiB");
    await expect(page.getByTestId("local-retake-preview-btn")).toBeDisabled();
  });
});
