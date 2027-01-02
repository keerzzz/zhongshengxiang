import { classifyProjectMediaUri, sha256Hex, taskCanRequestCancel, type OfflineDeliveryManifest, type TaskRecord } from "@zsx/spec";
import type { ProjectSequenceCompileResult } from "@zsx/compiler";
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
import { canRepeatDelivery, deliveryKey, receiptSelectionKey, selectExternalBackfillReceipt, type MockServiceConfig } from "../utils/task-queue.js";
import { ExternalReceiptPanel } from "./ExternalReceiptPanel.js";
import { ExternalResultComparison, ReceiptTemplateButton } from "./ExternalResultComparison.js";
import { triggerFileDownload } from "../utils/download.js";
import type { LexiconRegistry } from "@zsx/lexicon";
import type { Project } from "@zsx/spec";

export interface TaskQueuePanelProps {
  readonly compiledLexiconRef?: Project["compiledLexiconRef"];
  readonly locale: Locale;
  readonly project: Project;
  readonly registry: LexiconRegistry;
  readonly client?: MockTaskQueueClient | undefined;
  readonly remoteConfigured?: boolean | undefined;
  readonly sequence?: ProjectSequenceCompileResult | undefined;
  readonly currentShotId?: string | null | undefined;
  readonly currentClipId?: string | undefined;
  readonly onCommitProject?: ((previous: Project, next: Project) => Promise<boolean>) | undefined;
}

const SERVICE_CONFIG: MockServiceConfig = {};

/** C1/T16 shared task status panel: dispatch to local mock service, cancel (with cancel_pending),
 * failure recovery, restart resume, result download and manual external backfill. */
