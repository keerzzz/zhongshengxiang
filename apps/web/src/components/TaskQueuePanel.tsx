import { sha256Hex, taskCanRequestCancel, textContainsSensitiveSignature, type TaskRecord } from "@zsx/spec";
import { Badge, Button } from "@zsx/ui";
import { AlertTriangle, Ban, CheckCircle2, Download, Play, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Locale } from "../i18n.js";
import {
  TASK_CONCURRENCY_LIMIT,
  applyExternalBackfill,
  buildOfflineDeliveryManifest,
  createMockTaskQueueClient,
  restoreMockTaskQueueClient,
  sanitizeTaskRecordForLog,
  taskStatusLabel,
  type MockTaskQueueClient,
} from "../utils/task-queue-client.js";
import { canonicalJson } from "../utils/generation-records.js";
import type { MockServiceConfig } from "../utils/task-queue.js";
import type { LexiconRegistry } from "@zsx/lexicon";
import type { Project } from "@zsx/spec";

export interface TaskQueuePanelProps {
  readonly locale: Locale;
  readonly project: Project;
  readonly registry: LexiconRegistry;
  readonly client?: MockTaskQueueClient | undefined;
  readonly remoteConfigured?: boolean | undefined;
}

const SERVICE_CONFIG: MockServiceConfig = {};

/** C1/T16 shared task status panel: dispatch to local mock service, cancel (with cancel_pending),
 * failure recovery, restart resume, result download and manual external backfill. */
