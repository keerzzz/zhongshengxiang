import {
  MAX_PROJECT_ARCHIVE_BYTES,
  classifyProjectMediaUri,
  collectProjectMediaSlots,
  contentSha256OfDataUrl,
  decodeDataUrlBytes,
  extractPreservedUnknown,
  inspectProjectCompatibility,
  resolveMediaFingerprint,
  resolveProjectMediaPath,
  sha256Hex,
  setProjectMediaSlotUri,
  stringifyProjectArchive,
  utf8ByteLength,
  type MediaAssetSlot,
  type MediaIntakeOrigin,
  type Project,
  type ProjectMediaManifestEntry,
  type ProjectMediaSlot,
  type ReferenceAsset,
} from "@zsx/spec";

export interface DetectedImageMetadata {
  readonly format: "png" | "jpeg" | "webp" | "gif" | "unknown";
  readonly mimeType: string;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly hasMetadata: boolean;
  readonly metadataKinds: readonly string[];
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset]! << 8) | bytes[offset + 1]!;
}
function readUint16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset]! | (bytes[offset + 1]! << 8);
}
function readUint32BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset]! << 24) | (bytes[offset + 1]! << 16) | (bytes[offset + 2]! << 8) | bytes[offset + 3]!) >>> 0;
}
function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset]! | (bytes[offset + 1]! << 8) | (bytes[offset + 2]! << 16) | (bytes[offset + 3]! << 24)) >>> 0;
}
function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let out = "";
  for (let i = 0; i < length && offset + i < bytes.length; i += 1) {
    out += String.fromCharCode(bytes[offset + i]!);
  }
  return out;
}

const PNG_METADATA_CHUNKS = new Set(["eXIf", "tEXt", "iTXt", "zTXt", "tIME"]);

function detectPng(bytes: Uint8Array): DetectedImageMetadata | undefined {
  if (bytes.length < 33) return undefined;
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!sig.every((v, i) => bytes[i] === v)) return undefined;
  if (ascii(bytes, 12, 4) !== "IHDR") return undefined;
  const width = readUint32BE(bytes, 16);
  const height = readUint32BE(bytes, 20);
  const metadataKinds: string[] = [];
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const chunkLen = readUint32BE(bytes, offset);
    const type = ascii(bytes, offset + 4, 4);
    const next = offset + 12 + chunkLen;
    if (next > bytes.length + 4) break;
    if (PNG_METADATA_CHUNKS.has(type) && !metadataKinds.includes(type)) {
      metadataKinds.push(type);
    }
    if (type === "IEND") break;
    offset = next;
  }
  return {
    format: "png",
    mimeType: "image/png",
    ...(width > 0 && height > 0 ? { width, height } : {}),
    hasMetadata: metadataKinds.length > 0,
    metadataKinds,
  };
}

function detectJpeg(bytes: Uint8Array): DetectedImageMetadata | undefined {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return undefined;
  let offset = 2;
  let width: number | undefined;
  let height: number | undefined;
  const metadataKinds: string[] = [];
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = bytes[offset + 1]!;
    if (marker === 0xd9 || marker === 0xda) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      offset += 2;
      continue;
    }
    const len = readUint16BE(bytes, offset + 2);
    if (len < 2) break;
    const segStart = offset + 4;
    if (marker === 0xe1) {
      const head = ascii(bytes, segStart, 6);
      const xmp = ascii(bytes, segStart, 28);
      if (head.startsWith("Exif")) metadataKinds.push("exif");
      else if (xmp.includes("http://ns.adobe.com/xap/1.0/")) metadataKinds.push("xmp");
      else metadataKinds.push("app1");
    } else if (marker === 0xed) {
      metadataKinds.push("app13");
    }
    if (
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    ) {
      if (segStart + 5 <= bytes.length) {
        height = readUint16BE(bytes, segStart + 1);
        width = readUint16BE(bytes, segStart + 3);
      }
    }
    offset += 2 + len;
  }
  return {
    format: "jpeg",
    mimeType: "image/jpeg",
    ...(width !== undefined && height !== undefined && width > 0 && height > 0 ? { width, height } : {}),
    hasMetadata: metadataKinds.length > 0,
    metadataKinds,
  };
}

function detectGif(bytes: Uint8Array): DetectedImageMetadata | undefined {
  if (bytes.length < 10) return undefined;
  const header = ascii(bytes, 0, 6);
  if (header !== "GIF87a" && header !== "GIF89a") return undefined;
  const width = readUint16LE(bytes, 6);
  const height = readUint16LE(bytes, 8);
  return {
    format: "gif",
    mimeType: "image/gif",
    ...(width > 0 && height > 0 ? { width, height } : {}),
    hasMetadata: false,
    metadataKinds: [],
  };
}

function detectWebp(bytes: Uint8Array): DetectedImageMetadata | undefined {
  if (bytes.length < 20) return undefined;
  if (ascii(bytes, 0, 4) !== "RIFF" || ascii(bytes, 8, 4) !== "WEBP") return undefined;
  const chunk = ascii(bytes, 12, 4);
  let width: number | undefined;
  let height: number | undefined;
  if (chunk === "VP8X" && bytes.length >= 30) {
    width = 1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16));
    height = 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16));
  } else if (chunk === "VP8 " && bytes.length >= 30) {
    if (bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      width = readUint16LE(bytes, 26) & 0x3fff;
      height = readUint16LE(bytes, 28) & 0x3fff;
    }
  } else if (chunk === "VP8L" && bytes.length >= 25 && bytes[20] === 0x2f) {
    const b1 = bytes[21]!;
    const b2 = bytes[22]!;
    const b3 = bytes[23]!;
    const b4 = bytes[24]!;
    width = 1 + (((b2 & 0x3f) << 8) | b1);
    height = 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6));
  }
  const metadataKinds: string[] = [];
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const fourcc = ascii(bytes, offset, 4);
    const size = readUint32LE(bytes, offset + 4);
    if (fourcc === "EXIF") metadataKinds.push("exif");
    else if (fourcc === "XMP ") metadataKinds.push("xmp");
    else if (fourcc === "ICCP") metadataKinds.push("icc");
    offset += 8 + size + (size % 2);
  }
  return {
    format: "webp",
    mimeType: "image/webp",
    ...(width !== undefined && height !== undefined && width > 0 && height > 0 ? { width, height } : {}),
    hasMetadata: metadataKinds.length > 0,
    metadataKinds,
  };
}

