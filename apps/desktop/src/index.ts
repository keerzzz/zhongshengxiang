import type { CompileResult, TargetModelId } from "@zsx/compiler";
import {
  MAX_PROJECT_ARCHIVE_BYTES,
  ProjectSchema,
  SpecSchema,
  extractPreservedUnknown,
  findNonPortableMedia,
  inspectProjectCompatibility,
  parseProjectArchiveText,
  reattachPreservedUnknown,
  sha256Hex,
  utf8ByteLength,
  validateLayerIsolation,
  type NonPortableMediaReference,
  type ParsedProjectArchive,
  type Project,
  type ProjectCompatibilityReport,
  type Spec,
  type TaskRecord,
} from "@zsx/spec";

export const DESKTOP_SHELL_STATUS = "v0.2-beta" as const;

export type DesktopShellStatus = typeof DESKTOP_SHELL_STATUS;

export type DesktopKeychainProvider = TargetModelId | "ai_refine";

export interface DesktopShellConfig {
  readonly status: DesktopShellStatus;
  readonly keychainServiceName: string;
  readonly maxConcurrentJobs: number;
  readonly enforceZeroBlockedBeforeApiCall: true;
  readonly allowPaidApiDispatch: boolean;
  readonly supportedPlatforms: readonly ("linux" | "macos" | "windows")[];
}

export const DEFAULT_DESKTOP_SHELL_CONFIG: DesktopShellConfig = {
  status: DESKTOP_SHELL_STATUS,
  keychainServiceName: "org.zhongshengxiang.desktop.keychain",
  maxConcurrentJobs: 2,
  enforceZeroBlockedBeforeApiCall: true,
  allowPaidApiDispatch: false,
  supportedPlatforms: ["linux", "macos", "windows"],
};

export interface KeychainBridge {
  setApiKey(provider: DesktopKeychainProvider, secret: string): Promise<void>;
  hasApiKey(provider: DesktopKeychainProvider): Promise<boolean>;
  deleteApiKey(provider: DesktopKeychainProvider): Promise<void>;
}

export interface LocalGenerationJob {
  readonly jobId: string;
  readonly shotId: string;
  readonly compiled: CompileResult;
  readonly status: "queued" | "running" | "succeeded" | "failed";
  readonly outputPath?: string;
  readonly errorMessage?: string;
}

export interface DesktopRunnerBridge {
  enqueueGeneration(compiled: CompileResult): Promise<LocalGenerationJob>;
  cancelGeneration(jobId: string): Promise<void>;
}

export type DesktopCompiledPayload = CompileResult;

export type TauriInvokeFn = <T = unknown>(
  command: string,
  args?: Record<string, unknown>,
) => Promise<T>;

export type UnportableMediaReference = NonPortableMediaReference;
export { findNonPortableMedia as auditPortableMediaReferences };

export type DesktopArchiveErrorCode =
  | "invalid_json"
  | "schema_invalid"
  | "too_large"
  | "future_version"
  | "unsupported";

export interface DesktopArchiveErrorDetails {
  readonly code: DesktopArchiveErrorCode;
  readonly report?: ProjectCompatibilityReport | undefined;
  readonly rawText?: string | undefined;
  readonly rawBytes?: number | undefined;
  readonly digest?: string | undefined;
  readonly preservedUnknown?: Readonly<Record<string, unknown>> | undefined;
  readonly path?: string | undefined;
}

/** Structured archive failure shared by desktop parsing, serialization and Tauri bridge calls. */
export class DesktopProjectArchiveError extends Error {
  readonly code: DesktopArchiveErrorCode;
  readonly report: ProjectCompatibilityReport | undefined;
  readonly rawText: string | undefined;
  readonly rawBytes: number | undefined;
  readonly digest: string | undefined;
  readonly preservedUnknown: Readonly<Record<string, unknown>> | undefined;
  readonly path: string | undefined;

  constructor(message: string, details: DesktopArchiveErrorDetails) {
    super(message);
    this.name = "DesktopProjectArchiveError";
    this.code = details.code;
    this.report = details.report;
    this.rawText = details.rawText;
    this.rawBytes = details.rawBytes;
    this.digest = details.digest;
    this.preservedUnknown = details.preservedUnknown;
    this.path = details.path;
  }
}

