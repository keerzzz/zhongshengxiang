import {
  TaskRecordSchema,
  applyTaskTransition,
  taskCanResumeWithoutResubmit,
  taskIsTerminal,
  taskCanRequestCancel,
  sha256Hex,
  stripSensitiveSignaturesFromText,
  textContainsSensitiveSignature,
  validateDispatchBinding,
  type OfflineDeliveryManifest,
  type Project,
  type TaskAttemptKind,
  type TaskDispatchBinding,
  type TaskProbeMetadata,
  type TaskRecord,
  type TaskStatus,
} from "@zsx/spec";
import { canonicalJson } from "./generation-records.js";
import { compileProjectSequenceWithSpatial } from "./shot-spatial-compile.js";
import type { LexiconRegistry } from "@zsx/lexicon";

export const TASK_CONCURRENCY_LIMIT = 2;

/* -------------------------------------------------------------------------- */
/* Local mock dispatch service (offline, records real acceptance counts)      */
/* -------------------------------------------------------------------------- */

export interface MockServiceConfig {
  /** How many tasks may be accepted concurrently (clamped to <= 2). */
  readonly concurrencyLimit?: number;
  /** Simulate a timeout/network error on submit; the task stays submit_unknown. */
  readonly simulateSubmitTimeout?: boolean;
  /** Lost reply after a successful acceptance. */
  readonly loseSubmitReply?: boolean;
  /** Simulate an unreachable service; submits remain submit_unknown. */
  readonly simulateNetworkDown?: boolean;
  /** When cancel is requested, keep it pending until a subsequent query confirms. */
  readonly simulateCancelPending?: boolean;
  /** Simulate result download failing once. */
  readonly simulateDownloadFailure?: boolean;
}

export interface MockRemoteTask {
  readonly remoteTaskId: string;
  readonly idempotencyKey: string;
  readonly requestFingerprint: string;
  readonly acceptedAt: string;
  readonly acceptedSubmissionIndex: number;
  status: "accepted" | "running" | "result_ready" | "canceled" | "failed";
  progress: number;
  readonly charged: boolean;
  readonly mediaUri: string;
  cancelRequested: boolean;
}

export interface MockServiceState {
  readonly service: string;
  /** Number of actual submit acceptances (a retry that duplicates idempotency key is NOT counted again). */
  acceptedSubmissions: number;
  readonly tasks: MockRemoteTask[];
  /** Maximum simultaneously in-flight accepted/running tasks observed. */
  peakConcurrency: number;
  /** Total number of submit calls received (including deduplicated/unknown). */
  submitAttempts: number;
}

export function createMockServiceState(): MockServiceState {
  return { service: "mock-local", acceptedSubmissions: 0, tasks: [], peakConcurrency: 0, submitAttempts: 0 };
}

function activeRemoteCount(state: MockServiceState): number {
  return state.tasks.filter((t) => t.status === "accepted" || t.status === "running").length;
}

export interface MockSubmitOutcome {
  readonly kind: "accepted" | "deduplicated" | "timeout" | "network_error" | "concurrency_full";
  readonly remoteTaskId?: string;
  readonly progress?: number;
}

/** Simulates a remote submit. Timeouts/network errors leave remote state unknown; callers must not blind-resend. */
export function mockSubmitTask(
  state: MockServiceState,
  binding: TaskDispatchBinding,
  config: MockServiceConfig = {},
  now = new Date().toISOString(),
): MockSubmitOutcome {
  state.submitAttempts += 1;
  if (config.simulateNetworkDown) {
    return { kind: "network_error" };
  }
  const existing = state.tasks.find((t) => t.idempotencyKey === binding.idempotencyKey);
  if (existing) {
    if (existing.requestFingerprint !== binding.requestFingerprint) throw new Error("idempotency_conflict");
    return { kind: "deduplicated", remoteTaskId: existing.remoteTaskId, progress: existing.progress };
  }
  if (config.simulateSubmitTimeout) {
    return { kind: "timeout" };
  }
  const limit = Math.min(TASK_CONCURRENCY_LIMIT, Math.max(1, config.concurrencyLimit ?? TASK_CONCURRENCY_LIMIT));
  if (activeRemoteCount(state) >= limit) {
    return { kind: "concurrency_full" };
  }
  state.acceptedSubmissions += 1;
  // A partial restart can keep mock-remote-2 without mock-remote-1.
  // The number of acceptances is not an ID allocator.
  let number = state.acceptedSubmissions;
  while (mockQueryByRemoteId(state, `mock-remote-${number}`)) number++;
  const remoteTaskId = `mock-remote-${number}`;
  state.tasks.push({
    remoteTaskId,
    idempotencyKey: binding.idempotencyKey,
    requestFingerprint: binding.requestFingerprint,
    acceptedAt: now,
    acceptedSubmissionIndex: state.acceptedSubmissions,
    status: "accepted",
    progress: 10,
    charged: !binding.idempotencyKey.startsWith("d1:"),
    mediaUri: `mock://result/${remoteTaskId}`,
    cancelRequested: false,
  });
  state.peakConcurrency = Math.max(state.peakConcurrency, activeRemoteCount(state));
  return config.loseSubmitReply ? { kind: "timeout" } : { kind: "accepted", remoteTaskId, progress: 10 };
}

