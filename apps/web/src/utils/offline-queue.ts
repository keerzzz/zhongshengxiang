import {
  TaskRecordSchema, applyTaskTransition, sha256Hex, taskIsTerminal, validateDispatchBinding, type TaskRecord,
} from "@zsx/spec";
import { canonicalJson } from "./generation-records.js";
import { offlineReceipt, type OfflinePlan } from "./offline-dispatch.js";
import type { DesktopTaskQueueAdapter } from "./platform-bridge.js";
import {
  buildTaskDispatchBinding, cancelTask, createMockServiceState, createTaskRecord, downloadAndArchiveTask,
  mockAdvanceTask, mockConfirmCancel, mockQueryByIdempotencyKey, queryTask, submitTask,
  type MockServiceConfig, type MockServiceState,
} from "./task-queue.js";

export type RehearsalAction = "query" | "start" | "finish" | "cancel" | "confirmCancel" | "download";
type Operation = { action: "submit"; plan: OfflinePlan; confirmedDigest: string | undefined }
  | { action: RehearsalAction; key: string };
interface Runtime {
  store: Pick<Storage, "getItem" | "setItem">;
  native: DesktopTaskQueueAdapter | null;
  now?: () => string;
  config?: MockServiceConfig;
}

// localStorage may contain a partial or invalid snapshot after a restart.
function isStoredService(value: unknown): value is MockServiceState {
  const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
  const count = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
  return record(value) && value.service === "mock-local" && count(value.acceptedSubmissions) &&
    count(value.peakConcurrency) && count(value.submitAttempts) && Array.isArray(value.tasks) &&
    value.tasks.every((t: unknown) => record(t) && typeof t.remoteTaskId === "string" &&
      typeof t.idempotencyKey === "string" && typeof t.requestFingerprint === "string" && typeof t.mediaUri === "string" &&
      typeof t.acceptedAt === "string" && count(t.acceptedSubmissionIndex) && typeof t.cancelRequested === "boolean" &&
      typeof t.charged === "boolean" && typeof t.progress === "number" && t.progress >= 0 && t.progress <= 100 &&
      typeof t.status === "string" && ["accepted", "running", "result_ready", "canceled", "failed"].includes(t.status));
}

// One local account per runtime, shared across views. The service side is saved
// separately from the client receipt so a lost acknowledgment can be queried.
function load(runtime: Runtime) {
  const name = runtime.native ? "zsx.offline.native.v1" : "zsx.offline.web.v1";
  const raw = runtime.store.getItem(name);
  const data: unknown = raw === null ? { tasks: [], service: createMockServiceState() } : JSON.parse(raw);
  if (!data || typeof data !== "object" || !("tasks" in data) || !("service" in data)) throw new Error("invalid_queue");
  const tasks = TaskRecordSchema.array().parse(data.tasks);
  const service = data.service;
  if (!isStoredService(service)) throw new Error("invalid_queue");
  for (const task of tasks) {
    const b = task.binding;
    if (b.idempotencyKey !== "d1:" + b.requestFingerprint || !/^[a-f0-9]{64}$/.test(b.requestFingerprint) ||
        b.prompt !== "offline:" + b.requestFingerprint || !validateDispatchBinding(b).allowed ||
        b.authorizationScope.shotId !== task.shotId || b.authorizationScope.operator !== "user" ||
        b.params.scope !== "offline_text_only" || b.params.copies !== 1 || b.params.model !== b.modelVersion ||
        !b.budgetLimit.known || !b.budgetLimit.maxAmount || b.budgetLimit.currency !== "CNY" ||
        (["result_ready", "download_failed"].includes(task.status) && !task.expiresAt) ||
        (task.expiresAt !== undefined && !Number.isFinite(Date.parse(task.expiresAt))) ||
        b.projectId !== task.projectId || b.shotId !== task.shotId || task.billing.chargedCount !== 0 ||
        task.billing.acceptedSubmissions > 1 || (task.remoteTaskId && !/^mock-remote-\d+$/.test(task.remoteTaskId)) ||
        (task.result && task.result.mediaUri !== "mock://result/" + task.remoteTaskId)) throw new Error("invalid_receipt");
  }
  for (const remote of service.tasks) {
    if (remote.charged !== false || !/^mock-remote-\d+$/.test(remote.remoteTaskId) ||
        remote.mediaUri !== "mock://result/" + remote.remoteTaskId ||
        !tasks.some((t) => t.binding.idempotencyKey === remote.idempotencyKey && t.binding.requestFingerprint === remote.requestFingerprint)) {
      throw new Error("invalid_result");
    }
  }
  const save = (task: TaskRecord) => {
    const index = tasks.findIndex((t) => t.binding.idempotencyKey === task.binding.idempotencyKey);
    if (index === -1) tasks.push(task);
    else tasks[index] = task;
    runtime.store.setItem(name, JSON.stringify({ tasks, service }));
    return task;
  };
  return { tasks, service, save };
}