export interface DesktopArchiveLoadResult {
  readonly path?: string;
  readonly project: Project;
  readonly unportableReferences: readonly UnportableMediaReference[];
  readonly report?: ProjectCompatibilityReport | undefined;
  readonly rawText?: string | undefined;
  readonly rawBytes?: number | undefined;
  readonly digest?: string | undefined;
  readonly preservedUnknown?: Readonly<Record<string, unknown>> | undefined;
}

export interface DesktopProjectFileBridge {
  pickOpenProjectArchive(): Promise<DesktopArchiveLoadResult | null>;
  pickSaveProjectArchive(
    suggestedName: string,
    project: Project,
    preservedUnknown?: Readonly<Record<string, unknown>> | undefined,
  ): Promise<string | null>;
  readProjectArchive(authorizedFilePath: string): Promise<DesktopArchiveLoadResult>;
  writeProjectArchive(
    authorizedFilePath: string,
    project: Project,
    preservedUnknown?: Readonly<Record<string, unknown>> | undefined,
  ): Promise<void>;
}

/** B2: sanitized request/response contract for Rust-side controlled AI refinement. */
export interface DesktopAiRefineRequestPayload {
  readonly baseUrl: string;
  readonly model: string;
  readonly systemPrompt: string;
  readonly userPrompt: string;
  readonly timeoutMs?: number | undefined;
}

export interface DesktopAiRefineResultPayload {
  readonly content: string;
  readonly model: string;
  readonly status: number;
}

export interface DesktopAiRefineBridge {
  isAvailable(): Promise<boolean>;
  request(payload: DesktopAiRefineRequestPayload): Promise<DesktopAiRefineResultPayload>;
}

export class DesktopAiRefineError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "DesktopAiRefineError";
    this.code = code;
  }
}

/**
 * Deterministic gate required before dispatching any paid BYOK API request
 * in the desktop runner: rejects blocked compilations or empty prompts.
 */
export function canDispatchCompiledJob(compiled: CompileResult): {
  readonly allowed: boolean;
  readonly reason?: string;
} {
  if (compiled.blocked.length > 0) {
    const codes = compiled.blocked.map((b) => b.ruleId).join(", ");
    return {
      allowed: false,
      reason: `Blocked by compiler guardrails: ${codes}`,
    };
  }
  if (compiled.prompt.trim().length === 0) {
    return {
      allowed: false,
      reason: "Compiled prompt is empty.",
    };
  }
  return { allowed: true };
}

/**
 * Validates that a desktop export/runner D4 spec strictly preserves layer isolation.
 */
export function validateDesktopSpecContract(rawSpec: unknown): Spec {
  const isolation = validateLayerIsolation(rawSpec);
  if (!isolation.valid) {
    throw new Error(`D4 layer isolation violation: ${isolation.errors.join("; ")}`);
  }
  return SpecSchema.parse(rawSpec);
}

function toDesktopLoadResult(
  parsed: ParsedProjectArchive,
  authorizedPath?: string,
): DesktopArchiveLoadResult {
  return {
    ...(authorizedPath !== undefined ? { path: authorizedPath } : {}),
    project: parsed.project,
    unportableReferences: findNonPortableMedia(parsed.project),
    report: parsed.report,
    rawText: parsed.rawText,
    rawBytes: parsed.rawBytes,
    digest: parsed.digest,
    ...(parsed.preservedUnknown !== undefined ? { preservedUnknown: parsed.preservedUnknown } : {}),
  };
}

function desktopArchiveErrorFromRaw(
  rawJson: string,
  code: DesktopArchiveErrorCode,
  message: string,
  authorizedPath: string | undefined,
): DesktopProjectArchiveError {
  const rawBytes = utf8ByteLength(rawJson);
  const digest = code === "too_large" ? undefined : sha256Hex(rawJson);
  let report: ProjectCompatibilityReport | undefined;
  let preservedUnknown: Readonly<Record<string, unknown>> | undefined;
  if (code === "future_version") {
    try {
      const raw: unknown = JSON.parse(rawJson);
      report = inspectProjectCompatibility(raw);
      preservedUnknown = extractPreservedUnknown(raw, report);
    } catch {
      // Leave report/preservedUnknown absent when raw JSON is unexpectedly invalid.
    }
  }
  return new DesktopProjectArchiveError(message, {
    code,
    ...(report !== undefined ? { report } : {}),
    rawText: rawJson,
    rawBytes,
    ...(digest !== undefined ? { digest } : {}),
    ...(preservedUnknown !== undefined ? { preservedUnknown } : {}),
    ...(authorizedPath !== undefined ? { path: authorizedPath } : {}),
  });
}

