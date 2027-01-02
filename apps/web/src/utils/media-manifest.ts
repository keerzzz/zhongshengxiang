/**
 * Project media manifest, portability audit, content fingerprinting, relink and
 * share-copy sanitization helpers (R12/R14).
 *
 * Unifies slot coverage with `@zsx/spec` `collectProjectMediaSlots` / `findNonPortableMedia`:
 * characters/scenes refs, VRM, canvas assets, shot keyframes, control pack, stage actors,
 * retakes, derived generation media, generation records (candidates/references/camera
 * keyframes/request refs/nested params) are all covered by the same audit and manifest.
 *
 * Content fingerprints are byte SHA-256 for decodable embedded content; unknown content
 * stays unknown (never hashes URI text). Embedded data URLs are not re-embedded in the
 * manifest; entries use slot, size, content fingerprint and source pointer.
 */
import {
  MAX_PROJECT_ARCHIVE_BYTES,
  stringifyProjectArchive,
  STRIPPED_MEDIA_URI,
  classifyProjectMediaUri,
  collectProjectMediaSlots,
  contentSha256OfDataUrl as specContentSha256OfDataUrl,
  decodeDataUrlBytes,
  findNonPortableMedia,
  findProjectMediaSlot,
  findSensitiveSignaturePaths,
  projectHasSensitiveSignatures,
  resolveMediaFingerprint as specResolveMediaFingerprint,
  resolveProjectMediaPath,
  sha256HexFromBytes,
  stripSensitiveSignaturesFromText,
  textContainsSensitiveSignature,
  utf8ByteLength,
  type MediaFingerprintInput,
  type NonPortableMediaReference,
  type Project,
  type ProjectMediaManifestEntry,
  type ProjectMediaPath,
  type ProjectMediaReasonCode,
  type ProjectMediaSlot,
  type ResolvedMediaFingerprint,
} from "@zsx/spec";

import {
  detectImageMetadataFromUri,
  isImmutableMediaSlot,
  mediaProjectArchiveBytes,
  mediaSlotHasFinalizedConsumer,
  MAX_LOCAL_MEDIA_FILE_BYTES,
  preservesRetakeMedia,
  restoreVideoMetadata,
  retakeMediaIndex,
  retakeMediaRequirement,
  receivingMediaFingerprint,
  withCanvasMediaMetadata,
} from "./media-intake.js";

export type MediaKind = ProjectMediaManifestEntry["mediaKind"];
export type MediaSource = NonNullable<ProjectMediaManifestEntry["source"]>;
export type MediaLicenseStatus = NonNullable<ProjectMediaManifestEntry["licenseStatus"]>;
export type MediaRelinkStatus = NonNullable<ProjectMediaManifestEntry["relinkStatus"]>;
export type { ProjectMediaPath, ProjectMediaReasonCode, ResolvedMediaFingerprint };

export const PROJECT_ARCHIVE_LIMIT_BYTES = MAX_PROJECT_ARCHIVE_BYTES;

export interface MediaManifestOptions {
  /** Optional caller-provided digests/sizes/license for URIs that cannot be decoded locally. */
  readonly media?: ReadonlyArray<{
    readonly uri: string;
    readonly mimeType?: string;
    readonly sha256?: string;
    readonly sizeBytes?: number;
    readonly licenseStatus?: MediaLicenseStatus;
  }>;
  /** Override the clock for deterministic tests. */
  readonly now?: string;
}

export interface MediaSlot {
  readonly id: string;
  readonly ownerKind: string;
  readonly ownerId: string;
  readonly ownerIndex: number;
  readonly field: string;
  readonly itemIndex?: number;
  readonly path: ProjectMediaPath;
  readonly mediaKind: MediaKind;
  readonly uri: string | undefined;
  readonly purpose: string;
  readonly version?: string;
  readonly declaredSha256?: string;
  readonly declaredMimeType?: string;
  readonly declaredSizeBytes?: number;
  readonly licenseStatus: MediaLicenseStatus;
  readonly missingReason?: string;
  readonly assetSlot?: string;
  readonly origin?: string;
}

export interface ReconcileResult {
  readonly entries: ProjectMediaManifestEntry[];
  readonly missingCount: number;
  readonly needsRelinkCount: number;
  readonly portableCount: number;
}

export interface RelinkCandidate {
  readonly name: string;
  readonly mimeType: string;
  readonly bytes: Uint8Array;
}

export interface ValidatedRelinkFile {
  readonly ok: true;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly dataUrl: string;
}

export interface InvalidRelinkFile {
  readonly ok: false;
  readonly reason: string;
}

export type RelinkFileValidation = ValidatedRelinkFile | InvalidRelinkFile;

export type RelinkResult =
  | {
      readonly ok: true;
      readonly project: Project;
      readonly entry: ProjectMediaManifestEntry;
      readonly previousSha256?: string | undefined;
      readonly previousVersion?: string | undefined;
    }
  | { readonly ok: false; readonly reason: string; readonly project?: undefined };

export interface MediaValidationOptions {
  readonly now?: string;
  /** Explicit replacement of a confirmed asset: allow a different content digest. */
  readonly allowContentMismatch?: boolean;
}

export interface ProjectMediaHandoffIssue {
  readonly slotId: string;
  readonly ownerKind: string;
  readonly ownerId: string;
  readonly field: string;
  readonly itemIndex?: number | undefined;
  readonly path: ProjectMediaPath;
  /** Sensitive signed URLs are redacted so even a serialized audit never carries secrets. */
  readonly uri?: string | undefined;
  readonly reason: string;
  readonly reasonCode: ProjectMediaReasonCode;
  readonly category: "non_portable" | "sensitive";
  readonly sensitive: boolean;
  readonly sanitizable: boolean;
  readonly manifestState?: MediaRelinkStatus | "absent" | undefined;
}

export interface ProjectMediaHandoffAudit {
  readonly slotCount: number;
  readonly portableCount: number;
  readonly nonPortableCount: number;
  readonly sensitiveCount: number;
  readonly missingCount: number;
  readonly issues: readonly ProjectMediaHandoffIssue[];
  readonly manifestEntryCount: number;
  readonly manifestIssues: readonly string[];
  readonly hasSensitiveSignatures: boolean;
  readonly sensitiveSignaturePaths: readonly ProjectMediaPath[];
  readonly requiresSanitization: boolean;
  readonly productionReady: boolean;
  readonly productionBlockers: readonly string[];
}

export interface StrippedMediaUri {
  readonly slotId: string;
  readonly ownerKind: string;
  readonly ownerId: string;
  readonly field: string;
  readonly path: ProjectMediaPath;
  readonly reasonCode: ProjectMediaReasonCode;
  readonly category: "non_portable" | "sensitive";
  readonly sensitive: boolean;
}

