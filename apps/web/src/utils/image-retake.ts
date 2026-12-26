import {
  MAX_PROJECT_ARCHIVE_BYTES,
  ProjectSchema,
  contentSha256OfDataUrl,
  decodeDataUrlBytes,
  utf8ByteLength,
  type Project,
  type ReferenceAsset,
  type Shot,
  type ShotLocalImageRetake,
} from "@zsx/spec";
import { addProjectMediaAsset, evaluateLocalMediaIntake } from "./media-intake.js";

export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

export type RetakeBlendMode = "normal" | "multiply" | "screen";

export interface LocalImageRetakeSettings {
  readonly x: number;
  readonly y: number;
  readonly opacity: number;
  readonly blendMode: RetakeBlendMode;
}

export interface LocalImageRetakeDigests {
  readonly overlaySha256?: string | undefined;
  readonly maskSha256?: string | undefined;
}

export type ImageRetakeErrorCode =
  | "invalid_dimensions"
  | "invalid_buffer"
  | "mask_size_mismatch"
  | "invalid_settings"
  | "shot_missing"
  | "shot_finalized"
  | "source_missing"
  | "source_restricted"
  | "input_restricted"
  | "source_not_local_png"
  | "input_not_local_png"
  | "output_not_local_png"
  | "authorization_required"
  | "project_too_large"
  | "record_missing"
  | "invalid_project";

export class ImageRetakeError extends Error {
  readonly code: ImageRetakeErrorCode;

  constructor(code: ImageRetakeErrorCode) {
    super(code);
    this.name = "ImageRetakeError";
    this.code = code;
  }
}

function assertImage(image: RgbaImage): void {
  if (
    !Number.isSafeInteger(image.width) ||
    !Number.isSafeInteger(image.height) ||
    image.width <= 0 ||
    image.height <= 0
  ) {
    throw new ImageRetakeError("invalid_dimensions");
  }
  if (
    !(image.data instanceof Uint8ClampedArray) ||
    image.data.length !== image.width * image.height * 4
  ) {
    throw new ImageRetakeError("invalid_buffer");
  }
}

function blendChannel(base: number, source: number, mode: RetakeBlendMode): number {
  if (mode === "multiply") return base * source;
  if (mode === "screen") return 1 - (1 - base) * (1 - source);
  return source;
}

/**
 * Composites an explicit alpha mask over an RGBA base image. RGB channels use
 * straight-alpha 8-bit sRGB values. Mask and overlay alpha combine with the
 * requested opacity. Zero-coverage and out-of-canvas pixels remain byte-exact.
 */
export function compositeMaskedRgba(
  base: RgbaImage,
  overlay: RgbaImage,
  mask: RgbaImage,
  settings: LocalImageRetakeSettings,
): RgbaImage {
  assertImage(base);
  assertImage(overlay);
  assertImage(mask);
  if (mask.width !== overlay.width || mask.height !== overlay.height) {
    throw new ImageRetakeError("mask_size_mismatch");
  }
  if (
    !Number.isSafeInteger(settings.x) ||
    !Number.isSafeInteger(settings.y) ||
    !Number.isFinite(settings.opacity) ||
    settings.opacity < 0 ||
    settings.opacity > 1 ||
    !["normal", "multiply", "screen"].includes(settings.blendMode)
  ) {
    throw new ImageRetakeError("invalid_settings");
  }

  const data = new Uint8ClampedArray(base.data);
  for (let overlayY = 0; overlayY < overlay.height; overlayY += 1) {
    const baseY = overlayY + settings.y;
    if (baseY < 0 || baseY >= base.height) continue;
    for (let overlayX = 0; overlayX < overlay.width; overlayX += 1) {
      const baseX = overlayX + settings.x;
      if (baseX < 0 || baseX >= base.width) continue;

      const overlayOffset = (overlayY * overlay.width + overlayX) * 4;
      const maskAlpha = mask.data[overlayOffset + 3]! / 255;
      const sourceAlpha = overlay.data[overlayOffset + 3]! / 255;
      const sourceCoverage = maskAlpha * sourceAlpha * settings.opacity;
      if (sourceCoverage === 0) continue;

      const baseOffset = (baseY * base.width + baseX) * 4;
      const baseAlpha = base.data[baseOffset + 3]! / 255;
      const outputAlpha = sourceCoverage + baseAlpha * (1 - sourceCoverage);
      for (let channel = 0; channel < 3; channel += 1) {
        const baseChannel = base.data[baseOffset + channel]! / 255;
        const sourceChannel = overlay.data[overlayOffset + channel]! / 255;
        const blended = blendChannel(baseChannel, sourceChannel, settings.blendMode);
        const premultiplied =
          sourceCoverage * (1 - baseAlpha) * sourceChannel +
          sourceCoverage * baseAlpha * blended +
          (1 - sourceCoverage) * baseAlpha * baseChannel;
        data[baseOffset + channel] =
          outputAlpha === 0
            ? base.data[baseOffset + channel]!
            : (premultiplied / outputAlpha) * 255;
      }
      data[baseOffset + 3] = outputAlpha * 255;
    }
  }
  return { width: base.width, height: base.height, data };
}