/** Detects embedded image metadata (format, dimensions, metadata chunks) in pure TS without DOM. */
export function detectImageMetadataFromBytes(bytes: Uint8Array): DetectedImageMetadata {
  const png = detectPng(bytes);
  if (png) return png;
  const jpeg = detectJpeg(bytes);
  if (jpeg) return jpeg;
  const gif = detectGif(bytes);
  if (gif) return gif;
  const webp = detectWebp(bytes);
  if (webp) return webp;
  return { format: "unknown", mimeType: "application/octet-stream", hasMetadata: false, metadataKinds: [] };
}

export function detectImageMetadataFromUri(uri: string | undefined): DetectedImageMetadata | undefined {
  const decoded = decodeDataUrlBytes(uri);
  if (!decoded) return undefined;
  return detectImageMetadataFromBytes(decoded.bytes);
}

export interface MediaIntakeIssue {
  readonly code:
    | "unsupported_type"
    | "file_too_large"
    | "invalid_uri"
    | "corrupt"
    | "expired"
    | "no_permission"
    | "format_mismatch"
    | "offline"
    | "authorization_required"
    | "duplicate";
  readonly message: string;
  readonly manualFallbackRequired: boolean;
}

export interface MediaIntakeCandidate {
  readonly uri: string;
  readonly origin: MediaIntakeOrigin;
  readonly assetSlot: MediaAssetSlot;
  readonly licenseStatus: "unknown" | "verified" | "unverified" | "restricted";
  readonly sha256?: string | undefined;
  readonly sizeBytes?: number | undefined;
  readonly mimeType?: string | undefined;
  readonly detectedFormat?: string | undefined;
  readonly detectedWidth?: number | undefined;
  readonly detectedHeight?: number | undefined;
  readonly hasMetadata?: boolean | undefined;
  readonly sourcePageUrl?: string | undefined;
}

export interface MediaIntakeEvaluation {
  readonly ok: boolean;
  readonly candidate?: MediaIntakeCandidate | undefined;
  readonly issue?: MediaIntakeIssue | undefined;
}

const SIGNED_PARAMS = /(?:x-amz-signature|x-goog-signature|signature|token|expires|x-amz-expires|sig)=/i;

export function isExpiredExternalUrl(url: string, nowMs: number = Date.now()): boolean {
  try {
    const parsed = new URL(url);
    for (const key of ["expires", "Expires", "x-amz-expires", "X-Amz-Expires", "x-goog-expires"]) {
      const raw = parsed.searchParams.get(key);
      if (!raw) continue;
      const value = Number(raw);
      if (!Number.isFinite(value)) continue;
      if (key.toLowerCase().includes("expires") && value < 10_000_000_000) {
        // X-Amz-Expires is a relative duration in seconds; `expires` is an epoch timestamp.
        if (key === "expires" || key === "Expires") {
          if (value * 1000 < nowMs) return true;
        }
        continue;
      }
      if (value * 1000 < nowMs) return true;
    }
    const exp = parsed.searchParams.get("Expires");
    if (exp && /^\d+$/.test(exp) && Number(exp) * 1000 < nowMs) return true;
    return false;
  } catch {
    return false;
  }
}

export function evaluateExternalMediaLink(input: {
  readonly url: string;
  readonly assetSlot?: MediaAssetSlot | undefined;
  readonly licenseStatus?: "unknown" | "verified" | "unverified" | "restricted" | undefined;
  readonly permission?: "granted" | "denied" | "unknown" | undefined;
  readonly authorized?: boolean | undefined;
  readonly online?: boolean | undefined;
  readonly sourcePageUrl?: string | undefined;
  readonly nowMs?: number | undefined;
}): MediaIntakeEvaluation {
  const url = input.url.trim();
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return {
      ok: false,
      issue: { code: "invalid_uri", message: "Invalid media URL.", manualFallbackRequired: true },
    };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      issue: { code: "invalid_uri", message: "Only http(s) media URLs are accepted.", manualFallbackRequired: true },
    };
  }
  if (input.permission === "denied") {
    return {
      ok: false,
      issue: { code: "no_permission", message: "Link access was denied; choose a local file manually.", manualFallbackRequired: true },
    };
  }
  if (isExpiredExternalUrl(url, input.nowMs)) {
    return {
      ok: false,
      issue: { code: "expired", message: "Link has expired; choose a local file manually.", manualFallbackRequired: true },
    };
  }
  const needsAuth = SIGNED_PARAMS.test(parsed.search) || parsed.username.length > 0;
  if (needsAuth && input.authorized !== true) {
    return {
      ok: false,
      issue: {
        code: "authorization_required",
        message: "Signed or credential URL requires explicit user authorization before use.",
        manualFallbackRequired: true,
      },
    };
  }
  if (input.online === false) {
    return {
      ok: false,
      issue: { code: "offline", message: "Offline; external link not fetched. Choose a local file.", manualFallbackRequired: true },
    };
  }
  if (input.authorized !== true) {
    return {
      ok: false,
      issue: {
        code: "authorization_required",
        message: "External link is not fetched or transmitted until the user authorizes it.",
        manualFallbackRequired: true,
      },
    };
  }
  return {
    ok: true,
    candidate: {
      uri: url,
      origin: input.sourcePageUrl ? "webpage" : "url",
      assetSlot: input.assetSlot ?? "reference",
      licenseStatus: input.licenseStatus ?? "unknown",
      ...(input.sourcePageUrl ? { sourcePageUrl: input.sourcePageUrl } : {}),
    },
  };
}