/**
 * Parses and validates a `.zsx.json` desktop project archive with full compatibility details:
 * 25 MiB UTF-8 byte limit, legacy/future version classification, unknown-field preservation and
 * cross-device media portability audit. Throws `DesktopProjectArchiveError` on failure.
 */
export function parseDesktopProjectArchiveDetailed(
  rawJson: string,
  authorizedPath?: string,
): DesktopArchiveLoadResult {
  const parsed = parseProjectArchiveText(rawJson);
  if (parsed.ok) {
    return toDesktopLoadResult(parsed.value, authorizedPath);
  }
  throw desktopArchiveErrorFromRaw(rawJson, parsed.code, parsed.error, authorizedPath);
}

/**
 * Backwards-compatible parser returning the same enriched `DesktopArchiveLoadResult` shape.
 */
export function parseDesktopProjectArchive(
  rawJson: string,
  authorizedPath?: string,
): DesktopArchiveLoadResult {
  return parseDesktopProjectArchiveDetailed(rawJson, authorizedPath);
}

/**
 * Serializes a desktop project archive while preserving unknown fields from an opened archive.
 * Enforces the 25 MiB UTF-8 byte boundary before any disk write.
 */
export function serializeDesktopProjectArchive(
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
    throw new DesktopProjectArchiveError(
      `Project archive exceeds 25 MiB limit (${bytes} UTF-8 bytes).`,
      { code: "too_large", rawBytes: bytes },
    );
  }
  return serialized;
}

/**
 * Creates a `KeychainBridge` backed by the Tauri 2 Rust OS keychain commands.
 * Never exposes secret retrieval (`getApiKey`) to the WebView.
 */
export function createTauriKeychainBridge(invoke: TauriInvokeFn): KeychainBridge {
  return {
    async setApiKey(provider: DesktopKeychainProvider, secret: string): Promise<void> {
      if (secret.trim().length === 0) {
        throw new Error("API key secret must not be empty.");
      }
      await invoke("desktop_set_api_key", { provider, secret });
    },
    async hasApiKey(provider: DesktopKeychainProvider): Promise<boolean> {
      return Boolean(await invoke<boolean>("desktop_has_api_key", { provider }));
    },
    async deleteApiKey(provider: DesktopKeychainProvider): Promise<void> {
      await invoke("desktop_delete_api_key", { provider });
    },
  };
}

/**
 * Creates a `DesktopProjectFileBridge` backed by Tauri 2 Rust native-picker-authorized
 * atomic `.zsx.json` I/O commands. Unknown fields are preserved across read/write round-trips.
 */
export function createTauriProjectFileBridge(invoke: TauriInvokeFn): DesktopProjectFileBridge {
  return {
    async pickOpenProjectArchive(): Promise<DesktopArchiveLoadResult | null> {
      const opened = await invoke<{ path: string; content: string } | null>(
        "desktop_pick_open_project_archive",
        {},
      );
      if (!opened) {
        return null;
      }
      return parseDesktopProjectArchiveDetailed(opened.content, opened.path);
    },
    async pickSaveProjectArchive(
      suggestedName: string,
      project: Project,
      preservedUnknown?: Readonly<Record<string, unknown>> | undefined,
    ): Promise<string | null> {
      const content = serializeDesktopProjectArchive(project, preservedUnknown);
      return invoke<string | null>("desktop_pick_save_project_archive", {
        suggestedName,
        content,
      });
    },
    async readProjectArchive(authorizedFilePath: string): Promise<DesktopArchiveLoadResult> {
      const rawJson = await invoke<string>("desktop_read_project_archive", {
        path: authorizedFilePath,
      });
      return parseDesktopProjectArchiveDetailed(rawJson, authorizedFilePath);
    },
    async writeProjectArchive(
      authorizedFilePath: string,
      project: Project,
      preservedUnknown?: Readonly<Record<string, unknown>> | undefined,
    ): Promise<void> {
      const content = serializeDesktopProjectArchive(project, preservedUnknown);
      await invoke("desktop_write_project_archive", { path: authorizedFilePath, content });
    },
  };
}

/**
 * Creates a `DesktopAiRefineBridge` backed by the Rust-side controlled AI request command.
 * The API key never crosses this boundary: Rust reads it from the OS keychain internally.
 */
