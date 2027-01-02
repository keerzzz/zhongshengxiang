import type { GenerationRecord, Project, ReferenceAsset, Shot, ShotRetakeSnapshot } from "./domain.js";
import { sha256HexFromBytes } from "./hash.js";

const CONTROL_IMAGES = ["firstFrameUri", "lastFrameUri", "openPoseUri", "depthMapUri"] as const;
type ControlImageField = (typeof CONTROL_IMAGES)[number];
const CONTROL_PURPOSES: Record<ControlImageField, string> = {
  firstFrameUri: "control_first_frame",
  lastFrameUri: "control_last_frame",
  openPoseUri: "control_open_pose",
  depthMapUri: "control_depth_map",
};

const SIGNED_URL_PARAM_PATTERN =
  /(?:^|[?&])(?:x-amz-signature|x-amz-expires|x-amz-date|x-goog-signature|x-goog-expires|signature|expires|token|sig|se|sp|sv|sr|st|skoid|sktid|skt|ske|sks|skv)=/i;
const URI_VALUE_PATTERN = /^(?:data:|blob:|file:|https?:|zsx:)/i;
const LOCAL_PATH_PATTERN = /^(?:file:|[A-Za-z]:[\\/]|[\\/]|\.{1,2}[\\/])/i;
const RELATIVE_PATH_PATTERN = /^(?:[\\/]|\.{1,2}[\\/]|[^:]+[\\/])/;
const MEDIA_EXTENSION_PATTERN = /\.(?:png|jpe?g|webp|gif|bmp|svg|mp4|webm|mov|mp3|wav|ogg|m4a|flac|vrm|glb)(?:[?#].*)?$/i;
const URI_KEY_PATTERN = /(?:uri|url|image|images|frame|frames|video|audio|vrm|media|asset|file|path|reference|references)$/i;

export type ProjectMediaKind = "image" | "video" | "audio" | "vrm";
export type ProjectMediaLicenseStatus = "unknown" | "verified" | "unverified" | "restricted";
export type ProjectMediaSource = "local" | "url" | "embedded" | "desktop" | "imported" | "unknown";
export type ProjectMediaRelinkStatus = "portable" | "needs_relink" | "missing";
export type ProjectMediaPortabilityCategory = "portable" | "non_portable" | "sensitive";
export type ProjectMediaReasonCode =
  | "none"
  | "empty"
  | "blob"
  | "legacy_placeholder"
  | "local_path"
  | "relative_path"
  | "signed_url"
  | "invalid_url"
  | "unsupported_scheme"
  | "stripped";

/** Placeholder written into required URI fields when a shareable copy strips a non-portable URI. */
export const STRIPPED_MEDIA_URI = "zsx://stripped-media/non-portable";

export interface ProjectMediaPortability {
  readonly category: ProjectMediaPortabilityCategory;
  readonly source: ProjectMediaSource;
  readonly relinkStatus: ProjectMediaRelinkStatus;
  readonly reasonCode: ProjectMediaReasonCode;
  readonly reason?: string | undefined;
  readonly sensitive: boolean;
}

/**
 * Classifies one media URI. Portable means usable on another device without a secret or
 * machine-local reference: embedded data URLs and plain http(s) URLs. Ephemeral blob URLs,
 * machine-local paths, legacy canvas placeholders, signed/expiring URLs and unknown schemes
 * are never portable. Unknown schemes/content stay unknown rather than being guessed.
 */
export function classifyProjectMediaUri(uri: string | undefined): ProjectMediaPortability {
  if (uri === undefined) {
    return { category: "non_portable", source: "unknown", relinkStatus: "missing", reasonCode: "empty", reason: "empty URI", sensitive: false };
  }
  const value = uri.trim();
  if (!value) {
    return { category: "non_portable", source: "unknown", relinkStatus: "missing", reasonCode: "empty", reason: "empty URI", sensitive: false };
  }
  if (/^data:/i.test(value)) {
    return { category: "portable", source: "embedded", relinkStatus: "portable", reasonCode: "none", sensitive: false };
  }
  if (/^blob:/i.test(value)) {
    return {
      category: "non_portable",
      source: "unknown",
      relinkStatus: "needs_relink",
      reasonCode: "blob",
      reason: "ephemeral browser blob URI is not portable",
      sensitive: false,
    };
  }
  if (value === STRIPPED_MEDIA_URI || /^zsx:\/\/stripped-media\//i.test(value)) {
    return {
      category: "non_portable",
      source: "unknown",
      relinkStatus: "missing",
      reasonCode: "stripped",
      reason: "media stripped for share copy; relink or restore from the original archive",
      sensitive: false,
    };
  }
  if (/^zsx:\/\/canvas-asset\//i.test(value)) {
    return {
      category: "non_portable",
      source: "unknown",
      relinkStatus: "needs_relink",
      reasonCode: "legacy_placeholder",
      reason: "legacy canvas placeholder is not a portable asset",
      sensitive: false,
    };
  }
  if (/^https?:\/\//i.test(value)) {
    const match = /^https?:\/\/([^/?#\s]+)([^#\s]*)$/i.exec(value);
    if (!match) {
      return {
        category: "non_portable",
        source: "unknown",
        relinkStatus: "needs_relink",
        reasonCode: "invalid_url",
        reason: "invalid URL is not portable",
        sensitive: false,
      };
    }
    const authority = match[1] ?? "";
    const rest = match[2] ?? "";
    const queryIndex = rest.indexOf("?");
    const query = queryIndex >= 0 ? rest.slice(queryIndex) : "";
    const hasSignedParams = SIGNED_URL_PARAM_PATTERN.test(query);
    const hasCredentials = authority.includes("@");
    if (hasSignedParams || hasCredentials) {
      return {
        category: "sensitive",
        source: "url",
        relinkStatus: "needs_relink",
        reasonCode: "signed_url",
        reason: "signed/expiring URL is not portable; relink or embed the asset",
        sensitive: true,
      };
    }
    return { category: "portable", source: "url", relinkStatus: "portable", reasonCode: "none", sensitive: false };
  }
  if (/^file:/i.test(value) || /^(?:[A-Za-z]:[\\/]|[\\/])/.test(value)) {
    return {
      category: "non_portable",
      source: "local",
      relinkStatus: "needs_relink",
      reasonCode: "local_path",
      reason: "machine-local path is not portable across devices",
      sensitive: false,
    };
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) {
    return {
      category: "non_portable",
      source: "unknown",
      relinkStatus: "needs_relink",
      reasonCode: "unsupported_scheme",
      reason: "unsupported or non-portable URI scheme",
      sensitive: false,
    };
  }
  return {
    category: "non_portable",
    source: "unknown",
    relinkStatus: "needs_relink",
    reasonCode: "relative_path",
    reason: "relative path is not portable across devices",
    sensitive: false,
  };
}

export interface DecodedDataUrl {
  readonly mimeType: string;
  readonly bytes: Uint8Array;
}

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function decodeBase64Bytes(input: string): Uint8Array | undefined {
  const cleaned = input.replace(/\s+/g, "").replace(/=+$/, "");
  if (cleaned.length === 0) return new Uint8Array(0);
  if (cleaned.length % 4 === 1) return undefined;
  const out = new Uint8Array(Math.floor(cleaned.length * 3 / 4));
  let offset = 0;
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < cleaned.length; i += 1) {
    const value = BASE64_ALPHABET.indexOf(cleaned[i] ?? "");
    if (value < 0) return undefined;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[offset++] = (buffer >> bits) & 0xff;
      buffer &= (1 << bits) - 1;
    }
  }
  return out;
}

function encodeUtf8(text: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    let code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        i += 1;
      }
    }
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    else if (code < 0x10000) bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    else bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
  }
  return Uint8Array.from(bytes);
}