export function TaskQueuePanel({
  compiledLexiconRef,
  locale,
  project,
  registry,
  client: providedClient,
  remoteConfigured = false,
  sequence,
  currentShotId,
  currentClipId,
  onCommitProject,
}: TaskQueuePanelProps) {
  const isEn = locale === "en-US";
  const [client, setClient] = useState<MockTaskQueueClient>(() => providedClient ?? createMockTaskQueueClient(undefined, { config: SERVICE_CONFIG }));
  const prevProjectIdRef = useRef<string>(project.id);
  const [version, setVersion] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [backfillShotId, setBackfillShotId] = useState(currentShotId ?? project.shots[0]?.id ?? "");
  const [backfillUri, setBackfillUri] = useState("");
  const [restartJson, setRestartJson] = useState("");
  const [sessionDeliveries, setSessionDeliveries] = useState<Record<string, OfflineDeliveryManifest[]>>({});
  const [selectedDelivery, setSelectedDelivery] = useState("");
  const [selectedItemId, setSelectedItemId] = useState("");
  const [receiptId, setReceiptId] = useState("");
  const [costAmount, setCostAmount] = useState("");
  const [costCurrency, setCostCurrency] = useState("");
  const [showManifest, setShowManifest] = useState(false);
  const [busy, setBusy] = useState(false);
  const commitPending = useRef(false);
  const liveProject = useRef(project);
  liveProject.current = project;
  const bump = () => setVersion((v) => v + 1);
  const tasks = client.getTasks().filter((task) => task.projectId === project.id);
  const summary = useMemo(() => summarizeTasks(tasks), [tasks, version]);
  const sessionHistory = onCommitProject ? undefined : sessionDeliveries[project.id];
  const deliveryProject = useMemo(() => sessionHistory ? { ...project, offlineDeliveries: sessionHistory } : project,
    [project, sessionHistory]);
  const offlineManifest = useMemo(
    () => buildOfflineDeliveryManifest(
      compiledLexiconRef ? { ...deliveryProject, compiledLexiconRef } : deliveryProject, registry, undefined, remoteConfigured, sequence,
    ),
    [compiledLexiconRef, deliveryProject, registry, remoteConfigured, sequence],
  );
  const deliveries = deliveryProject.offlineDeliveries ?? [];
  const deliveryOptions = useMemo(() => {
    const seen = new Set<string>();
    return deliveries.map((entry, index) => {
      const key = deliveryKey(entry);
      // IDs are trimmed. A leading space reserves a view-only option for each extra occurrence.
      const value = seen.has(key) ? ` ${index}:${key}` : key;
      seen.add(key);
      return { entry, index, key, value };
    });
  }, [deliveries]);
  const selected = deliveryOptions.find(option => option.value === selectedDelivery);
  const manifest = selected?.entry ?? offlineManifest;
  const manifestKey = selected?.key ?? offlineManifest.deliveryId;
  const deliveryConflict = Boolean(selectedDelivery && !selected) ||
    deliveryOptions.some(option => option !== selected && option.key === manifestKey);
  const matchingItems = manifest.items.filter((item) => item.shotId === backfillShotId);
  const selectedItem = matchingItems.find(item => item.itemId === selectedItemId) ??
    (matchingItems.length === 1 ? matchingItems[0] : manifest === offlineManifest && currentClipId
      ? matchingItems.find(item => item.clipId === currentClipId) : undefined);
  const selectedReceipt = selectedItem?.externalBackfillEntry;
  const receiptHistory = selectedItem?.externalBackfillEntries ?? (selectedReceipt ? [selectedReceipt] : []);
  const protectedSelection = Boolean(selectedItem?.finalized || project.shots.find((shot) => shot.id === selectedItem?.shotId)?.finalized);
  const receiptDisabled = busy || protectedSelection || deliveryConflict;
  const manifestReadOnly = useMemo(() => deliveryConflict || !canRepeatDelivery(manifest, offlineManifest, deliveryProject),
    [deliveryConflict, manifest, offlineManifest, deliveryProject]);
  const dispatchDisabled = !selectedItem || protectedSelection || Boolean(selectedDelivery) || Boolean(offlineManifest.productionFailure);

  const clearBackfillInputs = () => {
    setBackfillUri("");
    setReceiptId("");
    setCostAmount("");
    setCostCurrency("");
  };

  useEffect(() => {
    if (!currentShotId) return;
    setBackfillShotId(currentShotId);
    setSelectedDelivery("");
    setSelectedItemId("");
    clearBackfillInputs();
    setNotice(null);
  }, [currentShotId, currentClipId]);

  const persistManifest = async (next: OfflineDeliveryManifest): Promise<boolean> => {
    if (commitPending.current || deliveryConflict || next.productionFailure || !next.items.length) return false;
    const previous = project;
    const key = deliveryKey(next);
    if (key !== manifestKey) return false;
    const nextDeliveries = [...deliveries];
    if (selected) nextDeliveries[selected.index] = next;
    else nextDeliveries.push(next);
    if (!onCommitProject) {
      setSessionDeliveries((current) => ({ ...current, [previous.id]: nextDeliveries }));
      setSelectedDelivery(key);
      return true;
    }
    const saved = await persistProject({ ...previous, offlineDeliveries: nextDeliveries });
    if (saved) setSelectedDelivery(key);
    return saved;
  };

  const persistProject = async (next: Project): Promise<boolean> => {
    if (commitPending.current || !onCommitProject) return false;
    const previous = project;
    commitPending.current = true;
    setBusy(true);
    try {
      const saved = await onCommitProject(previous, next);
      if (liveProject.current.id !== previous.id) return false;
      if (!saved) {
        setNotice(isEn ? "Save failed or project changed. Original project retained." : "保存失败或工程修订冲突，已保留原工程。");
        return false;
      }
      return true;
    } catch {
      if (liveProject.current.id === previous.id) setNotice(isEn ? "Save failed. Original project retained." : "保存失败，已保留原工程。");
      return false;
    } finally {
      commitPending.current = false;
      setBusy(false);
    }
  };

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
        setSelectedDelivery("");
        setSelectedItemId("");
        setShowManifest(false);
        clearBackfillInputs();
      }
    }
  }, [project.id, project.shots, backfillShotId]);

  const handleDispatch = () => {
    if (dispatchDisabled) return;
    const shot = project.shots.find((s) => s.id === backfillShotId) ?? project.shots[0];
    if (!shot) {
      setNotice(isEn ? "No shot available." : "没有可用镜头。");
      return;
    }
    const candidates = offlineManifest.items.filter((item) => item.shotId === shot.id);
    const item = selectedItem?.clipId ? candidates.find((candidate) => candidate.clipId === selectedItem.clipId) : candidates.length === 1 ? candidates[0] : undefined;
    if (!item?.prompt.trim()) {
      setNotice(isEn ? "Resolve the compilation issues before dispatch." : "请先处理编译问题再派发。");
      return;
    }
    const task = client.dispatch({
      idempotencyKey: "mock:" + sha256Hex(canonicalJson([project.id, shot.id, item.clipId, item.requestFingerprint])),
      projectId: project.id,
      shotId: shot.id,
      prompt: item.prompt,
      ...(item.negative !== undefined ? { negative: item.negative } : {}),
      params: item.params,
      targetModel: item.targetModel,
      ...(item.requestFingerprint ? { requestFingerprint: item.requestFingerprint } : {}),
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

  const handleBackfill = async () => {
    if (classifyProjectMediaUri(backfillUri).category !== "portable") {
      setNotice(isEn ? "Use a portable media URI without credentials or signatures." : "请填写不含凭据、签名或本机路径的可移交媒体 URI。");
      return;
    }
    if (!selectedItem || protectedSelection) {
      setNotice(isEn ? "Select an editable delivery segment." : "请选择可编辑的交付片段，已定版镜头仅可查看。");
      return;
    }
    const next = applyExternalBackfill(manifest, {
      shotId: selectedItem.shotId,
      ...(selectedItem.itemId ? { itemId: selectedItem.itemId } : {}),
      ...(manifest.deliveryId ? { deliveryId: manifest.deliveryId } : {}),
      ...(receiptId.trim() ? { receiptId: receiptId.trim() } : {}),
      mediaUri: backfillUri.trim(),
      cost: costAmount.trim() ? { known: true, amount: Number(costAmount), currency: costCurrency.trim() } : { known: false },
    }, deliveryProject);
    if (next === manifest) {
      setNotice(isEn ? "Receipt already recorded, invalid, or segment association is ambiguous. History retained." : "回执已记录、格式无效或片段关联有歧义，已保留原历史。");
      return;
    }
    if (await persistManifest(next)) setNotice(onCommitProject
      ? (isEn ? "Manual receipt saved with the original request." : "已将手动回执与原交付请求保存到工程。")
      : (isEn ? "Manual receipt recorded in this session. Project saving is unavailable." : "已在本会话记录手动回执，当前入口未提供工程保存。"));
  };

  const handleReceiptSelection = async (nextReceiptId?: string) => {
    if (!selectedItem) return;
    const next = selectExternalBackfillReceipt(manifest, {
      shotId: selectedItem.shotId,
      ...(selectedItem.itemId ? { itemId: selectedItem.itemId } : {}),
      ...(nextReceiptId ? { receiptId: nextReceiptId } : {}),
    }, deliveryProject);
    if (next === manifest) {
      setNotice(isEn ? "Cannot associate this receipt with a unique editable segment." : "无法将回执关联到唯一的可编辑片段，已保留原历史。");
      return;
    }
    if (await persistManifest(next)) setNotice(isEn ? "Receipt selection updated. History retained." : "已更新回执选择，完整历史仍保留。");
  };

  const handleSaveDelivery = async (download: boolean) => {
    if (manifestReadOnly) return;
    const next = download ? { ...manifest, downloadEvents: [...(manifest.downloadEvents ?? []), { at: new Date().toISOString(), kind: "initiated" as const }] } : manifest;
    if (!(await persistManifest(next))) return;
    if (download) triggerFileDownload((next.deliveryId ?? "offline-delivery") + ".json", JSON.stringify(next, null, 2), "application/json");
    setNotice(onCommitProject
      ? (download ? (isEn ? "Delivery saved and download initiated." : "交付单已保存，文件下载已发起。") : (isEn ? "Delivery saved to project." : "交付单已保存到工程。"))
      : (isEn ? "Delivery retained in this session. Project saving is unavailable." : "交付单保留在本会话，当前入口未提供工程保存。"));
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
          onChange={(e) => { setBackfillShotId(e.target.value); setSelectedItemId(""); clearBackfillInputs(); setNotice(null); }}
          className="h-7 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] px-1 text-[11px]"
        >
          {project.shots.map((shot) => (
            <option key={shot.id} value={shot.id}>{shot.id}</option>
          ))}
        </select>
        <Button variant="default" size="xs" data-testid="task-queue-dispatch-btn" disabled={dispatchDisabled} onClick={handleDispatch}>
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
          {manifest.items.length} {isEn ? "segment(s)" : "段"} · remote: {remoteConfigured ? "configured" : "unconfigured"} · backfilled: {manifest.items.filter((i) => Boolean(i.externalBackfillEntry?.mediaUri)).length}
        </p>
        {offlineManifest.productionFailure && <p data-testid="offline-production-failure" className="text-[var(--zsx-warning)]">{offlineManifest.productionFailure}</p>}
        {deliveryConflict ? (
          <p data-testid="offline-redelivery-blocked" className="text-[var(--zsx-warning)]">{isEn
            ? "Duplicate or missing delivery ID. This entry is view-only. Select a unique delivery to make changes."
            : "交付标识重复或所选记录已不存在，仅可查看。请选择标识唯一的交付单再操作。"}</p>
        ) : manifest !== offlineManifest && manifestReadOnly && !protectedSelection && (
          <p data-testid="offline-redelivery-blocked" className="text-[var(--zsx-warning)]">{isEn
            ? "Cannot repeat this delivery. Verify the original request, current clip selection and media permissions."
            : "无法再次交付，请核对原请求、当前选段和素材许可。"}</p>
        )}
        <label className="flex flex-col gap-1">
          {isEn ? "Delivery history" : "交付单历史"}
          <select data-testid="offline-delivery-select" value={selectedDelivery} onChange={(event) => {
            const key = event.target.value;
            setSelectedDelivery(key);
            setSelectedItemId("");
            const first = deliveryOptions.find(option => option.value === key)?.entry.items[0] ?? offlineManifest.items[0];
            if (first) setBackfillShotId(first.shotId);
            clearBackfillInputs();
            setNotice(null);
          }}>
            <option value="">{isEn ? "Current compilation preview" : "当前编译预览"}</option>
            {deliveryOptions.map(({ entry, index, key, value }) => <option key={value} value={value}>
              {entry.deliveryId ?? entry.generatedAt}{value !== key && ` · #${index + 1}`}
            </option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          {isEn ? "Delivery segment" : "交付片段"}
          <select data-testid="offline-delivery-item-select" value={selectedItem?.itemId ?? ""} onChange={(event) => { setSelectedItemId(event.target.value); clearBackfillInputs(); setNotice(null); }}>
            {matchingItems.length > 1 && <option disabled value="">{isEn ? "Select a clip" : "请选择片段"}</option>}
            {matchingItems.map((item, index) => <option key={item.itemId ?? index} value={item.itemId ?? ""}>
              {item.clipId ?? item.shotId} · {item.durationSec ?? "?"}s · {item.requestFingerprint?.slice(0, 12) ?? (isEn ? "legacy" : "旧清单")}
            </option>)}
          </select>
        </label>
        <div className="flex flex-wrap gap-1">
          <Button variant="outline" size="xs" data-testid="offline-delivery-preview-btn" onClick={() => setShowManifest((value) => !value)}>{isEn ? "Preview" : "预览"}</Button>
          <Button variant="outline" size="xs" data-testid="offline-delivery-save-btn" disabled={busy || !manifest.items.length || manifestReadOnly || Boolean(manifest.productionFailure)} onClick={() => { void handleSaveDelivery(false); }}>{isEn ? "Save delivery" : "保存交付单"}</Button>
          <Button variant="outline" size="xs" data-testid="offline-delivery-download-btn" disabled={busy || !manifest.items.length || manifestReadOnly || Boolean(manifest.productionFailure)} onClick={() => { void handleSaveDelivery(true); }}>{isEn ? "Download JSON" : "下载 JSON"}</Button>
        </div>
        {onCommitProject && selected && !deliveryConflict && selectedItem?.itemId && manifest.deliveryId && (
          <ReceiptTemplateButton isEn={isEn} target={{ kind: "delivery", manifest, item: selectedItem }} />
        )}
        {onCommitProject && <ExternalReceiptPanel key={project.id} isEn={isEn} busy={busy} project={project}
          current={offlineManifest} onSave={async (next, target) => {
            if (!await persistProject(next)) return false;
            if (target?.kind === "delivery") {
              setSelectedDelivery(deliveryKey(target.manifest));
              setBackfillShotId(target.item.shotId);
              setSelectedItemId(target.item.itemId ?? "");
              clearBackfillInputs();
            }
            setNotice(null);
            return true;
          }} />}
        {showManifest && <pre data-testid="offline-delivery-json" className="max-h-64 overflow-auto whitespace-pre-wrap break-all">{JSON.stringify(manifest, null, 2)}</pre>}
        <p data-testid="offline-backfill-cost-summary">{isEn ? "Selected receipt cost" : "当前回执费用"} · {selectedItem?.externalBackfillEntry?.cost?.known
          ? `${selectedItem.externalBackfillEntry.cost.amount} ${selectedItem.externalBackfillEntry.cost.currency}`
          : (isEn ? "Unknown" : "未知")}</p>
        {selectedItem?.externalBackfillEntry && (
          <details className="min-w-0" data-testid="offline-receipt-details">
            <summary className="cursor-pointer">{isEn ? "Compare selected receipt" : "对照已选回执"}</summary>
            <ExternalResultComparison isEn={isEn} original={selectedItem} reported={selectedItem.externalBackfillEntry}
              current={offlineManifest.items.find(item => item.shotId === selectedItem.shotId && item.clipId === selectedItem.clipId)} />
          </details>
        )}
        {protectedSelection && <p data-testid="offline-finalized-notice">{isEn ? "Finalized shot. Viewing only." : "镜头已定版，仅可查看。"}</p>}
        <label className="flex flex-col gap-1">
          {isEn ? "External receipt ID (optional, generated from result URI when empty)" : "外部回执号（可选，留空按结果引用生成）"}
          <input data-testid="offline-backfill-receipt-id" value={receiptId} onChange={(event) => setReceiptId(event.target.value)} placeholder={isEn ? "receipt-001" : "例如 receipt-001"} />
        </label>
        <div className="flex gap-1">
          <input aria-label={isEn ? "Known amount" : "已知金额"} data-testid="offline-backfill-cost-amount" type="number" min="0" value={costAmount} onChange={(event) => setCostAmount(event.target.value)} placeholder={isEn ? "Empty means unknown cost" : "留空表示费用未知"} className="min-w-0 flex-1" />
          <input aria-label={isEn ? "Currency" : "币种"} data-testid="offline-backfill-cost-currency" value={costCurrency} onChange={(event) => setCostCurrency(event.target.value)} placeholder="CNY" className="min-w-0 flex-1" />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            data-testid="offline-backfill-uri"
            value={backfillUri}
            onChange={(e) => setBackfillUri(e.target.value)}
            placeholder={isEn ? "external result media URI" : "外部结果媒体 URI"}
            className="min-w-0 flex-1 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-1.5 py-0.5"
          />
          <Button variant="outline" size="xs" data-testid="offline-backfill-btn" disabled={receiptDisabled || !selectedItem} onClick={() => { void handleBackfill(); }}>
            {isEn ? "Record backfill" : "记录回填"}
          </Button>
        </div>
        <label className="flex flex-col gap-1">
          {isEn ? "Receipt history" : "回执历史"}
          <select data-testid="offline-backfill-receipt-select" disabled={receiptDisabled} value={selectedReceipt ? receiptSelectionKey(selectedReceipt) : selectedItem?.activeBackfillReceiptId ?? ""} onChange={(event) => { void handleReceiptSelection(event.target.value || undefined); }}>
            <option value="">{isEn ? "No selected receipt" : "未选择回执"}</option>
            {receiptHistory.map((receipt, index) => <option key={index} value={receiptSelectionKey(receipt)}>{receipt.receiptId ?? receipt.mediaUri} · {receipt.cost?.known ? `${receipt.cost.amount} ${receipt.cost.currency}` : (isEn ? "Unknown cost" : "费用未知")}</option>)}
          </select>
        </label>
        <Button variant="outline" size="xs" data-testid="offline-backfill-undo-btn" disabled={receiptDisabled || !selectedItem?.externalBackfillEntry} onClick={() => { void handleReceiptSelection(); }}>{isEn ? "Undo receipt selection" : "撤销回执选择"}</Button>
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