export function createTauriAiRefineBridge(invoke: TauriInvokeFn): DesktopAiRefineBridge {
  return {
    async isAvailable(): Promise<boolean> {
      return Boolean(await invoke<boolean>("desktop_ai_refine_available", {}));
    },
    async request(payload: DesktopAiRefineRequestPayload): Promise<DesktopAiRefineResultPayload> {
      let result: DesktopAiRefineResultPayload;
      try {
        result = await invoke<DesktopAiRefineResultPayload>("desktop_ai_refine_request", { payload });
      } catch (err) {
        const code = err && typeof err === "object" && "code" in err ? err.code : undefined;
        const known = ["keychain_unavailable", "missing_api_key", "invalid_endpoint", "invalid_request",
          "transport_error", "upstream_error", "invalid_response", "runtime_error"];
        throw new DesktopAiRefineError(
          typeof code === "string" && known.includes(code) ? code : "desktop_ai_error",
          "Desktop AI request failed.",
        );
      }
      if (!result || !Number.isInteger(result.status) || result.status < 200 || result.status >= 300 ||
          result.status === 204 || typeof result.content !== "string" || !result.content.trim() ||
          typeof result.model !== "string" || !result.model.trim()) {
        throw new DesktopAiRefineError("invalid_response", "Desktop AI returned an invalid response.");
      }
      return { content: result.content, model: result.model, status: result.status };
    },
  };
}

/* -------------------------------------------------------------------------- */
/* C1/T16: task queue bridge + local ffmpeg preview compose & ffprobe probe   */
/* -------------------------------------------------------------------------- */

export interface DesktopTaskSubmitInput {
  readonly compiled: CompileResult;
  readonly projectId: string;
  readonly shotId: string;
  readonly idempotencyKey: string;
  readonly targetModel: string;
  readonly negative?: string | undefined;
  readonly generationRecordId?: string | undefined;
  readonly batchId?: string | undefined;
  readonly budgetAmount?: number | undefined;
  readonly currency?: string | undefined;
  readonly allowPaid?: boolean | undefined;
  readonly allowNetwork?: boolean | undefined;
}

export interface DesktopOfflineReceipt {
  readonly projectId: string;
  readonly shotId: string;
  readonly idempotencyKey: string;
  readonly targetModel: "qwen_image" | "wan";
  readonly prompt: string;
  readonly params: {
    readonly model: "qwen-image-2.0-pro-2026-04-22" | "wan2.7-t2v-2026-06-12";
    readonly copies: 1;
    readonly scope: "offline_text_only";
  };
  readonly budgetAmount: number;
  readonly currency: "CNY";
  readonly allowPaid: false;
  readonly allowNetwork: false;
}

export interface DesktopTaskQueryResult {
  readonly task: TaskRecord;
  readonly acceptedSubmissions: number;
}

export interface DesktopTaskSubmitResult {
  readonly task: TaskRecord;
  readonly acceptedSubmissions: number;
  readonly concurrency: number;
}

export interface DesktopTaskCancelResult {
  readonly status: "cancel_pending" | "canceled" | "not_found";
  readonly remoteTaskId?: string | undefined;
}

export interface DesktopTaskResumeResult {
  readonly resumed: readonly string[];
  readonly chargedDuringResume: number;
}

export interface DesktopFfmpegProbeResult {
  readonly available: boolean;
  readonly durationSec?: number | undefined;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly fps?: number | undefined;
  readonly hasAudio?: boolean | undefined;
  readonly audioChannels?: number | undefined;
  readonly videoCodec?: string | undefined;
  readonly audioCodec?: string | undefined;
  readonly container?: string | undefined;
  readonly error?: string | undefined;
}

export interface DesktopFfmpegComposeInput {
  readonly outputPath: string;
  readonly durationSec: number;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly withAudio?: boolean | undefined;
  readonly color?: string | undefined;
}

export interface DesktopFfmpegComposeResult {
  readonly ok: boolean;
  readonly outputPath?: string | undefined;
  readonly durationSec?: number | undefined;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly fps?: number | undefined;
  readonly hasAudio?: boolean | undefined;
  readonly probe?: DesktopFfmpegProbeResult | undefined;
  readonly degraded?: boolean | undefined;
  readonly retainedAssets?: readonly string[] | undefined;
  readonly message?: string | undefined;
}

export class DesktopTaskQueueError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "DesktopTaskQueueError";
    this.code = code;
  }
}