export interface SanitizeProjectResult {
  readonly project: Project;
  readonly changed: boolean;
  readonly changedPaths: readonly ProjectMediaPath[];
  readonly strippedUris: readonly StrippedMediaUri[];
  readonly redactedTextPaths: readonly ProjectMediaPath[];
  readonly auditBefore: ProjectMediaHandoffAudit;
  readonly auditAfter: ProjectMediaHandoffAudit;
}

export type ProjectMediaSanitizeResult = SanitizeProjectResult;

export interface ProjectArchiveBudgetOptions {
  readonly limitBytes?: number | undefined;
  /** Measure with this manifest attached instead of the project’s current manifest. */
  readonly manifest?: readonly ProjectMediaManifestEntry[] | undefined;
  readonly preservedUnknown?: Readonly<Record<string, unknown>> | undefined;
}

export interface ProjectArchiveBudget {
  readonly bytes: number;
  readonly limitBytes: number;
  readonly withinLimit: boolean;
  readonly remainingBytes: number;
  readonly embeddedMediaCount: number;
  readonly embeddedMediaBytes: number;
  readonly embeddedDataUrlBytes: number;
  readonly manifestEntryCount: number;
  readonly manifestBytes: number;
  readonly manifestDuplicatesEmbeddedContent: boolean;
  readonly externalizeRecommended: boolean;
  readonly hint?: string | undefined;
}

export type ProjectArchiveExportMode = "backup" | "share";

export interface PrepareProjectArchiveOptions {
  readonly mode?: ProjectArchiveExportMode | undefined;
  readonly now?: string | undefined;
  readonly media?: MediaManifestOptions["media"] | undefined;
  readonly preservedUnknown?: Readonly<Record<string, unknown>> | undefined;
}

export interface PreparedProjectArchive {
  readonly project: Project;
  readonly manifest: readonly ProjectMediaManifestEntry[];
  readonly audit: ProjectMediaHandoffAudit;
  readonly budget: ProjectArchiveBudget;
  readonly mode: ProjectArchiveExportMode;
  readonly sanitized: boolean;
  readonly changedPaths: readonly ProjectMediaPath[];
  readonly strippedUris: readonly StrippedMediaUri[];
}

const EXTENSION_MIME: Record<string, { mime: string; kind: MediaKind }> = {
  png: { mime: "image/png", kind: "image" },
  jpg: { mime: "image/jpeg", kind: "image" },
  jpeg: { mime: "image/jpeg", kind: "image" },
  webp: { mime: "image/webp", kind: "image" },
  gif: { mime: "image/gif", kind: "image" },
  bmp: { mime: "image/bmp", kind: "image" },
  svg: { mime: "image/svg+xml", kind: "image" },
  mp4: { mime: "video/mp4", kind: "video" },
  webm: { mime: "video/webm", kind: "video" },
  mov: { mime: "video/quicktime", kind: "video" },
  mp3: { mime: "audio/mpeg", kind: "audio" },
  wav: { mime: "audio/wav", kind: "audio" },
  ogg: { mime: "audio/ogg", kind: "audio" },
  m4a: { mime: "audio/mp4", kind: "audio" },
  flac: { mime: "audio/flac", kind: "audio" },
  vrm: { mime: "model/vrm", kind: "vrm" },
  glb: { mime: "model/gltf-binary", kind: "vrm" },
};

const MIME_KIND: Record<string, MediaKind> = {
  "image/png": "image",
  "image/jpeg": "image",
  "image/jpg": "image",
  "image/webp": "image",
  "image/gif": "image",
  "image/bmp": "image",
  "image/svg+xml": "image",
  "video/mp4": "video",
  "video/webm": "video",
  "video/quicktime": "video",
  "audio/mpeg": "audio",
  "audio/mp3": "audio",
  "audio/wav": "audio",
  "audio/x-wav": "audio",
  "audio/ogg": "audio",
  "audio/mp4": "audio",
  "audio/flac": "audio",
  "model/vrm": "vrm",
  "model/gltf-binary": "vrm",
  "application/octet-stream": "vrm",
};

export function mediaKindFromMime(mimeType: string | undefined): MediaKind | undefined {
  if (!mimeType) return undefined;
  return MIME_KIND[mimeType.trim().toLowerCase()];
}

export function mediaKindFromName(name: string): { mime: string; kind: MediaKind } | undefined {
  const ext = name.trim().toLowerCase().split(".").pop() ?? "";
  return EXTENSION_MIME[ext];
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof btoa === "function") {
    let binary = "";
    for (let i = 0; i < bytes.length; i += 1) {
      binary += String.fromCharCode(bytes[i]!);
    }
    return btoa(binary);
  }
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  throw new Error("No base64 encoder available");
}

export interface DecodedDataUrl {
  readonly mimeType: string;
  readonly bytes: Uint8Array;
}

export function decodeDataUrl(uri: string): DecodedDataUrl | undefined {
  return decodeDataUrlBytes(uri);
}

/** SHA-256 of raw bytes using WebCrypto when available, falling back to the exact JS byte implementation. */
export async function sha256Bytes(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle?.digest) {
    try {
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      const digest = await subtle.digest("SHA-256", buffer);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    } catch {
      // Fall back to the deterministic pure-JS byte implementation below.
    }
  }
  return sha256HexFromBytes(bytes);
}

/** Byte SHA-256 of decodable data URL content. Never hashes URI text. */
export function contentSha256OfDataUrl(uri: string | undefined): string | undefined {
  return specContentSha256OfDataUrl(uri);
}

export function resolveMediaContentFingerprint(
  uri: string | undefined,
  declared: MediaFingerprintInput = {},
): ResolvedMediaFingerprint {
  return specResolveMediaFingerprint(uri, declared);
}

