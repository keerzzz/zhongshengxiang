import { QWEN_TEXT_IMAGE, WAN_TEXT_VIDEO } from "@zsx/compiler";
import { taskIsTerminal, type TaskRecord } from "@zsx/spec";
import { Button } from "@zsx/ui";
import { useEffect, useMemo, useState } from "react";
import type { Locale } from "../i18n.js";
import { getDesktopPlatformBridge } from "../utils/platform-bridge.js";
import { prepareOfflineDispatch, type OfflineInput } from "../utils/offline-dispatch.js";
import { offlineHistory, runOfflineOperation, type RehearsalAction } from "../utils/offline-queue.js";
import { applyExternalBackfill } from "../utils/task-queue.js";
import { taskStatusLabel } from "../utils/task-queue-client.js";

interface Props extends Omit<OfflineInput, "copies" | "budgetFen" | "language"> { locale: Locale }

function runtime() {
  const bridge = getDesktopPlatformBridge();
  if (bridge && !bridge.taskQueue) throw new Error("missing_native_queue");
  return { store: window.localStorage, native: bridge?.taskQueue ?? null };
}

export function OfflineDispatchPanel(props: Props) {
  const { locale, project, shot, preflight } = props;
  const en = locale === "en-US";
  const [budget, setBudget] = useState("");
  const [confirmation, setConfirmation] = useState<string>();
  const [history, setHistory] = useState<readonly TaskRecord[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [preview, setPreview] = useState<string>();
  const budgetFen = /^\d+(\.\d{1,2})?$/.test(budget) ? Math.round(Number(budget) * 100) : 0;
  const plan = useMemo(() => prepareOfflineDispatch({ ...props, language: en ? "en" : "zh", copies: 1, budgetFen }),
    [project, shot, preflight, props.compiledLexicon, props.hasReferences, props.refinement, en, budgetFen]);
  const digest = "binding" in plan ? plan.binding.requestFingerprint : undefined;
  useEffect(() => { setConfirmation(undefined); setPreview(undefined); }, [digest]);
  useEffect(() => {
    try { setHistory(offlineHistory(runtime(), project.id, shot.id)); }
    catch { setError(true); }
  }, [project.id, shot.id]);
  if (![QWEN_TEXT_IMAGE, WAN_TEXT_VIDEO].some((v) => v === preflight.effectiveVersion) && !history.length) return null;
  const hint = {
    blocked: en ? "Resolve compilation or specification issues first." : "请先解决编译阻断、空正文或正文规格泄漏。",
    route: en ? "Select the text-only version and matching mode." : "请选对应的文生图或文生视频版本与模式。",
    media: en ? "Text only. Remove references, links and sensitive data." : "仅限纯文本，请先移除素材引用、链接或敏感信息。",
    parameters: en ? "Check prompt length, size, seed and timeline duration." : "请检查提示词长度、分辨率、种子及时间线时长。",
    budget: en ? "Set a simulated cap covering the quote." : "请填写不低于估价的演练上限。",
  };
  const run = async (action: RehearsalAction | "submit", key = "") => {
    setBusy(true);
    setError(false);
    try {
      const env = runtime();
      if (action === "submit") {
        if ("binding" in plan) await runOfflineOperation(env, { action, plan, confirmedDigest: confirmation });
        setConfirmation(undefined);
      } else await runOfflineOperation(env, { action, key });
      setHistory(offlineHistory(env, project.id, shot.id));
    } catch { setError(true); }
    finally { setBusy(false); }
  };
  return (
    <section data-testid="offline-dispatch" className="mx-3 mb-3 flex flex-col gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2.5 text-[11px]">
      <strong>{en ? "Bailian · Beijing · Offline rehearsal" : "百炼 · 北京 · 离线演练"}</strong>
      <p>{preflight.effectiveVersion} · {preflight.mode} · {en ? "1 copy · No uploads or payments" : "1 份 · 不上传素材，不付款"}</p>
      {plan.quoteFen !== undefined && (
        <label className="flex flex-wrap items-center gap-2">
          {en ? "Quote" : "估价"} ¥{(plan.quoteFen / 100).toFixed(2)} · {en ? "Simulated cap (CNY)" : "演练上限（元）"}
          <input data-testid="offline-budget" className="w-20 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] p-1"
            inputMode="decimal" value={budget} onChange={(event) => setBudget(event.target.value)} />
        </label>
      )}
      {"error" in plan ? <p data-testid="offline-reason">{hint[plan.error]}</p> : (
        <>
          <label className="flex items-center gap-2">
            <input data-testid="offline-approve" type="checkbox" checked={confirmation === digest}
              onChange={(event) => setConfirmation(event.target.checked ? digest : undefined)} />
            {en ? "Rehearse only this text request" : "仅演练本镜当前文本请求"} · {digest?.slice(0, 12)}
          </label>
          <Button size="xs" disabled={busy || !digest || confirmation !== digest} data-testid="offline-submit" onClick={() => void run("submit")}>
            {en ? "Run offline rehearsal" : "运行离线演练"}
          </Button>
        </>
      )}
      {error && <p role="alert">{en ? "Check local storage and the native queue. Query before retrying." : "请检查本地存储和原生队列，先续查再操作。"}</p>}
      {history.map((task) => {
        const action = (name: RehearsalAction, label: string) => (
          <Button variant="outline" size="xs" data-testid={"offline-" + name} disabled={busy}
            onClick={() => void run(name, task.binding.idempotencyKey)}>{label}</Button>
        );
        return (
          <div key={task.id} data-testid="offline-task" data-status={task.status} className="flex flex-col gap-1 break-words border-t border-[var(--zsx-border-subtle)] pt-2">
            <span>{en ? "Simulation" : "模拟"} · {taskStatusLabel(task.status, locale)} · {task.binding.modelVersion}</span>
            <span>{task.id} · {task.remoteTaskId ?? "—"}</span>
            <span>{en ? "Accepted" : "受理"} × {task.billing.acceptedSubmissions} · {en ? "Actual fee" : "实际费用"} ¥0 · {en ? "Cap" : "上限"} ¥{task.binding.budgetLimit.maxAmount}</span>
            {task.expiresAt && <span>{en ? "Simulated expiry" : "模拟到期"} {task.expiresAt}</span>}
            {task.failureCode && <span>{en ? "Last issue" : "最近故障"} · {task.failureCode}</span>}
            {task.failureCode === "concurrency_full" && (
              <span data-testid="offline-full">{en ? "Queue full. Once a slot opens, confirm the same request and cap again."
                : "队列已满。等任务完成或取消获确认后，按原预算重新勾选并提交同一请求。"}</span>
            )}
            {task.failureCode === "receipt_storage_unavailable" && (
              <span>{en ? "Check native storage, then confirm the same request again. The queue will look it up first."
                : "请检查原生存储，恢复后重新确认同一请求。队列将先续查受理记录。"}</span>
            )}
            <div className="flex flex-wrap gap-1">
              {!taskIsTerminal(task.status) && action("query", en ? "Resume query" : "续查")}
              {task.status === "accepted" && task.binding.inputMode === "t2v" && action("cancel", en ? "Cancel" : "请求取消")}
              {task.status === "cancel_pending" && action("confirmCancel", en ? "Confirm cancellation" : "模拟确认取消")}
              {task.status === "accepted" && action("start", en ? "Start" : "模拟开始")}
              {["accepted", "running"].includes(task.status) && action("finish", en ? "Simulate completion" : "模拟完成")}
              {["result_ready", "download_failed"].includes(task.status) && action("download", en ? "Retrieve simulated result" : "取回模拟结果")}
              {task.status === "archived" && task.result?.mediaUri && task.binding.requestFingerprint === digest && (
                <Button size="xs" variant="outline" data-testid="offline-backfill-preview" onClick={() => {
                  const manifest = applyExternalBackfill({
                    schemaVersion: "1.0.0", projectId: project.id, generatedAt: task.updatedAt, remoteConfigured: false,
                    items: [{ shotId: shot.id, targetModel: task.binding.targetModel, prompt: task.binding.prompt,
                      params: task.binding.params, referenceUris: [], requiredMedia: [] }],
                  }, { shotId: shot.id, recordId: task.id, mediaUri: task.result!.mediaUri!, note: "mock_service" });
                  setPreview(manifest.items[0]?.externalBackfillEntry?.mediaUri);
                }}>{en ? "Preview mock backfill" : "预览模拟回填"}</Button>
              )}
            </div>
          </div>
        );
      })}
      {preview && <p data-testid="offline-preview">{en ? "Preview only" : "仅预览，不写入定版"} · {preview}</p>}
    </section>
  );
}