export interface DesktopTaskQueueBridge {
  submit(input: DesktopTaskSubmitInput | DesktopOfflineReceipt): Promise<DesktopTaskSubmitResult>;
  cancel(taskId: string): Promise<DesktopTaskCancelResult>;
  query(taskId: string): Promise<DesktopTaskQueryResult>;
  lookup(idempotencyKey: string): Promise<DesktopTaskQueryResult | null>;
  advance(taskId: string, progress: number): Promise<DesktopTaskQueryResult>;
  resume(): Promise<DesktopTaskResumeResult>;
  ffmpegProbe(path: string): Promise<DesktopFfmpegProbeResult>;
  composePreview(input: DesktopFfmpegComposeInput): Promise<DesktopFfmpegComposeResult>;
}

function normalizeTaskQueueError(err: unknown): DesktopTaskQueueError {
  if (err instanceof DesktopTaskQueueError) return err;
  if (err !== null && typeof err === "object" && "code" in err && "message" in err) {
    const record = err as { code?: unknown; message?: unknown };
    return new DesktopTaskQueueError(
      typeof record.code === "string" ? record.code : "desktop_task_error",
      typeof record.message === "string" ? record.message : "Desktop task operation failed.",
    );
  }
  return new DesktopTaskQueueError(
    "desktop_task_error",
    err instanceof Error ? err.message : String(err),
  );
}

