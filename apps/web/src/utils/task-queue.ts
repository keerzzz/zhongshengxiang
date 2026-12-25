import {
  TaskRecordSchema,
  applyTaskTransition,
  sha256Hex,
  validateDispatchBinding,
  type OfflineDeliveryManifest,
  type Project,
  type TaskAttemptKind,
  type TaskDispatchBinding,
  type TaskProbeMetadata,
  type TaskRecord,
  type TaskStatus,
} from "@zsx/spec";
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
  readonly prompt: string;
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
  const remoteTaskId = `mock-remote-${state.acceptedSubmissions}`;
  state.tasks.push({
    remoteTaskId,
    idempotencyKey: binding.idempotencyKey,
    prompt: binding.prompt,
    acceptedAt: now,
    acceptedSubmissionIndex: state.acceptedSubmissions,
    status: "accepted",
    progress: 10,
    charged: true,
    mediaUri: `mock://result/${remoteTaskId}`,
    cancelRequested: false,
  });
  state.peakConcurrency = Math.max(state.peakConcurrency, activeRemoteCount(state));
  return { kind: "accepted", remoteTaskId, progress: 10 };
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
  if (!task || task.status === "canceled") return task;
  task.progress = progress;
  task.status = progress >= 100 ? "result_ready" : "running";
  return task;
}

/** Requests cancellation; with cancelPending config it stays cancel_pending until confirmed. */
export function mockRequestCancel(
  state: MockServiceState,
  remoteTaskId: string,
  config: MockServiceConfig = {},
): { readonly status: "canceled" | "cancel_pending" | "not_found" } {
  const task = state.tasks.find((t) => t.remoteTaskId === remoteTaskId);
  if (!task) return { status: "not_found" };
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
  if (!task || !task.cancelRequested) return false;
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
    sha256Hex(JSON.stringify({ shotId: input.shotId, prompt: input.prompt, params: input.params ?? {}, targetModel: input.targetModel }));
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
  if (task.status !== "submit_unknown" && task.status !== "queued") {
    // Already accepted/known: never resubmit. Only query.
    const queried = queryTask(task, service, config, options);
    return { task: queried.task, outcome: { kind: "deduplicated", ...(queried.task.remoteTaskId !== undefined ? { remoteTaskId: queried.task.remoteTaskId } : {}) } };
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
        acceptedSubmissions: next.billing.acceptedSubmissions + (outcome.kind === "accepted" ? 1 : 0),
        chargedCount: next.billing.chargedCount + (outcome.kind === "accepted" ? 1 : 0),
      },
    };
    next = withAttempt(next, "submit", outcome.kind === "accepted" ? "ok" : "not_found", now, {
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
  let remote = task.remoteTaskId !== undefined ? mockQueryByRemoteId(service, task.remoteTaskId) : undefined;
  if (!remote && task.status === "submit_unknown") {
    remote = mockQueryByIdempotencyKey(service, task.binding.idempotencyKey);
  }
  if (!remote) {
    return { task: withAttempt(task, "query", "not_found", now), found: false };
  }
  let next: TaskRecord = {
    ...task,
    remoteTaskId: remote.remoteTaskId,
    remoteProgress: remote.progress,
    billing: {
      ...task.billing,
      acceptedSubmissions: Math.max(task.billing.acceptedSubmissions, remote.acceptedSubmissionIndex),
      chargedCount: Math.max(task.billing.chargedCount, remote.charged ? 1 : 0),
    },
  };
  if (task.status === "submit_unknown") {
    next = transitionOrThrow(next, "accepted");
  }
  if (next.status === "cancel_pending") {
    if (remote.status === "canceled") {
      next = transitionOrThrow(next, "canceled");
      next = { ...next, cancelConfirmedAt: now };
    } else if (remote.status === "result_ready") {
      next = transitionOrThrow(next, "result_ready");
    }
  } else if (remote.status === "result_ready" && next.status !== "result_ready" && next.status !== "archived" && next.status !== "canceled") {
    next = transitionOrThrow(next, "result_ready");
  } else if (remote.status === "running" && (next.status === "accepted" || next.status === "queued")) {
    next = transitionOrThrow(next, "running");
  } else if (remote.status === "canceled" && next.status !== "canceled") {
    next = transitionOrThrow(next, "canceled");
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
  let next = transitionOrThrow(task, "cancel_pending");
  next = { ...next, cancelRequestedAt: now };
  if (next.remoteTaskId !== undefined) {
    const res = mockRequestCancel(service, next.remoteTaskId, config);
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
  const mediaUri = remote?.mediaUri ?? `mock://result/${task.remoteTaskId ?? task.id}`;
  let next = transitionOrThrow(task, "archived");
  next = {
    ...next,
    result: { mediaUri, mediaKind: "video", source: "mock_service" },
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
    result: { ...(task.result ?? {}), probe, ...(probe.durationSec !== undefined ? { durationSec: probe.durationSec } : {}), ...(probe.width !== undefined ? { width: probe.width } : {}), ...(probe.height !== undefined ? { height: probe.height } : {}), ...(probe.fps !== undefined ? { fps: probe.fps } : {}), ...(probe.hasAudio !== undefined ? { hasAudio: probe.hasAudio } : {}) },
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
    if (task.status === "submit_unknown") {
      const queried = queryTask(task, service, config, options);
      if (queried.found) resumed.push(task.id);
      return withAttempt(queried.task, "resume", queried.found ? "ok" : "not_found", options.now?.() ?? new Date().toISOString());
    }
    if (task.status === "accepted" || task.status === "running" || task.status === "cancel_pending" || task.status === "result_ready" || task.status === "download_failed") {
      const queried = queryTask(task, service, config, options);
      resumed.push(task.id);
      return withAttempt(queried.task, "resume", "ok", options.now?.() ?? new Date().toISOString());
    }
    return task;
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
  const activeCount = tasks.filter((t) => t.status === "accepted" || t.status === "running").length;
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
        prompt: shot.compileResult.prompt,
        ...(shot.compileResult.negative !== undefined ? { negative: shot.compileResult.negative } : {}),
        params: shot.compileResult.params,
        targetModel: shot.targetModel,
        ...(shot.aspectRatio !== undefined ? { aspectRatio: shot.aspectRatio } : {}),
        ...(clip?.durationSec !== undefined ? { durationSec: clip.durationSec } : {}),
        referenceUris: shot.references.map((r) => r.uri),
        requiredMedia: (projectShot?.characterPackIds ?? []).flatMap((id) => project.characters.find((c) => c.id === id)?.refs.map((r) => r.uri) ?? []),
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
              ...(input.note !== undefined ? { note: input.note } : {}),
            },
          },
    ),
  };
}