/** Queries a task by idempotency key (used to resolve submit_unknown without resubmitting). */
export function mockQueryByIdempotencyKey(
  state: MockServiceState,
  idempotencyKey: string,
): MockRemoteTask | undefined {
  return state.tasks.find((t) => t.idempotencyKey === idempotencyKey);
}

export function mockQueryByRemoteId(state: MockServiceState, remoteTaskId: string): MockRemoteTask | undefined {
  return state.tasks.find((t) => t.remoteTaskId === remoteTaskId);
}

/** Advances a remote task to result_ready (simulates async completion). */
export function mockAdvanceTask(state: MockServiceState, remoteTaskId: string, progress = 100): MockRemoteTask | undefined {
  const task = state.tasks.find((t) => t.remoteTaskId === remoteTaskId);
  if (!task || !["accepted", "running"].includes(task.status) || !Number.isFinite(progress) || progress < task.progress || progress > 100) return task;
  task.progress = progress;
  task.status = progress >= 100 ? "result_ready" : "running";
  return task;
}

/** Requests cancellation; with cancelPending config it stays cancel_pending until confirmed. */
export function mockRequestCancel(
  state: MockServiceState,
  remoteTaskId: string,
  config: MockServiceConfig = {},
): { readonly status: "canceled" | "cancel_pending" | "not_found" | "result_ready" | "failed" } {
  const task = state.tasks.find((t) => t.remoteTaskId === remoteTaskId);
  if (!task) return { status: "not_found" };
  if (task.status === "result_ready" || task.status === "failed" || task.status === "canceled") {
    return { status: task.status };
  }
  task.cancelRequested = true;
  if (config.simulateCancelPending) {
    return { status: "cancel_pending" };
  }
  task.status = "canceled";
  return { status: "canceled" };
}

/** Confirms a previously pending cancel (called when polling observes remote confirmation). */
export function mockConfirmCancel(state: MockServiceState, remoteTaskId: string): boolean {
  const task = state.tasks.find((t) => t.remoteTaskId === remoteTaskId);
  if (!task || !task.cancelRequested || task.status === "result_ready") return false;
  task.status = "canceled";
  return true;
}

/* -------------------------------------------------------------------------- */
/* Task record helpers                                                        */
/* -------------------------------------------------------------------------- */

export function buildTaskDispatchBinding(input: {
  readonly idempotencyKey: string;
  readonly projectId: string;
  readonly shotId: string;
  readonly prompt: string;
  readonly negative?: string;
  readonly params?: Record<string, unknown>;
  readonly targetModel: string;
  readonly requestFingerprint?: string;
  readonly generationRecordId?: string;
  readonly batchId?: string;
  readonly budgetAmount?: number;
  readonly currency?: string;
}): TaskDispatchBinding {
  const fingerprint =
    input.requestFingerprint ??
    sha256Hex(canonicalJson({ ...input, idempotencyKey: undefined }));
  return {
    idempotencyKey: input.idempotencyKey,
    projectId: input.projectId,
    shotId: input.shotId,
    ...(input.generationRecordId !== undefined ? { generationRecordId: input.generationRecordId } : {}),
    ...(input.batchId !== undefined ? { batchId: input.batchId } : {}),
    requestFingerprint: fingerprint,
    prompt: input.prompt,
    ...(input.negative !== undefined ? { negative: input.negative } : {}),
    params: input.params ?? {},
    targetModel: input.targetModel,
    budgetLimit: {
      known: input.budgetAmount !== undefined,
      ...(input.budgetAmount !== undefined ? { maxAmount: input.budgetAmount } : {}),
      ...(input.currency !== undefined ? { currency: input.currency } : {}),
    },
    authorizationScope: {
      projectId: input.projectId,
      shotId: input.shotId,
      allowPaid: false,
      allowNetwork: false,
      operator: "user",
    },
  };
}