export function offlineHistory(runtime: Runtime, projectId: string, shotId: string) {
  const project = sha256Hex(projectId);
  const shot = sha256Hex(shotId);
  return load(runtime).tasks.filter((t) => t.projectId === project && t.shotId === shot);
}

export async function runOfflineOperation(runtime: Runtime, op: Operation): Promise<TaskRecord> {
  // Serialize the read/modify/write across same-origin tabs and concurrent IPC replies.
  if (typeof navigator !== "undefined" && navigator.locks) {
    return await navigator.locks.request("zsx.offline.queue", () => operate(runtime, op));
  }
  return operate(runtime, op);
}

async function operate(runtime: Runtime, op: Operation): Promise<TaskRecord> {
  const now = runtime.now?.() ?? new Date().toISOString();
  const options = { now: () => now };
  const { native, config = {} } = runtime;
  const queue = load(runtime);
  let { service, save } = queue;
  const receipt = op.action === "submit" ? offlineReceipt(op.plan, op.confirmedDigest) : undefined;
  const key = op.action === "submit" ? op.plan.binding.idempotencyKey : op.key;
  const existing = queue.tasks.find((t) => t.binding.idempotencyKey === key);
  if (existing && taskIsTerminal(existing.status)) return existing;
  if (!existing && (!receipt || op.action !== "submit")) throw new Error("missing_receipt");
  let task: TaskRecord;
  const action = existing && op.action === "submit" ? "query" : op.action;
  if (existing) {
    task = existing;
  } else if (receipt && op.action === "submit") {
    const { payload, digest } = receipt;
    const binding = buildTaskDispatchBinding({ ...payload, requestFingerprint: digest });
    const initial = createTaskRecord({
      ...binding, routedModel: payload.targetModel, modelVersion: payload.params.model, inputMode: op.plan.request.mode,
      ...(op.plan.binding.durationSec !== undefined ? { durationSec: op.plan.binding.durationSec } : {}),
    }, now);
    // Persist before IPC. A restarted caller may only reconcile this key.
    task = save({ ...initial, billing: {
      ...initial.billing,
      estimatedCost: { known: true, amount: op.plan.quoteFen / 100, currency: "CNY" },
      paidCost: { known: true, amount: 0, currency: "CNY" },
    } });
  } else throw new Error("missing_receipt");

  const fault = (code: string): TaskRecord => save({
    ...task, updatedAt: now, failureCode: code,
    attempts: [...task.attempts, { at: now, kind: action === "submit" ? "submit" : action === "download" ? "download" : action === "cancel" ? "cancel" : "query", outcome: "error", note: code }],
  });
  if (task.expiresAt && Date.parse(now) >= Date.parse(task.expiresAt)) {
    const expired = applyTaskTransition(task, "expired");
    if (expired.ok) return save({ ...expired.task, updatedAt: now, failureCode: "expired" });
  }
  if (action === "download") {
    const downloaded = downloadAndArchiveTask(task, service, config, options);
    if (downloaded.status === "archived") delete downloaded.failureCode;
    return save(downloaded.status === "download_failed" ? { ...downloaded, failureCode: "download_failed" } : downloaded);
  }
  if (action === "cancel" && (task.status !== "accepted" || task.binding.inputMode !== "t2v")) return task;
  if (action === "confirmCancel" && task.status !== "cancel_pending") return task;
  if ((action === "finish" || action === "start") && !["accepted", "running"].includes(task.status)) return task;
  if (config.simulateNetworkDown && action !== "submit") return fault("network_error");

  if (native) {
    // A suspended IPC call can outlive a newer operation without Web Locks.
    // Keep other tasks from the latest snapshot and discard replies to a changed receipt.
    const superseded = () => {
      const latest = load(runtime);
      const current = latest.tasks.find((t) => t.binding.idempotencyKey === key);
      if (!current) throw new Error("missing_receipt");
      const changed = canonicalJson(current) !== canonicalJson(task);
      task = current;
      ({ service, save } = latest);
      return changed;
    };
    // IPC is the sole authority on desktop. A bridge fault never falls through to a second service.
    try {
      if (action === "cancel") {
        const pending = await native.cancel(task.id);
        if (superseded()) return task;
        if (pending.status !== "cancel_pending" || pending.remoteTaskId !== task.remoteTaskId) return fault("unconfirmed");
        task = save({ ...task, status: "cancel_pending", cancelRequestedAt: now, updatedAt: now });
      }
      const response = action === "submit" && receipt ? await native.submit(receipt.payload)
        : action === "finish" || action === "start" || action === "confirmCancel"
          ? await native.advance(task.id, action === "finish" ? 100 : action === "start" ? 50 : 0)
          : task.status === "submit_unknown" ? await native.lookup(key) : await native.query(task.id);
      if (superseded()) return task;
      const remote = response?.task;
      if (!remote || remote.binding.idempotencyKey !== key || remote.projectId !== task.projectId ||
          remote.shotId !== task.shotId || remote.id !== "task-" + task.binding.requestFingerprint ||
          remote.binding.requestFingerprint !== task.binding.requestFingerprint || remote.binding.targetModel !== task.binding.targetModel ||
          remote.binding.prompt !== task.binding.prompt || canonicalJson(remote.binding.params) !== canonicalJson(task.binding.params) ||
          canonicalJson(remote.binding.budgetLimit) !== canonicalJson(task.binding.budgetLimit) ||
          canonicalJson(remote.binding.authorizationScope) !== canonicalJson(task.binding.authorizationScope) ||
          remote.billing.chargedCount !== 0 ||
          (task.remoteTaskId && remote.remoteTaskId !== task.remoteTaskId)) return fault("unconfirmed");
      const id = remote.remoteTaskId;
      if (!id) return fault(remote.status === "submit_unknown" && !remote.billing.acceptedSubmissions ? "concurrency_full" : "unconfirmed");
      if (!/^mock-remote-\d+$/.test(id) || remote.billing.acceptedSubmissions !== 1) return fault("invalid_receipt");
      if (remote.status === "result_ready" && (remote.result?.source !== "mock_service" ||
          remote.result.mediaUri !== "mock://result/" + id || remote.result.mediaKind !== (task.binding.inputMode === "t2i" ? "image" : "video"))) {
        return fault("invalid_result");
      }
      const transition = applyTaskTransition(task, remote.status);
      if (transition.ok && remote.remoteProgress >= task.remoteProgress) {
        task = { ...transition.task, id: remote.id, remoteTaskId: id, updatedAt: now, remoteProgress: remote.remoteProgress,
          ...(remote.status === "canceled" ? { cancelConfirmedAt: now } : {}),
          billing: { ...task.billing, acceptedSubmissions: 1 },
          attempts: [...task.attempts, { at: now, kind: action === "submit" ? "submit" : action === "cancel" ? "cancel" : "query", outcome: "ok" }],
        };
      }
      if (remote.status === "result_ready" && !mockQueryByIdempotencyKey(service, key)) {
        service.tasks.push({ idempotencyKey: key, remoteTaskId: id, requestFingerprint: task.binding.requestFingerprint,
          status: "result_ready", charged: false, cancelRequested: false, progress: 100, acceptedAt: task.createdAt,
          acceptedSubmissionIndex: ++service.acceptedSubmissions, mediaUri: "mock://result/" + id });
      }
    } catch {
      if (superseded()) return task;
      return fault("ipc_unknown");
    }
  } else if (action === "submit") {
    const res = submitTask(task, service, config, options);
    task = res.task;
    if (task.status === "submit_unknown") return save({ ...task, failureCode: res.outcome.kind });
  } else if (action === "cancel") {
    task = cancelTask(task, service, { simulateCancelPending: true }, options);
  } else {
    if (task.remoteTaskId) {
      if (action === "start" || action === "finish") mockAdvanceTask(service, task.remoteTaskId, action === "finish" ? 100 : 50);
      if (action === "confirmCancel") mockConfirmCancel(service, task.remoteTaskId);
    }
    const queried = queryTask(task, service, config, options);
    if (!queried.found) return save({ ...queried.task, failureCode: task.failureCode ?? "unconfirmed" });
    task = queried.task;
  }
  if (task.status !== "download_failed") delete task.failureCode;
  // Simulated window starts once, never extended by duplicate completion notifications.
  if (task.status === "result_ready" && !task.expiresAt) {
    task = { ...task, expiresAt: new Date(Date.parse(now) + 86_400_000).toISOString() };
  }
  return save(task);
}
