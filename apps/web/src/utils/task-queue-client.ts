import type { TaskRecord, TaskStatus } from "@zsx/spec";
import {
  TASK_CONCURRENCY_LIMIT,
  applyExternalBackfill,
  buildOfflineDeliveryManifest,
  buildTaskDispatchBinding,
  cancelTask,
  createMockServiceState,
  createTaskRecord,
  downloadAndArchiveTask,
  mockAdvanceTask,
  mockConfirmCancel,
  parseTaskQueue,
  queryTask,
  resumeTasksAfterRestart,
  sanitizeTaskRecordForLog,
  serializeTaskQueue,
  submitTask,
  summarizeTaskQueue,
  type MockServiceConfig,
  type MockServiceState,
} from "./task-queue.js";

export interface TaskQueueSnapshot {
  readonly tasks: readonly TaskRecord[];
  readonly service: MockServiceState;
}

export interface TaskQueueClientOptions {
  readonly now?: (() => string) | undefined;
  readonly config?: MockServiceConfig | undefined;
}

/** In-memory mock-service client mirroring the desktop queue bridge contract (no network). */
export function createMockTaskQueueClient(initial?: TaskQueueSnapshot, options: TaskQueueClientOptions = {}) {
  let tasks: TaskRecord[] = initial ? [...initial.tasks] : [];
  const service: MockServiceState = initial?.service ?? createMockServiceState();
  const now = options.now ?? (() => new Date().toISOString());
  const config = options.config ?? {};
  const update = (id: string, next: TaskRecord): void => {
    tasks = tasks.map((t) => (t.id === id ? next : t));
  };
  return {
    getTasks: (): readonly TaskRecord[] => tasks,
    getServiceState: (): MockServiceState => service,
    dispatch(bindingInput: Parameters<typeof buildTaskDispatchBinding>[0]): TaskRecord {
      const binding = buildTaskDispatchBinding(bindingInput);
      const existing = tasks.find((t) => t.binding.idempotencyKey === binding.idempotencyKey);
      if (existing) {
        if (existing.binding.requestFingerprint !== binding.requestFingerprint) throw new Error("idempotency_conflict");
        return existing;
      }
      const task = createTaskRecord(binding, now());
      const submitted = submitTask(task, service, config, { now });
      tasks = [...tasks, submitted.task];
      return submitted.task;
    },
    query(taskId: string): TaskRecord | undefined {
      const task = tasks.find((t) => t.id === taskId);
      if (!task) return undefined;
      const res = queryTask(task, service, config, { now });
      update(taskId, res.task);
      return res.task;
    },
    cancel(taskId: string): TaskRecord | undefined {
      const task = tasks.find((t) => t.id === taskId);
      if (!task) return undefined;
      const next = cancelTask(task, service, config, { now });
      update(taskId, next);
      return next;
    },
    confirmCancel(taskId: string): TaskRecord | undefined {
      const task = tasks.find((t) => t.id === taskId);
      if (!task || !task.remoteTaskId) return task;
      mockConfirmCancel(service, task.remoteTaskId);
      const res = queryTask(task, service, config, { now });
      update(taskId, res.task);
      return res.task;
    },
    advance(taskId: string, progress: number): TaskRecord | undefined {
      const task = tasks.find((t) => t.id === taskId);
      if (!task || !task.remoteTaskId) return task;
      mockAdvanceTask(service, task.remoteTaskId, progress);
      const res = queryTask(task, service, config, { now });
      update(taskId, res.task);
      return res.task;
    },
    download(taskId: string): TaskRecord | undefined {
      const task = tasks.find((t) => t.id === taskId);
      if (!task) return undefined;
      const next = downloadAndArchiveTask(task, service, config, { now });
      update(taskId, next);
      return next;
    },
    resumeAfterRestart(): { readonly resumed: readonly string[]; readonly chargedDuringResume: number } {
      const res = resumeTasksAfterRestart(tasks, service, config, { now });
      tasks = [...res.tasks];
      return { resumed: res.resumed, chargedDuringResume: res.chargedDuringResume };
    },
    snapshot(): TaskQueueSnapshot {
      return { tasks, service };
    },
    serialize(): string {
      return serializeTaskQueue(tasks);
    },
  };
}

export type MockTaskQueueClient = ReturnType<typeof createMockTaskQueueClient>;

/** Loads a persisted queue snapshot (simulating an app restart) into a new client. */
export function restoreMockTaskQueueClient(
  rawQueueJson: string,
  options: TaskQueueClientOptions = {},
): MockTaskQueueClient {
  const tasks = parseTaskQueue(rawQueueJson);
  const client = createMockTaskQueueClient({ tasks, service: createMockServiceState() }, options);
  // Rebuild remote-side records from persisted remote ids so resume can query them.
  const service = client.getServiceState();
  let nextIndex = 0;
  for (const task of tasks) {
    if (task.remoteTaskId !== undefined && !service.tasks.some((r) => r.remoteTaskId === task.remoteTaskId)) {
      nextIndex += 1;
      service.tasks.push({
        remoteTaskId: task.remoteTaskId,
        idempotencyKey: task.binding.idempotencyKey,
        requestFingerprint: task.binding.requestFingerprint,
        acceptedAt: task.createdAt,
        acceptedSubmissionIndex: nextIndex,
        status: task.status === "result_ready" || task.status === "archived" || task.status === "download_failed" ? "result_ready" : task.status === "running" ? "running" : task.status === "cancel_pending" ? "accepted" : task.status === "canceled" ? "canceled" : "accepted",
        progress: task.remoteProgress,
        charged: task.billing.chargedCount > 0,
        mediaUri: task.result?.mediaUri ?? `mock://result/${task.remoteTaskId}`,
        cancelRequested: task.status === "cancel_pending",
      });
    }
  }
  // Service-level acceptedSubmissions is the count of distinct accepted remote tasks, never the sum
  // of global submission indices. Recompute deterministically from the rebuilt remote table.
  service.acceptedSubmissions = service.tasks.length;
  return client;
}

/** Readable localized label for a task status. */
export function taskStatusLabel(status: TaskStatus, locale: "zh-CN" | "en-US"): string {
  const zh: Record<TaskStatus, string> = {
    submit_unknown: "提交未知（待续查）",
    queued: "已排队",
    accepted: "已接单",
    running: "运行中",
    cancel_pending: "取消待确认",
    canceled: "已取消",
    result_ready: "结果可取",
    download_failed: "下载失败",
    archived: "已归档",
    failed: "失败",
    expired: "已过期",
  };
  const en: Record<TaskStatus, string> = {
    submit_unknown: "Submit unknown (resume query)",
    queued: "Queued",
    accepted: "Accepted",
    running: "Running",
    cancel_pending: "Cancel pending",
    canceled: "Canceled",
    result_ready: "Result ready",
    download_failed: "Download failed",
    archived: "Archived",
    failed: "Failed",
    expired: "Expired",
  };
  return locale === "en-US" ? en[status] : zh[status];
}

export {
  TASK_CONCURRENCY_LIMIT,
  applyExternalBackfill,
  buildOfflineDeliveryManifest,
  sanitizeTaskRecordForLog,
  summarizeTaskQueue,
};