function kindMatchesMagic(kind: MediaKind, bytes: Uint8Array): boolean {
  if (bytes.length === 0) return false;
  const startsWith = (...sig: number[]) => sig.every((v, i) => bytes[i] === v);
  switch (kind) {
    case "image":
      return (
        startsWith(0x89, 0x50, 0x4e, 0x47) || // PNG
        startsWith(0xff, 0xd8, 0xff) || // JPEG
        (startsWith(0x47, 0x49, 0x46, 0x38) && (bytes[4] === 0x37 || bytes[4] === 0x39)) || // GIF
        (startsWith(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) || // WEBP
        startsWith(0x42, 0x4d) || // BMP
        bytes[0] === 0x3c // SVG/XML
      );
    case "video":
      return (
        (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) || // MP4/MOV ftyp
        startsWith(0x1a, 0x45, 0xdf, 0xa3) // WebM/MKV
      );
    case "audio":
      return (
        startsWith(0x52, 0x49, 0x46, 0x46) || // RIFF WAV
        startsWith(0x49, 0x44, 0x33) || // ID3 MP3
        startsWith(0x4f, 0x67, 0x67, 0x53) || // Ogg
        startsWith(0x66, 0x4c, 0x61, 0x43) || // FLAC
        startsWith(0xff, 0xfb) || startsWith(0xff, 0xf3) // MP3 frame
      );
    case "vrm":
      return (
        startsWith(0x67, 0x6c, 0x54, 0x46) || // GLB
        bytes[0] === 0x7b // JSON VRM metadata
      );
  }
}

function validateMagic(mimeType: string, kind: MediaKind, bytes: Uint8Array): boolean {
  if (mimeType === "image/svg+xml") {
    const head = new TextDecoder().decode(bytes.slice(0, 256)).trimStart().toLowerCase();
    return head.startsWith("<svg") || head.startsWith("<?xml") || head.startsWith("<!--");
  }
  if (mimeType === "model/vrm" || mimeType === "application/octet-stream") {
    return kindMatchesMagic("vrm", bytes) || kindMatchesMagic("image", bytes);
  }
  return kindMatchesMagic(kind, bytes);
}

function classifyUri(uri: string | undefined): {
  source: MediaSource;
  relinkStatus: MediaRelinkStatus;
  missingReason?: string;
  sensitive: boolean;
  category: "portable" | "non_portable" | "sensitive";
} {
  const classification = classifyProjectMediaUri(uri);
  return {
    source: classification.source,
    relinkStatus: classification.relinkStatus,
    sensitive: classification.sensitive,
    category: classification.category,
    ...(classification.reason !== undefined ? { missingReason: classification.reason } : {}),
  };
}

/** Manifest entries keep a URI only for plain portable http(s) URLs. */
function manifestUriFor(
  classification: ReturnType<typeof classifyUri>,
  uri: string | undefined,
): string | undefined {
  if (uri === undefined) return undefined;
  if (classification.source === "url" && classification.relinkStatus === "portable" && !classification.sensitive) {
    return uri;
  }
  return undefined;
}

function nextMediaVersion(previous: string | undefined): string {
  if (previous === undefined || previous.trim().length === 0) return "v1";
  const trimmed = previous.trim();
  const vMatch = /^v(\d+)$/i.exec(trimmed);
  if (vMatch) return `v${Number(vMatch[1]) + 1}`;
  const nMatch = /^(\d+)$/.exec(trimmed);
  if (nMatch) return String(Number(nMatch[1]) + 1);
  return "v2";
}

function safeOriginalUri(previousUri: string | undefined): string | undefined {
  if (previousUri === undefined) return undefined;
  const value = previousUri.trim();
  if (!value || value.length > 2048) return undefined;
  if (/^data:/i.test(value)) return undefined;
  if (textContainsSensitiveSignature(value)) return undefined;
  const classification = classifyProjectMediaUri(value);
  if (classification.sensitive) return undefined;
  return value;
}

function toMediaSlot(slot: ProjectMediaSlot): MediaSlot {
  return {
    id: slot.id,
    ownerKind: slot.ownerKind,
    ownerId: slot.ownerId,
    ownerIndex: slot.ownerIndex,
    field: slot.field,
    ...(slot.itemIndex !== undefined ? { itemIndex: slot.itemIndex } : {}),
    path: slot.path,
    mediaKind: slot.mediaKind,
    uri: slot.uri,
    purpose: slot.purpose,
    ...(slot.version !== undefined ? { version: slot.version } : {}),
    ...(slot.declaredSha256 !== undefined ? { declaredSha256: slot.declaredSha256 } : {}),
    ...(slot.declaredMimeType !== undefined ? { declaredMimeType: slot.declaredMimeType } : {}),
    ...(slot.declaredSizeBytes !== undefined ? { declaredSizeBytes: slot.declaredSizeBytes } : {}),
    licenseStatus: slot.licenseStatus,
    ...(slot.missingReason !== undefined ? { missingReason: slot.missingReason } : {}),
    ...(slot.assetSlot !== undefined ? { assetSlot: slot.assetSlot } : {}),
    ...(slot.origin !== undefined ? { origin: slot.origin } : {}),
  };
}

/** Enumerates every schema-defined media slot in deterministic traversal order. */
export function collectMediaSlots(project: Project): MediaSlot[] {
  return collectProjectMediaSlots(project).map(slot => toMediaSlot(withCanvasMediaMetadata(project, slot)));
}

async function buildEntry(slot: MediaSlot, options: MediaManifestOptions): Promise<ProjectMediaManifestEntry> {
  const classification = classifyUri(slot.uri);
  const provided = slot.uri !== undefined ? options.media?.find((item) => item.uri === slot.uri) : undefined;
  const fingerprint = resolveMediaContentFingerprint(slot.uri, {
    ...(slot.declaredSha256 !== undefined ? { sha256: slot.declaredSha256 } : provided?.sha256 !== undefined ? { sha256: provided.sha256 } : {}),
    ...(slot.declaredSizeBytes !== undefined ? { sizeBytes: slot.declaredSizeBytes } : provided?.sizeBytes !== undefined ? { sizeBytes: provided.sizeBytes } : {}),
    ...(slot.declaredMimeType !== undefined ? { mimeType: slot.declaredMimeType } : provided?.mimeType !== undefined ? { mimeType: provided.mimeType } : {}),
  });
  let mimeType = fingerprint.mimeType ?? slot.declaredMimeType ?? provided?.mimeType;
  if (mimeType === undefined && slot.uri !== undefined && !/^data:/i.test(slot.uri.trim())) {
    mimeType = mediaKindFromName(slot.uri)?.mime;
  }
  const licenseStatus: MediaLicenseStatus =
    slot.licenseStatus !== "unknown" ? slot.licenseStatus : (provided?.licenseStatus ?? "unknown");
  const uri = manifestUriFor(classification, slot.uri);
  const decodedImage =
    slot.mediaKind === "image" && slot.uri !== undefined ? detectImageMetadataFromUri(slot.uri) : undefined;
  return {
    id: slot.id,
    ownerKind: slot.ownerKind,
    ownerId: slot.ownerId,
    field: slot.field,
    mediaKind: slot.mediaKind,
    ...(uri !== undefined ? { uri } : {}),
    source: classification.source,
    purpose: slot.purpose,
    ...(slot.version !== undefined ? { version: slot.version } : {}),
    ...(fingerprint.sha256 !== undefined ? { sha256: fingerprint.sha256 } : {}),
    ...(fingerprint.sizeBytes !== undefined ? { sizeBytes: fingerprint.sizeBytes } : {}),
    ...(mimeType !== undefined ? { mimeType } : {}),
    licenseStatus,
    ...(classification.missingReason !== undefined ? { missingReason: classification.missingReason } : {}),
    relinkStatus: classification.relinkStatus,
    ...(slot.assetSlot !== undefined ? { assetSlot: slot.assetSlot as ProjectMediaManifestEntry["assetSlot"] } : {}),
    ...(slot.origin !== undefined ? { origin: slot.origin as ProjectMediaManifestEntry["origin"] } : {}),
    ...(decodedImage && decodedImage.format !== "unknown"
      ? {
          detectedFormat: decodedImage.format,
          ...(decodedImage.width !== undefined ? { width: decodedImage.width } : {}),
          ...(decodedImage.height !== undefined ? { height: decodedImage.height } : {}),
          hasMetadata: decodedImage.hasMetadata,
        }
      : {}),
  };
}

/** Builds a portable media manifest for a project without fetching any external URI. */
export async function buildProjectMediaManifest(
  project: Project,
  options: MediaManifestOptions = {},
): Promise<ProjectMediaManifestEntry[]> {
  const slots = collectMediaSlots(project);
  const entries: ProjectMediaManifestEntry[] = [];
  for (const slot of slots) {
    entries.push(await buildEntry(slot, options));
  }
  return entries;
}

export function reconcileProjectMediaManifest(
  project: Project,
  manifest: readonly ProjectMediaManifestEntry[],
): ReconcileResult {
  const slots = collectMediaSlots(project);
  const currentIds = new Set(slots.map((slot) => slot.id));
  const previousById = new Map(manifest.map((entry) => [entry.id, entry]));
  const entries: ProjectMediaManifestEntry[] = [];
  for (const slot of slots) {
    const previous = previousById.get(slot.id);
    const classification = classifyUri(slot.uri);
    const wasRelinked = previous?.relinkStatus === "relinked" && classification.relinkStatus === "portable";
    const relinkStatus: MediaRelinkStatus = wasRelinked ? "relinked" : classification.relinkStatus;
    const decoded = slot.uri !== undefined && /^data:/i.test(slot.uri.trim()) ? decodeDataUrlBytes(slot.uri) : undefined;
    const base: ProjectMediaManifestEntry = previous ?? {
      id: slot.id,
      ownerKind: slot.ownerKind,
      ownerId: slot.ownerId,
      field: slot.field,
      mediaKind: slot.mediaKind,
      purpose: slot.purpose,
      licenseStatus: slot.licenseStatus,
    };
    const { missingReason: _previousReason, uri: _previousUri, ...withoutReason } = base;
    const uri = manifestUriFor(classification, slot.uri);
    const keepPreviousFingerprint = decoded === undefined && previous !== undefined && previous.source !== "embedded";
    const sha256 = decoded !== undefined
      ? specContentSha256OfDataUrl(slot.uri)
      : keepPreviousFingerprint
        ? previous.sha256
        : undefined;
    const sizeBytes = decoded !== undefined
      ? decoded.bytes.byteLength
      : keepPreviousFingerprint
        ? previous.sizeBytes
        : undefined;
    const mimeType = decoded !== undefined
      ? decoded.mimeType
      : keepPreviousFingerprint
        ? previous.mimeType
        : undefined;
    entries.push({
      ...withoutReason,
      ...(uri !== undefined ? { uri } : {}),
      source: classification.source,
      ...(sha256 !== undefined ? { sha256 } : {}),
      ...(sizeBytes !== undefined ? { sizeBytes } : {}),
      ...(mimeType !== undefined ? { mimeType } : {}),
      ...(classification.missingReason !== undefined
        ? { missingReason: classification.missingReason }
        : {}),
      relinkStatus,
      ...(wasRelinked && previous?.version !== undefined ? { version: previous.version } : {}),
    });
  }
  const orphaned = manifest.filter((entry) => !currentIds.has(entry.id) && entry.relinkStatus !== "missing");
  entries.push(
    ...orphaned.map((entry) => {
      const { uri: _uri, ...rest } = entry;
      return {
        ...rest,
        relinkStatus: "missing" as const,
        missingReason: "media slot no longer present in project",
      };
    }),
  );
  return {
    entries,
    missingCount: entries.filter((entry) => entry.relinkStatus === "missing").length,
    needsRelinkCount: entries.filter((entry) => entry.relinkStatus === "needs_relink").length,
    portableCount: entries.filter((entry) => entry.relinkStatus === "portable" || entry.relinkStatus === "relinked").length,
  };
}

/** Attaches a freshly computed manifest to a project copy (`Project.mediaManifest`). */
export async function syncProjectMediaManifest(
  project: Project,
  options: MediaManifestOptions = {},
): Promise<Project> {
  const manifest = await buildProjectMediaManifest(project, options);
  return { ...project, mediaManifest: manifest };
}

/** Validates a candidate replacement file for a manifest entry before any state mutation. */
export async function validateRelinkMediaFile(
  entry: ProjectMediaManifestEntry,
  candidate: RelinkCandidate,
  options: MediaValidationOptions = {},
): Promise<RelinkFileValidation> {
  if (!candidate || candidate.bytes.byteLength === 0) {
    return { ok: false, reason: "replacement file is empty" };
  }
  if (candidate.bytes.byteLength > MAX_LOCAL_MEDIA_FILE_BYTES) {
    return { ok: false, reason: "replacement file exceeds 5 MiB" };
  }
  const extension = mediaKindFromName(candidate.name);
  const declaredMime = candidate.mimeType.trim().toLowerCase();
  const kindFromDeclared = mediaKindFromMime(declaredMime);
  const kindFromName = extension?.kind;
  const detectedKind = kindFromDeclared ?? kindFromName;
  if (!detectedKind) {
    return { ok: false, reason: `unsupported media type: ${declaredMime || candidate.name}` };
  }
  if (detectedKind !== entry.mediaKind) {
    return { ok: false, reason: `media kind mismatch: expected ${entry.mediaKind}, got ${detectedKind}` };
  }
  const resolvedMime =
    kindFromDeclared === entry.mediaKind
      ? declaredMime
      : kindFromName === entry.mediaKind && extension
        ? extension.mime
        : declaredMime;
  if (!validateMagic(resolvedMime, entry.mediaKind, candidate.bytes)) {
    return { ok: false, reason: `file content does not match declared ${resolvedMime} media signature` };
  }
  const sha256 = await sha256Bytes(candidate.bytes);
  if (entry.sha256 !== undefined && entry.sha256.toLowerCase() !== sha256.toLowerCase()) {
    if (!options.allowContentMismatch) {
      return {
        ok: false,
        reason:
          "replacement content digest does not match the confirmed asset digest; use explicit replacement to change the asset",
      };
    }
  }
  return {
    ok: true,
    mimeType: resolvedMime,
    sizeBytes: candidate.bytes.byteLength,
    sha256,
    dataUrl: `data:${resolvedMime};base64,${bytesToBase64(candidate.bytes)}`,
  };
}

function deepCloneProject(project: Project): Project {
  return structuredClone(project);
}

type MutableRecord = Record<string, unknown>;

function applyUriToRefMetadata(
  ownerKind: string,
  ref: MutableRecord,
  update: { uri: string; sha256: string; sizeBytes: number; mimeType: string; now: string },
  previousUri: string | undefined,
): void {
  if (ownerKind === "generation_reference") {
    ref["sha256"] = update.sha256;
    ref["version"] = nextMediaVersion(typeof ref["version"] === "string" ? ref["version"] : undefined);
    ref["licenseStatus"] = "unknown";
    return;
  }
  ref["sha256"] = update.sha256;
  ref["size_bytes"] = update.sizeBytes;
  ref["mime_type"] = update.mimeType;
  ref["source"] = "embedded";
  ref["origin"] = "file";
  delete ref["missing_reason"];
  delete ref["license_verified"];
  ref["license_status"] = ref["license_status"] === "restricted" ? "restricted" : "unknown";
  const image = detectImageMetadataFromUri(update.uri);
  for (const key of ["detected_format", "detected_width", "detected_height", "has_metadata"]) delete ref[key];
  if (image && image.format !== "unknown") {
    ref["detected_format"] = image.format;
    if (image.width !== undefined) ref["detected_width"] = image.width;
    if (image.height !== undefined) ref["detected_height"] = image.height;
    ref["has_metadata"] = image.hasMetadata;
  }
  ref["version"] = nextMediaVersion(typeof ref["version"] === "string" ? ref["version"] : undefined);
  if (ownerKind === "canvas_asset") return;
  ref["relinked_at"] = update.now;
  const original = safeOriginalUri(previousUri);
  if (!ref["original_uri"] && original !== undefined) {
    ref["original_uri"] = original;
  }
}

const REF_OWNER_KINDS = new Set([
  "canvas_asset",
  "project_media_asset",
  "character_ref",
  "scene_ref",
  "shot_retake_ref",
  "generation_character_ref",
  "generation_scene_ref",
  "generation_reference",
]);

async function updateMediaWithFile(
  project: Project,
  entry: ProjectMediaManifestEntry,
  candidate: RelinkCandidate,
  options: MediaValidationOptions,
): Promise<RelinkResult> {
  const found = findProjectMediaSlot(project, entry.id);
  const slot = found ? withCanvasMediaMetadata(project, found) : undefined;
  if (!slot) {
    return { ok: false, reason: "media slot not found in project" };
  }
  if (isImmutableMediaSlot(slot)) {
    return {
      ok: false,
      reason:
        "recorded history is immutable; reconnect media in the current draft instead",
    };
  }
  const required = retakeMediaRequirement(retakeMediaIndex(project), slot);
  if (required === "conflict") return { ok: false, reason: "conflicting retake history" };
  const video = required?.mime === "video/mp4";
  // A freshly rebuilt manifest fingerprints the damaged bytes, not the original file.
  const validation = await validateRelinkMediaFile(
    video && required.sha256 ? { ...entry, sha256: required.sha256 } : entry, candidate, options,
  );
  if (!validation.ok) return validation;
  if (!preservesRetakeMedia(required, validation.sha256, validation.dataUrl)) {
    return { ok: false, reason: "retake history requires the original media bytes" };
  }
  const finalized = mediaSlotHasFinalizedConsumer(project, slot);
  if (finalized && receivingMediaFingerprint(project, slot) !== validation.sha256 &&
    !(required && required.sha256 === validation.sha256)) {
    return { ok: false, reason: "finalized media can only be restored from the original matching bytes" };
  }
  const copy = deepCloneProject(project);
  const target = resolveProjectMediaPath(copy, slot.path);
  if (!target) {
    return { ok: false, reason: "media slot not found in project" };
  }
  const now = options.now ?? new Date().toISOString();
  const previousUri = slot.uri;
  const previousSha = slot.declaredSha256 ?? specContentSha256OfDataUrl(previousUri);
  const previousVersion = slot.version;
  if (Array.isArray(target.parent)) {
    target.parent[Number(target.key)] = validation.dataUrl;
  } else {
    target.parent[String(target.key)] = validation.dataUrl;
  }
  if (video) {
    restoreVideoMetadata(copy, slot, validation.sha256, validation.sizeBytes);
  } else if (!finalized && REF_OWNER_KINDS.has(slot.ownerKind)) {
    applyUriToRefMetadata(slot.ownerKind, target.parent as MutableRecord, {
      uri: validation.dataUrl,
      sha256: validation.sha256,
      sizeBytes: validation.sizeBytes,
      mimeType: validation.mimeType,
      now,
    }, previousUri);
  } else if (slot.ownerKind === "generation_candidate") {
    const candidate = target.parent as MutableRecord;
    candidate["mediaSha256"] = validation.sha256;
    candidate["mediaVersion"] = nextMediaVersion(previousVersion);
  }
  const nextVersion = finalized ? (previousVersion ?? entry.version ?? "v1") : nextMediaVersion(previousVersion ?? entry.version);
  const updatedEntry: ProjectMediaManifestEntry = {
    ...entry,
    ownerKind: slot.ownerKind,
    ownerId: slot.ownerId,
    field: slot.field,
    mediaKind: slot.mediaKind,
    source: "embedded",
    purpose: entry.purpose ?? slot.purpose,
    version: nextVersion,
    sha256: validation.sha256,
    sizeBytes: validation.sizeBytes,
    mimeType: validation.mimeType,
    licenseStatus: video || finalized || slot.licenseStatus === "restricted" ? slot.licenseStatus : "unknown",
    relinkStatus: "relinked",
  };
  delete updatedEntry.uri;
  delete updatedEntry.missingReason;
  const previousManifest = project.mediaManifest ?? [];
  const nextManifest = previousManifest.some((item) => item.id === entry.id)
    ? previousManifest.map((item) => (item.id === entry.id ? updatedEntry : item))
    : [...previousManifest, updatedEntry];
  copy.mediaManifest = nextManifest;
  if (!inspectProjectArchiveBudget(copy).withinLimit) {
    return { ok: false, reason: "reconnected media would exceed the 25 MiB project archive limit" };
  }
  return {
    ok: true,
    project: copy,
    entry: updatedEntry,
    ...(previousSha !== undefined ? { previousSha256: previousSha } : {}),
    ...(previousVersion !== undefined ? { previousVersion } : {}),
  };
}

/**
 * Applies a validated relink to exactly one media slot and returns a new project.
 * The slot is located by its stable slot id (never by splitting composite owner IDs).
 */
export async function relinkProjectMediaWithFile(
  project: Project,
  entry: ProjectMediaManifestEntry,
  candidate: RelinkCandidate,
  options: MediaValidationOptions = {},
): Promise<RelinkResult> {
  return updateMediaWithFile(project, entry, candidate, options);
}

/**
 * Explicitly replaces the media of a confirmed reference with a new file version.
 * A different content digest is allowed; authorization is reset to unverified.
 */
export async function replaceProjectMediaWithFile(
  project: Project,
  entry: ProjectMediaManifestEntry,
  candidate: RelinkCandidate,
  options: MediaValidationOptions = {},
): Promise<RelinkResult> {
  return updateMediaWithFile(project, entry, candidate, { ...options, allowContentMismatch: true });
}

export function countNonPortableProjectMedia(project: Project): number {
  return findNonPortableMedia(project).length;
}

export function describeMediaManifestSummary(manifest: readonly ProjectMediaManifestEntry[]): {
  total: number;
  portable: number;
  needsRelink: number;
  missing: number;
  relinked: number;
} {
  const portable = manifest.filter((entry) => entry.relinkStatus === "portable").length;
  const relinked = manifest.filter((entry) => entry.relinkStatus === "relinked").length;
  const needsRelink = manifest.filter((entry) => entry.relinkStatus === "needs_relink").length;
  const missing = manifest.filter((entry) => entry.relinkStatus === "missing").length;
  return { total: manifest.length, portable, needsRelink, missing, relinked };
}

export function mediaEntryHasPortableSource(entry: ProjectMediaManifestEntry): boolean {
  return entry.relinkStatus === "portable" || entry.relinkStatus === "relinked";
}

/* -------------------------------------------------------------------------- */
/* Unified handoff audit (R12)                                                */
/* -------------------------------------------------------------------------- */

function redactedIssueUri(uri: string | undefined, sensitive: boolean): string | undefined {
  if (uri === undefined) return undefined;
  if (sensitive || textContainsSensitiveSignature(uri)) return "[redacted:sensitive-url]";
  return uri;
}

/**
 * Audits media portability, sensitive signatures and manifest consistency for handoff.
 * Production delivery is ready only when every slot is portable, no sensitive signature
 * remains, and the media manifest matches the current slots and content fingerprints.
 */
export function auditProjectMediaForHandoff(project: Project): ProjectMediaHandoffAudit {
  const slots = collectProjectMediaSlots(project);
  const manifest = project.mediaManifest ?? [];
  const manifestById = new Map(manifest.map((entry) => [entry.id, entry]));
  const slotIds = new Set(slots.map((slot) => slot.id));
  const issues: ProjectMediaHandoffIssue[] = [];
  const manifestIssues: string[] = [];
  let portableCount = 0;
  let missingCount = 0;
  for (const slot of slots) {
    const classification = classifyUri(slot.uri);
    const manifestEntry = manifestById.get(slot.id);
    if (classification.relinkStatus === "portable") {
      portableCount += 1;
    } else {
      if (classification.relinkStatus === "missing") missingCount += 1;
      const reason = classification.missingReason ?? "non-portable media URI";
      const uri = redactedIssueUri(slot.uri, classification.sensitive);
      issues.push({
        slotId: slot.id,
        ownerKind: slot.ownerKind,
        ownerId: slot.ownerId,
        field: slot.field,
        ...(slot.itemIndex !== undefined ? { itemIndex: slot.itemIndex } : {}),
        path: slot.path,
        ...(uri !== undefined ? { uri } : {}),
        reason,
        reasonCode: classification.sensitive ? "signed_url" : classifyProjectMediaUri(slot.uri).reasonCode,
        category: classification.category === "sensitive" ? "sensitive" : "non_portable",
        sensitive: classification.sensitive,
        sanitizable: true,
        manifestState: manifestEntry?.relinkStatus ?? "absent",
      });
    }
  }
  if (manifest.length === 0 && slots.length > 0) {
    manifestIssues.push("project has no media manifest");
  }
  for (const entry of manifest) {
    const slot = slots.find((item) => item.id === entry.id);
    if (!slot) {
      manifestIssues.push(`manifest entry ${entry.id} has no matching media slot`);
      continue;
    }
    const classification = classifyUri(slot.uri);
    if (entry.uri !== undefined) {
      if (/^data:/i.test(entry.uri.trim())) {
        manifestIssues.push(`manifest entry ${entry.id} re-embeds embedded media content`);
      } else if (textContainsSensitiveSignature(entry.uri)) {
        manifestIssues.push(`manifest entry ${entry.id} exposes a signed/expiring URL`);
      } else if (classification.relinkStatus !== "portable") {
        manifestIssues.push(`manifest entry ${entry.id} exposes a non-portable URI`);
      }
    }
    const expectedStatus: MediaRelinkStatus =
      entry.relinkStatus === "relinked" && classification.relinkStatus === "portable"
        ? "relinked"
        : classification.relinkStatus;
    if (entry.relinkStatus !== expectedStatus) {
      manifestIssues.push(
        `manifest entry ${entry.id} relink status mismatch (manifest ${entry.relinkStatus ?? "none"}, actual ${expectedStatus})`,
      );
    }
    if (entry.mediaKind !== slot.mediaKind) {
      manifestIssues.push(
        `manifest entry ${entry.id} media kind mismatch (manifest ${entry.mediaKind}, actual ${slot.mediaKind})`,
      );
    }
    const decoded = slot.uri !== undefined && /^data:/i.test(slot.uri.trim()) ? decodeDataUrlBytes(slot.uri) : undefined;
    if (decoded) {
      const byteHash = sha256HexFromBytes(decoded.bytes);
      if (entry.sha256 === undefined) {
        manifestIssues.push(`manifest entry ${entry.id} is missing the embedded content fingerprint`);
      } else if (entry.sha256.toLowerCase() !== byteHash) {
        manifestIssues.push(`manifest entry ${entry.id} fingerprint does not match embedded content bytes`);
      }
      if (entry.source !== "embedded") {
        manifestIssues.push(`manifest entry ${entry.id} source mismatch (manifest ${entry.source ?? "none"}, actual embedded)`);
      }
    }
  }
  if (manifest.length > 0) {
    for (const slot of slots) {
      if (!manifestById.has(slot.id)) {
        manifestIssues.push(`manifest is missing media slot ${slot.id}`);
      }
    }
  }
  for (const entry of manifest) {
    if (entry.uri !== undefined && textContainsSensitiveSignature(entry.uri)) {
      manifestIssues.push(`manifest entry ${entry.id} carries a signed/expiring URL signature`);
    }
  }
  for (const entry of manifest) {
    if (!slotIds.has(entry.id)) continue;
  }
  const sensitiveSignaturePaths = findSensitiveSignaturePaths(project);
  const sensitiveInManifest = manifest.some((entry) => entry.uri !== undefined && textContainsSensitiveSignature(entry.uri));
  const hasSensitiveSignatures = projectHasSensitiveSignatures(project) || sensitiveInManifest;
  const sensitiveCount = issues.filter((issue) => issue.sensitive).length;
  const productionBlockers: string[] = [];
  if (issues.length > 0) {
    productionBlockers.push(`${issues.length} media slot(s) are not portable across devices`);
  }
  if (sensitiveCount > 0 || hasSensitiveSignatures) {
    productionBlockers.push("signed/expiring URL signatures must be removed before production delivery or sharing");
  }
  if (manifestIssues.length > 0) {
    productionBlockers.push(`media manifest has ${manifestIssues.length} consistency issue(s)`);
  }
  return {
    slotCount: slots.length,
    portableCount,
    nonPortableCount: issues.length,
    sensitiveCount,
    missingCount,
    issues,
    manifestEntryCount: manifest.length,
    manifestIssues,
    hasSensitiveSignatures,
    sensitiveSignaturePaths,
    requiresSanitization: issues.length > 0 || hasSensitiveSignatures,
    productionReady: productionBlockers.length === 0,
    productionBlockers,
  };
}

/* -------------------------------------------------------------------------- */
/* Share / backup sanitization (R12)                                          */
/* -------------------------------------------------------------------------- */

const REF_METADATA_KINDS = new Set([
  "character_ref",
  "scene_ref",
  "shot_retake_ref",
  "generation_character_ref",
  "generation_scene_ref",
  "generation_reference",
]);

function redactTextInPlace(
  value: unknown,
  path: ProjectMediaPath,
  changedPaths: ProjectMediaPath[],
  depth = 0,
): unknown {
  if (depth > 32) return value;
  if (typeof value === "string") {
    const next = stripSensitiveSignaturesFromText(value);
    if (next !== value) {
      changedPaths.push(path);
      return next;
    }
    return value;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      value[i] = redactTextInPlace(value[i], [...path, i], changedPaths, depth + 1);
    }
    return value;
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (path.length === 0 && key === "mediaManifest") continue;
      record[key] = redactTextInPlace(record[key], [...path, key], changedPaths, depth + 1);
    }
    return value;
  }
  return value;
}