export function createTaskRecord(binding: TaskDispatchBinding, now = new Date().toISOString()): TaskRecord {
  const guard = validateDispatchBinding(binding);
  if (!guard.allowed) {
    throw new Error(guard.reason ?? "Dispatch binding rejected.");
  }
  return TaskRecordSchema.parse({
    id: `task-${sha256Hex(binding.idempotencyKey).slice(0, 12)}`,
    projectId: binding.projectId,
    shotId: binding.shotId,
    status: "submit_unknown",
    binding,
    provider: "mock-local",
    attempts: [],
    billing: { acceptedSubmissions: 0, chargedCount: 0 },
    createdAt: now,
    updatedAt: now,
  });
}

function withAttempt(
  task: TaskRecord,
  kind: TaskAttemptKind,
  outcome: TaskRecord["attempts"][number]["outcome"],
  now: string,
  extra: { remoteTaskId?: string; note?: string | undefined } = {},
): TaskRecord {
  return {
    ...task,
    updatedAt: now,
    attempts: [
      ...task.attempts,
      {
        at: now,
        kind,
        outcome,
        ...(extra.remoteTaskId !== undefined ? { remoteTaskId: extra.remoteTaskId } : {}),
        ...(extra.note !== undefined ? { note: extra.note } : {}),
      },
    ],
  };
}

function transitionOrThrow(task: TaskRecord, next: TaskStatus): TaskRecord {
  const res = applyTaskTransition(task, next);
  if (!res.ok) throw new Error(res.error);
  return res.task;
}

/**
 * C1/T16: core queue state machine. A task starts in submit_unknown; it is NEVER blindly
 * resubmitted. Instead it resolves the remote task id by querying the service, and after
 * a restart it resumes from the saved remote id/progress without double charging.
 */
export interface TaskQueueOptions {
  readonly now?: () => string;
  readonly concurrencyLimit?: number;
}

/** Dispatches a task: on timeout/network error it stays submit_unknown (no blind resend). */
export function submitTask(
  task: TaskRecord,
  service: MockServiceState,
  config: MockServiceConfig = {},
  options: TaskQueueOptions = {},
): { readonly task: TaskRecord; readonly outcome: MockSubmitOutcome } {
  const now = options.now?.() ?? new Date().toISOString();
  const guard = validateDispatchBinding(task.binding);
  if (!guard.allowed) {
    return { task: withAttempt(task, "submit", "error", now, { note: guard.reason }), outcome: { kind: "network_error" } };
  }
  if (task.attempts.some((a) => a.kind === "submit") || (task.status !== "submit_unknown" && task.status !== "queued")) {
    // A D1 capacity rejection is definitive. Reconfirming it still requires
    // a successful lookup with no matching remote acceptance.
    const queried = queryTask(task, service, config, options);
    if (task.status !== "submit_unknown" || !task.binding.idempotencyKey.startsWith("d1:") ||
        task.remoteTaskId || task.billing.acceptedSubmissions !== 0 || config.simulateNetworkDown ||
        task.attempts.filter((a) => a.kind === "submit").at(-1)?.note !== "concurrency_full" ||
        mockQueryByIdempotencyKey(service, task.binding.idempotencyKey)) {
      return { task: queried.task, outcome: { kind: "deduplicated", ...(queried.task.remoteTaskId !== undefined ? { remoteTaskId: queried.task.remoteTaskId } : {}) } };
    }
    task = queried.task;
  }
  const outcome = mockSubmitTask(service, task.binding, config, now);
  if (outcome.kind === "accepted" || outcome.kind === "deduplicated") {
    let next = transitionOrThrow(task, "accepted");
    next = {
      ...next,
      ...(outcome.remoteTaskId !== undefined ? { remoteTaskId: outcome.remoteTaskId } : {}),
      remoteProgress: outcome.progress ?? 10,
      billing: {
        ...next.billing,
        acceptedSubmissions: 1,
        chargedCount: mockQueryByIdempotencyKey(service, task.binding.idempotencyKey)?.charged ? 1 : 0,
      },
    };
    next = withAttempt(next, "submit", "ok", now, {
      ...(outcome.remoteTaskId !== undefined ? { remoteTaskId: outcome.remoteTaskId } : {}),
      note: outcome.kind === "accepted" ? "accepted" : "resolved existing remote task by idempotency key",
    });
    return { task: next, outcome };
  }
  // Timeout, network error or concurrency full: state remains submit_unknown (unknown remote outcome).
  const next = withAttempt(task, "submit", outcome.kind === "concurrency_full" ? "pending" : outcome.kind, now, {
    note: outcome.kind,
  });
  return { task: next, outcome };
}

