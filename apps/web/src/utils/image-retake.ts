import {
  contentSha256OfDataUrl,
  decodeDataUrlBytes,
  sha256HexFromBytes,
  type Project,
  type ReferenceAsset,
  type Shot,
  type ShotLocalImageRetake,
} from "@zsx/spec";
import {
  addProjectMediaAsset,
  detectImageMetadataFromBytes,
  evaluateLocalMediaIntake,
  MAX_LOCAL_MEDIA_FILE_BYTES,
} from "./media-intake.js";
import { ProjectArchiveError, serializeProjectArchive } from "./platform-bridge.js";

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

function currentShot(project: Project, shotId: string, mode: "read" | "edit"): Shot {
  const matches = project.shots.filter((item) => item.id === shotId);
  const [shot] = matches;
  if (!shot) throw new ImageRetakeError("shot_missing");
  if (matches.length !== 1) throw new ImageRetakeError("invalid_project");
  if (mode === "edit" && shot.finalized) throw new ImageRetakeError("shot_finalized");
  return shot;
}

function assertRetakeExportable(project: Project): void {
  try {
    // The platform validates the project and measures the formatted UTF-8 archive.
    serializeProjectArchive(project);
  } catch (error) {
    if (error instanceof ProjectArchiveError && error.code === "too_large") {
      throw new ImageRetakeError("project_too_large");
    }
    throw error;
  }
}

/** Shared preflight for imported media, selected files and local WebGL decoding. */
export function localRetakePngBytes(uri: string): Uint8Array | undefined {
  const decoded = decodeDataUrlBytes(uri);
  if (
    !decoded ||
    decoded.mimeType !== "image/png" ||
    decoded.bytes.length > MAX_LOCAL_MEDIA_FILE_BYTES
  )
    return undefined;
  const { bytes } = decoded;
  const metadata = detectImageMetadataFromBytes(bytes);
  return metadata.format === "png" && metadata.width && metadata.height && bytes[24] === 8
    ? bytes
    : undefined;
}

function restrictedPngDigests(project: Project): Set<string> {
  const restricted = new Set<string>();
  const assets = project.mediaAssets ?? [];
  if (!assets.some((asset) => asset.license_status === "restricted")) return restricted;

  // Trace by content across shots and B1 slots. Hash each referenced asset only once.
  const records = project.shots.flatMap((shot) => shot.localImageRetakes ?? []);
  const inputs = records.map((record) => [
    record.sourceAssetId,
    record.baseImageAssetId,
    record.overlayAssetId,
    record.maskAssetId,
  ]);
  const referenced = new Set(inputs.flat());
  for (const record of records) referenced.add(record.outputAssetId);
  const hashes = new Map<string, string>();
  for (const asset of assets) {
    if (asset.license_status !== "restricted" && !referenced.has(asset.id)) continue;
    const digest = contentSha256OfDataUrl(asset.uri) ?? asset.sha256?.toLowerCase();
    if (!digest) continue;
    hashes.set(asset.id, digest);
    if (asset.license_status === "restricted") restricted.add(digest);
  }
  const outputs = new Map<string, Set<string>>();
  records.forEach((record, index) => {
    const output = hashes.get(record.outputAssetId);
    const sources = new Set(inputs[index]!.map((id) => hashes.get(id)));
    // B1 may reuse the original for a pixel-identical output. An invalid edit
    // cannot revoke independent access to the unchanged source on undo.
    if (!output || sources.has(output)) return;
    for (const source of sources) {
      if (!source) continue;
      const children = outputs.get(source) ?? new Set<string>();
      children.add(output);
      outputs.set(source, children);
    }
  });
  // Set iteration visits newly added digests once, even with cycles or reversed shots.
  for (const digest of restricted) {
    for (const output of outputs.get(digest) ?? []) restricted.add(output);
  }
  return restricted;
}

/** A new upload cannot override a restriction by using a different media slot. */
export function isRestrictedLocalPng(project: Project, uri: string): boolean {
  const restricted = restrictedPngDigests(project);
  if (!restricted.size) return false;
  const digest = contentSha256OfDataUrl(uri);
  return digest !== undefined && restricted.has(digest);
}