function sanitizeManifestEntry(
  entry: ProjectMediaManifestEntry,
  mode: ProjectArchiveExportMode,
  strippedIds: ReadonlySet<string>,
  slotById: ReadonlyMap<string, ProjectMediaSlot>,
): ProjectMediaManifestEntry {
  const next: ProjectMediaManifestEntry = { ...entry };
  const slot = slotById.get(entry.id);
  const stripped = strippedIds.has(entry.id);
  const uri = entry.uri;
  const uriSensitive = uri !== undefined && textContainsSensitiveSignature(uri);
  const uriEmbedded = uri !== undefined && /^data:/i.test(uri.trim());
  const uriClassification = classifyUri(uri);
  if (stripped) {
    delete next.uri;
    next.source = "unknown";
    next.relinkStatus = "missing";
    next.licenseStatus = "unverified";
    next.missingReason =
      mode === "share"
        ? "media stripped for share copy; relink or restore from the original archive"
        : "signed/expiring URL stripped from backup; relink from the original source";
  } else if (uri !== undefined) {
    if (uriEmbedded) {
      delete next.uri;
      next.source = "embedded";
      next.relinkStatus = "portable";
      delete next.missingReason;
    } else if (uriSensitive || uriClassification.sensitive || uriClassification.relinkStatus !== "portable") {
      delete next.uri;
      if (uriClassification.source === "local" && mode === "backup") {
        next.source = "local";
        next.relinkStatus = "needs_relink";
        next.missingReason = uriClassification.missingReason ?? "machine-local path is not portable across devices";
      } else {
        next.source = "unknown";
        next.relinkStatus = "missing";
        next.missingReason =
          uriSensitive || uriClassification.sensitive
            ? "signed/expiring URL removed from manifest; relink or embed the asset"
            : (uriClassification.missingReason ?? "non-portable URI removed from manifest");
      }
    }
  }
  if (slot !== undefined) {
    const classification = classifyUri(slot.uri);
    if (stripped || classification.relinkStatus !== "portable") {
      delete next.uri;
      if (stripped) {
        next.source = "unknown";
        next.relinkStatus = "missing";
      } else if (mode === "backup" && classification.source === "local") {
        next.source = "local";
        next.relinkStatus = "needs_relink";
        next.missingReason = classification.missingReason;
      } else {
        next.source = "unknown";
        next.relinkStatus = classification.relinkStatus;
        if (classification.missingReason !== undefined) next.missingReason = classification.missingReason;
      }
    }
  }
  if (next.uri !== undefined && textContainsSensitiveSignature(next.uri)) {
    delete next.uri;
  }
  if (next.missingReason !== undefined) {
    next.missingReason = stripSensitiveSignaturesFromText(next.missingReason);
  }
  if (next.purpose !== undefined) {
    next.purpose = stripSensitiveSignaturesFromText(next.purpose);
  }
  return next;
}