const RECEIPT_KEY = /^d1:[a-f0-9]{64}$/;
const RECEIPT_DIGEST = /^[a-f0-9]{64}$/;
const SAFE_IDEMPOTENCY_KEY = /^[A-Za-z0-9_.:-]{1,128}$/;
const SAFE_LOCAL_PATH = /^\/(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+$/;

function assertSafeLocalPath(path: string): string {
  // Rust canonicalization can return a verbatim drive path. Never accept UNC or devices.
  const local = path.replace(/^(?:\\\\\?\\)?[a-z]:[\\/]/i, "/");
  const normalized = local === path ? path : local.replaceAll("\\", "/");
  if (!SAFE_LOCAL_PATH.test(normalized) || path.includes("..")) {
    throw new DesktopTaskQueueError("invalid_path", "Local media path must be an absolute normalized path without traversal.");
  }
  return path;
}

/**
 * C1/T16: Tauri-backed task queue bridge. Enforces dispatch guards in TS before IPC:
 * blocked compilations, paid dispatch, empty prompts and malformed idempotency keys are refused.
 * Concurrency <= 2 is enforced on both sides.
 */
export function createTauriTaskQueueBridge(invoke: TauriInvokeFn): DesktopTaskQueueBridge {
  return {
    async submit(input: DesktopTaskSubmitInput | DesktopOfflineReceipt): Promise<DesktopTaskSubmitResult> {
      if (!("compiled" in input)) {
        const model = input.targetModel === "qwen_image" ? "qwen-image-2.0-pro-2026-04-22" : "wan2.7-t2v-2026-06-12";
        if (
          !RECEIPT_KEY.test(input.idempotencyKey) || !RECEIPT_DIGEST.test(input.projectId) ||
          !RECEIPT_DIGEST.test(input.shotId) || input.prompt !== "offline:" + input.idempotencyKey.slice(3) ||
          (input.targetModel !== "wan" && input.targetModel !== "qwen_image") ||
          input.params?.model !== model || input.params.copies !== 1 || input.params.scope !== "offline_text_only" ||
          input.allowPaid !== false || input.allowNetwork !== false || input.currency !== "CNY" ||
          !Number.isFinite(input.budgetAmount) || input.budgetAmount <= 0 ||
          Object.keys(input).length !== 10 || Object.keys(input.params).length !== 3
        ) {
          throw new DesktopTaskQueueError("invalid_receipt", "Invalid offline task receipt.");
        }
        try {
          return await invoke<DesktopTaskSubmitResult>("desktop_task_queue_submit", { payload: input });
        } catch (err) {
          throw normalizeTaskQueueError(err);
        }
      }
      if (input.idempotencyKey.startsWith("d1:") || input.compiled.params.scope === "offline_text_only") {
        throw new DesktopTaskQueueError("invalid_receipt", "D1 requires an offline task receipt.");
      }
      const gate = canDispatchCompiledJob(input.compiled);
      if (!gate.allowed) {
        throw new DesktopTaskQueueError("dispatch_blocked", gate.reason ?? "Compiled job cannot be dispatched.");
      }
      if (input.allowPaid === true || input.allowNetwork === true) {
        throw new DesktopTaskQueueError("paid_dispatch_disabled", "Paid dispatch is disabled in this phase.");
      }
      if (!SAFE_IDEMPOTENCY_KEY.test(input.idempotencyKey)) {
        throw new DesktopTaskQueueError("invalid_idempotency_key", "Idempotency key is missing or malformed.");
      }
      try {
        const result = await invoke<DesktopTaskSubmitResult>("desktop_task_queue_submit", {
          payload: {
            projectId: input.projectId,
            shotId: input.shotId,
            idempotencyKey: input.idempotencyKey,
            targetModel: input.targetModel,
            prompt: input.compiled.prompt,
            negative: input.negative,
            params: input.compiled.params,
            generationRecordId: input.generationRecordId,
            batchId: input.batchId,
            budgetAmount: input.budgetAmount,
            currency: input.currency,
            allowPaid: false,
            allowNetwork: false,
          },
        });
        return result;
      } catch (err) {
        throw normalizeTaskQueueError(err);
      }
    },
    async cancel(taskId: string): Promise<DesktopTaskCancelResult> {
      try {
        return await invoke<DesktopTaskCancelResult>("desktop_task_queue_cancel", { taskId });
      } catch (err) {
        throw normalizeTaskQueueError(err);
      }
    },
    async query(taskId: string): Promise<DesktopTaskQueryResult> {
      try {
        return await invoke("desktop_task_queue_query", { taskId });
      } catch (err) {
        throw normalizeTaskQueueError(err);
      }
    },
    async lookup(idempotencyKey: string): Promise<DesktopTaskQueryResult | null> {
      if (!RECEIPT_KEY.test(idempotencyKey)) {
        throw new DesktopTaskQueueError("invalid_receipt", "Invalid offline task receipt.");
      }
      try {
        return await invoke("desktop_task_queue_lookup", { idempotencyKey });
      } catch (err) {
        throw normalizeTaskQueueError(err);
      }
    },
    async advance(taskId: string, progress: number): Promise<DesktopTaskQueryResult> {
      if (!Number.isFinite(progress) || progress < 0 || progress > 100) {
        throw new DesktopTaskQueueError("invalid_progress", "Progress must be in [0, 100].");
      }
      try {
        return await invoke("desktop_task_queue_advance", { taskId, progress });
      } catch (err) {
        throw normalizeTaskQueueError(err);
      }
    },
    async resume(): Promise<DesktopTaskResumeResult> {
      try {
        return await invoke<DesktopTaskResumeResult>("desktop_task_queue_resume", {});
      } catch (err) {
        throw normalizeTaskQueueError(err);
      }
    },
    async ffmpegProbe(path: string): Promise<DesktopFfmpegProbeResult> {
      const safePath = assertSafeLocalPath(path);
      try {
        return await invoke<DesktopFfmpegProbeResult>("desktop_ffmpeg_probe", { path: safePath });
      } catch (err) {
        throw normalizeTaskQueueError(err);
      }
    },
    async composePreview(input: DesktopFfmpegComposeInput): Promise<DesktopFfmpegComposeResult> {
      const safePath = /^[A-Za-z0-9_-]+[.](mp4|mov|mkv|webm)$/i.test(input.outputPath)
        ? input.outputPath : assertSafeLocalPath(input.outputPath);
      if (!Number.isFinite(input.durationSec) || input.durationSec <= 0 || input.durationSec > 600) {
        throw new DesktopTaskQueueError("invalid_duration", "Preview duration must be within (0, 600] seconds.");
      }
      if (!Number.isInteger(input.width) || input.width < 16 || input.width > 4096 || !Number.isInteger(input.height) || input.height < 16 || input.height > 4096) {
        throw new DesktopTaskQueueError("invalid_dimensions", "Preview dimensions must be integers within [16, 4096].");
      }
      if (!Number.isFinite(input.fps) || input.fps <= 0 || input.fps > 120) {
        throw new DesktopTaskQueueError("invalid_fps", "Preview fps must be within (0, 120].");
      }
      try {
        return await invoke<DesktopFfmpegComposeResult>("desktop_ffmpeg_preview_compose", {
          payload: {
            outputPath: safePath,
            durationSec: input.durationSec,
            width: input.width,
            height: input.height,
            fps: input.fps,
            withAudio: input.withAudio ?? true,
            color: input.color ?? "0x1e293b",
          },
        });
      } catch (err) {
        throw normalizeTaskQueueError(err);
      }
    },
  };
}