export const MAX_LOCAL_MEDIA_FILE_BYTES = 5 * 1024 * 1024;

/** Evaluates a local/pasted data URL file into a mapped project media candidate. */
export function evaluateLocalMediaIntake(input: {
  readonly uri: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly origin: MediaIntakeOrigin;
  readonly assetSlot?: MediaAssetSlot | undefined;
  readonly licenseStatus?: "unknown" | "verified" | "unverified" | "restricted" | undefined;
  readonly expectedMimeType?: string | undefined;
  readonly maxBytes?: number | undefined;
}): MediaIntakeEvaluation {
  const maxBytes = input.maxBytes ?? MAX_LOCAL_MEDIA_FILE_BYTES;
  const mime = input.mimeType.toLowerCase();
  const clip = ["video/mp4", "video/webm", "audio/wav", "audio/x-wav", "audio/mpeg"].includes(mime);
  if (!clip && !["image/png", "image/jpeg", "image/webp", "image/gif"].includes(mime)) {
    return { ok: false, issue: { code: "unsupported_type", message: "Unsupported media type.", manualFallbackRequired: true } };
  }
  if (input.sizeBytes > maxBytes) {
    return { ok: false, issue: { code: "file_too_large", message: "File exceeds size limit.", manualFallbackRequired: true } };
  }
  const decoded = decodeDataUrlBytes(input.uri);
  if (!decoded || decoded.bytes.byteLength === 0) {
    return { ok: false, issue: { code: "corrupt", message: "Image data is corrupt.", manualFallbackRequired: true } };
  }
  if (decoded.bytes.length > maxBytes) {
    return { ok: false, issue: { code: "file_too_large", message: "File exceeds size limit.", manualFallbackRequired: true } };
  }
  if (clip) {
    const bytes = decoded.bytes;
    const header = String.fromCharCode(...bytes.subarray(0, 12));
    const matches = mime === "video/mp4" ? header.slice(4, 8) === "ftyp"
      : mime === "video/webm" ? header.startsWith("\x1a\x45\xdf\xa3")
      : mime === "audio/mpeg" ? header.startsWith("ID3") || (bytes[0] === 255 && ((bytes[1] ?? 0) & 224) === 224)
      : header.startsWith("RIFF") && header.endsWith("WAVE");
    if (!matches || bytes.length < 16 || decoded.mimeType !== mime || (input.expectedMimeType && input.expectedMimeType !== mime)) {
      return { ok: false, issue: { code: "format_mismatch", message: "Media header and type do not match.", manualFallbackRequired: true } };
    }
    return { ok: true, candidate: {
      uri: input.uri, origin: input.origin, mimeType: mime, assetSlot: input.assetSlot ?? "reference",
      licenseStatus: input.licenseStatus ?? "unknown", sizeBytes: bytes.length,
      sha256: contentSha256OfDataUrl(input.uri),
    } };
  }
  const meta = detectImageMetadataFromBytes(decoded.bytes);
  if (meta.format === "unknown") {
    return { ok: false, issue: { code: "corrupt", message: "Unrecognized or corrupt image data.", manualFallbackRequired: true } };
  }
  if (input.expectedMimeType && input.expectedMimeType.toLowerCase() !== meta.mimeType) {
    return {
      ok: false,
      issue: {
        code: "format_mismatch",
        message: `Expected ${input.expectedMimeType} but detected ${meta.mimeType}.`,
        manualFallbackRequired: true,
      },
    };
  }
  return {
    ok: true,
    candidate: {
      uri: input.uri.trim(),
      origin: input.origin,
      assetSlot: input.assetSlot ?? "reference",
      licenseStatus: input.licenseStatus ?? "unknown",
      sha256: contentSha256OfDataUrl(input.uri),
      sizeBytes: decoded.bytes.byteLength,
      mimeType: meta.mimeType,
      detectedFormat: meta.format,
      ...(meta.width !== undefined ? { detectedWidth: meta.width } : {}),
      ...(meta.height !== undefined ? { detectedHeight: meta.height } : {}),
      hasMetadata: meta.hasMetadata,
    },
  };
}

export function mediaAssetFromCandidate(
  candidate: MediaIntakeCandidate,
  options: { readonly id?: string | undefined; readonly version?: string | undefined; readonly now?: string | undefined } = {},
): ReferenceAsset {
  const id = options.id ?? `media-${candidate.assetSlot}-${(candidate.sha256 ?? sha256Hex(candidate.uri)).slice(0, 12)}`;
  return {
    id,
    kind: candidate.mimeType?.startsWith("video/") ? "video" : candidate.mimeType?.startsWith("audio/") ? "audio" : "image",
    uri: candidate.uri,
    role: "other",
    ...(candidate.licenseStatus === "verified" ? { license_verified: true } : {}),
    license_status: candidate.licenseStatus,
    source: candidate.uri.startsWith("data:") ? "embedded" : "url",
    purpose: candidate.assetSlot,
    version: options.version ?? "v1",
    slot: candidate.assetSlot,
    origin: candidate.origin,
    ...(candidate.sha256 !== undefined ? { sha256: candidate.sha256 } : {}),
    ...(candidate.sizeBytes !== undefined ? { size_bytes: candidate.sizeBytes } : {}),
    ...(candidate.mimeType !== undefined ? { mime_type: candidate.mimeType } : {}),
    ...(candidate.detectedFormat !== undefined ? { detected_format: candidate.detectedFormat } : {}),
    ...(candidate.detectedWidth !== undefined ? { detected_width: candidate.detectedWidth } : {}),
    ...(candidate.detectedHeight !== undefined ? { detected_height: candidate.detectedHeight } : {}),
    ...(candidate.hasMetadata !== undefined ? { has_metadata: candidate.hasMetadata } : {}),
  };
}

export interface AddProjectMediaResult {
  readonly project: Project;
  readonly added: boolean;
  readonly asset: ReferenceAsset;
  readonly duplicateOf?: string | undefined;
}