function sanitizeProjectInternal(project: Project, mode: ProjectArchiveExportMode): SanitizeProjectResult {
  const auditBefore = auditProjectMediaForHandoff(project);
  const copy = deepCloneProject(project);
  const slots = collectProjectMediaSlots(project);
  const slotById = new Map(slots.map((slot) => [slot.id, slot]));
  const changedPaths: ProjectMediaPath[] = [];
  const strippedUris: StrippedMediaUri[] = [];
  const strippedIds = new Set<string>();
  for (const slot of slots) {
    const classification = classifyProjectMediaUri(slot.uri);
    const shouldStrip =
      classification.relinkStatus !== "portable" && (mode === "share" || classification.sensitive);
    if (!shouldStrip) continue;
    const target = resolveProjectMediaPath(copy, slot.path);
    if (!target) continue;
    if (Array.isArray(target.parent)) {
      target.parent[Number(target.key)] = STRIPPED_MEDIA_URI;
    } else {
      target.parent[String(target.key)] = STRIPPED_MEDIA_URI;
    }
    if (REF_METADATA_KINDS.has(slot.ownerKind)) {
      const ref = target.parent as MutableRecord;
      delete ref["license_verified"];
      ref["license_status"] = "unverified";
      delete ref["original_uri"];
      if (slot.ownerKind !== "generation_reference") {
        ref["missing_reason"] =
          mode === "share"
            ? "media stripped for share copy; relink from the original archive"
            : "signed URL stripped; relink from the original source";
      }
    } else if (slot.ownerKind === "generation_candidate") {
      const candidate = target.parent as MutableRecord;
      candidate["mediaVersion"] = nextMediaVersion(typeof candidate["mediaVersion"] === "string" ? candidate["mediaVersion"] : undefined);
    }
    strippedIds.add(slot.id);
    strippedUris.push({
      slotId: slot.id,
      ownerKind: slot.ownerKind,
      ownerId: slot.ownerId,
      field: slot.field,
      path: slot.path,
      reasonCode: classifyProjectMediaUri(slot.uri).reasonCode,
      category: classification.category === "sensitive" ? "sensitive" : "non_portable",
      sensitive: classification.sensitive,
    });
    changedPaths.push(slot.path);
  }
  const redactedTextPaths: ProjectMediaPath[] = [];
  redactTextInPlace(copy, [], redactedTextPaths);
  changedPaths.push(...redactedTextPaths);
  if (copy.mediaManifest !== undefined) {
    copy.mediaManifest = copy.mediaManifest.map((entry) =>
      sanitizeManifestEntry(entry, mode, strippedIds, slotById),
    );
  }
  const auditAfter = auditProjectMediaForHandoff(copy);
  return {
    project: copy,
    changed: changedPaths.length > 0,
    changedPaths,
    strippedUris,
    redactedTextPaths,
    auditBefore,
    auditAfter,
  };
}