/** Ensures no raw secrets / signed URLs leak into task logs, persistence or manifests. */
export function sanitizeTaskRecordForLog(task: TaskRecord): TaskRecord {
  const scrub = (text: string | undefined): string | undefined =>
    text === undefined
      ? undefined
      : text.replace(/https?:\/\/[^\s"'<>]+/gi, (url) =>
          /[?&](?:signature|token|expires|x-amz-signature|x-goog-signature|sig)=/i.test(url)
            ? "[stripped:sensitive-url]"
            : url,
        );
  const scrubValue = (value: unknown): unknown => {
    if (typeof value === "string") return scrub(value);
    if (Array.isArray(value)) return value.map(scrubValue);
    if (value !== null && typeof value === "object") {
      return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, scrubValue(v)]));
    }
    return value;
  };
  const cleanAttempts = task.attempts.map((a) => {
    const note = scrub(a.note);
    return {
      ...a,
      ...(note !== undefined ? { note } : { note: undefined }),
    };
  });
  const cleanResult = task.result === undefined
    ? undefined
    : { ...task.result, ...(task.result.mediaUri !== undefined ? { mediaUri: scrub(task.result.mediaUri) ?? task.result.mediaUri } : {}) };
  return TaskRecordSchema.parse({
    ...task,
    binding: {
      ...task.binding,
      params: scrubValue(task.binding.params) as Record<string, unknown>,
      ...(task.binding.negative !== undefined ? { negative: scrub(task.binding.negative) ?? "" } : {}),
    },
    attempts: cleanAttempts.map((a) => {
      if (a.note === undefined) {
        const { note: _n, ...rest } = a;
        return rest;
      }
      return a;
    }),
    ...(cleanResult !== undefined ? { result: cleanResult } : {}),
    ...(task.failureMessage !== undefined ? { failureMessage: scrub(task.failureMessage) } : {}),
  });
}

/** Serializes queue state for restart persistence with signed-URL redaction. */
export function serializeTaskQueue(tasks: readonly TaskRecord[]): string {
  return JSON.stringify(
    { schemaVersion: 1, tasks: tasks.map((t) => sanitizeTaskRecordForLog(TaskRecordSchema.parse(t))) },
    null,
    2,
  );
}

export function parseTaskQueue(raw: string): readonly TaskRecord[] {
  const parsed = JSON.parse(raw) as { tasks?: unknown[] };
  if (!Array.isArray(parsed.tasks)) return [];
  return parsed.tasks.map((t) => TaskRecordSchema.parse(t));
}
