import { describe, expect, it } from "vitest";
import { deflateSync } from "node:zlib";
import { MAX_PROJECT_ARCHIVE_BYTES, contentSha256OfDataUrl, type Project } from "@zsx/spec";
import { serializeProjectArchive } from "./platform-bridge.js";
import { createDefaultStudioProject } from "../store/local-project-store.js";
import {
  ImageRetakeError,
  compositeMaskedRgba,
  createLocalImageRetake,
  isRestrictedLocalPng,
  listShotLocalImageRetakes,
  resolveShotLocalImageRetakeUri,
  selectShotLocalImageRetake,
  type LocalImageRetakeSettings,
  type RgbaImage,
} from "./image-retake.js";

const PNG_A =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const PNG_B =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgcPgPAAGDAUDj26nXAAAAAElFTkSuQmCC";

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function syntheticPng(
  red: number,
  green: number,
  blue: number,
  alpha: number,
  depth: 8 | 16 = 8,
): string {
  const chunk = (type: string, payload: Uint8Array) => {
    const typeBytes = Buffer.from(type, "ascii");
    const body = Buffer.concat([typeBytes, Buffer.from(payload)]);
    const result = Buffer.alloc(body.byteLength + 8);
    result.writeUInt32BE(payload.byteLength, 0);
    body.copy(result, 4);
    result.writeUInt32BE(crc32(body), body.byteLength + 4);
    return result;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header.set([depth, 6, 0, 0, 0], 8);
  const pixel = [red, green, blue, alpha];
  const bytes = depth === 8 ? pixel : pixel.flatMap((channel) => [channel, channel]);
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.from([0, ...bytes]))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString("base64")}`;
}

const PNG_C = syntheticPng(48, 127, 213, 255);

function image(
  width: number,
  height: number,
  pixel: readonly [number, number, number, number],
): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let offset = 0; offset < data.length; offset += 4) data.set(pixel, offset);
  return { width, height, data };
}

function referenceBlend(
  base: readonly [number, number, number, number],
  overlay: readonly [number, number, number, number],
  maskAlpha: number,
  opacity: number,
  mode: LocalImageRetakeSettings["blendMode"],
): readonly [number, number, number, number] {
  const ab = base[3] / 255;
  const as = (overlay[3] / 255) * (maskAlpha / 255) * opacity;
  const ao = as + ab * (1 - as);
  const blend = (b: number, s: number) =>
    mode === "multiply"
      ? (b * s) / 255
      : mode === "screen"
        ? 255 - ((255 - b) * (255 - s)) / 255
        : s;
  const rgb = [0, 1, 2].map((channel) => {
    const cb = base[channel]! / 255;
    const cs = overlay[channel]! / 255;
    const premultiplied =
      as * (1 - ab) * cs +
      as * ab * (blend(base[channel]!, overlay[channel]!) / 255) +
      (1 - as) * ab * cb;
    return ao === 0 ? base[channel]! : Math.round((premultiplied / ao) * 255);
  });
  return [rgb[0]!, rgb[1]!, rgb[2]!, Math.round(ao * 255)];
}

describe("D2/T20 local RGBA compositing", () => {
  it("uses the straight-alpha source-over blend formula for all alpha and blend-mode edges", () => {
    const baseAlphas = [0, 128, 255];
    const overlayAlphas = [0, 128, 255];
    const maskAlphas = [0, 128, 255];
    const opacities = [0, 0.5, 1];
    const blendModes = ["normal", "multiply", "screen"] as const;
    for (const baseAlpha of baseAlphas) {
      for (const overlayAlpha of overlayAlphas) {
        for (const maskAlpha of maskAlphas) {
          for (const opacity of opacities) {
            for (const blendMode of blendModes) {
              const basePixel: [number, number, number, number] = [70, 150, 220, baseAlpha];
              const overlayPixel: [number, number, number, number] = [220, 80, 20, overlayAlpha];
              const base = image(1, 1, basePixel);
              const result = compositeMaskedRgba(
                base,
                image(1, 1, overlayPixel),
                image(1, 1, [255, 255, 255, maskAlpha]),
                {
                  x: 0,
                  y: 0,
                  opacity,
                  blendMode,
                },
              );
              expect([...result.data]).toEqual(
                referenceBlend(basePixel, overlayPixel, maskAlpha, opacity, blendMode),
              );
            }
          }
        }
      }
    }
  });

  it("preserves every outside RGBA byte, applies integer position and keeps zero-coverage pixels exact", () => {
    const base = {
      width: 3,
      height: 2,
      data: new Uint8ClampedArray([
        1, 2, 3, 0, 11, 12, 13, 128, 21, 22, 23, 255, 31, 32, 33, 64, 41, 42, 43, 200, 51, 52, 53,
        255,
      ]),
    };
    const overlay = {
      width: 2,
      height: 2,
      data: new Uint8ClampedArray([
        250, 20, 30, 255, 250, 20, 30, 255, 250, 20, 30, 255, 250, 20, 30, 255,
      ]),
    };
    const mask = {
      width: 2,
      height: 2,
      data: new Uint8ClampedArray([0, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 128, 0, 0, 0, 255]),
    };
    const result = compositeMaskedRgba(base, overlay, mask, {
      x: 1,
      y: 0,
      opacity: 0.5,
      blendMode: "normal",
    });
    expect(result.data.slice(0, 4)).toEqual(base.data.slice(0, 4));
    expect(result.data.slice(4, 8)).not.toEqual(base.data.slice(4, 8));
    expect(result.data.slice(8, 12)).toEqual(base.data.slice(8, 12));
    expect(result.data.slice(12, 16)).toEqual(base.data.slice(12, 16));
    expect(result.data.slice(16, 20)).not.toEqual(base.data.slice(16, 20));
    expect(result.data.slice(20, 24)).not.toEqual(base.data.slice(20, 24));
  });

  it("rejects empty dimensions, malformed buffers, mismatched masks and invalid positions or opacity", () => {
    const valid = image(1, 1, [1, 2, 3, 255]);
    expect(() =>
      compositeMaskedRgba({ ...valid, width: 0 }, valid, valid, {
        x: 0,
        y: 0,
        opacity: 1,
        blendMode: "normal",
      }),
    ).toThrowError(ImageRetakeError);
    expect(() =>
      compositeMaskedRgba({ ...valid, data: new Uint8ClampedArray(3) }, valid, valid, {
        x: 0,
        y: 0,
        opacity: 1,
        blendMode: "normal",
      }),
    ).toThrowError(ImageRetakeError);
    expect(() =>
      compositeMaskedRgba(valid, valid, image(2, 1, [0, 0, 0, 255]), {
        x: 0,
        y: 0,
        opacity: 1,
        blendMode: "normal",
      }),
    ).toThrowError(/mask_size_mismatch/);
    expect(() =>
      compositeMaskedRgba(valid, valid, valid, { x: 0.5, y: 0, opacity: 1, blendMode: "normal" }),
    ).toThrowError(/invalid_settings/);
    expect(() =>
      compositeMaskedRgba(valid, valid, valid, { x: 0, y: 0, opacity: 1.01, blendMode: "normal" }),
    ).toThrowError(/invalid_settings/);
  });
});

describe("D2/T20 local retake project lineage", () => {
  function projectWithSyntheticSource(): Project {
    const base = createDefaultStudioProject();
    return {
      ...base,
      id: "d2-local-project",
      mediaAssets: [
        {
          id: "synthetic-base",
          kind: "image" as const,
          uri: PNG_A,
          source: "embedded" as const,
          origin: "file" as const,
          slot: "reference" as const,
          license_status: "verified" as const,
          license_verified: true,
        },
      ],
    };
  }

  function saveVersion(
    project: Project,
    outputPngDataUrl = PNG_C,
    shotId = project.shots[0]!.id,
    sourceAssetId = "synthetic-base",
    overlayPngDataUrl = PNG_B,
  ) {
    return createLocalImageRetake({
      project,
      shotId,
      sourceAssetId,
      overlayPngDataUrl,
      maskPngDataUrl: syntheticPng(0, 0, 0, 128),
      outputPngDataUrl,
      settings: { x: 0, y: 0, opacity: 1, blendMode: "normal" },
      processingAuthorizationConfirmed: true,
      createdAt: "2026-12-26T00:00:00.000Z",
    });
  }

  function savedVersion(project = projectWithSyntheticSource(), output = PNG_C) {
    const result = saveVersion(project, output);
    if (!result.ok) throw new Error(result.code);
    return result;
  }

  function selectVersion(project: Project, retakeId: string | null) {
    return selectShotLocalImageRetake({
      project,
      shotId: project.shots[0]!.id,
      sourceAssetId: "synthetic-base",
      retakeId,
    });
  }

  it.each(["missing", "restricted", "remote", "invalid PNG", "wrong type", "16-bit"])(
    "rejects an active output (%s) without silently substituting the original, but permits undo",
    (problem) => {
      const { project, retake } = savedVersion();
      const source = project.mediaAssets![0]!;
      const output = project.mediaAssets!.find((asset) => asset.id === retake.outputAssetId)!;
      if (problem === "restricted") output.license_status = "restricted";
      if (problem === "missing")
        project.mediaAssets = project.mediaAssets!.filter((asset) => asset !== output);
      if (problem === "remote") output.uri = "https://example.invalid/retake.png";
      if (problem === "invalid PNG") output.uri = "data:image/png;base64,YWJj";
      if (problem === "wrong type") output.kind = "video";
      if (problem === "16-bit") output.uri = syntheticPng(67, 82, 71, 255, 16);
      const snapshot = structuredClone(project);
      expect(resolveShotLocalImageRetakeUri(project, project.shots[0]!, source)).toBe("");
      expect(saveVersion(project).ok).toBe(false);
      expect(selectVersion(project, retake.id).ok).toBe(false);
      expect(project).toEqual(snapshot);
      const undone = selectVersion(project, null);
      if (!undone.ok) throw new Error(undone.code);
      expect(resolveShotLocalImageRetakeUri(undone.project, undone.project.shots[0]!, source)).toBe(
        PNG_A,
      );
      expect(selectVersion(undone.project, retake.id).ok).toBe(false);
      expect(undone.project.shots[0]!.localImageRetakes).toEqual([retake]);
    },
  );

  it.each(["missing", "restricted", "remote"])(
    "does not use a stale snapshot of a %s source",
    (problem) => {
      const { project, retake } = savedVersion();
      const source = { ...project.mediaAssets![0]! };
      if (problem === "restricted") project.mediaAssets![0]!.license_status = "restricted";
      if (problem === "missing") project.mediaAssets!.shift();
      if (problem === "remote") project.mediaAssets![0]!.uri = "https://example.invalid/source.png";
      expect(resolveShotLocalImageRetakeUri(project, project.shots[0]!, source)).toBe("");
      expect(saveVersion(project).ok).toBe(false);
      expect(selectVersion(project, retake.id).ok).toBe(false);
      expect(selectVersion(project, null).ok).toBe(false);
    },
  );

  it("inherits the actual base license and rejects revoked or inconsistent ancestor records", () => {
    const first = savedVersion();
    first.project.mediaAssets!.find(
      (asset) => asset.id === first.retake.outputAssetId,
    )!.license_status = "unverified";
    const { project, retake } = savedVersion(first.project, syntheticPng(12, 45, 80, 255));
    expect(retake.parentRetakeId).toBe(first.retake.id);
    expect(retake.baseImageAssetId).toBe(first.retake.outputAssetId);
    expect(
      project.mediaAssets!.find((asset) => asset.id === retake.outputAssetId)!.license_status,
    ).toBe("unverified");
    const shot = project.shots[0]!;
    const source = project.mediaAssets![0]!;
    const parent = shot.localImageRetakes![0]!;
    const child = shot.localImageRetakes![1]!;
    const base = project.mediaAssets!.find((asset) => asset.id === child.baseImageAssetId)!;
    expect(resolveShotLocalImageRetakeUri(project, shot, source)).toBe(
      syntheticPng(12, 45, 80, 255),
    );
    base.license_status = "restricted";
    expect(resolveShotLocalImageRetakeUri(project, shot, source)).toBe("");
    expect(selectVersion(project, child.id).ok).toBe(false);
    expect(saveVersion(project).ok).toBe(false);
    base.license_status = "unverified";
    child.baseImageAssetId = source.id;
    expect(selectVersion(project, child.id).ok).toBe(false);
    child.baseImageAssetId = parent.outputAssetId;
    parent.parentRetakeId = child.id;
    parent.baseImageAssetId = child.outputAssetId;
    expect(selectVersion(project, child.id).ok).toBe(false);
    expect(selectVersion(project, null).ok).toBe(true);
  });

  it("rejects a dangling or cross-source active pointer and can reset it", () => {
    const { project, retake } = savedVersion();
    const shot = project.shots[0]!;
    const source = project.mediaAssets![0]!;
    shot.activeLocalImageRetakes![source.id] = "missing";
    expect(resolveShotLocalImageRetakeUri(project, shot, source)).toBe("");
    expect(saveVersion(project)).toEqual({ ok: false, code: "record_missing" });
    shot.activeLocalImageRetakes![source.id] = retake.id;
    shot.localImageRetakes![0]!.sourceAssetId = "different";
    expect(resolveShotLocalImageRetakeUri(project, shot, source)).toBe("");
    expect(saveVersion(project)).toEqual({ ok: false, code: "record_missing" });
    expect(selectVersion(project, null).ok).toBe(true);
  });

  it("does not reuse remote media based on declared digest or reimport restricted bytes in another slot", () => {
    const project = projectWithSyntheticSource();
    const asset = project.mediaAssets![0]!;
    project.mediaAssets!.push({
      ...asset,
      id: "remote",
      uri: "https://example.invalid/other.png",
      sha256: contentSha256OfDataUrl(PNG_B),
    });
    expect(saveVersion(project).ok).toBe(false);
    project.mediaAssets!.pop();
    project.mediaAssets!.push({
      ...asset,
      id: "restricted",
      uri: PNG_B,
      slot: "style",
      license_status: "restricted",
    });
    expect(saveVersion(project)).toEqual({ ok: false, code: "input_restricted" });
  });

  it("keeps B1 records distinct if the original replacement moves to another slot", () => {
    const first = savedVersion();
    first.project.mediaAssets!.find((asset) => asset.id === first.retake.overlayAssetId)!.slot =
      "style";
    const { project, retake } = savedVersion(first.project);
    expect(retake.overlayAssetId).not.toBe(first.retake.overlayAssetId);
    expect(project.mediaAssets!.find((asset) => asset.id === retake.overlayAssetId)?.slot).toBe(
      "reference",
    );
    expect(
      project.mediaAssets!.find((asset) => asset.id === first.retake.overlayAssetId)?.slot,
    ).toBe("style");
  });

  it("preserves sparse imported version IDs and their parent references", () => {
    const first = savedVersion();
    const shot = first.project.shots[0]!;
    const importedId = first.retake.id.replace(/:1$/, ":2");
    shot.localImageRetakes![0]!.id = importedId;
    shot.activeLocalImageRetakes![first.retake.sourceAssetId] = importedId;
    const { project, retake } = savedVersion(first.project, syntheticPng(1, 2, 3, 255));
    expect(retake.id).not.toBe(importedId);
    expect(retake.parentRetakeId).toBe(importedId);
    expect(selectVersion(project, importedId).ok).toBe(true);
    expect(selectVersion(project, retake.id).ok).toBe(true);
  });

  it("applies restrictions across upload slots even when the same PNG has a different data URL", () => {
    const project = projectWithSyntheticSource();
    project.mediaAssets!.push({
      ...project.mediaAssets![0]!,
      id: "restricted-style",
      slot: "style",
      license_status: "restricted",
      uri: PNG_B.replace(";base64,", ";charset=binary;base64,"),
    });
    expect(isRestrictedLocalPng(project, PNG_B)).toBe(true);
    expect(isRestrictedLocalPng(project, PNG_C)).toBe(false);
    expect(saveVersion(project)).toEqual({ ok: false, code: "input_restricted" });
  });

  it("propagates revoked inputs across shots, slots and transitive outputs in any order", () => {
    const first = savedVersion();
    const secondPng = syntheticPng(96, 2, 25, 225);
    const project = first.project;
    const secondSource = {
      ...project.mediaAssets!.find((asset) => asset.id === first.retake.outputAssetId)!,
      id: "copied-to-style",
      slot: "style" as const,
    };
    project.mediaAssets!.push(secondSource);
    const second = saveVersion(project, secondPng, project.shots[1]!.id, secondSource.id, PNG_A);
    if (!second.ok) throw new Error(second.code);
    const revoked = second.project;
    revoked.shots[0]!.finalized = true;
    revoked.shots.reverse();
    const fresh = revoked.shots[0]!;
    const original = revoked.mediaAssets![0]!;
    revoked.mediaAssets!.find((asset) => asset.id === first.retake.overlayAssetId)!.license_status =
      "restricted";
    const snapshot = structuredClone(revoked);
    for (const [id, png] of [
      [first.retake.outputAssetId, PNG_C],
      [second.retake.outputAssetId, secondPng],
    ] as const) {
      const output = revoked.mediaAssets!.find((asset) => asset.id === id)!;
      expect(isRestrictedLocalPng(revoked, png)).toBe(true);
      expect(resolveShotLocalImageRetakeUri(revoked, fresh, output)).toBe("");
      expect(saveVersion(revoked, PNG_A, fresh.id, id, PNG_A)).toEqual({
        ok: false,
        code: "source_restricted",
      });
      expect(saveVersion(revoked, PNG_A, fresh.id, original.id, png)).toEqual({
        ok: false,
        code: "input_restricted",
      });
      expect(saveVersion(revoked, png, fresh.id, original.id, PNG_A)).toEqual({
        ok: false,
        code: "input_restricted",
      });
    }
    expect(isRestrictedLocalPng(revoked, PNG_A)).toBe(false);
    expect(revoked).toEqual(snapshot);
  });

  it("permits explicit undo when B1 deduplicated an unchanged output against the original", () => {
    const source = projectWithSyntheticSource();
    source.mediaAssets![0]!.sha256 = contentSha256OfDataUrl(PNG_A);
    const { project, retake } = savedVersion(source, PNG_A);
    expect(retake.outputAssetId).toBe(retake.sourceAssetId);
    project.mediaAssets!.find((asset) => asset.id === retake.maskAssetId)!.license_status =
      "restricted";
    expect(isRestrictedLocalPng(project, PNG_A)).toBe(false);
    expect(selectVersion(project, retake.id).ok).toBe(false);
    const undone = selectVersion(project, null);
    if (!undone.ok) throw new Error(undone.code);
    expect(
      resolveShotLocalImageRetakeUri(
        undone.project,
        undone.project.shots[0]!,
        undone.project.mediaAssets![0]!,
      ),
    ).toBe(PNG_A);
  });

  it.each(["shot", "media", "retake"])(
    "rejects ambiguous %s IDs before resolving or writing a version",
    (kind) => {
      const { project, retake } = savedVersion();
      const shot = project.shots[0]!;
      const source = project.mediaAssets![0]!;
      if (kind === "shot") project.shots.push({ ...shot, finalized: true });
      if (kind === "media") project.mediaAssets!.push({ ...source, uri: PNG_C });
      if (kind === "retake") shot.localImageRetakes!.push({ ...retake, outputAssetId: source.id });
      const snapshot = structuredClone(project);
      expect(resolveShotLocalImageRetakeUri(project, shot, source)).toBe("");
      expect(saveVersion(project)).toEqual({ ok: false, code: "invalid_project" });
      expect(selectVersion(project, retake.id)).toEqual({ ok: false, code: "invalid_project" });
      expect(project).toEqual(snapshot);
    },
  );

  it("uses the actual UTF-8 archive limit for saves and version selection, including equality", () => {
    const source = projectWithSyntheticSource();
    source.name = "临界大小";
    const { project, retake } = savedVersion(source);
    source.name += "x".repeat(
      MAX_PROJECT_ARCHIVE_BYTES - Buffer.byteLength(serializeProjectArchive(project)),
    );
    const exact = savedVersion(source);
    expect(Buffer.byteLength(serializeProjectArchive(exact.project))).toBe(
      MAX_PROJECT_ARCHIVE_BYTES,
    );
    source.name += "x";
    const rejected = saveVersion(source);
    expect(rejected.ok ? "accepted" : rejected.code).toBe("project_too_large");
    expect(source.mediaAssets).toHaveLength(1);
    const undone = selectVersion(exact.project, null);
    if (!undone.ok) throw new Error(undone.code);
    undone.project.name = source.name;
    const selected = selectVersion(undone.project, retake.id);
    expect(selected.ok ? "accepted" : selected.code).toBe("project_too_large");
    expect(undone.project.shots[0]!.activeLocalImageRetakes).toEqual({});
  }, 30000);

  it("records local files and output through B1, keeps processing authorization separate from license, and supports persistent undo and redo", () => {
    const project = projectWithSyntheticSource();
    const shotId = project.shots[0]!.id;
    const failedAuthorization = createLocalImageRetake({
      project,
      shotId,
      sourceAssetId: "synthetic-base",
      overlayPngDataUrl: PNG_B,
      maskPngDataUrl: PNG_A,
      outputPngDataUrl: PNG_C,
      settings: { x: 1, y: 0, opacity: 0.5, blendMode: "screen" },
      processingAuthorizationConfirmed: false,
      createdAt: "2026-12-26T00:00:00.000Z",
    });
    expect(failedAuthorization).toEqual({ ok: false, code: "authorization_required" });
    expect(project.mediaAssets).toHaveLength(1);

    const created = createLocalImageRetake({
      project,
      shotId,
      sourceAssetId: "synthetic-base",
      overlayPngDataUrl: PNG_B,
      maskPngDataUrl: PNG_A,
      outputPngDataUrl: PNG_C,
      settings: { x: 1, y: 0, opacity: 0.5, blendMode: "screen" },
      processingAuthorizationConfirmed: true,
      createdAt: "2026-12-26T00:00:00.000Z",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.project.shots[0]?.localImageRetakes).toEqual([created.retake]);
    expect(created.retake.overlayAssetId).not.toBe("");
    expect(created.retake.maskAssetId).not.toBe("");
    expect(
      created.project.mediaAssets?.find((asset) => asset.id === created.retake.outputAssetId),
    ).toMatchObject({
      source: "embedded",
      origin: "unknown",
      license_status: "unknown",
    });
    expect(
      created.project.mediaAssets?.find((asset) => asset.id === created.retake.outputAssetId),
    ).not.toHaveProperty("license_verified");
    expect(created.retake.baseImageAssetId).toBe("synthetic-base");
    expect(
      resolveShotLocalImageRetakeUri(
        created.project,
        created.project.shots[0]!,
        created.project.mediaAssets![0]!,
      ),
    ).toBe(PNG_C);

    const undone = selectShotLocalImageRetake({
      project: created.project,
      shotId,
      sourceAssetId: "synthetic-base",
      retakeId: null,
    });
    expect(undone.ok).toBe(true);
    if (!undone.ok) return;
    expect(
      resolveShotLocalImageRetakeUri(
        undone.project,
        undone.project.shots[0]!,
        undone.project.mediaAssets![0]!,
      ),
    ).toBe(PNG_A);
    expect(undone.project.shots[0]?.localImageRetakes).toHaveLength(1);

    const redone = selectShotLocalImageRetake({
      project: undone.project,
      shotId,
      sourceAssetId: "synthetic-base",
      retakeId: created.retake.id,
    });
    expect(redone.ok).toBe(true);
    if (redone.ok) {
      expect(
        resolveShotLocalImageRetakeUri(
          redone.project,
          redone.project.shots[0]!,
          redone.project.mediaAssets![0]!,
        ),
      ).toBe(PNG_C);
      expect(listShotLocalImageRetakes(redone.project, shotId, "synthetic-base")).toHaveLength(1);
    }
  });

  it("reuses a B1 media record by byte hash when the output is identical to the overlay", () => {
    const project = projectWithSyntheticSource();
    const created = createLocalImageRetake({
      project,
      shotId: project.shots[0]!.id,
      sourceAssetId: "synthetic-base",
      overlayPngDataUrl: PNG_B,
      maskPngDataUrl: PNG_A,
      outputPngDataUrl: PNG_B,
      settings: { x: 0, y: 0, opacity: 1, blendMode: "normal" },
      processingAuthorizationConfirmed: true,
      createdAt: "2026-12-26T00:00:01.000Z",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.retake.outputAssetId).toBe(created.retake.overlayAssetId);
    expect(
      created.project.mediaAssets?.filter((asset) => asset.id === created.retake.overlayAssetId),
    ).toHaveLength(1);
  });

  it("refuses finalized shots and does not change other shots when saving a selected shot", () => {
    const project = projectWithSyntheticSource();
    const [target, neighbor] = project.shots;
    const finalized = {
      ...project,
      shots: [
        { ...target!, finalized: true, assetVersions: { "synthetic-base": "before" } },
        { ...neighbor!, assetVersions: { "synthetic-base": "neighbor-version" } },
      ],
    };
    const rejected = createLocalImageRetake({
      project: finalized,
      shotId: target!.id,
      sourceAssetId: "synthetic-base",
      overlayPngDataUrl: PNG_B,
      maskPngDataUrl: PNG_A,
      outputPngDataUrl: PNG_B,
      settings: { x: 0, y: 0, opacity: 1, blendMode: "normal" },
      processingAuthorizationConfirmed: true,
      createdAt: "2026-12-26T00:00:00.000Z",
    });
    expect(rejected).toEqual({ ok: false, code: "shot_finalized" });
    expect(finalized.shots[1]?.assetVersions).toEqual({ "synthetic-base": "neighbor-version" });
  });

  it("cannot use processing authorization to override a restricted base asset", () => {
    const project = projectWithSyntheticSource();
    project.mediaAssets![0]!.license_status = "restricted";
    const rejected = createLocalImageRetake({
      project,
      shotId: project.shots[0]!.id,
      sourceAssetId: "synthetic-base",
      overlayPngDataUrl: PNG_B,
      maskPngDataUrl: PNG_A,
      outputPngDataUrl: PNG_C,
      settings: { x: 0, y: 0, opacity: 1, blendMode: "normal" },
      processingAuthorizationConfirmed: true,
      createdAt: "2026-12-26T00:00:02.000Z",
    });
    expect(rejected).toEqual({ ok: false, code: "source_restricted" });
    expect(project.mediaAssets).toHaveLength(1);
  });
});
