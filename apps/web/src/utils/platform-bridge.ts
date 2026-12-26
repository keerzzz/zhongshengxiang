import {
  MAX_PROJECT_ARCHIVE_BYTES,
  ProjectSchema,
  extractPreservedUnknown,
  inspectProjectCompatibility,
  parseProjectArchiveText,
  reattachPreservedUnknown,
  sha256Hex,
  utf8ByteLength,
  type NonPortableMediaReference,
  type ParsedProjectArchive,
  type Project,
  type ProjectCompatibilityReport,
  type TaskRecord,
} from "@zsx/spec";
export { findNonPortableMedia as auditProjectPortableMedia } from "@zsx/spec";

export interface DesktopKeychainAdapter {
  setApiKey(provider: string, secret: string): Promise<void>;
  hasApiKey(provider: string): Promise<boolean>;
  deleteApiKey(provider: string): Promise<void>;
}

export interface DesktopAiRefineRequest {
  readonly baseUrl: string;
  readonly model: string;
  readonly systemPrompt: string;
  readonly userPrompt: string;
  readonly timeoutMs?: number | undefined;
}

export interface DesktopAiRefineResponse {
  readonly content: string;
  readonly model: string;
  readonly status: number;
}

export interface DesktopAiRefineAdapter {
  isAvailable(): Promise<boolean>;
  request(payload: DesktopAiRefineRequest): Promise<DesktopAiRefineResponse>;
}

export interface OpenedNativeProjectArchive {
  readonly path: string;
  readonly content: string;
}

export interface DesktopProjectArchiveAdapter {
  pickOpenArchive(): Promise<OpenedNativeProjectArchive | null>;
  pickSaveArchive(suggestedName: string, content: string): Promise<string | null>;
  readAuthorizedArchive(path: string): Promise<string>;
  writeAuthorizedArchive(path: string, content: string): Promise<void>;
}

export interface DesktopPlatformBridge {
  readonly isDesktopNative: true;
  readonly platform: string;
  readonly keychain: DesktopKeychainAdapter;
  readonly projectArchive: DesktopProjectArchiveAdapter;
  /** B2: optional Rust-side controlled AI request; key stays inside the OS keychain. */
  readonly aiRefine?: DesktopAiRefineAdapter | undefined;
  /** C1/T16: optional Rust-side task queue & local ffmpeg preview pipeline. */
  readonly taskQueue?: DesktopTaskQueueAdapter | undefined;
}

export interface DesktopTaskQueueSubmitPayload {
  readonly projectId: string;
  readonly shotId: string;
  readonly idempotencyKey: string;
  readonly targetModel: string;
  readonly prompt: string;
  readonly negative?: string | undefined;
  readonly params: Record<string, unknown>;
  readonly budgetAmount?: number | undefined;
  readonly currency?: string | undefined;
  readonly allowPaid?: boolean | undefined;
  readonly allowNetwork?: boolean | undefined;
}

export interface DesktopFfmpegProbePayload {
  readonly available: boolean;
  readonly durationSec?: number | undefined;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly fps?: number | undefined;
  readonly hasAudio?: boolean | undefined;
  readonly audioChannels?: number | undefined;
  readonly error?: string | undefined;
}

export interface DesktopTaskQueueAdapter {
  lookup(idempotencyKey: string): Promise<{ readonly task: TaskRecord; readonly acceptedSubmissions: number } | null>;
  advance(taskId: string, progress: number): Promise<{ readonly task: TaskRecord; readonly acceptedSubmissions: number }>;
  submit(payload: DesktopTaskQueueSubmitPayload): Promise<{ readonly task: TaskRecord; readonly acceptedSubmissions: number; readonly concurrency: number }>;
  cancel(taskId: string): Promise<{ readonly status: string; readonly remoteTaskId?: string | undefined }>;
  query(taskId: string): Promise<{ readonly task: TaskRecord; readonly acceptedSubmissions: number }>;
  resume(): Promise<{ readonly resumed: readonly string[]; readonly chargedDuringResume: number }>;
  ffmpegProbe(path: string): Promise<DesktopFfmpegProbePayload>;
  composePreview(payload: {
    readonly outputPath: string;
    readonly durationSec: number;
    readonly width: number;
    readonly height: number;
    readonly fps: number;
    readonly withAudio?: boolean | undefined;
    readonly color?: string | undefined;
  }): Promise<{
    readonly ok: boolean;
    readonly outputPath?: string | undefined;
    readonly durationSec?: number | undefined;
    readonly width?: number | undefined;
    readonly height?: number | undefined;
    readonly fps?: number | undefined;
    readonly hasAudio?: boolean | undefined;
    readonly degraded?: boolean | undefined;
    readonly probe?: DesktopFfmpegProbePayload | undefined;
  }>;
}