function currentShot(project: Project, shotId: string): Shot {
  const shot = project.shots.find((item) => item.id === shotId);
  if (!shot) throw new ImageRetakeError("shot_missing");
  if (shot.finalized) throw new ImageRetakeError("shot_finalized");
  return shot;
}

function localPngBytes(uri: string | undefined): Uint8Array | undefined {
  const decoded = decodeDataUrlBytes(uri);
  return decoded?.mimeType === "image/png" ? decoded.bytes : undefined;
}

function licenseStatus(
  asset: ReferenceAsset,
): "unknown" | "verified" | "unverified" | "restricted" {
  if (asset.license_status) return asset.license_status;
  return asset.license_verified === true ? "verified" : "unknown";
}

function combinedLicenseStatus(
  assets: readonly ReferenceAsset[],
): "unknown" | "verified" | "unverified" | "restricted" {
  const statuses = assets.map(licenseStatus);
  if (statuses.includes("restricted")) return "restricted";
  if (statuses.includes("unverified")) return "unverified";
  if (statuses.every((status) => status === "verified")) return "verified";
  return "unknown";
}

function addLocalPng(
  project: Project,
  input: {
    readonly uri: string;
    readonly id: string;
    readonly purpose: string;
    readonly origin: "file" | "unknown";
    readonly licenseStatus: "unknown" | "verified" | "unverified" | "restricted";
  },
): { readonly project: Project; readonly asset: ReferenceAsset } {
  const bytes = localPngBytes(input.uri);
  if (!bytes) throw new ImageRetakeError("input_not_local_png");
  const evaluated = evaluateLocalMediaIntake({
    uri: input.uri,
    mimeType: "image/png",
    sizeBytes: bytes.byteLength,
    expectedMimeType: "image/png",
    origin: input.origin,
    assetSlot: "reference",
    licenseStatus: input.licenseStatus,
    maxBytes: 5 * 1024 * 1024,
  });
  if (!evaluated.ok || !evaluated.candidate) throw new ImageRetakeError("input_not_local_png");
  const added = addProjectMediaAsset(project, evaluated.candidate, { id: input.id, version: "v1" });
  if (added.asset.license_status === "restricted") throw new ImageRetakeError("input_restricted");
  return { project: added.project, asset: added.asset };
}