/** Strips signed/expiring URLs from a backup archive while keeping repairable local gaps. */
export function sanitizeProjectForBackupDetailed(project: Project): SanitizeProjectResult {
  return sanitizeProjectInternal(project, "backup");
}

export function sanitizeProjectForBackup(project: Project): Project {
  return sanitizeProjectForBackupDetailed(project).project;
}

/** Alias: removes signed/expiring URL signatures while preserving local relink gaps. */
export function stripSensitiveSignaturesForBackup(project: Project): Project {
  return sanitizeProjectForBackup(project);
}

/** Removes all non-portable and sensitive media URIs for a shareable copy. */
export function sanitizeProjectForShareDetailed(project: Project): SanitizeProjectResult {
  return sanitizeProjectInternal(project, "share");
}

export function sanitizeProjectForShare(project: Project): Project {
  return sanitizeProjectForShareDetailed(project).project;
}

/** Alias requested for handoff wiring. */
export function stripNonPortableOrSensitiveForShare(project: Project): Project {
  return sanitizeProjectForShare(project);
}

/** Production delivery must not carry machine-local paths or sensitive signatures. */
export function sanitizeProjectForProductionDelivery(project: Project): Project {
  return sanitizeProjectForShare(project);
}

/* -------------------------------------------------------------------------- */
/* Archive size budget and prepared export (R14)                              */
/* -------------------------------------------------------------------------- */