/** Queries remote progress and advances the local state without charging again. */
export function queryTask(
  task: TaskRecord,
  service: MockServiceState,
  config: MockServiceConfig = {},
  options: TaskQueueOptions = {},
): { readonly task: TaskRecord; readonly found: boolean } {
  const now = options.now?.() ?? new Date().toISOString();
  if (taskIsTerminal(task.status)) return { task, found: false };
  if (config.simulateNetworkDown) return { task: withAttempt(task, "query", "network_error", now), found: false };
  let remote = task.remoteTaskId !== undefined ? mockQueryByRemoteId(service, task.remoteTaskId) : undefined;
  if (!remote && (task.status === "submit_unknown" || task.status === "cancel_pending")) {
    remote = mockQueryByIdempotencyKey(service, task.binding.idempotencyKey);
  }
  if (!remote || remote.idempotencyKey !== task.binding.idempotencyKey || remote.requestFingerprint !== task.binding.requestFingerprint) {
    return { task: withAttempt(task, "query", "not_found", now), found: false };
  }
  let next: TaskRecord = {
    ...task,
    remoteTaskId: remote.remoteTaskId,
    remoteProgress: remote.progress,
    billing: {
      ...task.billing,
      // Per-task acceptance count: a task was accepted at most once by the remote service.
      // NEVER copy remote.acceptedSubmissionIndex (a service-wide global counter) into per-task billing.
      acceptedSubmissions: 1,
      chargedCount: remote.charged ? 1 : 0,
    },
  };
  // The service reports generation progress. A ready result must not roll back a
  // local download failure or an archive when the client reconnects.
  const transition = applyTaskTransition(next, remote.status);
  if (transition.ok) {
    next = transition.task;
    if (task.status === "cancel_pending" && next.status === "canceled") {
      next = { ...next, cancelConfirmedAt: now };
    }
  }
  next = withAttempt(next, "query", "ok", now, { remoteTaskId: remote.remoteTaskId });
  return { task: next, found: true };
}

/** Requests cancel: shows cancel_pending until remote confirms. */
export function cancelTask(
  task: TaskRecord,
  service: MockServiceState,
  config: MockServiceConfig = {},
  options: TaskQueueOptions = {},
): TaskRecord {
  const now = options.now?.() ?? new Date().toISOString();
  if (!taskCanRequestCancel(task.status)) {
    throw new Error(`Illegal task transition: ${task.status} -> cancel_pending`);
  }
  let next = transitionOrThrow(task, "cancel_pending");
  next = { ...next, cancelRequestedAt: now };
  if (next.remoteTaskId !== undefined) {
    const res = mockRequestCancel(service, next.remoteTaskId, config);
    if (res.status === "result_ready" || res.status === "failed") {
      return queryTask(next, service, config, options).task;
    }
    if (res.status === "canceled") {
      next = transitionOrThrow(next, "canceled");
      next = { ...next, cancelConfirmedAt: now };
    }
  }
  const extra: { remoteTaskId?: string } = {};
  if (next.remoteTaskId !== undefined) extra.remoteTaskId = next.remoteTaskId;
  next = withAttempt(next, "cancel", next.status === "canceled" ? "ok" : "pending", now, extra);
  return next;
}

/** Downloads and archives a result; simulates download failure once when configured. */
export function downloadAndArchiveTask(
  task: TaskRecord,
  service: MockServiceState,
  config: MockServiceConfig = {},
  options: TaskQueueOptions = {},
): TaskRecord {
  const now = options.now?.() ?? new Date().toISOString();
  if (task.status !== "result_ready" && task.status !== "download_failed") {
    return task;
  }
  if (config.simulateDownloadFailure && task.status === "result_ready") {
    const failed = transitionOrThrow(task, "download_failed");
    return withAttempt(failed, "download", "error", now, { note: "simulated download failure" });
  }
  const remote = task.remoteTaskId !== undefined ? mockQueryByRemoteId(service, task.remoteTaskId) : undefined;
  if (!remote || remote.status !== "result_ready" || remote.idempotencyKey !== task.binding.idempotencyKey ||
      remote.requestFingerprint !== task.binding.requestFingerprint || config.simulateNetworkDown) {
    return withAttempt(transitionOrThrow(task, "download_failed"), "download", "error", now);
  }
  const mediaUri = remote.mediaUri;
  let next = transitionOrThrow(task, "archived");
  next = {
    ...next,
    result: { mediaUri, mediaKind: task.binding.inputMode === "t2i" ? "image" : "video", source: "mock_service" },
  };
  const dlExtra: { remoteTaskId?: string } = {};
  if (next.remoteTaskId !== undefined) dlExtra.remoteTaskId = next.remoteTaskId;
  next = withAttempt(next, "download", "ok", now, dlExtra);
  next = withAttempt(next, "archive", "ok", now);
  return next;
}