/** Decodes a data URL into raw bytes without DOM or Node APIs. Returns undefined when malformed. */
export function decodeDataUrlBytes(uri: string | undefined): DecodedDataUrl | undefined {
  if (uri === undefined) return undefined;
  const match = /^data:([^,]*),(.*)$/is.exec(uri.trim());
  if (!match) return undefined;
  const meta = match[1] ?? "";
  const payload = match[2] ?? "";
  const parts = meta.split(";");
  const mimeType = (parts[0]?.trim() || "text/plain").toLowerCase();
  const isBase64 = parts.slice(1).some((part) => part.trim().toLowerCase() === "base64");
  if (isBase64) {
    const bytes = decodeBase64Bytes(payload);
    return bytes ? { mimeType, bytes } : undefined;
  }
  try {
    return { mimeType, bytes: encodeUtf8(decodeURIComponent(payload)) };
  } catch {
    return undefined;
  }
}

/** Byte SHA-256 of decodable data URL content. Never hashes URI text. */
export function contentSha256OfDataUrl(uri: string | undefined): string | undefined {
  const decoded = decodeDataUrlBytes(uri);
  return decoded ? sha256HexFromBytes(decoded.bytes) : undefined;
}

export interface MediaFingerprintInput {
  readonly sha256?: string | undefined;
  readonly sizeBytes?: number | undefined;
  readonly mimeType?: string | undefined;
}

export interface ResolvedMediaFingerprint {
  readonly sha256?: string | undefined;
  readonly sha256Source: "content_bytes" | "declared" | "unknown";
  readonly declaredSha256?: string | undefined;
  readonly declaredSha256Matches?: boolean | undefined;
  readonly sizeBytes?: number | undefined;
  readonly mimeType?: string | undefined;
}

/**
 * Resolves a content fingerprint. Decodable embedded content is hashed by raw bytes;
 * otherwise an explicit declared digest is preserved with its provenance. Unknown content
 * stays unknown (never falls back to hashing the URI text).
 */
export function resolveMediaFingerprint(
  uri: string | undefined,
  declared: MediaFingerprintInput = {},
): ResolvedMediaFingerprint {
  const decoded = decodeDataUrlBytes(uri);
  if (decoded) {
    const sha256 = sha256HexFromBytes(decoded.bytes);
    return {
      sha256,
      sha256Source: "content_bytes",
      ...(declared.sha256 !== undefined
        ? { declaredSha256: declared.sha256, declaredSha256Matches: declared.sha256.toLowerCase() === sha256 }
        : {}),
      sizeBytes: decoded.bytes.byteLength,
      mimeType: decoded.mimeType,
    };
  }
  if (uri !== undefined && uri.trim().length > 0 && declared.sha256 !== undefined) {
    return {
      sha256: declared.sha256,
      sha256Source: "declared",
      ...(declared.sizeBytes !== undefined ? { sizeBytes: declared.sizeBytes } : {}),
      ...(declared.mimeType !== undefined ? { mimeType: declared.mimeType } : {}),
    };
  }
  return {
    sha256Source: "unknown",
    ...(declared.sizeBytes !== undefined ? { sizeBytes: declared.sizeBytes } : {}),
    ...(declared.mimeType !== undefined ? { mimeType: declared.mimeType } : {}),
  };
}