export function TaskQueuePanel({
  locale,
  project,
  registry,
  client: providedClient,
  remoteConfigured = false,
}: TaskQueuePanelProps) {
  const isEn = locale === "en-US";
  const [client, setClient] = useState<MockTaskQueueClient>(() => providedClient ?? createMockTaskQueueClient(undefined, { config: SERVICE_CONFIG }));
  const prevProjectIdRef = useRef<string>(project.id);
  const [version, setVersion] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [backfillShotId, setBackfillShotId] = useState(project.shots[0]?.id ?? "");
  const [backfillUri, setBackfillUri] = useState("");
  const [restartJson, setRestartJson] = useState("");
  // Backfill overrides are scoped per project id so switching projects never leaks previous backfills.
  const [backfillOverrides, setBackfillOverrides] = useState<Record<string, Record<string, string>>>({});
  const bump = () => setVersion((v) => v + 1);
  const tasks = client.getTasks().filter((task) => task.projectId === project.id);
  const summary = useMemo(() => summarizeTasks(tasks), [tasks, version]);
  const offlineManifest = useMemo(
    () => buildOfflineDeliveryManifest(project, registry, "2026-12-25T00:00:00.000Z", remoteConfigured),
    [project, registry, remoteConfigured],
  );
  const projectOverrides = backfillOverrides[project.id] ?? {};
  const manifest = useMemo(() => {
    let m = offlineManifest;
    for (const [shotId, uri] of Object.entries(projectOverrides)) {
      if (offlineManifest.items.some((item) => item.shotId === shotId)) {
        m = applyExternalBackfill(m, { shotId, mediaUri: uri, note: "manual external backfill" });
      }
    }
    return m;
  }, [offlineManifest, projectOverrides]);

  // Sync when switching projects (or if the selected shot disappears from the current project).
  useEffect(() => {
    const projectChanged = prevProjectIdRef.current !== project.id;
    prevProjectIdRef.current = project.id;
    if (projectChanged || !project.shots.some((s) => s.id === backfillShotId)) {
      setBackfillShotId(project.shots[0]?.id ?? "");
      setBackfillUri("");
      if (projectChanged) {
        setNotice(null);
        setRestartJson("");
      }
    }
  }, [project.id, project.shots, backfillShotId]);

  const handleDispatch = () => {
    const shot = project.shots.find((s) => s.id === backfillShotId) ?? project.shots[0];
    if (!shot) {
      setNotice(isEn ? "No shot available." : "没有可用镜头。");
      return;
    }
    const item = offlineManifest.items.find((i: { readonly shotId: string }) => i.shotId === shot.id);
    if (!item?.prompt.trim()) {
      setNotice(isEn ? "Resolve the compilation issues before dispatch." : "请先处理编译问题再派发。");
      return;
    }
    const task = client.dispatch({
      idempotencyKey: "mock:" + sha256Hex(canonicalJson([project.id, shot.id, item.prompt, item.negative, item.params, item.targetModel])),
      projectId: project.id,
      shotId: shot.id,
      prompt: item.prompt,
      ...(item.negative !== undefined ? { negative: item.negative } : {}),
      params: item.params,
      targetModel: item.targetModel,
    });
    setNotice(isEn ? `Task ${task.id}: ${taskStatusLabel(task.status, locale)}` : `任务 ${task.id}：${taskStatusLabel(task.status, locale)}`);
    bump();
  };

  const handleAction = (task: TaskRecord | undefined) => {
    if (task) setNotice((isEn ? "Simulation · " : "模拟 · ") + taskStatusLabel(task.status, locale));
    bump();
  };

  const handleRestartResume = () => {
    const saved = restartJson.trim() || client.serialize();
    let restored: MockTaskQueueClient;
    try {
      restored = restoreMockTaskQueueClient(saved, { config: SERVICE_CONFIG });
      if (restartJson.trim() && !restored.getTasks().length) throw new Error("empty_queue");
    } catch {
      setNotice(isEn ? "Invalid or empty queue. Current tasks retained." : "队列为空或格式有误，已保留当前队列。");
      return;
    }
    const res = restored.resumeAfterRestart();
    setClient(restored);
    setNotice(
      isEn
        ? `Resumed ${res.resumed.length} task(s) from saved remote id; charged during resume: ${res.chargedDuringResume}`
        : `已按保存的远端 ID 续查 ${res.resumed.length} 个任务；续查期间新增扣费：${res.chargedDuringResume}`,
    );
    bump();
  };

  const handleBackfill = () => {
    if (textContainsSensitiveSignature(backfillUri)) {
      setNotice(isEn ? "Use a link without access tokens or signatures." : "请使用不含签名或访问令牌的结果引用。");
      return;
    }
    if (!backfillUri.trim()) {
      setNotice(isEn ? "Enter a media URI for manual backfill." : "请填写手动回填的媒体 URI。");
      return;
    }
    setBackfillOverrides((prev) => ({
      ...prev,
      [project.id]: {
        ...prev[project.id],
        [backfillShotId]: backfillUri.trim(),
      },
    }));
    setNotice(isEn ? "Recorded manual external backfill in offline delivery manifest." : "已在离线交付清单中记录手动外部回填。");
    bump();
  };

  const visibleTasks = tasks.map((t) => sanitizeTaskRecordForLog(t));
  return (
    <section
      data-testid="task-queue-panel"
      aria-label={isEn ? "Task queue" : "任务队列"}
      className="mx-3 mb-3 flex flex-col gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2.5 text-[11px]"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 font-semibold text-[var(--zsx-text-primary)]">
          <Play className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{isEn ? "Task Queue (C1 / T16)" : "任务队列（C1 / T16）"}</span>
        </span>
        <Badge variant="muted" className="zsx-mono text-[10px]" data-testid="task-queue-concurrency">
          {summary.activeCount}/{TASK_CONCURRENCY_LIMIT}
        </Badge>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <select
          data-testid="task-queue-shot-select"
          value={backfillShotId}
          onChange={(e) => { setBackfillShotId(e.target.value); setBackfillUri(""); setNotice(null); }}
          className="h-7 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] px-1 text-[11px]"
        >
          {project.shots.map((shot) => (
            <option key={shot.id} value={shot.id}>{shot.id}</option>
          ))}
        </select>
        <Button variant="default" size="xs" data-testid="task-queue-dispatch-btn" onClick={handleDispatch}>
          {isEn ? "Dispatch (mock)" : "派发（本地模拟）"}
        </Button>
        <Button variant="outline" size="xs" data-testid="task-queue-resume-btn" onClick={handleRestartResume}>
          <RefreshCw className="h-3 w-3" aria-hidden="true" />
          <span>{isEn ? "Resume after restart" : "重启续查"}</span>
        </Button>
      </div>
      {notice && (
        <p role="status" data-testid="task-queue-notice" className="text-[10px] text-[var(--zsx-warning)]">{notice}</p>
      )}
      <div data-testid="task-queue-list" className="flex flex-col gap-1.5">
        {visibleTasks.length === 0 && (
          <p className="text-[10px] text-[var(--zsx-text-muted)]">
            {isEn ? "No tasks yet." : "暂无任务。"}
          </p>
        )}
        {visibleTasks.map((task) => (
          <div
            key={task.id}
            data-testid={`task-row-${task.id}`}
            data-task-status={task.status}
            className="flex flex-col gap-1 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-1.5 text-[10px]"
          >
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span className="zsx-mono">{task.id} · {task.shotId}</span>
              <Badge variant="muted" className="text-[10px]" data-testid={`task-status-${task.id}`}>
                {taskStatusLabel(task.status, locale)}
              </Badge>
            </div>
            <div className="flex flex-wrap items-center gap-1 text-[var(--zsx-text-secondary)]">
              <span data-testid={`task-remote-${task.id}`}>remote: {task.remoteTaskId ?? "-"}</span>
              <span data-testid={`task-billing-${task.id}`}>charged: {task.billing.chargedCount}</span>
              <span data-testid={`task-progress-${task.id}`}>progress: {task.remoteProgress}%</span>
            </div>
            {task.status === "submit_unknown" && (
              <p className="text-[var(--zsx-warning)]">
                <AlertTriangle className="mr-1 inline h-3 w-3" aria-hidden="true" />
                {isEn ? "Submit outcome unknown: query first, never resend blindly." : "提交结果未知：先续查，禁止盲目重发。"}
              </p>
            )}
            {task.status === "cancel_pending" && (
              <p className="text-[var(--zsx-warning)]">
                <Ban className="mr-1 inline h-3 w-3" aria-hidden="true" />
                {isEn ? "Cancel requested; waiting for remote confirmation." : "已请求取消，等待远端确认。"}
              </p>
            )}
            <div className="flex flex-wrap gap-1">
              <Button variant="outline" size="xs" data-testid={`task-query-${task.id}`} onClick={() => handleAction(client.query(task.id))}>
                {isEn ? "Query" : "续查"}
              </Button>
              <Button variant="outline" size="xs" data-testid={`task-advance-${task.id}`} disabled={!task.remoteTaskId || !["accepted", "running", "cancel_pending"].includes(task.status)} onClick={() => handleAction(client.advance(task.id, 100))}>
                {isEn ? "Simulate done" : "模拟完成"}
              </Button>
              <Button variant="outline" size="xs" disabled={!taskCanRequestCancel(task.status)} data-testid={`task-cancel-${task.id}`} onClick={() => handleAction(client.cancel(task.id))}>
                {isEn ? "Cancel" : "取消"}
              </Button>
              <Button variant="outline" size="xs" data-testid={`task-download-${task.id}`} disabled={task.status !== "result_ready" && task.status !== "download_failed"} onClick={() => handleAction(client.download(task.id))}>
                <Download className="h-3 w-3" aria-hidden="true" />
                <span>{isEn ? "Download" : "下载归档"}</span>
              </Button>
            </div>
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-1.5 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-2 text-[10px]">
        <div className="flex items-center gap-1.5 font-semibold text-[var(--zsx-text-primary)]">
          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
          <span>{isEn ? "Offline delivery manifest & manual external backfill" : "离线交付清单与手动外部回填"}</span>
        </div>
        <p data-testid="offline-delivery-summary" className="zsx-mono text-[var(--zsx-text-secondary)]">
          {offlineManifest.items.length} {isEn ? "shot(s)" : "镜"} · remote: {remoteConfigured ? "configured" : "unconfigured"} · backfilled: {manifest.items.filter((i) => Boolean(i.externalBackfillEntry?.mediaUri)).length}
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            data-testid="offline-backfill-uri"
            value={backfillUri}
            onChange={(e) => setBackfillUri(e.target.value)}
            placeholder={isEn ? "external result media URI" : "外部结果媒体 URI"}
            className="min-w-0 flex-1 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-1.5 py-0.5"
          />
          <Button variant="outline" size="xs" data-testid="offline-backfill-btn" onClick={handleBackfill}>
            {isEn ? "Record backfill" : "记录回填"}
          </Button>
        </div>
      </div>
      <textarea
        data-testid="task-queue-restart-json"
        value={restartJson}
        onChange={(e) => setRestartJson(e.target.value)}
        placeholder={isEn ? "Paste saved queue JSON (optional; defaults to current)" : "粘贴保存的队列 JSON（可选，留空使用当前队列）"}
        className="min-h-12 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] px-1.5 py-1 text-[10px]"
      />
    </section>
  );
}

function summarizeTasks(tasks: readonly TaskRecord[]) {
  return {
    activeCount: tasks.filter((t) => t.status === "accepted" || t.status === "running" || t.status === "cancel_pending").length,
    total: tasks.length,
  };
}