/** Attaches ffprobe metadata to an archived/result-ready task. */
export function attachProbeMetadata(task: TaskRecord, probe: TaskProbeMetadata, now = new Date().toISOString()): TaskRecord {
  return {
    ...task,
    updatedAt: now,
    result: { ...task.result, probe, ...(probe.durationSec !== undefined ? { durationSec: probe.durationSec } : {}), ...(probe.width !== undefined ? { width: probe.width } : {}), ...(probe.height !== undefined ? { height: probe.height } : {}), ...(probe.fps !== undefined ? { fps: probe.fps } : {}), ...(probe.hasAudio !== undefined ? { hasAudio: probe.hasAudio } : {}) },
  };
}

/**
 * Resumes after restart from saved records. For every non-terminal task:
 *  - submit_unknown -> query by idempotency key; never resubmit.
 *  - accepted/running -> query saved remote id; never charge again.
 *  - cancel_pending -> query cancel confirmation.
 */
export function resumeTasksAfterRestart(
  tasks: readonly TaskRecord[],
  service: MockServiceState,
  config: MockServiceConfig = {},
  options: TaskQueueOptions = {},
): { readonly tasks: readonly TaskRecord[]; readonly resumed: readonly string[]; readonly chargedDuringResume: number } {
  const resumed: string[] = [];
  // Ground-truth charge count is remote acceptances on the service; local reconciliation
  // of already-accepted tasks updates billing metadata without charging again.
  const chargedBefore = service.acceptedSubmissions;
  const next = tasks.map((task) => {
    if (!taskCanResumeWithoutResubmit(task.status)) return task;
    const queried = queryTask(task, service, config, options);
    if (queried.found) resumed.push(task.id);
    const outcome = queried.task.attempts.at(-1)?.outcome ?? "unknown";
    return withAttempt(queried.task, "resume", outcome, options.now?.() ?? new Date().toISOString());
  });
  const chargedAfter = service.acceptedSubmissions;
  return { tasks: next, resumed, chargedDuringResume: chargedAfter - chargedBefore };
}

export interface TaskQueueView {
  readonly pending: readonly TaskRecord[];
  readonly active: readonly TaskRecord[];
  readonly done: readonly TaskRecord[];
  readonly failed: readonly TaskRecord[];
  readonly activeCount: number;
  readonly withinConcurrencyLimit: boolean;
}

/** Summarizes queue for UI and concurrency assertion. */
export function summarizeTaskQueue(tasks: readonly TaskRecord[]): TaskQueueView {
  const active = tasks.filter((t) => t.status === "accepted" || t.status === "running" || t.status === "cancel_pending");
  const pending = tasks.filter((t) => t.status === "submit_unknown" || t.status === "queued");
  const done = tasks.filter((t) => t.status === "result_ready" || t.status === "download_failed" || t.status === "archived");
  const failed = tasks.filter((t) => t.status === "failed" || t.status === "canceled" || t.status === "expired");
  return {
    pending,
    active,
    done,
    failed,
    activeCount: active.length,
    withinConcurrencyLimit: active.length <= TASK_CONCURRENCY_LIMIT,
  };
}

/** Checks queue concurrency limit (<= 2). */
export function enforceConcurrencyLimit(tasks: readonly TaskRecord[]): { readonly ok: boolean; readonly activeCount: number } {
  const activeCount = summarizeTaskQueue(tasks).activeCount;
  return { ok: activeCount <= TASK_CONCURRENCY_LIMIT, activeCount };
}

/* -------------------------------------------------------------------------- */
/* Web offline delivery manifest + manual external backfill                   */
/* -------------------------------------------------------------------------- */