/** Adds a media asset to `Project.mediaAssets`, deduping identical content+slot by SHA-256. */
export function addProjectMediaAsset(
  project: Project,
  candidate: MediaIntakeCandidate,
  options: { readonly id?: string | undefined; readonly version?: string | undefined; readonly now?: string | undefined } = {},
): AddProjectMediaResult {
  const existing = (project.mediaAssets ?? []).find(
    (asset) =>
      asset.sha256 !== undefined &&
      candidate.sha256 !== undefined &&
      asset.sha256 === candidate.sha256 &&
      (asset.slot ?? "reference") === candidate.assetSlot,
  );
  if (existing) {
    if (candidate.licenseStatus === "restricted" && existing.license_status !== "restricted") {
      const next = updateProjectMediaAsset(project, existing.id, { license_status: "restricted", license_verified: false });
      return { project: next, added: false, asset: next.mediaAssets!.find(a => a.id === existing.id)!, duplicateOf: existing.id };
    }
    return { project, added: false, asset: existing, duplicateOf: existing.id };
  }
  const asset = mediaAssetFromCandidate(candidate, options);
  const next = {
    ...project,
    mediaAssets: [...(project.mediaAssets ?? []), asset],
  };
  if (mediaProjectArchiveBytes(next) > MAX_PROJECT_ARCHIVE_BYTES) {
    throw new Error("Media would exceed the 25 MiB project archive limit. Split the project or reconnect smaller files.");
  }
  return { project: next, added: true, asset };
}

export function updateProjectMediaAsset(
  project: Project,
  assetId: string,
  patch: Partial<Pick<ReferenceAsset, "slot" | "license_status" | "license_verified" | "purpose" | "notes" | "version">>,
): Project {
  const assets = project.mediaAssets ?? [];
  if (!assets.some((asset) => asset.id === assetId)) return project;
  return {
    ...project,
    mediaAssets: assets.map((asset) => (asset.id === assetId ? {
      ...asset, ...patch,
      ...(patch.license_status ? { license_verified: patch.license_status === "verified" } : {}),
    } : asset)),
  };
}

/** Keep all claims. Conflicts block restoration, but each hash still carries restrictions. */
export function retakeMediaIndex(project: Project) {
  const byId = new Map<string, { image: boolean; videoHashes: Set<string> }>();
  const derived = new Map<string, Set<string>>();
  function record(id: string, sha256?: string) {
    const claim = byId.get(id) ?? { image: false, videoHashes: new Set<string>() };
    if (sha256 === undefined) claim.image = true;
    else claim.videoHashes.add(sha256);
    byId.set(id, claim);
  }
  for (const { localVideoRetake: history } of project.timeline.clips) {
    if (!history) continue;
    record(history.sourceAssetId, history.sourceSha256);
    for (const { replacementAssetId, outputAssetId, receipt } of history.versions) {
      record(replacementAssetId, receipt.replacementSha256);
      record(outputAssetId, receipt.outputSha256);
      for (const hash of [receipt.baseSha256, receipt.replacementSha256]) {
        const children = derived.get(hash) ?? new Set<string>();
        children.add(receipt.outputSha256);
        derived.set(hash, children);
      }
    }
  }
  for (const shot of project.shots) {
    for (const edit of shot.localImageRetakes ?? []) {
      record(edit.sourceAssetId);
      record(edit.baseImageAssetId);
      record(edit.overlayAssetId);
      record(edit.maskAssetId);
      record(edit.outputAssetId);
    }
  }
  return { byId, derived };
}

/** Only the receiving history can authorize restoration, even if the manifest was rebuilt. */
export function retakeMediaRequirement(index: ReturnType<typeof retakeMediaIndex>, slot: ProjectMediaSlot) {
  if (slot.ownerKind !== "project_media_asset") return undefined;
  const claim = index.byId.get(slot.ownerId);
  if (!claim) return undefined;
  if (claim.image && !claim.videoHashes.size) {
    const sha256 = contentSha256OfDataUrl(slot.uri) ?? slot.declaredSha256?.toLowerCase();
    return { mime: "image/png", sha256 };
  }
  if (claim.image || claim.videoHashes.size !== 1 || slot.mediaKind !== "video") return "conflict";
  return { mime: "video/mp4", sha256: claim.videoHashes.values().next().value };
}

export function preservesRetakeMedia(
  required: ReturnType<typeof retakeMediaRequirement>,
  incomingSha: string | undefined,
  dataUrl: string,
): boolean {
  if (!required) return true;
  return required !== "conflict" && required.sha256 !== undefined &&
    required.sha256 === incomingSha && dataUrl.startsWith("data:" + required.mime + ";base64,");
}

/** The caller has already copied the project and matched the bytes against the history. */
export function restoreVideoMetadata(copy: Project, slot: ProjectMediaSlot, sha256: string, sizeBytes: number) {
  const asset = copy.mediaAssets![slot.ownerIndex]!;
  asset.sha256 = sha256;
  asset.size_bytes = sizeBytes;
  asset.mime_type = "video/mp4";
  asset.source = "embedded";
  delete asset.missing_reason;
  const entry = copy.mediaManifest?.find(item => item.id === slot.id);
  if (entry) {
    entry.sha256 = sha256;
    entry.sizeBytes = sizeBytes;
    entry.mimeType = "video/mp4";
    entry.source = "embedded";
    entry.licenseStatus = slot.licenseStatus;
    entry.relinkStatus = "relinked";
    delete entry.missingReason;
    delete entry.uri;
  }
}

/** Historical snapshots keep their media pointers and any unknown receipt state verbatim. */
export function isImmutableMediaSlot(slot: Pick<ProjectMediaSlot, "path">): boolean {
  return ["generationRecords", "offlineDeliveries", "pendingExternalReceipts"].includes(String(slot.path[0])) ||
    slot.path.includes("retakes");
}

export interface ProjectMediaAssetDependency {
  readonly kind: "semantic_layer" | "recipe_media" | "image_retake" | "video_retake";
  readonly ownerId: string;
  readonly detail: string;
  readonly path: readonly (string | number)[];
}