export type ProjectMediaOwnerKind =
  | "character_ref"
  | "character_vrm"
  | "scene_ref"
  | "canvas_asset"
  | "shot_keyframe"
  | "control_pack"
  | "actor_vrm"
  | "shot_retake_keyframe"
  | "shot_retake_control_pack"
  | "shot_retake_ref"
  | "shot_retake_actor_vrm"
  | "derived_generation"
  | "generation_candidate"
  | "generation_reference"
  | "generation_camera_keyframe"
  | "generation_character_ref"
  | "generation_scene_ref"
  | "semantic_layer_ref"
  | "project_media_asset"
  | "nested_param_uri"
  | "external_media_uri";

type MediaLocation =
  | { ownerKind: "character_ref" | "scene_ref"; field: "uri"; itemIndex: number }
  | { ownerKind: "canvas_asset"; field: "imageUri" }
  | { ownerKind: "shot_keyframe"; field: "imageUri"; itemIndex: number }
  | { ownerKind: "control_pack"; field: ControlImageField }
  | { ownerKind: "character_vrm" | "actor_vrm"; field: "vrmUrl" | "bodyParams.vrmUrl" }
  | { ownerKind: "shot_retake_keyframe"; field: "imageUri"; itemIndex: number }
  | { ownerKind: "shot_retake_control_pack"; field: ControlImageField }
  | { ownerKind: "shot_retake_ref"; field: "uri"; itemIndex: number }
  | { ownerKind: "shot_retake_actor_vrm"; field: "vrmUrl" | "bodyParams.vrmUrl" }
  | { ownerKind: "derived_generation"; field: "mediaUri" | "frameImageUri" }
  | { ownerKind: "generation_candidate"; field: "mediaUri" }
  | { ownerKind: "generation_reference"; field: "uri" }
  | { ownerKind: "generation_camera_keyframe"; field: "imageUri"; itemIndex: number }
  | { ownerKind: "generation_character_ref" | "generation_scene_ref"; field: "uri"; itemIndex: number }
  | { ownerKind: "semantic_layer_ref"; field: "referenceUri"; itemIndex: number }
  | { ownerKind: "project_media_asset"; field: "uri"; itemIndex: number }
  | { ownerKind: "nested_param_uri"; field: string }
  | { ownerKind: "external_media_uri"; field: string };

export type ProjectMediaPath = readonly (string | number)[];

export type ProjectMediaSlot = Readonly<
  MediaLocation & {
    id: string;
    ownerId: string;
    ownerIndex: number;
    path: ProjectMediaPath;
    itemIndex?: number | undefined;
    mediaKind: ProjectMediaKind;
    uri: string | undefined;
    purpose: string;
    version?: string | undefined;
    declaredSha256?: string | undefined;
    declaredMimeType?: string | undefined;
    declaredSizeBytes?: number | undefined;
    licenseStatus: ProjectMediaLicenseStatus;
    missingReason?: string | undefined;
    /** B1: mapped project asset slot when declared on the owning reference/asset. */
    assetSlot?: string | undefined;
    /** B1: intake origin when declared on the owning reference/asset. */
    origin?: string | undefined;
  }
>;

export type NonPortableMediaReference = Readonly<
  MediaLocation & {
    id: string;
    ownerId: string;
    ownerIndex: number;
    path: ProjectMediaPath;
    mediaKind: ProjectMediaKind;
    uri: string;
    reason: string;
    reasonCode: ProjectMediaReasonCode;
    category: ProjectMediaPortabilityCategory;
    sensitive: boolean;
  }
>;

function slotId(ownerKind: ProjectMediaOwnerKind, ownerId: string, field: string, itemIndex?: number): string {
  return `${ownerKind}:${ownerId}:${field}${itemIndex !== undefined ? `:${itemIndex}` : ""}`;
}

function licenseStatusFromRef(ref: ReferenceAsset | undefined): ProjectMediaLicenseStatus {
  if (ref?.license_status) return ref.license_status;
  if (ref?.license_verified === true) return "verified";
  if (ref?.license_verified === false) return "unverified";
  return "unknown";
}