/** Only follow the selected branch. A broken version must never prevent undo to a valid source. */
function resolveRetakeBase(
  project: Project,
  shot: Shot,
  sourceAssetId: string,
  retakeId: string | undefined,
) {
  const history = new Map(shot.localImageRetakes?.map((record) => [record.id, record]));
  const assets = new Map(project.mediaAssets?.map((asset) => [asset.id, asset]));
  if (
    history.size !== (shot.localImageRetakes?.length ?? 0) ||
    assets.size !== (project.mediaAssets?.length ?? 0)
  ) {
    throw new ImageRetakeError("invalid_project");
  }
  const baseId = retakeId ? history.get(retakeId)?.outputAssetId : sourceAssetId;
  const required = new Set([sourceAssetId]);
  let id = retakeId;
  while (id) {
    const record = history.get(id);
    if (!record || record.sourceAssetId !== sourceAssetId)
      throw new ImageRetakeError("record_missing");
    history.delete(id); // Also rejects cycles in imported records.
    id = record.parentRetakeId;
    if (record.baseImageAssetId !== (id ? history.get(id)?.outputAssetId : sourceAssetId)) {
      throw new ImageRetakeError("record_missing");
    }
    required.add(record.overlayAssetId);
    required.add(record.maskAssetId);
    required.add(record.outputAssetId);
  }
  const restricted = restrictedPngDigests(project);
  const lineage = Array.from(required, (assetId) => {
    const asset = assets.get(assetId);
    if (!asset) throw new ImageRetakeError("source_missing");
    if (asset.license_status === "restricted") throw new ImageRetakeError("source_restricted");
    const bytes = localRetakePngBytes(asset.uri);
    if (asset.kind !== "image" || !bytes) throw new ImageRetakeError("source_not_local_png");
    if (restricted.size && restricted.has(sha256HexFromBytes(bytes))) {
      throw new ImageRetakeError("source_restricted");
    }
    return asset;
  });
  const base = baseId && assets.get(baseId);
  if (!base) throw new ImageRetakeError("source_missing");
  return { base, lineage, restricted };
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

// Imported versions may be sparse, and a B1 asset can move to a different slot.
function unusedId(preferred: string, records: readonly { id: string }[]): string {
  const ids = new Set(records.map((record) => record.id));
  let id = preferred;
  for (let suffix = 2; ids.has(id); suffix += 1) id = preferred + ":" + suffix;
  return id;
}

function addLocalPng(
  project: Project,
  restricted: ReadonlySet<string>,
  input: {
    readonly uri: string;
    readonly id: string;
    readonly origin: "file" | "unknown";
    readonly licenseStatus: "unknown" | "verified" | "unverified" | "restricted";
  },
): { readonly project: Project; readonly asset: ReferenceAsset } {
  const bytes = localRetakePngBytes(input.uri);
  const invalidCode = input.origin === "file" ? "input_not_local_png" : "output_not_local_png";
  if (!bytes) throw new ImageRetakeError(invalidCode);
  const evaluated = evaluateLocalMediaIntake({
    uri: input.uri,
    mimeType: "image/png",
    sizeBytes: bytes.byteLength,
    expectedMimeType: "image/png",
    origin: input.origin,
    assetSlot: "reference",
    licenseStatus: input.licenseStatus,
  });
  const candidate = evaluated.candidate;
  if (!evaluated.ok || !candidate?.sha256) throw new ImageRetakeError(invalidCode);
  if (restricted.has(candidate.sha256)) throw new ImageRetakeError("input_restricted");
  const id = input.origin === "file" ? `${input.id}:${candidate.sha256}` : input.id;
  const added = addProjectMediaAsset(project, candidate, {
    id: unusedId(id, project.mediaAssets ?? []),
    version: "v1",
  });
  // B1 can also match a remote or relinked asset by its declared digest.
  if (added.asset.kind !== "image") throw new ImageRetakeError(invalidCode);
  if (added.asset.uri !== input.uri) {
    const existing = localRetakePngBytes(added.asset.uri);
    if (!existing || sha256HexFromBytes(existing) !== candidate.sha256) {
      throw new ImageRetakeError(invalidCode);
    }
  }
  return { project: added.project, asset: added.asset };
}

export function listShotLocalImageRetakes(
  project: Project,
  shotId: string,
  sourceAssetId: string,
): ShotLocalImageRetake[] {
  return (project.shots.find((shot) => shot.id === shotId)?.localImageRetakes ?? [])
    .filter((retake) => retake.sourceAssetId === sourceAssetId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

/** Resolves the active local retake output or the original B1 media asset URI. */
export function resolveShotLocalImageRetakeUri(
  project: Project,
  shot: Shot,
  sourceAsset: ReferenceAsset,
): string {
  try {
    const current = currentShot(project, shot.id, "read");
    return resolveRetakeBase(
      project,
      current,
      sourceAsset.id,
      current.activeLocalImageRetakes?.[sourceAsset.id],
    ).base.uri;
  } catch (error) {
    if (error instanceof ImageRetakeError) return "";
    throw error;
  }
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
    const shot = currentShot(input.project, input.shotId, "edit");
    if (!input.processingAuthorizationConfirmed)
      throw new ImageRetakeError("authorization_required");
    const { sourceAssetId } = input;
    const previousRetakeId = shot.activeLocalImageRetakes?.[sourceAssetId];
    const { base, lineage, restricted } = resolveRetakeBase(
      input.project,
      shot,
      sourceAssetId,
      previousRetakeId,
    );
    let project = input.project;
    const overlayResult = addLocalPng(project, restricted, {
      uri: input.overlayPngDataUrl,
      id: `d2-overlay:${encodeURIComponent(shot.id)}`,
      origin: "file",
      licenseStatus: "unknown",
    });
    project = overlayResult.project;
    const maskResult = addLocalPng(project, restricted, {
      uri: input.maskPngDataUrl,
      id: `d2-mask:${encodeURIComponent(shot.id)}`,
      origin: "file",
      licenseStatus: "unknown",
    });
    project = maskResult.project;

    const history = shot.localImageRetakes ?? [];
    const ordinal = history.filter((retake) => retake.sourceAssetId === sourceAssetId).length + 1;
    const id = unusedId(
      `d2-retake:${encodeURIComponent(shot.id)}:${encodeURIComponent(sourceAssetId)}:${ordinal}`,
      history,
    );
    const outputResult = addLocalPng(project, restricted, {
      uri: input.outputPngDataUrl,
      id: `${id}:output`,
      origin: "unknown",
      licenseStatus: combinedLicenseStatus([...lineage, overlayResult.asset, maskResult.asset]),
    });
    project = outputResult.project;

    const retake: ShotLocalImageRetake = {
      id,
      createdAt: input.createdAt,
      sourceAssetId,
      baseImageAssetId: base.id,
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
                [sourceAssetId]: retake.id,
              },
            }
          : item,
      ),
    };
    assertRetakeExportable(nextProject);
    return { ok: true, project: nextProject, retake };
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
    const shot = currentShot(input.project, input.shotId, "edit");
    resolveRetakeBase(input.project, shot, input.sourceAssetId, input.retakeId ?? undefined);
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
    assertRetakeExportable(project);
    return { ok: true, project };
  } catch (error) {
    return {
      ok: false,
      code: error instanceof ImageRetakeError ? error.code : "invalid_project",
    };
  }
}