/** Enumerates ID bindings. Equal bytes in another slot are independent assets. */
export function projectMediaAssetDependencies(project: Project, assetId: string): ProjectMediaAssetDependency[] {
  const dependencies: ProjectMediaAssetDependency[] = [];
  project.shots.forEach((shot, shotIndex) => {
    shot.semanticLayers?.forEach((layer, layerIndex) => {
      if (layer.referenceAssetId === assetId) dependencies.push({ kind: "semantic_layer", ownerId: shot.id,
        detail: layer.name, path: ["shots", shotIndex, "semanticLayers", layerIndex, "referenceAssetId"] });
    });
    for (const [field, id] of Object.entries(shot.recipeMedia ?? {})) {
      if (id === assetId) dependencies.push({ kind: "recipe_media", ownerId: shot.id, detail: field,
        path: ["shots", shotIndex, "recipeMedia", field] });
    }
    shot.localImageRetakes?.forEach((edit, editIndex) => {
      for (const field of ["sourceAssetId", "baseImageAssetId", "overlayAssetId", "maskAssetId", "outputAssetId"] as const) {
        if (edit[field] === assetId) dependencies.push({ kind: "image_retake", ownerId: shot.id, detail: edit.id + "." + field,
          path: ["shots", shotIndex, "localImageRetakes", editIndex, field] });
      }
    });
  });
  project.timeline.clips.forEach((clip, clipIndex) => {
    const history = clip.localVideoRetake;
    if (!history) return;
    const ownerId = clip.clipId ?? clip.shotId;
    if (history.sourceAssetId === assetId) dependencies.push({ kind: "video_retake", ownerId, detail: "sourceAssetId",
      path: ["timeline", "clips", clipIndex, "localVideoRetake", "sourceAssetId"] });
    history.versions.forEach((version, versionIndex) => {
      for (const field of ["replacementAssetId", "outputAssetId"] as const) {
        if (version[field] === assetId) dependencies.push({ kind: "video_retake", ownerId, detail: version.id + "." + field,
          path: ["timeline", "clips", clipIndex, "localVideoRetake", "versions", versionIndex, field] });
      }
    });
  });
  return dependencies;
}

export function removeProjectMediaAsset(project: Project, assetId: string): Project {
  if (projectMediaAssetDependencies(project, assetId).length) return project;
  const assets = project.mediaAssets ?? [];
  if (!assets.some((asset) => asset.id === assetId)) return project;
  return {
    ...project,
    mediaAssets: assets.filter((asset) => asset.id !== assetId),
  };
}

export interface WebpageImageCandidate {
  readonly url: string;
  readonly source: "og:image" | "img" | "link";
  readonly alt?: string | undefined;
  readonly requiresAuthorization: true;
}