/** Inspects the 25 MiB UTF-8 archive budget without mutating the project. */
export function inspectProjectArchiveBudget(
  project: Project,
  options: ProjectArchiveBudgetOptions = {},
): ProjectArchiveBudget {
  const limitBytes = options.limitBytes ?? MAX_PROJECT_ARCHIVE_BYTES;
  const manifest = options.manifest ?? project.mediaManifest;
  const target: Project = manifest !== undefined ? { ...project, mediaManifest: [...manifest] } : project;
  const bytes = options.preservedUnknown !== undefined
    ? utf8ByteLength(stringifyProjectArchive(target, options.preservedUnknown))
    : mediaProjectArchiveBytes(target);
  const slots = collectProjectMediaSlots(project);
  let embeddedMediaCount = 0;
  let embeddedMediaBytes = 0;
  let embeddedDataUrlBytes = 0;
  for (const slot of slots) {
    if (slot.uri === undefined || !/^data:/i.test(slot.uri.trim())) continue;
    embeddedMediaCount += 1;
    embeddedDataUrlBytes += utf8ByteLength(slot.uri);
    const decoded = decodeDataUrlBytes(slot.uri);
    if (decoded) embeddedMediaBytes += decoded.bytes.byteLength;
  }
  const manifestEntries = manifest ?? [];
  const manifestBytes = utf8ByteLength(JSON.stringify(manifestEntries, null, 2));
  const manifestDuplicatesEmbeddedContent = manifestEntries.some(
    (entry) => (entry.uri !== undefined && /^data:/i.test(entry.uri.trim())) || (entry.source === "embedded" && entry.uri !== undefined),
  );
  const withinLimit = bytes <= limitBytes;
  const remainingBytes = limitBytes - bytes;
  const externalizeRecommended = !withinLimit || (embeddedMediaBytes > 0 && bytes > limitBytes * 0.5);
  let hint: string | undefined;
  if (!withinLimit) {
    hint = `Archive is ${bytes} UTF-8 bytes, exceeding the ${limitBytes}-byte limit by ${-remainingBytes} bytes. Externalize large embedded media (save media files outside the archive and relink them) or split the project into smaller archives; the media manifest references content by slot and fingerprint without duplicating embedded data.`;
  } else if (externalizeRecommended) {
    const percent = Math.round((bytes / limitBytes) * 100);
    hint = `Archive uses ${percent}% of the ${limitBytes}-byte limit (${embeddedMediaCount} embedded media item(s), ${embeddedMediaBytes} content bytes). Consider externalizing large embedded media or splitting the project before sharing; the manifest already avoids duplicating embedded content.`;
  }
  return {
    bytes,
    limitBytes,
    withinLimit,
    remainingBytes,
    embeddedMediaCount,
    embeddedMediaBytes,
    embeddedDataUrlBytes,
    manifestEntryCount: manifestEntries.length,
    manifestBytes,
    manifestDuplicatesEmbeddedContent,
    externalizeRecommended,
    ...(hint !== undefined ? { hint } : {}),
  };
}