export type PortableMediaAuditIssue = NonPortableMediaReference;

export type ProjectArchiveErrorCode =
  | "invalid_json"
  | "schema_invalid"
  | "too_large"
  | "future_version"
  | "unsupported";

export interface ProjectArchiveErrorDetails {
  readonly code: ProjectArchiveErrorCode;
  readonly report?: ProjectCompatibilityReport | undefined;
  readonly rawText?: string | undefined;
  readonly rawBytes?: number | undefined;
  readonly digest?: string | undefined;
  readonly preservedUnknown?: Readonly<Record<string, unknown>> | undefined;
  readonly path?: string | undefined;
}

/** Structured failure raised when an archive is corrupt, too large, future-versioned or unsupported. */
export class ProjectArchiveError extends Error {
  readonly code: ProjectArchiveErrorCode;
  readonly report: ProjectCompatibilityReport | undefined;
  readonly rawText: string | undefined;
  readonly rawBytes: number | undefined;
  readonly digest: string | undefined;
  readonly preservedUnknown: Readonly<Record<string, unknown>> | undefined;
  readonly path: string | undefined;

  constructor(message: string, details: ProjectArchiveErrorDetails) {
    super(message);
    this.name = "ProjectArchiveError";
    this.code = details.code;
    this.report = details.report;
    this.rawText = details.rawText;
    this.rawBytes = details.rawBytes;
    this.digest = details.digest;
    this.preservedUnknown = details.preservedUnknown;
    this.path = details.path;
  }
}

/** Detailed archive parse result including compatibility report and preserved unknown fields. */
export interface ProjectArchiveLoadResult {
  readonly project: Project;
  readonly report: ProjectCompatibilityReport;
  readonly rawText: string;
  readonly rawBytes: number;
  readonly digest: string;
  readonly preservedUnknown?: Readonly<Record<string, unknown>> | undefined;
  readonly path?: string | undefined;
}

declare global {
  interface Window {
    __ZSX_PLATFORM_BRIDGE__?: DesktopPlatformBridge | undefined;
  }
}

/**
 * Returns the injected native desktop bridge (installed via Tauri `js_init_script`)
 * when running inside the desktop shell, or `null` in standard browser mode.
 */
export function getDesktopPlatformBridge(): DesktopPlatformBridge | null {
  if (typeof window === "undefined") {
    return null;
  }
  const bridge = window.__ZSX_PLATFORM_BRIDGE__;
  if (bridge && bridge.isDesktopNative === true) {
    return bridge;
  }
  return null;
}

export function isDesktopNativeRuntime(): boolean {
  return getDesktopPlatformBridge() !== null;
}

function toArchiveLoadResult(
  parsed: ParsedProjectArchive,
  path?: string,
): ProjectArchiveLoadResult {
  return {
    project: parsed.project,
    report: parsed.report,
    rawText: parsed.rawText,
    rawBytes: parsed.rawBytes,
    digest: parsed.digest,
    ...(parsed.preservedUnknown !== undefined ? { preservedUnknown: parsed.preservedUnknown } : {}),
    ...(path !== undefined ? { path } : {}),
  };
}

function archiveErrorFromRaw(
  rawText: string,
  code: ProjectArchiveErrorCode,
  message: string,
  path: string | undefined,
): ProjectArchiveError {
  const rawBytes = utf8ByteLength(rawText);
  const digest = code === "too_large" ? undefined : sha256Hex(rawText);
  let report: ProjectCompatibilityReport | undefined;
  let preservedUnknown: Readonly<Record<string, unknown>> | undefined;
  if (code === "future_version") {
    try {
      const raw: unknown = JSON.parse(rawText);
      report = inspectProjectCompatibility(raw);
      preservedUnknown = extractPreservedUnknown(raw, report);
    } catch {
      // Fall through with no report when raw JSON is unexpectedly invalid.
    }
  }
  return new ProjectArchiveError(message, {
    code,
    ...(report !== undefined ? { report } : {}),
    rawText,
    rawBytes,
    ...(digest !== undefined ? { digest } : {}),
    ...(preservedUnknown !== undefined ? { preservedUnknown } : {}),
    ...(path !== undefined ? { path } : {}),
  });
}

/**
 * Parses raw project archive text with the shared `@zsx/spec` compatibility pipeline:
 * 25 MiB UTF-8 byte limit, JSON/schema validation, legacy/future version classification and
 * verbatim preservation of unknown fields. Throws `ProjectArchiveError` on failure.
 */
export function parseProjectArchiveDetailed(
  rawText: string,
  options: { readonly path?: string | undefined } = {},
): ProjectArchiveLoadResult {
  const path = options.path;
  const parsed = parseProjectArchiveText(rawText);
  if (parsed.ok) {
    return toArchiveLoadResult(parsed.value, path);
  }
  throw archiveErrorFromRaw(rawText, parsed.code, parsed.error, path);
}