export function buildOfflineDeliveryManifest(
  project: Project,
  registry: LexiconRegistry,
  generatedAt = new Date().toISOString(),
  remoteConfigured = false,
): OfflineDeliveryManifest {
  const sequence = compileProjectSequenceWithSpatial(project, registry, { language: "zh" });
  return {
    schemaVersion: "1.0.0",
    projectId: project.id,
    projectName: typeof project.name === "string" ? project.name : project.name.zh,
    generatedAt,
    remoteConfigured,
    note: remoteConfigured
      ? "Remote service configured; offline manifest retained as fallback."
      : "No remote service configured: offline delivery manifest retained for manual external backfill.",
    items: sequence.shots.map((shot) => {
      const projectShot = project.shots.find((s) => s.id === shot.shotId);
      const clip = project.timeline.clips.find((c) => c.shotId === shot.shotId);
      return {
        shotId: shot.shotId,
        shotName: shot.name,
        prompt: shot.compileResult.blocked.length ? "" : stripSensitiveSignaturesFromText(shot.compileResult.prompt),
        ...(shot.compileResult.negative !== undefined ? { negative: stripSensitiveSignaturesFromText(shot.compileResult.negative) } : {}),
        params: shot.compileResult.params,
        targetModel: shot.targetModel,
        ...(shot.aspectRatio !== undefined ? { aspectRatio: shot.aspectRatio } : {}),
        ...(clip?.durationSec !== undefined ? { durationSec: clip.durationSec } : {}),
        referenceUris: shot.references.map((r) => r.uri).filter((uri) => !textContainsSensitiveSignature(uri)),
        requiredMedia: (projectShot?.characterPackIds ?? []).flatMap((id) => project.characters.find((c) => c.id === id)?.refs.map((r) => r.uri) ?? []).filter((uri) => !textContainsSensitiveSignature(uri)),
      };
    }),
  };
}

export interface ExternalBackfillInput {
  readonly shotId: string;
  readonly mediaUri: string;
  readonly note?: string;
  readonly recordId?: string;
  readonly batchId?: string;
}

/** Manual external result backfill: records the result onto the offline manifest without a remote call. */
export function applyExternalBackfill(
  manifest: OfflineDeliveryManifest,
  input: ExternalBackfillInput,
): OfflineDeliveryManifest {
  if (textContainsSensitiveSignature(input.mediaUri)) return manifest;
  return {
    ...manifest,
    items: manifest.items.map((item) =>
      item.shotId !== input.shotId
        ? item
        : {
            ...item,
            externalBackfillEntry: {
              ...(input.recordId !== undefined ? { recordId: input.recordId } : {}),
              ...(input.batchId !== undefined ? { batchId: input.batchId } : {}),
              mediaUri: input.mediaUri,
              ...(input.note !== undefined ? { note: stripSensitiveSignaturesFromText(input.note) } : {}),
            },
          },
    ),
  };
}

/** Ensures no raw secrets / signed URLs leak into task logs, persistence or manifests. */
export function sanitizeTaskRecordForLog(task: TaskRecord): TaskRecord {
  // Restarts query by ID and request fingerprint. They never need original user
  // text, arbitrary adapter parameters, output paths, or free-form service errors.
  const clean = TaskRecordSchema.parse(task);
  clean.binding.prompt = "[stripped:prompt]";
  delete clean.binding.negative;
  clean.binding.params = {};
  delete clean.binding.authorizationScope.note;
  delete clean.binding.budgetLimit.note;
  delete clean.failureMessage;
  for (const attempt of clean.attempts) delete attempt.note;
  if (clean.result) {
    delete clean.result.outputPath;
    if (clean.result.probe) delete clean.result.probe.error;
    const uri = clean.result.mediaUri;
    if (uri && !/^mock:\/\/result\/mock-remote-\d+$/.test(uri)) clean.result.mediaUri = "[stripped:sensitive-url]";
  }
  return clean;
}

/** Serializes queue state for restart persistence with signed-URL redaction. */
export function serializeTaskQueue(tasks: readonly TaskRecord[]): string {
  return JSON.stringify(
    { schemaVersion: 1, tasks: tasks.map(sanitizeTaskRecordForLog) },
    null,
    2,
  );
}

export function parseTaskQueue(raw: string): readonly TaskRecord[] {
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || !("tasks" in parsed) || !Array.isArray(parsed.tasks)) return [];
  const tasks = TaskRecordSchema.array().parse(parsed.tasks);
  for (const task of tasks) {
    // Older clients saved the service-wide acceptance index, including on
    // terminal tasks which will never be queried again.
    task.billing.acceptedSubmissions = Number(Boolean(task.remoteTaskId) || task.billing.acceptedSubmissions > 0);
  }
  return tasks;
}