/**
 * Prepares a project archive payload: sanitizes sensitive (and for share mode all
 * non-portable) media URIs, rebuilds a compact manifest without embedded data, and
 * reports the handoff audit and archive budget.
 */
export async function prepareProjectArchive(
  project: Project,
  options: PrepareProjectArchiveOptions = {},
): Promise<PreparedProjectArchive> {
  const mode = options.mode ?? "backup";
  const sanitizedResult =
    mode === "share" ? sanitizeProjectForShareDetailed(project) : sanitizeProjectForBackupDetailed(project);
  const manifest = await buildProjectMediaManifest(sanitizedResult.project, {
    ...(options.now !== undefined ? { now: options.now } : {}),
    ...(options.media !== undefined ? { media: options.media } : {}),
  });
  const withManifest: Project = { ...sanitizedResult.project, mediaManifest: manifest };
  const audit = auditProjectMediaForHandoff(withManifest);
  const budget = inspectProjectArchiveBudget(withManifest, { preservedUnknown: options.preservedUnknown });
  return {
    project: withManifest,
    manifest,
    audit,
    budget,
    mode,
    sanitized: sanitizedResult.changed,
    changedPaths: sanitizedResult.changedPaths,
    strippedUris: sanitizedResult.strippedUris,
  };
}

export type { MediaKind as ProjectMediaKind };
export type { MediaSource as ProjectMediaSource };
export type { NonPortableMediaReference };