/** Extracts candidate image URLs from pasted webpage HTML without fetching anything. */
export function extractWebpageImageCandidates(html: string, pageUrl?: string): WebpageImageCandidate[] {
  const out: WebpageImageCandidate[] = [];
  const seen = new Set<string>();
  const resolve = (raw: string): string | undefined => {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    try {
      const base = pageUrl && /^https?:\/\//i.test(pageUrl) ? pageUrl : "https://example.invalid/";
      const resolved = new URL(trimmed, base);
      if (resolved.protocol !== "http:" && resolved.protocol !== "https:") return undefined;
      return resolved.toString();
    } catch {
      return undefined;
    }
  };
  const push = (raw: string, source: WebpageImageCandidate["source"], alt?: string) => {
    const url = resolve(raw);
    if (!url || seen.has(url)) return;
    seen.add(url);
    out.push({ url, source, ...(alt ? { alt } : {}), requiresAuthorization: true });
  };
  const metaPattern = /<meta\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = metaPattern.exec(html)) !== null) {
    const tag = match[0];
    if (!/(?:property|name)\s*=\s*["']og:image(?::url|:secure_url)?["']/i.test(tag)) continue;
    const content = /content\s*=\s*["']([^"']+)["']/i.exec(tag);
    if (content?.[1]) push(content[1], "og:image");
  }
  const imgPattern = /<img\b[^>]*>/gi;
  while ((match = imgPattern.exec(html)) !== null) {
    const tag = match[0];
    const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(tag);
    const alt = /\balt\s*=\s*["']([^"']*)["']/i.exec(tag);
    if (src?.[1]) push(src[1], "img", alt?.[1]);
  }
  const linkPattern = /<link\b[^>]*>/gi;
  while ((match = linkPattern.exec(html)) !== null) {
    const tag = match[0];
    if (!/rel\s*=\s*["']image_src["']/i.test(tag)) continue;
    const href = /\bhref\s*=\s*["']([^"']+)["']/i.exec(tag);
    if (href?.[1]) push(href[1], "link");
  }
  return out;
}

/* ------------------------- Portable media pack (B1) ------------------------- */

export const PORTABLE_MEDIA_PACK_KIND = "zsx-portable-media-pack" as const;
export const PORTABLE_MEDIA_PACK_SCHEMA_VERSION = "1.0.0" as const;
export const MAX_PORTABLE_MEDIA_PACK_BYTES = 25 * 1024 * 1024;

export interface PortableMediaPackEntry {
  readonly slotId: string;
  readonly relativeRef: string;
  readonly mediaKind: ProjectMediaManifestEntry["mediaKind"];
  readonly purpose: string;
  readonly assetSlot?: MediaAssetSlot | undefined;
  readonly origin?: MediaIntakeOrigin | undefined;
  readonly sha256?: string | undefined;
  readonly sizeBytes?: number | undefined;
  readonly mimeType?: string | undefined;
  readonly licenseStatus?: string | undefined;
  readonly dataUrl?: string | undefined;
}

export interface PortableMediaPack {
  readonly kind: typeof PORTABLE_MEDIA_PACK_KIND;
  readonly schemaVersion: typeof PORTABLE_MEDIA_PACK_SCHEMA_VERSION;
  readonly projectId: string;
  readonly generatedAt: string;
  readonly entries: readonly PortableMediaPackEntry[];
}

function sanitizeRelativeSegment(raw: string): string {
  return raw
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80) || "asset";
}

export function portableRelativeRefForEntry(entry: Pick<ProjectMediaManifestEntry, "id" | "mimeType" | "mediaKind">): string {
  const ext =
    entry.mimeType === "image/jpeg" ? "jpg" :
    entry.mimeType === "image/png" ? "png" :
    entry.mimeType === "image/webp" ? "webp" :
    entry.mimeType === "image/gif" ? "gif" :
    entry.mimeType === "video/mp4" ? "mp4" :
    entry.mimeType === "video/webm" ? "webm" :
    entry.mimeType === "audio/wav" || entry.mimeType === "audio/x-wav" ? "wav" :
    entry.mimeType === "audio/mpeg" ? "mp3" :
    entry.mediaKind === "vrm" ? "vrm" : "bin";
  return `media/${sanitizeRelativeSegment(entry.id)}.${ext}`;
}

/** Builds a portable media pack embedding only portable (data URL) content. Never fetches URLs. */
export function buildPortableMediaPack(
  project: Project,
  manifest: readonly ProjectMediaManifestEntry[],
  options: { readonly now?: string | undefined; readonly maxBytes?: number | undefined } = {},
): { readonly pack: PortableMediaPack; readonly skipped: readonly string[]; readonly skippedEntries: readonly { readonly slotId: string; readonly reason: string }[] } {
  const maxBytes = options.maxBytes ?? MAX_PORTABLE_MEDIA_PACK_BYTES;
  const entries: PortableMediaPackEntry[] = [];
  const skipped: string[] = [];
  const skippedEntries: { slotId: string; reason: string }[] = [];
  const pack: PortableMediaPack = {
    kind: PORTABLE_MEDIA_PACK_KIND,
    schemaVersion: PORTABLE_MEDIA_PACK_SCHEMA_VERSION,
    projectId: project.id,
    generatedAt: options.now ?? new Date().toISOString(),
    entries,
  };
  let totalBytes = utf8ByteLength(JSON.stringify(pack, null, 2));
  const skip = (slotId: string, reason: string) => { skipped.push(slotId); skippedEntries.push({ slotId, reason }); };
  // Resolve embedded URIs from characters/scenes/mediaAssets/shots/canvas via manifest fingerprint + project traversal.
  const embeddedUris = collectEmbeddedUris(project);
  for (const entry of manifest) {
    const relativeRef = entry.relativeRef ?? portableRelativeRefForEntry(entry);
    const uri = embeddedUris.get(entry.id);
    if (!uri || !uri.startsWith("data:")) {
      skip(entry.id, "not_embedded");
      continue;
    }
    const decoded = decodeDataUrlBytes(uri);
    if (!decoded) {
      skip(entry.id, "invalid_content");
      continue;
    }
    const sha = contentSha256OfDataUrl(uri);
    if (entry.sha256 && sha && entry.sha256.toLowerCase() !== sha) {
      skip(entry.id, "fingerprint_mismatch");
      continue;
    }
    const candidate: PortableMediaPackEntry = {
      slotId: entry.id,
      relativeRef,
      mediaKind: entry.mediaKind,
      purpose: entry.purpose ?? "",
      ...(entry.assetSlot !== undefined ? { assetSlot: entry.assetSlot } : {}),
      ...(entry.origin !== undefined ? { origin: entry.origin } : {}),
      ...(sha !== undefined ? { sha256: sha } : {}),
      sizeBytes: decoded.bytes.byteLength,
      mimeType: decoded.mimeType,
      ...(entry.licenseStatus !== undefined ? { licenseStatus: entry.licenseStatus } : {}),
      dataUrl: uri,
    };
    // Same pretty JSON as the download, including base64, metadata and indentation.
    const entryBytes = utf8ByteLength(JSON.stringify(candidate, null, 2).replace(/^/gm, "    "));
    const addedBytes = entryBytes + (entries.length ? 2 : 4);
    if (totalBytes + addedBytes > maxBytes) {
      skip(entry.id, "pack_too_large");
      continue;
    }
    totalBytes += addedBytes;
    entries.push(candidate);
  }
  return {
    pack,
    skipped,
    skippedEntries,
  };
}

/** Collects embedded data-URL content keyed by manifest slot id (uses @zsx/spec slot traversal). */
export function collectEmbeddedUris(project: Project): Map<string, string> {
  const out = new Map<string, string>();
  for (const slot of collectProjectMediaSlots(project)) {
    if (slot.uri && slot.uri.trim().startsWith("data:")) {
      out.set(slot.id, slot.uri.trim());
    }
  }
  return out;
}

export function parsePortableMediaPack(raw: unknown): { readonly ok: true; readonly pack: PortableMediaPack } | { readonly ok: false; readonly error: string } {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Media pack must be a JSON object." };
  }
  const obj = raw as Record<string, unknown>;
  if (obj["kind"] !== PORTABLE_MEDIA_PACK_KIND) {
    return { ok: false, error: "Unsupported media pack kind." };
  }
  if (obj["schemaVersion"] !== PORTABLE_MEDIA_PACK_SCHEMA_VERSION) {
    return { ok: false, error: `Unsupported media pack schemaVersion: ${String(obj["schemaVersion"])}` };
  }
  if (typeof obj["projectId"] !== "string" || !Array.isArray(obj["entries"])) {
    return { ok: false, error: "Media pack is missing projectId or entries." };
  }
  const entries: PortableMediaPackEntry[] = [];
  for (const rawEntry of obj["entries"] as unknown[]) {
    if (rawEntry === null || typeof rawEntry !== "object") continue;
    const e = rawEntry as Record<string, unknown>;
    if (typeof e["slotId"] !== "string" || typeof e["relativeRef"] !== "string") {
      return { ok: false, error: "Media pack entry missing slotId/relativeRef." };
    }
    if (typeof e["dataUrl"] === "string") {
      const decoded = decodeDataUrlBytes(e["dataUrl"]);
      if (!decoded) return { ok: false, error: `Media pack entry ${e["slotId"]} has invalid dataUrl.` };
      if (typeof e["sha256"] === "string") {
        const actual = contentSha256OfDataUrl(e["dataUrl"]);
        if (actual !== e["sha256"]) {
          return { ok: false, error: `Media pack entry ${e["slotId"]} sha256 mismatch.` };
        }
      }
    }
    entries.push({
      slotId: e["slotId"],
      relativeRef: e["relativeRef"],
      mediaKind: e["mediaKind"] as PortableMediaPackEntry["mediaKind"],
      purpose: typeof e["purpose"] === "string" ? e["purpose"] : "",
      ...(typeof e["assetSlot"] === "string" ? { assetSlot: e["assetSlot"] as MediaAssetSlot } : {}),
      ...(typeof e["origin"] === "string" ? { origin: e["origin"] as MediaIntakeOrigin } : {}),
      ...(typeof e["sha256"] === "string" ? { sha256: e["sha256"] } : {}),
      ...(typeof e["sizeBytes"] === "number" ? { sizeBytes: e["sizeBytes"] } : {}),
      ...(typeof e["mimeType"] === "string" ? { mimeType: e["mimeType"] } : {}),
      ...(typeof e["licenseStatus"] === "string" ? { licenseStatus: e["licenseStatus"] } : {}),
      ...(typeof e["dataUrl"] === "string" ? { dataUrl: e["dataUrl"] } : {}),
    });
  }
  return {
    ok: true,
    pack: {
      kind: PORTABLE_MEDIA_PACK_KIND,
      schemaVersion: PORTABLE_MEDIA_PACK_SCHEMA_VERSION,
      projectId: obj["projectId"],
      generatedAt: typeof obj["generatedAt"] === "string" ? obj["generatedAt"] : "",
      entries,
    },
  };
}

export interface PortablePackApplyResult {
  readonly reason?: "project_mismatch" | "archive_too_large";
  readonly project: Project;
  readonly appliedSlotIds: readonly string[];
  readonly skippedSlotIds: readonly string[];
  /** Local diagnostics only. The portable pack format is unchanged. */
  readonly slotResults: readonly { readonly slotId: string; readonly status: "applied" | "skipped"; readonly reason: string }[];
}

/** Use the shared archive encoding and its existing unknown-field overlay for media preflight. */
export function mediaProjectArchiveBytes(project: Project): number {
  const preserved = extractPreservedUnknown(project, inspectProjectCompatibility(project));
  return utf8ByteLength(stringifyProjectArchive(project, preserved));
}

/** A sender cannot supply the receiving project's evidence of the original bytes. */
export function receivingMediaFingerprint(project: Project, slot: ProjectMediaSlot): string | undefined {
  const metadata = withCanvasMediaMetadata(project, slot);
  const current = resolveMediaFingerprint(slot.uri, { sha256: metadata.declaredSha256 });
  if (current.declaredSha256Matches === false) return undefined;
  const hashes = new Set<string>();
  if (current.sha256) hashes.add(current.sha256.toLowerCase());
  for (const entry of project.mediaManifest ?? []) {
    if (entry.id !== slot.id || entry.ownerKind !== slot.ownerKind || entry.ownerId !== slot.ownerId ||
      entry.field !== slot.field || entry.mediaKind !== slot.mediaKind) continue;
    if (entry.version && metadata.version && entry.version !== metadata.version) continue;
    if (entry.sha256) hashes.add(entry.sha256.toLowerCase());
  }
  return hashes.size === 1 ? hashes.values().next().value : undefined;
}

/** The existing canvas schema carries these fields even when its slot traversal omits them. */
export function withCanvasMediaMetadata(project: Project, slot: ProjectMediaSlot): ProjectMediaSlot {
  if (slot.ownerKind !== "canvas_asset") return slot;
  const asset = project.canvasBindings?.assets[slot.ownerIndex];
  if (!asset) return slot;
  return { ...slot, version: asset.version, declaredSha256: asset.sha256,
    declaredSizeBytes: asset.size_bytes, declaredMimeType: asset.mime_type,
    licenseStatus: asset.license_status ?? slot.licenseStatus };
}

/** Finds actual finalized consumers of a shared slot as well as shot-owned media. */
export function mediaSlotHasFinalizedConsumer(project: Project, slot: ProjectMediaSlot): boolean {
  if (slot.path[0] === "shots") return project.shots[slot.ownerIndex]?.finalized === true;
  const characterId = slot.path[0] === "characters" ? project.characters[slot.ownerIndex]?.id : undefined;
  const sceneId = slot.path[0] === "scenes" ? project.scenes[slot.ownerIndex]?.id : undefined;
  return project.shots.some(shot => {
    if (!shot.finalized) return false;
    if (characterId && (shot.characterPackIds?.includes(characterId) ||
      shot.subjectGroups?.some(group => group.characterPackId === characterId) ||
      shot.stageBlocking?.some(actor => actor.characterPackId === characterId))) return true;
    if (sceneId && shot.sceneSpecId === sceneId) return true;
    if (slot.ownerKind === "project_media_asset" && (
      shot.semanticLayers?.some(layer => layer.referenceAssetId === slot.ownerId) ||
      Object.values(shot.recipeMedia ?? {}).includes(slot.ownerId))) return true;
    return (project.canvasBindings?.edges ?? []).some(edge => edge.target === shot.id && (
      edge.source === slot.ownerId || project.canvasBindings?.assets.some(asset => asset.id === edge.source && (
        (characterId !== undefined && asset.characterPackId === characterId) ||
        (sceneId !== undefined && asset.sceneSpecId === sceneId)))));
  });
}

/** Applies embedded entries from a portable media pack to matching slots (by id + sha256). */
export function applyPortableMediaPack(project: Project, pack: PortableMediaPack): PortablePackApplyResult {
  if (pack.projectId !== project.id) {
    return {
      project,
      reason: "project_mismatch",
      appliedSlotIds: [],
      skippedSlotIds: pack.entries.map((entry) => entry.slotId),
      slotResults: pack.entries.map(entry => ({ slotId: entry.slotId, status: "skipped", reason: "project_mismatch" })),
    };
  }
  let working = project;
  const index = retakeMediaIndex(project);
  const applied: string[] = [];
  const skipped: string[] = [];
  const slotResults: { slotId: string; status: "applied" | "skipped"; reason: string }[] = [];
  const slots = collectProjectMediaSlots(project).map(slot => withCanvasMediaMetadata(project, slot));
  const seen = new Set<string>();
  const firstEntry = new Map<string, PortableMediaPackEntry>();
  const conflicting = new Set<string>();
  for (const entry of pack.entries) {
    const first = firstEntry.get(entry.slotId);
    if (first && (first.dataUrl !== entry.dataUrl || first.mediaKind !== entry.mediaKind ||
      first.sha256?.toLowerCase() !== entry.sha256?.toLowerCase())) conflicting.add(entry.slotId);
    else firstEntry.set(entry.slotId, entry);
  }
  const skip = (slotId: string, reason: string) => {
    skipped.push(slotId);
    slotResults.push({ slotId, status: "skipped", reason });
  };
  for (const entry of pack.entries) {
    if (conflicting.has(entry.slotId)) { skip(entry.slotId, "conflicting_entries"); continue; }
    if (seen.has(entry.slotId)) { skip(entry.slotId, "duplicate_entry"); continue; }
    seen.add(entry.slotId);
    if (!entry.dataUrl) {
      skip(entry.slotId, "missing_content");
      continue;
    }
    const slot = slots.find((item) => item.id === entry.slotId);
    if (!slot) {
      skip(entry.slotId, "slot_missing");
      continue;
    }
    if (isImmutableMediaSlot(slot)) {
      skip(entry.slotId, "immutable_history"); continue;
    }
    if (entry.mediaKind !== slot.mediaKind) { skip(entry.slotId, "media_kind_mismatch"); continue; }
    const actualSha = contentSha256OfDataUrl(entry.dataUrl);
    const required = retakeMediaRequirement(index, slot);
    const video = required && required !== "conflict" && required.mime === "video/mp4";
    // A pack digest identifies incoming bytes. It cannot establish the receiving slot's
    // existing fingerprint or verified rights. Retakes use the recorded history below.
    const expected = required && required !== "conflict" ? required.sha256 : receivingMediaFingerprint(project, slot);
    if (!expected) { skip(entry.slotId, "fingerprint_missing"); continue; }
    if (!actualSha || (entry.sha256 && actualSha !== entry.sha256.toLowerCase()) ||
      actualSha !== expected.toLowerCase() || !preservesRetakeMedia(required, actualSha, entry.dataUrl)) {
      skip(entry.slotId, "fingerprint_mismatch");
      continue;
    }
    const decoded = decodeDataUrlBytes(entry.dataUrl);
    if (!decoded || decoded.bytes.length > MAX_LOCAL_MEDIA_FILE_BYTES) {
      skip(entry.slotId, "invalid_content");
      continue;
    }
    const kind = decoded.mimeType.startsWith("image/") ? "image" : decoded.mimeType.startsWith("video/") ? "video" : decoded.mimeType.startsWith("audio/") ? "audio" : "vrm";
    if (kind !== slot.mediaKind || (entry.mimeType && entry.mimeType !== decoded.mimeType)) {
      skip(entry.slotId, "media_kind_mismatch"); continue;
    }
    const updated = setProjectMediaSlotUri(working, entry.slotId, entry.dataUrl);
    if (!updated) {
      skip(entry.slotId, "slot_missing");
      continue;
    }
    if (video) {
      restoreVideoMetadata(updated, slot, actualSha, decoded.bytes.length);
    }
    if (["project_media_asset", "character_ref", "scene_ref", "canvas_asset"].includes(slot.ownerKind)) {
      const target = resolveProjectMediaPath(updated, slot.path);
      if (target && !Array.isArray(target.parent)) {
        const metadata = { sha256: actualSha, size_bytes: decoded.bytes.length, mime_type: decoded.mimeType, source: "embedded" };
        for (const [key, value] of Object.entries(metadata)) {
          if (Object.hasOwn(target.parent, key)) target.parent[key] = value;
        }
        delete target.parent["missing_reason"];
      }
    }
    if (updated.mediaManifest) updated.mediaManifest = updated.mediaManifest.map(item => {
      if (item.id !== slot.id) return item;
      const next = { ...item, source: "embedded" as const, relinkStatus: "relinked" as const,
        sha256: actualSha, sizeBytes: decoded.bytes.length, mimeType: decoded.mimeType, licenseStatus: slot.licenseStatus };
      delete next.uri;
      delete next.missingReason;
      return next;
    });
    working = updated;
    applied.push(entry.slotId);
    slotResults.push({ slotId: entry.slotId, status: "applied", reason: "restored" });
  }
  if (applied.length && mediaProjectArchiveBytes(working) > MAX_PROJECT_ARCHIVE_BYTES) {
    return { project, reason: "archive_too_large", appliedSlotIds: [], skippedSlotIds: pack.entries.map(entry => entry.slotId),
      slotResults: pack.entries.map(entry => ({ slotId: entry.slotId, status: "skipped", reason: "archive_too_large" })) };
  }
  return { project: working, appliedSlotIds: applied, skippedSlotIds: skipped, slotResults };
}

export function classifyIntakeOriginFromUri(uri: string | undefined): MediaIntakeOrigin {
  if (!uri) return "unknown";
  const trimmed = uri.trim();
  if (trimmed.startsWith("data:")) return "paste";
  if (/^https?:\/\//i.test(trimmed)) return "url";
  const classification = classifyProjectMediaUri(trimmed);
  if (classification.relinkStatus !== "portable") return "imported";
  return "unknown";
}