/**
 * Opens a project archive from the desktop native picker or a browser `File`.
 * Returns `null` when the user cancels; throws `ProjectArchiveError` for corrupt,
 * oversized or future-version archives so callers never replace the current project.
 */
export async function openProjectArchiveDetailed(file?: File): Promise<ProjectArchiveLoadResult | null> {
  const desktop = getDesktopPlatformBridge();
  if (desktop) {
    const opened = await desktop.projectArchive.pickOpenArchive();
    if (!opened) {
      return null;
    }
    return parseProjectArchiveDetailed(opened.content, { path: opened.path });
  }
  if (!file) {
    return null;
  }
  if (file.size > MAX_PROJECT_ARCHIVE_BYTES) {
    throw new ProjectArchiveError(
      `Project archive exceeds 25 MiB limit (${file.size} UTF-8 bytes).`,
      { code: "too_large", rawBytes: file.size },
    );
  }
  const text = await file.text();
  return parseProjectArchiveDetailed(text);
}

/** Reads an already authorized desktop archive path with full compatibility details. */
export async function openAuthorizedProjectArchiveDetailed(
  authorizedPath: string,
): Promise<ProjectArchiveLoadResult> {
  const desktop = getDesktopPlatformBridge();
  if (!desktop) {
    throw new ProjectArchiveError(
      "Authorized project archive reads require the native desktop bridge.",
      { code: "unsupported", path: authorizedPath },
    );
  }
  const rawText = await desktop.projectArchive.readAuthorizedArchive(authorizedPath);
  return parseProjectArchiveDetailed(rawText, { path: authorizedPath });
}

/**
 * Serializes a project for `.zsx.json` export, re-attaching preserved unknown fields from
 * a previously opened archive so newer-version fields are never silently dropped.
 */
export function serializeProjectArchive(
  project: Project,
  preservedUnknown?: Readonly<Record<string, unknown>> | undefined,
): string {
  const validated = ProjectSchema.parse(project);
  const merged = reattachPreservedUnknown(
    validated,
    preservedUnknown as Record<string, unknown> | undefined,
  );
  const serialized = JSON.stringify(merged, null, 2);
  const bytes = utf8ByteLength(serialized);
  if (bytes > MAX_PROJECT_ARCHIVE_BYTES) {
    throw new ProjectArchiveError(
      `Project archive exceeds 25 MiB limit (${bytes} UTF-8 bytes).`,
      { code: "too_large", rawBytes: bytes },
    );
  }
  return serialized;
}

/**
 * Saves a project archive through the desktop native save picker (or rejects in browser mode).
 * Returns the authorized saved path, or `null` when the user cancels.
 */
export async function saveProjectArchiveDetailed(
  suggestedName: string,
  project: Project,
  preservedUnknown?: Readonly<Record<string, unknown>> | undefined,
): Promise<string | null> {
  const serialized = serializeProjectArchive(project, preservedUnknown);
  const desktop = getDesktopPlatformBridge();
  if (!desktop) {
    throw new ProjectArchiveError(
      "Saving a project archive through the native picker requires the desktop bridge.",
      { code: "unsupported" },
    );
  }
  return desktop.projectArchive.pickSaveArchive(suggestedName, serialized);
}

/**
 * Backwards-compatible archive opener. Returns `null` on cancel, the parsed `Project` on
 * success, and throws `ProjectArchiveError` for corrupt/oversized/future archives.
 */
export async function openProjectArchive(file?: File): Promise<Project | null> {
  const detailed = await openProjectArchiveDetailed(file);
  return detailed ? detailed.project : null;
}

/** Patch only the selected slot. Display IDs are not unique paths and may contain colons. */
export function relinkProjectImage(project: Project, issue: PortableMediaAuditIssue, uri: string): Project {
  const copy = structuredClone(project);
  const i = issue.ownerIndex;
  switch (issue.ownerKind) {
    case "character_ref":
    case "scene_ref": {
      const owner = issue.ownerKind === "scene_ref" ? copy.scenes[i] : copy.characters[i];
      const ref = owner?.refs?.[issue.itemIndex];
      if (ref?.kind !== "image") throw new Error("Expected an image reference.");
      ref.uri = uri;
      // Previous license confirmation does not apply to a replacement file.
      delete ref.license_verified;
      break;
    }
    case "canvas_asset":
      copy.canvasBindings!.assets[i]!.imageUri = uri;
      break;
    case "shot_keyframe":
      copy.shots[i]!.keyframes[issue.itemIndex]!.imageUri = uri;
      break;
    case "control_pack":
      copy.shots[i]!.controlPack![issue.field] = uri;
      break;
    default:
      throw new Error("Expected an image slot.");
  }
  return copy;
}