export function listShotLocalImageRetakes(
  project: Project,
  shotId: string,
  sourceAssetId: string,
): ShotLocalImageRetake[] {
  return (project.shots.find((shot) => shot.id === shotId)?.localImageRetakes ?? [])
    .filter((retake) => retake.sourceAssetId === sourceAssetId)
    .slice()
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

/** Resolves the active local retake output or the original B1 media asset URI. */
export function resolveShotLocalImageRetakeUri(
  project: Project,
  shot: Shot,
  sourceAsset: ReferenceAsset,
): string {
  const activeId = shot.activeLocalImageRetakes?.[sourceAsset.id];
  const active = shot.localImageRetakes?.find(
    (retake) => retake.id === activeId && retake.sourceAssetId === sourceAsset.id,
  );
  return active
    ? (project.mediaAssets?.find((asset) => asset.id === active.outputAssetId)?.uri ??
        sourceAsset.uri)
    : sourceAsset.uri;
}

export function createLocalImageRetake(input: {
  readonly project: Project;
  readonly shotId: string;
  readonly sourceAssetId: string;
  readonly overlayPngDataUrl: string;
  readonly maskPngDataUrl: string;
  readonly outputPngDataUrl: string;
  readonly settings: LocalImageRetakeSettings;
  readonly processingAuthorizationConfirmed: boolean;
  readonly createdAt: string;
}):
  | { readonly ok: true; readonly project: Project; readonly retake: ShotLocalImageRetake }
  | { readonly ok: false; readonly code: ImageRetakeErrorCode } {
  try {
    const shot = currentShot(input.project, input.shotId);
    if (!input.processingAuthorizationConfirmed)
      throw new ImageRetakeError("authorization_required");
    const sourceAsset = input.project.mediaAssets?.find(
      (asset) => asset.id === input.sourceAssetId,
    );
    if (!sourceAsset) throw new ImageRetakeError("source_missing");
    if (sourceAsset.license_status === "restricted")
      throw new ImageRetakeError("source_restricted");
    if (sourceAsset.kind !== "image" || !localPngBytes(sourceAsset.uri)) {
      throw new ImageRetakeError("source_not_local_png");
    }
    if (!localPngBytes(input.outputPngDataUrl)) throw new ImageRetakeError("output_not_local_png");

    const previousRetakeId = shot.activeLocalImageRetakes?.[sourceAsset.id];
    let project = input.project;
    const overlayResult = addLocalPng(project, {
      uri: input.overlayPngDataUrl,
      id: `d2-overlay:${encodeURIComponent(shot.id)}:${contentSha256OfDataUrl(input.overlayPngDataUrl) ?? "unknown"}`,
      purpose: "D2 local retouch overlay",
      origin: "file",
      licenseStatus: "unknown",
    });
    project = overlayResult.project;
    const maskResult = addLocalPng(project, {
      uri: input.maskPngDataUrl,
      id: `d2-mask:${encodeURIComponent(shot.id)}:${contentSha256OfDataUrl(input.maskPngDataUrl) ?? "unknown"}`,
      purpose: "D2 local retouch alpha mask",
      origin: "file",
      licenseStatus: "unknown",
    });
    project = maskResult.project;

    const history = shot.localImageRetakes ?? [];
    const ordinal = history.filter((retake) => retake.sourceAssetId === sourceAsset.id).length + 1;
    const id = `d2-retake:${encodeURIComponent(shot.id)}:${encodeURIComponent(sourceAsset.id)}:${ordinal}`;
    const outputResult = addLocalPng(project, {
      uri: input.outputPngDataUrl,
      id: `${id}:output`,
      purpose: `D2 local image retake for ${shot.id}`,
      origin: "unknown",
      licenseStatus: combinedLicenseStatus([sourceAsset, overlayResult.asset, maskResult.asset]),
    });
    project = outputResult.project;

    const retake: ShotLocalImageRetake = {
      id,
      createdAt: input.createdAt,
      sourceAssetId: sourceAsset.id,
      baseImageAssetId:
        shot.localImageRetakes?.find((retake) => retake.id === previousRetakeId)?.outputAssetId ??
        sourceAsset.id,
      overlayAssetId: overlayResult.asset.id,
      maskAssetId: maskResult.asset.id,
      outputAssetId: outputResult.asset.id,
      ...(previousRetakeId ? { parentRetakeId: previousRetakeId } : {}),
      ...input.settings,
      maskChannel: "alpha",
      colorSpace: "srgb-encoded-8bit",
      processingAuthorizationConfirmed: true,
    };
    const nextProject: Project = {
      ...project,
      shots: project.shots.map((item) =>
        item.id === shot.id
          ? {
              ...item,
              localImageRetakes: [...(item.localImageRetakes ?? []), retake],
              activeLocalImageRetakes: {
                ...item.activeLocalImageRetakes,
                [sourceAsset.id]: retake.id,
              },
            }
          : item,
      ),
    };
    if (utf8ByteLength(JSON.stringify(nextProject)) > MAX_PROJECT_ARCHIVE_BYTES) {
      throw new ImageRetakeError("project_too_large");
    }
    const parsed = ProjectSchema.safeParse(nextProject);
    if (!parsed.success) throw new ImageRetakeError("invalid_project");
    return { ok: true, project: parsed.data, retake };
  } catch (error) {
    return {
      ok: false,
      code: error instanceof ImageRetakeError ? error.code : "invalid_project",
    };
  }
}

/** Persistently moves the active pointer to a prior retake or back to the source image. */
export function selectShotLocalImageRetake(input: {
  readonly project: Project;
  readonly shotId: string;
  readonly sourceAssetId: string;
  readonly retakeId: string | null;
}):
  | { readonly ok: true; readonly project: Project }
  | { readonly ok: false; readonly code: ImageRetakeErrorCode } {
  try {
    const shot = currentShot(input.project, input.shotId);
    if (input.retakeId !== null) {
      const target = shot.localImageRetakes?.find((retake) => retake.id === input.retakeId);
      if (!target || target.sourceAssetId !== input.sourceAssetId)
        throw new ImageRetakeError("record_missing");
    }
    const project: Project = {
      ...input.project,
      shots: input.project.shots.map((item) => {
        if (item.id !== shot.id) return item;
        const activeLocalImageRetakes = { ...item.activeLocalImageRetakes };
        if (input.retakeId === null) delete activeLocalImageRetakes[input.sourceAssetId];
        else activeLocalImageRetakes[input.sourceAssetId] = input.retakeId;
        return { ...item, activeLocalImageRetakes };
      }),
    };
    const parsed = ProjectSchema.safeParse(project);
    if (!parsed.success) throw new ImageRetakeError("invalid_project");
    return { ok: true, project: parsed.data };
  } catch (error) {
    return {
      ok: false,
      code: error instanceof ImageRetakeError ? error.code : "invalid_project",
    };
  }
}