function mediaKindFromHint(key: string, uri: string): ProjectMediaKind {
  const lowerKey = key.toLowerCase();
  const lowerUri = uri.toLowerCase();
  if (/vrm|glb/.test(lowerKey) || /\.(?:vrm|glb)(?:[?#]|$)/.test(lowerUri)) return "vrm";
  if (/video|mp4|webm|mov/.test(lowerKey) || /\.(?:mp4|webm|mov)(?:[?#]|$)/.test(lowerUri)) return "video";
  if (/audio|voice|mp3|wav|ogg|m4a|flac/.test(lowerKey) || /\.(?:mp3|wav|ogg|m4a|flac)(?:[?#]|$)/.test(lowerUri)) return "audio";
  return "image";
}

const NON_MEDIA_KEYS = new Set([
  "prompt",
  "negative",
  "note",
  "notes",
  "text",
  "freeText",
  "compiledPromptPreview",
  "label",
  "name",
  "reason",
  "failureReason",
  "message",
  "diff",
  "refinedPrompt",
  "baselinePrompt",
  "promptNote",
  "model",
  "version",
  "aspect_ratio",
  "resolution",
  "timeSec",
  "timecode",
]);

function looksLikeNestedUri(value: string, key: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (/\s/.test(trimmed)) return false;
  if (URI_VALUE_PATTERN.test(trimmed) || LOCAL_PATH_PATTERN.test(trimmed)) return true;
  if (RELATIVE_PATH_PATTERN.test(trimmed) && (trimmed.includes("/") || trimmed.includes("\\"))) return true;
  if (URI_KEY_PATTERN.test(key) && MEDIA_EXTENSION_PATTERN.test(trimmed)) return true;
  if (URI_KEY_PATTERN.test(key) && trimmed.length <= 512 && /^[A-Za-z0-9._~%+-]+\/[A-Za-z0-9._~%+/-]+$/.test(trimmed)) return true;
  return false;
}

interface NestedUriHit {
  readonly path: ProjectMediaPath;
  readonly key: string;
  readonly uri: string;
}

function collectNestedUris(value: unknown, basePath: ProjectMediaPath, keyHint: string, depth = 0): NestedUriHit[] {
  if (depth > 12) return [];
  const hits: NestedUriHit[] = [];
  if (typeof value === "string") {
    if (looksLikeNestedUri(value, keyHint)) {
      hits.push({ path: basePath, key: keyHint, uri: value });
    }
    return hits;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      hits.push(...collectNestedUris(item, [...basePath, index], keyHint, depth + 1));
    });
    return hits;
  }
  if (value !== null && typeof value === "object") {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (NON_MEDIA_KEYS.has(key)) continue;
      hits.push(...collectNestedUris(entry, [...basePath, key], key, depth + 1));
    }
  }
  return hits;
}

function nestedField(prefix: string, path: readonly (string | number)[]): string {
  let out = prefix;
  for (const segment of path) {
    out += typeof segment === "number" ? `[${segment}]` : `.${segment}`;
  }
  return out;
}

function nestedOwnerId(prefix: string, path: readonly (string | number)[]): string {
  return path.length === 0 ? prefix : `${prefix}:${path.map(String).join(".")}`;
}

/** Enumerates every schema-defined media slot (including historical/retake/candidate/nested slots). */
export function collectProjectMediaSlots(project: Project): ProjectMediaSlot[] {
  const slots: ProjectMediaSlot[] = [];
  const pushSlot = (slot: Omit<ProjectMediaSlot, "id">): void => {
    const id = slotId(slot.ownerKind, slot.ownerId, slot.field, slot.itemIndex);
    slots.push({ ...slot, id } as ProjectMediaSlot);
  };
  const pushRef = (
    ownerKind: "character_ref" | "scene_ref" | "shot_retake_ref" | "generation_character_ref" | "generation_scene_ref",
    ownerId: string,
    ownerIndex: number,
    ref: ReferenceAsset,
    itemIndex: number,
    path: ProjectMediaPath,
  ): void => {
    pushSlot({
      ownerKind,
      ownerId,
      ownerIndex,
      path,
      field: "uri",
      itemIndex,
      mediaKind: ref.kind,
      uri: ref.uri,
      purpose: ref.purpose ?? (ref.role ? `reference_${ref.role}` : "reference"),
      ...(ref.version !== undefined ? { version: ref.version } : {}),
      ...(ref.sha256 !== undefined ? { declaredSha256: ref.sha256 } : {}),
      ...(ref.mime_type !== undefined ? { declaredMimeType: ref.mime_type } : {}),
      ...(ref.size_bytes !== undefined ? { declaredSizeBytes: ref.size_bytes } : {}),
      licenseStatus: licenseStatusFromRef(ref),
      ...(ref.missing_reason !== undefined ? { missingReason: ref.missing_reason } : {}),
      ...(ref.slot !== undefined ? { assetSlot: ref.slot } : {}),
      ...(ref.origin !== undefined ? { origin: ref.origin } : {}),
    });
  };
  const pushControlPack = (
    ownerKind: "control_pack" | "shot_retake_control_pack",
    ownerId: string,
    ownerIndex: number,
    controlPack: NonNullable<Shot["controlPack"]>,
    basePath: ProjectMediaPath,
  ): void => {
    for (const field of CONTROL_IMAGES) {
      const uri = controlPack[field];
      if (uri === undefined) continue;
      pushSlot({
        ownerKind,
        ownerId,
        ownerIndex,
        path: [...basePath, field],
        field,
        mediaKind: "image",
        uri,
        purpose: CONTROL_PURPOSES[field],
        licenseStatus: "unknown",
      });
    }
  };
  const pushActors = (
    ownerKind: "actor_vrm" | "shot_retake_actor_vrm",
    shotId: string,
    ownerIndex: number,
    actors: NonNullable<Shot["stageBlocking"]>,
    basePath: ProjectMediaPath,
  ): void => {
    actors.forEach((actor, actorIndex) => {
      const id = `${shotId}:${actor.actorId}`;
      const actorPath = [...basePath, actorIndex];
      if (actor.vrmUrl !== undefined) {
        pushSlot({
          ownerKind,
          ownerId: id,
          ownerIndex,
          path: [...actorPath, "vrmUrl"],
          field: "vrmUrl",
          mediaKind: "vrm",
          uri: actor.vrmUrl,
          purpose: "actor_vrm",
          licenseStatus: "unknown",
        });
      }
      if (actor.bodyParams?.vrmUrl !== undefined) {
        pushSlot({
          ownerKind,
          ownerId: id,
          ownerIndex,
          path: [...actorPath, "bodyParams", "vrmUrl"],
          field: "bodyParams.vrmUrl",
          mediaKind: "vrm",
          uri: actor.bodyParams.vrmUrl,
          purpose: "actor_vrm",
          licenseStatus: "unknown",
        });
      }
    });
  };
  const pushKeyframes = (
    ownerKind: "shot_keyframe" | "shot_retake_keyframe" | "generation_camera_keyframe",
    ownerIdPrefix: string,
    ownerIndex: number,
    keyframes: ReadonlyArray<{ readonly imageUri?: string | undefined }>,
    basePath: ProjectMediaPath,
  ): void => {
    keyframes.forEach((kf, itemIndex) => {
      if (kf.imageUri === undefined) return;
      const ownerId = ownerKind === "shot_keyframe" ? `${ownerIdPrefix}:kf[${itemIndex}]` : ownerIdPrefix;
      pushSlot({
        ownerKind,
        ownerId,
        ownerIndex,
        path: [...basePath, itemIndex, "imageUri"],
        field: "imageUri",
        itemIndex,
        mediaKind: "image",
        uri: kf.imageUri,
        purpose: ownerKind === "shot_keyframe" ? "shot_keyframe" : ownerKind === "shot_retake_keyframe" ? "retake_keyframe" : "generation_camera_keyframe",
        licenseStatus: "unknown",
      });
    });
  };
  const pushSpecBindings = (
    ownerId: string,
    ownerIndex: number,
    specs: Project["defaultSpecs"],
    basePath: ProjectMediaPath,
  ): void => {
    const bindings = specs?.model_compatibility?.api_feature_bindings;
    if (!bindings) return;
    for (const hit of collectNestedUris(bindings, [], "")) {
      const nestedPath = hit.path;
      const field = nestedField("specs.model_compatibility.api_feature_bindings", nestedPath);
      pushSlot({
        ownerKind: "nested_param_uri",
        ownerId: nestedOwnerId(ownerId, nestedPath),
        ownerIndex,
        path: [...basePath, "model_compatibility", "api_feature_bindings", ...nestedPath],
        field,
        mediaKind: mediaKindFromHint(hit.key, hit.uri),
        uri: hit.uri,
        purpose: "nested_param_uri",
        licenseStatus: "unknown",
      });
    }
  };

  project.characters.forEach((pack, ownerIndex) => {
    pack.refs.forEach((ref, itemIndex) => {
      pushRef("character_ref", `${pack.id}:${ref.id}`, ownerIndex, ref, itemIndex, ["characters", ownerIndex, "refs", itemIndex, "uri"]);
    });
    if (pack.vrmParams?.vrmUrl !== undefined) {
      pushSlot({
        ownerKind: "character_vrm",
        ownerId: pack.id,
        ownerIndex,
        path: ["characters", ownerIndex, "vrmParams", "vrmUrl"],
        field: "vrmUrl",
        mediaKind: "vrm",
        uri: pack.vrmParams.vrmUrl,
        purpose: "character_vrm",
        licenseStatus: "unknown",
      });
    }
    pushSpecBindings(pack.id, ownerIndex, pack.specs, ["characters", ownerIndex, "specs"]);
  });
  project.scenes.forEach((scene, ownerIndex) => {
    (scene.refs ?? []).forEach((ref, itemIndex) => {
      pushRef("scene_ref", `${scene.id}:${ref.id}`, ownerIndex, ref, itemIndex, ["scenes", ownerIndex, "refs", itemIndex, "uri"]);
    });
  });
  (project.mediaAssets ?? []).forEach((ref, itemIndex) => {
    pushSlot({
      ownerKind: "project_media_asset",
      ownerId: ref.id,
      ownerIndex: itemIndex,
      path: ["mediaAssets", itemIndex, "uri"],
      field: "uri",
      itemIndex,
      mediaKind: ref.kind,
      uri: ref.uri,
      purpose: ref.purpose ?? ref.slot ?? "project_media_asset",
      ...(ref.version !== undefined ? { version: ref.version } : {}),
      ...(ref.sha256 !== undefined ? { declaredSha256: ref.sha256 } : {}),
      ...(ref.mime_type !== undefined ? { declaredMimeType: ref.mime_type } : {}),
      ...(ref.size_bytes !== undefined ? { declaredSizeBytes: ref.size_bytes } : {}),
      licenseStatus: licenseStatusFromRef(ref),
      ...(ref.missing_reason !== undefined ? { missingReason: ref.missing_reason } : {}),
      ...(ref.slot !== undefined ? { assetSlot: ref.slot } : {}),
      ...(ref.origin !== undefined ? { origin: ref.origin } : {}),
    });
  });
  (project.canvasBindings?.assets ?? []).forEach((asset, ownerIndex) => {
    if (asset.imageUri === undefined) return;
    pushSlot({
      ownerKind: "canvas_asset",
      ownerId: asset.id,
      ownerIndex,
      path: ["canvasBindings", "assets", ownerIndex, "imageUri"],
      field: "imageUri",
      mediaKind: "image",
      uri: asset.imageUri,
      purpose: asset.purpose ?? "canvas_asset",
      licenseStatus: "unknown",
      ...(asset.slot !== undefined ? { assetSlot: asset.slot } : {}),
      ...(asset.origin !== undefined ? { origin: asset.origin } : {}),
    });
  });
  pushSpecBindings("project:defaultSpecs", 0, project.defaultSpecs, ["defaultSpecs"]);

  project.shots.forEach((shot, ownerIndex) => {
    pushKeyframes("shot_keyframe", shot.id, ownerIndex, shot.keyframes, ["shots", ownerIndex, "keyframes"]);
    (shot.semanticLayers ?? []).forEach((layer, itemIndex) => {
      if (layer.referenceUri === undefined) return;
      pushSlot({
        ownerKind: "semantic_layer_ref",
        ownerId: `${shot.id}:${layer.id}`,
        ownerIndex,
        path: ["shots", ownerIndex, "semanticLayers", itemIndex, "referenceUri"],
        field: "referenceUri",
        itemIndex,
        mediaKind: "image",
        uri: layer.referenceUri,
        purpose: layer.layerKind ?? "semantic_layer",
        licenseStatus: "unknown",
        ...(layer.referenceSlot !== undefined ? { assetSlot: layer.referenceSlot } : {}),
      });
    });
    if (shot.controlPack) {
      pushControlPack("control_pack", shot.id, ownerIndex, shot.controlPack, ["shots", ownerIndex, "controlPack"]);
    }
    pushActors("actor_vrm", shot.id, ownerIndex, shot.stageBlocking ?? [], ["shots", ownerIndex, "stageBlocking"]);
    pushSpecBindings(shot.id, ownerIndex, shot.specs, ["shots", ownerIndex, "specs"]);
    if (shot.derivedFromGeneration) {
      const derived = shot.derivedFromGeneration;
      const kind = derived.mediaKind === "video" || derived.mediaKind === "audio" ? derived.mediaKind : "image";
      if (derived.mediaUri !== undefined) {
        pushSlot({
          ownerKind: "derived_generation",
          ownerId: shot.id,
          ownerIndex,
          path: ["shots", ownerIndex, "derivedFromGeneration", "mediaUri"],
          field: "mediaUri",
          mediaKind: kind,
          uri: derived.mediaUri,
          purpose: "derived_generation_media",
          licenseStatus: "unknown",
        });
      }
      if (derived.frameImageUri !== undefined) {
        pushSlot({
          ownerKind: "derived_generation",
          ownerId: shot.id,
          ownerIndex,
          path: ["shots", ownerIndex, "derivedFromGeneration", "frameImageUri"],
          field: "frameImageUri",
          mediaKind: "image",
          uri: derived.frameImageUri,
          purpose: "derived_generation_frame",
          licenseStatus: "unknown",
        });
      }
    }
    (shot.retakes ?? []).forEach((retake: ShotRetakeSnapshot, retakeIndex) => {
      const retakeBase = ["shots", ownerIndex, "retakes", retakeIndex] as const;
      const retakePrefix = `${shot.id}:retake:${retake.id}`;
      pushKeyframes("shot_retake_keyframe", retakePrefix, ownerIndex, retake.keyframes ?? [], [...retakeBase, "keyframes"]);
      if (retake.controlPack) {
        pushControlPack("shot_retake_control_pack", retakePrefix, ownerIndex, retake.controlPack, [...retakeBase, "controlPack"]);
      }
      (retake.refs ?? []).forEach((ref, itemIndex) => {
        pushRef("shot_retake_ref", `${retakePrefix}:${ref.id}`, ownerIndex, ref, itemIndex, [...retakeBase, "refs", itemIndex, "uri"]);
      });
      pushActors("shot_retake_actor_vrm", retakePrefix, ownerIndex, retake.stageBlocking ?? [], [...retakeBase, "stageBlocking"]);
      pushSpecBindings(retakePrefix, ownerIndex, retake.specs, [...retakeBase, "specs"]);
    });
  });

  // Unknown-field preservation: media URI strings nested inside unrecognized project
  // fields (e.g. extension objects) are still audited/relinked without schema loss.
  const knownTopLevel = new Set([
    "id",
    "name",
    "version",
    "characters",
    "scenes",
    "narrativeScenes",
    "shots",
    "timeline",
    "defaultSpecs",
    "styleBibleIds",
    "canvasBindings",
    "lexiconRef",
    "availableLexiconRef",
    "compiledLexiconRef",
    "mediaManifest",
    "generationRecords",
    "refineAdoptions",
    "workflowImports",
    "mediaAssets",
  ]);
  for (const [key, value] of Object.entries(project as unknown as Record<string, unknown>)) {
    if (knownTopLevel.has(key)) continue;
    for (const hit of collectNestedUris(value, [], key)) {
      const field = nestedField(key, hit.path);
      pushSlot({
        ownerKind: "external_media_uri",
        ownerId: nestedOwnerId("project", [key, ...hit.path]),
        ownerIndex: 0,
        path: [key, ...hit.path],
        field,
        mediaKind: mediaKindFromHint(hit.key, hit.uri),
        uri: hit.uri,
        purpose: "external_media_uri",
        licenseStatus: "unknown",
      });
    }
  }

  (project.generationRecords ?? []).forEach((record: GenerationRecord, recordIndex) => {
    const request = record.request;
    request.characters.forEach((character) => {
      (character.refs ?? []).forEach((ref, itemIndex) => {
        pushRef(
          "generation_character_ref",
          `${record.id}:character:${character.id}:${ref.id}`,
          recordIndex,
          ref,
          itemIndex,
          ["generationRecords", recordIndex, "request", "characters", request.characters.indexOf(character), "refs", itemIndex, "uri"],
        );
      });
    });
    request.scenes.forEach((scene) => {
      (scene.refs ?? []).forEach((ref, itemIndex) => {
        pushRef(
          "generation_scene_ref",
          `${record.id}:scene:${scene.id}:${ref.id}`,
          recordIndex,
          ref,
          itemIndex,
          ["generationRecords", recordIndex, "request", "scenes", request.scenes.indexOf(scene), "refs", itemIndex, "uri"],
        );
      });
    });
    request.references.forEach((ref, itemIndex) => {
      if (ref.uri === undefined) return;
      const refId = ref.id ?? `ref[${itemIndex}]`;
      pushSlot({
        ownerKind: "generation_reference",
        ownerId: `${record.id}:${refId}`,
        ownerIndex: recordIndex,
        path: ["generationRecords", recordIndex, "request", "references", itemIndex, "uri"],
        field: "uri",
        mediaKind: ref.kind ?? mediaKindFromHint(ref.role ?? ref.purpose ?? "", ref.uri),
        uri: ref.uri,
        purpose: ref.purpose ?? ref.role ?? "generation_reference",
        ...(ref.version !== undefined ? { version: ref.version } : {}),
        ...(ref.sha256 !== undefined ? { declaredSha256: ref.sha256 } : {}),
        licenseStatus: ref.licenseStatus ?? "unknown",
      });
    });
    if (request.camera?.keyframes) {
      pushKeyframes(
        "generation_camera_keyframe",
        `${record.id}:camera`,
        recordIndex,
        request.camera.keyframes,
        ["generationRecords", recordIndex, "request", "camera", "keyframes"],
      );
    }
    const pushNested = (
      prefix: string,
      value: unknown,
      basePath: ProjectMediaPath,
      fieldPrefix: string,
    ): void => {
      for (const hit of collectNestedUris(value, [], "")) {
        pushSlot({
          ownerKind: "nested_param_uri",
          ownerId: nestedOwnerId(prefix, hit.path),
          ownerIndex: recordIndex,
          path: [...basePath, ...hit.path],
          field: nestedField(fieldPrefix, hit.path),
          mediaKind: mediaKindFromHint(hit.key, hit.uri),
          uri: hit.uri,
          purpose: "nested_param_uri",
          licenseStatus: "unknown",
        });
      }
    };
    pushNested(`${record.id}:request`, request.params, ["generationRecords", recordIndex, "request", "params"], "params");
    pushNested(
      `${record.id}:request`,
      request.externalModifications?.params,
      ["generationRecords", recordIndex, "request", "externalModifications", "params"],
      "externalModifications.params",
    );
    record.batches.forEach((batch, batchIndex) => {
      batch.candidates.forEach((candidate, candidateIndex) => {
        const candidatePrefix = `${record.id}:${batch.id}:${candidate.id}`;
        if (candidate.mediaUri !== undefined) {
          const mediaKind = candidate.mediaKind === "video" || candidate.mediaKind === "audio" ? candidate.mediaKind : "image";
          pushSlot({
            ownerKind: "generation_candidate",
            ownerId: candidatePrefix,
            ownerIndex: recordIndex,
            path: ["generationRecords", recordIndex, "batches", batchIndex, "candidates", candidateIndex, "mediaUri"],
            field: "mediaUri",
            mediaKind,
            uri: candidate.mediaUri,
            purpose: "generation_candidate",
            ...(candidate.mediaVersion !== undefined ? { version: candidate.mediaVersion } : {}),
            ...(candidate.mediaSha256 !== undefined ? { declaredSha256: candidate.mediaSha256 } : {}),
            licenseStatus: "unknown",
          });
        }
        pushNested(
          candidatePrefix,
          candidate.externalModifications?.params,
          ["generationRecords", recordIndex, "batches", batchIndex, "candidates", candidateIndex, "externalModifications", "params"],
          "externalModifications.params",
        );
      });
    });
  });

  return slots;
}

/** Inspect only schema-defined media slots. Never fetch a URI or infer access to it. */
export function findNonPortableMedia(project: Project): NonPortableMediaReference[] {
  const issues: NonPortableMediaReference[] = [];
  for (const slot of collectProjectMediaSlots(project)) {
    const portability = classifyProjectMediaUri(slot.uri);
    if (portability.relinkStatus === "portable" || slot.uri === undefined) continue;
    const reason = portability.reason ?? "non-portable media URI";
    issues.push({
      ownerKind: slot.ownerKind,
      ownerId: slot.ownerId,
      ownerIndex: slot.ownerIndex,
      field: slot.field,
      ...(slot.itemIndex !== undefined ? { itemIndex: slot.itemIndex } : {}),
      path: slot.path,
      id: slot.id,
      mediaKind: slot.mediaKind,
      uri: slot.uri,
      reason,
      reasonCode: portability.reasonCode,
      category: portability.category,
      sensitive: portability.sensitive,
    } as NonPortableMediaReference);
  }
  return issues;
}

/** Finds a media slot by its stable manifest/slot id. */
export function findProjectMediaSlot(project: Project, slotIdValue: string): ProjectMediaSlot | undefined {
  return collectProjectMediaSlots(project).find((slot) => slot.id === slotIdValue);
}

/** Returns the parent container and final key for a media slot path. */
export function resolveProjectMediaPath(
  root: unknown,
  path: ProjectMediaPath,
): { readonly parent: Record<string | number, unknown> | unknown[]; readonly key: string | number } | undefined {
  if (path.length === 0) return undefined;
  let current: unknown = root;
  for (let i = 0; i < path.length - 1; i += 1) {
    const segment = path[i];
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string | number, unknown>)[segment as string | number];
  }
  if (current === null || typeof current !== "object") return undefined;
  return { parent: current as Record<string | number, unknown> | unknown[], key: path[path.length - 1]! };
}

/** Sets or deletes the URI stored at a slot path on a cloned project. */
export function setProjectMediaSlotUri(project: Project, slotIdValue: string, uri: string | undefined): Project | undefined {
  const slot = findProjectMediaSlot(project, slotIdValue);
  if (!slot) return undefined;
  // A schema parse alone shares nested open-ended params and drops archive extensions.
  const copy: unknown = JSON.parse(JSON.stringify(project));
  if (!copy || typeof copy !== "object" || !("id" in copy) || copy.id !== project.id) return undefined;
  const target = resolveProjectMediaPath(copy, slot.path);
  if (!target) return undefined;
  if (uri === undefined) {
    if (Array.isArray(target.parent)) {
      target.parent.splice(Number(target.key), 1);
    } else {
      delete target.parent[String(target.key)];
    }
  } else if (Array.isArray(target.parent)) {
    target.parent[Number(target.key)] = uri;
  } else {
    target.parent[String(target.key)] = uri;
  }
  return copy as Project;
}

/** Finds signed/expiring URL signatures anywhere in structured project data (outside manifest). */
export function findSensitiveSignaturePaths(project: Project): ProjectMediaPath[] {
  const paths: ProjectMediaPath[] = [];
  const visit = (value: unknown, path: ProjectMediaPath, depth: number): void => {
    if (depth > 24) return;
    if (typeof value === "string") {
      if (/https?:\/\/[^\s"'<>]+/i.test(value) && SIGNED_URL_PARAM_PATTERN.test(value)) {
        paths.push(path);
      }
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, [...path, index], depth + 1));
      return;
    }
    if (value !== null && typeof value === "object") {
      for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
        if (path.length === 0 && key === "mediaManifest") continue;
        visit(entry, [...path, key], depth + 1);
      }
    }
  };
  visit(project, [], 0);
  return paths;
}

/** True when the project contains any signed/expiring URL signature string. */
export function projectHasSensitiveSignatures(project: Project): boolean {
  return findSensitiveSignaturePaths(project).length > 0;
}

const SIGNED_URL_IN_TEXT_PATTERN = /https?:\/\/[^\s"'<>]+/gi;

/** True when a text string contains an http(s) URL carrying a signature/expiry query. */
export function textContainsSensitiveSignature(text: string): boolean {
  if (!/https?:\/\//i.test(text)) return false;
  const urls = text.match(SIGNED_URL_IN_TEXT_PATTERN);
  if (!urls) return false;
  return urls.some((url) => SIGNED_URL_PARAM_PATTERN.test(url));
}

/** Check only the data selected for a delivery. A private draft elsewhere remains editable. */
export function containsPrivateDeliveryData(value: unknown): boolean {
  if (typeof value === "string") {
    if (/^data:[-\w.+]+\/[-\w.+]+;base64,[a-z0-9+/=]+$/i.test(value)) return false;
    return textContainsSensitiveSignature(value) ||
      /https?:\/\/[^/\s?#]+@|(?:file|blob):\/|blob:https?:/i.test(value) ||
      /(?:^|[^\w/])(?:[a-z]:[\\/]|\/(?:home|Users|private|Volumes|tmp|root|mnt)\/)[^\s"'<>]+/i.test(value) ||
      /\b(?:bearer\s+[a-z\d._~-]{8,}|(?:api[_-]?key|access[_-]?token|client[_-]?secret|password)\s*[:=]\s*["']?[^\s"']+)/i.test(value);
  }
  if (!value || typeof value !== "object") return false;
  return Object.entries(value).some(([key, entry]) =>
    (/^(?:api[_-]?key|access[_-]?token|client[_-]?secret|password|authorization)$/i.test(key) &&
      typeof entry === "string" && Boolean(entry.trim())) || containsPrivateDeliveryData(entry));
}

/** Replaces signed/expiring URLs inside free text with a redaction marker. */
export function stripSensitiveSignaturesFromText(text: string): string {
  if (!/https?:\/\//i.test(text)) return text;
  return text.replace(SIGNED_URL_IN_TEXT_PATTERN, (url) =>
    SIGNED_URL_PARAM_PATTERN.test(url) ? "[stripped:sensitive-url]" : url,
  );
}
